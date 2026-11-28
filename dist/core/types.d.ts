export declare const ERROR_CODES: readonly ["usage", "config", "auth_required", "rate_limited", "blocked", "not_found", "mismatch", "upstream_error", "network_error", "timeout", "internal_error"];
export type ErrorCode = (typeof ERROR_CODES)[number];
export interface SdErrorInfo {
    code: ErrorCode;
    message: string;
    /** True when the same command may succeed if rerun later. */
    retryable: boolean;
    retry_after_s?: number;
    hint?: string;
    suggested_command?: string;
}
export interface Attempt {
    route: string;
    url?: string;
    status?: number;
    ms: number;
    ok: boolean;
    error?: string;
    cached?: boolean;
    skipped?: boolean;
}
export type ItemKind = 'post' | 'comment' | 'story' | 'video' | 'job' | 'paper' | 'issue' | 'question' | 'answer' | 'profile' | 'page' | 'result' | 'status';
export interface Item {
    source: string;
    kind: ItemKind;
    id: string;
    url: string;
    title?: string;
    text?: string;
    author?: string;
    /** ISO 8601, UTC. */
    created_at?: string;
    /** "exact" (upstream timestamp) or "approx" (derived from text like "3 days ago"). */
    date_precision?: 'exact' | 'approx' | 'day';
    /** Normalized primary engagement (points, likes, upvotes, reactions). */
    score?: number;
    /** Normalized reply/comment count. */
    comments?: number;
    /** Native engagement counters. */
    engagement?: Record<string, number>;
    parent_id?: string;
    depth?: number;
    /** For archive sources: when the upstream copy was captured (ISO). */
    captured_at?: string;
    /** True when counts are a snapshot frozen at capture time, not live. */
    frozen?: boolean;
    /** Set by the formatter when text was cut for the token budget. */
    text_truncated?: boolean;
    extra?: Record<string, unknown>;
    raw?: unknown;
}
export interface SourceStatus {
    ok: boolean;
    count: number;
    backend?: string | null;
    ms: number;
    error?: {
        code: ErrorCode;
        message: string;
    } | null;
    notes?: string[];
}
export interface Meta {
    source: string;
    command: string;
    backend: string | null;
    attempts: Attempt[];
    notes: string[];
    truncated: boolean;
    next: string | null;
    total_estimate?: number;
    partial?: boolean;
    sources?: Record<string, SourceStatus>;
    dropped_out_of_window?: number;
    ms?: number;
}
export interface Envelope {
    ok: boolean;
    error: SdErrorInfo | null;
    items: Item[];
    meta: Meta;
}
export declare class SidedoorError extends Error {
    code: ErrorCode;
    status?: number;
    retryAfterS?: number;
    hint?: string;
    suggestedCommand?: string;
    /** Items gathered before the failure (partial results). */
    partialItems?: Item[];
    constructor(code: ErrorCode, message: string, opts?: {
        status?: number;
        retryAfterS?: number;
        hint?: string;
        suggestedCommand?: string;
    });
}
export declare function toErrorInfo(err: unknown): SdErrorInfo;
export declare const EXIT: {
    readonly ok: 0;
    readonly runtime: 1;
    readonly usage: 2;
    readonly empty: 66;
};
export declare function exitCodeFor(env: Envelope): number;
