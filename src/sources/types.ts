import type { Ctx, RouteOut } from '../core/context.js';
import { SidedoorError } from '../core/types.js';

export interface CommandDef {
  usage: string;
  summary: string;
  run: (ctx: Ctx, args: string[]) => Promise<RouteOut>;
}

export interface SearchOpts {
  limit: number;
  since?: number;
  until?: number;
}

export interface CapabilityCheck {
  capability: string;
  /** Returns a reason when the capability cannot run at all (no network call made). */
  unavailable?: () => string | null;
  /** 'auth_required' etc. reported for unavailable checks. */
  unavailableStatus?: 'auth_required' | 'unavailable' | 'optional';
  run: (ctx: Ctx) => Promise<RouteOut>;
}

export interface SourceDef {
  name: string;
  aliases?: string[];
  summary: string;
  commands: Record<string, CommandDef>;
  /** Used by the multi-source `sidedoor search`. */
  search?: (ctx: Ctx, query: string, o: SearchOpts) => Promise<RouteOut>;
  /** Included in `--sources default`. */
  inDefaultSearch?: boolean;
  checks: CapabilityCheck[];
  /** Map a URL to a command for `sidedoor read URL`. */
  matchUrl?: (u: URL) => { command: string; args: string[] } | null;
}

export function requireArg(args: string[], i: number, what: string, usage: string): string {
  const v = args[i];
  if (v === undefined || v === '') throw new SidedoorError('usage', `missing ${what}. Usage: sidedoor ${usage}`);
  return v;
}
