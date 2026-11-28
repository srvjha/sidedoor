import { type TreeNode } from '../core/items.js';
import { type Item } from '../core/types.js';
import { type SourceDef } from './types.js';
export declare function storyToItem(s: any): Item;
export declare function commentsTree(comments: any[]): TreeNode[];
export declare function parseSearchHtml(html: string): Item[];
export declare const lobsters: SourceDef;
