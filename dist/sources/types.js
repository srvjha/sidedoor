import { SidedoorError } from '../core/types.js';
export function requireArg(args, i, what, usage) {
    const v = args[i];
    if (v === undefined || v === '')
        throw new SidedoorError('usage', `missing ${what}. Usage: sidedoor ${usage}`);
    return v;
}
