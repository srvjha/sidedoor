import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fallback } from '../core/context.js';
import { isoFromAny, isoFromDayText, isoFromEpoch, parseRelative } from '../core/dates.js';
import { qs } from '../core/http.js';
import { decodeEntities, extractAssignedJson, parseIntLoose, xmlEntries, xmlText, pick } from '../core/html.js';
import { filterWindow, sortItems } from '../core/items.js';
import { SidedoorError } from '../core/types.js';
import { requireArg } from './types.js';
const YT = 'https://www.youtube.com';
const WEB_CLIENT = { clientName: 'WEB', clientVersion: process.env.SIDEDOOR_YT_WEB_VERSION ?? '2.20251120.01.00', hl: 'en', gl: 'US' };
const ANDROID_CLIENT = {
    clientName: 'ANDROID',
    clientVersion: process.env.SIDEDOOR_YT_ANDROID_VERSION ?? '20.10.38',
    androidSdkVersion: 34,
    hl: 'en',
    gl: 'US',
};
const IOS_CLIENT = { clientName: 'IOS', clientVersion: '20.10.4', deviceMake: 'Apple', deviceModel: 'iPhone16,2', hl: 'en', gl: 'US' };
export function parseVideoId(input) {
    const s = input.trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(s))
        return s;
    try {
        const u = new URL(s.startsWith('http') ? s : `https://${s}`);
        if (u.hostname === 'youtu.be')
            return u.pathname.slice(1, 12);
        const v = u.searchParams.get('v');
        if (v && /^[A-Za-z0-9_-]{11}$/.test(v))
            return v;
        const m = /\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/.exec(u.pathname);
        if (m)
            return m[1];
    }
    catch {
        // fall through
    }
    throw new SidedoorError('usage', `not a YouTube video id or URL: "${input}"`);
}
/** Search-filter protobuf: upload date bucket (1 hour .. 5 year) + type=video. */
export function searchParams(since, now = Date.now()) {
    if (since === undefined)
        return { sp: Buffer.from([0x12, 0x02, 0x10, 0x01]).toString('base64'), bucket: null, bucketDays: Infinity };
    const days = (now / 1000 - since) / 86400;
    const buckets = [
        [1 / 24, 1, 'last hour'],
        [1, 2, 'today'],
        [7, 3, 'this week'],
        [31, 4, 'this month'],
        [366, 5, 'this year'],
    ];
    for (const [d, code, label] of buckets) {
        if (days <= d + 0.001)
            return { sp: Buffer.from([0x12, 0x04, 0x08, code, 0x10, 0x01]).toString('base64'), bucket: label, bucketDays: d };
    }
    return { sp: Buffer.from([0x12, 0x02, 0x10, 0x01]).toString('base64'), bucket: null, bucketDays: Infinity };
}
function runsText(o) {
    if (!o)
        return undefined;
    if (typeof o.simpleText === 'string')
        return o.simpleText;
    if (Array.isArray(o.runs))
        return o.runs.map((r) => r.text).join('');
    if (typeof o.content === 'string')
        return o.content;
    return undefined;
}
function walk(o, fn) {
    if (Array.isArray(o))
        for (const v of o)
            walk(v, fn);
    else if (o && typeof o === 'object')
        for (const [k, v] of Object.entries(o)) {
            fn(k, v);
            walk(v, fn);
        }
}
export function videoRendererToItem(v, now = Date.now()) {
    const published = runsText(v.publishedTimeText);
    const views = parseIntLoose(runsText(v.viewCountText));
    const snippet = runsText(v.detailedMetadataSnippets?.[0]?.snippetText) ?? runsText(v.descriptionSnippet);
    return {
        source: 'youtube',
        kind: 'video',
        id: v.videoId,
        url: `${YT}/watch?v=${v.videoId}`,
        title: runsText(v.title),
        text: snippet,
        author: runsText(v.ownerText) ?? runsText(v.longBylineText),
        created_at: parseRelative(published, now),
        date_precision: 'approx',
        score: views,
        engagement: views !== undefined ? { views } : undefined,
        extra: { published_text: published, length: runsText(v.lengthText), ...(published && /streamed/i.test(published) ? { live_replay: true } : {}) },
    };
}
export function parseSearchJson(d, now = Date.now()) {
    const items = [];
    let continuation;
    walk(d, (k, v) => {
        if (k === 'videoRenderer' && v?.videoId)
            items.push(videoRendererToItem(v, now));
        if (k === 'continuationItemRenderer')
            continuation ??= v?.continuationEndpoint?.continuationCommand?.token;
    });
    const seen = new Set();
    return { items: items.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true))), continuation };
}
export function parseSearchHtml(html, now = Date.now()) {
    const data = extractAssignedJson(html, 'var ytInitialData') ?? extractAssignedJson(html, 'window["ytInitialData"]');
    if (!data)
        throw new SidedoorError('upstream_error', 'YouTube results page had no ytInitialData');
    return parseSearchJson(data, now);
}
function ytDlpAvailable() {
    return process.env.SIDEDOOR_NO_YTDLP === '1' ? 'disabled by SIDEDOOR_NO_YTDLP' : null;
}
function ytDlp(args, timeoutMs = 60_000) {
    return new Promise((resolve, reject) => {
        execFile(process.env.SIDEDOOR_YTDLP ?? 'yt-dlp', args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
            if (err) {
                if (err.code === 'ENOENT')
                    return reject(new SidedoorError('config', 'yt-dlp is not installed (optional fallback): https://github.com/yt-dlp/yt-dlp'));
                const msg = String(stderr || err.message).split('\n').filter((l) => /ERROR/.test(l)).join(' ') || String(err.message);
                if (/Sign in to confirm|bot/i.test(msg))
                    return reject(new SidedoorError('blocked', `yt-dlp: ${msg.slice(0, 200)}`));
                if (/unavailable|private|does not exist/i.test(msg))
                    return reject(new SidedoorError('not_found', `yt-dlp: ${msg.slice(0, 200)}`));
                return reject(new SidedoorError('upstream_error', `yt-dlp: ${msg.slice(0, 200)}`));
            }
            resolve(stdout);
        });
    });
}
async function innertube(ctx, endpoint, body, client, ua, ttl = 600) {
    return ctx.json(`${YT}/youtubei/v1/${endpoint}?prettyPrint=false`, {
        method: 'POST',
        ua,
        body: JSON.stringify({ context: { client }, ...body }),
        headers: { 'Content-Type': 'application/json', 'X-Youtube-Client-Name': client.clientName === 'WEB' ? '1' : client.clientName === 'ANDROID' ? '3' : '5', 'X-Youtube-Client-Version': client.clientVersion },
        cacheTtlS: ttl,
    });
}
async function ytSearch(ctx, query, limit, since, until, sort) {
    const { sp, bucket, bucketDays } = searchParams(since);
    const windowDays = since !== undefined ? (Date.now() / 1000 - since) / 86400 : Infinity;
    const post = (items, notes) => {
        let out = items;
        if (bucket) {
            notes.push(`YouTube upload-date filter "${bucket}" applied server-side; dates are approximate (from "N days ago")`);
            // Only filter client-side when the asked window is clearly narrower than YouTube's bucket.
            if (windowDays < bucketDays * 0.75)
                out = filterWindow(ctx, out, since - 86400, until, 'client-side (±1 day, approximate dates)');
        }
        else if (since !== undefined)
            out = filterWindow(ctx, out, since, until, 'client-side (approximate dates)');
        if (until !== undefined && since === undefined)
            out = filterWindow(ctx, out, undefined, until);
        return sortItems(out, sort === 'recent' || sort === 'date' ? 'recent' : sort === 'views' ? 'top' : undefined).slice(0, limit);
    };
    const pages = async (first, notes) => {
        const all = [];
        let page = await first();
        all.push(...page.items);
        let n = 1;
        while (all.length < limit && page.continuation && n < 4) {
            page = parseSearchJson(await innertube(ctx, 'search', { continuation: page.continuation }, WEB_CLIENT, 'browser'));
            all.push(...page.items);
            n++;
        }
        return { items: post(all, notes), next: page.continuation ?? null, notes };
    };
    return fallback(ctx, [
        {
            name: 'innertube-search',
            run: () => pages(async () => {
                if (ctx.upstreamCursor)
                    return parseSearchJson(await innertube(ctx, 'search', { continuation: ctx.upstreamCursor }, WEB_CLIENT, 'browser'));
                return parseSearchJson(await innertube(ctx, 'search', { query, params: sp }, WEB_CLIENT, 'browser'));
            }, []),
        },
        {
            name: 'html-search',
            run: () => pages(async () => {
                const r = await ctx.http(`${YT}/results?${qs({ search_query: query, sp })}`, { ua: 'browser', cacheTtlS: 600 });
                return parseSearchHtml(r.text);
            }, []),
        },
        {
            name: 'yt-dlp',
            skip: ytDlpAvailable(),
            run: async () => {
                const out = await ytDlp(['--flat-playlist', '-J', '--playlist-end', String(Math.min(50, limit)), `${YT}/results?${qs({ search_query: query, sp })}`]);
                const d = JSON.parse(out);
                const items = (d.entries ?? []).map((e) => ({
                    source: 'youtube',
                    kind: 'video',
                    id: e.id,
                    url: `${YT}/watch?v=${e.id}`,
                    title: e.title,
                    author: e.channel ?? e.uploader,
                    created_at: e.timestamp ? isoFromEpoch(e.timestamp) : undefined,
                    date_precision: e.timestamp ? 'exact' : undefined,
                    score: e.view_count ?? undefined,
                    engagement: e.view_count !== undefined ? { views: e.view_count } : undefined,
                    extra: { length_s: e.duration },
                }));
                const notes = ['results via yt-dlp (fallback)'];
                return { items: post(items, notes), notes };
            },
        },
    ]);
}
export function pickTrack(tracks, lang) {
    if (!tracks.length)
        return null;
    const l = lang.toLowerCase();
    const manual = tracks.filter((t) => t.kind !== 'asr');
    const asr = tracks.filter((t) => t.kind === 'asr');
    const byLang = (ts) => ts.find((t) => t.languageCode.toLowerCase() === l) ?? ts.find((t) => t.languageCode.toLowerCase().startsWith(`${l}-`));
    const exact = byLang(manual) ?? byLang(asr);
    if (exact)
        return { track: exact, uncertain: false };
    // No track in the requested language: take the original-audio ASR track, else the first one, and say so.
    return { track: asr[0] ?? tracks[0], uncertain: true };
}
export function parseTimedText(body) {
    const t = body.trim();
    if (t.startsWith('{')) {
        const d = JSON.parse(t);
        return (d.events ?? [])
            .filter((e) => Array.isArray(e.segs))
            .map((e) => ({ startMs: e.tStartMs ?? 0, text: e.segs.map((s) => s.utf8 ?? '').join('').replace(/\s+/g, ' ').trim() }))
            .filter((c) => c.text);
    }
    const cues = [];
    // srv3: <p t="ms" d="ms">text or <s>..</s></p>; srv1: <text start="s" dur="s">text</text>
    for (const m of t.matchAll(/<p\s+t="(\d+)"[^>]*>([\s\S]*?)<\/p>/g)) {
        const text = decodeEntities(m[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
        if (text)
            cues.push({ startMs: Number(m[1]), text });
    }
    if (!cues.length)
        for (const m of t.matchAll(/<text\s+start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g)) {
            const text = decodeEntities(decodeEntities(m[2])).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
            if (text)
                cues.push({ startMs: Math.round(Number(m[1]) * 1000), text });
        }
    return cues;
}
export function stamp(ms) {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
/** Join cues into ~30 s paragraphs, each prefixed with a [m:ss] stamp the agent can cite (&t=Ns). */
export function cuesToText(cues, every = 30_000) {
    const out = [];
    let cur = [];
    let start = -1;
    for (const c of cues) {
        if (start < 0)
            start = c.startMs;
        if (c.startMs - start >= every && cur.length) {
            out.push(`[${stamp(start)}] ${cur.join(' ')}`);
            cur = [];
            start = c.startMs;
        }
        cur.push(c.text);
    }
    if (cur.length)
        out.push(`[${stamp(start)}] ${cur.join(' ')}`);
    return out.join('\n');
}
function playability(p, id) {
    const st = p?.playabilityStatus?.status;
    if (!st || st === 'OK')
        return;
    const reason = p.playabilityStatus.reason ?? st;
    if (st === 'LOGIN_REQUIRED' && /bot/i.test(reason))
        throw new SidedoorError('blocked', `YouTube: ${reason}`);
    if (st === 'LOGIN_REQUIRED')
        throw new SidedoorError('auth_required', `YouTube: ${reason} (age-restricted or private)`);
    if (st === 'ERROR' || st === 'UNPLAYABLE')
        throw new SidedoorError(/unavailable|removed|private|does not exist/i.test(reason) ? 'not_found' : 'upstream_error', `YouTube ${id}: ${reason}`);
    throw new SidedoorError('upstream_error', `YouTube ${id}: ${st} ${reason}`);
}
export function videoFromPlayer(p, id) {
    const vd = p.videoDetails ?? {};
    if (vd.videoId && vd.videoId !== id)
        throw new SidedoorError('mismatch', `asked for video ${id}, player returned ${vd.videoId}`);
    const views = vd.viewCount !== undefined ? Number(vd.viewCount) : undefined;
    return {
        source: 'youtube',
        kind: 'video',
        id,
        url: `${YT}/watch?v=${id}`,
        title: vd.title,
        author: vd.author,
        score: views,
        engagement: views !== undefined ? { views } : undefined,
        extra: { channel_id: vd.channelId, length_s: vd.lengthSeconds ? Number(vd.lengthSeconds) : undefined, description: vd.shortDescription?.slice(0, 600), is_live: vd.isLiveContent || undefined },
    };
}
export function watchMeta(next) {
    let published;
    let continuation;
    walk(next, (k, v) => {
        if (k === 'videoPrimaryInfoRenderer')
            published ??= runsText(v?.dateText);
        if (k === 'itemSectionRenderer' && v?.targetId === 'comments-section') {
            walk(v, (k2, v2) => {
                if (k2 === 'continuationCommand')
                    continuation ??= v2?.token;
            });
        }
    });
    if (!published)
        walk(next, (k, v) => (k === 'dateText' ? (published ??= runsText(v)) : undefined));
    return { published, continuation };
}
async function transcriptFromPlayer(ctx, id, client, ua, lang) {
    const p = await innertube(ctx, 'player', { videoId: id, contentCheckOk: true, racyCheckOk: true }, client, ua, 3600);
    playability(p, id);
    const video = videoFromPlayer(p, id);
    const tracks = p?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
    const picked = pickTrack(tracks, lang);
    if (!picked)
        return { video, meta: { transcript: 'none (the video has no captions)' } };
    const u = new URL(picked.track.baseUrl);
    u.searchParams.set('fmt', 'json3');
    const r = await ctx.http(u.toString(), { ua, cacheTtlS: 86400 });
    if (!r.text.trim())
        throw new SidedoorError('blocked', 'YouTube returned an empty caption file (PO token required for this client)');
    const cues = parseTimedText(r.text);
    if (!cues.length)
        throw new SidedoorError('upstream_error', 'caption file parsed to 0 cues');
    return {
        video,
        text: cuesToText(cues),
        meta: {
            transcript_lang: picked.track.languageCode,
            transcript_kind: picked.track.kind === 'asr' ? 'auto-generated' : 'manual',
            ...(picked.uncertain ? { transcript_note: `no "${lang}" track; used ${picked.track.languageCode} (${picked.track.kind === 'asr' ? 'auto' : 'manual'})` } : {}),
            transcript_cues: cues.length,
        },
    };
}
async function ytRead(ctx, input) {
    const id = parseVideoId(input);
    const lang = ctx.str('lang') ?? 'en';
    const wantTranscript = !ctx.bool('no-transcript');
    const finish = async (res) => {
        const v = res.video;
        // One light WEB `next` call gives the exact publish date (ANDROID player omits it).
        try {
            const nx = await innertube(ctx, 'next', { videoId: id }, WEB_CLIENT, 'browser', 3600);
            const m = watchMeta(nx);
            const iso = isoFromDayText(m.published?.replace(/^(Premiered|Streamed live on|Started streaming on)\s+/i, ''));
            if (iso) {
                v.created_at = iso;
                v.date_precision = 'day';
            }
        }
        catch {
            ctx.note('publish date unavailable (watch-next call failed)');
        }
        v.text = wantTranscript ? res.text : undefined;
        v.extra = { ...v.extra, ...res.meta };
        if (wantTranscript && !res.text)
            ctx.note(String(res.meta.transcript ?? 'no transcript'));
        return { items: [v] };
    };
    return fallback(ctx, [
        { name: 'innertube-android', run: async () => finish(await transcriptFromPlayer(ctx, id, ANDROID_CLIENT, 'android', lang)) },
        { name: 'innertube-ios', run: async () => finish(await transcriptFromPlayer(ctx, id, IOS_CLIENT, 'ios', lang)) },
        {
            name: 'yt-dlp',
            skip: ytDlpAvailable(),
            run: async () => {
                const dir = mkdtempSync(join(tmpdir(), 'sidedoor-yt-'));
                try {
                    const json = await ytDlp(['--skip-download', '-J', `${YT}/watch?v=${id}`]);
                    const d = JSON.parse(json);
                    if (d.id !== id)
                        throw new SidedoorError('mismatch', `yt-dlp returned ${d.id}`);
                    let text;
                    const meta = {};
                    if (wantTranscript) {
                        await ytDlp(['--skip-download', '--write-subs', '--write-auto-subs', '--sub-langs', `${lang}.*,${lang}`, '--sub-format', 'json3', '-o', join(dir, 'v.%(ext)s'), `${YT}/watch?v=${id}`]);
                        const f = readdirSync(dir).find((n) => n.endsWith('.json3'));
                        if (f) {
                            text = cuesToText(parseTimedText(readFileSync(join(dir, f), 'utf8')));
                            meta.transcript_lang = f.split('.').slice(-2, -1)[0];
                        }
                        else
                            meta.transcript = `none in "${lang}" via yt-dlp`;
                    }
                    return {
                        items: [
                            {
                                source: 'youtube',
                                kind: 'video',
                                id,
                                url: `${YT}/watch?v=${id}`,
                                title: d.title,
                                author: d.channel ?? d.uploader,
                                created_at: d.timestamp ? isoFromEpoch(d.timestamp) : isoFromAny(d.upload_date?.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3')),
                                date_precision: 'exact',
                                score: d.view_count,
                                comments: d.comment_count ?? undefined,
                                engagement: { views: d.view_count, likes: d.like_count, comments: d.comment_count },
                                text,
                                extra: { channel_id: d.channel_id, length_s: d.duration, ...meta },
                            },
                        ],
                    };
                }
                finally {
                    rmSync(dir, { recursive: true, force: true });
                }
            },
        },
    ]);
}
export function parseCommentMutations(d, videoId, now = Date.now()) {
    const items = [];
    for (const m of d?.frameworkUpdates?.entityBatchUpdate?.mutations ?? []) {
        const c = m?.payload?.commentEntityPayload;
        if (!c?.properties?.commentId)
            continue;
        const p = c.properties;
        const likes = parseIntLoose(c.toolbar?.likeCountNotliked);
        const replies = parseIntLoose(c.toolbar?.replyCount);
        items.push({
            source: 'youtube',
            kind: 'comment',
            id: p.commentId,
            url: `${YT}/watch?v=${videoId}&lc=${p.commentId}`,
            text: p.content?.content,
            author: c.author?.displayName,
            created_at: parseRelative(p.publishedTime, now),
            date_precision: 'approx',
            score: likes ?? 0,
            comments: replies ?? 0,
            depth: (p.replyLevel ?? 0) + 1,
            parent_id: videoId,
            extra: { published_text: p.publishedTime },
        });
    }
    let continuation;
    walk(d?.onResponseReceivedEndpoints, (k, v) => {
        if (k === 'continuationCommand')
            continuation = v?.token;
    });
    return { items, continuation };
}
async function ytComments(ctx, input) {
    const id = parseVideoId(input);
    const limit = ctx.limit(40, 500);
    const sort = ctx.str('sort') ?? 'top';
    return fallback(ctx, [
        {
            name: 'innertube-next',
            run: async () => {
                let token = ctx.upstreamCursor;
                if (!token) {
                    const nx = await innertube(ctx, 'next', { videoId: id }, WEB_CLIENT, 'browser', 3600);
                    token = watchMeta(nx).continuation;
                    if (!token)
                        throw new SidedoorError('not_found', 'no comment section (comments disabled or video unavailable)');
                }
                const all = [];
                let pages = 0;
                let next;
                let switchedToNew = false;
                while (token && all.length < limit && pages < 12) {
                    const d = await innertube(ctx, 'next', { continuation: token }, WEB_CLIENT, 'browser', 600);
                    pages++;
                    if (sort === 'new' && !switchedToNew && pages === 1) {
                        let newToken;
                        walk(d, (k, v) => {
                            if (k === 'sortFilterSubMenuRenderer')
                                newToken = v?.subMenuItems?.[1]?.serviceEndpoint?.continuationCommand?.token;
                        });
                        switchedToNew = true;
                        if (newToken) {
                            token = newToken;
                            continue;
                        }
                        ctx.note('newest-first sort token not found; showing top comments');
                    }
                    const page = parseCommentMutations(d, id);
                    all.push(...page.items);
                    next = page.continuation;
                    if (!page.items.length)
                        break;
                    token = next;
                }
                return { items: all.slice(0, limit), next: next ?? null, notes: ['top-level comments only (replies not expanded); dates are approximate'] };
            },
        },
        {
            name: 'yt-dlp',
            skip: ytDlpAvailable(),
            run: async () => {
                const out = await ytDlp(['--skip-download', '--write-comments', '-J', '--extractor-args', `youtube:max_comments=${limit},all,0;comment_sort=${sort === 'new' ? 'new' : 'top'}`, `${YT}/watch?v=${id}`], 120_000);
                const d = JSON.parse(out);
                return {
                    items: (d.comments ?? []).slice(0, limit).map((c) => ({
                        source: 'youtube',
                        kind: 'comment',
                        id: c.id,
                        url: `${YT}/watch?v=${id}&lc=${c.id}`,
                        text: c.text,
                        author: c.author,
                        created_at: isoFromEpoch(c.timestamp),
                        date_precision: 'approx',
                        score: c.like_count ?? 0,
                        depth: c.parent && c.parent !== 'root' ? 2 : 1,
                        parent_id: c.parent && c.parent !== 'root' ? c.parent : id,
                    })),
                };
            },
        },
    ]);
}
export function parseChannelRss(xml) {
    return xmlEntries(xml, 'entry').map((e) => {
        const id = xmlText(e, 'yt:videoId') ?? '';
        const views = pick(/<media:statistics views="(\d+)"/, e);
        const rating = pick(/<media:starRating count="(\d+)"/, e);
        return {
            source: 'youtube',
            kind: 'video',
            id,
            url: `${YT}/watch?v=${id}`,
            title: xmlText(e, 'title'),
            text: xmlText(e, 'media:description')?.slice(0, 500),
            author: xmlText(xmlText(e, 'author') ?? '', 'name') ?? pick(/<name>([^<]+)<\/name>/, e),
            created_at: isoFromAny(xmlText(e, 'published')),
            date_precision: 'exact',
            score: views ? Number(views) : undefined,
            engagement: { ...(views ? { views: Number(views) } : {}), ...(rating ? { likes: Number(rating) } : {}) },
        };
    });
}
async function ytChannel(ctx, input) {
    let channelId = /UC[A-Za-z0-9_-]{22}/.exec(input)?.[0];
    if (!channelId) {
        const handle = input.startsWith('@') ? input : /youtube\.com\/(@[^/?#]+)/.exec(input)?.[1] ?? `@${input.replace(/^@/, '')}`;
        const d = await innertube(ctx, 'navigation/resolve_url', { url: `${YT}/${handle}` }, WEB_CLIENT, 'browser', 86400).catch(() => null);
        channelId = d?.endpoint?.browseEndpoint?.browseId;
        if (!channelId) {
            const r = await ctx.http(`${YT}/${handle}`, { ua: 'browser', cacheTtlS: 86400 });
            channelId = pick(/"channelId":"(UC[A-Za-z0-9_-]{22})"/, r.text) ?? pick(/channel\/(UC[A-Za-z0-9_-]{22})/, r.text);
        }
        if (!channelId)
            throw new SidedoorError('not_found', `could not resolve YouTube channel ${handle}`);
    }
    const limit = ctx.limit(15, 15);
    return fallback(ctx, [
        {
            name: 'channel-rss',
            run: async () => {
                const r = await ctx.http(`${YT}/feeds/videos.xml?channel_id=${channelId}`, { cacheTtlS: 900 });
                return { items: filterWindow(ctx, parseChannelRss(r.text), ctx.since(), ctx.until()).slice(0, limit), notes: ['channel RSS lists the 15 newest uploads'] };
            },
        },
        {
            name: 'yt-dlp',
            skip: ytDlpAvailable(),
            run: async () => {
                const d = JSON.parse(await ytDlp(['--flat-playlist', '-J', '--playlist-end', String(limit), `${YT}/channel/${channelId}/videos`]));
                return {
                    items: (d.entries ?? []).map((e) => ({ source: 'youtube', kind: 'video', id: e.id, url: `${YT}/watch?v=${e.id}`, title: e.title, score: e.view_count ?? undefined })),
                    notes: ['yt-dlp channel listing has no exact dates'],
                };
            },
        },
    ]);
}
export const youtube = {
    name: 'youtube',
    aliases: ['yt'],
    summary: 'YouTube over plain HTTP: date-filtered search, transcripts (innertube ANDROID/IOS), comments, channel uploads; yt-dlp optional',
    inDefaultSearch: true,
    commands: {
        search: {
            usage: 'youtube search QUERY [--since 7d] [--sort relevance|recent|views] [--limit 20]',
            summary: 'innertube search with the upload-date filter -> results page -> yt-dlp',
            run: (ctx, a) => ytSearch(ctx, requireArg(a, 0, 'QUERY', youtube.commands.search.usage), ctx.limit(20, 100), ctx.since(), ctx.until(), ctx.str('sort')),
        },
        read: {
            usage: 'youtube read ID|URL [--lang en] [--no-transcript]',
            summary: 'video details + timestamped transcript: innertube ANDROID -> IOS -> yt-dlp',
            run: (ctx, a) => ytRead(ctx, requireArg(a, 0, 'ID or URL', youtube.commands.read.usage)),
        },
        comments: {
            usage: 'youtube comments ID|URL [--limit 40] [--sort top|new]',
            summary: 'top-level comments: innertube next -> yt-dlp',
            run: (ctx, a) => ytComments(ctx, requireArg(a, 0, 'ID or URL', youtube.commands.comments.usage)),
        },
        channel: {
            usage: 'youtube channel @handle|UC...|URL [--since 30d]',
            summary: 'newest uploads via channel RSS',
            run: (ctx, a) => ytChannel(ctx, requireArg(a, 0, 'channel', youtube.commands.channel.usage)),
        },
    },
    search: (ctx, query, o) => ytSearch(ctx, query, o.limit, o.since, o.until),
    checks: [
        {
            capability: 'search',
            run: async (ctx) => ({ items: parseSearchJson(await innertube(ctx, 'search', { query: 'rust programming', params: searchParams(Date.now() / 1000 - 7 * 86400).sp }, WEB_CLIENT, 'browser', 0)).items.slice(0, 1) }),
        },
        {
            capability: 'transcript',
            run: async (ctx) => {
                const r = await transcriptFromPlayer(ctx, 'jNQXAC9IVRw', ANDROID_CLIENT, 'android', 'en');
                if (!r.text)
                    throw new SidedoorError('upstream_error', 'player OK but no transcript track');
                return { items: [r.video] };
            },
        },
        {
            capability: 'comments',
            run: async (ctx) => {
                const nx = await innertube(ctx, 'next', { videoId: 'jNQXAC9IVRw' }, WEB_CLIENT, 'browser', 0);
                const tok = watchMeta(nx).continuation;
                if (!tok)
                    throw new SidedoorError('upstream_error', 'no comment continuation token');
                return { items: parseCommentMutations(await innertube(ctx, 'next', { continuation: tok }, WEB_CLIENT, 'browser', 0), 'jNQXAC9IVRw').items.slice(0, 1) };
            },
        },
        {
            capability: 'channel',
            run: async (ctx) => ({ items: parseChannelRss((await ctx.http(`${YT}/feeds/videos.xml?channel_id=UCXUPKJO5MZQN11PqgIvyuvQ`, { cacheTtlS: 0 })).text).slice(0, 1) }),
        },
    ],
    matchUrl: (u) => {
        if (!/(^|\.)(youtube\.com|youtu\.be)$/.test(u.hostname))
            return null;
        if (/\/(@|channel\/)/.test(u.pathname))
            return { command: 'channel', args: [u.toString()] };
        try {
            return { command: 'read', args: [parseVideoId(u.toString())] };
        }
        catch {
            return null;
        }
    },
};
