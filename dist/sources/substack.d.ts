import { type TreeNode } from '../core/items.js';
import { type Item } from '../core/types.js';
import { type SourceDef } from './types.js';
export declare function pubBase(input: string): string;
export declare function archivePostToItem(p: any, base: string): Item;
export declare function parseRss(xml: string, base: string): Item[];
export declare function commentTree(comments: any[], postUrl: string): TreeNode[];
export declare const substack: SourceDef;
