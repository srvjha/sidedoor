import type { Ctx } from './context.js';
import type { Item } from './types.js';
export interface TreeNode {
    item: Item;
    children: TreeNode[];
}
/**
 * Flatten a comment tree pre-order (parents before children, sibling order kept),
 * stopping at maxDepth (root comments are depth 1) and at `limit` comments in total.
 * Returns the comments and how many were left out.
 */
export declare function flattenTree(nodes: TreeNode[], maxDepth: number, limit: number): {
    items: Item[];
    omitted: number;
    total: number;
};
/** Client-side date window. Items without a date are kept and counted in a note. */
export declare function filterWindow(ctx: Ctx, items: Item[], since?: number, until?: number, label?: string): Item[];
export declare function sortItems(items: Item[], sort: string | undefined): Item[];
export declare function engagementScore(it: Item): number;
export declare function canonicalUrl(u: string): string;
export declare function dedupe(items: Item[]): {
    items: Item[];
    removed: number;
};
/** Drop undefined/null/empty fields recursively for compact output. */
export declare function prune<T>(v: T): T;
export declare function num(v: unknown): number | undefined;
export declare function counts(o: Record<string, unknown>): Record<string, number> | undefined;
