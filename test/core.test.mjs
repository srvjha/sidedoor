import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mockFetch, NOW } from './helpers.mjs';
import { parseSince, parseRelative, parseRedlibDate, isoFromEpoch } from '../dist/core/dates.js';
import { htmlToText, decodeEntities, extractAssignedJson, jsonLd, parseIntLoose } from '../dist/core/html.js';
import { render, encodeCursor, decodeCursor, applyCursor } from '../dist/core/format.js';
import { flattenTree, dedupe, canonicalUrl, filterWindow, sortItems } from '../dist/core/items.js';
import { Ctx, fallback, pickError } from '../dist/core/context.js';
import { request, detectBlockPage, statusToCode } from '../dist/core/http.js';
import { SidedoorError, exitCodeFor, toErrorInfo, ERROR_CODES } from '../dist/core/types.js';
import { parseArgs } from '../dist/cli.js';

test('parseSince handles spans, dates, epochs and rejects junk', () => {
  assert.equal(parseSince('7d', NOW), Math.floor(NOW / 1000) - 7 * 86400);
  assert.equal(parseSince('24h', NOW), Math.floor(NOW / 1000) - 86400);
  assert.equal(parseSince('2w', NOW), Math.floor(NOW / 1000) - 14 * 86400);
  assert.equal(parseSince('2026-11-01'), Date.parse('2026-11-01T00:00:00Z') / 1000);
  assert.equal(parseSince('1795850931'), 1795850931);
  assert.equal(parseSince(undefined), undefined);
  assert.throws(() => parseSince('last tuesday'), (e) => e.code === 'usage');
});

test('relative and Redlib dates', () => {
  assert.equal(parseRelative('5 days ago', NOW), '2026-11-23T08:00:00Z');
  assert.equal(parseRelative('21 hours ago', NOW), '2026-11-27T11:00:00Z');
  assert.equal(parseRelative('Streamed 2 weeks ago', NOW), '2026-11-14T08:00:00Z');
  assert.equal(parseRelative('18d ago', NOW), '2026-11-10T08:00:00Z');
  assert.equal(parseRelative('no date here', NOW), undefined);
  assert.equal(parseRedlibDate('Nov 28 2026, 07:48:15 UTC'), '2026-11-28T07:48:15Z');
  assert.equal(isoFromEpoch(1795850931), '2026-11-28T07:28:51Z');
});

test('htmlToText keeps paragraphs and links, decodes entities', () => {
  assert.equal(htmlToText('first<p>second &amp; third'), 'first\n\nsecond & third');
  assert.equal(htmlToText('<p>see <a href="https://a.example/x">the docs</a></p>'), 'see the docs (https://a.example/x)');
  assert.equal(decodeEntities('&#x27;a&#39; &quot;b&quot; &hellip;'), '\'a\' "b" …');
  assert.equal(parseIntLoose('46,093 views'), 46093);
  assert.equal(parseIntLoose('1.2K'), 1200);
});

test('extractAssignedJson and jsonLd', () => {
  assert.deepEqual(extractAssignedJson('<script>var ytInitialData = {"a":{"b":"}"}};</script>', 'var ytInitialData'), { a: { b: '}' } });
  assert.equal(jsonLd('<script type="application/ld+json">{"@type":"X"}</script>')[0]['@type'], 'X');
});

test('block page detection and status mapping', () => {
  assert.equal(detectBlockPage('<html><title>Just a moment...</title>'), 'Cloudflare challenge');
  assert.equal(detectBlockPage("<p>Making sure you're not a bot!</p>"), 'Anubis bot check');
  assert.equal(detectBlockPage('<p>hello</p>'), null);
  assert.equal(statusToCode(402), 'blocked');
  assert.equal(statusToCode(999), 'blocked');
  assert.equal(statusToCode(404), 'not_found');
  assert.equal(statusToCode(429), 'rate_limited');
  assert.equal(statusToCode(503), 'upstream_error');
});

test('every documented error code exists', () => {
  for (const c of ['usage', 'config', 'auth_required', 'rate_limited', 'blocked', 'not_found', 'mismatch', 'upstream_error', 'network_error', 'timeout']) assert.ok(ERROR_CODES.includes(c), c);
});

test('request retries once on 5xx, then succeeds', async () => {
  let n = 0;
  mockFetch([[/example\.test/, () => (++n === 1 ? { status: 503, body: 'busy' } : { body: '{"ok":1}', type: 'application/json' })]]);
  const r = await request('https://example.test/a', { cacheTtlS: 0 });
  assert.equal(r.status, 200);
  assert.equal(n, 2);
});

test('request: 429 twice -> rate_limited and the host goes on cooldown (no further calls)', async () => {
  let n = 0;
  mockFetch([[/ratelimited\.test/, () => (n++, { status: 429, body: 'slow', headers: { 'retry-after': '0' } })]]);
  await assert.rejects(request('https://ratelimited.test/a', { cacheTtlS: 0 }), (e) => e.code === 'rate_limited');
  assert.equal(n, 2);
  await assert.rejects(request('https://ratelimited.test/b', { cacheTtlS: 0 }), (e) => e.code === 'rate_limited' && /cooling down/.test(e.message));
  assert.equal(n, 2, 'cooled-down host must not be called again');
});

test('request: a 200 CAPTCHA page is a typed blocked error, not a success', async () => {
  mockFetch([[/captcha\.test/, { body: '<html><title>Captcha</title></html>', type: 'text/html' }]]);
  await assert.rejects(request('https://captcha.test/', { cacheTtlS: 0 }), (e) => e.code === 'blocked');
});

test('fallback: first route fails, second succeeds; attempts recorded with ms', async () => {
  const ctx = new Ctx('t', 'x', {});
  const out = await fallback(ctx, [
    { name: 'a', run: async () => { throw new SidedoorError('upstream_error', 'down'); } },
    { name: 'b', skip: 'needs a key' },
    { name: 'c', run: async () => ({ items: [{ source: 't', kind: 'post', id: '1', url: 'u' }] }) },
  ]);
  assert.equal(out.items.length, 1);
  assert.equal(ctx.backend, 'c');
  assert.deepEqual(ctx.attempts.map((a) => [a.route, a.ok, !!a.skipped]), [['a', false, false], ['b', false, true], ['c', true, false]]);
  assert.ok(ctx.attempts.every((a) => typeof a.ms === 'number'));
});

test('fallback: not_found only when every route agrees', () => {
  const nf = new SidedoorError('not_found', 'gone');
  assert.equal(pickError([{ route: 'a', err: nf }, { route: 'b', err: new SidedoorError('not_found', 'gone too') }]).code, 'not_found');
  const mixed = pickError([{ route: 'a', err: nf }, { route: 'b', err: new SidedoorError('timeout', 'slow') }]);
  assert.equal(mixed.code, 'timeout');
  assert.match(mixed.hint, /may still exist/);
});

test('fallback: emptyFallthrough tries the next route and keeps the first empty answer if all are empty', async () => {
  const ctx = new Ctx('t', 'x', {});
  const out = await fallback(ctx, [{ name: 'a', run: async () => ({ items: [] }) }, { name: 'b', run: async () => ({ items: [] }) }], { emptyFallthrough: true });
  assert.equal(out.items.length, 0);
  assert.equal(ctx.backend, 'a');
});

test('flattenTree respects depth and limit, pre-order', () => {
  const n = (id, children = []) => ({ item: { source: 't', kind: 'comment', id, url: id }, children });
  const tree = [n('a', [n('a1', [n('a1x')]), n('a2')]), n('b')];
  const r = flattenTree(tree, 2, 10);
  assert.deepEqual(r.items.map((i) => `${i.id}:${i.depth}`), ['a:1', 'a1:2', 'a2:2', 'b:1']);
  assert.equal(r.omitted, 1);
  assert.equal(flattenTree(tree, 9, 2).items.length, 2);
});

test('dedupe by canonical URL across hosts and tracking params', () => {
  assert.equal(canonicalUrl('https://www.reddit.com/r/x/comments/abc/t/?utm_source=a'), canonicalUrl('https://old.reddit.com/r/x/comments/abc/t'));
  assert.equal(canonicalUrl('https://twitter.com/a/status/1'), canonicalUrl('https://x.com/a/status/1'));
  const d = dedupe([
    { source: 'a', kind: 'post', id: '1', url: 'https://x.com/a/status/1' },
    { source: 'b', kind: 'post', id: '2', url: 'https://twitter.com/a/status/1?s=20' },
  ]);
  assert.equal(d.items.length, 1);
  assert.equal(d.removed, 1);
});

test('filterWindow drops out-of-window items and notes it', () => {
  const ctx = new Ctx('t', 'x', {});
  const items = [
    { source: 't', kind: 'post', id: '1', url: '1', created_at: '2026-11-27T00:00:00Z' },
    { source: 't', kind: 'post', id: '2', url: '2', created_at: '2026-10-01T00:00:00Z' },
    { source: 't', kind: 'post', id: '3', url: '3' },
  ];
  const out = filterWindow(ctx, items, Date.parse('2026-11-20T00:00:00Z') / 1000);
  assert.deepEqual(out.map((i) => i.id), ['1', '3']);
  assert.match(ctx.notes.join(' '), /dropped 1/);
  assert.deepEqual(sortItems(items, 'recent').map((i) => i.id), ['1', '2', '3']);
});

function env(items) {
  return { ok: true, error: null, items, meta: { source: 's', command: 'c', backend: 'b', attempts: [], notes: [], truncated: false, next: null } };
}

test('render: compact drops raw and empty fields, keeps stable meta keys', () => {
  const out = JSON.parse(render(env([{ source: 's', kind: 'post', id: '1', url: 'u', text: 't', raw: { big: 1 }, extra: {} }]), { format: 'compact', raw: false, maxChars: 0, textCap: 0 }));
  assert.equal(out.items[0].raw, undefined);
  assert.equal(out.items[0].extra, undefined);
  for (const k of ['source', 'command', 'backend', 'attempts', 'notes', 'truncated', 'next']) assert.ok(k in out.meta, k);
  const withRaw = JSON.parse(render(env([{ source: 's', kind: 'post', id: '1', url: 'u', raw: { big: 1 } }]), { format: 'compact', raw: true, maxChars: 0, textCap: 0 }));
  assert.deepEqual(withRaw.items[0].raw, { big: 1 });
});

test('render: --fields projection and per-item text cap', () => {
  const items = [1, 2].map((i) => ({ source: 's', kind: 'post', id: String(i), url: 'u', title: 't', text: 'x'.repeat(1000) }));
  const out = JSON.parse(render(env(items), { format: 'compact', raw: false, maxChars: 0, textCap: 100, fields: ['id', 'text'] }));
  assert.deepEqual(Object.keys(out.items[0]).sort(), ['id', 'text', 'text_truncated']);
  assert.equal(out.items[0].text.length, 100);
});

test('render: budget truncation sets truncated + next cursor; cursor resumes at the right item', () => {
  const items = Array.from({ length: 50 }, (_, i) => ({ source: 's', kind: 'post', id: String(i), url: `https://e.test/${i}`, text: 'y'.repeat(300) }));
  const text = render(env(items), { format: 'compact', raw: false, maxChars: 4000, textCap: 0 });
  assert.ok(text.length <= 4000, `length ${text.length}`);
  const out = JSON.parse(text);
  assert.equal(out.meta.truncated, true);
  assert.ok(out.meta.next);
  const c = decodeCursor(out.meta.next);
  assert.equal(c.s, out.items.length);
  const rest = applyCursor(items, c, []);
  assert.equal(rest[0].id, String(out.items.length));
});

test('render: one huge text is cut at a boundary and continued by offset', () => {
  const big = Array.from({ length: 3000 }, (_, i) => `word${i}`).join(' ');
  const items = [{ source: 's', kind: 'video', id: 'v', url: 'u', text: big }];
  const out = JSON.parse(render(env(items), { format: 'compact', raw: false, maxChars: 3000, textCap: 0 }));
  assert.equal(out.items[0].text_truncated, true);
  const c = decodeCursor(out.meta.next);
  assert.ok(c.o > 1000);
  const rest = applyCursor(items, c, []);
  assert.ok(big.startsWith(out.items[0].text.replace(/…$/, '')));
  assert.equal(out.items[0].text.replace(/…$/, '') + rest[0].text, big);
});

test('render: markdown format', () => {
  const md = render(env([{ source: 's', kind: 'comment', id: '1', url: 'https://e.test', text: 'hi', author: 'bob', depth: 2, score: 3, extra: { story_title: 'S' } }]), { format: 'md', raw: false, maxChars: 0, textCap: 0 });
  assert.match(md, /^# sidedoor s c: 1 item/);
  assert.match(md, /_comment on "S"_ — @bob/);
  assert.match(md, /   > hi/);
});

test('cursor encoding round-trips and raw upstream cursors are accepted', () => {
  assert.deepEqual(decodeCursor(encodeCursor({ u: 'abc', s: 3 })), { u: 'abc', s: 3 });
  assert.deepEqual(decodeCursor('not-base64-json!!'), { u: 'not-base64-json!!' });
});

test('exit codes: 0 items, 66 empty, 1 runtime, 2 usage/config', () => {
  const base = env([]);
  assert.equal(exitCodeFor({ ...base, items: [{}] }), 0);
  assert.equal(exitCodeFor(base), 66);
  assert.equal(exitCodeFor({ ...base, ok: false, error: { code: 'timeout' } }), 1);
  assert.equal(exitCodeFor({ ...base, ok: false, error: { code: 'usage' } }), 2);
  assert.equal(exitCodeFor({ ...base, ok: false, error: { code: 'config' } }), 2);
  assert.equal(toErrorInfo(new TypeError('boom')).code, 'internal_error');
  assert.equal(toErrorInfo(new SidedoorError('rate_limited', 'x')).retryable, true);
});

test('parseArgs: flags anywhere, = form, booleans, short aliases', () => {
  const { positional, flags } = parseArgs(['hn', 'search', 'a b', '--since=7d', '-n', '5', '--raw', '--type', 'comment']);
  assert.deepEqual(positional, ['hn', 'search', 'a b']);
  assert.deepEqual(flags, { since: '7d', limit: '5', raw: true, type: 'comment' });
  assert.throws(() => parseArgs(['x', '--since']), (e) => e.code === 'usage');
});
