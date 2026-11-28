import { Ctx, type RouteOut } from './core/context.js';
export type CheckStatus = 'ok' | 'degraded' | 'auth_required' | 'unavailable' | 'optional' | 'error';
/** Test each capability (read vs search vs ...) with one tiny live call. Never reports ok without a real item. */
export declare function runCheck(ctx: Ctx, only?: string): Promise<RouteOut>;
