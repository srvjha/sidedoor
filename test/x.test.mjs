import { test } from 'node:test';
import assert from 'node:assert/strict';
import { json, mockFetch, runCli } from './helpers.mjs';
import { parseTweetId, parseHandle, fxToItem, vxToItem, syndicationToItem, oembedToItem, buildReplyTree } from '../dist/sources/x.js';
import { parseSearchTimeline } from '../dist/sources/x-graphql.js';
import { flattenTree } from '../dist/core/items.js';

const ROOT = '1886192184808149383';

test('ids and handles', () => {
  assert.equal(parseTweetId('https://x.com/karpathy/status/1886192184808149383?s=20'), ROOT);
  assert.equal(parseTweetId('https://twitter.com/a/statuses/123456'), '123456');
  assert.equal(parseTweetId(ROOT), ROOT);
  assert.throws(() => parseTweetId('https://x.com/karpathy'), (e) => e.code === 'usage');
  assert.equal(parseHandle('@karpathy'), 'karpathy');
  assert.equal(parseHandle('https://x.com/karpathy'), 'karpathy');
});

test('FxTwitter status parser', () => {
  const it = fxToItem(json('x/fx_status.json').status);
  assert.equal(it.id, ROOT);
  assert.equal(it.author, 'karpathy');
  assert.equal(it.score, 38019);
  assert.equal(it.comments, 1502);
  assert.equal(it.engagement.views, 8307539);
  assert.equal(it.created_at, '2025-02-02T23:17:15Z');
  assert.equal(it.extra.long_post, true);
});

test('vxTwitter, syndication and oEmbed parsers', () => {
  const v = vxToItem(json('x/vx_status.json'));
  assert.equal(v.id, '1585841080431321088');
  assert.equal(v.text, 'the bird is freed');
  assert.ok(v.captured_at, 'vx is a cache: captured_at set');
  const s = syndicationToItem(json('x/syndication.json'));
  assert.equal(s.id, '1585841080431321088');
  assert.equal(s.score, 2156400);
  const o = oembedToItem(json('x/oembed.json'), '1585841080431321088');
  assert.equal(o.author, 'elonmusk');
  assert.match(o.text, /the bird is freed/);
  assert.throws(() => oembedToItem(json('x/oembed.json'), '999'), (e) => e.code === 'mismatch');
});

test('reply tree keeps nested replies (the rsrc url_mismatch case) with depth and parent', () => {
  const d = json('x/fx_conversation.json');
  const replies = d.replies.map(fxToItem);
  const tree = buildReplyTree(ROOT, replies, 'thread');
  const flat = flattenTree(tree, 20, 500).items;
  assert.equal(flat.length, replies.length, 'no reply dropped or rejected');
  const nested = flat.filter((i) => i.depth > 1);
  assert.ok(nested.length >= 10, `nested=${nested.length}`);
  const deep = flat.find((i) => i.id === '2117691497428512978');
  assert.equal(deep.depth, 8);
  assert.equal(deep.parent_id, '2117691387256635408');
  const top = flat.filter((i) => i.depth === 1);
  assert.ok(top.every((i) => i.parent_id === ROOT || i.extra?.parent_not_loaded));
});

test('route: x replies pages with the cursor and validates only the root', async () => {
  let page = 0;
  const conv = json('x/fx_conversation.json');
  mockFetch([
    [`/2/conversation/${ROOT}`, (url) => {
      page++;
      if (url.includes('cursor=')) {
        const second = { ...conv, replies: conv.replies.slice(0, 5).map((r) => ({ ...r, id: `9${r.id.slice(1)}` })), cursor: { bottom: null } };
        return { body: JSON.stringify(second), type: 'application/json' };
      }
      return { body: JSON.stringify(conv), type: 'application/json' };
    }],
  ]);
  const { env, code } = await runCli(['x', 'replies', `https://x.com/karpathy/status/${ROOT}`, '--limit', '60', '--max-chars', '0']);
  assert.equal(code, 0);
  assert.equal(env.ok, true);
  assert.equal(page, 2);
  assert.equal(env.items[0].id, ROOT);
  assert.equal(env.items[0].depth, 0);
  assert.equal(env.items.length, 1 + 45);
  assert.ok(env.items.some((i) => i.depth > 1));
});

test('route: x replies with a wrong root is a mismatch, not a success', async () => {
  const conv = json('x/fx_conversation.json');
  mockFetch([[/\/2\/conversation\//, { body: JSON.stringify({ ...conv, status: { ...conv.status, id: '1' } }), type: 'application/json' }]]);
  const { env, code } = await runCli(['x', 'replies', ROOT]);
  assert.equal(code, 1);
  assert.equal(env.error.code, 'mismatch');
});

test('route: x read falls through FxTwitter 404 -> vxTwitter', async () => {
  mockFetch([
    ['api.fxtwitter.com', { status: 404, body: '{"code":404,"message":"NOT_FOUND"}', type: 'application/json' }],
    ['api.vxtwitter.com', { file: 'x/vx_status.json' }],
  ]);
  const { env, code } = await runCli(['x', 'read', '1585841080431321088']);
  assert.equal(code, 0);
  assert.equal(env.meta.backend, 'vxtwitter');
  assert.equal(env.items[0].text, 'the bird is freed');
});

test('route: x read of a missing post -> not_found only after every route agrees', async () => {
  mockFetch([
    ['api.fxtwitter.com', { status: 404, body: '{"code":404}', type: 'application/json' }],
    ['api.vxtwitter.com', { body: '<!DOCTYPE html><html></html>', type: 'text/html' }],
    ['cdn.syndication.twimg.com', { status: 404, body: '' }],
    ['publish.twitter.com', { status: 404, body: '' }],
  ]);
  const { env, code } = await runCli(['x', 'read', '1886192184808149384']);
  assert.equal(code, 1);
  assert.equal(env.error.code, 'not_found');
  assert.equal(env.meta.attempts.length, 4);
});

test('route: x read of two ids keeps the good one when the other fails (partial, exit 0)', async () => {
  mockFetch([
    ['api.fxtwitter.com', { status: 404, body: '{"code":404}', type: 'application/json' }],
    ['api.vxtwitter.com/Twitter/status/1585841080431321088', { file: 'x/vx_status.json' }],
    ['api.vxtwitter.com', { status: 404, body: '' }],
    ['cdn.syndication.twimg.com', { status: 404, body: '' }],
    ['publish.twitter.com', { status: 404, body: '' }],
  ]);
  const { env, code } = await runCli(['x', 'read', '1585841080431321088', '4242424242']);
  assert.equal(code, 0);
  assert.equal(env.ok, false);
  assert.equal(env.meta.partial, true);
  assert.equal(env.items.length, 1);
  assert.equal(env.error.code, 'not_found');
});

test('route: x timeline 404 is retried, then confirmed via profile before not_found', async () => {
  let calls = 0;
  mockFetch([
    [/\/2\/profile\/jack\/statuses/, () => (calls++, { status: 404, body: '{"code":404,"results":[]}', type: 'application/json' })],
    ['syndication.twitter.com', { status: 404, body: '' }],
    [/api\.fxtwitter\.com\/jack$/, { body: '{"code":200,"user":{"screen_name":"jack"}}', type: 'application/json' }],
  ]);
  const { env, code } = await runCli(['x', 'timeline', 'jack']);
  assert.equal(code, 1);
  assert.equal(calls, 2, 'retried once');
  assert.equal(env.error.code, 'upstream_error', 'a real account is never reported as not_found');
});

test('route: x timeline parses FxTwitter pages', async () => {
  mockFetch([[/\/2\/profile\/jack\/statuses/, { file: 'x/fx_profile_statuses.json' }]]);
  const { env, code } = await runCli(['x', 'timeline', '@jack', '--limit', '3']);
  assert.equal(code, 0);
  assert.equal(env.items.length, 3);
  assert.ok(env.items.every((i) => i.source === 'x' && i.author));
});

test('x search without opt-in login: auth_required with Bluesky suggestion, no network call', async () => {
  const calls = mockFetch([]);
  const { env, code } = await runCli(['x', 'search', 'claude code']);
  assert.equal(code, 1);
  assert.equal(env.error.code, 'auth_required');
  assert.match(env.error.suggested_command, /^sidedoor bluesky search/);
  assert.equal(calls.length, 0);
});

test('opt-in GraphQL SearchTimeline parser', () => {
  const d = {
    data: { search_by_raw_query: { search_timeline: { timeline: { instructions: [{ entries: [
      { content: { itemContent: { tweet_results: { result: { __typename: 'Tweet', legacy: { id_str: '1', full_text: 'hi', created_at: 'Wed Nov 26 10:00:00 +0000 2026', favorite_count: 5, reply_count: 2, retweet_count: 1, quote_count: 0 }, core: { user_results: { result: { core: { screen_name: 'a' } } } } } } } } },
      { content: { cursorType: 'Bottom', value: 'x' } },
    ] }] } } } },
  };
  const items = parseSearchTimeline(d);
  assert.equal(items.length, 1);
  assert.equal(items[0].url, 'https://x.com/a/status/1');
  assert.equal(items[0].score, 5);
});
