import { epochOf } from './dates.js';
/**
 * Flatten a comment tree pre-order (parents before children, sibling order kept),
 * stopping at maxDepth (root comments are depth 1) and at `limit` comments in total.
 * Returns the comments and how many were left out.
 */
export function flattenTree(nodes, maxDepth, limit) {
    const out = [];
    let total = 0;
    const countAll = (ns) => ns.reduce((a, n) => a + 1 + countAll(n.children), 0);
    total = countAll(nodes);
    const walk = (ns, depth) => {
        for (const n of ns) {
            if (out.length >= limit)
                return;
            if (depth > maxDepth)
                return;
            n.item.depth = depth;
            out.push(n.item);
            walk(n.children, depth + 1);
        }
    };
    walk(nodes, 1);
    return { items: out, omitted: total - out.length, total };
}
/** Client-side date window. Items without a date are kept and counted in a note. */
export function filterWindow(ctx, items, since, until, label = 'client-side') {
    if (since === undefined && until === undefined)
        return items;
    let dropped = 0;
    let undated = 0;
    const kept = items.filter((it) => {
        const t = epochOf(it.created_at);
        if (t === undefined) {
            undated++;
            return true;
        }
        if (since !== undefined && t < since) {
            dropped++;
            return false;
        }
        if (until !== undefined && t >= until) {
            dropped++;
            return false;
        }
        return true;
    });
    if (dropped)
        ctx.note(`date filter applied ${label}: dropped ${dropped} item(s) outside the window`);
    if (undated)
        ctx.note(`${undated} item(s) have no date and were kept`);
    return kept;
}
export function sortItems(items, sort) {
    if (sort === 'recent' || sort === 'date' || sort === 'new' || sort === 'latest') {
        return [...items].sort((a, b) => (epochOf(b.created_at) ?? 0) - (epochOf(a.created_at) ?? 0));
    }
    if (sort === 'engagement' || sort === 'top' || sort === 'score') {
        return [...items].sort((a, b) => engagementScore(b) - engagementScore(a));
    }
    return items;
}
export function engagementScore(it) {
    return Math.log1p(Math.max(0, it.score ?? 0)) + 1.5 * Math.log1p(Math.max(0, it.comments ?? 0));
}
export function canonicalUrl(u) {
    try {
        const x = new URL(u);
        x.hash = '';
        for (const k of [...x.searchParams.keys()])
            if (/^(utm_|ref$|ref_src|s$|t$|trk|si$|feature$)/.test(k))
                x.searchParams.delete(k);
        let host = x.host.toLowerCase().replace(/^(www|old|new|m|mobile)\./, '');
        if (host === 'twitter.com' || host === 'mobile.twitter.com')
            host = 'x.com';
        if (host === 'youtu.be')
            return `youtube.com/watch?v=${x.pathname.slice(1)}`;
        const path = x.pathname.replace(/\/+$/, '');
        const q = x.searchParams.toString();
        return `${host}${path}${q ? `?${q}` : ''}`.toLowerCase();
    }
    catch {
        return u.toLowerCase();
    }
}
export function dedupe(items) {
    const seen = new Set();
    const out = [];
    let removed = 0;
    for (const it of items) {
        const keys = [canonicalUrl(it.url)];
        const linked = it.extra?.link ?? undefined;
        if (linked && it.kind !== 'comment')
            keys.push(`link:${canonicalUrl(linked)}`);
        if (keys.some((k) => seen.has(k))) {
            removed++;
            continue;
        }
        keys.forEach((k) => seen.add(k));
        out.push(it);
    }
    return { items: out, removed };
}
/** Drop undefined/null/empty fields recursively for compact output. */
export function prune(v) {
    if (Array.isArray(v))
        return v.map(prune);
    if (v && typeof v === 'object') {
        const o = {};
        for (const [k, val] of Object.entries(v)) {
            if (val === undefined || val === null || val === '')
                continue;
            if (Array.isArray(val) && val.length === 0)
                continue;
            if (typeof val === 'object' && !Array.isArray(val) && Object.keys(val).length === 0)
                continue;
            o[k] = prune(val);
        }
        return o;
    }
    return v;
}
export function num(v) {
    if (v === undefined || v === null || v === '')
        return undefined;
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : undefined;
}
export function counts(o) {
    const out = {};
    for (const [k, v] of Object.entries(o)) {
        const n = num(v);
        if (n !== undefined)
            out[k] = n;
    }
    return Object.keys(out).length ? out : undefined;
}
