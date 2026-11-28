import { fallback } from '../core/context.js';
import { dayString, isoFromAny } from '../core/dates.js';
import { qs } from '../core/http.js';
import { htmlToText } from '../core/html.js';
import { filterWindow } from '../core/items.js';
import { SidedoorError } from '../core/types.js';
import { requireArg } from './types.js';
export function normHost(h) {
    if (!h)
        throw new SidedoorError('usage', 'discourse needs --host forum.example.com (any Discourse forum, e.g. community.openai.com, discuss.python.org)');
    const s = h.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(s))
        throw new SidedoorError('usage', `not a host name: "${h}"`);
    return s;
}
export function parseSearch(d, host) {
    const topics = new Map((d.topics ?? []).map((t) => [t.id, t]));
    return (d.posts ?? []).map((p) => {
        const t = topics.get(p.topic_id);
        const isFirst = p.post_number === 1;
        return {
            source: 'discourse',
            kind: isFirst ? 'post' : 'comment',
            id: `${p.topic_id}/${p.post_number}`,
            url: `https://${host}/t/${t?.slug ?? 'topic'}/${p.topic_id}/${p.post_number}`,
            title: t?.title,
            text: p.blurb,
            author: p.username,
            created_at: isoFromAny(p.created_at),
            date_precision: 'exact',
            score: p.like_count,
            comments: isFirst ? t?.reply_count : undefined,
            extra: { host, topic_id: p.topic_id, post_number: p.post_number, ...(t?.tags?.length ? { tags: t.tags.map((x) => (typeof x === 'string' ? x : x.name)) } : {}), ...(t?.has_accepted_answer ? { solved: true } : {}) },
        };
    });
}
export function parseTopic(d, host, limit) {
    const posts = d.post_stream?.posts ?? [];
    return posts.slice(0, limit + 1).map((p, i) => ({
        source: 'discourse',
        kind: i === 0 ? 'post' : 'comment',
        id: `${d.id}/${p.post_number}`,
        url: `https://${host}/t/${d.slug}/${d.id}/${p.post_number}`,
        title: i === 0 ? d.title : undefined,
        text: htmlToText(p.cooked),
        author: p.username,
        created_at: isoFromAny(p.created_at),
        date_precision: 'exact',
        score: p.actions_summary?.find?.((a) => a.id === 2)?.count ?? p.like_count ?? undefined,
        comments: i === 0 ? d.reply_count ?? d.posts_count - 1 : undefined,
        depth: i === 0 ? undefined : 1,
        parent_id: i === 0 ? undefined : p.reply_to_post_number ? `${d.id}/${p.reply_to_post_number}` : `${d.id}/1`,
        extra: i === 0 ? { host, views: d.views, tags: (d.tags ?? []).map((x) => (typeof x === 'string' ? x : x.name)) } : undefined,
    }));
}
async function dSearch(ctx, host, query, limit, since, until) {
    let q = query;
    if (since !== undefined)
        q += ` after:${dayString(since)}`;
    if (until !== undefined)
        q += ` before:${dayString(until)}`;
    if (ctx.str('sort') === 'recent' || ctx.str('sort') === 'latest')
        q += ' order:latest';
    return fallback(ctx, [
        {
            name: 'search.json',
            run: async () => {
                const d = await ctx.json(`https://${host}/search.json?${qs({ q })}`, { cacheTtlS: 600, headers: { Accept: 'application/json' } });
                return { items: filterWindow(ctx, parseSearch(d, host), since, until).slice(0, limit), notes: [`Discourse search on ${host}; after:/before: applied server-side`] };
            },
        },
    ]);
}
export const discourse = {
    name: 'discourse',
    aliases: ['forum'],
    summary: 'Any Discourse forum by host (community.openai.com, forum.cursor.com, discuss.python.org...): search with dates, full topics, latest',
    commands: {
        search: {
            usage: 'discourse search QUERY --host forum.example.com [--since 30d] [--sort relevance|latest] [--limit 20]',
            summary: '/search.json with after:/before:',
            run: (ctx, a) => dSearch(ctx, normHost(ctx.str('host')), requireArg(a, 0, 'QUERY', discourse.commands.search.usage), ctx.limit(20, 50), ctx.since(), ctx.until()),
        },
        read: {
            usage: 'discourse read URL [--comments 40]',
            summary: 'a topic with its posts',
            run: async (ctx, a) => {
                const raw = requireArg(a, 0, 'URL', 'discourse read URL');
                const m = /^https?:\/\/([^/]+)\/t\/(?:[^/]+\/)?(\d+)/.exec(raw);
                if (!m)
                    throw new SidedoorError('usage', `not a Discourse topic URL (https://host/t/slug/ID): "${raw}"`);
                const { comments } = ctx.treeOpts(40, 1);
                return fallback(ctx, [
                    {
                        name: 'topic.json',
                        run: async () => {
                            const d = await ctx.json(`https://${m[1]}/t/${m[2]}.json`, { cacheTtlS: 300, headers: { Accept: 'application/json' } });
                            if (String(d.id) !== m[2])
                                throw new SidedoorError('mismatch', `asked for topic ${m[2]}, got ${d.id}`);
                            const items = parseTopic(d, m[1], comments);
                            const total = (d.posts_count ?? items.length) - 1;
                            const notes = total > items.length - 1 ? [`showing ${items.length - 1} of ${total} replies (first page of the topic)`] : [];
                            return { items, total, notes };
                        },
                    },
                ]);
            },
        },
        latest: {
            usage: 'discourse latest --host forum.example.com [--limit 30]',
            summary: 'latest topics',
            run: async (ctx) => {
                const host = normHost(ctx.str('host'));
                return fallback(ctx, [
                    {
                        name: 'latest.json',
                        run: async () => {
                            const d = await ctx.json(`https://${host}/latest.json`, { cacheTtlS: 300, headers: { Accept: 'application/json' } });
                            const items = (d.topic_list?.topics ?? []).slice(0, ctx.limit(30, 100)).map((t) => ({
                                source: 'discourse',
                                kind: 'post',
                                id: `${t.id}/1`,
                                url: `https://${host}/t/${t.slug}/${t.id}`,
                                title: t.title,
                                created_at: isoFromAny(t.created_at),
                                date_precision: 'exact',
                                score: t.like_count,
                                comments: t.reply_count ?? (t.posts_count ? t.posts_count - 1 : undefined),
                                extra: { host, views: t.views, last_posted_at: t.last_posted_at },
                            }));
                            return { items: filterWindow(ctx, items, ctx.since(), ctx.until()) };
                        },
                    },
                ]);
            },
        },
    },
    checks: [{ capability: 'search', run: async (ctx) => ({ items: parseSearch(await ctx.json(`https://discuss.python.org/search.json?${qs({ q: 'asyncio' })}`, { cacheTtlS: 0 }), 'discuss.python.org').slice(0, 1) }) }],
    matchUrl: (u) => (/^\/t\/(?:[^/]+\/)?\d+/.test(u.pathname) ? { command: 'read', args: [u.toString()] } : null),
};
