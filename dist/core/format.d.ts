import { type Envelope, type Item } from './types.js';
export type Format = 'compact' | 'json' | 'md';
export interface Cursor {
    /** Upstream page cursor. */
    u?: string;
    /** Items of that page already shown. */
    s?: number;
    /** Characters of the first remaining item's text already shown. */
    o?: number;
}
export declare function encodeCursor(c: Cursor): string;
export declare function decodeCursor(s: string | undefined): Cursor | undefined;
export interface RenderOpts {
    format: Format;
    raw: boolean;
    fields?: string[];
    /** Total output budget in characters. 0 = unlimited. */
    maxChars: number;
    /** Per-item text cap for multi-item compact/md output. 0 = no cap. */
    textCap: number;
    /** Cursor that produced this page (to compute the next one). */
    cursor?: Cursor;
    /** Upstream cursor for the following page, if the command returned one. */
    upstreamNext?: string | null;
}
export declare const DEFAULT_MAX_CHARS = 24000;
export declare const DEFAULT_TEXT_CAP = 700;
/** Apply a cursor's skip/offset to a fresh result list. */
export declare function applyCursor(items: Item[], c: Cursor | undefined, notes: string[]): Item[];
export declare function render(env: Envelope, opts: RenderOpts): string;
export declare function toMarkdown(e: Envelope): string;
export declare function parseFormat(v: string | undefined): Format;
