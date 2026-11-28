import { fallback } from '../core/context.js';
import { dayString, isoFromAny } from '../core/dates.js';
import { qs } from '../core/http.js';
import { SidedoorError } from '../core/types.js';
import { requireArg } from './types.js';
import { braveSearch } from './web.js';
const API = 'https://api.github.com';
function headers() {
    const h = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    const t = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
    if (t)
        h.Authorization = `Bearer ${t}`;
    return h;
}
function reactionsOf(r) {
    if (!r)
        return undefined;
    const out = {};
    for (const k of ['+1', '-1', 'laugh', 'hooray', 'confused', 'heart', 'rocket', 'eyes'])
        if (r[k])
            out[k] = r[k];
    return out;
}
export function issueToItem(it) {
    const repo = String(it.repository_url ?? it.html_url ?? '').replace(/^https:\/\/(api\.)?github\.com\/(repos\/)?/, '').split('/').slice(0, 2).join('/');
    const isPr = !!it.pull_request || /\/pull\//.test(it.html_url ?? '');
    return {
        source: 'github',
        kind: 'issue',
        id: `${repo}#${it.number}`,
        url: it.html_url,
        title: it.title,
        text: it.body ?? undefined,
        author: it.user?.login,
        created_at: isoFromAny(it.created_at),
        date_precision: 'exact',
        score: it.reactions?.total_count ?? undefined,
        comments: it.comments,
        engagement: reactionsOf(it.reactions),
        extra: { repo, state: it.state, type: isPr ? 'pull_request' : 'issue', labels: (it.labels ?? []).map((l) => l.name).filter(Boolean), updated_at: it.updated_at },
    };
}
function rateNote(h) {
    const rem = h?.get('x-ratelimit-remaining');
    const lim = h?.get('x-ratelimit-limit');
    return rem && lim ? `GitHub rate limit: ${rem}/${lim} left${process.env.GITHUB_TOKEN || process.env.GH_TOKEN ? '' : ' (set GITHUB_TOKEN to raise it)'}` : undefined;
}
export function buildQuery(query, o) {
    const parts = [query];
    if (o.repo)
        parts.push(`repo:${o.repo}`);
    if (o.type === 'pr')
        parts.push('is:pr');
    else if (o.type !== 'any')
        parts.push('is:issue');
    if (o.state)
        parts.push(`is:${o.state}`);
    if (o.since !== undefined && o.until !== undefined)
        parts.push(`created:${dayString(o.since)}..${dayString(o.until)}`);
    else if (o.since !== undefined)
        parts.push(`created:>=${dayString(o.since)}`);
    else if (o.until !== undefined)
        parts.push(`created:<${dayString(o.until)}`);
    return parts.join(' ');
}
async function ghSearch(ctx, query, o) {
    if (o.type === 'discussion')
        return ghDiscussions(ctx, query, o);
    const q = buildQuery(query, o);
    const sort = o.sort === 'recent' || o.sort === 'date' ? 'created' : o.sort === 'engagement' || o.sort === 'reactions' ? 'reactions' : o.sort === 'comments' ? 'comments' : undefined;
    const page = ctx.upstreamCursor ? Number(ctx.upstreamCursor) : 1;
    return fallback(ctx, [
        {
            name: 'rest-search',
            run: async () => {
                const r = await ctx.http(`${API}/search/issues?${qs({ q, sort, order: sort ? 'desc' : undefined, per_page: Math.min(100, o.limit), page })}`, { headers: headers(), cacheTtlS: 600, okStatus: [403, 422] });
                const d = JSON.parse(r.text);
                if (r.status === 403)
                    throw new SidedoorError('rate_limited', `GitHub search rate limit: ${d.message ?? 'HTTP 403'}`, { hint: 'Unauthenticated search allows 10 requests/minute; set GITHUB_TOKEN (free) for 30/minute.' });
                if (r.status === 422)
                    throw new SidedoorError('usage', `GitHub rejected the query: ${d.errors?.[0]?.message ?? d.message}`);
                const items = (d.items ?? []).map(issueToItem);
                const note = rateNote(r.headers);
                return { items, total: d.total_count, next: page * Math.min(100, o.limit) < Math.min(1000, d.total_count ?? 0) ? String(page + 1) : null, notes: note ? [note] : [] };
            },
        },
    ]);
}
async function ghDiscussions(ctx, query, o) {
    const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
    let q = `${query}${o.repo ? ` repo:${o.repo}` : ''}`;
    if (o.since !== undefined)
        q += ` created:>=${dayString(o.since)}`;
    return fallback(ctx, [
        {
            name: 'graphql-discussions',
            skip: token ? null : 'discussion search is GraphQL-only and needs GITHUB_TOKEN (free, no scopes needed)',
            run: async () => {
                const body = JSON.stringify({
                    query: `query($q:String!,$n:Int!){search(type:DISCUSSION,query:$q,first:$n){discussionCount nodes{... on Discussion{number title url bodyText createdAt upvoteCount author{login} comments{totalCount} repository{nameWithOwner} category{name} answer{url}}}}}`,
                    variables: { q, n: Math.min(50, o.limit) },
                });
                const d = await ctx.json(`${API}/graphql`, { method: 'POST', body, headers: { ...headers(), 'Content-Type': 'application/json' }, cacheTtlS: 600 });
                if (d.errors?.length)
                    throw new SidedoorError('upstream_error', `GitHub GraphQL: ${d.errors[0].message}`);
                const items = (d.data?.search?.nodes ?? []).map((n) => ({
                    source: 'github',
                    kind: 'issue',
                    id: `${n.repository?.nameWithOwner}#${n.number}`,
                    url: n.url,
                    title: n.title,
                    text: n.bodyText,
                    author: n.author?.login,
                    created_at: isoFromAny(n.createdAt),
                    date_precision: 'exact',
                    score: n.upvoteCount,
                    comments: n.comments?.totalCount,
                    extra: { repo: n.repository?.nameWithOwner, type: 'discussion', category: n.category?.name, answered: !!n.answer },
                }));
                return { items, total: d.data?.search?.discussionCount };
            },
        },
        {
            name: 'web-index',
            run: async () => {
                const { results, route } = await braveSearch(ctx, `${query} site:github.com${o.repo ? `/${o.repo}` : ''}/discussions`, { since: o.since, count: 20 });
                const items = results
                    .filter((r) => /github\.com\/[^/]+\/[^/]+\/discussions\/\d+/.test(r.url))
                    .slice(0, o.limit)
                    .map((r) => ({ source: 'github', kind: 'issue', id: r.url, url: r.url, title: r.title, text: r.description, created_at: r.created_at, date_precision: 'approx', extra: { type: 'discussion', via: route } }));
                return { items, notes: [`discussions discovered via ${route}; set GITHUB_TOKEN for real discussion search`] };
            },
        },
    ]);
}
export function parseIssueUrl(input) {
    const m = /github\.com\/([^/]+\/[^/]+)\/(?:issues|pull)\/(\d+)/.exec(input) ?? /^([^/\s]+\/[^/#\s]+)#(\d+)$/.exec(input.trim());
    if (!m)
        throw new SidedoorError('usage', `not a GitHub issue/PR URL or owner/repo#N: "${input}"`);
    return { repo: m[1], number: m[2] };
}
async function ghRead(ctx, input) {
    const { repo, number } = parseIssueUrl(input);
    const { comments } = ctx.treeOpts(30, 1);
    return fallback(ctx, [
        {
            name: 'rest',
            run: async () => {
                const r = await ctx.http(`${API}/repos/${repo}/issues/${number}`, { headers: headers(), cacheTtlS: 300, okStatus: [403] });
                if (r.status === 403)
                    throw new SidedoorError('rate_limited', 'GitHub core rate limit reached (60/hour without GITHUB_TOKEN)');
                const it = JSON.parse(r.text);
                if (String(it.number) !== number)
                    throw new SidedoorError('mismatch', `asked for ${repo}#${number}, got #${it.number}`);
                const root = issueToItem({ ...it, repository_url: `${API}/repos/${repo}` });
                let cs = [];
                if (comments > 0 && it.comments > 0) {
                    const list = await ctx.json(`${API}/repos/${repo}/issues/${number}/comments?${qs({ per_page: Math.min(100, comments) })}`, { headers: headers(), cacheTtlS: 300 });
                    cs = list.map((c) => ({
                        source: 'github',
                        kind: 'comment',
                        id: String(c.id),
                        url: c.html_url,
                        text: c.body,
                        author: c.user?.login,
                        created_at: isoFromAny(c.created_at),
                        date_precision: 'exact',
                        score: c.reactions?.total_count,
                        depth: 1,
                        parent_id: root.id,
                    }));
                }
                const notes = it.comments > cs.length ? [`showing the first ${cs.length} of ${it.comments} comments (oldest first)`] : [];
                const rn = rateNote(r.headers);
                if (rn)
                    notes.push(rn);
                return { items: [root, ...cs], total: it.comments, notes };
            },
        },
    ]);
}
export const github = {
    name: 'github',
    aliases: ['gh'],
    summary: 'GitHub issues/PRs search with date filters (keyless, 10/min; GITHUB_TOKEN raises it) and discussions (token), issue threads',
    inDefaultSearch: true,
    commands: {
        search: {
            usage: 'github search QUERY [--repo owner/name] [--type issue|pr|discussion|any] [--state open|closed] [--since 30d] [--sort relevance|recent|reactions|comments] [--limit 20]',
            summary: 'REST issue/PR search; discussions via GraphQL with GITHUB_TOKEN, else web index',
            run: (ctx, a) => ghSearch(ctx, requireArg(a, 0, 'QUERY', github.commands.search.usage), {
                limit: ctx.limit(20, 100),
                since: ctx.since(),
                until: ctx.until(),
                repo: ctx.str('repo'),
                type: ctx.str('type'),
                sort: ctx.str('sort'),
                state: ctx.str('state'),
            }),
        },
        read: {
            usage: 'github read URL|owner/repo#N [--comments 30]',
            summary: 'an issue or PR with its comments',
            run: (ctx, a) => ghRead(ctx, requireArg(a, 0, 'URL', github.commands.read.usage)),
        },
    },
    search: (ctx, query, o) => ghSearch(ctx, query, { ...o, sort: 'relevance' }),
    checks: [
        {
            capability: 'search',
            run: async (ctx) => ({ items: ((await ctx.json(`${API}/search/issues?${qs({ q: 'bug is:issue', per_page: 1 })}`, { headers: headers(), cacheTtlS: 0 })).items ?? []).map(issueToItem) }),
        },
        {
            capability: 'discussion-search',
            unavailable: () => (process.env.GITHUB_TOKEN || process.env.GH_TOKEN ? null : 'needs GITHUB_TOKEN (optional free key); without it sidedoor falls back to the web index'),
            unavailableStatus: 'optional',
            run: async (ctx) => ghDiscussions(ctx, 'help', { limit: 1 }),
        },
    ],
    matchUrl: (u) => (u.hostname === 'github.com' && /\/(issues|pull)\/\d+/.test(u.pathname) ? { command: 'read', args: [u.toString()] } : null),
};
