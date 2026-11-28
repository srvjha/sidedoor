import { fallback } from '../core/context.js';
import { isoFromAny, parseRelative } from '../core/dates.js';
import { qs } from '../core/http.js';
import { chunksAfter, decodeEntities, htmlToText, jsonLd, parseIntLoose, pick, stripTags } from '../core/html.js';
import { filterWindow } from '../core/items.js';
import { SidedoorError } from '../core/types.js';
import { requireArg } from './types.js';
import { parseJina } from './web.js';
const LI = 'https://www.linkedin.com';
export function activityId(input) {
    return /(?:activity|share|ugcPost)[-:](\d{16,22})/.exec(input)?.[1];
}
function stat(s, type) {
    const arr = Array.isArray(s) ? s : s ? [s] : [];
    const hit = arr.find((x) => String(x?.interactionType ?? '').includes(type));
    return hit ? Number(hit.userInteractionCount) : undefined;
}
function personName(a) {
    if (!a)
        return undefined;
    if (Array.isArray(a))
        return personName(a[0]);
    return a.name ?? a.alternateName;
}
export function parsePostHtml(html, url) {
    const ld = jsonLd(html).find((o) => /SocialMediaPosting|Article|NewsArticle|BlogPosting/.test(String(o?.['@type'])));
    if (!ld) {
        if (/authwall|Sign in to view|Join LinkedIn|Join now to see/i.test(html))
            throw new SidedoorError('blocked', 'LinkedIn served a login wall instead of the post');
        throw new SidedoorError('upstream_error', 'LinkedIn page had no post data (JSON-LD missing)');
    }
    const id = activityId(url) ?? activityId(String(ld['@id'] ?? '')) ?? url;
    const likes = stat(ld.interactionStatistic, 'LikeAction');
    const commentCount = ld.commentCount !== undefined ? Number(ld.commentCount) : stat(ld.interactionStatistic, 'CommentAction');
    const post = {
        source: 'linkedin',
        kind: 'post',
        id,
        url: url.split('?')[0],
        title: ld.headline && ld.headline !== ld.text ? stripTags(ld.headline).slice(0, 200) : undefined,
        text: ld.articleBody ?? ld.text,
        author: personName(ld.author),
        created_at: isoFromAny(ld.datePublished),
        date_precision: 'exact',
        score: likes,
        comments: commentCount,
        engagement: { ...(likes !== undefined ? { reactions: likes } : {}), ...(commentCount !== undefined ? { comments: commentCount } : {}) },
        extra: { type: ld['@type'], ...(ld.author?.url ? { author_url: ld.author.url } : {}) },
    };
    const comments = (Array.isArray(ld.comment) ? ld.comment : []).map((c, i) => ({
        source: 'linkedin',
        kind: 'comment',
        id: `${id}-c${i + 1}`,
        url: post.url,
        text: c.text,
        author: personName(c.author),
        created_at: isoFromAny(c.datePublished),
        date_precision: 'exact',
        score: stat(c.interactionStatistic, 'LikeAction'),
        depth: 1,
        parent_id: id,
    }));
    return { post, comments, commentCount };
}
export function parseEmbedHtml(html, id, url) {
    // The embed card's visible text is rendered client-side; the server HTML carries it in og/twitter meta tags.
    const meta = (name) => pick(new RegExp(`<meta[^>]+(?:property|name)="${name}"[^>]+content="([^"]*)"`), html);
    const desc = meta('og:description') ?? meta('twitter:description') ?? meta('description')?.replace(/\s*\|\s*\d[\d,]* comments? on LinkedIn$/, '');
    const commentary = pick(/class="[^"]*main-feed-activity-embed-card__commentary[^"]*"[^>]*>([\s\S]*?)<\/p>/, html);
    const text = commentary ? htmlToText(commentary) : desc ? decodeEntities(desc).trim() : '';
    if (!text)
        throw new SidedoorError('upstream_error', 'LinkedIn embed had no post text');
    // og:title looks like "Pika | 396 likes · 23 comments | LinkedIn"
    const title = decodeEntities(meta('og:title') ?? meta('twitter:title') ?? '');
    const reactions = parseIntLoose(pick(/([\d,.]+[kKmM]?)\s+(?:likes?|reactions?)/, title)) ?? parseIntLoose(pick(/social-actions__reaction-count"?[^>]*>\s*([\d,.kKmM]+)\s*</, html));
    const comments = parseIntLoose(pick(/([\d,.]+[kKmM]?)\s+comments?/, title)) ?? parseIntLoose(pick(/data-num-comments="(\d+)"/, html));
    const author = title.split(' | ')[0]?.trim() || stripTags(pick(/<a[^>]*class="[^"]*entity-lockup__title[^"]*"[^>]*>([\s\S]*?)<\/a>/, html) ?? '') || undefined;
    const age = stripTags(pick(/<time[^>]*>([\s\S]*?)<\/time>/, html) ?? '');
    return {
        source: 'linkedin',
        kind: 'post',
        id,
        url,
        text,
        author,
        created_at: parseRelative(age ? `${age} ago` : undefined),
        date_precision: 'approx',
        score: reactions,
        comments,
        engagement: { ...(reactions !== undefined ? { reactions } : {}), ...(comments !== undefined ? { comments } : {}) },
        extra: { via: 'embed', age_text: age || undefined },
    };
}
function liBlockCheck(status, finalUrl) {
    if (status === 999)
        throw new SidedoorError('blocked', 'LinkedIn bot-blocked this request (HTTP 999); slow down');
    if (/\/(authwall|login|checkpoint|signup)/.test(finalUrl))
        throw new SidedoorError('blocked', 'LinkedIn redirected to a login wall');
}
async function liRead(ctx, input) {
    let url;
    const act = activityId(input);
    if (/^https?:\/\//.test(input))
        url = input;
    else if (act)
        url = `${LI}/feed/update/urn:li:activity:${act}/`;
    else
        throw new SidedoorError('usage', `not a LinkedIn post URL or activity id: "${input}"`);
    const u = new URL(url);
    if (!/linkedin\.com$/.test(u.hostname))
        throw new SidedoorError('usage', 'not a linkedin.com URL');
    if (/^\/(in|company|school)\//.test(u.pathname)) {
        throw new SidedoorError('usage', 'LinkedIn profiles and company pages are login/bot-walled (HTTP 999/403); sidedoor reads public posts, articles (/pulse/) and jobs only');
    }
    const { comments: maxComments } = ctx.treeOpts(20, 1);
    return fallback(ctx, [
        {
            name: 'post-jsonld',
            run: async () => {
                const r = await ctx.http(url, { ua: 'browser', okStatus: [999], cacheTtlS: 900, retries: 0 });
                liBlockCheck(r.status, r.url);
                const { post, comments, commentCount } = parsePostHtml(r.text, url);
                const shown = comments.slice(0, maxComments);
                const notes = [];
                if (commentCount !== undefined && commentCount > shown.length)
                    notes.push(`LinkedIn's public page exposes ${comments.length} of ${commentCount} comments; the rest need a login`);
                return { items: [post, ...shown], total: commentCount, notes };
            },
        },
        {
            name: 'embed',
            skip: act ? null : 'no activity id in the URL',
            run: async () => {
                const r = await ctx.http(`${LI}/embed/feed/update/urn:li:activity:${act}`, { ua: 'browser', okStatus: [999], cacheTtlS: 900, retries: 0 });
                liBlockCheck(r.status, r.url);
                return { items: [parseEmbedHtml(r.text, act, url)], notes: ['embed fallback: no comments, approximate date'] };
            },
        },
        {
            name: 'jina-reader',
            run: async () => {
                const r = await ctx.http(`https://r.jina.ai/${url}`, { headers: { Accept: 'text/plain' }, cacheTtlS: 1800, timeoutMs: 20_000 });
                const it = parseJina(r.text, url);
                if ((it.text ?? '').length < 300 && /sign in|join now|log in/i.test(it.text ?? ''))
                    throw new SidedoorError('blocked', 'Jina got the LinkedIn login wall');
                return { items: [{ ...it, source: 'linkedin', kind: 'post', id: act ?? url }], notes: ['read through r.jina.ai (no counts)'] };
            },
        },
    ]);
}
export function parseJobCards(html) {
    return chunksAfter(html, /<li>/)
        .map((c) => {
        const id = pick(/urn:li:jobPosting:(\d+)/, c);
        if (!id)
            return null;
        const href = pick(/class="base-card__full-link[^"]*"[^>]*href="([^"]+)"/, c) ?? pick(/href="(https:\/\/[^"]*\/jobs\/view\/[^"]+)"/, c);
        const date = pick(/<time[^>]*datetime="([^"]+)"/, c);
        const benefits = stripTags(pick(/job-posting-benefits__text[^>]*>([\s\S]*?)<\/span>/, c) ?? '');
        const salary = stripTags(pick(/job-search-card__salary-info[^>]*>([\s\S]*?)<\/span>/, c) ?? '');
        return {
            source: 'linkedin',
            kind: 'job',
            id,
            url: href ? href.split('?')[0] : `${LI}/jobs/view/${id}/`,
            title: stripTags(pick(/<h3 class="base-search-card__title">([\s\S]*?)<\/h3>/, c) ?? ''),
            author: stripTags(pick(/<h4 class="base-search-card__subtitle">([\s\S]*?)<\/h4>/, c) ?? '') || undefined,
            created_at: isoFromAny(date),
            date_precision: 'day',
            extra: {
                company: stripTags(pick(/<h4 class="base-search-card__subtitle">([\s\S]*?)<\/h4>/, c) ?? '') || undefined,
                location: stripTags(pick(/job-search-card__location">([\s\S]*?)<\/span>/, c) ?? '') || undefined,
                ...(benefits ? { benefits } : {}),
                ...(salary ? { salary } : {}),
            },
        };
    })
        .filter(Boolean);
}
export function parseJobDetail(html, id) {
    const title = stripTags(pick(/<h2[^>]*class="[^"]*top-card-layout__title[^"]*"[^>]*>([\s\S]*?)<\/h2>/, html) ?? '');
    if (!title)
        throw new SidedoorError('not_found', `LinkedIn job ${id} has no public detail page (expired or removed)`);
    const desc = pick(/<div class="show-more-less-html__markup[^"]*">([\s\S]*?)<\/div>/, html);
    const criteria = {};
    for (const m of html.matchAll(/description__job-criteria-subheader">([\s\S]*?)<\/h3>[\s\S]*?description__job-criteria-text[^>]*>([\s\S]*?)<\/span>/g))
        criteria[stripTags(m[1])] = stripTags(m[2]);
    const posted = stripTags(pick(/posted-time-ago__text[^>]*>([\s\S]*?)<\/span>/, html) ?? '');
    const applicants = stripTags(pick(/num-applicants__caption[^>]*>([\s\S]*?)<\/(?:span|figcaption)>/, html) ?? '');
    const company = stripTags(pick(/topcard__org-name-link[^>]*>([\s\S]*?)<\/a>/, html) ?? '');
    return {
        source: 'linkedin',
        kind: 'job',
        id,
        url: `${LI}/jobs/view/${id}/`,
        title,
        text: htmlToText(desc),
        author: company || undefined,
        created_at: parseRelative(posted),
        date_precision: 'approx',
        extra: {
            company: company || undefined,
            location: stripTags(pick(/topcard__flavor topcard__flavor--bullet[^>]*>([\s\S]*?)<\/span>/, html) ?? pick(/topcard__flavor--bullet">([\s\S]*?)<\/span>/, html) ?? '') || undefined,
            posted_text: posted || undefined,
            applicants: applicants || undefined,
            ...criteria,
        },
    };
}
async function liJobs(ctx, keywords) {
    const limit = ctx.limit(25, 100);
    const since = ctx.since();
    const tpr = since !== undefined ? `r${Math.max(3600, Math.round(Date.now() / 1000 - since))}` : undefined;
    return fallback(ctx, [
        {
            name: 'jobs-guest-api',
            run: async () => {
                const items = [];
                const startAt = ctx.upstreamCursor ? Number(ctx.upstreamCursor) : 0;
                let start = startAt;
                for (let page = 0; page < 6 && items.length < limit; page++) {
                    const r = await ctx.http(`${LI}/jobs-guest/jobs/api/seeMoreJobPostings/search?${qs({ keywords, location: ctx.str('location'), f_TPR: tpr, f_WT: ctx.bool('remote') ? 2 : undefined, start })}`, { ua: 'browser', okStatus: [400, 999], cacheTtlS: 900, retries: 0 });
                    if (r.status === 999) {
                        if (items.length)
                            break;
                        throw new SidedoorError('blocked', 'LinkedIn bot-blocked the jobs request (HTTP 999)');
                    }
                    if (r.status === 400 || !r.text.trim())
                        break;
                    const got = parseJobCards(r.text);
                    if (!got.length)
                        break;
                    items.push(...got);
                    start += got.length;
                }
                const seen = new Set();
                const uniq = items.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
                return {
                    items: filterWindow(ctx, uniq, since !== undefined ? since - 86400 : undefined, undefined, 'client-side (day precision)').slice(0, limit),
                    next: uniq.length >= limit ? String(start) : null,
                    notes: tpr ? [`LinkedIn f_TPR=${tpr} (posted within the window) applied server-side`] : [],
                };
            },
        },
    ]);
}
export const linkedin = {
    name: 'linkedin',
    aliases: ['li'],
    summary: 'LinkedIn without login: public posts/articles (JSON-LD, embed, reader) and guest job search with a posted-within filter',
    commands: {
        read: {
            usage: 'linkedin read URL|ACTIVITY_ID [--comments 20]',
            summary: 'a public post or /pulse/ article with counts and the public comments',
            run: (ctx, a) => liRead(ctx, requireArg(a, 0, 'URL', linkedin.commands.read.usage)),
        },
        jobs: {
            usage: 'linkedin jobs KEYWORDS [--location India] [--since 1d|7d|30d] [--remote] [--limit 25]',
            summary: 'guest jobs search (no login), newest postings with dates',
            run: (ctx, a) => liJobs(ctx, requireArg(a, 0, 'KEYWORDS', linkedin.commands.jobs.usage)),
        },
        job: {
            usage: 'linkedin job ID|URL',
            summary: 'full job description and criteria',
            run: async (ctx, a) => {
                const raw = requireArg(a, 0, 'ID', 'linkedin job ID|URL');
                const id = /(\d{8,12})/.exec(raw)?.[1];
                if (!id)
                    throw new SidedoorError('usage', `not a LinkedIn job id or URL: "${raw}"`);
                return fallback(ctx, [
                    {
                        name: 'jobs-guest-api',
                        run: async () => {
                            const r = await ctx.http(`${LI}/jobs-guest/jobs/api/jobPosting/${id}`, { ua: 'browser', okStatus: [404, 999], cacheTtlS: 3600, retries: 0 });
                            if (r.status === 999)
                                throw new SidedoorError('blocked', 'LinkedIn bot-blocked this request (HTTP 999)');
                            if (r.status === 404)
                                throw new SidedoorError('not_found', `LinkedIn job ${id} not found`);
                            return { items: [parseJobDetail(r.text, id)] };
                        },
                    },
                ]);
            },
        },
    },
    checks: [
        {
            capability: 'read',
            run: async (ctx) => {
                const r = await ctx.http(`${LI}/embed/feed/update/urn:li:activity:7204256477832753153`, { ua: 'browser', okStatus: [999], cacheTtlS: 0, retries: 0 });
                liBlockCheck(r.status, r.url);
                return { items: [parseEmbedHtml(r.text, '7204256477832753153', `${LI}/feed/update/urn:li:activity:7204256477832753153/`)] };
            },
        },
        {
            capability: 'jobs',
            run: async (ctx) => {
                const r = await ctx.http(`${LI}/jobs-guest/jobs/api/seeMoreJobPostings/search?${qs({ keywords: 'engineer', f_TPR: 'r86400', start: 0 })}`, { ua: 'browser', okStatus: [999], cacheTtlS: 0, retries: 0 });
                if (r.status === 999)
                    throw new SidedoorError('blocked', 'HTTP 999');
                return { items: parseJobCards(r.text).slice(0, 1) };
            },
        },
        { capability: 'search', unavailable: () => 'LinkedIn has no public post search; discover posts with web search (site:linkedin.com/posts) and read them here', unavailableStatus: 'unavailable', run: async () => ({ items: [] }) },
    ],
    matchUrl: (u) => {
        if (!/(^|\.)linkedin\.com$/.test(u.hostname))
            return null;
        const job = /\/jobs\/view\/(?:[^/]*-)?(\d{8,12})/.exec(u.pathname) ?? (u.searchParams.get('currentJobId') ? [null, u.searchParams.get('currentJobId')] : null);
        if (job)
            return { command: 'job', args: [String(job[1])] };
        return { command: 'read', args: [u.toString()] };
    },
};
