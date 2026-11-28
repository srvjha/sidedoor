import { type Item } from '../core/types.js';
import { type SourceDef } from './types.js';
export declare function parseVideoId(input: string): string;
/** Search-filter protobuf: upload date bucket (1 hour .. 5 year) + type=video. */
export declare function searchParams(since?: number, now?: number): {
    sp: string;
    bucket: string | null;
    bucketDays: number;
};
export declare function videoRendererToItem(v: any, now?: number): Item;
export declare function parseSearchJson(d: any, now?: number): {
    items: Item[];
    continuation?: string;
};
export declare function parseSearchHtml(html: string, now?: number): {
    items: Item[];
    continuation?: string;
};
interface Track {
    baseUrl: string;
    languageCode: string;
    kind?: string;
    name?: any;
    vssId?: string;
}
export declare function pickTrack(tracks: Track[], lang: string): {
    track: Track;
    uncertain: boolean;
} | null;
export interface Cue {
    startMs: number;
    text: string;
}
export declare function parseTimedText(body: string): Cue[];
export declare function stamp(ms: number): string;
/** Join cues into ~30 s paragraphs, each prefixed with a [m:ss] stamp the agent can cite (&t=Ns). */
export declare function cuesToText(cues: Cue[], every?: number): string;
export declare function videoFromPlayer(p: any, id: string): Item;
export declare function watchMeta(next: any): {
    published?: string;
    continuation?: string;
    commentCount?: string;
};
export declare function parseCommentMutations(d: any, videoId: string, now?: number): {
    items: Item[];
    continuation?: string;
};
export declare function parseChannelRss(xml: string): Item[];
export declare const youtube: SourceDef;
export {};
