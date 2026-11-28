import { fallback, mapLimit } from '../core/context.js';
import { isoFromEpoch } from '../core/dates.js';
import { qs } from '../core/http.js';
import { htmlToText } from '../core/html.js';
import { filterWindow, flattenTree } from '../core/items.js';
import { SidedoorError } from '../core/types.js';
import { requireArg } from './types.js';
const ALGOLIA = 'https://hn.algolia.com/api/v1';
const FIREBASE = 'https://hacker-news.firebaseio.com/v0';
const itemUrl = (id) => `https://news.ycombinator.com/item?id=${id}`;
export function parseHnId(input) {
    const s = input.trim();
    if (/^\d+$/.test(s))
        return s;
    try {
        const u = new URL(s);
        const id = u.searchParams.get('id');
        if (id && /^\d+$/.test(id))
            return id;
    }
    catch {
        // fall through
    }
    throw new SidedoorError('usage', `not a Hacker News item id or URL: "${input}"`);
}
export function hitToItem(h) {
    const isComment = Array.isArray(h._tags) ? h._tags.includes('comment') : !!h.comment_text;
    const id = String(h.objectID ?? h.id);
    if (isComment) {
        return {
            source: 'hn',
            kind: 'comment',
            id,
            url: itemUrl(id),
            text: htmlToText(h.comment_text),
            author: h.author,
            created_at: isoFromEpoch(h.created_at_i),
            date_precision: 'exact',
            score: typeof h.points === 'number' ? h.points : undefined,
            parent_id: h.parent_id !== undefined ? String(h.parent_id) : undefined,
            extra: { story_id: h.story_id, story_title: h.story_title, story_url: h.story_url ?? undefined },
        };
    }
    return {
        source: 'hn',
        kind: 'story',
        id,
        url: itemUrl(id),
        title: h.title,
        text: h.story_text ? htmlToText(h.story_text) : undefined,
        author: h.author,
        created_at: isoFromEpoch(h.created_at_i),
        date_precision: 'exact',
        score: h.points ?? undefined,
        comments: h.num_comments ?? undefined,
        extra: h.url ? { link: h.url } : undefined,
    };
}
export function parseAlgoliaSearch(d) {
    return { items: (d.hits ?? []).map(hitToItem), total: d.nbHits ?? 0, page: d.page ?? 0, nbPages: d.nbPages ?? 0 };
}
const TYPE_TAGS = {
    story: 'story',
    comment: 'comment',
    all: '(story,comment)',
    show: 'show_hn',
    ask: 'ask_hn',
    poll: 'poll',
    front: 'front_page',
    job: 'job',
};
export function buildSearchUrl(o) {
    const type = o.type ?? 'story';
    if (!(type in TYPE_TAGS))
        throw new SidedoorError('usage', `--type must be one of ${Object.keys(TYPE_TAGS).join(', ')}`);
    const tags = [TYPE_TAGS[type]];
    if (o.author)
        tags.push(`author_${o.author}`);
    const numeric = [];
    if (o.since !== undefined)
        numeric.push(`created_at_i>=${o.since}`);
    if (o.until !== undefined)
        numeric.push(`created_at_i<${o.until}`);
    if (o.minPoints !== undefined)
        numeric.push(`points>=${o.minPoints}`);
    if (o.minComments !== undefined)
        numeric.push(`num_comments>=${o.minComments}`);
    const endpoint = o.sort === 'date' || o.sort === 'recent' ? 'search_by_date' : 'search';
    // URLSearchParams percent-encodes '>' '<' '=' and ',' — a raw '>' makes Algolia's frontend return HTML 400.
    return `${ALGOLIA}/${endpoint}?${qs({
        query: o.query,
        tags: tags.filter(Boolean).join(','),
        numericFilters: numeric.length ? numeric.join(',') : undefined,
        hitsPerPage: o.limit,
        page: o.page ?? 0,
        attributesToRetrieve: 'objectID,title,url,author,points,num_comments,created_at_i,story_text,comment_text,story_id,story_title,story_url,parent_id,_tags',
        attributesToHighlight: 'none',
    })}`;
}
async function search(ctx, query, limit) {
    const page = ctx.upstreamCursor ? Number(ctx.upstreamCursor) : 0;
    const url = buildSearchUrl({
        query,
        type: ctx.str('type'),
        since: ctx.since(),
        until: ctx.until(),
        sort: ctx.str('sort'),
        minPoints: ctx.str('min-points') !== undefined ? ctx.num('min-points', 0) : undefined,
        minComments: ctx.str('min-comments') !== undefined ? ctx.num('min-comments', 0) : undefined,
        author: ctx.str('author'),
        limit,
        page,
    });
    return fallback(ctx, [
        {
            name: 'algolia',
            run: async () => {
                const d = parseAlgoliaSearch(await ctx.json(url, { cacheTtlS: 300 }));
                return { items: d.items, total: d.total, next: d.page + 1 < d.nbPages && d.items.length ? String(d.page + 1) : null };
            },
        },
    ]);
}
export function algoliaTree(root, depth, limit) {
    const toNode = (n) => ({
        item: {
            source: 'hn',
            kind: n.type === 'comment' ? 'comment' : n.type === 'poll' ? 'story' : 'story',
            id: String(n.id),
            url: itemUrl(n.id),
            title: n.title ?? undefined,
            text: htmlToText(n.text),
            author: n.author ?? undefined,
            created_at: isoFromEpoch(n.created_at_i),
            date_precision: 'exact',
            score: n.points ?? undefined,
            parent_id: n.parent_id ? String(n.parent_id) : undefined,
        },
        children: (n.children ?? []).filter((c) => c && (c.text || (c.children ?? []).length)).map(toNode),
    });
    return flattenTree((root.children ?? []).filter((c) => c && (c.text || (c.children ?? []).length)).map(toNode), depth, limit);
}
function rootItem(d, fb) {
    return {
        source: 'hn',
        kind: d.type === 'comment' ? 'comment' : 'story',
        id: String(d.id),
        url: itemUrl(d.id),
        title: d.title ?? undefined,
        text: htmlToText(d.text) || undefined,
        author: d.author ?? d.by,
        created_at: isoFromEpoch(d.created_at_i ?? d.time),
        date_precision: 'exact',
        score: fb?.score ?? d.points ?? d.score ?? undefined,
        comments: fb?.descendants ?? d.descendants ?? undefined,
        extra: d.url ? { link: d.url } : undefined,
    };
}
async function readAlgolia(ctx, id, depth, limit) {
    const d = await ctx.json(`${ALGOLIA}/items/${id}`, { cacheTtlS: 120 });
    if (String(d.id) !== id)
        throw new SidedoorError('mismatch', `asked for HN item ${id}, Algolia returned ${d.id}`);
    // HN ranks top-level comments; Algolia returns posting order. One Firebase call gives HN's order and live counts.
    let fb;
    try {
        fb = await ctx.json(`${FIREBASE}/item/${id}.json`, { cacheTtlS: 60, timeoutMs: 6000, retries: 0 });
    }
    catch {
        fb = undefined;
    }
    if (fb?.kids && Array.isArray(d.children)) {
        const rank = new Map(fb.kids.map((k, i) => [k, i]));
        d.children.sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
    }
    else {
        ctx.note('comments are in posting order (Firebase rank order unavailable)');
    }
    const tree = algoliaTree(d, depth, limit);
    const root = rootItem(d, fb);
    const notes = [];
    if (tree.omitted > 0)
        notes.push(`showing ${tree.items.length} of ${tree.total} comments (raise --comments or --depth for more)`);
    if (fb?.descendants !== undefined && fb.descendants > tree.total + 2) {
        notes.push(`Algolia tree has ${tree.total} comments, HN reports ${fb.descendants}; the difference is usually deleted or flagged comments`);
    }
    return { items: [root, ...tree.items], total: fb?.descendants ?? tree.total, notes };
}
async function readFirebase(ctx, id, depth, limit) {
    const get = (i) => ctx.json(`${FIREBASE}/item/${i}.json`, { cacheTtlS: 120 });
    const d = await get(id);
    if (!d)
        throw new SidedoorError('not_found', `HN item ${id} does not exist`);
    if (String(d.id) !== id)
        throw new SidedoorError('mismatch', `asked for HN item ${id}, Firebase returned ${d.id}`);
    const out = [];
    let level = (d.kids ?? []).map((k) => ({ id: k, depth: 1, parent: id }));
    const byParent = new Map();
    let fetched = 0;
    while (level.length && fetched < limit) {
        const batch = level.slice(0, limit - fetched);
        const got = await mapLimit(batch, 8, async (q) => ({ q, v: await get(q.id).catch(() => null) }));
        fetched += batch.length;
        const nextLevel = [];
        for (const { q, v } of got) {
            if (!v || v.deleted || v.dead)
                continue;
            const it = {
                source: 'hn',
                kind: 'comment',
                id: String(v.id),
                url: itemUrl(v.id),
                text: htmlToText(v.text),
                author: v.by,
                created_at: isoFromEpoch(v.time),
                date_precision: 'exact',
                parent_id: q.parent,
                depth: q.depth,
            };
            const arr = byParent.get(q.parent) ?? [];
            arr.push(it);
            byParent.set(q.parent, arr);
            if (q.depth < depth)
                for (const k of v.kids ?? [])
                    nextLevel.push({ id: k, depth: q.depth + 1, parent: String(v.id) });
        }
        level = nextLevel;
    }
    const walk = (pid) => {
        for (const c of byParent.get(pid) ?? []) {
            out.push(c);
            walk(c.id);
        }
    };
    walk(id);
    const notes = [`Firebase fallback: fetched ${out.length} comment(s) item by item`];
    if ((d.descendants ?? 0) > out.length)
        notes.push(`showing ${out.length} of ${d.descendants} comments`);
    return { items: [rootItem(d, d), ...out], total: d.descendants, notes };
}
async function read(ctx, input) {
    const id = parseHnId(input);
    const { comments, depth } = ctx.treeOpts(40, 8);
    return fallback(ctx, [
        { name: 'algolia-items', run: () => readAlgolia(ctx, id, depth, comments) },
        { name: 'firebase', run: () => readFirebase(ctx, id, depth, comments) },
    ]);
}
const LISTS = ['top', 'new', 'best', 'ask', 'show', 'job'];
async function list(ctx, which) {
    const limit = ctx.limit(30, 100);
    return fallback(ctx, [
        {
            name: 'firebase',
            run: async () => {
                const ids = await ctx.json(`${FIREBASE}/${which}stories.json`, { cacheTtlS: 120 });
                const items = await mapLimit(ids.slice(0, limit), 8, async (i) => {
                    const v = await ctx.json(`${FIREBASE}/item/${i}.json`, { cacheTtlS: 120 }).catch(() => null);
                    return v ? rootItem(v, v) : null;
                });
                return { items: items.filter((x) => !!x) };
            },
        },
        {
            name: 'algolia-front-page',
            skip: which === 'top' ? null : 'only the top list has an Algolia equivalent',
            run: async () => {
                const d = parseAlgoliaSearch(await ctx.json(`${ALGOLIA}/search?${qs({ tags: 'front_page', hitsPerPage: limit })}`));
                return { items: d.items, notes: ['Algolia front_page fallback: order may differ from HN rank'] };
            },
        },
    ]);
}
export const hn = {
    name: 'hn',
    aliases: ['hackernews', 'hacker-news'],
    summary: 'Hacker News: story AND comment search with date/points filters, full comment trees, front-page lists',
    inDefaultSearch: true,
    commands: {
        search: {
            usage: 'hn search QUERY [--type story|comment|all|show|ask] [--since 7d] [--until DATE] [--sort relevance|date] [--min-points N] [--min-comments N] [--author U] [--limit N]',
            summary: 'Algolia search over stories or comments, server-side date and points filters',
            run: (ctx, a) => search(ctx, requireArg(a, 0, 'QUERY', hn.commands.search.usage), ctx.limit(30, 200)),
        },
        read: {
            usage: 'hn read ID|URL [--comments 40] [--depth 8]',
            summary: 'a story or comment plus its comment tree in HN rank order',
            run: (ctx, a) => read(ctx, requireArg(a, 0, 'ID or URL', hn.commands.read.usage)),
        },
        ...Object.fromEntries(LISTS.map((l) => [
            l,
            { usage: `hn ${l} [--limit 30]`, summary: `the ${l} list with live points and comment counts`, run: (ctx) => list(ctx, l) },
        ])),
        user: {
            usage: 'hn user NAME',
            summary: 'a user profile (karma, about)',
            run: async (ctx, a) => {
                const name = requireArg(a, 0, 'NAME', 'hn user NAME');
                return fallback(ctx, [
                    {
                        name: 'firebase',
                        run: async () => {
                            const u = await ctx.json(`${FIREBASE}/user/${encodeURIComponent(name)}.json`);
                            if (!u)
                                throw new SidedoorError('not_found', `HN user ${name} does not exist`);
                            return {
                                items: [
                                    {
                                        source: 'hn',
                                        kind: 'profile',
                                        id: u.id,
                                        url: `https://news.ycombinator.com/user?id=${u.id}`,
                                        title: u.id,
                                        text: htmlToText(u.about) || undefined,
                                        created_at: isoFromEpoch(u.created),
                                        score: u.karma,
                                        extra: { submitted: (u.submitted ?? []).length },
                                    },
                                ],
                            };
                        },
                    },
                ]);
            },
        },
    },
    search: async (ctx, query, o) => {
        const url = buildSearchUrl({ query, type: 'story', since: o.since, until: o.until, limit: o.limit, sort: o.since ? 'relevance' : undefined });
        return fallback(ctx, [
            {
                name: 'algolia',
                run: async () => {
                    const d = parseAlgoliaSearch(await ctx.json(url, { cacheTtlS: 300 }));
                    return { items: filterWindow(ctx, d.items, o.since, o.until), total: d.total };
                },
            },
        ]);
    },
    checks: [
        {
            capability: 'search',
            run: async (ctx) => {
                const d = parseAlgoliaSearch(await ctx.json(buildSearchUrl({ query: 'rust', limit: 1, type: 'story' }), { cacheTtlS: 0 }));
                return { items: d.items };
            },
        },
        {
            capability: 'comment-search',
            run: async (ctx) => {
                const d = parseAlgoliaSearch(await ctx.json(buildSearchUrl({ query: 'rust', limit: 1, type: 'comment', sort: 'date' }), { cacheTtlS: 0 }));
                return { items: d.items };
            },
        },
        {
            capability: 'read',
            run: async (ctx) => {
                const d = await ctx.json(`${ALGOLIA}/items/8863`, { cacheTtlS: 0 });
                return { items: d && String(d.id) === '8863' ? [rootItem(d)] : [] };
            },
        },
        {
            capability: 'lists',
            run: async (ctx) => {
                const ids = await ctx.json(`${FIREBASE}/topstories.json`, { cacheTtlS: 0 });
                return { items: ids.length ? [{ source: 'hn', kind: 'story', id: String(ids[0]), url: itemUrl(ids[0]) }] : [] };
            },
        },
    ],
    matchUrl: (u) => (/(^|\.)ycombinator\.com$/.test(u.hostname) && u.searchParams.get('id') ? { command: 'read', args: [u.searchParams.get('id')] } : null),
};
