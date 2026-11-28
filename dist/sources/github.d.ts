import { type Item } from '../core/types.js';
import { type SourceDef } from './types.js';
export declare function issueToItem(it: any): Item;
export declare function buildQuery(query: string, o: {
    repo?: string;
    type?: string;
    since?: number;
    until?: number;
    state?: string;
}): string;
export declare function parseIssueUrl(input: string): {
    repo: string;
    number: string;
};
export declare const github: SourceDef;
