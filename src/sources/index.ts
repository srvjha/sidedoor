import type { SourceDef } from './types.js';
import { reddit } from './reddit.js';
import { x } from './x.js';
import { hn } from './hn.js';
import { youtube } from './youtube.js';
import { bluesky } from './bluesky.js';
import { linkedin } from './linkedin.js';
import { github } from './github.js';
import { stackexchange } from './stackexchange.js';
import { lobsters } from './lobsters.js';
import { discourse } from './discourse.js';
import { substack } from './substack.js';
import { huggingface, arxiv } from './papers.js';
import { mastodon } from './mastodon.js';
import { web } from './web.js';

/** Order matters for `sidedoor read URL`: specific hosts first, generic patterns (discourse, mastodon) last. */
export const SOURCES: SourceDef[] = [reddit, x, hn, youtube, bluesky, linkedin, github, stackexchange, lobsters, substack, huggingface, arxiv, discourse, mastodon, web];

export function findSource(name: string): SourceDef | undefined {
  const n = name.toLowerCase();
  return SOURCES.find((s) => s.name === n || s.aliases?.includes(n));
}

export const DEFAULT_SEARCH = SOURCES.filter((s) => s.inDefaultSearch).map((s) => s.name);
export const SEARCHABLE = SOURCES.filter((s) => s.search).map((s) => s.name);
