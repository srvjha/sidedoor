import { fallback } from '../core/context.js';
import { isoFromAny, isoFromEpoch } from '../core/dates.js';
import { qs } from '../core/http.js';
import { filterWindow, flattenTree } from '../core/items.js';
import { SidedoorError } from '../core/types.js';
import { requireArg } from './types.js';
const APPVIEWS = ['https://api.bsky.app', 'https://public.api.bsky.app'];
export function atUriFromInput(input) {
    const s = input.trim();
    if (s.startsWith('at://'))
        return s;
    const m = /bsky\.app\/profile\/([^/]+)\/post\/([a-z0-9]+)/i.exec(s);
    if (m)
        return `at://${m[1]}/app.bsky.feed.post/${m[2]}`;
    throw new SidedoorError('usage', `not a Bluesky post URL or at:// URI: "${input}"`);
}
export function webUrl(uri, handle) {
    const m = /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([^/]+)$/.exec(uri);
    if (!m)
        return uri;
    return `https://bsky.app/profile/${handle ?? m[1]}/post/${m[2]}`;
}
export function postToItem(p) {
    const rkey = String(p.uri).split('/').pop();
    const ext = p.embed?.external ?? p.record?.embed?.external;
    return {
        source: 'bluesky',
        kind: 'post',
        id: rkey,
        url: webUrl(p.uri, p.author?.handle),
        text: p.record?.text,
        author: p.author?.handle,
        created_at: isoFromAny(p.record?.createdAt) ?? isoFromAny(p.indexedAt),
        date_precision: 'exact',
        score: p.likeCount,
        comments: p.replyCount,
        engagement: { likes: p.likeCount ?? 0, reposts: p.repostCount ?? 0, replies: p.replyCount ?? 0, quotes: p.quoteCount ?? 0 },
        parent_id: p.record?.reply?.parent?.uri ? String(p.record.reply.parent.uri).split('/').pop() : undefined,
        extra: {
            uri: p.uri,
            author_name: p.author?.displayName || undefined,
            ...(ext?.uri ? { link: ext.uri } : {}),
            ...(p.record?.langs?.length ? { lang: p.record.langs[0] } : {}),
        },
    };
}
async function appview(ctx, path, params, order = APPVIEWS, ttl = 300) {
    let last;
    for (const base of order) {
        try {
            const r = await ctx.http(`${base}/xrpc/${path}?${qs(params)}`, { okStatus: [400], cacheTtlS: ttl });
            const d = JSON.parse(r.text);
            if (r.status === 400) {
                if (/NotFound|not found/i.test(`${d.error} ${d.message}`))
                    throw new SidedoorError('not_found', `Bluesky: ${d.message ?? d.error}`);
                throw new SidedoorError('usage', `Bluesky rejected the request: ${d.message ?? d.error}`);
            }
            return d;
        }
        catch (e) {
            last = e;
            const code = e.code;
            if (code === 'not_found' || code === 'usage')
                throw e;
        }
    }
    throw last;
}
async function bskySearch(ctx, query, o) {
    const sort = o.sort === 'top' || o.sort === 'engagement' ? 'top' : 'latest';
    const params = {
        q: query,
        sort,
        since: o.since !== undefined ? isoFromEpoch(o.since) : undefined,
        until: o.until !== undefined ? isoFromEpoch(o.until) : undefined,
        author: o.author,
        lang: o.lang,
        domain: o.domain,
        limit: Math.min(100, o.limit),
        cursor: ctx.upstreamCursor,
    };
    return fallback(ctx, [
        {
            name: 'api.bsky.app',
            run: async () => {
                const d = await appview(ctx, 'app.bsky.feed.searchPosts', params, [APPVIEWS[0]]);
                return { items: filterWindow(ctx, (d.posts ?? []).map(postToItem), o.since, o.until), next: d.cursor ?? null, total: d.hitsTotal };
            },
        },
        {
            name: 'public.api.bsky.app',
            run: async () => {
                const d = await appview(ctx, 'app.bsky.feed.searchPosts', params, [APPVIEWS[1]]);
                return { items: filterWindow(ctx, (d.posts ?? []).map(postToItem), o.since, o.until), next: d.cursor ?? null, total: d.hitsTotal };
            },
        },
    ]);
}
export function threadToItems(thread, depth, limit) {
    if (!thread || thread.$type?.endsWith('#notFoundPost') || thread.notFound)
        throw new SidedoorError('not_found', 'Bluesky post not found (deleted or wrong URI)');
    if (thread.$type?.endsWith('#blockedPost') || thread.blocked)
        throw new SidedoorError('blocked', 'Bluesky post is from a blocked or blocking account');
    const conv = (n) => {
        if (!n?.post)
            return null;
        return { item: postToItem(n.post), children: (n.replies ?? []).map(conv).filter(Boolean) };
    };
    const root = postToItem(thread.post);
    if (thread.parent?.post)
        root.extra = { ...root.extra, reply_to: postToItem(thread.parent.post).url };
    const flat = flattenTree((thread.replies ?? []).map(conv).filter(Boolean), depth, limit);
    return { root, ...flat };
}
async function bskyRead(ctx, input) {
    const uri = atUriFromInput(input);
    const { comments, depth } = ctx.treeOpts(40, 6);
    const run = (base) => async () => {
        const d = await appview(ctx, 'app.bsky.feed.getPostThread', { uri, depth: Math.min(depth, 20), parentHeight: 1 }, [base]);
        const t = threadToItems(d.thread, depth, comments);
        const want = uri.split('/').pop();
        if (t.root.id !== want)
            throw new SidedoorError('mismatch', `asked for ${want}, Bluesky returned ${t.root.id}`);
        const notes = t.omitted ? [`showing ${t.items.length} of ${t.total} loaded replies (raise --comments/--depth)`] : [];
        return { items: [t.root, ...t.items], total: t.root.comments, notes };
    };
    return fallback(ctx, [
        { name: 'public.api.bsky.app', run: run(APPVIEWS[1]) },
        { name: 'api.bsky.app', run: run(APPVIEWS[0]) },
    ]);
}
export const bluesky = {
    name: 'bluesky',
    aliases: ['bsky'],
    summary: 'Bluesky: free keyless full-text search with date/author/lang filters, threads, author feeds (the free X-search substitute)',
    inDefaultSearch: true,
    commands: {
        search: {
            usage: 'bluesky search QUERY [--since 7d] [--until DATE] [--sort latest|top] [--author HANDLE] [--lang en] [--domain example.com] [--limit 25]',
            summary: 'searchPosts on api.bsky.app (no auth) -> public.api.bsky.app',
            run: (ctx, a) => bskySearch(ctx, requireArg(a, 0, 'QUERY', bluesky.commands.search.usage), {
                limit: ctx.limit(25, 100),
                since: ctx.since(),
                until: ctx.until(),
                sort: ctx.str('sort'),
                author: ctx.str('author'),
                lang: ctx.str('lang'),
                domain: ctx.str('domain'),
            }),
        },
        read: {
            usage: 'bluesky read URL|at://... [--comments 40] [--depth 6]',
            summary: 'a post and its reply tree',
            run: (ctx, a) => bskyRead(ctx, requireArg(a, 0, 'URL', bluesky.commands.read.usage)),
        },
        feed: {
            usage: 'bluesky feed HANDLE [--limit 25] [--since 7d]',
            summary: "an account's newest posts",
            run: async (ctx, a) => {
                const actor = requireArg(a, 0, 'HANDLE', 'bluesky feed HANDLE').replace(/^@/, '').replace(/^https:\/\/bsky\.app\/profile\//, '').replace(/\/$/, '');
                return fallback(ctx, [
                    {
                        name: 'public.api.bsky.app',
                        run: async () => {
                            const d = await appview(ctx, 'app.bsky.feed.getAuthorFeed', { actor, limit: ctx.limit(25, 100), filter: 'posts_and_author_threads', cursor: ctx.upstreamCursor }, [APPVIEWS[1], APPVIEWS[0]]);
                            const items = (d.feed ?? []).map((f) => {
                                const it = postToItem(f.post);
                                if (f.reason?.$type?.includes('reasonRepost'))
                                    it.extra = { ...it.extra, reposted_by: actor };
                                return it;
                            });
                            return { items: filterWindow(ctx, items, ctx.since(), ctx.until()), next: d.cursor ?? null };
                        },
                    },
                ]);
            },
        },
    },
    search: (ctx, query, o) => bskySearch(ctx, query, { limit: o.limit, since: o.since, until: o.until }),
    checks: [
        {
            capability: 'search',
            run: async (ctx) => ({ items: ((await appview(ctx, 'app.bsky.feed.searchPosts', { q: 'news', limit: 1 }, [APPVIEWS[0]], 0)).posts ?? []).map(postToItem) }),
        },
        {
            capability: 'read',
            run: async (ctx) => {
                const d = await appview(ctx, 'app.bsky.feed.getAuthorFeed', { actor: 'bsky.app', limit: 1 }, [APPVIEWS[1]], 0);
                return { items: (d.feed ?? []).map((f) => postToItem(f.post)) };
            },
        },
    ],
    matchUrl: (u) => (u.hostname === 'bsky.app' && /\/post\//.test(u.pathname) ? { command: 'read', args: [u.toString()] } : u.hostname === 'bsky.app' && /^\/profile\/[^/]+\/?$/.test(u.pathname) ? { command: 'feed', args: [u.pathname.split('/')[2]] } : null),
};
