import { fallback } from '../core/context.js';
import { dayString, isoFromAny, parseRelative } from '../core/dates.js';
import { qs } from '../core/http.js';
import { attr, chunksAfter, decodeEntities, htmlToText, pick, stripTags, xmlEntries, xmlText } from '../core/html.js';
import { filterWindow } from '../core/items.js';
import { SidedoorError } from '../core/types.js';
import { requireArg } from './types.js';
/** Brave freshness: pd/pw/pm/py for the HTML page, or a custom range for the API. */
export function braveFreshness(since, now = Date.now()) {
    if (since === undefined)
        return undefined;
    const days = (now / 1000 - since) / 86400;
    if (days <= 1.01)
        return 'pd';
    if (days <= 7.01)
        return 'pw';
    if (days <= 31.01)
        return 'pm';
    if (days <= 366)
        return 'py';
    return undefined;
}
export function parseBraveApi(d) {
    return (d?.web?.results ?? []).map((r) => ({
        title: stripTags(r.title ?? ''),
        url: r.url,
        description: r.description ? stripTags(r.description) : undefined,
        created_at: isoFromAny(r.page_age) ?? parseRelative(r.age),
        date_precision: r.page_age ? 'exact' : 'approx',
    }));
}
/** Parse the Brave results page. Brave now cloaks most result links (/go/v1/...); those are counted, not returned. */
export function parseBraveHtml(html, now = Date.now()) {
    const chunks = chunksAfter(html, /<div class="snippet[^"]*"[^>]*data-type="web"/);
    const results = [];
    let cloaked = 0;
    for (const c of chunks) {
        const href = pick(/<a href="([^"]+)"/, c);
        if (!href)
            continue;
        const titleTag = /<div class="title search-snippet-title[^"]*"[^>]*>/.exec(c)?.[0];
        const title = (titleTag && attr(titleTag, 'title')) || stripTags(pick(/search-snippet-title[^>]*>([\s\S]*?)<\/div>/, c) ?? '');
        if (!/^https?:\/\//.test(href)) {
            cloaked++;
            continue;
        }
        const age = pick(/<span class="t-secondary">([^<]*?)\s*-?\s*<\/span>/, c);
        const desc = pick(/<div class="(?:snippet-description|content)[^"]*"[^>]*>([\s\S]*?)<\/div>/, c) ?? pick(/inline-qa-question[^>]*>([\s\S]*?)<\/div>/, c);
        results.push({
            title,
            url: decodeEntities(href),
            description: desc ? stripTags(desc).replace(/^\d+ \w+ ago -\s*/, '') : undefined,
            created_at: parseRelative(age ?? undefined, now) ?? isoFromAny(age),
            date_precision: 'approx',
        });
    }
    return { results, cloaked };
}
export async function braveSearch(ctx, query, o) {
    const key = process.env.BRAVE_API_KEY;
    let route = '';
    const out = await fallback(ctx, [
        {
            name: 'brave-api',
            skip: key ? null : 'BRAVE_API_KEY not set (optional free key: https://brave.com/search/api/)',
            run: async () => {
                route = 'brave-api';
                let freshness = braveFreshness(o.since);
                if (o.since !== undefined && !freshness)
                    freshness = `${dayString(o.since)}to${dayString(Date.now() / 1000)}`;
                const d = await ctx.json(`https://api.search.brave.com/res/v1/web/search?${qs({ q: query, count: Math.min(20, o.count), freshness })}`, {
                    headers: { 'X-Subscription-Token': key, Accept: 'application/json' },
                    cacheTtlS: 900,
                });
                return { items: parseBraveApi(d).map((r) => toItem(r)) };
            },
        },
        {
            name: 'brave-html',
            run: async () => {
                route = 'brave-html';
                const tf = braveFreshness(o.since);
                const r = await ctx.http(`https://search.brave.com/search?${qs({ q: query, tf })}`, { ua: 'browser', cacheTtlS: 900, retries: 0 });
                const { results, cloaked } = parseBraveHtml(r.text);
                if (!results.length && cloaked) {
                    throw new SidedoorError('upstream_error', `Brave HTML returned ${cloaked} results but every link is cloaked (/go/v1/), so none can be cited`, {
                        hint: 'Set BRAVE_API_KEY (free tier) for real URLs, or use the harness WebSearch for discovery.',
                    });
                }
                const notes = cloaked ? [`brave-html: ${cloaked} result(s) had cloaked links and were dropped`] : [];
                return { items: results.map((x) => toItem(x)), notes };
            },
        },
    ]);
    return { results: out.items.map((i) => ({ title: i.title ?? '', url: i.url, description: i.text, created_at: i.created_at, date_precision: i.date_precision })), route };
}
function toItem(r, source = 'web') {
    return {
        source,
        kind: 'result',
        id: r.url,
        url: r.url,
        title: r.title,
        text: r.description,
        created_at: r.created_at,
        date_precision: r.date_precision,
    };
}
export function parseGoogleNews(xml) {
    return xmlEntries(xml, 'item').map((b) => {
        const link = xmlText(b, 'link') ?? '';
        const source = xmlText(b, 'source');
        const title = xmlText(b, 'title') ?? '';
        return {
            source: 'web',
            kind: 'result',
            id: link,
            url: link,
            title: source && title.endsWith(` - ${source}`) ? title.slice(0, -(source.length + 3)) : title,
            author: source,
            created_at: isoFromAny(xmlText(b, 'pubDate')),
            date_precision: 'exact',
            extra: { via: 'google-news' },
        };
    });
}
export function gnewsUrl(query, since) {
    let q = query;
    if (since !== undefined) {
        const days = Math.ceil((Date.now() / 1000 - since) / 86400);
        q += days <= 30 ? ` when:${Math.max(1, days)}d` : ` after:${dayString(since)}`;
    }
    return `https://news.google.com/rss/search?${qs({ q, hl: 'en-US', gl: 'US', ceid: 'US:en' })}`;
}
async function webSearch(ctx, query, limit, since, until, news = false) {
    const routes = [
        {
            name: 'brave',
            skip: news ? 'news mode' : null,
            run: async () => {
                const { results, route } = await braveSearch(ctx, query, { since, count: limit });
                ctx.note(`web results via ${route}`);
                return { items: filterWindow(ctx, results.slice(0, limit).map((r) => toItem(r)), since, until) };
            },
        },
        {
            name: 'google-news-rss',
            run: async () => {
                const r = await ctx.http(gnewsUrl(query, since), { cacheTtlS: 900 });
                const items = filterWindow(ctx, parseGoogleNews(r.text), since, until).slice(0, limit);
                return { items, notes: ['google-news-rss covers news sites only; links are news.google.com redirects to the article'] };
            },
        },
    ];
    return fallback(ctx, routes);
}
const LOGIN_WALL = /(log ?in|sign ?in|sign up|create an account|join now)\b/i;
export function parseJina(text, url) {
    const title = pick(/^Title:\s*(.+)$/m, text);
    const published = pick(/^Published Time:\s*(.+)$/m, text);
    const i = text.indexOf('Markdown Content:');
    const body = (i >= 0 ? text.slice(i + 'Markdown Content:'.length) : text).trim();
    return {
        source: 'web',
        kind: 'page',
        id: url,
        url,
        title: title?.trim(),
        text: body,
        created_at: isoFromAny(published),
        date_precision: published ? 'exact' : undefined,
        extra: { via: 'r.jina.ai' },
    };
}
export function parseHtmlPage(html, url) {
    const title = stripTags(pick(/<title[^>]*>([\s\S]*?)<\/title>/i, html) ?? '');
    const published = pick(/<meta[^>]+property="article:published_time"[^>]+content="([^"]+)"/i, html) ??
        pick(/<time[^>]+datetime="([^"]+)"/i, html);
    const main = pick(/<article[\s\S]*?>([\s\S]*?)<\/article>/i, html) ?? pick(/<main[\s\S]*?>([\s\S]*?)<\/main>/i, html) ?? pick(/<body[\s\S]*?>([\s\S]*)<\/body>/i, html) ?? html;
    return {
        source: 'web',
        kind: 'page',
        id: url,
        url,
        title: title || undefined,
        text: htmlToText(main),
        created_at: isoFromAny(published),
        date_precision: published ? 'exact' : undefined,
        extra: { via: 'direct' },
    };
}
function assertReadable(it, via) {
    const t = it.text ?? '';
    if (t.length < 700 && LOGIN_WALL.test(t)) {
        throw new SidedoorError('blocked', `${via} got a login wall instead of the page (${t.length} chars)`, {
            hint: 'This site needs a login for this page; sidedoor will not log in for you.',
        });
    }
    if (t.trim().length < 40)
        throw new SidedoorError('upstream_error', `${via} returned an almost empty page (${t.trim().length} chars)`);
    return it;
}
export async function webRead(ctx, url) {
    try {
        new URL(url);
    }
    catch {
        throw new SidedoorError('usage', `not a URL: "${url}"`);
    }
    return fallback(ctx, [
        {
            name: 'jina-reader',
            run: async () => {
                const r = await ctx.http(`https://r.jina.ai/${url}`, { headers: { Accept: 'text/plain' }, cacheTtlS: 1800, timeoutMs: 20_000 });
                return { items: [assertReadable(parseJina(r.text, url), 'r.jina.ai')], notes: ['page fetched through r.jina.ai (the URL is sent to Jina)'] };
            },
        },
        {
            name: 'direct',
            run: async () => {
                const r = await ctx.http(url, { ua: 'browser', cacheTtlS: 1800, timeoutMs: 15_000 });
                if (!/html|text\/plain/.test(r.contentType))
                    throw new SidedoorError('upstream_error', `unsupported content type ${r.contentType}`);
                const it = /html/.test(r.contentType) ? parseHtmlPage(r.text, url) : { ...parseHtmlPage('', url), text: r.text };
                return { items: [assertReadable(it, 'direct fetch')] };
            },
        },
    ]);
}
export const web = {
    name: 'web',
    summary: 'General web: Brave search (optional free BRAVE_API_KEY), Google News RSS fallback, page-to-text reader',
    commands: {
        search: {
            usage: 'web search QUERY [--since 7d] [--site example.com] [--limit 10]',
            summary: 'Brave API (BRAVE_API_KEY) -> Brave HTML (low volume) -> Google News RSS',
            run: (ctx, a) => {
                const site = ctx.str('site');
                const q = requireArg(a, 0, 'QUERY', web.commands.search.usage) + (site ? ` site:${site}` : '');
                return webSearch(ctx, q, ctx.limit(10, 20), ctx.since(), ctx.until());
            },
        },
        news: {
            usage: 'web news QUERY [--since 7d] [--limit 20]',
            summary: 'Google News RSS search (keyless, dated)',
            run: (ctx, a) => webSearch(ctx, requireArg(a, 0, 'QUERY', web.commands.news.usage), ctx.limit(20, 100), ctx.since(), ctx.until(), true),
        },
        read: {
            usage: 'web read URL',
            summary: 'any page as clean text: r.jina.ai -> direct fetch',
            run: (ctx, a) => webRead(ctx, requireArg(a, 0, 'URL', web.commands.read.usage)),
        },
    },
    search: (ctx, query, o) => webSearch(ctx, query, o.limit, o.since, o.until),
    checks: [
        {
            capability: 'search',
            run: async (ctx) => {
                const { results } = await braveSearch(ctx, 'hacker news', { count: 3 });
                return { items: results.map((r) => toItem(r)) };
            },
        },
        {
            capability: 'news',
            run: async (ctx) => {
                const r = await ctx.http(gnewsUrl('technology'), { cacheTtlS: 0 });
                return { items: parseGoogleNews(r.text).slice(0, 1) };
            },
        },
        {
            capability: 'read',
            run: async (ctx) => {
                const r = await ctx.http('https://r.jina.ai/https://example.com/', { headers: { Accept: 'text/plain' }, cacheTtlS: 0 });
                return { items: [parseJina(r.text, 'https://example.com/')] };
            },
        },
    ],
};
