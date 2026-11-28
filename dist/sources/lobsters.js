import { fallback } from '../core/context.js';
import { isoFromAny, isoFromEpoch } from '../core/dates.js';
import { qs } from '../core/http.js';
import { chunksAfter, htmlToText, pick, stripTags } from '../core/html.js';
import { filterWindow, flattenTree } from '../core/items.js';
import { SidedoorError } from '../core/types.js';
import { requireArg } from './types.js';
const BASE = 'https://lobste.rs';
export function storyToItem(s) {
    return {
        source: 'lobsters',
        kind: 'story',
        id: s.short_id,
        url: s.comments_url ?? s.short_id_url ?? `${BASE}/s/${s.short_id}`,
        title: s.title,
        text: s.description_plain || (s.description ? htmlToText(s.description) : undefined) || undefined,
        author: typeof s.submitter_user === 'string' ? s.submitter_user : s.submitter_user?.username,
        created_at: isoFromAny(s.created_at),
        date_precision: 'exact',
        score: s.score,
        comments: s.comment_count,
        extra: { tags: s.tags, ...(s.url ? { link: s.url } : {}) },
    };
}
export function commentsTree(comments) {
    const nodes = new Map();
    const roots = [];
    for (const c of comments) {
        if (c.is_deleted || c.is_moderated)
            continue;
        nodes.set(c.short_id, {
            item: {
                source: 'lobsters',
                kind: 'comment',
                id: c.short_id,
                url: c.short_id_url ?? c.url,
                text: c.comment_plain ?? htmlToText(c.comment),
                author: typeof c.commenting_user === 'string' ? c.commenting_user : c.commenting_user?.username,
                created_at: isoFromAny(c.created_at),
                date_precision: 'exact',
                score: c.score,
                parent_id: c.parent_comment ?? undefined,
            },
            children: [],
        });
    }
    for (const n of nodes.values()) {
        const p = n.item.parent_id ? nodes.get(n.item.parent_id) : undefined;
        if (p)
            p.children.push(n);
        else
            roots.push(n);
    }
    return roots;
}
export function parseSearchHtml(html) {
    return chunksAfter(html, /<li id="story_[a-z0-9]+"/)
        .map((c) => {
        const id = pick(/<li id="story_([a-z0-9]+)"/, c);
        if (!id)
            return null;
        const link = pick(/<a class="u-url" href="([^"]+)"/, c);
        const commentsPath = pick(/<a href="(\/s\/[a-z0-9]+\/[^"]*)">\s*(?:no comments|\d+ comments?)/, c);
        const ncomm = pick(/(\d+) comments?\s*<\/a>/, c);
        return {
            source: 'lobsters',
            kind: 'story',
            id,
            url: `${BASE}${commentsPath ?? `/s/${id}`}`,
            title: stripTags(pick(/<a class="u-url"[^>]*>([\s\S]*?)<\/a>/, c) ?? ''),
            author: pick(/class="u-author h-card" href="\/~([^"]+)"/, c),
            created_at: isoFromEpoch(Number(pick(/data-at-unix="(\d+)"/, c))),
            date_precision: 'exact',
            score: Number(pick(/<a class="upvoter"[^>]*>(-?\d+)<\/a>/, c) ?? NaN) || 0,
            comments: ncomm ? Number(ncomm) : 0,
            extra: { tags: [...c.matchAll(/class="tag tag_[^"]*"[^>]*>([^<]+)<\/a>/g)].map((m) => m[1]), ...(link && !link.startsWith('/') ? { link } : {}) },
        };
    })
        .filter(Boolean);
}
async function list(ctx, path) {
    const limit = ctx.limit(25, 100);
    return fallback(ctx, [
        {
            name: 'json',
            run: async () => {
                const d = await ctx.json(`${BASE}/${path}`, { cacheTtlS: 300 });
                return { items: filterWindow(ctx, (d ?? []).map(storyToItem), ctx.since(), ctx.until()).slice(0, limit) };
            },
        },
    ]);
}
async function lobSearch(ctx, query, limit, since, until) {
    const what = 'stories';
    return fallback(ctx, [
        {
            name: 'html-search',
            run: async () => {
                const r = await ctx.http(`${BASE}/search?${qs({ q: query, what, order: ctx.str('sort') === 'relevance' ? 'relevance' : 'newest' })}`, { cacheTtlS: 600 });
                return { items: filterWindow(ctx, parseSearchHtml(r.text), since, until).slice(0, limit), notes: ['Lobsters search is HTML-only (no JSON endpoint)'] };
            },
        },
    ]);
}
export const lobsters = {
    name: 'lobsters',
    aliases: ['lobste.rs'],
    summary: 'Lobsters: hottest/newest/tag lists, story threads (JSON), search (HTML)',
    commands: {
        hottest: { usage: 'lobsters hottest [--limit 25]', summary: 'front page', run: (ctx) => list(ctx, 'hottest.json') },
        newest: { usage: 'lobsters newest [--limit 25] [--since 3d]', summary: 'newest stories', run: (ctx) => list(ctx, 'newest.json') },
        tag: { usage: 'lobsters tag TAG [--limit 25]', summary: 'stories with a tag', run: (ctx, a) => list(ctx, `t/${encodeURIComponent(requireArg(a, 0, 'TAG', 'lobsters tag TAG'))}.json`) },
        search: {
            usage: 'lobsters search QUERY [--since 30d] [--sort newest|relevance] [--limit 25]',
            summary: 'story search',
            run: (ctx, a) => lobSearch(ctx, requireArg(a, 0, 'QUERY', 'lobsters search QUERY'), ctx.limit(25, 50), ctx.since(), ctx.until()),
        },
        read: {
            usage: 'lobsters read ID|URL [--comments 40] [--depth 6]',
            summary: 'a story and its comment tree',
            run: async (ctx, a) => {
                const raw = requireArg(a, 0, 'ID or URL', 'lobsters read ID|URL');
                const id = /\/s\/([a-z0-9]+)/.exec(raw)?.[1] ?? (/^[a-z0-9]{4,8}$/.test(raw) ? raw : undefined);
                if (!id)
                    throw new SidedoorError('usage', `not a Lobsters story id or URL: "${raw}"`);
                const { comments, depth } = ctx.treeOpts(40, 6);
                return fallback(ctx, [
                    {
                        name: 'json',
                        run: async () => {
                            const d = await ctx.json(`${BASE}/s/${id}.json`, { cacheTtlS: 300 });
                            if (d.short_id !== id)
                                throw new SidedoorError('mismatch', `asked for ${id}, got ${d.short_id}`);
                            const flat = flattenTree(commentsTree(d.comments ?? []), depth, comments);
                            return { items: [storyToItem(d), ...flat.items], total: d.comment_count, notes: flat.omitted ? [`showing ${flat.items.length} of ${flat.total} comments`] : [] };
                        },
                    },
                ]);
            },
        },
    },
    search: (ctx, q, o) => lobSearch(ctx, q, o.limit, o.since, o.until),
    checks: [
        { capability: 'lists', run: async (ctx) => ({ items: ((await ctx.json(`${BASE}/hottest.json`, { cacheTtlS: 0 })) ?? []).slice(0, 1).map(storyToItem) }) },
        { capability: 'search', run: async (ctx) => ({ items: parseSearchHtml((await ctx.http(`${BASE}/search?${qs({ q: 'rust', what: 'stories', order: 'newest' })}`, { cacheTtlS: 0 })).text).slice(0, 1) }) },
    ],
    matchUrl: (u) => (u.hostname === 'lobste.rs' && /^\/s\//.test(u.pathname) ? { command: 'read', args: [u.toString()] } : null),
};
