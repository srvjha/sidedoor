import { SidedoorError } from './types.js';

/** Accepts YYYY-MM-DD, full ISO, epoch seconds, or relative spans like 7d, 24h, 2w, 3m (months), 1y. Returns epoch seconds. */
export function parseSince(input: string | undefined, now = Date.now()): number | undefined {
  if (input === undefined || input === '') return undefined;
  const s = input.trim().toLowerCase();
  const rel = /^(\d+(?:\.\d+)?)\s*(h|d|w|m|mo|y)$/.exec(s);
  if (rel) {
    const n = Number(rel[1]);
    const unit = rel[2];
    const hours = unit === 'h' ? n : unit === 'd' ? n * 24 : unit === 'w' ? n * 24 * 7 : unit === 'm' || unit === 'mo' ? n * 24 * 30 : n * 24 * 365;
    return Math.floor((now - hours * 3600_000) / 1000);
  }
  if (/^\d{9,11}$/.test(s)) return Number(s);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const t = Date.parse(`${s}T00:00:00Z`);
    if (Number.isFinite(t)) return Math.floor(t / 1000);
  }
  const t = Date.parse(input);
  if (Number.isFinite(t)) return Math.floor(t / 1000);
  throw new SidedoorError('usage', `cannot parse date "${input}": use YYYY-MM-DD, an ISO timestamp, or a span like 7d, 24h, 2w, 1m`);
}

export function isoFromEpoch(sec: number | undefined | null): string | undefined {
  if (sec === undefined || sec === null || !Number.isFinite(sec)) return undefined;
  return new Date(sec * 1000).toISOString().replace('.000Z', 'Z');
}

export function isoFromAny(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v === 'number') return isoFromEpoch(v > 1e12 ? Math.floor(v / 1000) : v);
  const t = Date.parse(String(v));
  if (!Number.isFinite(t)) return undefined;
  return new Date(t).toISOString().replace('.000Z', 'Z');
}

export function epochOf(iso: string | undefined): number | undefined {
  if (!iso) return undefined;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.floor(t / 1000) : undefined;
}

/** "5 days ago", "21 hours ago", "1 yr ago", "Streamed 3 weeks ago", "2m ago", "18d ago" -> approximate ISO. */
export function parseRelative(text: string | undefined, now = Date.now()): string | undefined {
  if (!text) return undefined;
  const s = text.toLowerCase();
  if (/just now|moments? ago/.test(s)) return new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const m = /(\d+)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|hr|h|days?|d|weeks?|wks?|w|months?|mos?|mo|years?|yrs?|yr|y)\b\s*ago/.exec(s);
  if (!m) return undefined;
  const n = Number(m[1]);
  const u = m[2];
  let sec: number;
  if (/^s/.test(u)) sec = n;
  else if (/^(m|mins?|minutes?)$/.test(u)) sec = n * 60;
  else if (/^h/.test(u)) sec = n * 3600;
  else if (/^d/.test(u)) sec = n * 86400;
  else if (/^w/.test(u)) sec = n * 7 * 86400;
  else if (/^mo/.test(u)) sec = n * 30 * 86400;
  else sec = n * 365 * 86400;
  return new Date(now - sec * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Day-only text like "Nov 22, 2026" or "October 28, 2022", read as a UTC calendar day (never local time). */
export function isoFromDayText(s: string | undefined): string | undefined {
  if (!s) return undefined;
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return isoFromAny(`${t}T00:00:00Z`);
  return isoFromAny(/(utc|gmt|z|[+-]\d{2}:?\d{2})$/i.test(t) ? t : `${t} 00:00 UTC`);
}

/** Redlib-style "Nov 28 2026, 07:48:15 UTC". */
export function parseRedlibDate(title: string | undefined): string | undefined {
  if (!title) return undefined;
  const m = /([A-Z][a-z]{2}) (\d{1,2}) (\d{4}), (\d{2}:\d{2}:\d{2}) UTC/.exec(title);
  if (!m) return undefined;
  return isoFromAny(`${m[1]} ${m[2]} ${m[3]} ${m[4]} UTC`);
}

export function dayString(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(0, 10);
}
