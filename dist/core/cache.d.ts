export interface CachedResponse {
    t: number;
    status: number;
    url: string;
    contentType: string;
    text: string;
}
export declare function cacheGet(key: string, ttlS: number): CachedResponse | null;
export declare function cachePut(key: string, entry: CachedResponse): void;
export declare function cacheClear(): boolean;
export declare function getCooldown(host: string): {
    until: number;
    reason: string;
} | null;
export declare function setCooldown(host: string, seconds: number, reason: string): void;
export declare function resetStateForTests(): void;
