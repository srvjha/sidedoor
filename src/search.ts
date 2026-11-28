import { Ctx, type RouteOut } from './core/context.js';
import { dedupe, sortItems } from './core/items.js';
import { SidedoorError, toErrorInfo, type Item, type SourceStatus } from './core/types.js';
import { DEFAULT_SEARCH, SEARCHABLE, findSource } from './sources/index.js';
import { xLogin } from './core/config.js';

export function resolveSources(spec: string | undefined): string[] {
  // X joins the default fan-out only after the user opted in with `sidedoor login x`.
  if (!spec || spec === 'default') return xLogin() && !DEFAULT_SEARCH.includes('x') ? [...DEFAULT_SEARCH, 'x'] : DEFAULT_SEARCH;
  if (spec === 'all') return SEARCHABLE;
  const names = spec.split(',').map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const n of names) {
    const src = findSource(n);
    if (!src) throw new SidedoorError('usage', `unknown source "${n}". Searchable: ${SEARCHABLE.join(', ')}`);
    if (!src.search) throw new SidedoorError('usage', `${src.name} has no search; searchable: ${SEARCHABLE.join(', ')}`);
    if (!out.includes(src.name)) out.push(src.name);
  }
  return out;
}

/** Round-robin by source so one chatty source cannot crowd out the others. */
export function interleave(groups: Item[][]): Item[] {
  const out: Item[] = [];
  const max = Math.max(0, ...groups.map((g) => g.length));
  for (let i = 0; i < max; i++) for (const g of groups) if (g[i]) out.push(g[i]);
  return out;
}

function withTimeout<T>(p: Promise<T>, ms: number, source: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new SidedoorError('timeout', `${source} did not finish within ${Math.round(ms / 1000)}s (per-source timeout)`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

export async function multiSearch(ctx: Ctx, query: string): Promise<RouteOut & { sources: Record<string, SourceStatus> }> {
  const names = resolveSources(ctx.str('sources'));
  const limit = ctx.limit(30, 200);
  const perSource = ctx.num('per-source', Math.max(5, Math.ceil(limit / Math.max(1, names.length)) + 3), 1, 100);
  const since = ctx.since();
  const until = ctx.until();
  const timeoutMs = ctx.num('source-timeout', 20, 2, 120) * 1000;
  const statuses: Record<string, SourceStatus> = {};
  ctx.sources = statuses;
  const groups = await Promise.all(
    names.map(async (name) => {
      const src = findSource(name)!;
      const c = ctx.child(name, 'search');
      c.upstreamCursor = undefined;
      const t0 = Date.now();
      try {
        const out = await withTimeout(src.search!(c, query, { limit: perSource, since, until }), timeoutMs, name);
        const items = out.items.slice(0, perSource);
        statuses[name] = { ok: !out.partialError, count: items.length, backend: c.backend, ms: Date.now() - t0, error: out.partialError ? { code: out.partialError.code, message: out.partialError.message } : null, notes: c.notes.length ? c.notes : undefined };
        return items;
      } catch (e) {
        const info = toErrorInfo(e);
        statuses[name] = { ok: false, count: 0, backend: c.backend, ms: Date.now() - t0, error: { code: info.code, message: info.message }, notes: c.notes.length ? c.notes : undefined };
        return [];
      } finally {
        ctx.attempts.push(...c.attempts.map((a) => ({ ...a, route: `${name}:${a.route}` })));
      }
    }),
  );
  const sort = ctx.str('sort');
  let merged = sort && sort !== 'interleave' ? sortItems(groups.flat(), sort === 'recent' ? 'recent' : 'engagement') : interleave(groups);
  const d = dedupe(merged);
  merged = d.items;
  if (d.removed) ctx.note(`removed ${d.removed} duplicate(s) by canonical URL`);
  const failed = Object.entries(statuses).filter(([, s]) => !s.ok);
  if (failed.length) ctx.note(`sources with errors: ${failed.map(([n, s]) => `${n} (${s.error?.code})`).join(', ')}; see meta.sources`);
  ctx.backend = 'fan-out';
  const out: RouteOut & { sources: Record<string, SourceStatus> } = { items: merged.slice(0, limit), sources: statuses };
  if (failed.length && merged.length === 0) {
    const allAuth = failed.every(([, s]) => s.error?.code === 'auth_required');
    throw new SidedoorError(allAuth ? 'auth_required' : 'upstream_error', `no results: ${failed.map(([n, s]) => `${n}: ${s.error?.code}`).join('; ')}`);
  }
  return out;
}
