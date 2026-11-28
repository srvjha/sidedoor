import { Ctx, type RouteOut } from './core/context.js';
import { type Item, type SourceStatus } from './core/types.js';
export declare function resolveSources(spec: string | undefined): string[];
/** Round-robin by source so one chatty source cannot crowd out the others. */
export declare function interleave(groups: Item[][]): Item[];
export declare function multiSearch(ctx: Ctx, query: string): Promise<RouteOut & {
    sources: Record<string, SourceStatus>;
}>;
