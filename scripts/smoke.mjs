#!/usr/bin/env node
// Low-volume live smoke test: one tiny request per capability (via `sidedoor check`), plus a few end-to-end commands.
// Network required. Prints an honest table; exits 1 only if a capability marked "core" errors (use --strict to fail on any error).
import { run } from '../dist/cli.js';

const strict = process.argv.includes('--strict');
const only = process.argv.slice(2).find((a) => !a.startsWith('--'));
const CORE = new Set(['reddit.read', 'hn.search', 'hn.comment-search', 'hn.read', 'x.read', 'x.replies', 'youtube.search', 'youtube.read', 'bluesky.search']);

const t0 = Date.now();
const r = await run(only ? ['check', only] : ['check']);
const env = JSON.parse(r.text);
const rows = env.items.map((i) => ({ id: i.id, status: i.extra.status, ms: i.extra.ms, detail: i.text }));

const e2e = only
  ? []
  : [
      ['search "rust" --sources hn,bluesky --since 3d --limit 4', ['search', 'rust', '--sources', 'hn,bluesky', '--since', '3d', '--limit', '4']],
      ['x replies karpathy/1886192184808149383 --limit 10', ['x', 'replies', 'https://x.com/karpathy/status/1886192184808149383', '--limit', '10']],
    ];
for (const [label, args] of e2e) {
  const s = Date.now();
  const out = await run(args);
  let e;
  try {
    e = JSON.parse(out.text);
  } catch {
    e = { ok: false, items: [], error: { code: 'internal_error', message: 'non-JSON output' } };
  }
  rows.push({ id: `e2e: ${label}`, status: out.code === 0 ? 'ok' : out.code === 66 ? 'degraded' : 'error', ms: Date.now() - s, detail: e.ok || e.items.length ? `${e.items.length} items via ${e.meta?.backend}` : `${e.error?.code}: ${e.error?.message?.slice(0, 120)}` });
}

const w = Math.max(...rows.map((x) => x.id.length));
for (const x of rows) console.log(`${x.id.padEnd(w)}  ${String(x.status).padEnd(13)} ${String(x.ms ?? '').padStart(6)}ms  ${x.detail.replace(/\s+/g, ' ').slice(0, 140)}`);
const tally = {};
for (const x of rows) tally[x.status] = (tally[x.status] ?? 0) + 1;
console.log(`\n${rows.length} checks in ${((Date.now() - t0) / 1000).toFixed(1)}s: ${Object.entries(tally).map(([k, v]) => `${v} ${k}`).join(', ')}`);
const coreFail = rows.filter((x) => CORE.has(x.id) && x.status === 'error');
if (coreFail.length) console.log(`core capability errors: ${coreFail.map((x) => x.id).join(', ')}`);
process.exitCode = coreFail.length || (strict && rows.some((x) => x.status === 'error')) ? 1 : 0;
