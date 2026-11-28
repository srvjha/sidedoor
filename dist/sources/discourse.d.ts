import { type Item } from '../core/types.js';
import { type SourceDef } from './types.js';
export declare function normHost(h: string | undefined): string;
export declare function parseSearch(d: any, host: string): Item[];
export declare function parseTopic(d: any, host: string, limit: number): Item[];
export declare const discourse: SourceDef;
