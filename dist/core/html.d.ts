export declare function decodeEntities(s: string): string;
/** HTML fragment -> readable plain text with paragraph breaks and link URLs kept. */
export declare function htmlToText(html: string | undefined | null): string;
export declare function stripTags(s: string): string;
/** First capture group of the first match, or undefined. */
export declare function pick(re: RegExp, s: string): string | undefined;
export declare function attr(tag: string, name: string): string | undefined;
/** Split an HTML document on an opening-tag marker and return the chunks after each marker. */
export declare function chunksAfter(html: string, marker: RegExp): string[];
export declare function parseIntLoose(s: string | undefined | null): number | undefined;
/** Extract JSON-LD objects from a page. */
export declare function jsonLd(html: string): any[];
/** Extract a JS object assigned in a page, e.g. `var ytInitialData = {...};`, by brace matching. */
export declare function extractAssignedJson(html: string, varName: string): any | undefined;
/** Minimal XML helpers for Atom/RSS. */
export declare function xmlEntries(xml: string, tag: string): string[];
export declare function xmlText(block: string, tag: string): string | undefined;
export declare function xmlAll(block: string, tag: string): string[];
export declare function truncate(s: string | undefined, n: number): string | undefined;
