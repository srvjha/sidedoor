import { SidedoorError, type ErrorCode } from './types.js';
import { cacheGet, cachePut, getCooldown, setCooldown } from './cache.js';

export const VERSION = '0.1.0';

export const UA = {
  sidedoor: `sidedoor/${VERSION} (+https://github.com/srvjha/sidedoor; read-only research CLI)`,
  browser:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  android: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
  ios: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
} as const;

export type UaKind = keyof typeof UA;

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;
let fetchImpl: FetchFn = (input, init) => globalThis.fetch(input, init);

/** Tests replace fetch with a fixture router; nothing else should call this. */
export function setFetch(fn: FetchFn | null): void {
  fetchImpl = fn ?? ((input, init) => globalThis.fetch(input, init));
}

export const settings = {
  /** false = --no-cache: nothing is read from or written to the cache. */
  cacheEnabled: true,
  /** Default TTL for calls that do not set one. */
  cacheTtlS: 600,
  /** --cache-ttl: overrides every per-call TTL when set. */
  cacheTtlOverride: undefined as number | undefined,
  timeoutMs: 12_000,
  verbose: false,
  retryBaseMs: 600,
};

/** Polite minimum spacing between calls to the same host, in ms. */
const MIN_INTERVAL_MS: Record<string, number> = {
  'export.arxiv.org': 3100,
  'www.linkedin.com': 1200,
  'search.brave.com': 2000,
  'r.jina.ai': 3000,
  'arctic-shift.photon-reddit.com': 350,
  'api.github.com': 250,
  'api.stackexchange.com': 150,
  'lobste.rs': 500,
  'syndication.twitter.com': 1000,
};

const hostNext = new Map<string, number>();

async function hostGate(host: string): Promise<void> {
  const interval = MIN_INTERVAL_MS[host] ?? (host.startsWith('redlib.') ? 500 : 0);
  if (!interval) return;
  const now = Date.now();
  const slot = Math.max(now, hostNext.get(host) ?? 0);
  hostNext.set(host, slot + interval);
  if (slot > now) await sleep(slot - now);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export interface Trace {
  calls: number;
  lastUrl?: string;
  lastStatus?: number;
  cached: boolean;
}

export interface ReqOpts {
  method?: 'GET' | 'POST' | 'HEAD';
  headers?: Record<string, string>;
  body?: string;
  ua?: UaKind;
  timeoutMs?: number;
  /** Number of retries for 429/5xx/network errors. Default 1. */
  retries?: number;
  /** Cache TTL override in seconds. 0 disables. */
  cacheTtlS?: number;
  /** Never cache (requests carrying user credentials). */
  private?: boolean;
  /** Statuses returned to the caller instead of thrown. */
  okStatus?: number[];
  /** Check HTML bodies for CAPTCHA / challenge pages (default true). */
  detectBlocks?: boolean;
  trace?: Trace;
  /** Do not put the host on cooldown when it rate-limits (use for per-query load shedding). */
  noCooldown?: boolean;
  /** 'manual' returns 3xx responses (with headers) instead of following them. */
  redirect?: 'follow' | 'manual';
}

export interface Resp {
  status: number;
  url: string;
  text: string;
  contentType: string;
  headers: Headers | null;
  ms: number;
  cached: boolean;
}

const BLOCK_PATTERNS: Array<[RegExp, string]> = [
  [/<title>\s*Just a moment\.\.\.\s*<\/title>/i, 'Cloudflare challenge'],
  [/cf-chl-|challenge-platform\/h\//i, 'Cloudflare challenge'],
  [/Making sure you(?:'|&#39;|’)re not a bot|anubis_challenge|Oh noes!/i, 'Anubis bot check'],
  [/<title>[^<]*captcha[^<]*<\/title>|g-recaptcha|h-captcha|hcaptcha\.com\/1\/api/i, 'CAPTCHA'],
  [/You(?:'|’)ve been blocked by network security/i, 'network security block'],
  [/unusual traffic from your computer network/i, 'unusual-traffic block'],
  [/<title>\s*Gandalf\b|You shall not pass/i, 'bot challenge'],
];

export function detectBlockPage(text: string): string | null {
  const head = text.length > 200_000 ? text.slice(0, 200_000) : text;
  for (const [re, label] of BLOCK_PATTERNS) if (re.test(head)) return label;
  return null;
}

export function statusToCode(status: number): ErrorCode {
  if (status === 401) return 'auth_required';
  if (status === 402 || status === 403 || status === 451 || status === 999 || status === 418) return 'blocked';
  if (status === 404 || status === 410) return 'not_found';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'upstream_error';
  return 'upstream_error';
}

function parseRetryAfter(h: string | null | undefined): number | undefined {
  if (!h) return undefined;
  const n = Number(h);
  if (Number.isFinite(n)) return Math.max(0, n);
  const d = Date.parse(h);
  if (Number.isFinite(d)) return Math.max(0, Math.round((d - Date.now()) / 1000));
  return undefined;
}

function shouldRetry(status: number): boolean {
  return status === 429 || (status >= 500 && status !== 501);
}

export async function request(url: string, opts: ReqOpts = {}): Promise<Resp> {
  const method = opts.method ?? 'GET';
  const u = new URL(url);
  const host = u.host;
  const trace = opts.trace;
  if (trace) {
    trace.lastUrl = url;
  }

  const cd = getCooldown(host);
  if (cd) {
    const left = Math.ceil((cd.until - Date.now()) / 1000);
    throw new SidedoorError('rate_limited', `${host} is cooling down after a rate limit (${left}s left): ${cd.reason}`, {
      retryAfterS: left,
    });
  }

  const ttl = opts.private || !settings.cacheEnabled ? 0 : (settings.cacheTtlOverride ?? opts.cacheTtlS ?? settings.cacheTtlS);
  const cacheKey = `${method} ${url} ${opts.body ?? ''} ${opts.ua ?? 'sidedoor'}`;
  if (method !== 'HEAD' && ttl > 0) {
    const hit = cacheGet(cacheKey, ttl);
    if (hit) {
      if (trace) {
        trace.calls++;
        trace.lastStatus = hit.status;
        trace.cached = true;
      }
      return { status: hit.status, url: hit.url, text: hit.text, contentType: hit.contentType, headers: null, ms: 0, cached: true };
    }
  }

  const headers: Record<string, string> = {
    'User-Agent': UA[opts.ua ?? 'sidedoor'],
    Accept: 'application/json, text/html;q=0.9, */*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    ...opts.headers,
  };
  const retries = opts.retries ?? 1;
  const timeoutMs = opts.timeoutMs ?? settings.timeoutMs;

  let lastErr: SidedoorError | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await hostGate(host);
    const started = Date.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    let res: Response;
    try {
      if (trace) trace.calls++;
      res = await fetchImpl(url, { method, headers, body: opts.body, signal: ac.signal, redirect: opts.redirect ?? 'follow' });
    } catch (e) {
      clearTimeout(timer);
      const aborted = (e as Error)?.name === 'AbortError' || ac.signal.aborted;
      lastErr = aborted
        ? new SidedoorError('timeout', `${host} did not answer within ${Math.round(timeoutMs / 1000)}s`)
        : new SidedoorError('network_error', `${host}: ${(e as Error)?.message ?? String(e)}`);
      if (settings.verbose) process.stderr.write(`sidedoor: ${method} ${url} -> ${lastErr.code}\n`);
      if (attempt < retries) {
        await sleep(settings.retryBaseMs + Math.random() * settings.retryBaseMs);
        continue;
      }
      throw lastErr;
    }
    let text: string;
    try {
      text = method === 'HEAD' ? '' : await res.text();
    } catch (e) {
      clearTimeout(timer);
      lastErr = ac.signal.aborted
        ? new SidedoorError('timeout', `${host} body did not finish within ${Math.round(timeoutMs / 1000)}s`)
        : new SidedoorError('network_error', `${host}: ${(e as Error)?.message ?? String(e)}`);
      if (attempt < retries) continue;
      throw lastErr;
    }
    clearTimeout(timer);
    const ms = Date.now() - started;
    const status = res.status;
    if (trace) trace.lastStatus = status;
    if (settings.verbose) process.stderr.write(`sidedoor: ${method} ${url} -> ${status} (${ms} ms)\n`);
    const contentType = res.headers.get('content-type') ?? '';

    if (opts.okStatus?.includes(status) || (opts.redirect === 'manual' && status >= 300 && status < 400)) {
      return { status, url: res.url || url, text, contentType, headers: res.headers, ms, cached: false };
    }

    if (status >= 200 && status < 300) {
      if (opts.detectBlocks !== false && /html/i.test(contentType)) {
        const block = detectBlockPage(text);
        if (block) throw new SidedoorError('blocked', `${host} served a ${block} page instead of content`, { status });
      }
      if (ttl > 0 && method !== 'HEAD') {
        cachePut(cacheKey, { t: Date.now(), status, url: res.url || url, contentType, text });
      }
      return { status, url: res.url || url, text, contentType, headers: res.headers, ms, cached: false };
    }

    const retryAfter = parseRetryAfter(res.headers.get('retry-after'));
    const code = statusToCode(status);
    const snippet = text.replace(/\s+/g, ' ').slice(0, 160);
    const block = /html/i.test(contentType) ? detectBlockPage(text) : null;
    lastErr = new SidedoorError(code, `${host} returned HTTP ${status}${block ? ` (${block})` : ''}${snippet && !block ? `: ${snippet}` : ''}`, {
      status,
      retryAfterS: retryAfter,
    });
    if (shouldRetry(status) && attempt < retries) {
      const wait = Math.min(4000, retryAfter !== undefined ? retryAfter * 1000 : settings.retryBaseMs * (attempt + 1) + Math.random() * 400);
      await sleep(wait);
      continue;
    }
    if (status === 429 && !opts.noCooldown) {
      setCooldown(host, Math.min(3600, Math.max(60, retryAfter ?? 300)), `HTTP 429 at ${new Date().toISOString()}`);
    }
    throw lastErr;
  }
  throw lastErr ?? new SidedoorError('network_error', `${host}: request failed`);
}

export function parseJson<T = any>(resp: Resp, what: string): T {
  try {
    return JSON.parse(resp.text) as T;
  } catch {
    const block = detectBlockPage(resp.text);
    if (block) throw new SidedoorError('blocked', `${what} served a ${block} page instead of JSON`);
    throw new SidedoorError('upstream_error', `${what} returned non-JSON (HTTP ${resp.status}, ${resp.text.slice(0, 80).replace(/\s+/g, ' ')})`);
  }
}

export async function getJson<T = any>(url: string, opts: ReqOpts = {}): Promise<T> {
  const r = await request(url, opts);
  return parseJson<T>(r, new URL(url).host);
}

export function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  return p.toString();
}
