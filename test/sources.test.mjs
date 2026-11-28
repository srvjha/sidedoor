import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, json, mockFetch, runCli } from './helpers.mjs';
import { postToItem, threadToItems, atUriFromInput } from '../dist/sources/bluesky.js';
import { parsePostHtml, parseEmbedHtml, parseJobCards, parseJobDetail, activityId } from '../dist/sources/linkedin.js';
import { issueToItem, buildQuery, parseIssueUrl } from '../dist/sources/github.js';
import { questionToItem, parseQuestionRef } from '../dist/sources/stackexchange.js';
import { storyToItem, commentsTree, parseSearchHtml as lobstersSearch } from '../dist/sources/lobsters.js';
import { parseSearch as discourseSearch, parseTopic, normHost } from '../dist/sources/discourse.js';
import { archivePostToItem, commentTree as substackTree, pubBase } from '../dist/sources/substack.js';
import { hfPaperToItem, parseArxiv, arxivQuery } from '../dist/sources/papers.js';
import { statusToItem, tagFromQuery } from '../dist/sources/mastodon.js';
import { parseJina, parseGoogleNews, braveFreshness, parseBraveApi, parseHtmlPage } from '../dist/sources/web.js';
import { flattenTree } from '../dist/core/items.js';

// ---------- Bluesky ----------
test('bluesky: search posts, URIs, thread tree', () => {
  const d = json('bluesky/search.json');
  const it = postToItem(d.posts[0]);
  assert.match(it.url, /^https:\/\/bsky\.app\/profile\/trist\.am\/post\/[a-z0-9]+$/);
  assert.equal(it.created_at, '2026-11-28T07:45:14.356Z');
  assert.equal(atUriFromInput('https://bsky.app/profile/jay.bsky.team/post/3laafyplj4s2q'), 'at://jay.bsky.team/app.bsky.feed.post/3laafyplj4s2q');
  const t = threadToItems(json('bluesky/thread.json').thread, 3, 50);
  assert.equal(t.root.score, 5728);
  assert.ok(t.items.length > 3);
  assert.ok(t.items.some((i) => i.depth === 2));
  assert.ok(t.root.extra.reply_to);
  assert.throws(() => threadToItems({ $type: 'app.bsky.feed.defs#notFoundPost', notFound: true }, 3, 5), (e) => e.code === 'not_found');
});

test('route: bluesky search sends since/sort and returns the upstream cursor', async () => {
  const calls = mockFetch([['api.bsky.app/xrpc/app.bsky.feed.searchPosts', { file: 'bluesky/search_top.json' }]]);
  const { env, code } = await runCli(['bluesky', 'search', 'claude code', '--since', '2026-11-01', '--sort', 'top', '--limit', '5', '--max-chars', '0']);
  assert.equal(code, 0);
  assert.match(calls[0].url, /since=2026-11-01T00%3A00%3A00Z/);
  assert.match(calls[0].url, /sort=top/);
  assert.ok(env.meta.next);
  assert.equal(env.meta.total_estimate, 10000);
});

test('route: bluesky read falls back between AppViews', async () => {
  mockFetch([
    ['public.api.bsky.app', { status: 502, body: 'bad gateway' }],
    ['api.bsky.app/xrpc/app.bsky.feed.getPostThread', { file: 'bluesky/thread.json' }],
  ]);
  const uri = json('bluesky/thread.json').thread.post.uri;
  const { env, code } = await runCli(['bluesky', 'read', uri, '--comments', '5']);
  assert.equal(code, 0);
  assert.equal(env.meta.backend, 'api.bsky.app');
  assert.equal(env.items.length, 6);
});

// ---------- LinkedIn ----------
test('linkedin: post JSON-LD with counts and public comments; embed fallback; jobs', () => {
  const url = 'https://www.linkedin.com/feed/update/urn:li:activity:7204256477832753153/';
  const p = parsePostHtml(fixture('linkedin/post.html'), url);
  assert.equal(p.post.id, '7204256477832753153');
  assert.equal(p.post.score, 396);
  assert.equal(p.commentCount, 23);
  assert.equal(p.comments.length, 9);
  assert.match(p.post.text, /\$80M Series B/);
  const e = parseEmbedHtml(fixture('linkedin/embed.html'), '7204256477832753153', url);
  assert.equal(e.score, 396);
  assert.equal(e.comments, 23);
  assert.equal(activityId('https://www.linkedin.com/posts/pika-labs_pika-blog-activity-7204256477832753153-1shK'), '7204256477832753153');
  const jobs = parseJobCards(fixture('linkedin/jobs.html'));
  assert.equal(jobs.length, 10);
  assert.equal(jobs[0].id, '4477646257');
  assert.equal(jobs[0].title, 'Senior Engineer - AIML');
  assert.equal(jobs[0].extra.company, 'Litmus7');
  assert.equal(jobs[0].created_at, '2026-11-21T00:00:00Z');
  assert.ok(!jobs[0].url.includes('?'));
  const job = parseJobDetail(fixture('linkedin/job.html'), '4477646257');
  assert.equal(job.title, 'Senior Engineer - AIML');
  assert.match(job.text, /machine learning/i);
  assert.equal(job.extra.applicants, '83 applicants');
});

test('linkedin: login wall and profile URLs are typed errors', async () => {
  assert.throws(() => parsePostHtml('<html>Sign in to view this post <a href="/authwall"></a></html>', 'u'), (e) => e.code === 'blocked');
  mockFetch([]);
  const r = await runCli(['linkedin', 'read', 'https://www.linkedin.com/in/someone/']);
  assert.equal(r.code, 2);
  assert.equal(r.env.error.code, 'usage');
});

test('route: linkedin jobs paginates and applies f_TPR', async () => {
  const calls = mockFetch([['jobs-guest/jobs/api/seeMoreJobPostings/search', (url) => (url.includes('start=0') ? { file: 'linkedin/jobs.html' } : { body: '', type: 'text/html' })]]);
  const { env, code } = await runCli(['linkedin', 'jobs', 'ai engineer', '--location', 'India', '--since', '30d', '--limit', '20']);
  assert.equal(code, 0);
  assert.equal(env.items.length, 10);
  assert.match(calls[0].url, /f_TPR=r\d+/);
});

test('route: linkedin 999 bot-block is blocked, not success', async () => {
  mockFetch([['r.jina.ai', { body: 'Title: LinkedIn\n\nMarkdown Content:\nSign in to view more. Join now', type: 'text/plain' }], ['www.linkedin.com', { status: 999, body: '' }]]);
  const { env, code } = await runCli(['linkedin', 'read', 'https://www.linkedin.com/feed/update/urn:li:activity:7204256477832753153/']);
  assert.equal(code, 1);
  assert.equal(env.error.code, 'blocked');
});

// ---------- GitHub / Stack Exchange ----------
test('github: issue parser, query builder, URL refs', () => {
  const it = issueToItem(json('github/search_issues.json').items[0]);
  assert.equal(it.id, 'openai/codex#59060');
  assert.equal(it.comments, 440);
  assert.equal(it.extra.state, 'closed');
  assert.equal(buildQuery('hooks', { repo: 'a/b', since: 1793491200 }), 'hooks repo:a/b is:issue created:>=2026-11-01');
  assert.deepEqual(parseIssueUrl('https://github.com/openai/codex/issues/59060'), { repo: 'openai/codex', number: '59060' });
});

test('route: github search; 403 rate limit is rate_limited with a token hint', async () => {
  mockFetch([['api.github.com/search/issues', { file: 'github/search_issues.json', headers: { 'x-ratelimit-remaining': '8', 'x-ratelimit-limit': '10' } }]]);
  const ok = await runCli(['github', 'search', 'claude code hooks', '--since', '2026-11-01', '--limit', '3']);
  assert.equal(ok.code, 0);
  assert.match(ok.env.meta.notes.join(' '), /8\/10 left/);
  mockFetch([['api.github.com', { status: 403, body: '{"message":"API rate limit exceeded"}', type: 'application/json' }]]);
  const bad = await runCli(['github', 'search', 'x']);
  assert.equal(bad.env.error.code, 'rate_limited');
  assert.match(bad.env.error.hint, /GITHUB_TOKEN/);
});

test('github discussions without a token: skips GraphQL honestly', async () => {
  mockFetch([['search.brave.com', { file: 'web/brave_reddit.html' }], ['news.google.com', { body: '<rss></rss>' }]]);
  const r = await runCli(['github', 'search', 'x', '--type', 'discussion']);
  assert.match(r.env.meta.attempts[0].error, /needs GITHUB_TOKEN/);
  assert.equal(r.env.meta.attempts[0].skipped, true);
});

test('stackexchange: question parser and refs', () => {
  const q = questionToItem(json('stackexchange/search.json').items[0], 'stackoverflow');
  assert.equal(q.kind, 'question');
  assert.equal(q.extra.closed, 'Not suitable for this site');
  assert.deepEqual(parseQuestionRef('https://superuser.com/questions/123/x'), { id: '123', site: 'superuser' });
  assert.deepEqual(parseQuestionRef('https://unix.stackexchange.com/q/9'), { id: '9', site: 'unix' });
});

test('route: stackexchange read with zero answers', async () => {
  mockFetch([
    ['/questions/80019088/answers', { file: 'stackexchange/answers.json' }],
    ['/questions/80019088', { body: JSON.stringify({ items: [json('stackexchange/search.json').items[0]] }), type: 'application/json' }],
  ]);
  const r = await runCli(['stackexchange', 'read', 'https://stackoverflow.com/questions/80019088/x']);
  assert.equal(r.code, 0);
  assert.equal(r.env.items.length, 1);
});

// ---------- Lobsters / Discourse / Substack ----------
test('lobsters: JSON lists, comment tree, HTML search', () => {
  const s = storyToItem(json('lobsters/hottest.json')[0]);
  assert.equal(s.id, '96gu7o');
  assert.equal(s.extra.link, 'https://blog.ktz.me/black-friday-hard-drive-prices-are-messed-up/');
  const tree = commentsTree(json('lobsters/story.json').comments);
  assert.ok(flattenTree(tree, 9, 99).items.length >= 5);
  const found = lobstersSearch(fixture('lobsters/search.html'));
  assert.ok(found.length >= 10);
  assert.equal(found[0].id, 'twxtcq');
  assert.equal(found[0].score, 5);
  assert.equal(found[0].created_at, '2026-11-27T12:22:52Z'); // data-at-unix; the datetime attr is server-local
});

test('discourse: search + topic, host validation', () => {
  const items = discourseSearch(json('discourse/search.json'), 'community.openai.com');
  assert.equal(items[0].url, 'https://community.openai.com/t/can-third-party-tools-call-codex-auto-review-without-going-through-the-codex-cli/1422031/1'.replace(/can-third.*?\/1422031/, `${json('discourse/search.json').topics[0].slug}/1422031`));
  const t = parseTopic(json('discourse/topic.json'), 'community.openai.com', 10);
  assert.equal(t[0].kind, 'post');
  assert.ok(t[0].text.length > 20);
  assert.throws(() => normHost(undefined), (e) => e.code === 'usage');
  assert.equal(normHost('https://forum.cursor.com/latest'), 'forum.cursor.com');
});

test('substack: archive, nested comments, publication bases', () => {
  const p = archivePostToItem(json('substack/archive.json').posts[0], 'https://www.oneusefulthing.org');
  assert.equal(p.title, 'Fable 5.2 and Jagged AGI');
  const flat = flattenTree(substackTree(json('substack/comments.json').comments, p.url), 3, 100);
  assert.ok(flat.items.some((i) => i.depth === 2));
  assert.equal(pubBase('pragmaticengineer'), 'https://pragmaticengineer.substack.com');
  assert.equal(pubBase('www.oneusefulthing.org'), 'https://www.oneusefulthing.org');
});

test('route: substack read = post body + comment tree', async () => {
  mockFetch([
    ['/api/v1/posts/fable-52-and-jagged-agi', { file: 'substack/post.json' }],
    ['/comments', { file: 'substack/comments.json' }],
  ]);
  const r = await runCli(['substack', 'read', 'https://www.oneusefulthing.org/p/fable-52-and-jagged-agi', '--comments', '6', '--max-chars', '0']);
  assert.equal(r.code, 0);
  assert.equal(r.env.items.length, 7);
  assert.equal(r.env.items[0].comments, 260);
});

// ---------- Papers / Mastodon / Web ----------
test('huggingface + arxiv parsers and date-window query', () => {
  const hf = hfPaperToItem(json('huggingface/daily.json')[0]);
  assert.equal(hf.id, '2611.33885');
  assert.equal(hf.comments, 2);
  const a = parseArxiv(fixture('arxiv/search.xml'));
  assert.equal(a.items.length, 3);
  assert.equal(a.total, 654);
  assert.equal(a.items[0].id, '2611.34907v1');
  assert.match(a.items[0].url, /^https:\/\/arxiv\.org\/abs\//);
  assert.equal(arxivQuery('agent memory', 1793491200, 1794096000), 'all:"agent memory" AND submittedDate:[202611010000 TO 202611080000]');
  assert.equal(arxivQuery('ti:llm'), 'ti:llm');
});

test('mastodon: status parser, tag normalization, multi-instance merge with one instance down', async () => {
  const s = statusToItem(json('mastodon/tag.json')[0], 'mastodon.social');
  assert.equal(s.author, 'Lookbk@mastodon.social');
  assert.equal(tagFromQuery('#Claude Code'), 'claudecode');
  mockFetch([
    ['mastodon.social', { file: 'mastodon/tag.json' }],
    ['hachyderm.io', { status: 503, body: 'down' }],
    ['fosstodon.org', { body: '[]', type: 'application/json' }],
  ]);
  const r = await runCli(['mastodon', 'tag', 'claudecode']);
  assert.equal(r.code, 0);
  assert.equal(r.env.items.length, 3);
  assert.match(r.env.meta.notes.join(' '), /failed instances: hachyderm\.io/);
});

test('web: jina, google news, brave api + freshness, html page', () => {
  const j = parseJina(fixture('web/jina.md'), 'https://example.com/');
  assert.equal(j.title, 'Example Domain');
  assert.match(j.text, /^This domain is for use/);
  const g = parseGoogleNews(fixture('web/gnews.xml'));
  assert.equal(g.length, 5);
  assert.equal(g[0].author, 'infoq.com');
  assert.ok(!g[0].title.endsWith('infoq.com'));
  const now = Date.parse('2026-11-28T00:00:00Z');
  assert.equal(braveFreshness(now / 1000 - 3 * 86400, now), 'pw');
  assert.equal(braveFreshness(now / 1000 - 400 * 86400, now), undefined);
  assert.equal(parseBraveApi({ web: { results: [{ title: '<b>T</b>', url: 'https://a.b', page_age: '2026-11-01T00:00:00' }] } })[0].title, 'T');
  assert.equal(parseHtmlPage('<title>Hi</title><article><p>Body text</p></article>', 'https://a.b').text, 'Body text');
});

test('route: web read refuses a login wall', async () => {
  mockFetch([['r.jina.ai', { body: 'Title: X\n\nMarkdown Content:\nLog in to X. Sign up', type: 'text/plain' }], ['x.example', { body: '<title>t</title><body>Please sign in to continue</body>', type: 'text/html' }]]);
  const r = await runCli(['web', 'read', 'https://x.example/post']);
  assert.equal(r.code, 1);
  assert.equal(r.env.error.code, 'blocked');
});
