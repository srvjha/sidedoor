/** Accepts YYYY-MM-DD, full ISO, epoch seconds, or relative spans like 7d, 24h, 2w, 3m (months), 1y. Returns epoch seconds. */
export declare function parseSince(input: string | undefined, now?: number): number | undefined;
export declare function isoFromEpoch(sec: number | undefined | null): string | undefined;
export declare function isoFromAny(v: unknown): string | undefined;
export declare function epochOf(iso: string | undefined): number | undefined;
/** "5 days ago", "21 hours ago", "1 yr ago", "Streamed 3 weeks ago", "2m ago", "18d ago" -> approximate ISO. */
export declare function parseRelative(text: string | undefined, now?: number): string | undefined;
/** Day-only text like "Nov 22, 2026" or "October 28, 2022", read as a UTC calendar day (never local time). */
export declare function isoFromDayText(s: string | undefined): string | undefined;
/** Redlib-style "Nov 28 2026, 07:48:15 UTC". */
export declare function parseRedlibDate(title: string | undefined): string | undefined;
export declare function dayString(sec: number): string;
