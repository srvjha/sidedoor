import { type Ctx } from '../core/context.js';
import { type TreeNode } from '../core/items.js';
import { type Item } from '../core/types.js';
import { type SourceDef } from './types.js';
export declare function parseTweetId(input: string): string;
export declare function parseHandle(input: string): string;
export declare function fxToItem(s: any): Item;
export declare function vxToItem(d: any): Item;
export declare function syndicationToItem(d: any): Item;
export declare function oembedToItem(d: any, id: string): Item;
export declare function readOne(ctx: Ctx, id: string): Promise<Item>;
/** Build the reply tree from FxTwitter conversation pages. Nested replies are kept with depth, never treated as a mismatch. */
export declare function buildReplyTree(rootId: string, replies: Item[], rank: string): TreeNode[];
export declare function parseSyndicationTimeline(html: string): Item[];
export declare function fxUserToItem(u: any): Item;
export declare const x: SourceDef;
