import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, json, mockFetch, runCli, NOW } from './helpers.mjs';
import { buildSearchUrl, parseAlgoliaSearch, algoliaTree, parseHnId } from '../dist/sources/hn.js';
import {
  parseVideoId,
  searchParams,
  parseSearchJson,
  parseSearchHtml,
  pickTrack,
  parseTimedText,
  cuesToText,
  watchMeta,
  parseCommentMutations,
  parseChannelRss,
  videoFromPlayer,
} from '../dist/sources/youtube.js';

// ---------- Hacker News ----------

test('HN search URL percent-encodes numericFilters (raw > breaks Algolia)', () => {
  const u = buildSearchUrl({ query: 'claude code', type: 'comment', since: 1795000000, minPoints: 10, limit: 5, sort: 'date' });
  assert.match(u, /\/search_by_date\?/);
  assert.match(u, /numericFilters=created_at_i%3E%3D1795000000%2Cpoints%3E%3D10/);
  assert.ok(!u.includes('>'));
  assert.match(u, /tags=comment/);
  assert.match(buildSearchUrl({ query: 'x', type: 'all', limit: 1 }), /tags=%28story%2Ccomment%29/);
  assert.throws(() => buildSearchUrl({ query: 'x', type: 'bogus', limit: 1 }), (e) => e.code === 'usage');
});

test('HN Algolia stories and comments parse', () => {
  const s = parseAlgoliaSearch(json('hn/search_story.json'));
  assert.equal(s.items.length, 5);
  assert.equal(s.total, 10271);
  assert.equal(s.items[0].kind, 'story');
  assert.match(s.items[0].url, /^https:\/\/news\.ycombinator\.com\/item\?id=\d+$/);
  const c = parseAlgoliaSearch(json('hn/search_comment.json'));
  assert.equal(c.items[0].kind, 'comment');
  assert.equal(c.items[0].id, '50675609');
  assert.equal(c.items[0].extra.story_title, 'Claude sabotaging ML research tasks?');
  assert.equal(c.items[0].created_at, '2026-11-28T07:49:27Z');
});

test('HN items tree flattens with depth', () => {
  const t = algoliaTree(json('hn/item.json'), 3, 100);
  assert.ok(t.items.length > 5);
  assert.ok(t.items.every((i) => i.depth >= 1 && i.depth <= 3));
  assert.ok(t.items.some((i) => i.depth === 3));
  assert.equal(parseHnId('https://news.ycombinator.com/item?id=50634426'), '50634426');
});

test('route: hn read orders top-level comments by Firebase rank and reports live counts', async () => {
  const fb = json('hn/fb_item.json');
  mockFetch([
    ['hn.algolia.com/api/v1/items/50634426', { file: 'hn/item.json' }],
    ['hacker-news.firebaseio.com/v0/item/50634426.json', { file: 'hn/fb_item.json' }],
  ]);
  const { env, code } = await runCli(['hn', 'read', '50634426', '--comments', '200', '--depth', '1', '--max-chars', '0']);
  assert.equal(code, 0);
  assert.equal(env.items[0].kind, 'story');
  assert.equal(env.items[0].comments, fb.descendants);
  const top = env.items.slice(1).map((i) => Number(i.id));
  const rank = fb.kids.filter((k) => top.includes(k));
  assert.deepEqual(top, rank);
});

test('route: hn read falls back to Firebase when Algolia times out', async () => {
  const fb = json('hn/fb_item.json');
  mockFetch([
    ['hn.algolia.com', { status: 503, body: 'down' }],
    ['/v0/item/50634426.json', { file: 'hn/fb_item.json' }],
    [/\/v0\/item\/\d+\.json/, (url) => {
      const id = Number(/item\/(\d+)/.exec(url)[1]);
      return { body: JSON.stringify({ id, by: 'u', text: `c${id}`, time: 1795553715, type: 'comment', parent: 50634426 }), type: 'application/json' };
    }],
  ]);
  const { env, code } = await runCli(['hn', 'read', '50634426', '--comments', '5']);
  assert.equal(code, 0);
  assert.equal(env.meta.backend, 'firebase');
  assert.equal(env.items.length, 6);
  assert.equal(env.items[1].id, String(fb.kids[0]));
});

test('route: hn search comments with a window; empty result exits 66', async () => {
  const calls = mockFetch([['hn.algolia.com/api/v1/search_by_date', { file: 'hn/search_comment.json' }]]);
  const r = await runCli(['hn', 'search', 'claude code', '--type', 'comment', '--since', '2026-11-20', '--sort', 'date', '--limit', '5']);
  assert.equal(r.code, 0);
  assert.equal(r.env.items.length, 5);
  assert.match(calls[0].url, /numericFilters=created_at_i%3E%3D/);
  mockFetch([['hn.algolia.com', { body: JSON.stringify({ hits: [], nbHits: 0, page: 0, nbPages: 0 }), type: 'application/json' }]]);
  const empty = await runCli(['hn', 'search', 'zzzqqq']);
  assert.equal(empty.code, 66);
  assert.equal(empty.env.ok, true);
});

// ---------- YouTube ----------

test('video ids from every URL shape', () => {
  for (const u of ['QoQBzR1NIqI', 'https://www.youtube.com/watch?v=QoQBzR1NIqI&t=10', 'https://youtu.be/QoQBzR1NIqI', 'https://www.youtube.com/shorts/QoQBzR1NIqI', 'youtube.com/live/QoQBzR1NIqI']) assert.equal(parseVideoId(u), 'QoQBzR1NIqI', u);
  assert.throws(() => parseVideoId('https://example.com'), (e) => e.code === 'usage');
});

test('search filter protobuf: this-week matches the verified EgQIAxAB', () => {
  assert.equal(searchParams(NOW / 1000 - 7 * 86400, NOW).sp, 'EgQIAxAB');
  assert.equal(searchParams(NOW / 1000 - 3600, NOW).bucket, 'last hour');
  assert.equal(searchParams(NOW / 1000 - 20 * 86400, NOW).bucket, 'this month');
  assert.equal(searchParams(undefined).bucket, null);
});

test('innertube search JSON and results-page HTML parse to the same videos', () => {
  const a = parseSearchJson(json('youtube/search_web.json'), NOW);
  const b = parseSearchHtml(fixture('youtube/results.html'), NOW);
  assert.equal(a.items.length, 8);
  assert.deepEqual(a.items.map((i) => i.id), b.items.map((i) => i.id));
  assert.ok(a.continuation);
  const v = a.items[0];
  assert.equal(v.id, 'yMJrEGyl_lw');
  assert.equal(v.score, 46093);
  assert.equal(v.date_precision, 'approx');
  assert.equal(v.created_at, '2026-11-27T08:00:00Z');
  assert.equal(v.author, 'Vaibhav Sisinty');
});

test('caption track choice: requested language first, else original-audio ASR, flagged uncertain', () => {
  const tracks = [
    { baseUrl: 'a', languageCode: 'de', kind: 'asr' },
    { baseUrl: 'b', languageCode: 'en-GB' },
  ];
  assert.equal(pickTrack(tracks, 'en').track.baseUrl, 'b');
  const r = pickTrack([{ baseUrl: 'a', languageCode: 'de', kind: 'asr' }], 'en');
  assert.equal(r.track.baseUrl, 'a');
  assert.equal(r.uncertain, true);
  assert.equal(pickTrack([], 'en'), null);
});

test('timed text: srv3 XML and json3 parse; paragraphs carry [m:ss] stamps', () => {
  const cues = parseTimedText(fixture('youtube/timedtext_srv3.xml'));
  assert.equal(cues.length, 150);
  assert.equal(cues[0].text, 'Hey, this is the definitive course on Claude Code for beginners.');
  const text = cuesToText(cues);
  assert.match(text, /^\[0:00\] Hey, this is/);
  assert.match(text, /\n\[0:3\d\] /);
  const j = parseTimedText(JSON.stringify({ events: [{ tStartMs: 0, segs: [{ utf8: 'a' }, { utf8: ' b' }] }, { tStartMs: 5 }] }));
  assert.deepEqual(j, [{ startMs: 0, text: 'a b' }]);
});

test('player response -> video item, mismatch detected', () => {
  const p = json('youtube/player_android.json');
  const v = videoFromPlayer(p, 'QoQBzR1NIqI');
  assert.equal(v.title, 'CLAUDE CODE FULL COURSE 4 HOURS: Build & Sell (2026)');
  assert.equal(v.extra.length_s, 15043);
  assert.throws(() => videoFromPlayer(p, 'aaaaaaaaaaa'), (e) => e.code === 'mismatch');
});

test('watch-next meta and comment mutations', () => {
  const m = watchMeta(json('youtube/next_web.json'));
  assert.equal(m.published, 'Nov 22, 2026');
  assert.ok(m.continuation);
  const c = parseCommentMutations(json('youtube/next_comments.json'), 'Jz4QT0vH-MU', NOW);
  assert.equal(c.items.length, 10);
  assert.equal(c.items[0].author, '@Ney_NeyDJ');
  assert.equal(c.items[0].score, 2);
  assert.match(c.items[0].url, /lc=Ugwwij_Qhoy1tlxbjKt4AaABAg$/);
  assert.ok(c.continuation);
});

test('channel RSS', () => {
  const items = parseChannelRss(fixture('youtube/channel_rss.xml'));
  assert.equal(items.length, 15);
  assert.ok(items.every((i) => i.date_precision === 'exact' && i.created_at && i.url.includes('watch?v=')));
});

test('route: youtube read = ANDROID player + caption file + exact publish date', async () => {
  mockFetch([
    ['/youtubei/v1/player', { file: 'youtube/player_android.json' }],
    ['/api/timedtext', { file: 'youtube/timedtext_srv3.xml' }],
    ['/youtubei/v1/next', { file: 'youtube/next_web.json' }],
  ]);
  const { env, code } = await runCli(['youtube', 'read', 'https://youtu.be/QoQBzR1NIqI', '--max-chars', '0']);
  assert.equal(code, 0);
  assert.equal(env.meta.backend, 'innertube-android');
  const v = env.items[0];
  assert.equal(v.created_at, '2026-11-22T00:00:00Z');
  assert.equal(v.extra.transcript_lang, 'en');
  assert.equal(v.extra.transcript_kind, 'manual');
  assert.match(v.text, /^\[0:00\] Hey, this is the definitive course/);
});

test('route: youtube read falls back to the IOS client when ANDROID is bot-checked', async () => {
  mockFetch([
    ['/youtubei/v1/player', (url, init) => (JSON.parse(init.body).context.client.clientName === 'ANDROID'
      ? { body: JSON.stringify({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: "Sign in to confirm you're not a bot" } }), type: 'application/json' }
      : { file: 'youtube/player_android.json' })],
    ['/api/timedtext', { file: 'youtube/timedtext_srv3.xml' }],
    ['/youtubei/v1/next', { file: 'youtube/next_web.json' }],
  ]);
  const { env, code } = await runCli(['youtube', 'read', 'QoQBzR1NIqI']);
  assert.equal(code, 0);
  assert.equal(env.meta.backend, 'innertube-ios');
  assert.match(env.meta.attempts[0].error, /^blocked/);
});

test('route: youtube search with --since uses the server-side filter; innertube down -> HTML page', async () => {
  const calls = mockFetch([
    ['/youtubei/v1/search', { status: 500, body: 'oops' }],
    ['youtube.com/results', { file: 'youtube/results.html' }],
  ]);
  const { env, code } = await runCli(['youtube', 'search', 'claude code', '--since', '7d', '--limit', '5']);
  assert.equal(code, 0);
  assert.equal(env.meta.backend, 'html-search');
  assert.equal(env.items.length, 5);
  assert.ok(calls.some((c) => c.url.includes('sp=EgQIAxAB')));
  assert.match(env.meta.notes.join(' '), /upload-date filter "this week"/);
});

test('route: youtube comments via innertube next', async () => {
  mockFetch([['/youtubei/v1/next', (url, init) => ({ file: JSON.parse(init.body).continuation ? 'youtube/next_comments.json' : 'youtube/next_web.json' })]]);
  const { env, code } = await runCli(['youtube', 'comments', 'Jz4QT0vH-MU', '--limit', '4']);
  assert.equal(code, 0);
  assert.equal(env.items.length, 4);
  assert.ok(env.meta.next);
});
