import { type ReqOpts, type Resp, type Trace } from './http.js';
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
export declare class Ctx {
    source: string;
    command: string;
    flags: Flags;
    attempts: Attempt[];
    notes: string[];
    backend: string | null;
    upstreamCursor?: string;
    /** Per-source status for fan-out commands (kept even when the command fails). */
    sources?: Record<string, SourceStatus>;
    private trace;
    constructor(source: string, command: string, flags: Flags);
    child(source: string, command: string): Ctx;
    note(s: string): void;
    http(url: string, opts?: ReqOpts): Promise<Resp>;
    json<T = any>(url: string, opts?: ReqOpts): Promise<T>;
    str(name: string): string | undefined;
    bool(name: string): boolean;
    num(name: string, def: number, min?: number, max?: number): number;
    limit(def: number, max: number): number;
    since(): number | undefined;
    until(): number | undefined;
    /** Comment-tree controls shared by every read command. */
    treeOpts(defComments?: number, defDepth?: number): {
        comments: number;
        depth: number;
    };
    setTrace(t: Trace | null): void;
}
/** Try routes in order. Records every attempt. Returns the first non-empty result (or the first empty one). */
export declare function fallback(ctx: Ctx, routes: Route[], opts?: {
    emptyFallthrough?: boolean;
}): Promise<RouteOut>;
export declare function pickError(errors: Array<{
    route: string;
    err: SidedoorError;
}>): SidedoorError;
/** Run async tasks with bounded concurrency, preserving order. */
export declare function mapLimit<T, R>(items: T[], limit: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]>;
