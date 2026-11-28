import { request, parseJson, type ReqOpts, type Resp, type Trace } from './http.js';
import { parseSince } from './dates.js';
import { SidedoorError, type Attempt, type Item, type SourceStatus } from './types.js';

export type Flags = Record<string, string | boolean | undefined>;

export interface RouteOut {
  items: Item[];
  /** Upstream cursor for the next page, if any. */
  next?: string | null;
  total?: number;
  notes?: string[];
  /** Set when the route produced some items and then failed. */
  partialError?: SidedoorError;
}

export interface Route {
  name: string;
  run: () => Promise<RouteOut>;
  /** When set, the route is not tried and the reason is recorded. */
  skip?: string | false | null;
}

export class Ctx {
  source: string;
  command: string;
  flags: Flags;
  attempts: Attempt[] = [];
  notes: string[] = [];
  backend: string | null = null;
  upstreamCursor?: string;
  /** Per-source status for fan-out commands (kept even when the command fails). */
  sources?: Record<string, SourceStatus>;
  private trace: Trace | null = null;

  constructor(source: string, command: string, flags: Flags) {
    this.source = source;
    this.command = command;
    this.flags = flags;
  }

  child(source: string, command: string): Ctx {
    const c = new Ctx(source, command, { ...this.flags });
    return c;
  }

  note(s: string): void {
    if (!this.notes.includes(s)) this.notes.push(s);
  }

  http(url: string, opts: ReqOpts = {}): Promise<Resp> {
    return request(url, { ...opts, trace: this.trace ?? undefined });
  }

  async json<T = any>(url: string, opts: ReqOpts = {}): Promise<T> {
    const r = await this.http(url, opts);
    return parseJson<T>(r, new URL(url).host);
  }

  str(name: string): string | undefined {
    const v = this.flags[name];
    if (v === undefined || v === false) return undefined;
    if (v === true) throw new SidedoorError('usage', `--${name} needs a value`);
    return v;
  }

  bool(name: string): boolean {
    const v = this.flags[name];
    return v === true || v === 'true' || v === '1';
  }

  num(name: string, def: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
    const v = this.str(name);
    if (v === undefined) return def;
    const n = Number(v);
    if (!Number.isFinite(n)) throw new SidedoorError('usage', `--${name} must be a number, got "${v}"`);
    if (n < min || n > max) throw new SidedoorError('usage', `--${name} must be between ${min} and ${max}`);
    return Math.floor(n);
  }

  limit(def: number, max: number): number {
    return this.num('limit', def, 1, max);
  }

  since(): number | undefined {
    return parseSince(this.str('since'));
  }

  until(): number | undefined {
    return parseSince(this.str('until'));
  }

  /** Comment-tree controls shared by every read command. */
  treeOpts(defComments = 40, defDepth = 6): { comments: number; depth: number } {
    return { comments: this.num('comments', defComments, 0, 5000), depth: this.num('depth', defDepth, 0, 50) };
  }

  setTrace(t: Trace | null): void {
    this.trace = t;
  }
}

const PRECEDENCE: Record<string, number> = {
  auth_required: 1,
  mismatch: 2,
  blocked: 3,
  rate_limited: 4,
  timeout: 5,
  network_error: 6,
  upstream_error: 7,
  internal_error: 8,
  not_found: 9,
  config: 0,
  usage: 0,
};

/** Try routes in order. Records every attempt. Returns the first non-empty result (or the first empty one). */
export async function fallback(ctx: Ctx, routes: Route[], opts: { emptyFallthrough?: boolean } = {}): Promise<RouteOut> {
  const errors: Array<{ route: string; err: SidedoorError }> = [];
  let firstEmpty: { out: RouteOut; route: string } | null = null;
  const runnable = routes.filter((r) => !r.skip);
  let ran = 0;
  for (const r of routes) {
    if (r.skip) {
      ctx.attempts.push({ route: r.name, ms: 0, ok: false, skipped: true, error: r.skip });
      continue;
    }
    ran++;
    const trace: Trace = { calls: 0, cached: false };
    ctx.setTrace(trace);
    const t0 = Date.now();
    try {
      const out = await r.run();
      const att: Attempt = { route: r.name, url: trace.lastUrl, status: trace.lastStatus, ms: Date.now() - t0, ok: true };
      if (trace.cached) att.cached = true;
      ctx.attempts.push(att);
      const isLast = ran >= runnable.length;
      if (out.items.length === 0 && !out.partialError && opts.emptyFallthrough && !isLast) {
        if (!firstEmpty) firstEmpty = { out, route: r.name };
        ctx.note(`${r.name} returned 0 results; tried the next route`);
        continue;
      }
      if (out.items.length === 0 && firstEmpty) {
        ctx.backend = firstEmpty.route;
        return mergeNotes(ctx, firstEmpty.out);
      }
      ctx.backend = r.name;
      return mergeNotes(ctx, out);
    } catch (e) {
      const err =
        e instanceof SidedoorError
          ? e
          : e instanceof SyntaxError
            ? new SidedoorError('upstream_error', `${r.name} returned an unexpected (non-JSON) response: ${e.message.slice(0, 80)}`)
            : new SidedoorError('internal_error', `${r.name} parser failed: ${(e as Error)?.message ?? String(e)}`);
      ctx.attempts.push({
        route: r.name,
        url: trace.lastUrl,
        status: trace.lastStatus ?? err.status,
        ms: Date.now() - t0,
        ok: false,
        error: `${err.code}: ${err.message}`,
        ...(err.code === 'rate_limited' && trace.calls === 0 ? { skipped: true } : {}),
      });
      if (err.code === 'usage' || err.code === 'config') throw err;
      if (err.partialItems && err.partialItems.length) {
        ctx.backend = r.name;
        return { items: err.partialItems, partialError: err };
      }
      errors.push({ route: r.name, err });
    } finally {
      ctx.setTrace(null);
    }
  }
  if (firstEmpty) {
    ctx.backend = firstEmpty.route;
    return mergeNotes(ctx, firstEmpty.out);
  }
  if (errors.length === 0) {
    throw new SidedoorError('config', 'no route available for this command', {
      hint: routes.map((r) => `${r.name}: ${r.skip}`).join('; '),
    });
  }
  throw pickError(errors);
}

function mergeNotes(ctx: Ctx, out: RouteOut): RouteOut {
  for (const n of out.notes ?? []) ctx.note(n);
  return out;
}

export function pickError(errors: Array<{ route: string; err: SidedoorError }>): SidedoorError {
  if (errors.length === 1) return errors[0].err;
  const allNotFound = errors.every((e) => e.err.code === 'not_found');
  const sorted = [...errors].sort((a, b) => (PRECEDENCE[a.err.code] ?? 99) - (PRECEDENCE[b.err.code] ?? 99));
  const chosen = allNotFound ? errors[0] : sorted.find((e) => e.err.code !== 'not_found') ?? sorted[0];
  const summary = errors.map((e) => `${e.route}: ${e.err.code}`).join('; ');
  const out = new SidedoorError(chosen.err.code, `all routes failed (${summary}). ${chosen.route}: ${chosen.err.message}`, {
    status: chosen.err.status,
    retryAfterS: chosen.err.retryAfterS,
    hint:
      chosen.err.hint ??
      (!allNotFound && errors.some((e) => e.err.code === 'not_found')
        ? 'One route said not_found but others failed for other reasons, so the item may still exist.'
        : undefined),
    suggestedCommand: chosen.err.suggestedCommand,
  });
  return out;
}

/** Run async tasks with bounded concurrency, preserving order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}
