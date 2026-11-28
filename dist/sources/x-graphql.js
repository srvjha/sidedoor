import { isoFromAny } from '../core/dates.js';
import { SidedoorError } from '../core/types.js';
const QUERY_ID_RE = /queryId:"([A-Za-z0-9_-]{10,})",operationName:"SearchTimeline"/;
const QUERY_ID_RE2 = /"SearchTimeline"[^{}]{0,200}?queryId:"([A-Za-z0-9_-]{10,})"/;
const BEARER_RE = /(AAAAAAAAAAAAAAAAAAAAA[A-Za-z0-9%]{40,})/;
function cookieHeader(l) {
    return `auth_token=${l.auth_token}; ct0=${l.ct0}`;
}
/** Find the SearchTimeline query id and the public web bearer in X's JS bundles (cached 24h). */
export async function discover(ctx, login) {
    const envQ = process.env.SIDEDOOR_X_SEARCH_QUERY_ID;
    const envB = process.env.SIDEDOOR_X_BEARER;
    if (envQ && envB)
        return { queryId: envQ, bearer: envB };
    const home = await ctx.http('https://x.com/home', { ua: 'browser', private: true, headers: { Cookie: cookieHeader(login) }, detectBlocks: false });
    const scripts = [...new Set(home.text.match(/https:\/\/abs\.twimg\.com\/[^"']+\.js/g) ?? [])];
    let queryId = envQ;
    let bearer = envB;
    const queue = [...scripts];
    const seen = new Set();
    let fetched = 0;
    while (queue.length && fetched < 60 && !(queryId && bearer)) {
        const src = queue.shift();
        if (seen.has(src))
            continue;
        seen.add(src);
        fetched++;
        let js;
        try {
            js = (await ctx.http(src, { ua: 'browser', cacheTtlS: 86400, retries: 0, timeoutMs: 15000 })).text;
        }
        catch {
            continue;
        }
        queryId ??= QUERY_ID_RE.exec(js)?.[1] ?? QUERY_ID_RE2.exec(js)?.[1];
        bearer ??= BEARER_RE.exec(js)?.[1];
        const base = src.slice(0, src.lastIndexOf('/') + 1);
        for (const m of js.matchAll(/"((?:assets\/)?[A-Za-z0-9_-]{6,}\.js)"/g))
            queue.push(m[1].startsWith('http') ? m[1] : `${base}${m[1].replace(/^assets\//, '')}`);
    }
    if (!queryId || !bearer) {
        throw new SidedoorError('upstream_error', 'could not find the SearchTimeline query id in X web bundles (X changed its client)', {
            hint: 'Set SIDEDOOR_X_SEARCH_QUERY_ID and SIDEDOOR_X_BEARER from your browser devtools, or use Bluesky search.',
        });
    }
    return { queryId, bearer };
}
export function parseSearchTimeline(d) {
    const out = [];
    const instructions = d?.data?.search_by_raw_query?.search_timeline?.timeline?.instructions ?? [];
    for (const ins of instructions) {
        const entries = ins.entries ?? (ins.entry ? [ins.entry] : []);
        for (const e of entries) {
            let r = e?.content?.itemContent?.tweet_results?.result;
            if (!r)
                continue;
            if (r.__typename === 'TweetWithVisibilityResults')
                r = r.tweet;
            const legacy = r?.legacy;
            const user = r?.core?.user_results?.result;
            const screen = user?.core?.screen_name ?? user?.legacy?.screen_name;
            if (!legacy?.id_str)
                continue;
            const text = r?.note_tweet?.note_tweet_results?.result?.text ?? legacy.full_text;
            out.push({
                source: 'x',
                kind: 'post',
                id: legacy.id_str,
                url: `https://x.com/${screen ?? 'i'}/status/${legacy.id_str}`,
                text,
                author: screen,
                created_at: isoFromAny(legacy.created_at),
                date_precision: 'exact',
                score: legacy.favorite_count,
                comments: legacy.reply_count,
                engagement: {
                    likes: legacy.favorite_count,
                    reposts: legacy.retweet_count,
                    replies: legacy.reply_count,
                    quotes: legacy.quote_count,
                    ...(r?.views?.count ? { views: Number(r.views.count) } : {}),
                },
                parent_id: legacy.in_reply_to_status_id_str ?? undefined,
                extra: { via: 'x-session' },
            });
        }
    }
    return out;
}
export async function xGraphqlSearch(ctx, login, query, limit, since, until) {
    const { queryId, bearer } = await discover(ctx, login);
    let raw = query;
    if (since)
        raw += ` since:${new Date(since * 1000).toISOString().slice(0, 10)}`;
    if (until)
        raw += ` until:${new Date(until * 1000).toISOString().slice(0, 10)}`;
    const variables = { rawQuery: raw, count: Math.min(40, limit), querySource: 'typed_query', product: 'Latest' };
    let features = {};
    for (let attempt = 0; attempt < 3; attempt++) {
        const url = `https://x.com/i/api/graphql/${queryId}/SearchTimeline?variables=${encodeURIComponent(JSON.stringify(variables))}&features=${encodeURIComponent(JSON.stringify(features))}`;
        const r = await ctx.http(url, {
            ua: 'browser',
            private: true,
            okStatus: [400, 401, 403, 404],
            headers: {
                Authorization: `Bearer ${decodeURIComponent(bearer)}`,
                'x-csrf-token': login.ct0,
                Cookie: cookieHeader(login),
                'x-twitter-auth-type': 'OAuth2Session',
                'x-twitter-active-user': 'yes',
                'Content-Type': 'application/json',
            },
        });
        if (r.status === 401 || r.status === 403) {
            throw new SidedoorError('auth_required', `X rejected your session (HTTP ${r.status}); the cookies may be expired`, { hint: 'Run `sidedoor login x` again with fresh cookies, or `sidedoor logout x`.' });
        }
        if (r.status === 404)
            throw new SidedoorError('upstream_error', 'X SearchTimeline returned 404 (query id stale or X now requires a client transaction id)');
        let d;
        try {
            d = JSON.parse(r.text);
        }
        catch {
            throw new SidedoorError('upstream_error', `X SearchTimeline returned non-JSON (HTTP ${r.status})`);
        }
        if (r.status === 400) {
            // X lists the feature flags it wants; turn them on and retry.
            const msg = JSON.stringify(d?.errors ?? d);
            const m = /features cannot be null: ([A-Za-z0-9_, ]+)/.exec(msg);
            if (m && attempt < 2) {
                for (const f of m[1].split(',').map((s) => s.trim()).filter(Boolean))
                    features[f] = true;
                continue;
            }
            throw new SidedoorError('upstream_error', `X SearchTimeline rejected the request: ${msg.slice(0, 200)}`);
        }
        if (d?.errors?.length && !d?.data)
            throw new SidedoorError('upstream_error', `X: ${d.errors[0]?.message ?? 'error'}`);
        return parseSearchTimeline(d).slice(0, limit);
    }
    throw new SidedoorError('upstream_error', 'X SearchTimeline: feature negotiation failed');
}
