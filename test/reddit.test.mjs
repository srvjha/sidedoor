import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, json, mockFetch, runCli } from './helpers.mjs';
import { parseRedditRef, asPostToItem, asCommentToItem, asTree, parseRedlibListing, parseRedlibThread, parseRedlibInstances } from '../dist/sources/reddit.js';
import { parseBraveHtml } from '../dist/sources/web.js';

test('parseRedditRef: ids, URLs, redd.it, redlib, share links', () => {
  assert.deepEqual(parseRedditRef('1xs292a'), { id: '1xs292a' });
  assert.deepEqual(parseRedditRef('t3_1xs292a'), { id: '1xs292a' });
  assert.deepEqual(parseRedditRef('https://www.reddit.com/r/ClaudeAI/comments/1xs292a/wtf/'), { id: '1xs292a', subreddit: 'ClaudeAI' });
  assert.deepEqual(parseRedditRef('https://redd.it/1xs292a'), { id: '1xs292a' });
  assert.equal(parseRedditRef('https://redlib.hbubli.cc/r/ClaudeAI/comments/1xs292a/').id, '1xs292a');
  assert.equal(parseRedditRef('https://www.reddit.com/r/ClaudeAI/s/AbCdEf123').share, 'https://www.reddit.com/r/ClaudeAI/s/AbCdEf123');
  assert.throws(() => parseRedditRef('https://example.com/'), (e) => e.code === 'usage');
});

test('Arctic Shift post: captured_at uses the second crawl, so a re-crawled post is not marked frozen', () => {
  const p = json('reddit/as_ids.json').data[0];
  const it = asPostToItem(p);
  assert.equal(it.id, '1xs292a');
  assert.equal(it.score, 690);
  assert.equal(it.comments, 118);
  assert.equal(it.frozen, false);
  assert.equal(it.captured_at, '2026-11-16T20:08:37Z');
  assert.equal(it.extra.link, 'https://i.redd.it/o0m0yotu8n0i1.png');
});

test('Arctic Shift listing: fresh posts are flagged frozen (captured seconds after posting)', () => {
  const items = json('reddit/as_listing.json').data.map(asPostToItem);
  assert.equal(items.length, 5);
  assert.ok(items.every((i) => i.frozen === true));
  assert.match(items[0].url, /^https:\/\/www\.reddit\.com\/r\/LocalLLaMA\/comments\//);
});

test('Arctic Shift comment search + tree (nested replies, sorted by score)', () => {
  const c = asCommentToItem(json('reddit/as_comment_search.json').data[0]);
  assert.equal(c.kind, 'comment');
  assert.equal(c.extra.post_id, '1y74spp');
  const tree = asTree(json('reddit/as_tree.json').data, 'top');
  assert.ok(tree.length >= 5);
  for (let i = 1; i < tree.length; i++) assert.ok((tree[i - 1].item.score ?? 0) >= (tree[i].item.score ?? 0));
  assert.ok(tree.some((n) => n.children.length > 0), 'has nested replies');
  const child = tree.find((n) => n.children.length).children[0].item;
  assert.ok(child.parent_id);
});

test('Redlib search listing parser', () => {
  const items = parseRedlibListing(fixture('reddit/redlib_search.html'));
  assert.equal(items.length, 7);
  const first = items[0];
  assert.equal(first.id, '1y7gicc');
  assert.equal(first.title, '[Web] Flip or Be Flipped - a disc-flicking roguelike you can play in the browser');
  assert.equal(first.created_at, '2026-11-28T07:48:15Z');
  assert.equal(first.score, 1);
  assert.equal(first.comments, 1);
  assert.equal(first.extra.subreddit, 'playmygame');
  assert.equal(first.author, 'Tough-Feeling8813');
});

test('Redlib thread parser recovers live scores, depth and parents', () => {
  const t = parseRedlibThread(fixture('reddit/redlib_thread.html'), '1xs292a');
  assert.equal(t.post.score, 690);
  assert.match(t.post.title, /^WTF Fable 5\.2 Cost per task is Insane/);
  assert.equal(t.post.extra.subreddit, 'ClaudeAI');
  const all = [];
  const walk = (ns, d) => ns.forEach((n) => (all.push([n.item, d]), walk(n.children, d + 1)));
  walk(t.nodes, 1);
  assert.equal(all.length, 112);
  assert.ok(all.some(([, d]) => d >= 3), 'nested comments present');
  const scored = all.find(([i]) => i.score === 318);
  assert.ok(scored, 'live comment score 318 parsed');
  assert.ok(all.filter(([, d]) => d > 1).every(([i]) => i.parent_id && i.parent_id !== '1xs292a'));
});

test('Redlib thread parser rejects a page for a different post', () => {
  assert.throws(() => parseRedlibThread(fixture('reddit/redlib_thread.html'), 'zzzzzzz'), (e) => e.code === 'mismatch');
});

test('Redlib instance list parser', () => {
  const list = parseRedlibInstances(json('reddit/redlib_instances.json'));
  assert.ok(list.length >= 5 && list.every((u) => u.startsWith('https://')));
});

test('Brave HTML: cloaked /go/v1 links are counted, never returned as URLs', () => {
  const r = parseBraveHtml(fixture('web/brave_reddit.html'));
  assert.equal(r.results.length, 0);
  assert.ok(r.cloaked >= 8);
});

const AS = 'arctic-shift.photon-reddit.com';
const REDLIB = /redlib\.[a-z.]+\//;

test('route: reddit read -> Arctic Shift post + tree with archive note', async () => {
  mockFetch([
    [`${AS}/api/posts/ids`, { file: 'reddit/as_ids.json' }],
    [`${AS}/api/comments/tree`, { file: 'reddit/as_tree.json' }],
  ]);
  const { env, code } = await runCli(['reddit', 'read', 'https://www.reddit.com/r/ClaudeAI/comments/1xs292a/x/', '--comments', '4']);
  assert.equal(code, 0);
  assert.equal(env.meta.backend, 'arctic-shift');
  assert.equal(env.items[0].id, '1xs292a');
  assert.equal(env.items.length, 5);
  assert.match(env.meta.notes.join(' '), /snapshots from captured_at/);
});

test('route: reddit read falls back to Redlib when the archive misses the post', async () => {
  mockFetch([
    [`${AS}/api/posts/ids`, { body: '{"data":[]}', type: 'application/json' }],
    ['raw.githubusercontent.com', { file: 'reddit/redlib_instances.json' }],
    [REDLIB, { file: 'reddit/redlib_thread.html' }],
  ]);
  const { env, code } = await runCli(['reddit', 'read', '1xs292a', '--comments', '3']);
  assert.equal(code, 0);
  assert.equal(env.meta.backend, 'redlib');
  assert.equal(env.items[0].score, 690);
  assert.deepEqual(env.meta.attempts.map((a) => [a.route, a.ok]), [['arctic-shift', false], ['redlib', true]]);
});

test('route: scoped reddit search: Arctic Shift 422 load-shed -> rate_limited attempt -> Redlib', async () => {
  mockFetch([
    [`${AS}/api/posts/search`, { file: 'reddit/as_search_422.json', status: 422 }],
    ['raw.githubusercontent.com', { file: 'reddit/redlib_instances.json' }],
    [REDLIB, { file: 'reddit/redlib_search.html' }],
  ]);
  const { env, code } = await runCli(['reddit', 'search', 'claude code', '--subreddit', 'ClaudeAI', '--limit', '3']);
  assert.equal(code, 0);
  assert.equal(env.meta.backend, 'redlib');
  assert.match(env.meta.attempts[0].error, /^rate_limited: Arctic Shift shed this query/);
  assert.equal(env.items.length, 3);
});

test('route: global reddit search with every route blocked -> honest error, exit 1', async () => {
  mockFetch([
    ['raw.githubusercontent.com', { file: 'reddit/redlib_instances.json' }],
    [REDLIB, { status: 403, body: '<html><title>Just a moment...</title></html>', type: 'text/html' }],
    ['search.brave.com', { file: 'web/brave_reddit.html' }],
  ]);
  const { env, code } = await runCli(['reddit', 'search', 'anything', '--no-cache']);
  assert.equal(code, 1);
  assert.equal(env.ok, false);
  assert.equal(env.items.length, 0);
  assert.ok(['blocked', 'upstream_error'].includes(env.error.code));
  assert.match(env.error.message, /all routes failed/);
});

test('route: reddit share link resolves via redirect', async () => {
  mockFetch([
    ['/r/ClaudeAI/s/AbCdEf123', { status: 301, body: '', headers: { location: 'https://www.reddit.com/r/ClaudeAI/comments/1xs292a/x/' } }],
    [`${AS}/api/posts/ids`, { file: 'reddit/as_ids.json' }],
    [`${AS}/api/comments/tree`, { file: 'reddit/as_tree.json' }],
  ]);
  const { env } = await runCli(['reddit', 'read', 'https://www.reddit.com/r/ClaudeAI/s/AbCdEf123', '--comments', '0']);
  assert.equal(env.items[0].id, '1xs292a');
  assert.match(env.meta.notes.join(' '), /share link resolved/);
});
