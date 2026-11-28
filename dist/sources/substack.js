import { fallback } from '../core/context.js';
import { isoFromAny } from '../core/dates.js';
import { qs } from '../core/http.js';
import { htmlToText, xmlEntries, xmlText } from '../core/html.js';
import { filterWindow, flattenTree } from '../core/items.js';
import { SidedoorError } from '../core/types.js';
import { requireArg } from './types.js';
export function pubBase(input) {
    const s = input.trim();
    if (/^https?:\/\//.test(s))
        return new URL(s).origin;
    if (/^[a-z0-9-]+$/i.test(s))
        return `https://${s}.substack.com`;
    if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(s))
        return `https://${s}`;
    throw new SidedoorError('usage', `not a Substack publication (name, domain or URL): "${input}"`);
}
export function archivePostToItem(p, base) {
    return {
        source: 'substack',
        kind: 'post',
        id: String(p.id),
        url: p.canonical_url ?? `${base}/p/${p.slug}`,
        title: p.title,
        text: p.subtitle ?? p.truncated_body_text ?? undefined,
        author: p.publishedBylines?.[0]?.name,
        created_at: isoFromAny(p.post_date),
        date_precision: 'exact',
        score: p.reaction_count ?? p.reactions?.['❤'],
        comments: p.comment_count,
        extra: { slug: p.slug, audience: p.audience, ...(p.wordcount ? { wordcount: p.wordcount } : {}) },
    };
}
export function parseRss(xml, base) {
    return xmlEntries(xml, 'item').map((b) => {
        const link = xmlText(b, 'link') ?? base;
        return {
            source: 'substack',
            kind: 'post',
            id: link,
            url: link,
            title: xmlText(b, 'title'),
            text: xmlText(b, 'description'),
            author: xmlText(b, 'dc:creator'),
            created_at: isoFromAny(xmlText(b, 'pubDate')),
            date_precision: 'exact',
        };
    });
}
export function commentTree(comments, postUrl) {
    const conv = (c) => {
        if (!c || c.deleted || (c.status && c.status !== 'published'))
            return null;
        return {
            item: {
                source: 'substack',
                kind: 'comment',
                id: String(c.id),
                url: `${postUrl}/comment/${c.id}`,
                text: c.body,
                author: c.name ?? c.handle,
                created_at: isoFromAny(c.date),
                date_precision: 'exact',
                score: c.reaction_count,
                parent_id: c.ancestor_path ? String(c.ancestor_path).split('.').pop() : undefined,
            },
            children: (c.children ?? []).map(conv).filter(Boolean),
        };
    };
    return comments.map(conv).filter(Boolean);
}
async function posts(ctx, pub) {
    const base = pubBase(pub);
    const limit = ctx.limit(12, 50);
    return fallback(ctx, [
        {
            name: 'api-archive',
            run: async () => {
                const d = await ctx.json(`${base}/api/v1/archive?${qs({ sort: ctx.str('sort') === 'top' ? 'top' : 'new', limit, offset: ctx.upstreamCursor ?? 0 })}`, { cacheTtlS: 900 });
                const list = Array.isArray(d) ? d : d.posts ?? [];
                return { items: filterWindow(ctx, list.map((p) => archivePostToItem(p, base)), ctx.since(), ctx.until()), next: list.length >= limit ? String(Number(ctx.upstreamCursor ?? 0) + limit) : null };
            },
        },
        {
            name: 'rss',
            run: async () => ({ items: filterWindow(ctx, parseRss((await ctx.http(`${base}/feed`, { cacheTtlS: 900 })).text, base), ctx.since(), ctx.until()).slice(0, limit), notes: ['RSS fallback: no reaction/comment counts'] }),
        },
    ]);
}
async function read(ctx, url) {
    const m = /^(https?:\/\/[^/]+)\/p\/([^/?#]+)/.exec(url);
    if (!m)
        throw new SidedoorError('usage', `not a Substack post URL (https://pub/p/slug): "${url}"`);
    const [, base, slug] = m;
    const { comments, depth } = ctx.treeOpts(20, 4);
    return fallback(ctx, [
        {
            name: 'api-post',
            run: async () => {
                const p = await ctx.json(`${base}/api/v1/posts/${slug}`, { cacheTtlS: 900 });
                if (p.slug && p.slug !== slug)
                    throw new SidedoorError('mismatch', `asked for ${slug}, got ${p.slug}`);
                const post = archivePostToItem(p, base);
                post.text = htmlToText(p.body_html) || post.text;
                const notes = [];
                if (p.audience && p.audience !== 'everyone')
                    notes.push(`audience=${p.audience}: paid posts are truncated for anonymous readers`);
                let cs = [];
                if (comments > 0 && (p.comment_count ?? 0) > 0) {
                    try {
                        const d = await ctx.json(`${base}/api/v1/post/${p.id}/comments?${qs({ all_comments: true, sort: 'best_first' })}`, { cacheTtlS: 900 });
                        const flat = flattenTree(commentTree(d.comments ?? [], post.url), depth, comments);
                        cs = flat.items;
                        if (flat.omitted)
                            notes.push(`showing ${cs.length} of ${flat.total} comments (best first)`);
                    }
                    catch (e) {
                        notes.push(`comments unavailable: ${e.message}`);
                    }
                }
                return { items: [post, ...cs], total: p.comment_count, notes };
            },
        },
    ]);
}
export const substack = {
    name: 'substack',
    summary: 'Substack newsletters (including custom domains): archive, full free posts, nested comments',
    commands: {
        posts: { usage: 'substack posts PUBLICATION [--sort new|top] [--since 30d] [--limit 12]', summary: 'archive via API -> RSS', run: (ctx, a) => posts(ctx, requireArg(a, 0, 'PUBLICATION', 'substack posts PUBLICATION')) },
        read: { usage: 'substack read URL [--comments 20] [--depth 4]', summary: 'a post body and its comment tree', run: (ctx, a) => read(ctx, requireArg(a, 0, 'URL', 'substack read URL')) },
    },
    checks: [{ capability: 'read', run: async (ctx) => ({ items: ((await ctx.json('https://www.oneusefulthing.org/api/v1/archive?sort=new&limit=1', { cacheTtlS: 0 })).posts ?? []).map((p) => archivePostToItem(p, 'https://www.oneusefulthing.org')) }) }],
    matchUrl: (u) => (/\/p\/[^/]+/.test(u.pathname) && /(^|\.)substack\.com$/.test(u.hostname) ? { command: 'read', args: [u.toString()] } : null),
};
