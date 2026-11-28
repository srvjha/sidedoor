import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { json, mockFetch, runCli } from './helpers.mjs';
import { interleave, resolveSources } from '../dist/search.js';

const STABLE_META = ['source', 'command', 'backend', 'attempts', 'notes', 'truncated', 'next'];

test('envelope shape is stable on success and on error', async () => {
  mockFetch([['hn.algolia.com', { file: 'hn/search_story.json' }]]);
  const ok = await runCli(['hn', 'search', 'claude']);
  for (const k of ['ok', 'error', 'items', 'meta']) assert.ok(k in ok.env, k);
  for (const k of STABLE_META) assert.ok(k in ok.env.meta, k);
  const bad = await runCli(['hn', 'search']);
  assert.equal(bad.code, 2);
  assert.equal(bad.env.ok, false);
  assert.equal(bad.env.error.code, 'usage');
  for (const k of STABLE_META) assert.ok(k in bad.env.meta, k);
});

test('unknown source / command -> usage exit 2; help and version exit 0', async () => {
  assert.equal((await runCli(['nope', 'x'])).code, 2);
  assert.equal((await runCli(['hn', 'nope'])).code, 2);
  const h = await runCli(['--help']);
  assert.equal(h.code, 0);
  assert.match(h.text, /sidedoor search "QUERY"/);
  assert.match((await runCli(['reddit'])).text, /reddit search QUERY/);
  assert.match((await runCli(['--version'])).text, /^\d+\.\d+\.\d+$/);
});

test('--format md and --fields', async () => {
  mockFetch([['hn.algolia.com', { file: 'hn/search_story.json' }]]);
  const md = await runCli(['hn', 'search', 'claude', '--format', 'md']);
  assert.match(md.text, /^# sidedoor hn search: 5 item/);
  const f = await runCli(['hn', 'search', 'claude', '--fields', 'id,url']);
  assert.deepEqual(Object.keys(f.env.items[0]).sort(), ['id', 'url']);
});

test('--max-chars truncates and --cursor continues where it stopped', async () => {
  mockFetch([['hn.algolia.com', { file: 'hn/search_story.json' }]]);
  const a = await runCli(['hn', 'search', 'claude', '--max-chars', '1800']);
  assert.ok(a.text.length <= 1800);
  assert.equal(a.env.meta.truncated, true);
  const shown = a.env.items.length;
  assert.ok(shown >= 1 && shown < 5);
  const b = await runCli(['hn', 'search', 'claude', '--cursor', a.env.meta.next, '--max-chars', '0']);
  assert.equal(b.env.items.length, 5 - shown);
  assert.notEqual(b.env.items[0].id, a.env.items[0].id);
});

test('read URL dispatcher routes hosts to sources and unknown hosts to web read', async () => {
  mockFetch([
    ['hn.algolia.com/api/v1/items', { file: 'hn/item.json' }],
    ['firebaseio.com', { file: 'hn/fb_item.json' }],
    ['r.jina.ai', { body: 'Title: Example Domain\n\nMarkdown Content:\nThis domain is for use in documentation examples without needing permission.', type: 'text/plain' }],
  ]);
  const h = await runCli(['read', 'https://news.ycombinator.com/item?id=50634426', '--comments', '2']);
  assert.equal(h.env.meta.source, 'hn');
  assert.equal(h.env.items[0].id, '50634426');
  const w = await runCli(['read', 'https://example.com/']);
  assert.equal(w.env.meta.source, 'web');
  assert.equal(w.env.items[0].title, 'Example Domain');
});

test('multi-source search: parallel fan-out, interleave, dedupe, per-source status; one source failing is partial, not fatal', async () => {
  mockFetch([
    ['hn.algolia.com', { file: 'hn/search_story.json' }],
    ['api.bsky.app', { file: 'bluesky/search.json' }],
    ['api.github.com', { status: 403, body: '{"message":"API rate limit exceeded"}', type: 'application/json' }],
  ]);
  const r = await runCli(['search', 'claude code', '--sources', 'hn,bluesky,github', '--limit', '6']);
  assert.equal(r.code, 0);
  assert.equal(r.env.ok, true);
  assert.equal(r.env.meta.partial, true);
  assert.equal(r.env.items.length, 6);
  assert.deepEqual(r.env.items.slice(0, 4).map((i) => i.source), ['hn', 'bluesky', 'hn', 'bluesky']);
  const s = r.env.meta.sources;
  assert.equal(s.hn.ok, true);
  assert.equal(s.github.ok, false);
  assert.equal(s.github.error.code, 'rate_limited');
  assert.match(r.env.meta.notes.join(' '), /sources with errors: github/);
});

test('multi-source search: x without login reports auth_required in its status', async () => {
  mockFetch([['hn.algolia.com', { file: 'hn/search_story.json' }]]);
  const r = await runCli(['search', 'q', '--sources', 'hn,x']);
  assert.equal(r.env.meta.sources.x.error.code, 'auth_required');
  assert.equal(r.env.meta.sources.hn.count, 5);
});

test('resolveSources and interleave', () => {
  assert.ok(resolveSources('all').includes('arxiv'));
  assert.ok(resolveSources(undefined).includes('reddit'));
  assert.deepEqual(resolveSources('bsky,yt'), ['bluesky', 'youtube']);
  assert.throws(() => resolveSources('linkedin'), (e) => e.code === 'usage');
  assert.deepEqual(interleave([[1, 2, 3], [4], [5, 6]]), [1, 4, 5, 2, 6, 3]);
});

test('check reports per capability and never calls x search without opt-in', async () => {
  const calls = mockFetch([
    ['api.fxtwitter.com/2/status', { body: JSON.stringify({ code: 200, status: { ...json('x/fx_status.json').status, id: '1585841080431321088' } }), type: 'application/json' }],
    ['/2/conversation/', { file: 'x/fx_conversation.json' }],
    ['/2/profile/jack/statuses', { file: 'x/fx_profile_statuses.json' }],
  ]);
  const r = await runCli(['check', 'x']);
  assert.equal(r.code, 0);
  const byId = Object.fromEntries(r.env.items.map((i) => [i.id, i.extra.status]));
  assert.deepEqual(byId, { 'x.read': 'ok', 'x.replies': 'ok', 'x.timeline': 'ok', 'x.search': 'auth_required' });
  assert.ok(!calls.some((c) => /graphql|SearchTimeline/.test(c.url)));
});

test('check marks a capability that answers with zero items as degraded, not ok', async () => {
  mockFetch([['mastodon.social', { body: '[]', type: 'application/json' }]]);
  const r = await runCli(['check', 'mastodon']);
  assert.equal(r.env.items[0].extra.status, 'degraded');
});

test('login is opt-in: refused without interactive confirmation; with the flag, stored mode 600, never echoed', async () => {
  const refused = await runCli(['login', 'x']);
  assert.equal(refused.code, 2);
  assert.match(refused.env.error.message, /interactive confirmation|--i-accept-the-risk/);
  const st0 = await runCli(['login', 'status']);
  assert.match(st0.env.items[0].text, /x: disabled/);

  process.env.SIDEDOOR_X_AUTH_TOKEN = 'a'.repeat(40);
  process.env.SIDEDOOR_X_CT0 = 'b'.repeat(64);
  const origWrite = process.stderr.write.bind(process.stderr);
  let stderr = '';
  process.stderr.write = (s) => ((stderr += s), true);
  let ok;
  try {
    ok = await runCli(['login', 'x', '--i-accept-the-risk']);
  } finally {
    process.stderr.write = origWrite;
    delete process.env.SIDEDOOR_X_AUTH_TOKEN;
    delete process.env.SIDEDOOR_X_CT0;
  }
  assert.equal(ok.code, 0);
  assert.match(stderr, /Terms of Service/);
  const file = join(process.env.SIDEDOOR_CONFIG_DIR, 'config.json');
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(!ok.text.includes('aaaaaaaaaa') && !stderr.includes('aaaaaaaaaa'), 'cookie never printed');
  assert.ok(readFileSync(file, 'utf8').includes('aaaaaaaaaa'));
  const st = await runCli(['login', 'status']);
  assert.match(st.env.items[0].text, /ENABLED/);
  assert.ok(!st.text.includes('aaaaaaaaaa'));
  const out = await runCli(['logout', 'x']);
  assert.match(out.env.items[0].text, /removed/);
  assert.ok(!readFileSync(file, 'utf8').includes('aaaaaaaaaa'));
});

test('login is only offered for sources that need it', async () => {
  const r = await runCli(['login', 'reddit']);
  assert.equal(r.env.error.code, 'usage');
  assert.match(r.env.error.message, /Every other source works without an account/);
});

test('default search adds X only after the user opted in with sidedoor login x', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'sidedoor-cfg-'));
  const prev = process.env.SIDEDOOR_CONFIG_DIR;
  process.env.SIDEDOOR_CONFIG_DIR = dir;
  try {
    assert.ok(!resolveSources(undefined).includes('x'), 'no login: X stays out');
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ version: 1, logins: { x: { enabled: true, auth_token: 't', ct0: 'c' } } }), { mode: 0o600 });
    assert.ok(resolveSources(undefined).includes('x'), 'after opt-in: X joins default search');
    process.env.SIDEDOOR_DISABLE_LOGINS = '1';
    assert.ok(!resolveSources(undefined).includes('x'), 'kill switch wins');
  } finally {
    delete process.env.SIDEDOOR_DISABLE_LOGINS;
    if (prev === undefined) delete process.env.SIDEDOOR_CONFIG_DIR; else process.env.SIDEDOOR_CONFIG_DIR = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});
