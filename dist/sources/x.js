import { fallback, mapLimit, pickError } from '../core/context.js';
import { isoFromAny, isoFromDayText, isoFromEpoch, epochOf } from '../core/dates.js';
import { sleep } from '../core/http.js';
import { htmlToText, pick, stripTags, extractAssignedJson } from '../core/html.js';
import { filterWindow, flattenTree } from '../core/items.js';
import { xLogin } from '../core/config.js';
import { SidedoorError } from '../core/types.js';
import { requireArg } from './types.js';
import { xGraphqlSearch } from './x-graphql.js';
const FX = 'https://api.fxtwitter.com';
const VX = 'https://api.vxtwitter.com';
export function parseTweetId(input) {
    const s = input.trim();
    if (/^\d{5,25}$/.test(s))
        return s;
    const m = /(?:x|twitter|fxtwitter|vxtwitter|fixupx|nitter\.[a-z.]+|xcancel)\.com\/[^/]+\/status(?:es)?\/(\d+)/i.exec(s) ?? /\/status\/(\d+)/.exec(s);
    if (m)
        return m[1];
    throw new SidedoorError('usage', `not an X post id or URL: "${input}"`);
}
export function parseHandle(input) {
    const s = input.trim().replace(/^@/, '');
    const m = /(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})(?:[/?#]|$)/.exec(s);
    const h = m ? m[1] : s;
    if (!/^[A-Za-z0-9_]{1,15}$/.test(h))
        throw new SidedoorError('usage', `not an X handle: "${input}"`);
    return h;
}
export function fxToItem(s) {
    const media = [...(s.media?.photos ?? []), ...(s.media?.videos ?? [])].map((m) => m.url).filter(Boolean);
    const engagement = {};
    for (const k of ['likes', 'reposts', 'replies', 'quotes', 'bookmarks', 'views'])
        if (typeof s[k] === 'number')
            engagement[k] = s[k];
    return {
        source: 'x',
        kind: 'post',
        id: String(s.id),
        url: s.url ?? `https://x.com/${s.author?.screen_name ?? 'i'}/status/${s.id}`,
        text: s.text,
        author: s.author?.screen_name,
        created_at: isoFromEpoch(s.created_timestamp) ?? isoFromAny(s.created_at),
        date_precision: 'exact',
        score: s.likes,
        comments: s.replies,
        engagement,
        parent_id: s.replying_to?.status ? String(s.replying_to.status) : undefined,
        extra: {
            author_name: s.author?.name,
            ...(s.author?.followers !== undefined ? { author_followers: s.author.followers } : {}),
            ...(s.lang ? { lang: s.lang } : {}),
            ...(s.community_note?.text ? { community_note: s.community_note.text } : {}),
            ...(s.quote?.id ? { quote_of: { id: s.quote.id, author: s.quote.author?.screen_name, text: s.quote.text } } : {}),
            ...(media.length ? { media } : {}),
            ...(s.is_note_tweet ? { long_post: true } : {}),
        },
    };
}
export function vxToItem(d) {
    return {
        source: 'x',
        kind: 'post',
        id: String(d.tweetID),
        url: d.tweetURL?.replace('twitter.com', 'x.com') ?? `https://x.com/${d.user_screen_name}/status/${d.tweetID}`,
        text: d.text,
        author: d.user_screen_name,
        created_at: isoFromEpoch(d.date_epoch),
        date_precision: 'exact',
        score: d.likes,
        comments: d.replies,
        engagement: { likes: d.likes, reposts: d.retweets, replies: d.replies },
        parent_id: d.replyingToID ? String(d.replyingToID) : undefined,
        captured_at: isoFromEpoch(d.fetched_on),
        extra: { author_name: d.user_name, ...(d.mediaURLs?.length ? { media: d.mediaURLs } : {}), cached_by: 'vxtwitter' },
    };
}
export function syndicationToItem(d) {
    return {
        source: 'x',
        kind: 'post',
        id: String(d.id_str),
        url: `https://x.com/${d.user?.screen_name ?? 'i'}/status/${d.id_str}`,
        text: d.text,
        author: d.user?.screen_name,
        created_at: isoFromAny(d.created_at),
        date_precision: 'exact',
        score: d.favorite_count,
        comments: d.conversation_count,
        engagement: { likes: d.favorite_count, ...(d.conversation_count !== undefined ? { replies: d.conversation_count } : {}) },
        parent_id: d.in_reply_to_status_id_str ?? undefined,
        extra: { author_name: d.user?.name },
    };
}
export function oembedToItem(d, id) {
    const html = d.html ?? '';
    const p = pick(/<p[^>]*>([\s\S]*?)<\/p>/, html) ?? '';
    const dateText = pick(/<a href="https:\/\/(?:twitter|x)\.com\/[^"]+\/status\/\d+[^"]*">([^<]+)<\/a>\s*<\/blockquote>/, html);
    const urlId = pick(/status\/(\d+)/, d.url ?? '');
    if (urlId && urlId !== id)
        throw new SidedoorError('mismatch', `asked for X post ${id}, oEmbed returned ${urlId}`);
    return {
        source: 'x',
        kind: 'post',
        id,
        url: d.url ?? `https://x.com/i/status/${id}`,
        text: htmlToText(p),
        author: pick(/(?:twitter|x)\.com\/([A-Za-z0-9_]+)/, d.author_url ?? ''),
        created_at: isoFromDayText(dateText),
        date_precision: 'day',
        extra: { author_name: d.author_name, note: 'oEmbed has no engagement counts' },
    };
}
function checkId(item, id, route) {
    if (item.id !== id)
        throw new SidedoorError('mismatch', `asked for X post ${id}, ${route} returned ${item.id}`);
    return item;
}
async function fxJson(ctx, path, ttl = 300) {
    const r = await ctx.http(`${FX}${path}`, { okStatus: [404], cacheTtlS: ttl });
    let d;
    try {
        d = JSON.parse(r.text);
    }
    catch {
        throw new SidedoorError('upstream_error', `FxTwitter returned non-JSON (HTTP ${r.status})`);
    }
    if (r.status === 404 || d?.code === 404)
        throw new SidedoorError('not_found', `FxTwitter: ${d?.message ?? 'not found'} (${path})`);
    if (d?.code && d.code >= 400)
        throw new SidedoorError(d.code === 401 ? 'auth_required' : 'upstream_error', `FxTwitter ${d.code}: ${d.message ?? ''}`);
    return d;
}
export async function readOne(ctx, id) {
    const out = await fallback(ctx, [
        { name: 'fxtwitter', run: async () => ({ items: [checkId(fxToItem((await fxJson(ctx, `/2/status/${id}`)).status), id, 'fxtwitter')] }) },
        {
            name: 'vxtwitter',
            run: async () => {
                const r = await ctx.http(`${VX}/Twitter/status/${id}`, { okStatus: [404, 500] });
                if (r.status !== 200)
                    throw new SidedoorError(r.status === 404 ? 'not_found' : 'upstream_error', `vxTwitter HTTP ${r.status}`);
                // vxTwitter answers 200 with an HTML page (no JSON) when it has no post for the id.
                if (!r.text.trimStart().startsWith('{'))
                    throw new SidedoorError('not_found', 'vxTwitter has no post data for this id (HTML page instead of JSON)');
                const d = JSON.parse(r.text);
                if (!d?.tweetID)
                    throw new SidedoorError('not_found', `vxTwitter: ${d?.message ?? 'no post'}`);
                return { items: [checkId(vxToItem(d), id, 'vxtwitter')], notes: ['vxTwitter serves cached copies; see captured_at'] };
            },
        },
        {
            name: 'syndication',
            run: async () => {
                const r = await ctx.http(`https://cdn.syndication.twimg.com/tweet-result?id=${id}&token=a`, { okStatus: [404] });
                if (r.status === 404 || !r.text.trim())
                    throw new SidedoorError('not_found', 'syndication: post not found');
                const d = JSON.parse(r.text);
                if (d?.__typename === 'TweetTombstone')
                    throw new SidedoorError('not_found', `syndication: ${stripTags(d?.tombstone?.text?.text ?? 'post unavailable')}`);
                if (!d?.id_str)
                    throw new SidedoorError('not_found', 'syndication: empty result');
                return { items: [checkId(syndicationToItem(d), id, 'syndication')] };
            },
        },
        {
            name: 'oembed',
            run: async () => {
                const r = await ctx.http(`https://publish.twitter.com/oembed?url=${encodeURIComponent(`https://x.com/i/status/${id}`)}&omit_script=1`, { okStatus: [404] });
                if (r.status === 404)
                    throw new SidedoorError('not_found', 'oEmbed: post not found or not embeddable');
                return { items: [oembedToItem(JSON.parse(r.text), id)] };
            },
        },
    ]);
    return out.items[0];
}
async function xRead(ctx, inputs) {
    const ids = inputs.map(parseTweetId);
    if (ids.length === 1) {
        return { items: [await readOne(ctx, ids[0])] };
    }
    const errs = [];
    const items = await mapLimit(ids, 4, async (id) => {
        const c = ctx.child('x', 'read');
        try {
            const it = await readOne(c, id);
            return it;
        }
        catch (e) {
            errs.push({ route: id, err: e });
            return null;
        }
        finally {
            ctx.attempts.push(...c.attempts.map((a) => ({ ...a, route: `${id}:${a.route}` })));
            c.notes.forEach((n) => ctx.note(n));
        }
    });
    const ok = items.filter((x) => !!x);
    ctx.backend = 'per-post';
    if (errs.length && ok.length) {
        const e = pickError(errs);
        e.partialItems = ok;
        return { items: ok, partialError: e };
    }
    if (errs.length)
        throw pickError(errs);
    return { items: ok };
}
/** Build the reply tree from FxTwitter conversation pages. Nested replies are kept with depth, never treated as a mismatch. */
export function buildReplyTree(rootId, replies, rank) {
    const nodes = new Map();
    const roots = [];
    for (const r of replies) {
        if (r.id === rootId || nodes.has(r.id))
            continue;
        nodes.set(r.id, { item: r, children: [] });
    }
    for (const n of nodes.values()) {
        const p = n.item.parent_id;
        const parent = p && p !== rootId ? nodes.get(p) : undefined;
        if (parent)
            parent.children.push(n);
        else {
            if (p && p !== rootId)
                n.item.extra = { ...n.item.extra, parent_not_loaded: true };
            roots.push(n);
        }
    }
    if (rank === 'likes')
        roots.sort((a, b) => (b.item.score ?? 0) - (a.item.score ?? 0));
    else if (rank === 'recency')
        roots.sort((a, b) => (b.item.created_at ?? '').localeCompare(a.item.created_at ?? ''));
    return roots;
}
async function xReplies(ctx, input) {
    const id = parseTweetId(input);
    const limit = ctx.limit(50, 500);
    const depth = ctx.num('depth', 8, 1, 50);
    const rank = ctx.str('rank') ?? 'thread';
    if (!['thread', 'likes', 'recency'].includes(rank))
        throw new SidedoorError('usage', '--rank must be thread, likes or recency');
    const maxPages = ctx.num('max-pages', Math.min(10, Math.ceil(limit / 30) + 1), 1, 30);
    return fallback(ctx, [
        {
            name: 'fxtwitter-conversation',
            run: async () => {
                let cursor = ctx.upstreamCursor;
                let root;
                const replies = [];
                let pages = 0;
                let next = null;
                let partial;
                while (pages < maxPages && replies.length < limit) {
                    let d;
                    try {
                        d = await fxJson(ctx, `/2/conversation/${id}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, 300);
                    }
                    catch (e) {
                        if (pages === 0)
                            throw e;
                        partial = e;
                        break;
                    }
                    pages++;
                    if (String(d?.status?.id) !== id)
                        throw new SidedoorError('mismatch', `asked for the conversation of ${id}, FxTwitter returned root ${d?.status?.id}`);
                    root ??= fxToItem(d.status);
                    const page = (d.replies ?? []).map(fxToItem);
                    replies.push(...page);
                    const bottom = d.cursor?.bottom;
                    if (!bottom || !page.length || bottom === cursor) {
                        next = null;
                        break;
                    }
                    cursor = bottom;
                    next = bottom;
                }
                const tree = buildReplyTree(id, replies, rank);
                const flat = flattenTree(tree, depth, limit);
                const nested = flat.items.filter((i) => (i.depth ?? 1) > 1).length;
                const notes = [`${replies.length} replies loaded over ${pages} page(s); ${nested} nested replies kept with depth/parent_id`];
                if (root?.comments !== undefined && root.comments > replies.length)
                    notes.push(`post reports ${root.comments} replies; X only exposes a ranked subset without login`);
                if (flat.omitted)
                    notes.push(`${flat.omitted} loaded replies left out by --limit/--depth`);
                const out = { items: [{ ...root, depth: 0 }, ...flat.items], next, total: root?.comments, notes };
                if (partial) {
                    partial.partialItems = out.items;
                    return { ...out, partialError: partial };
                }
                return out;
            },
        },
    ]);
}
async function xThread(ctx, input) {
    const id = parseTweetId(input);
    return fallback(ctx, [
        {
            name: 'fxtwitter-conversation',
            run: async () => {
                const d = await fxJson(ctx, `/2/conversation/${id}`, 300);
                if (String(d?.status?.id) !== id)
                    throw new SidedoorError('mismatch', `asked for ${id}, FxTwitter returned ${d?.status?.id}`);
                const root = fxToItem(d.status);
                const thread = (d.thread ?? []).map(fxToItem).filter((t) => t.id !== id);
                const author = root.author;
                // Fill gaps: same-author replies that FxTwitter put under replies instead of thread.
                const own = (d.replies ?? []).map(fxToItem).filter((r) => r.author === author && (r.parent_id === id || thread.some((t) => t.id === r.parent_id)));
                const seen = new Set(thread.map((t) => t.id));
                const merged = [...thread, ...own.filter((o) => !seen.has(o.id))].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''));
                const notes = merged.length ? [] : ['no self-thread: this is a standalone post'];
                return { items: [root, ...merged], notes };
            },
        },
    ]);
}
export function parseSyndicationTimeline(html) {
    const data = extractAssignedJson(html.replace('<script id="__NEXT_DATA__" type="application/json">', '__NEXT_DATA__='), '__NEXT_DATA__=');
    const entries = data?.props?.pageProps?.timeline?.entries ?? [];
    return entries
        .map((e) => e?.content?.tweet)
        .filter(Boolean)
        .map((t) => ({
        ...syndicationToItem({ ...t, id_str: t.id_str ?? t.conversation_id_str, conversation_count: t.reply_count }),
        engagement: { likes: t.favorite_count, reposts: t.retweet_count, replies: t.reply_count },
        comments: t.reply_count,
    }));
}
async function xTimeline(ctx, input) {
    const handle = parseHandle(input);
    const limit = ctx.limit(20, 200);
    const since = ctx.since();
    const until = ctx.until();
    const fxPages = async () => {
        const items = [];
        let cursor = ctx.upstreamCursor;
        let next = null;
        for (let page = 0; page < 8 && items.length < limit; page++) {
            let d;
            try {
                d = await fxJson(ctx, `/2/profile/${handle}/statuses${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, 300);
            }
            catch (e) {
                // FxTwitter's timeline 404s intermittently for real accounts; retry once before believing it.
                if (page === 0 && e.code === 'not_found') {
                    await sleep(1500);
                    d = await fxJson(ctx, `/2/profile/${handle}/statuses${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, 0);
                }
                else if (items.length)
                    break;
                else
                    throw e;
            }
            const got = (d.results ?? []).map(fxToItem);
            items.push(...got);
            const oldest = got.length ? epochOf(got[got.length - 1].created_at) : undefined;
            next = d.cursor?.bottom ?? null;
            if (!got.length || !next || (since !== undefined && oldest !== undefined && oldest < since))
                break;
            cursor = next;
        }
        return { items: filterWindow(ctx, items, since, until).slice(0, limit), next };
    };
    const res = await fallback(ctx, [
        { name: 'fxtwitter-timeline', run: fxPages },
        {
            name: 'syndication-profile',
            run: async () => {
                const r = await ctx.http(`https://syndication.twitter.com/srv/timeline-profile/screen-name/${handle}`, { ua: 'browser', cacheTtlS: 900, retries: 0 });
                const items = parseSyndicationTimeline(r.text);
                if (!items.length)
                    throw new SidedoorError('upstream_error', 'syndication profile had no posts');
                return {
                    items: filterWindow(ctx, items, since, until).slice(0, limit),
                    notes: ['syndication fallback returns a profile sample (often top or older posts), NOT the newest posts'],
                };
            },
        },
    ]).catch(async (e) => {
        // Never say not_found for a real account just because the timeline backends are flaky.
        if (e.code === 'not_found') {
            try {
                await fxJson(ctx, `/${handle}`, 600);
                throw new SidedoorError('upstream_error', `@${handle} exists but no timeline backend returned posts right now`, { hint: 'Retry later; FxTwitter timelines are intermittent.' });
            }
            catch (inner) {
                if (inner.code === 'not_found')
                    throw new SidedoorError('not_found', `@${handle} was not found on X (checked timeline and profile)`);
                throw inner;
            }
        }
        throw e;
    });
    return res;
}
export function fxUserToItem(u) {
    return {
        source: 'x',
        kind: 'profile',
        id: u.screen_name,
        url: `https://x.com/${u.screen_name}`,
        title: u.name,
        text: u.description,
        author: u.screen_name,
        created_at: isoFromAny(u.joined),
        score: u.followers,
        engagement: { followers: u.followers, following: u.following, posts: u.tweets ?? u.statuses, likes: u.likes },
        extra: { location: u.location || undefined, website: u.website?.url ?? u.website ?? undefined, verified: u.verification?.verified },
    };
}
export const x = {
    name: 'x',
    aliases: ['twitter'],
    summary: 'X/Twitter without login: posts, nested reply trees with paging, self-threads, timelines. Search needs opt-in login.',
    commands: {
        read: {
            usage: 'x read ID|URL [ID|URL ...]',
            summary: 'posts via FxTwitter -> vxTwitter -> syndication -> oEmbed (each checked for id mismatch)',
            run: (ctx, a) => xRead(ctx, a.length ? a : [requireArg(a, 0, 'ID or URL', x.commands.read.usage)]),
        },
        replies: {
            usage: 'x replies ID|URL [--limit 50] [--depth 8] [--rank thread|likes|recency] [--cursor C]',
            summary: 'reply tree (nested replies kept with depth and parent_id), cursor paging',
            run: (ctx, a) => xReplies(ctx, requireArg(a, 0, 'ID or URL', x.commands.replies.usage)),
        },
        thread: {
            usage: 'x thread ID|URL',
            summary: "the author's self-thread under a post",
            run: (ctx, a) => xThread(ctx, requireArg(a, 0, 'ID or URL', x.commands.thread.usage)),
        },
        timeline: {
            usage: 'x timeline HANDLE [--limit 20] [--since 7d]',
            summary: 'newest posts: FxTwitter (retried) -> syndication profile sample',
            run: (ctx, a) => xTimeline(ctx, requireArg(a, 0, 'HANDLE', x.commands.timeline.usage)),
        },
        user: {
            usage: 'x user HANDLE',
            summary: 'profile with follower counts',
            run: async (ctx, a) => {
                const h = parseHandle(requireArg(a, 0, 'HANDLE', 'x user HANDLE'));
                return fallback(ctx, [
                    { name: 'fxtwitter', run: async () => ({ items: [fxUserToItem((await fxJson(ctx, `/${h}`, 600)).user)] }) },
                    {
                        name: 'fxtwitter-timeline-author',
                        run: async () => {
                            const d = await fxJson(ctx, `/2/profile/${h}/statuses`, 600);
                            const a0 = d.results?.[0]?.author;
                            if (!a0)
                                throw new SidedoorError('not_found', `@${h}: no posts to read the profile from`);
                            return { items: [fxUserToItem(a0)] };
                        },
                    },
                ]);
            },
        },
        search: {
            usage: 'x search QUERY [--since 7d] [--limit 20]   (requires opt-in: sidedoor login x)',
            summary: 'X search through your own session (opt-in, experimental). Without it: auth_required',
            run: (ctx, a) => xSearch(ctx, requireArg(a, 0, 'QUERY', x.commands.search.usage), ctx.limit(20, 100), ctx.since(), ctx.until()),
        },
    },
    search: (ctx, query, o) => xSearch(ctx, query, o.limit, o.since, o.until),
    checks: [
        { capability: 'read', run: async (ctx) => ({ items: [await readOne(ctx, '1585841080431321088')] }) },
        {
            capability: 'replies',
            run: async (ctx) => {
                const d = await fxJson(ctx, '/2/conversation/1886192184808149383', 0);
                return { items: (d.replies ?? []).slice(0, 1).map(fxToItem) };
            },
        },
        {
            capability: 'timeline',
            run: async (ctx) => {
                const d = await fxJson(ctx, '/2/profile/jack/statuses', 0);
                return { items: (d.results ?? []).slice(0, 1).map(fxToItem) };
            },
        },
        {
            capability: 'search',
            unavailable: () => (xLogin() ? null : 'X search has no free anonymous route; it needs your own session (opt-in: sidedoor login x). Free alternative: sidedoor bluesky search'),
            unavailableStatus: 'auth_required',
            run: async (ctx) => xSearch(ctx, 'news', 1),
        },
    ],
    matchUrl: (u) => {
        if (!/(^|\.)(x\.com|twitter\.com|fxtwitter\.com|vxtwitter\.com|fixupx\.com)$/.test(u.hostname))
            return null;
        if (/\/status\/\d+/.test(u.pathname))
            return { command: 'read', args: [u.toString()] };
        const h = /^\/([A-Za-z0-9_]{1,15})\/?$/.exec(u.pathname);
        return h ? { command: 'timeline', args: [h[1]] } : null;
    },
};
async function xSearch(ctx, query, limit, since, until) {
    const login = xLogin();
    if (!login) {
        throw new SidedoorError('auth_required', 'X search has no free anonymous route (FxTwitter search returns 503, mirrors are dead). It needs your own X session, which is opt-in.', {
            hint: 'Ask the user before enabling: `sidedoor login x` (ToS risk). Free alternative for live social search: Bluesky.',
            suggestedCommand: `sidedoor bluesky search ${JSON.stringify(query)}${since ? ' --since <same>' : ''}`,
        });
    }
    return fallback(ctx, [
        {
            name: 'x-graphql-session',
            run: async () => {
                const items = await xGraphqlSearch(ctx, login, query, limit, since, until);
                return { items: filterWindow(ctx, items, since, until), notes: ['X search via YOUR logged-in session (opt-in, experimental)'] };
            },
        },
    ]);
}
