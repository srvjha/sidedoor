import { type ErrorCode } from './types.js';
export declare const VERSION = "0.1.1";
export declare const UA: {
    readonly sidedoor: "sidedoor/0.1.1 (+https://github.com/srvjha/sidedoor; read-only research CLI)";
    readonly browser: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
    readonly android: "com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip";
    readonly ios: "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";
};
export type UaKind = keyof typeof UA;
type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;
/** Tests replace fetch with a fixture router; nothing else should call this. */
export declare function setFetch(fn: FetchFn | null): void;
export declare const settings: {
    /** false = --no-cache: nothing is read from or written to the cache. */
    cacheEnabled: boolean;
    /** Default TTL for calls that do not set one. */
    cacheTtlS: number;
    /** --cache-ttl: overrides every per-call TTL when set. */
    cacheTtlOverride: number | undefined;
    timeoutMs: number;
    verbose: boolean;
    retryBaseMs: number;
};
export declare function sleep(ms: number): Promise<void>;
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
export declare function detectBlockPage(text: string): string | null;
export declare function statusToCode(status: number): ErrorCode;
export declare function request(url: string, opts?: ReqOpts): Promise<Resp>;
export declare function parseJson<T = any>(resp: Resp, what: string): T;
export declare function getJson<T = any>(url: string, opts?: ReqOpts): Promise<T>;
export declare function qs(params: Record<string, string | number | boolean | undefined | null>): string;
export {};
