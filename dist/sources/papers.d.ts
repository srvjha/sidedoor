import { type Item } from '../core/types.js';
import { type SourceDef } from './types.js';
export declare function hfPaperToItem(d: any): Item;
export declare const huggingface: SourceDef;
export declare function parseArxiv(xml: string): {
    items: Item[];
    total?: number;
};
export declare function arxivQuery(query: string, since?: number, until?: number): string;
export declare const arxiv: SourceDef;
