/**
 * OPT-IN ONLY. X search through the user's own logged-in session (auth_token + ct0 cookies).
 * This acts as the user's account. It is never used unless the user ran `sidedoor login x`
 * and confirmed the risk. Experimental: X changes its web client often, and this route is not
 * exercised by sidedoor's live smoke tests (they never use an account).
 */
import type { Ctx } from '../core/context.js';
import type { XLogin } from '../core/config.js';
import { type Item } from '../core/types.js';
interface Discovered {
    queryId: string;
    bearer: string;
}
/** Find the SearchTimeline query id and the public web bearer in X's JS bundles (cached 24h). */
export declare function discover(ctx: Ctx, login: XLogin): Promise<Discovered>;
export declare function parseSearchTimeline(d: any): Item[];
export declare function xGraphqlSearch(ctx: Ctx, login: XLogin, query: string, limit: number, since?: number, until?: number): Promise<Item[]>;
export {};
