import { fallback } from '../core/context.js';
import { isoFromEpoch, parseRedlibDate } from '../core/dates.js';
import { qs } from '../core/http.js';
import { chunksAfter, htmlToText, parseIntLoose, pick, stripTags } from '../core/html.js';
import { filterWindow, flattenTree, sortItems } from '../core/items.js';
import { getCooldown, setCooldown } from '../core/cache.js';
import { SidedoorError } from '../core/types.js';
import { requireArg } from './types.js';
import { braveSearch } from './web.js';
const AS = 'https://arctic-shift.photon-reddit.com/api';
// No `fields=` projection: Arctic Shift rejects `_meta` there, and `_meta.retrieved_2nd_on` is what tells a
// re-crawled (fresher) snapshot from a first-capture one. Payloads stay internal; raw is off by default.
const POST_FIELDS = undefined;
const COMMENT_FIELDS = undefined;
/** Instances that worked in testing; the live list is merged in at runtime. */
const KNOWN_REDLIB = ['https://redlib.hbubli.cc', 'https://redlib.utilibre.org', 'https://redlib.zanity.net'];
export function parseRedditRef(input) {
    const s = input.trim();
    if (/^(t3_)?[a-z0-9]{5,10}$/i.test(s))
        return { id: s.replace(/^t3_/, '').toLowerCase() };
    let u;
    try {
        u = new URL(s.startsWith('http') ? s : `https://${s}`);
    }
    catch {
        throw new SidedoorError('usage', `not a Reddit post id or URL: "${input}"`);
    }
    if (u.hostname === 'redd.it')
        return { id: u.pathname.slice(1).toLowerCase() };
    const m = /\/r\/([^/]+)\/comments\/([a-z0-9]+)/i.exec(u.pathname) ?? /\/comments\/([a-z0-9]+)/i.exec(u.pathname);
    if (m && m.length === 3)
        return { id: m[2].toLowerCase(), subreddit: m[1] };
    if (m)
        return { id: m[1].toLowerCase() };
    const share = /\/r\/([^/]+)\/s\/([A-Za-z0-9]+)/.exec(u.pathname);
    if (share)
        return { id: '', subreddit: share[1], share: `https://www.reddit.com/r/${share[1]}/s/${share[2]}` };
    throw new SidedoorError('usage', `not a Reddit post URL: "${input}"`);
}
function capturedAt(p) {
    const a = p.retrieved_on;
    const b = p._meta?.retrieved_2nd_on;
    if (a === undefined && b === undefined)
        return undefined;
    return Math.max(a ?? 0, b ?? 0);
}
export function asPostToItem(p) {
    const cap = capturedAt(p);
    const permalink = p.permalink ?? `/r/${p.subreddit}/comments/${p.id}/`;
    const removed = p.selftext === '[removed]' || p.selftext === '[deleted]';
    return {
        source: 'reddit',
        kind: 'post',
        id: p.id,
        url: `https://www.reddit.com${permalink}`,
        title: p.title,
        text: p.selftext && !removed ? p.selftext : undefined,
        author: p.author,
        created_at: isoFromEpoch(p.created_utc),
        date_precision: 'exact',
        score: p.score,
        comments: p.num_comments,
        captured_at: isoFromEpoch(cap),
        frozen: cap !== undefined && cap - p.created_utc < 86400,
        extra: {
            subreddit: p.subreddit,
            ...(p.is_self === false && p.url ? { link: p.url } : {}),
            ...(p.link_flair_text ? { flair: p.link_flair_text } : {}),
            ...(p.upvote_ratio !== undefined ? { upvote_ratio: p.upvote_ratio } : {}),
            ...(removed ? { body_removed: true } : {}),
        },
    };
}
export function asCommentToItem(c) {
    const cap = capturedAt(c);
    const linkId = String(c.link_id ?? '').replace(/^t3_/, '');
    return {
        source: 'reddit',
        kind: 'comment',
        id: c.id,
        url: c.permalink ? `https://www.reddit.com${c.permalink}` : `https://www.reddit.com/r/${c.subreddit}/comments/${linkId}/_/${c.id}/`,
        text: c.body,
        author: c.author,
        created_at: isoFromEpoch(c.created_utc),
        date_precision: 'exact',
        score: c.score,
        parent_id: c.parent_id ? String(c.parent_id).replace(/^t[13]_/, '') : undefined,
        captured_at: isoFromEpoch(cap),
        frozen: cap !== undefined && cap - c.created_utc < 86400,
        extra: { subreddit: c.subreddit, post_id: linkId },
    };
}
export function asTree(data, sort) {
    const conv = (n) => {
        if (!n || n.kind !== 't1' || !n.data)
            return null;
        const kids = n.data.replies?.data?.children ?? [];
        return { item: asCommentToItem(n.data), children: sortNodes(kids.map(conv).filter(Boolean), sort) };
    };
    return sortNodes(data.map(conv).filter(Boolean), sort);
}
function sortNodes(ns, sort) {
    if (sort === 'new')
        return ns.sort((a, b) => (b.item.created_at ?? '').localeCompare(a.item.created_at ?? ''));
    if (sort === 'old')
        return ns.sort((a, b) => (a.item.created_at ?? '').localeCompare(b.item.created_at ?? ''));
    return ns.sort((a, b) => (b.item.score ?? 0) - (a.item.score ?? 0));
}
async function asJson(ctx, path, params, ttl = 300) {
    const r = await ctx.http(`${AS}/${path}?${qs(params)}`, { okStatus: [400, 422], cacheTtlS: ttl, noCooldown: true });
    let d;
    try {
        d = JSON.parse(r.text);
    }
    catch {
        throw new SidedoorError('upstream_error', `Arctic Shift returned non-JSON (HTTP ${r.status})`);
    }
    if (r.status === 422 || /slow down|timeout/i.test(String(d?.error ?? ''))) {
        throw new SidedoorError('rate_limited', `Arctic Shift shed this query: "${d?.error ?? 'HTTP 422'}" (full-text search is load-shed when busy)`, {
            hint: 'Narrow the window with --since, add --subreddit, or rely on the redlib/brave routes.',
        });
    }
    if (r.status === 400)
        throw new SidedoorError('upstream_error', `Arctic Shift rejected the query: ${d?.error ?? 'HTTP 400'}`);
    if (!Array.isArray(d?.data))
        throw new SidedoorError('upstream_error', `Arctic Shift returned an unexpected shape`);
    return d.data;
}
const ARCHIVE_NOTE = 'reddit via Arctic Shift (archive): score/comments are snapshots from captured_at, not live; items with frozen=true were captured within a day of posting. Use --live for live counts via Redlib.';
// ---------- Redlib (live HTML proxies) ----------
let redlibList = null;
async function redlibInstances(ctx) {
    if (redlibList)
        return redlibList;
    const fromEnv = process.env.SIDEDOOR_REDLIB?.split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
    let live = [];
    try {
        const r = await ctx.http('https://raw.githubusercontent.com/redlib-org/redlib-instances/main/instances.json', { cacheTtlS: 86400, timeoutMs: 5000, retries: 0 });
        live = parseRedlibInstances(JSON.parse(r.text));
    }
    catch {
        // the built-in list is enough
    }
    redlibList = [...new Set([...(fromEnv ?? []), ...KNOWN_REDLIB, ...live])];
    return redlibList;
}
export function parseRedlibInstances(d) {
    return (d?.instances ?? []).map((i) => String(i.url ?? '').replace(/\/$/, '')).filter((u) => u.startsWith('https://'));
}
function checkRedlibPage(html, host) {
    if (/blocked this instance|SubredditFeedElements returned|Failed to parse page JSON|Reddit rate limit/i.test(html)) {
        throw new SidedoorError('blocked', `${host}: Reddit is blocking this Redlib instance`);
    }
}
/** Try up to `tries` Redlib instances; instances that fail are put on cooldown so later calls skip them. */
async function redlibGet(ctx, path, accept, tries = 3) {
    const list = await redlibInstances(ctx);
    const errs = [];
    let tried = 0;
    for (const base of list) {
        if (tried >= tries)
            break;
        const host = new URL(base).host;
        if (getCooldown(host))
            continue;
        tried++;
        try {
            const r = await ctx.http(`${base}${path}`, { cacheTtlS: 300, timeoutMs: 8000, retries: 0 });
            checkRedlibPage(r.text, host);
            if (!accept(r.text)) {
                if (/Post not found|Subreddit not found|404 Not Found/i.test(r.text))
                    throw new SidedoorError('not_found', `${host}: not found`);
                throw new SidedoorError('upstream_error', `${host}: page had no recognizable content`);
            }
            return { html: r.text, base };
        }
        catch (e) {
            const err = e instanceof SidedoorError ? e : new SidedoorError('network_error', String(e));
            if (err.code === 'not_found')
                throw err;
            if (err.code === 'blocked' || err.code === 'rate_limited' || err.code === 'timeout')
                setCooldown(host, 1800, `redlib instance unusable: ${err.code}`);
            errs.push(`${host}: ${err.code}`);
        }
    }
    throw new SidedoorError('blocked', `no working Redlib instance (${errs.join('; ') || 'all on cooldown'})`, {
        hint: 'Redlib instances churn weekly. Set SIDEDOOR_REDLIB=https://your.instance to add one.',
    });
}
export function parseRedlibListing(html) {
    const chunks = chunksAfter(html, /<div class="post(?: [^"]*)?" id="[a-z0-9]+"/);
    const out = [];
    for (const c of chunks) {
        const id = pick(/<div class="post[^"]*" id="([a-z0-9]+)"/, c);
        const permalink = pick(/<h2 class="post_title">[\s\S]*?<a href="(\/r\/[^"]+\/comments\/[^"]+)"/, c);
        if (!id || !permalink)
            continue;
        const titleHtml = pick(new RegExp(`<a href="${permalink.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">([\\s\\S]*?)</a>`), c);
        const created = /<span class="created" title="([^"]+)"/.exec(c)?.[1];
        const scoreTitle = pick(/<div class="post_score" title="([^"]*)"/, c);
        const commentsTitle = pick(/class="post_comments" title="([^"]*)"/, c);
        const body = pick(/<div class="post_body post_preview">\s*<div class="md">([\s\S]*?)<\/div>\s*<\/div>/, c);
        const link = pick(/<a class="post_thumbnail[^"]*" href="(https?:[^"]+)"/, c);
        out.push({
            source: 'reddit',
            kind: 'post',
            id,
            url: `https://www.reddit.com${permalink}`,
            title: stripTags(titleHtml ?? ''),
            text: body ? htmlToText(body) : undefined,
            author: pick(/class="post_author[^"]*" href="\/u(?:ser)?\/([^"]+)"/, c),
            created_at: parseRedlibDate(created),
            date_precision: 'exact',
            score: scoreTitle && /^\d+$/.test(scoreTitle) ? Number(scoreTitle) : undefined,
            comments: parseIntLoose(commentsTitle),
            extra: { subreddit: pick(/class="post_subreddit" href="\/r\/([^"]+)"/, c), ...(link ? { link } : {}), live: true },
        });
    }
    return out;
}
export function parseRedlibThread(html, postId) {
    const postHtml = pick(/<div class="post highlighted">([\s\S]*?)<div class="post_footer">/, html);
    if (!postHtml)
        throw new SidedoorError('upstream_error', 'Redlib thread page had no post block');
    const sub = pick(/class="post_subreddit" href="\/r\/([^"]+)"/, postHtml);
    const titleBlock = pick(/<h1 class="post_title">([\s\S]*?)<\/h1>/, postHtml) ?? '';
    const title = stripTags(titleBlock.replace(/<a[^>]*class="post_flair"[\s\S]*?<\/a>/g, ''));
    const permalink = pick(/<ul id="post_links">\s*<li>\s*<a href="([^"]+)"/, html) ?? `/r/${sub}/comments/${postId}/`;
    const idInPage = pick(/\/comments\/([a-z0-9]+)\//, permalink);
    if (idInPage && idInPage !== postId)
        throw new SidedoorError('mismatch', `asked for Reddit post ${postId}, Redlib returned ${idInPage}`);
    const body = pick(/<div class="post_body">([\s\S]*?)<\/div>\s*<div class="post_score"/, postHtml);
    const score = pick(/<div class="post_score" title="([^"]*)"/, postHtml);
    const link = pick(/<a class="post_media_image"[^>]*href="([^"]+)"/, postHtml) ?? pick(/<a id="post_url" href="([^"]+)"/, postHtml);
    const post = {
        source: 'reddit',
        kind: 'post',
        id: postId,
        url: `https://www.reddit.com${permalink}`,
        title,
        text: body ? htmlToText(body) || undefined : undefined,
        author: pick(/class="post_author[^"]*" href="\/u(?:ser)?\/([^"]+)"/, postHtml),
        created_at: parseRedlibDate(pick(/<span class="created" title="([^"]+)"/, postHtml)),
        date_precision: 'exact',
        score: score && /^\d+$/.test(score) ? Number(score) : undefined,
        extra: { subreddit: sub, live: true, ...(link && /^https?:/.test(link) ? { link } : {}) },
    };
    // Comments nest via <blockquote class="replies">; walk the tokens to recover depth and parents.
    const tokenRe = /<div id="([a-z0-9]+)" class="comment"|<blockquote class="replies">|<\/blockquote>/g;
    const positions = [];
    let depth = 0;
    let m;
    while ((m = tokenRe.exec(html))) {
        if (m[1])
            positions.push({ id: m[1], start: m.index, depth });
        else if (m[0].startsWith('<blockquote'))
            depth++;
        else
            depth = Math.max(0, depth - 1);
    }
    const roots = [];
    const stack = [];
    for (let i = 0; i < positions.length; i++) {
        const p = positions[i];
        const chunk = html.slice(p.start, i + 1 < positions.length ? positions[i + 1].start : undefined);
        const scoreT = pick(/<p class="comment_score" title="([^"]*)"/, chunk);
        const bodyHtml = pick(/<div class="comment_body[^"]*">([\s\S]*?)<\/div>\s*(?:<blockquote|<\/details>)/, chunk) ?? pick(/<div class="comment_body[^"]*">([\s\S]*?)<\/div><\/div>/, chunk);
        const permalinkC = pick(/<a href="(\/r\/[^"]+)" class="created"/, chunk);
        const node = {
            item: {
                source: 'reddit',
                kind: 'comment',
                id: p.id,
                url: permalinkC ? `https://www.reddit.com${permalinkC.replace(/\?context=\d+#.*$/, '').replace(/#.*$/, '')}` : `https://www.reddit.com/comments/${postId}/_/${p.id}/`,
                text: bodyHtml ? htmlToText(bodyHtml) : undefined,
                author: pick(/class="comment_author[^"]*" href="\/u(?:ser)?\/([^"]+)"/, chunk),
                created_at: parseRedlibDate(pick(/class="created" title="([^"]+)"/, chunk)),
                date_precision: 'exact',
                score: scoreT && /^-?\d+$/.test(scoreT) ? Number(scoreT) : undefined,
                extra: { post_id: postId, live: true },
            },
            children: [],
        };
        while (stack.length > p.depth)
            stack.pop();
        const parent = stack[stack.length - 1];
        if (parent && p.depth > 0) {
            node.item.parent_id = parent.item.id;
            parent.children.push(node);
        }
        else {
            node.item.parent_id = postId;
            roots.push(node);
        }
        stack.push(node);
    }
    const more = (html.match(/class="deeper_replies"/g) ?? []).length + (html.match(/class="morechildren"/g) ?? []).length;
    return { post, nodes: roots, more };
}
function redlibTime(since) {
    if (since === undefined)
        return 'all';
    const days = (Date.now() / 1000 - since) / 86400;
    if (days <= 1 / 24 + 0.001)
        return 'hour';
    if (days <= 1.01)
        return 'day';
    if (days <= 7.01)
        return 'week';
    if (days <= 31.01)
        return 'month';
    if (days <= 366)
        return 'year';
    return 'all';
}
function braveToItems(results) {
    const out = [];
    for (const r of results) {
        const m = /reddit\.com\/r\/([^/]+)\/comments\/([a-z0-9]+)/i.exec(r.url);
        if (!m)
            continue;
        out.push({
            source: 'reddit',
            kind: 'post',
            id: m[2].toLowerCase(),
            url: r.url.split('?')[0],
            title: r.title.replace(/^r\/[^ ]+ on Reddit: /, '').replace(/ : r\/\w+$/, ''),
            text: r.description,
            created_at: r.created_at,
            date_precision: 'approx',
            extra: { subreddit: m[1], via: 'web-index' },
        });
    }
    return out;
}
async function hydrateFromArchive(ctx, items) {
    const ids = items.map((i) => i.id).slice(0, 100);
    if (!ids.length)
        return items;
    try {
        const data = await asJson(ctx, 'posts/ids', { ids: ids.join(','), fields: POST_FIELDS }, 600);
        const byId = new Map(data.map((p) => [p.id, asPostToItem(p)]));
        return items.map((i) => byId.get(i.id) ?? i);
    }
    catch {
        ctx.note('could not hydrate web-index results from Arctic Shift; dates are approximate and counts missing');
        return items;
    }
}
export async function redditSearch(ctx, a) {
    const scoped = !!(a.subreddit || a.author);
    const sort = a.sort ?? 'relevance';
    const siteQ = `${a.query} site:reddit.com${a.subreddit ? `/r/${a.subreddit}` : ''}`;
    return fallback(ctx, [
        {
            name: 'arctic-shift',
            skip: scoped ? null : 'Arctic Shift needs --subreddit or --author for search (no global full-text index)',
            run: async () => {
                const data = await asJson(ctx, 'posts/search', {
                    subreddit: a.subreddit,
                    author: a.author,
                    query: a.query,
                    after: a.since,
                    before: a.until,
                    limit: Math.min(100, a.limit),
                    sort: 'desc',
                    fields: POST_FIELDS,
                });
                const items = sortItems(data.map(asPostToItem), sort === 'top' ? 'top' : sort === 'comments' ? 'engagement' : undefined);
                return { items, notes: [ARCHIVE_NOTE] };
            },
        },
        {
            name: 'redlib',
            skip: a.author && !a.subreddit ? 'redlib cannot filter by author' : null,
            run: async () => {
                const path = a.subreddit
                    ? `/r/${encodeURIComponent(a.subreddit)}/search?${qs({ q: a.query, restrict_sr: 'on', sort, t: redlibTime(a.since) })}`
                    : `/search?${qs({ q: a.query, sort, t: redlibTime(a.since) })}`;
                const { html, base } = await redlibGet(ctx, path, (h) => /class="post"|search_results|No posts were found/i.test(h));
                const items = filterWindow(ctx, parseRedlibListing(html), a.since, a.until).slice(0, a.limit);
                return { items, notes: [`live Reddit search via Redlib (${new URL(base).host}); date window uses Reddit's t=${redlibTime(a.since)} plus a client-side filter`] };
            },
        },
        {
            name: 'web-index',
            run: async () => {
                const { results, route } = await braveSearch(ctx, siteQ, { since: a.since, count: 20 });
                let items = braveToItems(results);
                items = await hydrateFromArchive(ctx, items);
                items = filterWindow(ctx, items, a.since, a.until).slice(0, a.limit);
                return { items, notes: [`discovered via ${route} (site:reddit.com), details from Arctic Shift where available`] };
            },
        },
    ], { emptyFallthrough: true });
}
async function resolveShare(ctx, share) {
    const r = await ctx.http(share, { method: 'GET', redirect: 'manual', cacheTtlS: 0, retries: 0, okStatus: [403] });
    const loc = r.headers?.get('location');
    if (!loc || !/\/comments\//.test(loc)) {
        throw new SidedoorError('not_found', `Reddit share link did not resolve to a post (HTTP ${r.status})`);
    }
    const ref = parseRedditRef(new URL(loc, 'https://www.reddit.com').toString());
    ctx.note(`share link resolved to ${ref.id}`);
    return ref;
}
async function redditRead(ctx, input) {
    let ref = parseRedditRef(input);
    if (ref.share)
        ref = await resolveShare(ctx, ref.share);
    const { comments, depth } = ctx.treeOpts(40, 6);
    const sort = ctx.str('sort') ?? 'top';
    if (!['top', 'new', 'old'].includes(sort))
        throw new SidedoorError('usage', '--sort must be top, new or old');
    const live = ctx.bool('live');
    const archive = {
        name: 'arctic-shift',
        run: async () => {
            const posts = await asJson(ctx, 'posts/ids', { ids: ref.id, fields: POST_FIELDS }, 300);
            if (!posts.length)
                throw new SidedoorError('not_found', `Reddit post ${ref.id} is not in the Arctic Shift archive`);
            if (posts[0].id !== ref.id)
                throw new SidedoorError('mismatch', `asked for ${ref.id}, archive returned ${posts[0].id}`);
            const post = asPostToItem(posts[0]);
            let nodes = [];
            if (comments > 0) {
                const tree = await asJson(ctx, 'comments/tree', { link_id: `t3_${ref.id}`, limit: Math.min(9999, Math.max(100, comments * 4)) }, 300);
                nodes = asTree(tree, sort);
            }
            const flat = flattenTree(nodes, depth, comments);
            const notes = [ARCHIVE_NOTE];
            if (flat.omitted)
                notes.push(`showing ${flat.items.length} of ${flat.total} loaded archived comments (post reports ${post.comments ?? '?'}); raise --comments/--depth`);
            if (sort === 'top')
                notes.push('comments sorted by archived score');
            return { items: [post, ...flat.items], total: post.comments, notes };
        },
    };
    const redlib = {
        name: 'redlib',
        run: async () => {
            const path = `${ref.subreddit ? `/r/${ref.subreddit}` : ''}/comments/${ref.id}/?${qs({ sort: sort === 'old' ? 'old' : sort })}`;
            const { html, base } = await redlibGet(ctx, path, (h) => h.includes('class="post highlighted"'));
            const t = parseRedlibThread(html, ref.id);
            const flat = flattenTree(t.nodes, depth, comments);
            const notes = [`live thread via Redlib (${new URL(base).host})`];
            if (flat.omitted)
                notes.push(`showing ${flat.items.length} of ${flat.total} loaded comments`);
            if (t.more)
                notes.push(`${t.more} deeper/more-replies branches were not expanded by Redlib`);
            return { items: [t.post, ...flat.items], notes };
        },
    };
    return fallback(ctx, live ? [redlib, archive] : [archive, redlib]);
}
async function redditSub(ctx, sub) {
    const limit = ctx.limit(25, 100);
    const since = ctx.since();
    const until = ctx.until();
    const sort = ctx.str('sort') ?? 'new';
    const name = sub.replace(/^\/?r\//, '');
    const archive = {
        name: 'arctic-shift',
        run: async () => {
            const data = await asJson(ctx, 'posts/search', { subreddit: name, after: since, before: until, limit: sort === 'top' ? 100 : limit, sort: 'desc', fields: POST_FIELDS }, 120);
            let items = data.map(asPostToItem);
            if (sort === 'top')
                items = sortItems(items, 'top').slice(0, limit);
            return { items, notes: [ARCHIVE_NOTE, ...(sort === 'top' ? ['top = highest archived score among the newest 100 posts in the window'] : [])] };
        },
    };
    const redlib = {
        name: 'redlib',
        run: async () => {
            const path = sort === 'top' ? `/r/${encodeURIComponent(name)}/top?${qs({ t: redlibTime(since) })}` : `/r/${encodeURIComponent(name)}/${sort === 'hot' ? 'hot' : 'new'}`;
            const { html, base } = await redlibGet(ctx, path, (h) => /class="post"/.test(h));
            return { items: filterWindow(ctx, parseRedlibListing(html), since, until).slice(0, limit), notes: [`live listing via Redlib (${new URL(base).host})`] };
        },
    };
    return fallback(ctx, ctx.bool('live') || sort === 'hot' ? [redlib, archive] : [archive, redlib]);
}
async function redditComments(ctx, query) {
    const sub = ctx.str('subreddit');
    const author = ctx.str('author');
    if (!sub && !author)
        throw new SidedoorError('usage', 'reddit comments needs --subreddit S or --author U (Arctic Shift has no global comment index)');
    const since = ctx.since() ?? Math.floor(Date.now() / 1000) - 7 * 86400;
    const until = ctx.until();
    const limit = ctx.limit(25, 100);
    return fallback(ctx, [
        {
            name: 'arctic-shift',
            run: async () => {
                const data = await asJson(ctx, 'comments/search', { subreddit: sub, author, body: query, after: since, before: until, limit, sort: 'desc', fields: COMMENT_FIELDS });
                return { items: data.map(asCommentToItem), notes: [ARCHIVE_NOTE, ...(ctx.str('since') ? [] : ['defaulted to the last 7 days (wide comment searches time out upstream)'])] };
            },
        },
    ]);
}
export const reddit = {
    name: 'reddit',
    summary: 'Reddit without login: Arctic Shift archive (reads, subreddit/author search, comment trees), Redlib live mirrors, web-index discovery',
    inDefaultSearch: true,
    commands: {
        search: {
            usage: 'reddit search QUERY [--subreddit S] [--author U] [--since 7d] [--until DATE] [--sort relevance|new|top|comments] [--limit 25]',
            summary: 'scoped: Arctic Shift -> Redlib -> web index. Global: Redlib rotation -> web index',
            run: (ctx, a) => redditSearch(ctx, {
                query: requireArg(a, 0, 'QUERY', reddit.commands.search.usage),
                subreddit: ctx.str('subreddit')?.replace(/^\/?r\//, ''),
                author: ctx.str('author'),
                since: ctx.since(),
                until: ctx.until(),
                sort: ctx.str('sort'),
                limit: ctx.limit(25, 100),
            }),
        },
        read: {
            usage: 'reddit read ID|URL [--comments 40] [--depth 6] [--sort top|new|old] [--live]',
            summary: 'a thread with its comment tree: Arctic Shift -> Redlib (--live puts Redlib first)',
            run: (ctx, a) => redditRead(ctx, requireArg(a, 0, 'ID or URL', reddit.commands.read.usage)),
        },
        sub: {
            usage: 'reddit sub NAME [--sort new|top|hot] [--since 7d] [--limit 25] [--live]',
            summary: 'subreddit listing: Arctic Shift -> Redlib',
            run: (ctx, a) => redditSub(ctx, requireArg(a, 0, 'NAME', reddit.commands.sub.usage)),
        },
        comments: {
            usage: 'reddit comments QUERY --subreddit S [--since 7d] [--limit 25]',
            summary: 'full-text comment search inside a subreddit (Arctic Shift)',
            run: (ctx, a) => redditComments(ctx, requireArg(a, 0, 'QUERY', reddit.commands.comments.usage)),
        },
        user: {
            usage: 'reddit user NAME [--since 30d] [--limit 25]',
            summary: "a user's recent posts (Arctic Shift)",
            run: async (ctx, a) => {
                const name = requireArg(a, 0, 'NAME', 'reddit user NAME').replace(/^\/?u(ser)?\//, '');
                return fallback(ctx, [
                    {
                        name: 'arctic-shift',
                        run: async () => ({
                            items: (await asJson(ctx, 'posts/search', { author: name, after: ctx.since(), before: ctx.until(), limit: ctx.limit(25, 100), sort: 'desc', fields: POST_FIELDS })).map(asPostToItem),
                            notes: [ARCHIVE_NOTE],
                        }),
                    },
                ]);
            },
        },
    },
    search: (ctx, query, o) => redditSearch(ctx, { query, since: o.since, until: o.until, limit: o.limit, sort: 'relevance' }),
    checks: [
        {
            capability: 'read',
            run: async (ctx) => ({ items: (await asJson(ctx, 'posts/ids', { ids: '1xs292a', fields: 'id,title,created_utc,retrieved_on' }, 0)).map(asPostToItem) }),
        },
        {
            capability: 'subreddit-listing',
            run: async (ctx) => ({ items: (await asJson(ctx, 'posts/search', { subreddit: 'programming', limit: 1, sort: 'desc', fields: 'id,title,created_utc,retrieved_on' }, 0)).map(asPostToItem) }),
        },
        {
            capability: 'scoped-search',
            run: async (ctx) => ({
                items: (await asJson(ctx, 'posts/search', { subreddit: 'programming', query: 'rust', after: Math.floor(Date.now() / 1000) - 30 * 86400, limit: 1, sort: 'desc', fields: 'id,title,created_utc,retrieved_on' }, 0)).map(asPostToItem),
            }),
        },
        {
            capability: 'global-search',
            run: async (ctx) => {
                const { html } = await redlibGet(ctx, `/search?${qs({ q: 'rust', sort: 'new', t: 'week' })}`, (h) => /class="post"/.test(h), 3);
                return { items: parseRedlibListing(html).slice(0, 1) };
            },
        },
        {
            capability: 'live-thread',
            run: async (ctx) => {
                const { html } = await redlibGet(ctx, '/r/ClaudeAI/comments/1xs292a/', (h) => h.includes('class="post highlighted"'), 2);
                return { items: [parseRedlibThread(html, '1xs292a').post] };
            },
        },
    ],
    matchUrl: (u) => (/(^|\.)(reddit\.com|redd\.it)$/.test(u.hostname) || u.hostname.startsWith('redlib.') ? { command: 'read', args: [u.toString()] } : null),
};
