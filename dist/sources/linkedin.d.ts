import { type Item } from '../core/types.js';
import { type SourceDef } from './types.js';
export declare function activityId(input: string): string | undefined;
export declare function parsePostHtml(html: string, url: string): {
    post: Item;
    comments: Item[];
    commentCount?: number;
};
export declare function parseEmbedHtml(html: string, id: string, url: string): Item;
export declare function parseJobCards(html: string): Item[];
export declare function parseJobDetail(html: string, id: string): Item;
export declare const linkedin: SourceDef;
