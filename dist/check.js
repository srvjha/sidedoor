import { mapLimit } from './core/context.js';
import { settings } from './core/http.js';
import { toErrorInfo, SidedoorError } from './core/types.js';
import { SOURCES, findSource } from './sources/index.js';
function withTimeout(p, ms) {
    return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new SidedoorError('timeout', `check did not finish within ${ms / 1000}s`)), ms);
        p.then((v) => (clearTimeout(t), resolve(v)), (e) => (clearTimeout(t), reject(e)));
    });
}
/** Test each capability (read vs search vs ...) with one tiny live call. Never reports ok without a real item. */
export async function runCheck(ctx, only) {
    const list = only ? [findSource(only)] : SOURCES;
    if (only && !list[0])
        throw new SidedoorError('usage', `unknown source "${only}"`);
    const prev = settings.cacheEnabled;
    settings.cacheEnabled = false;
    const items = [];
    try {
        const perSource = await mapLimit(list, 4, async (src) => {
            const out = [];
            for (const chk of src.checks) {
                const id = `${src.name}.${chk.capability}`;
                const reason = chk.unavailable?.() ?? null;
                if (reason) {
                    out.push(result(id, chk.unavailableStatus ?? 'unavailable', reason, 0));
                    continue;
                }
                const c = ctx.child(src.name, 'check');
                const t0 = Date.now();
                try {
                    const r = await withTimeout(chk.run(c), 25_000);
                    const ms = Date.now() - t0;
                    const ok = r.items.length > 0;
                    out.push(result(id, ok ? 'ok' : 'degraded', ok ? `ok${c.backend ? ` via ${c.backend}` : ''}` : 'the route answered but returned no items', ms));
                }
                catch (e) {
                    const info = toErrorInfo(e);
                    out.push(result(id, info.code === 'auth_required' ? 'auth_required' : 'error', `${info.code}: ${info.message}`, Date.now() - t0));
                }
                finally {
                    ctx.attempts.push(...c.attempts.map((a) => ({ ...a, route: `${id}:${a.route}` })));
                }
            }
            return out;
        });
        for (const p of perSource)
            items.push(...p);
    }
    finally {
        settings.cacheEnabled = prev;
    }
    const tally = {};
    for (const i of items)
        tally[String(i.extra?.status)] = (tally[String(i.extra?.status)] ?? 0) + 1;
    ctx.note(`capabilities: ${Object.entries(tally).map(([k, v]) => `${v} ${k}`).join(', ')}`);
    ctx.backend = 'live-probe';
    return { items };
}
function result(id, status, detail, ms) {
    return {
        source: 'check',
        kind: 'result',
        id,
        url: `https://github.com/srvjha/sidedoor#${id.split('.')[0]}`,
        title: `${id}: ${status}`,
        text: detail,
        extra: { status, ms },
    };
}
