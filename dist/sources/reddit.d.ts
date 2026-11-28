import { type Ctx, type RouteOut } from '../core/context.js';
import { type TreeNode } from '../core/items.js';
import { type Item } from '../core/types.js';
import { type SourceDef } from './types.js';
export interface RedditRef {
    id: string;
    subreddit?: string;
    share?: string;
}
export declare function parseRedditRef(input: string): RedditRef;
export declare function asPostToItem(p: any): Item;
export declare function asCommentToItem(c: any): Item;
export declare function asTree(data: any[], sort: string | undefined): TreeNode[];
export declare function parseRedlibInstances(d: any): string[];
export declare function parseRedlibListing(html: string): Item[];
export declare function parseRedlibThread(html: string, postId: string): {
    post: Item;
    nodes: TreeNode[];
    more: number;
};
interface SearchArgs {
    query: string;
    subreddit?: string;
    author?: string;
    since?: number;
    until?: number;
    sort?: string;
    limit: number;
}
export declare function redditSearch(ctx: Ctx, a: SearchArgs): Promise<RouteOut>;
export declare const reddit: SourceDef;
export {};
