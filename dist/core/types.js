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
];
export class SidedoorError extends Error {
    code;
    status;
    retryAfterS;
    hint;
    suggestedCommand;
    /** Items gathered before the failure (partial results). */
    partialItems;
    constructor(code, message, opts = {}) {
        super(message);
        this.name = 'SidedoorError';
        this.code = code;
        this.status = opts.status;
        this.retryAfterS = opts.retryAfterS;
        this.hint = opts.hint;
        this.suggestedCommand = opts.suggestedCommand;
    }
}
const RETRYABLE = {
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
export function toErrorInfo(err) {
    if (err instanceof SidedoorError) {
        const info = { code: err.code, message: err.message, retryable: RETRYABLE[err.code] };
        if (err.retryAfterS !== undefined)
            info.retry_after_s = err.retryAfterS;
        if (err.hint)
            info.hint = err.hint;
        if (err.suggestedCommand)
            info.suggested_command = err.suggestedCommand;
        return info;
    }
    const e = err;
    return {
        code: 'internal_error',
        message: `internal error: ${e?.name ?? 'Error'}: ${e?.message ?? String(err)}`,
        retryable: false,
        hint: 'This is a sidedoor bug, not an upstream outage. Please report it at https://github.com/srvjha/sidedoor/issues',
    };
}
export const EXIT = { ok: 0, runtime: 1, usage: 2, empty: 66 };
export function exitCodeFor(env) {
    if (env.items.length > 0)
        return EXIT.ok;
    if (env.error) {
        return env.error.code === 'usage' || env.error.code === 'config' ? EXIT.usage : EXIT.runtime;
    }
    return EXIT.empty;
}
