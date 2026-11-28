export const ERROR_CODES = [
  'usage',
  'config',
  'auth_required',
  'rate_limited',
  'blocked',
  'not_found',
  'mismatch',
  'upstream_error',
  'network_error',
  'timeout',
  'internal_error',
] as const;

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

export type ItemKind =
  | 'post'
  | 'comment'
  | 'story'
  | 'video'
  | 'job'
  | 'paper'
  | 'issue'
  | 'question'
  | 'answer'
  | 'profile'
  | 'page'
  | 'result'
  | 'status';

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
  error?: { code: ErrorCode; message: string } | null;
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

export class SidedoorError extends Error {
  code: ErrorCode;
  status?: number;
  retryAfterS?: number;
  hint?: string;
  suggestedCommand?: string;
  /** Items gathered before the failure (partial results). */
  partialItems?: Item[];

  constructor(
    code: ErrorCode,
    message: string,
    opts: { status?: number; retryAfterS?: number; hint?: string; suggestedCommand?: string } = {},
  ) {
    super(message);
    this.name = 'SidedoorError';
    this.code = code;
    this.status = opts.status;
    this.retryAfterS = opts.retryAfterS;
    this.hint = opts.hint;
    this.suggestedCommand = opts.suggestedCommand;
  }
}

const RETRYABLE: Record<ErrorCode, boolean> = {
  usage: false,
  config: false,
  auth_required: false,
  rate_limited: true,
  blocked: false,
  not_found: false,
  mismatch: false,
  upstream_error: true,
  network_error: true,
  timeout: true,
  internal_error: false,
};

export function toErrorInfo(err: unknown): SdErrorInfo {
  if (err instanceof SidedoorError) {
    const info: SdErrorInfo = { code: err.code, message: err.message, retryable: RETRYABLE[err.code] };
    if (err.retryAfterS !== undefined) info.retry_after_s = err.retryAfterS;
    if (err.hint) info.hint = err.hint;
    if (err.suggestedCommand) info.suggested_command = err.suggestedCommand;
    return info;
  }
  const e = err as Error;
  return {
    code: 'internal_error',
    message: `internal error: ${e?.name ?? 'Error'}: ${e?.message ?? String(err)}`,
    retryable: false,
    hint: 'This is a sidedoor bug, not an upstream outage. Please report it at https://github.com/srvjha/sidedoor/issues',
  };
}

export const EXIT = { ok: 0, runtime: 1, usage: 2, empty: 66 } as const;

export function exitCodeFor(env: Envelope): number {
  if (env.items.length > 0) return EXIT.ok;
  if (env.error) {
    return env.error.code === 'usage' || env.error.code === 'config' ? EXIT.usage : EXIT.runtime;
  }
  return EXIT.empty;
}
