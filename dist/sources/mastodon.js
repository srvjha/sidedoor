import { fallback, mapLimit } from '../core/context.js';
import { isoFromAny } from '../core/dates.js';
import { qs } from '../core/http.js';
import { htmlToText } from '../core/html.js';
import { dedupe, filterWindow, sortItems } from '../core/items.js';
import { SidedoorError } from '../core/types.js';
import { requireArg } from './types.js';
const DEFAULT_INSTANCES = ['mastodon.social', 'hachyderm.io', 'fosstodon.org'];
export function statusToItem(s, instance) {
    const st = s.reblog ?? s;
    return {
        source: 'mastodon',
        kind: 'post',
        id: `${instance}:${st.id}`,
        url: st.url ?? st.uri,
        text: htmlToText(st.content) || (st.spoiler_text ? `CW: ${st.spoiler_text}` : undefined),
        author: st.account?.acct?.includes('@') ? st.account.acct : `${st.account?.acct}@${instance}`,
        created_at: isoFromAny(st.created_at),
        date_precision: 'exact',
        score: st.favourites_count,
        comments: st.replies_count,
        engagement: { favourites: st.favourites_count ?? 0, reblogs: st.reblogs_count ?? 0, replies: st.replies_count ?? 0 },
        parent_id: st.in_reply_to_id ? `${instance}:${st.in_reply_to_id}` : undefined,
        extra: { instance, tags: (st.tags ?? []).map((t) => t.name), ...(st.card?.url ? { link: st.card.url } : {}) },
    };
}
export function tagFromQuery(q) {
    return q.replace(/^#/, '').replace(/[^\p{L}\p{N}_]+/gu, '').toLowerCase();
}
async function tagTimeline(ctx, tag, limit, since, until) {
    const instances = (ctx.str('instance')?.split(',') ?? DEFAULT_INSTANCES).map((s) => s.trim().replace(/^https?:\/\//, '').replace(/\/$/, ''));
    const t = tagFromQuery(tag);
    if (!t)
        throw new SidedoorError('usage', 'empty hashtag');
    return fallback(ctx, [
        {
            name: 'tag-timelines',
            run: async () => {
                const errs = [];
                const lists = await mapLimit(instances, 3, async (inst) => {
                    try {
                        const d = await ctx.json(`https://${inst}/api/v1/timelines/tag/${encodeURIComponent(t)}?${qs({ limit: Math.min(40, limit) })}`, { cacheTtlS: 300, timeoutMs: 8000 });
                        return (d ?? []).map((s) => statusToItem(s, inst));
                    }
                    catch (e) {
                        errs.push(`${inst}: ${e.code ?? 'error'}`);
                        return [];
                    }
                });
                if (errs.length === instances.length)
                    throw new SidedoorError('upstream_error', `every instance failed (${errs.join('; ')})`);
                const merged = dedupe(sortItems(lists.flat(), 'recent')).items;
                const notes = [`#${t} on ${instances.join(', ')} (federated copies deduped by URL); Mastodon has no keyless full-text search`];
                if (errs.length)
                    notes.push(`failed instances: ${errs.join('; ')}`);
                return { items: filterWindow(ctx, merged, since, until).slice(0, limit), notes };
            },
        },
    ]);
}
export const mastodon = {
    name: 'mastodon',
    summary: 'Mastodon hashtag timelines across several instances (no keyless full-text search exists), threads',
    commands: {
        tag: {
            usage: 'mastodon tag TAG [--instance mastodon.social,hachyderm.io] [--since 7d] [--limit 30]',
            summary: 'hashtag timeline merged across instances',
            run: (ctx, a) => tagTimeline(ctx, requireArg(a, 0, 'TAG', mastodon.commands.tag.usage), ctx.limit(30, 120), ctx.since(), ctx.until()),
        },
        read: {
            usage: 'mastodon read URL [--comments 40]',
            summary: 'a status and its replies (context API)',
            run: async (ctx, a) => {
                const raw = requireArg(a, 0, 'URL', 'mastodon read URL');
                const m = /^https?:\/\/([^/]+)\/(?:@[^/]+|users\/[^/]+\/statuses)\/(\d+)/.exec(raw);
                if (!m)
                    throw new SidedoorError('usage', `not a Mastodon status URL: "${raw}"`);
                const [, inst, id] = m;
                const { comments } = ctx.treeOpts(40, 1);
                return fallback(ctx, [
                    {
                        name: 'statuses+context',
                        run: async () => {
                            const s = await ctx.json(`https://${inst}/api/v1/statuses/${id}`, { cacheTtlS: 300 });
                            if (String(s.id) !== id)
                                throw new SidedoorError('mismatch', `asked for ${id}, got ${s.id}`);
                            const c = await ctx.json(`https://${inst}/api/v1/statuses/${id}/context`, { cacheTtlS: 300 });
                            const depthOf = new Map([[`${inst}:${id}`, 0]]);
                            const desc = (c.descendants ?? []).slice(0, comments).map((d) => {
                                const it = statusToItem(d, inst);
                                it.kind = 'comment';
                                it.depth = (depthOf.get(it.parent_id ?? '') ?? 0) + 1;
                                depthOf.set(it.id, it.depth);
                                return it;
                            });
                            return { items: [statusToItem(s, inst), ...desc], notes: (c.descendants ?? []).length > desc.length ? [`showing ${desc.length} of ${(c.descendants ?? []).length} replies`] : [] };
                        },
                    },
                ]);
            },
        },
    },
    search: (ctx, q, o) => tagTimeline(ctx, q, o.limit, o.since, o.until),
    checks: [{ capability: 'tag-timeline', run: async (ctx) => ({ items: ((await ctx.json('https://mastodon.social/api/v1/timelines/tag/news?limit=1', { cacheTtlS: 0 })) ?? []).map((s) => statusToItem(s, 'mastodon.social')) }) }],
    matchUrl: (u) => (/^\/@[^/]+\/\d+$/.test(u.pathname) ? { command: 'read', args: [u.toString()] } : null),
};
