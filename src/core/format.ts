import { prune } from './items.js';
import { SidedoorError, type Envelope, type Item } from './types.js';

export type Format = 'compact' | 'json' | 'md';

export interface Cursor {
  /** Upstream page cursor. */
  u?: string;
  /** Items of that page already shown. */
  s?: number;
  /** Characters of the first remaining item's text already shown. */
  o?: number;
}

export function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify(c)).toString('base64url');
}

export function decodeCursor(s: string | undefined): Cursor | undefined {
  if (!s) return undefined;
  try {
    const c = JSON.parse(Buffer.from(s, 'base64url').toString('utf8')) as Cursor;
    if (typeof c !== 'object' || c === null) throw new Error('bad');
    return c;
  } catch {
    // Accept raw upstream cursors too (e.g. a Bluesky cursor copied by hand).
    return { u: s };
  }
}

export interface RenderOpts {
  format: Format;
  raw: boolean;
  fields?: string[];
  /** Total output budget in characters. 0 = unlimited. */
  maxChars: number;
  /** Per-item text cap for multi-item compact/md output. 0 = no cap. */
  textCap: number;
  /** Cursor that produced this page (to compute the next one). */
  cursor?: Cursor;
  /** Upstream cursor for the following page, if the command returned one. */
  upstreamNext?: string | null;
}

export const DEFAULT_MAX_CHARS = 24_000;
export const DEFAULT_TEXT_CAP = 700;

function projectItem(it: Item, opts: RenderOpts): Record<string, unknown> {
  let o: Record<string, unknown> = { ...it };
  if (!opts.raw) delete o.raw;
  if (opts.fields && opts.fields.length) {
    const keep = new Set(opts.fields);
    o = Object.fromEntries(Object.entries(o).filter(([k]) => keep.has(k)));
  }
  return opts.format === 'json' ? o : prune(o);
}

function capText(o: Record<string, unknown>, cap: number): Record<string, unknown> {
  if (!cap || typeof o.text !== 'string' || o.text.length <= cap) return o;
  return { ...o, text: `${o.text.slice(0, cap - 1).trimEnd()}…`, text_truncated: true };
}

/** Apply a cursor's skip/offset to a fresh result list. */
export function applyCursor(items: Item[], c: Cursor | undefined, notes: string[]): Item[] {
  if (!c) return items;
  let out = items;
  if (c.s && c.s > 0) out = out.slice(c.s);
  if (c.o && c.o > 0 && out[0]?.text) {
    const first = { ...out[0], text: out[0].text!.slice(c.o) };
    out = [first, ...out.slice(1)];
    notes.push(`continuing the text of ${first.id} at character ${c.o}`);
  }
  return out;
}

export function render(env: Envelope, opts: RenderOpts): string {
  const multi = env.items.length > 1;
  const cap = opts.format === 'json' || !multi ? 0 : opts.textCap;
  const projected = env.items.map((it) => capText(projectItem(it, opts), cap));
  const budget = opts.maxChars > 0 ? opts.maxChars : Infinity;

  const baseCursor = opts.cursor ?? {};
  const meta = { ...env.meta };
  const errorPart = env.error;

  const finalize = (items: Record<string, unknown>[], truncated: boolean, next: string | null): Envelope => {
    const m = { ...meta, truncated: truncated || meta.truncated, next };
    if (truncated) {
      m.notes = [
        ...m.notes,
        `output budget ${opts.maxChars} chars reached: showing ${items.length} of ${env.items.length} item(s). Pass --cursor ${next} for the rest, or raise --max-chars.`,
      ];
    }
    return { ok: env.ok, error: errorPart, items: items as unknown as Item[], meta: m };
  };

  const upstreamNext = opts.upstreamNext ? encodeCursor({ u: opts.upstreamNext }) : null;
  const serialize = (e: Envelope) => (opts.format === 'md' ? toMarkdown(e) : stringify(e, opts.format));

  const full = serialize(finalize(projected, false, upstreamNext));
  if (full.length <= budget) return full;

  // Over budget: keep as many whole items as fit, then cut the next item's text if nothing fits.
  const placeholder = encodeCursor({ u: baseCursor.u, s: 99999, o: 9999999 });
  const shell = serialize(finalize([], true, placeholder)).length;
  let used = shell;
  const kept: Record<string, unknown>[] = [];
  for (const p of projected) {
    const len = itemLength(p, opts.format) + 2;
    if (used + len > budget) break;
    kept.push(p);
    used += len;
  }
  const skipBase = baseCursor.s ?? 0;
  if (kept.length === 0 && projected.length > 0) {
    const first = projected[0];
    const text = typeof first.text === 'string' ? first.text : '';
    const without = itemLength({ ...first, text: '' }, opts.format) + 40;
    const room = Math.max(200, budget - used - without);
    if (text.length > room) {
      const cut = cutAtBoundary(text, room);
      kept.push({ ...first, text: `${cut}…`, text_truncated: true });
      const offset = (baseCursor.s === skipBase && baseCursor.o ? baseCursor.o : 0) + cut.length;
      const next = encodeCursor({ u: baseCursor.u, s: skipBase, o: offset });
      return serialize(finalize(kept, true, next));
    }
    kept.push(first);
  }
  const next = encodeCursor({ u: baseCursor.u, s: skipBase + kept.length });
  return serialize(finalize(kept, true, next));
}

function cutAtBoundary(text: string, n: number): string {
  const slice = text.slice(0, n);
  const nl = slice.lastIndexOf('\n');
  if (nl > n * 0.7) return slice.slice(0, nl);
  const sp = slice.lastIndexOf(' ');
  if (sp > n * 0.8) return slice.slice(0, sp);
  return slice;
}

function itemLength(p: Record<string, unknown>, format: Format): number {
  if (format === 'md') return mdItem(p as unknown as Item, 1).length;
  return format === 'json' ? JSON.stringify(p, null, 2).length + 4 : JSON.stringify(p).length;
}

function stringify(e: Envelope, format: Format): string {
  if (format === 'json') return JSON.stringify(e, null, 2);
  const meta = prune({ ...e.meta }) as Record<string, unknown>;
  // Keep the stable keys even when empty so agents can rely on them.
  meta.source = e.meta.source;
  meta.command = e.meta.command;
  meta.backend = e.meta.backend ?? null;
  meta.attempts = e.meta.attempts;
  meta.truncated = e.meta.truncated;
  meta.next = e.meta.next;
  meta.notes = e.meta.notes;
  return JSON.stringify({ ok: e.ok, error: e.error ? prune(e.error) : null, items: e.items, meta });
}

function fmtNum(n: number | undefined): string | undefined {
  if (n === undefined) return undefined;
  return n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : String(n);
}

function mdItem(it: Item, n: number): string {
  const indent = it.kind === 'comment' && it.depth ? '  '.repeat(Math.max(0, it.depth - 1)) : '';
  const bits: string[] = [];
  if (it.author) bits.push(`@${it.author.replace(/^@/, '')}`);
  if (it.created_at) bits.push(it.date_precision === 'approx' ? `~${it.created_at.slice(0, 10)}` : it.created_at.slice(0, 16).replace('T', ' '));
  if (it.score !== undefined) bits.push(`score ${fmtNum(it.score)}`);
  if (it.comments !== undefined) bits.push(`${fmtNum(it.comments)} comments`);
  if (it.frozen) bits.push('counts frozen at capture');
  const ctxTitle = (it.extra?.story_title as string | undefined) ?? undefined;
  const head = it.title ? `**${it.title.replace(/\n/g, ' ')}**` : ctxTitle ? `_${it.kind} on "${ctxTitle}"_` : `_${it.kind}_`;
  const lines = [`${indent}${n}. ${head} — ${bits.join(' · ')}`, `${indent}   <${it.url}>`];
  if (it.text) {
    const body = it.text.split('\n').map((l) => `${indent}   > ${l}`).join('\n');
    lines.push(body);
  }
  return lines.join('\n');
}

export function toMarkdown(e: Envelope): string {
  const m = e.meta;
  const out: string[] = [];
  out.push(`# sidedoor ${m.source} ${m.command}: ${e.items.length} item(s)${e.ok ? '' : ' (with error)'}`);
  const metaBits = [`backend: ${m.backend ?? 'none'}`];
  if (m.total_estimate !== undefined) metaBits.push(`total ~${m.total_estimate}`);
  if (m.truncated) metaBits.push('truncated');
  out.push(`_${metaBits.join(' · ')}_`);
  if (e.error) out.push(`\n**Error ${e.error.code}:** ${e.error.message}${e.error.hint ? `\nHint: ${e.error.hint}` : ''}${e.error.suggested_command ? `\nTry: \`${e.error.suggested_command}\`` : ''}`);
  if (m.sources) {
    out.push('\n| source | status | items | backend | ms |\n|---|---|---|---|---|');
    for (const [s, st] of Object.entries(m.sources)) out.push(`| ${s} | ${st.ok ? 'ok' : st.error?.code ?? 'error'} | ${st.count} | ${st.backend ?? '-'} | ${st.ms} |`);
  }
  if (m.notes.length) out.push(`\n${m.notes.map((n) => `- note: ${n}`).join('\n')}`);
  out.push('');
  e.items.forEach((it, i) => out.push(mdItem(it, i + 1)));
  if (m.next) out.push(`\nMore: \`--cursor ${m.next}\``);
  return out.join('\n');
}

export function parseFormat(v: string | undefined): Format {
  if (!v) return 'compact';
  if (v === 'compact' || v === 'json' || v === 'md') return v;
  if (v === 'markdown') return 'md';
  throw new SidedoorError('usage', `--format must be json, md or compact (got "${v}")`);
}
