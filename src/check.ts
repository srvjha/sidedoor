import { Ctx, mapLimit, type RouteOut } from './core/context.js';
import { settings } from './core/http.js';
import { toErrorInfo, SidedoorError, type Item } from './core/types.js';
import { SOURCES, findSource } from './sources/index.js';

export type CheckStatus = 'ok' | 'degraded' | 'auth_required' | 'unavailable' | 'optional' | 'error';

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new SidedoorError('timeout', `check did not finish within ${ms / 1000}s`)), ms);
    p.then((v) => (clearTimeout(t), resolve(v)), (e) => (clearTimeout(t), reject(e)));
  });
}

/** Test each capability (read vs search vs ...) with one tiny live call. Never reports ok without a real item. */
export async function runCheck(ctx: Ctx, only?: string): Promise<RouteOut> {
  const list = only ? [findSource(only)] : SOURCES;
  if (only && !list[0]) throw new SidedoorError('usage', `unknown source "${only}"`);
  const prev = settings.cacheEnabled;
  settings.cacheEnabled = false;
  const items: Item[] = [];
  try {
    const perSource = await mapLimit(list as NonNullable<(typeof list)[number]>[], 4, async (src) => {
      const out: Item[] = [];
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
        } catch (e) {
          const info = toErrorInfo(e);
          out.push(result(id, info.code === 'auth_required' ? 'auth_required' : 'error', `${info.code}: ${info.message}`, Date.now() - t0));
        } finally {
          ctx.attempts.push(...c.attempts.map((a) => ({ ...a, route: `${id}:${a.route}` })));
        }
      }
      return out;
    });
    for (const p of perSource) items.push(...p);
  } finally {
    settings.cacheEnabled = prev;
  }
  const tally: Record<string, number> = {};
  for (const i of items) tally[String(i.extra?.status)] = (tally[String(i.extra?.status)] ?? 0) + 1;
  ctx.note(`capabilities: ${Object.entries(tally).map(([k, v]) => `${v} ${k}`).join(', ')}`);
  ctx.backend = 'live-probe';
  return { items };
}

function result(id: string, status: CheckStatus, detail: string, ms: number): Item {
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
