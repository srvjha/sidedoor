import { type Item } from '../core/types.js';
import { type SourceDef } from './types.js';
export declare function atUriFromInput(input: string): string;
export declare function webUrl(uri: string, handle?: string): string;
export declare function postToItem(p: any): Item;
export declare function threadToItems(thread: any, depth: number, limit: number): {
    root: Item;
    items: Item[];
    omitted: number;
    total: number;
};
export declare const bluesky: SourceDef;
