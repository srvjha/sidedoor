# sidedoor source research

Date of testing: 2026-11-28 (around 07:30 to 07:50 UTC). All tests ran with `curl` from one residential IP in India. Volume was kept low (1 to 3 calls per endpoint).

Unless noted otherwise, the User-Agent was `sidedoor/0.1 (research CLI)` (written `$SUA` below). `$BUA` is a desktop Chrome 130 UA string. Latency is curl's `time_total`.

Legend for recommendations: **primary** = build first and use by default; **fallback** = use when the primary fails; **skip** = do not build.

Key caveat: results that depend on the IP (Reddit, DDG, Mojeek, SearXNG) may be different on cloud or datacenter IPs, which are usually blocked harder. sidedoor should treat every route as "may break" and run a `doctor` or `check` command, as rsrc does.

---

## 1. Reddit

Summary: reddit.com is closed to plain HTTP from this IP. The .json, .rss and api.reddit.com routes all returned 403 or 429 with every UA tried. Three routes work. **Arctic Shift** handles search, listings, by-id lookups and full comment trees as JSON, about 15 seconds behind live. A few **Redlib instances** give live HTML with current scores and full threads. **Brave HTML search** with `site:reddit.com` handles discovery. PullPush is closed to agents.

### 1.1 reddit.com JSON / RSS (www, old, api)

| Request | Result |
|---|---|
| `curl -A "$SUA" https://www.reddit.com/r/LocalLLaMA/new.json?limit=2` | **403**, 0.39 s, HTML block page |
| same with `$BUA` | **403**, 0.36 s |
| `https://old.reddit.com/r/LocalLLaMA/new.json` | 200 but HTML "Welcome to Reddit" interstitial, no JSON |
| `https://api.reddit.com/r/LocalLLaMA/new?limit=2` | **403** |
| `https://www.reddit.com/r/ClaudeAI/comments/1xs292a.json` (UA `feedreader/1.0`) | **403** |
| `https://www.reddit.com/r/LocalLLaMA/new.rss` ($SUA) / `https://www.reddit.com/r/ClaudeAI/.rss` (curl UA) | **404** Atom "Not Found" from rss.reddit.com (looks like a disguised block) |
| `https://www.reddit.com/r/LocalLLaMA/new.rss` ($BUA), `/search.rss?q=...`, `/comments/<id>/.rss` | **429**, empty body |
| `r.jina.ai/https://www.reddit.com/...` | Jina got 403 "You've been blocked by network security" |

- Auth: none possible. Reddit asks for login or an OAuth developer token.
- Recommendation: **skip** unauthenticated reddit.com. An optional, user-supplied OAuth app (free "script" app, 100 QPM) could be a later opt-in, but it needs a key, so it is not a default.

### 1.2 Arctic Shift (arctic-shift.photon-reddit.com/api): PRIMARY

Endpoints verified:

| Endpoint | Test | Result |
|---|---|---|
| `GET /api/posts/search?subreddit=S&limit=N&sort=desc&fields=...` | `curl -A "$SUA" "https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=LocalLLaMA&limit=3&sort=desc&fields=id,title,created_utc,num_comments,score,retrieved_on"` | **200**, 1.4 s. Newest post `created_utc` 1795850931 against now 1795851310 (6 minutes old). `retrieved_on − created_utc` = 7 to 21 s |
| `title=` with subreddit | `.../posts/search?subreddit=ClaudeAI&title=claude%20code&limit=3&sort=desc&fields=...` | **200**, 5.5 s, 3 relevant posts |
| `query=` (title+selftext) with subreddit | `.../posts/search?query=claude%20code&subreddit=ClaudeAI&limit=2&sort=desc` | **200**, 6.9 s |
| `query=` / `title=` WITHOUT subreddit or author | `.../posts/search?query=claude%20code%20hooks&after=2026-11-20` | **400** `"'query' query parameter requires one of: author, subreddit"` |
| date window `after=/before=` (ISO date or epoch) | `.../posts/search?subreddit=ClaudeAI&after=2026-11-01&before=2026-11-10&limit=100&fields=id,title,num_comments,score,created_utc` | **200**, 100 rows. Top row: score 2358, num_comments 342 (older posts get re-crawled, so counts are realistic) |
| `GET /api/posts/ids?ids=a,b&fields=...` | `.../posts/ids?ids=1xs292a,1xs2wdl&fields=id,title,num_comments,score,retrieved_on` | **200**, 0.97 s |
| `GET /api/comments/tree?link_id=t3_ID&limit=9999` | `.../comments/tree?link_id=t3_1xs292a&limit=9999` | **200**, 1.16 s, 277 KB. 37 top-level, **113 of 118** comments in nested Reddit-native `t1` / `replies` shape |
| `GET /api/comments/search?link_id=ID` | `.../comments/search?link_id=1xs292a&limit=3&fields=id,body,parent_id,score,created_utc` | **200**, 0.94 s (flat list) |
| `comments/search body=` + subreddit, no date | `.../comments/search?body=claude%20code&subreddit=ClaudeAI&limit=2&sort=desc` | **422** `"Timeout. Maybe slow down a bit"` (twice) |
| `comments/search body=` + subreddit + narrow `after=` | `.../comments/search?subreddit=ClaudeAI&body=hooks&after=2026-11-25&limit=2&fields=id,body,link_id,created_utc` | **200**, 1.35 s, real matches |
| `comments/search body=` without subreddit | | **400** `"'body' query parameter requires one of: author, subreddit, link_id, parent_id"` |
| `GET /api/subreddits/search?subreddit_prefix=claude` | | **200**, 0.97 s, includes `_meta.num_posts`, `num_comments` |

Sample fields (post): `id, title, selftext, author, subreddit, created_utc, retrieved_on, score, num_comments, upvote_ratio, url, permalink, link_flair_text` (the full Reddit object). The `fields=` param trims the payload a lot, so always use it.

- Search: yes, but always scoped to a **subreddit or author**. There is no global full-text search. Comment full-text search needs subreddit + a tight date window, or it times out.
- Full comments: yes (`comments/tree`), nested, about 96% complete on a 118-comment thread.
- Freshness: about 10 to 20 s ingestion lag. **Caveat:** `score` and `num_comments` are snapshots taken at ingest (fresh posts show 0/1). Older posts are updated later. For live counts, cross-check with Redlib.
- Rate limit: headers `x-ratelimit-reset`, `x-ratelimit-reset-at`. Long queries return 422 "slow down". Keep calls serial and back off on 422/429.
- ToS: a free community archive (photon-reddit). Be polite: set a descriptive UA, cache results, avoid bulk.
- Recommendation: **primary** for subreddit listing, subreddit/author search, by-id reads and comment trees.

### 1.3 Redlib public instances (HTML): FALLBACK, live data

Instance list: `https://raw.githubusercontent.com/redlib-org/redlib-instances/main/instances.json` (9 entries).

| Instance | `GET /r/ClaudeAI/new` |
|---|---|
| redlib.hbubli.cc | **200**, 1.8 s, real listing |
| redlib.utilibre.org | **200**, 1.5 s |
| redlib.zanity.net | **200**, 2.4 s |
| safereddit.com, redlib.reallyaweso.me | 404 "Reddit blocked this instance" / "SubredditFeedElements returned 403" |
| redlib.catsarch.com, l.opnxng.com | 429 Anubis "Oh noes!" |
| redlib.nadeko.net | 418 bot check |
| redlib.cow.rip | 403 Cloudflare |
| redlib.thepixora.com | 403 needs cookie |
| redlib.privacyredirect.com | 200 but challenge page ("Gandalf") |
| redlib.perennialte.ch | 410 |

- Search: `curl -A "$SUA" "https://redlib.hbubli.cc/search?q=claude+code+hooks&sort=new&t=week"` gave **200**, 1.5 s with results (`h2.post_title`). zanity also 200.
- Thread: `curl -A "$SUA" "https://redlib.hbubli.cc/r/ClaudeAI/comments/1xs292a/"` gave **200**, 1.45 s, 164 KB, **112 `comment_body` blocks**, and live `comment_score` titles (318, 53, ...).
- Returns: live scores, dates and comment trees (HTML to parse). Supports Reddit search with `sort` and `t`, which Arctic Shift lacks globally.
- Freshness: live (proxies Reddit).
- Reliability: low. About 3 of 12 instances work, and they churn weekly. Rotate through the list at runtime and drop any instance that returns a challenge.
- ToS: Redlib instances are volunteer-run. Keep volume tiny.
- Recommendation: **fallback** for global Reddit search and live scores. Rotate instances.

### 1.4 PullPush (api.pullpush.io): SKIP

`curl -A "$SUA" "https://api.pullpush.io/reddit/search/submission/?q=claude%20code&size=2&sort=desc"` returned **429**, 3.0 s, `{"error":"Rate limit exceeded. This website does not provide free scraping resources for agents. Please contact the administrator on Discord if you're interested in a paid scraping service."}`. Same for `/search/comment/`. The operator explicitly says no to agents. **Skip.**

### 1.5 Reddit discovery via Brave HTML search: FALLBACK search

`curl -A "$BUA" "https://search.brave.com/search?q=claude+code+hooks+site%3Areddit.com&tf=pw"` returned **200**, 0.80 s, with Reddit thread URLs from the past week. Use it to find thread IDs across all of Reddit, then read the threads through Arctic Shift. See section 5 for ToS notes.

---

## 2. X / Twitter

Summary: reads of single posts, reply threads (with cursor pagination) and profiles work well with no login through **FxTwitter v2**. Syndication and oEmbed are good fallbacks for single posts. **No free search route works today.** FxTwitter search returns 503, Nitter-style mirrors are dead or behind challenges, xcancel is suspended, and Brave `site:x.com` returned no status URLs. Bluesky is the best complement for live social search (section 6.1).

### 2.1 FxTwitter API (api.fxtwitter.com): PRIMARY for reads

| Endpoint | Test | Result |
|---|---|---|
| `GET /2/status/{id}` | `curl -A "$SUA" https://api.fxtwitter.com/2/status/1585841080431321088` | **200**, 0.61 s. Fields: `status.{id,text,raw_text,author{screen_name,followers,...},replies,reposts,likes,bookmarks,quotes,views,created_at,created_timestamp,is_note_tweet,community_note,lang,replying_to,media,embed_card}` |
| `GET /status/{id}` (v1) | same id | **200**, 0.74 s (`tweet` object) |
| `GET /2/conversation/{id}` | same id | **200**, 1.53 s, 82 KB. Keys `status, thread, replies, author, cursor`. **35 replies** on page 1 |
| `GET /2/conversation/{id}?cursor={cursor.bottom}` | | **200**, page 2 had 33 more replies, so pagination works |
| `GET /2/profile/{user}/statuses` | `jack` | **200**, 4.3 s, 79 KB, recent posts (newest first) |
| | `elonmusk` | **404**, 4.2 s `{"code":404,"results":[]}` (flaky for very large accounts; retry or fall back) |
| `GET /{user}` (v1 profile) | `elonmusk` | **200**, 1.1 s: followers, following, likes, tweets, description |
| `GET /2/search?q=` | `claude%20code` | **503** `"X/Twitter search is unavailable due to current API limitations."` |

- Auth: none. Freshness: live. Rate limits: not published. Be polite and cache.
- Recommendation: **primary** for post, thread/replies and user timeline. Search: **not available**.

### 2.2 vxTwitter API (api.vxtwitter.com): FALLBACK for single posts

`curl -A "$SUA" https://api.vxtwitter.com/Twitter/status/1585841080431321088` returned **200**, 0.57 s. Fields: `conversationID, date, date_epoch, likes, replies, retweets, text, mediaURLs, media_extended, communityNote, fetched_on`. Note the `fetched_on` field: it is cached (fetched_on 1795757573, about 26 h earlier). Single posts only, no threads. **Fallback.**

### 2.3 X syndication

- `cdn.syndication.twimg.com/tweet-result?id={id}&token=a`: **200**, 0.58 s. Fields: `favorite_count, created_at, text, user{screen_name,is_blue_verified}, entities, display_text_range`. No reply count or replies. **Fallback** for a single post.
- `syndication.twitter.com/srv/timeline-profile/screen-name/{user}`: **200**, 0.80 s, 373 KB HTML. Parse `<script id="__NEXT_DATA__">` and read `props.pageProps.timeline.entries[].content.tweet`. For `karpathy` it returned 100 entries, but they are **top/old tweets** (2023-2025), not recent ones. Of limited use: **skip** for "latest posts" and use FxTwitter `/2/profile/X/statuses` instead.

### 2.4 publish.twitter.com/oembed

`curl -A "$SUA" "https://publish.twitter.com/oembed?url=https://x.com/elonmusk/status/1585841080431321088"` returned **200**, 0.76 s, fields `author_name, author_url, html` (blockquote with text and date). No engagement counts. **Last-resort fallback** to confirm that a post exists and get its text.

### 2.5 Nitter / xcancel / mirrors: SKIP

All tested with `$BUA` on `/search?f=tweets&q=claude+code`:

| Host | Result |
|---|---|
| xcancel.com | **451**, "XCancel service is suspended." |
| nitter.net | 200, but a JS challenge page (0 `timeline-item`). `/karpathy` 200 but 0 items. `/karpathy/rss` **410** |
| nitter.poast.org, nitter.privacydev.net | connection failed (000) |
| nitter.tiekoetter.com | Anubis "Making sure you're not a bot!" |
| nitter.space, lightbrd.com | 403 Cloudflare |
| nitter.kuuro.net | 404 Vercel DEPLOYMENT_NOT_FOUND |
| twstalker.com | 403 Cloudflare |
| sotwe.com | timeout |

**Skip.**

### 2.6 X search via a web index

`curl -A "$BUA" "https://search.brave.com/search?q=claude+code+site%3Ax.com&tf=pw"` returned **200**, but only 2 snippets and no `/status/` URLs. Weak. X search without a session is effectively unavailable. The only working route is rsrc's GraphQL SearchTimeline with the user's own cookies (user session). That could be an **opt-in** "bring your own cookies" mode, flagged as ToS-risky.

---

## 3. Hacker News

Summary: excellent. Algolia gives search over stories AND comments, date sorting and filtering, and full trees in one call. Firebase gives authoritative live items and lists. hnrss.org was down (502).

### 3.1 Algolia (hn.algolia.com/api/v1): PRIMARY

| Request | Result |
|---|---|
| `curl -A "$SUA" "https://hn.algolia.com/api/v1/search?query=claude%20code&tags=story&hitsPerPage=2&attributesToRetrieve=title,points,num_comments,created_at,objectID"` | **200**, 0.50 s, `serverTimeMS` 15 |
| `.../search_by_date?query=claude%20code&tags=comment&numericFilters=created_at_i%3E{now-7d}&hitsPerPage=2&attributesToRetrieve=comment_text,author,created_at,story_id,story_title,points` | **200**, 0.58 s, `nbHits` 519, newest comment from 2026-11-28T06:56Z. **Comment search by date works** |
| `.../search?tags=show_hn&numericFilters=created_at_i%3E{now-7d},points%3E100&hitsPerPage=3` | **200**, 0.62 s, top Show HNs this week (365 pts / 123 comments, ...) |
| `.../search_by_date?tags=comment,author_pg&hitsPerPage=1` | **200**, 0.47 s (author tag works) |
| `.../search_by_date?query=%22claude%20code%22&advancedSyntax=true&tags=comment` | **200** (quoted phrase syntax accepted) |
| `.../items/50667726` | **200**, 0.74 s, 56 KB, nested `children`. **121 nodes** against `descendants` 123 in Firebase (the 2 missing are deleted or dead) |
| freshness: `search_by_date?tags=comment&hitsPerPage=1` | newest comment was **47 s** old |

Gotcha: `numericFilters` must be URL-encoded (`>` becomes `%3E`). A raw `>` gives an HTML **400 Bad Request** from Google's frontend.

Other tags: `story, comment, poll, show_hn, ask_hn, front_page, author_X, story_ID` (comments under one story). Fields: `objectID, title, url, author, points, num_comments, created_at(_i), story_id, story_title, comment_text, _highlightResult`.

- Auth: none. Rate limit: documented as 10,000 requests/hour per IP. Freshness: under 1 min.
- Recommendation: **primary** for search (stories and comments) and full trees.

### 3.2 Official Firebase API (hacker-news.firebaseio.com/v0): PRIMARY for live counts and lists

| Request | Result |
|---|---|
| `curl https://hacker-news.firebaseio.com/v0/item/50667726.json` | **200**, 0.66 s: `by, descendants, id, kids, score, time, title, type, url` |
| `/v0/topstories.json` | **200**, list of IDs |
| `/v0/beststories.json`, `/askstories.json`, `/showstories.json`, `/newstories.json` | all **200** |
| `/v0/user/pg.json` | **200**: `about, created, id, karma, submitted[]` |
| `/v0/maxitem.json` | **200**: `50675572` |

- No search. A tree means N calls (one per kid), so use Algolia `items/` for trees and Firebase for authoritative live `score` and `descendants`, plus front-page lists.
- Recommendation: **primary** for lists and live counts. **Fallback** for tree reads.

### 3.3 hnrss.org: SKIP for now

`https://hnrss.org/newcomments?q=claude+code&count=3` and `https://hnrss.org/newest.jsonfeed?q=claude&points=50` both returned **502 Bad Gateway** (nginx), about 1.1 s. It is a thin wrapper over Algolia, so there is no reason to depend on it.

---

## 4. LinkedIn

Summary: public post pages work with no login and embed **JSON-LD** containing text, the like and comment counts, and up to about 9 comments. The embed endpoint is lighter. The guest jobs API works well. Company and profile pages are blocked. **No public post search.**

| Route | Test | Result |
|---|---|---|
| Post (feed URL) | `curl -L -A "$BUA" "https://www.linkedin.com/feed/update/urn:li:activity:7204256477832753153/"` | **200**, 0.95 s, 168 KB, `<title>Pika blog \| Pika \| 23 comments` |
| Post (vanity URL) | `curl -A "$BUA" "https://www.linkedin.com/posts/pika-labs_pika-blog-activity-7204256477832753153-1shK"` | **200**, 0.89 s |
| JSON-LD in post HTML | parse `<script type="application/ld+json">` | `@type: SocialMediaPosting` with `datePublished, headline, text, articleBody, author, commentCount, comment[] (9), interactionStatistic` (LikeAction 396, CommentAction 23), `hasPart` |
| Embed | `curl -A "$BUA" "https://www.linkedin.com/embed/feed/update/urn:li:activity:7204256477832753153"` | **200**, 0.79 s, **21 KB** (8x smaller). Text and counts, fewer comments |
| oEmbed | `https://www.linkedin.com/oembed?url=...` | **404** (does not exist) |
| Company page | `https://www.linkedin.com/company/anthropicresearch` | **403** Cloudflare "Just a moment..." |
| Profile | `https://www.linkedin.com/in/williamhgates` | **999** (LinkedIn's bot-block status) |
| Guest jobs search | `curl -A "$BUA" "https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=ai%20engineer&location=India&f_TPR=r86400&start=0"` | **200**, 0.69 s, HTML `<li>` cards with `data-entity-urn="urn:li:jobPosting:4485820101"`, `datetime="2026-11-27"`, title, company, location. `f_TPR=r86400` = past 24 h. Paginate with `start=25,50...` |
| Guest job detail | `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/{id}` | **200**, 0.51 s, 38 KB, full description in `.show-more-less-html__markup` |
| Brave `site:linkedin.com/posts` past week | | 200 but 0 post URLs (weak index) |

- Freshness: live. Rate limit: LinkedIn soft-blocks quickly (999). Keep volume tiny and use a browser UA.
- ToS: LinkedIn's User Agreement forbids scraping. Public, logged-out pages are lower risk (see hiQ v. LinkedIn), but say so in the docs.
- Recommendation: post read is **primary** (JSON-LD first, embed as **fallback**). The jobs guest API is a **bonus primary** for job search. Skip company and profile pages and search. Discover posts through harness WebSearch (`site:linkedin.com/posts`).

---

## 5. General web search without API keys

Summary: from this IP, **Brave HTML** is the only general engine that returned real results. It supports a time filter (`tf=pd|pw|pm|py`). DDG html/lite, Mojeek, Startpage and SearXNG public instances all served CAPTCHAs, challenges or 429s. Marginalia's HTML works, but its index is niche. Jina Reader (r.jina.ai) works keyless for page-to-markdown. Jina Search needs a key.

| Engine | Exact curl | Result |
|---|---|---|
| DuckDuckGo html | `curl -L -A "$BUA" "https://html.duckduckgo.com/html/?q=claude+code+hooks"` | **202**, 0.12 s, "anomaly" CAPTCHA, 0 results. Also 202 with curl's UA and with POST |
| DuckDuckGo lite | `https://lite.duckduckgo.com/lite/?q=...` | **202**, 0 results |
| Mojeek | `https://www.mojeek.com/search?q=...` | 200, `<title>Captcha` |
| Startpage | `https://www.startpage.com/do/search?q=...` | 200 but a PoW challenge, 0 results |
| **Brave** | `curl -A "$BUA" "https://search.brave.com/search?q=claude+code+hooks"` | **200**, 0.92 s, 307 KB, about 12 web results (`.search-snippet-title[title]`, links). With `&tf=pw` plus `site:reddit.com` it gave fresh Reddit threads |
| Bing | `https://www.bing.com/search?q=...` | 200, 0.44 s, only 1 `b_algo` (degraded, JS-dependent) |
| Marginalia HTML | `curl -L -A "$BUA" "https://search.marginalia.nu/search?query=claude+code+hooks"` | 200, 1.5 s (via 302). Indie-web index, no relevant hits for tech-news queries |
| Marginalia API | `https://api.marginalia.nu/public/search/claude+code+hooks?count=3` | **timeout** at 20 s (the `public` key is shared and saturated). A free personal key exists by email request |
| SearXNG public | `https://{instance}/search?q=...&format=json&time_range=week` on 10 instances from `searx.space/data/instances.json` | 9 gave **429**, 1 (search.inetol.net) gave 200 but non-JSON. JSON is disabled or limited on public instances. **Skip** (self-hosted SearXNG is an opt-in idea) |
| Wiby | `https://wiby.me/json/?q=claude` | 200, 1.07 s, JSON `[{URL,Title,Snippet}]`, but a retro-web index, irrelevant here. **Skip** |
| **Jina Reader** | `curl -A "$SUA" https://r.jina.ai/https://openai.com/index/introducing-codex/` | **200**, 0.59 s, clean markdown (`Title`, `URL Source`, `Published Time`, `Markdown Content`). example.com 1.6 s. X post gave login-wall markdown (only the published time was useful). Reddit gave 403 |
| Jina Search | `https://s.jina.ai/claude%20code%20hooks` | **401** AuthenticationRequiredError. Needs a key (free trial key). **Optional** |

- ToS: Brave Search's terms forbid automated scraping of its results pages. Brave offers an official Search API with a free tier (a key is required). sidedoor should use Brave HTML only as a low-volume fallback, and support `BRAVE_API_KEY` as an **optional free key**. Jina Reader keyless is rate-limited (about 20 RPM per IP, from their docs) and sends the page through Jina's servers, which is a privacy note.
- Recommendation: web search: **harness WebSearch first**, then Brave HTML fallback (optional Brave API key). Page reads: **harness WebFetch first**, then Jina Reader **fallback** when WebFetch summarizes or truncates.

---

## 6. Extra communities

### 6.1 Bluesky: PRIMARY (and the best free social search)

| Request | Result |
|---|---|
| `curl -A "$SUA" "https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=claude%20code&limit=2&sort=latest"` | **403** (public AppView blocks search, as reported) |
| `curl -A "$SUA" "https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=claude%20code&limit=2&sort=latest"` | **200**, 1.0 s. **Search works on `api.bsky.app` without auth** |
| `.../searchPosts?q=claude%20code&limit=25&sort=top&since=2026-11-01T00:00:00Z` | **200**, 25 posts, `cursor`, `hitsTotal` 10000. Fields: `uri, cid, author{handle,displayName}, record{text,createdAt}, indexedAt, likeCount, replyCount, repostCount, quoteCount` (top post: 5728 likes, 109 replies) |
| `public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri={at-uri}&depth=10` | **200**, 1.48 s, **436 replies** in the nested `thread.replies` tree |
| `api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri=...` | **200**, 1.81 s |
| `public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=jay.bsky.team&limit=2` | **200**, 0.48 s |
| `public.api.bsky.app/xrpc/app.bsky.actor.searchActors?q=karpathy` | **200**, 0.46 s |

Params: `sort=latest|top`, `since`, `until`, `author`, `lang`, `domain`, `url`, `mentions`, `tag`, `cursor`. Freshness: live (indexedAt is seconds after createdAt). Recommendation: **primary**, and the X-search substitute.

### 6.2 Mastodon: FALLBACK (tags only)

- `curl -A "$SUA" "https://mastodon.social/api/v2/search?q=claude%20code&type=statuses&limit=2"` returned **200**, 0.47 s, but `statuses: []`. Full-text status search needs auth, and Mastodon only indexes opted-in posts.
- `.../api/v1/timelines/tag/claudecode?limit=2`: **200**, 0.32 s, real posts (created_at 2026-11-28T07:05Z). Fields: `id, created_at, content, account, replies_count, reblogs_count, favourites_count, url`.
- `hachyderm.io/api/v1/timelines/tag/llm`: **200**, 0.99 s (tech-heavy instance).
- `.../api/v2/search?q=llm&type=hashtags`: **200**, with 7-day `history` usage counts.
- `.../api/v1/trends/links`: **200**.
- Threads: `GET /api/v1/statuses/{id}/context` (standard, untested here).
- Recommendation: **fallback**. Tag timelines on mastodon.social and hachyderm.io.

### 6.3 Lobsters

- `curl -A "$SUA" https://lobste.rs/hottest.json`: **200**, 1.1 s. Fields: `short_id, created_at, title, url, score, comment_count, description, tags`. Also `/newest.json`, `/t/{tag}.json`, `/s/{short_id}.json` (story + comments, standard).
- `https://lobste.rs/search.json?...`: **404**. Search is HTML only: `https://lobste.rs/search?q=claude&what=comments&order=newest` gave **200**, 1.5 s HTML.
- Recommendation: **primary** for hottest, newest, tag and story reads. HTML search as **fallback**.

### 6.4 GitHub (unauthenticated REST)

- `curl -A "$SUA" "https://api.github.com/search/issues?q=claude+code+hooks+is:issue+created:%3E2026-11-01&sort=reactions&per_page=2"`: **200**, 1.6 s, `total_count` 51579. Fields: `title, html_url, state, comments, reactions{+1,...}, created_at, body, user`.
- Rate limit headers: `x-ratelimit-limit: 10` per minute for unauthenticated search (`remaining: 8`). The core REST limit is 60/hour unauthenticated.
- `search/code` returned **401** "Requires authentication". Discussions search is GraphQL only, which needs auth.
- Issue comments: `GET /repos/{o}/{r}/issues/{n}/comments` (standard).
- Recommendation: **primary** for issue and PR search. Support an optional `GITHUB_TOKEN` (free) to raise limits (30/min search, 5000/h core). Use the `gh` CLI when the user has it.

### 6.5 Stack Exchange API: PRIMARY

`curl -A "$SUA" "https://api.stackexchange.com/2.3/search/advanced?q=claude%20code&site=stackoverflow&order=desc&sort=creation&pagesize=2&filter=withbody"` returned **200**, 0.68 s. Fields: `tags, owner, is_answered, view_count, answer_count, score, creation_date, title, body, link`. Quota: `quota_max` **300**, `quota_remaining` 297 per day per IP without a key (10,000/day with a free key). Answers: `/2.3/questions/{ids}/answers?filter=withbody`. **Primary.** Optional free key.

### 6.6 dev.to (Forem)

- `curl -A "$SUA" "https://dev.to/api/articles?tag=ai&top=7&per_page=2"`: **200**, 0.37 s. Fields: `id, title, description, readable_publish_date, url, positive_reactions_count, comments_count, tag_list, user`.
- Search `dev.to/search/feed_content?...search_fields=claude...` returned 200 with `{"result":[]}`. Not usable.
- Comments: `/api/comments?a_id={id}` (standard).
- Recommendation: **fallback** (tag and top listing only, no search).

### 6.7 Lemmy

- `curl -A "$SUA" "https://lemmy.world/api/v3/search?q=claude%20code&type_=Posts&sort=New&limit=2"`: **200**, 1.5 s. Fields: `post{id,name,url,body,published}, counts{score,comments}, community`.
- `/api/v3/comment/list?post_id=ID&limit=N`: **200**, 0.34 s (flat list with `path` for the tree).
- Recommendation: **fallback** (small audience, federated search).

### 6.8 Discourse forums (any instance)

- `curl -A "$SUA" "https://discuss.python.org/search.json?q=uv%20order:latest"`: **200**, 2.2 s.
- `curl -A "$SUA" "https://community.openai.com/search.json?q=codex%20after:2026-11-01"`: **200**, 1.8 s. Fields: `posts[]{id,username,created_at,like_count,blurb,topic_id}, topics[]`. Supports `after:`, `before:`, `order:latest`, `in:title`, `category:`.
- Full topic: `/t/{topic_id}.json` (standard, includes `post_stream`). `/latest.json` and `/top.json?period=weekly` also exist.
- Recommendation: **primary** as a generic "forum" adapter. The user passes a forum host (community.openai.com, forum.cursor.com, discuss.python.org, and so on).

### 6.9 Hugging Face: PRIMARY for AI topics

| Request | Result |
|---|---|
| `https://huggingface.co/api/daily_papers?limit=2` | **200**, 0.34 s. `paper{id,authors,title,summary,upvotes,publishedAt}, numComments` |
| `https://huggingface.co/api/papers/search?q=agent%20memory` | **200**, 1.26 s (820 KB unbounded, so trim client-side) |
| `https://huggingface.co/api/models?search=qwen&sort=downloads&limit=2` | **200**, 0.32 s. `id, likes, downloads, tags` |
| `https://huggingface.co/api/models/Qwen/Qwen3-8B/discussions` | **200**, 0.36 s. `discussions[]{num,title,author,createdAt,numComments,status}` |

No key needed (an optional HF token raises limits).

### 6.10 arXiv API

`curl -A "$SUA" "https://export.arxiv.org/api/query?search_query=all:%22agent%20memory%22&sortBy=submittedDate&sortOrder=descending&max_results=2"`: **200**, 1.5 s, Atom XML (`entry{id,published,updated,title,summary,author,arxiv:primary_category}`). ToS: one request every 3 s. **Primary** for papers (HF papers for the "trending" signal).

### 6.11 Substack

| Request | Result |
|---|---|
| `curl -A "$SUA" "https://www.oneusefulthing.org/api/v1/archive?sort=new&limit=2"` | **200**, 0.64 s. `{"posts":[{id,title,slug,post_date,reaction_count,comment_count,audience,wordcount,...}]}` (1521 reactions, 260 comments) |
| `https://newsletter.pragmaticengineer.com/api/v1/archive?sort=new&limit=2` | **200**, 0.44 s |
| `.../api/v1/posts/{slug}` | **200**, 0.56 s, `body_html` (51 KB for free posts; paywalled posts are truncated) |
| `.../api/v1/post/{id}/comments?all_comments=true&sort=best_first` | **200**, 0.92 s, 504 KB, **178 top-level comments** with nested `children` |
| `.../feed` | **200** RSS |
| `https://substack.com/api/v1/post/search?query=claude%20code&page=0` | 200 but empty results. Global search not usable |

Works on custom domains too. Recommendation: **primary** for reading a known newsletter and its comments. Discover newsletters through harness search.

### 6.12 Medium

`curl -A "$SUA" https://medium.com/feed/tag/claude-code`: **200**, 0.60 s, RSS with `content:encoded` (full article HTML for the latest items). Also `/feed/@user` and `/feed/{publication}`. No search, no comments. **Fallback.**

### 6.13 Wikipedia / Wikimedia

- Search: `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=claude%20code&format=json&srlimit=2`: **200**, 0.67 s.
- Summary: `https://en.wikipedia.org/api/rest_v1/page/summary/Claude_(language_model)`: **200**, 0.23 s.
- Pageviews (attention signal): `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/Claude_(language_model)/daily/20261120/20261127`: **200**, 0.53 s, daily `views`.
- ToS: set a descriptive UA with contact info. **Fallback** (harness search covers Wikipedia well, but pageviews are a unique signal).

### 6.14 Google Trends

- `https://trends.google.com/trends/api/dailytrends?...`: **404** (retired).
- `curl -A "$BUA" "https://trends.google.com/trending/rss?geo=US"`: **200**, 0.51 s, RSS of trending searches with `ht:approx_traffic` and news items.
- Per-keyword interest-over-time (`/trends/api/explore` + `widgetdata`) needs a cookie handshake and gets 429 quickly (untested). **Fallback** (trending RSS only).

### 6.15 Product Hunt

- `https://www.producthunt.com/`: **403** Cloudflare.
- `curl -A "$BUA" https://www.producthunt.com/feed`: **200**, 0.22 s, Atom feed of today's launches (title, link, published). No votes or comments. The GraphQL API needs a free developer token.
- Recommendation: **fallback** (feed only). Optional free token for votes and comments.

### 6.16 Apple App Store reviews (rsrc parity)

`curl -A "$BUA" "https://itunes.apple.com/us/rss/customerreviews/id=389801252/sortby=mostrecent/json"`: **200**, 0.35 s. Works (this id returned a small feed). **Primary** for parity with rsrc.

---

## 7. YouTube

| Route | Test | Result |
|---|---|---|
| Search HTML + `ytInitialData` | `curl -A "$BUA" -H "Accept-Language: en-US" "https://www.youtube.com/results?search_query=claude+code"` | **200**, about 1 s, 1.8 MB, 20 `videoRenderer` per page: `videoId, title, publishedTimeText ("5d ago"), viewCountText, lengthText, ownerText` |
| Sort by upload date `sp=CAI%3D` | `...&sp=CAI%3D` | **200**, but order was "1mo, 9mo, 6mo, 6mo, 1d". **The upload-date sort no longer works** (YouTube removed it) |
| Upload-date FILTER `sp=EgQIAxAB` (this week, videos) | `...&sp=EgQIAxAB` | **200**, 0.58 s: "21 hr ago, 1 day, 4 days, 3 days". **The date filter works.** Sort client-side |
| sort+filter `sp=CAISBAgDEAE%3D` | | **200**, same week-filtered set, not strictly sorted |
| `yt-dlp "ytsearchdate5:..."` (yt-dlp 2026.11.23) | | **ERROR** `Unsupported url scheme: "ytsearchdate5"` (removed). Use `ytsearchN:` or the `sp` filter URL with `--flat-playlist` |
| Transcript via watch page `captionTracks[].baseUrl` then timedtext | | **200 but 0 bytes**. The web client's caption URLs now need a PO token |
| Transcript via **innertube player, ANDROID client** | `curl -X POST "https://www.youtube.com/youtubei/v1/player?prettyPrint=false" -H "Content-Type: application/json" -d '{"context":{"client":{"clientName":"ANDROID","clientVersion":"20.10.38","hl":"en"}},"videoId":"QoQBzR1NIqI"}'` | **200**, 0.37 s, `playabilityStatus OK`, 2 `captionTracks`. Then `GET {baseUrl}&fmt=json3` gave **200**, 899 KB, **6128 caption events** (`events[].segs[].utf8, tStartMs`). **Works without yt-dlp** |
| same, IOS client `20.10.4` | | 200, OK, 2 tracks |
| same, WEB client | | UNPLAYABLE, 0 tracks |
| same, TVHTML5_SIMPLY_EMBEDDED_PLAYER | | ERROR |
| Comments via yt-dlp | `yt-dlp --skip-download --write-comments --extractor-args "youtube:max_comments=30,all,10;comment_sort=top" ...Jz4QT0vH-MU` | OK, 6.1 s, 16 comments (`text, like_count, timestamp, author, parent`) |
| Channel RSS | `https://www.youtube.com/feeds/videos.xml?channel_id=UCXUPKJO5MZQN11PqgIvyuvQ` | **200**, 0.91 s, latest 15 uploads |

Filter `sp` values (protobuf, URL-encoded): last hour `EgIIAQ%3D%3D`, today `EgIIAg%3D%3D`, this week `EgIIAw%3D%3D`, this month `EgIIBA%3D%3D`, this year `EgIIBQ%3D%3D`. Add `EgQIAxAB`-style variants to restrict to videos. The `EgII*` forms are untested here; only `EgQIAxAB` was verified.

- Freshness: live. ToS: YouTube ToS forbids automated access other than through its API. The innertube client-version strings change and break about monthly, so keep yt-dlp as the robust fallback.
- Recommendation: search is **primary** with plain HTTP `ytInitialData` + `sp` date filter. Transcripts are **primary** with the innertube ANDROID client + timedtext json3, falling back to yt-dlp. Comments: yt-dlp (**primary**). An innertube `next` continuation is possible later.

---

## 8. Untested ideas (not verified, for a later pass)

- Reddit with TLS-fingerprint impersonation (curl-impersonate / `curl_cffi`) against `www.reddit.com/*.json`. The 403 may be JA3-based. Needs a native dependency, so it does not fit "plain fetch".
- Reddit official OAuth "script" app (free, user-supplied credentials) as an opt-in route with live data and search.
- Arctic Shift `GET /api/comments/search?parent_id=` and `/api/posts/search?author=` with `query=`. Both are documented as allowed combos.
- Mastodon `GET /api/v1/statuses/{id}/context` for full threads. Also `tags.pub`/relay-based global hashtag search.
- Bluesky Jetstream (`wss://jetstream2.us-east.bsky.network/subscribe`) for real-time keyword watching.
- Lobsters `/s/{id}.json` comment payload shape.
- Discourse `/t/{id}.json?print=true` for full long topics in one call.
- Hacker News "Who is hiring" via `tags=story,author_whoishiring`.
- YouTube innertube `/youtubei/v1/next` comment continuation (yt-dlp-free comments) and `/youtubei/v1/get_transcript`.
- Self-hosted SearXNG (`docker run searxng`) as an opt-in local meta-search with JSON enabled.
- Marginalia personal API key (free by email). Mojeek API (paid, so not a fit).
- Google News RSS search: `https://news.google.com/rss/search?q=...&hl=en-US&gl=US&ceid=US:en` (keyless, has dates). Worth testing next as a news complement.
- Threads (threads.net) public post HTML/JSON-LD, Telegram public channels (`t.me/s/{channel}` HTML), 4chan JSON API (`a.4cdn.org`), Tildes, Kagi Small Web RSS.
- Defuddle / markdown converters (`defuddle.md/{url}`) as a keyless alternative to Jina Reader.

---

## 9. Build list (ranked), with fallback order

Ranking weighs the gap in harness coverage, reliability and data richness.

1. **Reddit** (biggest harness gap)
   - Search: Arctic Shift `posts/search` (subreddit or author + `query`/`title` + `after`/`before`), then Redlib rotation `/search?q=&sort=&t=`, then Brave HTML `site:reddit.com` (discovery only, then read through Arctic Shift).
   - Thread read: Arctic Shift `comments/tree?link_id=t3_ID` + `posts/ids`, then Redlib `/r/S/comments/ID/` (live scores).
   - Subreddit listing: Arctic Shift `posts/search?subreddit=&sort=desc`, then Redlib `/r/S/new`.
   - Comment search: Arctic Shift `comments/search?subreddit=&body=&after=` (narrow windows, chunk by day).
   - Label Arctic Shift scores as "snapshot at ingest" for posts less than a day old.
2. **X / Twitter**
   - Post: FxTwitter `/2/status/ID`, then vxTwitter, then syndication `tweet-result`, then oEmbed.
   - Replies: FxTwitter `/2/conversation/ID` with `cursor` paging.
   - User timeline: FxTwitter `/2/profile/U/statuses` (retry once), then syndication timeline-profile (top tweets only, labelled as such).
   - Search: none free. Say so explicitly and route to Bluesky search plus harness WebSearch. Optional opt-in: user cookies with GraphQL SearchTimeline.
3. **Hacker News**
   - Search (stories and comments, by date): Algolia `search` / `search_by_date` with `tags`, `numericFilters` URL-encoded.
   - Thread: Algolia `items/ID`, then Firebase item recursion.
   - Lists and live counts: Firebase `topstories`, `best`, `new`, `ask`, `show` + `item`.
4. **YouTube**
   - Search: HTML `ytInitialData` with `sp` date filter, client-side date sort, then `yt-dlp ytsearchN:`.
   - Transcript: innertube player (ANDROID, then IOS client) with timedtext `fmt=json3`, then yt-dlp `--write-auto-subs`.
   - Comments: yt-dlp `--write-comments` (innertube `next` later).
   - Channel latest: channel RSS.
5. **Bluesky** (new and high-value, the substitute for X search)
   - Search: `api.bsky.app/xrpc/app.bsky.feed.searchPosts` (`sort`, `since`, `until`, `author`, `lang`), then `public.api.bsky.app` (currently 403 for search).
   - Thread: `public.api.bsky.app/.../getPostThread`, then `api.bsky.app`.
   - Author feed and profile search: `public.api.bsky.app`.
6. **LinkedIn**
   - Post read: public post HTML JSON-LD (`SocialMediaPosting`), then `/embed/feed/update/URN`, then Jina Reader.
   - Jobs: `jobs-guest/jobs/api/seeMoreJobPostings/search` + `jobs-guest/jobs/api/jobPosting/ID`.
   - Discovery: harness WebSearch only. No profiles or companies.
7. **GitHub issues and PRs**: unauthenticated `search/issues` (10/min), then optional `GITHUB_TOKEN` / `gh`.
8. **Stack Exchange**: `/2.3/search/advanced` + answers (300/day keyless, optional free key).
9. **Hugging Face + arXiv**: HF `daily_papers`, `papers/search`, `models/X/discussions`, then arXiv Atom API (1 request per 3 s).
10. **Discourse (generic forum adapter)**: `{host}/search.json?q=... after:` + `/t/ID.json`.
11. **Substack**: `{pub}/api/v1/archive`, `/posts/{slug}`, `/post/{id}/comments`, then `{pub}/feed`.
12. **Lobsters**: `hottest.json`, `newest.json`, `/s/ID.json`, then HTML search.
13. **Web search and page read complements**: harness WebSearch, then Brave HTML (`tf=` freshness, low volume, optional `BRAVE_API_KEY`). Page read: harness WebFetch, then Jina Reader `r.jina.ai` (keyless, about 20 RPM).
14. **Lower priority**: Mastodon tag timelines (mastodon.social, hachyderm.io), Lemmy search, dev.to tag/top, Medium tag RSS, Product Hunt feed, Google Trends trending RSS, Wikimedia pageviews, App Store reviews RSS (rsrc parity).

**Skip:** reddit.com direct (.json/.rss/api), PullPush (explicitly refuses agents), Nitter, xcancel and X mirrors, DDG html/lite, Mojeek, Startpage, public SearXNG JSON, Wiby, hnrss.org (down, redundant), LinkedIn profile, company and oEmbed, Jina Search (needs a key), `yt-dlp ytsearchdate` (removed), YouTube `sp=CAI%3D` sort (no longer sorts).
