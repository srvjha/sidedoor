import { type Item } from '../core/types.js';
import { type SourceDef } from './types.js';
export declare function parseHnId(input: string): string;
export declare function hitToItem(h: any): Item;
export declare function parseAlgoliaSearch(d: any): {
    items: Item[];
    total: number;
    page: number;
    nbPages: number;
};
export declare function buildSearchUrl(o: {
    query: string;
    type?: string;
    since?: number;
    until?: number;
    sort?: string;
    minPoints?: number;
    minComments?: number;
    author?: string;
    limit: number;
    page?: number;
}): string;
export declare function algoliaTree(root: any, depth: number, limit: number): {
    items: Item[];
    omitted: number;
    total: number;
};
export declare const hn: SourceDef;
