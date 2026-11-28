import { fallback } from '../core/context.js';
import { isoFromEpoch } from '../core/dates.js';
import { qs } from '../core/http.js';
import { decodeEntities, htmlToText } from '../core/html.js';
import { SidedoorError } from '../core/types.js';
import { requireArg } from './types.js';
const API = 'https://api.stackexchange.com/2.3';
function common(site) {
    return { site, key: process.env.STACKEXCHANGE_KEY };
}
async function se(ctx, path, params) {
    const r = await ctx.http(`${API}/${path}?${qs(params)}`, { okStatus: [400, 502], cacheTtlS: 900 });
    const d = JSON.parse(r.text);
    if (d.error_id) {
        if (d.error_name === 'throttle_violation' || d.error_id === 502)
            throw new SidedoorError('rate_limited', `Stack Exchange: ${d.error_message}`, { hint: 'Keyless quota is 300 requests/day per IP; set STACKEXCHANGE_KEY (free) for 10,000.' });
        if (d.error_id === 404 || d.error_name === 'no_method')
            throw new SidedoorError('not_found', `Stack Exchange: ${d.error_message}`);
        throw new SidedoorError('upstream_error', `Stack Exchange ${d.error_name}: ${d.error_message}`);
    }
    if (d.backoff)
        ctx.note(`Stack Exchange asked clients to back off ${d.backoff}s`);
    if (typeof d.quota_remaining === 'number' && d.quota_remaining < 30)
        ctx.note(`Stack Exchange quota low: ${d.quota_remaining}/${d.quota_max} left today`);
    return d;
}
export function questionToItem(q, site) {
    return {
        source: 'stackexchange',
        kind: 'question',
        id: String(q.question_id),
        url: q.link,
        title: decodeEntities(q.title ?? ''),
        text: q.body ? htmlToText(q.body) : undefined,
        author: q.owner?.display_name ? decodeEntities(q.owner.display_name) : undefined,
        created_at: isoFromEpoch(q.creation_date),
        date_precision: 'exact',
        score: q.score,
        comments: q.answer_count,
        engagement: { score: q.score, answers: q.answer_count, views: q.view_count },
        extra: { site, tags: q.tags, answered: q.is_answered, accepted_answer_id: q.accepted_answer_id, ...(q.closed_reason ? { closed: q.closed_reason } : {}) },
    };
}
export function answerToItem(a, site) {
    return {
        source: 'stackexchange',
        kind: 'answer',
        id: String(a.answer_id),
        url: `https://${site.includes('.') ? site : `${site}.com`}/a/${a.answer_id}`,
        text: htmlToText(a.body),
        author: a.owner?.display_name ? decodeEntities(a.owner.display_name) : undefined,
        created_at: isoFromEpoch(a.creation_date),
        date_precision: 'exact',
        score: a.score,
        depth: 1,
        parent_id: String(a.question_id),
        extra: { accepted: a.is_accepted },
    };
}
async function seSearch(ctx, query, o) {
    const site = o.site ?? 'stackoverflow';
    const sort = o.sort === 'recent' || o.sort === 'date' ? 'creation' : o.sort === 'votes' || o.sort === 'engagement' ? 'votes' : 'relevance';
    const page = ctx.upstreamCursor ? Number(ctx.upstreamCursor) : 1;
    return fallback(ctx, [
        {
            name: 'api-search-advanced',
            run: async () => {
                const d = await se(ctx, 'search/advanced', { ...common(site), q: query, tagged: o.tagged, fromdate: o.since, todate: o.until, sort, order: 'desc', pagesize: Math.min(100, o.limit), page, filter: 'withbody' });
                return { items: (d.items ?? []).map((q) => questionToItem(q, site)), next: d.has_more ? String(page + 1) : null };
            },
        },
    ]);
}
export function parseQuestionRef(input) {
    const m = /https?:\/\/([^/]+)\/(?:questions|q)\/(\d+)/.exec(input);
    if (m) {
        const host = m[1].replace(/^www\./, '');
        const site = host.endsWith('.stackexchange.com') ? host.replace('.stackexchange.com', '') : host.replace(/\.com$/, '');
        return { id: m[2], site };
    }
    if (/^\d+$/.test(input.trim()))
        return { id: input.trim(), site: 'stackoverflow' };
    throw new SidedoorError('usage', `not a Stack Exchange question URL or id: "${input}"`);
}
export const stackexchange = {
    name: 'stackexchange',
    aliases: ['so', 'stackoverflow'],
    summary: 'Stack Overflow and all Stack Exchange sites: search with date filters, questions with answers (300 req/day keyless)',
    inDefaultSearch: true,
    commands: {
        search: {
            usage: 'stackexchange search QUERY [--site stackoverflow|superuser|...] [--tagged tag1;tag2] [--since 30d] [--sort relevance|recent|votes] [--limit 20]',
            summary: '/search/advanced with fromdate/todate',
            run: (ctx, a) => seSearch(ctx, requireArg(a, 0, 'QUERY', stackexchange.commands.search.usage), {
                limit: ctx.limit(20, 100),
                since: ctx.since(),
                until: ctx.until(),
                sort: ctx.str('sort'),
                site: ctx.str('site'),
                tagged: ctx.str('tagged'),
            }),
        },
        read: {
            usage: 'stackexchange read URL|ID [--site stackoverflow] [--comments 10]',
            summary: 'a question and its answers by votes',
            run: async (ctx, a) => {
                const ref = parseQuestionRef(requireArg(a, 0, 'URL or ID', 'stackexchange read URL|ID'));
                const site = ctx.str('site') ?? ref.site;
                const { comments } = ctx.treeOpts(10, 1);
                return fallback(ctx, [
                    {
                        name: 'api-questions',
                        run: async () => {
                            const q = await se(ctx, `questions/${ref.id}`, { ...common(site), filter: 'withbody' });
                            if (!q.items?.length)
                                throw new SidedoorError('not_found', `question ${ref.id} not found on ${site}`);
                            const root = questionToItem(q.items[0], site);
                            if (root.id !== ref.id)
                                throw new SidedoorError('mismatch', `asked for ${ref.id}, got ${root.id}`);
                            let answers = [];
                            if (comments > 0 && (root.comments ?? 0) > 0) {
                                const d = await se(ctx, `questions/${ref.id}/answers`, { ...common(site), filter: 'withbody', sort: 'votes', order: 'desc', pagesize: Math.min(100, comments) });
                                answers = (d.items ?? []).map((x) => answerToItem(x, site));
                            }
                            return { items: [root, ...answers], total: root.comments };
                        },
                    },
                ]);
            },
        },
    },
    search: (ctx, query, o) => seSearch(ctx, query, o),
    checks: [
        {
            capability: 'search',
            run: async (ctx) => ({ items: ((await se(ctx, 'search/advanced', { site: 'stackoverflow', q: 'node fetch', pagesize: 1 })).items ?? []).map((q) => questionToItem(q, 'stackoverflow')) }),
        },
    ],
    matchUrl: (u) => (/(stackoverflow|stackexchange|superuser|serverfault|askubuntu|mathoverflow)\.(com|net)$/.test(u.hostname) && /\/(questions|q)\/\d+/.test(u.pathname) ? { command: 'read', args: [u.toString()] } : null),
};
