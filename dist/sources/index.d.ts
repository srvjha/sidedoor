import type { SourceDef } from './types.js';
/** Order matters for `sidedoor read URL`: specific hosts first, generic patterns (discourse, mastodon) last. */
export declare const SOURCES: SourceDef[];
export declare function findSource(name: string): SourceDef | undefined;
export declare const DEFAULT_SEARCH: string[];
export declare const SEARCHABLE: string[];
