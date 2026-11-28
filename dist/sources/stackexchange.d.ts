import { type Item } from '../core/types.js';
import { type SourceDef } from './types.js';
export declare function questionToItem(q: any, site: string): Item;
export declare function answerToItem(a: any, site: string): Item;
export declare function parseQuestionRef(input: string): {
    id: string;
    site: string;
};
export declare const stackexchange: SourceDef;
