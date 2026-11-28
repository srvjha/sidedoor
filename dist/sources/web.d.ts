import { type Ctx, type RouteOut } from '../core/context.js';
import { type Item } from '../core/types.js';
import { type SourceDef } from './types.js';
export interface WebResult {
    title: string;
    url: string;
    description?: string;
    created_at?: string;
    date_precision?: 'exact' | 'approx';
}
/** Brave freshness: pd/pw/pm/py for the HTML page, or a custom range for the API. */
export declare function braveFreshness(since?: number, now?: number): string | undefined;
export declare function parseBraveApi(d: any): WebResult[];
/** Parse the Brave results page. Brave now cloaks most result links (/go/v1/...); those are counted, not returned. */
export declare function parseBraveHtml(html: string, now?: number): {
    results: WebResult[];
    cloaked: number;
};
export declare function braveSearch(ctx: Ctx, query: string, o: {
    since?: number;
    count: number;
}): Promise<{
    results: WebResult[];
    route: string;
}>;
export declare function parseGoogleNews(xml: string): Item[];
export declare function gnewsUrl(query: string, since?: number): string;
export declare function parseJina(text: string, url: string): Item;
export declare function parseHtmlPage(html: string, url: string): Item;
export declare function webRead(ctx: Ctx, url: string): Promise<RouteOut>;
export declare const web: SourceDef;
