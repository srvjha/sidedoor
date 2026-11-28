import { fallback } from '../core/context.js';
import { dayString, isoFromAny } from '../core/dates.js';
import { qs } from '../core/http.js';
import { xmlAll, xmlEntries, xmlText } from '../core/html.js';
import { filterWindow, sortItems } from '../core/items.js';
import { SidedoorError } from '../core/types.js';
import { requireArg } from './types.js';
// ---------- Hugging Face papers ----------
export function hfPaperToItem(d) {
    const p = d.paper ?? d;
    return {
        source: 'huggingface',
        kind: 'paper',
        id: p.id,
        url: `https://huggingface.co/papers/${p.id}`,
        title: p.title ?? d.title,
        text: p.ai_summary ?? p.summary ?? d.summary,
        author: (p.authors ?? []).map((a) => a.name).filter(Boolean).slice(0, 4).join(', ') || undefined,
        created_at: isoFromAny(p.publishedAt ?? d.publishedAt),
        date_precision: 'exact',
        score: p.upvotes,
        comments: d.numComments,
        extra: { arxiv: `https://arxiv.org/abs/${p.id}`, ...(p.projectPage ? { link: p.projectPage } : {}), ...(p.githubRepo ? { github: p.githubRepo } : {}) },
    };
}
async function hfDaily(ctx) {
    const date = ctx.str('date');
    return fallback(ctx, [
        {
            name: 'daily_papers',
            run: async () => {
                const d = await ctx.json(`https://huggingface.co/api/daily_papers?${qs({ limit: ctx.limit(30, 100), date })}`, { cacheTtlS: 900 });
                return { items: sortItems((d ?? []).map(hfPaperToItem), ctx.str('sort') === 'recent' ? 'recent' : 'top') };
            },
        },
    ]);
}
async function hfSearch(ctx, query, limit, since, until) {
    return fallback(ctx, [
        {
            name: 'papers-search',
            run: async () => {
                const d = await ctx.json(`https://huggingface.co/api/papers/search?${qs({ q: query, limit: Math.min(100, Math.max(limit, 20)) })}`, { cacheTtlS: 900, timeoutMs: 20_000 });
                return { items: filterWindow(ctx, (Array.isArray(d) ? d : []).map(hfPaperToItem), since, until).slice(0, limit) };
            },
        },
    ]);
}
export const huggingface = {
    name: 'huggingface',
    aliases: ['hf'],
    summary: 'Hugging Face papers: the daily trending list with upvotes, and paper search',
    commands: {
        papers: { usage: 'huggingface papers [--date YYYY-MM-DD] [--limit 30]', summary: 'daily papers ranked by upvotes', run: (ctx) => hfDaily(ctx) },
        search: { usage: 'huggingface search QUERY [--since 90d] [--limit 20]', summary: 'paper search', run: (ctx, a) => hfSearch(ctx, requireArg(a, 0, 'QUERY', 'huggingface search QUERY'), ctx.limit(20, 100), ctx.since(), ctx.until()) },
    },
    search: (ctx, q, o) => hfSearch(ctx, q, o.limit, o.since, o.until),
    checks: [{ capability: 'papers', run: async (ctx) => ({ items: ((await ctx.json('https://huggingface.co/api/daily_papers?limit=1', { cacheTtlS: 0 })) ?? []).map(hfPaperToItem) }) }],
};
// ---------- arXiv ----------
export function parseArxiv(xml) {
    const total = Number(xmlText(xml, 'opensearch:totalResults'));
    const items = xmlEntries(xml, 'entry').map((e) => {
        const absUrl = xmlText(e, 'id') ?? '';
        const id = absUrl.replace(/^https?:\/\/arxiv\.org\/abs\//, '');
        const authors = xmlEntries(e, 'author').map((a) => xmlText(a, 'name')).filter(Boolean);
        const cat = /<arxiv:primary_category[^>]*term="([^"]+)"/.exec(e)?.[1];
        return {
            source: 'arxiv',
            kind: 'paper',
            id,
            url: absUrl.replace('http://', 'https://'),
            title: (xmlText(e, 'title') ?? '').replace(/\s+/g, ' '),
            text: (xmlText(e, 'summary') ?? '').replace(/\s+/g, ' '),
            author: authors.slice(0, 4).join(', ') + (authors.length > 4 ? ` +${authors.length - 4}` : ''),
            created_at: isoFromAny(xmlText(e, 'published')),
            date_precision: 'exact',
            extra: { updated: isoFromAny(xmlText(e, 'updated')), category: cat, pdf: absUrl.replace('/abs/', '/pdf/').replace('http://', 'https://'), categories: xmlAll(e, 'category') },
        };
    });
    return { items, total: Number.isFinite(total) ? total : undefined };
}
function stamp(sec) {
    return dayString(sec).replace(/-/g, '') + '0000';
}
export function arxivQuery(query, since, until) {
    const q = /^(all|ti|abs|au|cat):/.test(query) ? query : `all:"${query.replace(/"/g, '')}"`;
    if (since === undefined && until === undefined)
        return q;
    const from = since !== undefined ? stamp(since) : '199101010000';
    const to = until !== undefined ? stamp(until) : stamp(Date.now() / 1000 + 86400);
    return `${q} AND submittedDate:[${from} TO ${to}]`;
}
async function arxivSearch(ctx, query, limit, since, until, sort) {
    const start = ctx.upstreamCursor ? Number(ctx.upstreamCursor) : 0;
    return fallback(ctx, [
        {
            name: 'export-api',
            run: async () => {
                const r = await ctx.http(`https://export.arxiv.org/api/query?${qs({ search_query: arxivQuery(query, since, until), sortBy: sort === 'relevance' ? 'relevance' : 'submittedDate', sortOrder: 'descending', start, max_results: Math.min(100, limit) })}`, { cacheTtlS: 1800, timeoutMs: 20_000 });
                const d = parseArxiv(r.text);
                return { items: d.items, total: d.total, next: d.total !== undefined && start + d.items.length < d.total && d.items.length ? String(start + d.items.length) : null, notes: ['arXiv asks for one request every 3 s; sidedoor spaces them'] };
            },
        },
    ]);
}
export const arxiv = {
    name: 'arxiv',
    summary: 'arXiv: paper search by submission date (server-side window), newest first',
    commands: {
        search: {
            usage: 'arxiv search QUERY [--since 30d] [--until DATE] [--sort date|relevance] [--limit 20]  (QUERY may use ti:/au:/cat: prefixes)',
            summary: 'export.arxiv.org Atom API with submittedDate range',
            run: (ctx, a) => arxivSearch(ctx, requireArg(a, 0, 'QUERY', arxiv.commands.search.usage), ctx.limit(20, 100), ctx.since(), ctx.until(), ctx.str('sort')),
        },
        read: {
            usage: 'arxiv read ID|URL',
            summary: 'one paper by id (abstract, authors, dates)',
            run: async (ctx, a) => {
                const raw = requireArg(a, 0, 'ID or URL', 'arxiv read ID|URL');
                const id = /(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})/.exec(raw)?.[1];
                if (!id)
                    throw new SidedoorError('usage', `not an arXiv id or URL: "${raw}"`);
                return fallback(ctx, [
                    {
                        name: 'export-api',
                        run: async () => {
                            const d = parseArxiv((await ctx.http(`https://export.arxiv.org/api/query?${qs({ id_list: id })}`, { cacheTtlS: 86400 })).text);
                            const hit = d.items.find((i) => i.id.replace(/v\d+$/, '') === id.replace(/v\d+$/, ''));
                            if (!hit)
                                throw new SidedoorError('not_found', `arXiv ${id} not found`);
                            return { items: [hit] };
                        },
                    },
                ]);
            },
        },
    },
    search: (ctx, q, o) => arxivSearch(ctx, q, o.limit, o.since, o.until),
    checks: [{ capability: 'search', run: async (ctx) => ({ items: parseArxiv((await ctx.http(`https://export.arxiv.org/api/query?${qs({ search_query: 'all:transformer', max_results: 1 })}`, { cacheTtlS: 0 })).text).items }) }],
    matchUrl: (u) => (/arxiv\.org$/.test(u.hostname) && /\/(abs|pdf)\//.test(u.pathname) ? { command: 'read', args: [u.toString()] } : null),
};
