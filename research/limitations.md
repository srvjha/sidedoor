# rsrc (research-sources): limitations analysis

Subject: `rsrc` 0.1.0, https://github.com/SamuelZ12/research-sources at commit `e8d2b62` (2026-11-27). 212 stars, 8 forks, created 2026-11-20, one maintainer, 1 open PR, 0 issues.
Date of analysis: 2026-11-28. Machine: macOS arm64, Python 3.15.2, uv 0.12.5, yt-dlp 2026.11.23, deno 2.9.8, **no logins, no Ego Lite**.
Method: read the README, docs, skill files and source under `src/rsrc`; ran 24 `rsrc` probe commands plus 5 `--help` calls, plus a few direct `curl` probes of free endpoints that sidedoor could use. All paths below are relative to the repo root. Token figures are approximate (bytes/4).

Severity: **high** = breaks a common research question or misleads the agent; **med** = degrades quality, cost or speed; **low** = an edge case or polish.

---

## 0. Probe log (evidence referenced below)

| # | Command | Exit | Time | Bytes / ~tokens | Items | `raw` share | Result |
|---|---|---|---|---|---|---|---|
| P1 | `hn search "Claude Code" --since 2026-11-14 --sort date --limit 100` | 0 | 1.4 s | 312,912 / **78k** | 100 | 70% | OK. Most hits had 1 to 3 points. No minimum-points filter |
| P2 | `hn search "sidedoor research agent" --since 2026-11-01` | 1 | **20.1 s** | 477 | 0 | - | `network_error: hn.algolia.com timed out`. No retry. The next HN call worked |
| P3 | `x read <karpathy post>` | 0 | 0.8 s | 3,073 / 768 | 1 | 46% | OK |
| P4 | `x read 1886192184808149384 1234567890123456789` (nonexistent) | 1 | 5.2 s | 740 | 0 | - | `not_found` for both. 2 requests each, run one after the other |
| P5 | `x replies 1886192184808149383 --limit 30` | 1 | 2.3 s | 2,488 | 2 | 45% | **`url_mismatch`** after 2 items, on the README's own example post |
| P6 | `x thread 1886192184808149383` | 0 | 1.5 s | 3,108 | 1 | 45% | "FxTwitter shows no self-thread" (correct: a standalone post) |
| P7 | `hn read 41002195 --comments 1000` (3,859-comment thread) | 0 | 4.1 s | **1,026,652 / 257k** | 1001 | 54% | 1000 of 3767 comments. One JSON line. Depth up to 14 |
| P8 | `hn read 50634426` (default 50) | 0 | 1.0 s | 66,129 / 16.5k | 51 | 53% | 50 of 109 |
| P9 | `reddit read <r/ClaudeAI post 1y7g2gi from today>` | 0 | 2.2 s | 5,290 | 2 | 40% | Arctic Shift. Captured **20 s after posting**, so score=1 and comments=1 are frozen |
| P10 | `reddit read 1641krf` | 0 | 2.1 s | 22,652 | 23 | 51% | Snapshot is **480 days old** |
| P11 | `reddit read https://www.reddit.com/r/ClaudeAI/s/...` | 2 | 0.1 s | 351 | 0 | - | `usage`: share links need Ego Lite |
| P12 | `reddit read 1641krf --sort new` | 2 | 0.1 s | 298 | 0 | - | `usage`: Arctic Shift supports only `--sort top` |
| P13 | `linkedin read <activity:7204256477832753153>` | 0 | 1.1 s | 4,063 | 10 | 18% | OK, but **9 of 23 comments** |
| P14 | `linkedin read https://www.linkedin.com/pulse/...` | 2 | 0.1 s | 314 | 0 | - | `usage`: posts only |
| P15 | `linkedin read https://www.linkedin.com/in/satyanadella/` | 2 | 0.1 s | 314 | 0 | - | `usage`: no profiles |
| P16 | `appstore search "Claude"` | 0 | 1.0 s | 4,302 | 9 | 30% | OK |
| P17 | `appstore read "ChatGPT"` | 2 | 1.6 s | 17,826 / 4.5k | 39 | 30% | **`usage`: "No unique name match"** with 39 candidates, even for an exact, famous name |
| P18 | `appstore read 6473753684 --limit 200` | 0 | 4.5 s | 128,905 / 32k | 201 | 11% | 7 requests. Newest review 2026-11-26, so a **2-day lag** |
| P19 | `youtube search "Claude Code tutorial" --limit 20` | 0 | 1.9 s | 49,483 / 12k | 20 | **83%** | Every date ends in "-28" (inferred from "N months ago"). 5 of 20 from the last 2 weeks |
| P20 | `youtube read jNQXAC9IVRw` ("Me at the zoo") | 0 | 2.1 s | 1,919 | 1 | 66% | **No transcript: `unknown_original_language`**, though the video has speech |
| P21 | `youtube read ntDIxaeo3Wg` | 0 | 2.7 s | 31,014 / 7.7k | 1 | 12% | `partial`: 5,000 of 8,336 words |
| P22 | `youtube read TAKDIvvUdc4 --words 40000` | 0 | 3.1 s | 124,692 / 31k | 1 | 1% | 22,500 words in one `text` field |
| P23 | `x timeline karpathy --limit 20` | 0 | 6.0 s | 63,775 / 16k | 21 | 57% | Works. `claudeai` failed earlier in this session with a FxTwitter 404 |
| P24 | `check` | 0 | 5.4 s | 3,093 | 6 | - | **All "ok", including reddit**, while `reddit search` is unusable (no Ego Lite) |
| Earlier | `x search "Claude Code" --since ...` | 1 | - | - | 0 | - | `upstream_error` (FxTwitter search returns 503, down since 2026-11-19) |
| Earlier | `x timeline claudeai --limit 20` | 1 | 12 s | - | 0 | - | `upstream_error` (FxTwitter 404 on a real account) |
| Earlier | `reddit search ...` | 2 | - | - | 0 | - | `config: ego-browser not found; install Ego Lite` |
| Earlier | `x replies 2121970726953750649 --limit 30` | 1 | - | - | 1 | - | 1 of 7 replies, then `url_mismatch` |
| Earlier | `youtube search "Claude Code"` | 0 | - | - | 10 | - | Only 3 of 10 from the last 2 weeks |

Direct probes of free endpoints (not rsrc; these show what sidedoor can reach with plain HTTP from the same IP):

| Endpoint | Status | Time | Note |
|---|---|---|---|
| `hn.algolia.com/api/v1/search_by_date?tags=comment&query=...` | 200 | 0.59 s | **HN comment search works.** rsrc does not expose it |
| `hn.algolia.com/api/v1/search?numericFilters=num_comments>2500` | 200 | <1 s | Numeric filters (points, comments) work. rsrc does not expose them |
| `www.reddit.com/.../new.json`, `/search.json`, `api.reddit.com`, `.rss` | **403** | 0.1-0.4 s | Reddit blocks anonymous JSON and RSS from this IP |
| `arctic-shift.photon-reddit.com/api/posts/search?subreddit=ClaudeAI&sort=desc` | 200 | 1.6 s | Listing works, and ingest lag is about 6 to 30 s |
| Arctic Shift `posts/search?query=` / `title=` / `comments/search?body=` | 422 | 0.6 s | "Timeout. Maybe slow down a bit" (full-text search is load-shed) |
| `api.bsky.app/xrpc/app.bsky.feed.searchPosts` | 200 | 0.9 s | Bluesky search works without auth (`public.api.bsky.app` returns 403 for search) |
| `lobste.rs/search.json`, `/hottest.json` | 200 | 1.1-1.2 s | Works |
| `api.stackexchange.com/2.3/search/advanced` | 200 | 0.4 s | Works without a key (300 requests a day) |
| `mastodon.social/api/v1/timelines/tag/...` | 200 | 0.4 s | Hashtag timelines work. Status search without auth returns nothing |
| `api.github.com/search/issues` | 200 | 0.7 s | Works without auth (10 requests a minute) |
| `dev.to/api/articles?tag=` | 200 | 0.5 s | Works |
| `cdn.syndication.twimg.com/tweet-result` | 200 | 0.6 s | X single-post fallback works |
| `api.fxtwitter.com/2/search` | **503** | 0.4 s | Confirms the X search outage |
| `html.duckduckgo.com/html/?q=...site:reddit.com` | 200 | 0.8 s | A free web-search fallback for "find threads" |

---

## 1. Coverage

| # | Limitation | Evidence | Sev | How sidedoor beats it (free) |
|---|---|---|---|---|
| C1 | **No anonymous Reddit search.** Search needs Ego Lite, a macOS-only third-party browser. Without it, `reddit search` exits 2 `config` | `src/rsrc/channels/reddit.py:452` (runs `ego-browser nodejs`); earlier probe; README.md:44 | high | Combine (a) Arctic Shift `posts/search` by subreddit, author and date (works, P-direct), (b) DuckDuckGo HTML or other free web search with `site:reddit.com` plus date words to find threads, (c) optional PullPush. Make a logged-in browser route opt-in only |
| C2 | **No working X search without a login.** It depends only on FxTwitter `/2/search`, which has returned 503 since 2026-11-19 | `docs/sources.md:119`, `src/rsrc/channels/x/fx.py:23,320`; direct probe 503 | high | Offer several free fallbacks: Nitter-style instances (health-checked), DuckDuckGo or Bing `site:x.com` queries verified with syndication reads, and Bluesky and Mastodon as substitute "social" sources. Keep the cookie or browser route opt-in |
| C3 | **No HN comment search**, only stories (`tags=story`). Algolia supports `tags=comment` for free | `skills/research-sources/references/hn.md` ("returns stories only"); `src/rsrc/channels/hn.py:33-39`; direct probe 200 | high | Add `hn search --type comment|story|all`, and `--min-points` / `--min-comments` through `numericFilters` |
| C4 | **Removed or absent sources**: Bluesky, GitHub, Product Hunt, Polymarket and Ashby were removed on 2026-11-27 ("web search covers it", 1 to 5 uses each). Never present: Lobsters, Stack Overflow, Mastodon, Dev.to, Hashnode, Medium, Substack, Google Play reviews, arXiv, Discourse forums, GitHub Discussions, TikTok, Instagram, Threads, web search | Commits `e09204a`, `195a04b`, `eed7f6b`, `8d2ed61`; README.md:67-69 | high | Ship these as cheap JSON adapters (all reachable, see direct probes): Bluesky `searchPosts`, Lobsters `.json`, Stack Exchange API, Mastodon tag timelines, GitHub search (no auth), Dev.to API, arXiv API, Google Play scrape, generic Discourse `/search.json`. Being multi-source is the differentiator rsrc gave up |
| C5 | **No web search** at all. "Not a web search. Pair it with one" | README.md:68 | med | Add a free `web` channel: DuckDuckGo HTML or Lite, Mojeek, Marginalia, and optionally SearXNG, with `site:` helpers for each channel |
| C6 | **LinkedIn: one public post only.** No search, profiles, company pages or `/pulse/` articles | `src/rsrc/channels/linkedin.py:26-27` (regex accepts only `/posts/` and `/feed/update/`); P14, P15 | med | Read `/pulse/` articles and public company pages (JSON-LD), and find posts through `site:linkedin.com/posts` web search |
| C7 | **LinkedIn comments are capped by the public page** (9 of 23 returned) | P13 note | low | Note it, and pair with the embed endpoint. Cannot fully fix without a login, so keep that route opt-in |
| C8 | **No X author lookup or profile search**, and `timeline` only covers the newest posts (≤200). There is no "posts by X in a date range" without search | `src/rsrc/channels/x/fx.py:37` (`TIMELINE_MAX = 200`); `references/x.md` | med | Syndication timeline embed and web-search `from:` fallbacks |
| C9 | **YouTube: no comments, no channel feed, no playlist read**, though the comment count is reported | P21 (`engagement.comments: 766`, no comments); `src/rsrc/channels/youtube.py:85-91` | med | YouTube comments through yt-dlp `--write-comments` (capped) or the InnerTube `next` endpoint. Channel uploads through the channel RSS feed (`feeds/videos.xml`, which gave a 503 once, so add a fallback) |
| C10 | **App Store only, with no Google Play** | README.md:48 | med | Add Google Play reviews (public `batchexecute` endpoint or an HTML scrape) |
| C11 | **No "read any URL" dispatcher.** The agent must choose the channel and action for each URL | `src/rsrc/cli.py:20` (separate channels) | med | `sidedoor read <any URL>` detects the host and routes it, with a readability-to-Markdown fallback for unknown hosts |

## 2. Reliability

| # | Limitation | Evidence | Sev | How sidedoor beats it |
|---|---|---|---|---|
| R1 | **`x replies` is broken on most real conversations.** It raises `url_mismatch` on the first nested reply, because FxTwitter's conversation feed includes replies to replies | `src/rsrc/channels/x/fx.py:247-249`; P5 (README's own karpathy post); earlier probe (1 of 7); open PR #1 ("fails ... on most posts", by JYunth, 2026-11-28). Contradicts `docs/comparisons.md` "pass 6 of 6" | high | Build the reply tree and keep nested replies with `depth` and `parent_id`, without treating them as a mismatch. Validate only the root ID |
| R2 | **FxTwitter is a single point of failure** for every anonymous X command (search, read, thread, replies, timeline). The skill says a FxTwitter stop "ends all `rsrc x`" | `references/x.md` and SKILL.md "Stop scope"; `src/rsrc/channels/x/fx.py:19` | high | Use several independent backends per action: syndication (`cdn.syndication.twimg.com`, P-direct 200), `publish.twitter.com/oembed`, vxtwitter or fixupx APIs, and Nitter instances. Apply per-backend circuit breakers rather than a channel-wide stop |
| R3 | **FxTwitter timeline gives a 404 for real accounts about 2 times in 3** (by the code's own comment). The command cannot tell a missing account from a flaky one | `src/rsrc/channels/x/fx.py:269-273`; earlier `claudeai` failure after 12 s; P23 works for karpathy | high | Fall back to the syndication timeline profile embed, retry with jitter, and confirm the account through another route before saying `not_found` |
| R4 | **Any yt-dlp warning becomes a hard failure.** A warning ends the metadata run and turns every read into `incomplete_metadata` or `upstream_error`. An outdated yt-dlp broke YouTube in this session | `src/rsrc/channels/youtube.py:333-345,417-425` | high | Classify warnings (only challenge or format failures are fatal). Check the yt-dlp version at runtime and suggest an upgrade. Better: call InnerTube `/player` and timedtext directly, so no subprocess is needed for captions |
| R5 | **No retries on network timeouts.** HN timed out once at 20 s with no retry; the next call worked | P2; `src/rsrc/http.py:15` (`TIMEOUT_S = 20`), `http.py:246-251` | med | Retry idempotent GETs with backoff, using a shorter per-try timeout (about 8 s) and a total deadline |
| R6 | **`check` reports reddit "ok" when Reddit search cannot work**, because it falls back to an archive read | P24; `docs/sources.md:115` | med | Report each capability ("reddit.search: unavailable (no browser)", "reddit.read: archive") |
| R7 | **Brittle, hard-coded X internals**: a public web bearer token, 4 SearchTimeline query IDs, a `FEATURES` flag block, and `timeline_ops.json` | `src/rsrc/channels/x/search.py:20-26`; `src/rsrc/channels/x/timeline_ops.json` | med | For the opt-in logged-in route, discover query IDs from X's main JS bundle at runtime and cache them with a TTL |
| R8 | **Reddit through Ego scrapes the DOM** (`reddit_page.js`), stops after 4 scrolls and waits up to 120 s. The skill warns "markup may have changed ... will not fix itself" | `src/rsrc/channels/reddit.py:33-34,144`; `references/reddit.md` | med | Prefer structured sources (Arctic Shift JSON, `.json` endpoints when not blocked). Use the browser only as an opt-in last resort |
| R9 | **Arctic Shift has no uptime promise and sheds load**: full-text search returned 422 "Timeout. Maybe slow down a bit" | `docs/sources.md:137`; direct probes | med | Health-check first and fall back (PullPush, web search). Cache successful reads |
| R10 | **App Store name resolution fails on exact names** ("ChatGPT" gives `usage` with 39 candidates, 17 KB) | P17 | med | Auto-pick an exact, case-insensitive title match from the top developer (or the highest rating count), and list the alternatives in `notes` |
| R11 | **YouTube transcript false negative**: a video with speech returns `unknown_original_language` when YouTube does not state a language | P20; `src/rsrc/channels/youtube_original.py:97` | med | Fall back to the auto `*-orig` track or the first ASR track, and label the language as uncertain instead of returning nothing |
| R12 | **All unexpected exceptions become `upstream_error "internal error: TypeName"`.** The skill tells agents to "rerun once" on that code, so bugs look like outages | `src/rsrc/cli.py:80-82`; SKILL.md error table | low | Add a separate `internal_error` code with a bug-report hint, and do not retry it |
| R13 | **Missing-post reads are slow**: FxTwitter is tried up to 3 times plus syndication, and multi-ID reads run one after the other with 1 s spacing (5.2 s for 2 missing IDs) | `src/rsrc/channels/x/fx.py:22,329`; `src/rsrc/channels/x/__init__.py:254-259`; P4 | low | Query backends in parallel with bounded concurrency across IDs |

## 3. Freshness and time filtering

| # | Limitation | Evidence | Sev | How sidedoor beats it |
|---|---|---|---|---|
| F1 | **YouTube search has no date filter or sort**, and dates are inferred ("N months ago" becomes the same day of the month) | `references/youtube.md` ("no date filter"); `youtube.py:85-86`; P19 (all dates "-28"); earlier probe 3 of 10 recent | high | Use the InnerTube search `sp` filters (upload date: hour, today, week, month, year; sort by date) or yt-dlp `ytsearchdate:`. Report exact dates from a cheap batch metadata call |
| F2 | **Reddit archive engagement is frozen at capture time**: a post captured 20 s after creation keeps score 1 forever. Old threads show stale snapshots (480 days) | P9, P10; `references/reddit.md` "An archive answer is a snapshot" | high | Re-fetch the current score from a live public source when one is available. Otherwise show `captured_at` on each item and down-rank stale snapshots |
| F3 | **No per-source date filters on several channels**: none on YouTube; X timeline has no `--since`; App Store reviews have no `--since`; reddit read has none | `--help` output; `x/__init__.py:105-106`; `appstore.py:33-40` | med | One `--since/--until` contract across all channels, applied at the server where possible and on the client otherwise, with a count of what was dropped |
| F4 | **App Store reviews lag 1 to 2 days**, and completeness is unknown | P18 (newest is 2 days old); `docs/sources.md:103` | low | Combine both Apple feeds and report the lag per item |
| F5 | **No "since last run" mode**, because there is no state or cache | README.md:67 | med | A local SQLite cache with `--new-since-last` for monitoring |

## 4. Depth and completeness

| # | Limitation | Evidence | Sev | How sidedoor beats it |
|---|---|---|---|---|
| D1 | **Hard caps**: HN search ≤100 (no pagination), HN comments ≤1000, Reddit comments ≤200 (archive tree 200), Reddit search ≤100, `--with-comments` ≤5 threads × 3 comments, YouTube search ≤20, transcript ≤40,000 words, X timeline ≤200, X `--max-requests` 25 (timeline 1 to 5), LinkedIn 1 request | `hn.py:20-21`; `reddit.py:46-47,82`; `reddit_archive.py:16`; `youtube.py:49-51`; `fx.py:37`; `x/__init__.py:84,103`; `linkedin.py:200` | med | Use cursor pagination (`--page-token` / `next` in the envelope) instead of fixed caps, with sensible defaults |
| D2 | **No pagination cursor in the output**, so an agent cannot "get more" | `envelope.py:33-50` (no `next` field); hn.md "does not say when more matched" | med | Return `meta.next` (an opaque cursor) and `meta.total_estimate` (Algolia `nbHits`) |
| D3 | **HN comments come in posting order, not HN's ranked order**, and Algolia trees can omit branches | `references/hn.md` | med | Rank from HN's Firebase `kids` order (which is HN's ranked order), or score by subtree size. Fill gaps from Firebase |
| D4 | **X threads can be cut short without warning** (FxTwitter), and the workaround is manual (`x replies` on the last post, which is itself broken, R1) | `references/x.md` "One self-thread"; `fx.py:211` | med | Walk the thread by following same-author replies through conversation pages. Flag a cut when the counters disagree |
| D5 | **Reddit search returns snippets, not bodies**; `--with-comments` gives at most 3 top-level comments | `references/reddit.md` "Search" | low | Optional body and top-comment hydration with a token budget |
| D6 | **The archive backend accepts only `--sort top`**; share links (`/s/`) need Ego | P11, P12 | low | Resolve `/s/` links with one redirect HEAD (rsrc does this only on the Ego path), and sort on the client |
| D7 | **No media understanding**: X video transcription depends on `vidscribe` (Apple Silicon only, experimental, "not tested live") | `docs/sources.md:109`; `youtube.py:48` (MLX Qwen3-ASR) | low | Optional whisper.cpp or transformers.js on any OS. Expose media URLs plainly |

## 5. Setup and install

| # | Limitation | Evidence | Sev | How sidedoor beats it |
|---|---|---|---|---|
| S1 | **Python 3.11+ and uv required**, installed from git (`uv tool install git+...`). Not on PyPI | README.md:22-26; `pyproject.toml` | med | `npx sidedoor` with no install, and an npm package with no native dependencies. Node is already present wherever `npx skills add` works |
| S2 | **External binaries**: `yt-dlp` (with `yt-dlp-ejs`) and `deno ≥2.3` for YouTube. Homebrew is assumed | README.md:46,50; `docs/sources.md:103,107` | high | A pure-HTTP YouTube client (InnerTube search, `/player`, timedtext captions). Use yt-dlp only as an optional fallback |
| S3 | **Ego Lite** (a proprietary third-party browser app) is needed for Reddit search, share links, live threads and one X backend | README.md:44; `x/browser.py:41,46,66` | high | No browser dependency for core features. An optional Playwright or CDP route behind explicit consent |
| S4 | **The skill is installed separately** (`npx skills add`) from the CLI (uv), so there are two install steps and two ecosystems | README.md:31-37 | low | One npm package that ships the CLI, the skill files and an MCP server |
| S5 | **X logged-in setup is complex**: a cookie pair in `~/.config/rsrc/x.env` with `chmod`, Ego Lite, or a dedicated Chrome profile through CDP ("experimental", "X can refuse a first sign-in") | `x/auth.py:15-16`; `docs/x-session.md`; `references/x.md` | med | One guided `sidedoor login x` with a consent prompt, scoped storage and clear revocation |

## 6. Agent UX and token cost

| # | Limitation | Evidence | Sev | How sidedoor beats it |
|---|---|---|---|---|
| A1 | **Huge single-line JSON outputs.** `hn read --comments 1000` returns 1.03 MB (about 257k tokens, more than most context windows). `hn search --limit 100` returns 313 KB (about 78k tokens). App Store 200 reviews return 129 KB. A 2-hour transcript returns 125 KB | P7, P1, P18, P22 | high | Use a token budget flag (`--max-tokens`) that trims on the server, defaults sized for agents (about 4 to 8k tokens), and summaries plus a "more" cursor |
| A2 | **`raw` bloat duplicates the item.** It is 40 to 83% of bytes (YouTube search 83%, HN search 70%). HN `raw` repeats `_highlightResult`, `_tags`, `children` and the same text | P1, P7, P19 (`raw_bytes` column); `envelope.py:7` (raw always present) | high | `raw` off by default (`--raw` opts in), plus `--fields` projection |
| A3 | **JSON is the only output format** ("There is no other output format"), with no Markdown, JSONL or compact table | `docs/output.md:3`; `cli.py:51-63` | high | `--format md` (cite-ready Markdown with numbered sources), `jsonl` for streaming, `compact` (title, url, date, score, 1-line snippet) |
| A4 | **No multi-source fan-out, merge, dedup or ranking** (by design). "For 'A vs B', search each side" | README.md:67; SKILL.md "No command searches several sites at once" | high | `sidedoor search "topic" --sources hn,reddit,bsky,yt,web --since 14d`, run in parallel, with URL and canonical dedup, simple ranking (recency × engagement), per-source quotas and per-source error isolation |
| A5 | **No caching**, so every command refetches. This wastes requests on accounts with rate limits and adds latency on repeats | README.md:67 | med | A disk cache with a TTL for each source (posts 10 min, threads 2 min, transcripts forever) and `--fresh` to bypass it |
| A6 | **No citation helper**: the agent must build cite strings itself. Only YouTube gets a timestamp hint | SKILL.md "Cite only URLs this tool returned"; `references/youtube.md` | med | Each item gets a `cite` field (Markdown link with author and date). Transcript lines carry deep links |
| A7 | **Skill instructions are long**: SKILL.md plus 6 references come to 28.9 KB (about 7k tokens), with many error-handling rules ("stop scope", per-channel quirks) the agent must follow by hand | `wc -c skills/research-sources/**` | med | Put the policy in the tool (auto-stop, auto-fallback, `retryable: bool`, `next_action` hints in errors), so the skill stays small (≤2k tokens) |
| A8 | **Error policy is pushed to the agent**: "rerun once", "stop that channel for the session", "try the other backend". There is no `retryable` flag or `retry_after` | SKILL.md "Act on the result" | med | Machine-readable `error.retryable`, `retry_after_s`, `suggested_command` |
| A9 | **Inconsistent engagement keys**: HN uses `points/comments`, X `likes/reposts/...`, LinkedIn `reactions`, App Store `rating(s)`, YouTube `views/likes` | P1, P3, P13, P21 | low | Normalized `score` and `comments` plus the native fields |
| A10 | **No MCP server**: CLI and skill only | Repo tree | med | Ship an MCP server and a CLI from the same core |
| A11 | **Transcript is one huge `text` blob**; chapters sit in `raw` but are not used to split it | P22; `youtube.py:57` (`chapters` in RECORD) | low | Chunk the transcript by chapter, with `--chapter N` or `--range 10:00-20:00` |

## 7. Platform

| # | Limitation | Evidence | Sev | How sidedoor beats it |
|---|---|---|---|---|
| P-1 | **Live sources tested on macOS only** | README.md:71 | med | CI live smoke tests on Linux, macOS and Windows (nightly, low volume) |
| P-2 | **Ego Lite routes are macOS-only** ("the Ego Lite X backend currently supports macOS"; `open -a 'ego lite'`) | `x/browser.py:46,66`; `x/__init__.py:174` | high | No OS-specific browser. A cross-platform Playwright route for opt-in sessions |
| P-3 | **Chrome discovery is Mac- and Windows-first** (`/Applications/Google Chrome.app`), with Linux only through `which google-chrome` (no Chromium, Brave or Edge) | `x/connection.py:26-33` | low | Detect all Chromium-family browsers on every OS |
| P-4 | **Local ASR is Apple Silicon only** (vidscribe with MLX) | `docs/sources.md:109`; `youtube.py:48` | low | whisper.cpp or WASM, cross-platform |
| P-5 | **A macOS user-agent is hard-coded** for X and Reddit requests | `x/search.py:24`; `reddit.py:38` | low | Use a UA that matches the platform, or rotate realistic UAs for each request family |
| P-6 | **Proxy env vars are not passed to yt-dlp** (`PASSED_ENV` excludes `HTTPS_PROXY`), so it depends on OS proxy discovery | `youtube.py:32-34` | low | Respect `HTTP(S)_PROXY` and `NO_PROXY` everywhere |

## 8. Maintainability and project risk

| # | Limitation | Evidence | Sev | How sidedoor beats it |
|---|---|---|---|---|
| M1 | **Single maintainer, 8 days old, very fast churn**: about 100 commits from 2026-11-20 to 2026-11-27, with 5 channels removed in one day. Breaking changes (`feat!`) land on `main` with no releases or tags (version still 0.1.0) | `gh api .../commits`; `pyproject.toml` | med | Semver releases, a changelog, deprecations instead of hard removals |
| M2 | **Removal rationale is "web search covers it"**, judged by the author's own usage counts (for example "1 and 5 uses across both Macs' agent sessions" for Bluesky and Product Hunt) | Commits `eed7f6b`, `195a04b`, `e09204a`, `8d2ed61` | med | Market breadth. A cheap adapter costs little when the core does fan-out and the agent pays nothing unless it selects the source |
| M3 | **Self-run benchmarks**: the author chose the tasks, wrote the judge and ran the tests. One machine and one network. The comparison claims "X replies pass 6 of 6", but PR #1 and P5 show it failing | `docs/comparisons.md` §4 Limits; P5; PR #1 | med | A public, reproducible eval harness (fixtures plus scheduled live runs) with published raw results |
| M4 | **Offline-only CI**: tests replay fixtures and a guard blocks the network, so upstream breakage (FxTwitter search, yt-dlp warnings, Reddit markup) is found only by users | `CONTRIBUTING.md` "Tests stay offline"; 682 tests across 32 files | med | Nightly canary probes of each backend, and a public status page or JSON that the CLI reads to skip dead backends |
| M5 | **Large, defensive codebase for 6 sources**: about 7.2k lines of Python plus 6 JS page scripts, many string-matched error markers ("whoa there, pardner", "confirm your age") | `reddit.py:56-57`; `youtube.py:63-66`; `wc -l` | low | A small adapter interface (search, read, thread) with shared HTTP, retry and parse helpers. Use JSON APIs over DOM scraping |
| M6 | **Terms and ethics risk is pushed to the user**: Reddit and X routes act as the user's own account through a browser | README.md:70; `references/reddit.md` ("act as the Reddit account signed in") | med | Anonymous by default. Logged-in routes need explicit per-source consent, with rate budgets enforced in the tool |

---

## Top 15 gaps to win on (prioritized)

| Rank | Gap | rsrc today | sidedoor plan (free, simple HTTP) | Effort |
|---|---|---|---|---|
| 1 | Multi-source fan-out with merge, dedup and ranking | None, by design (A4) | `sidedoor search TOPIC --sources ... --since`, run in parallel with per-source quotas | M |
| 2 | Anonymous Reddit search | Needs Ego Lite on macOS (C1) | Arctic Shift listing plus web `site:reddit.com` plus PullPush, with a health-checked chain | M |
| 3 | Anonymous X search | Dead since 2026-11-19 (C2) | Web `site:x.com` search verified with syndication reads, Nitter fallback, health checks | M |
| 4 | Token-budgeted output | Up to 1 MB / 257k tokens per call (A1) | `--max-tokens`, defaults sized for agents, a cursor for more | S |
| 5 | Markdown and compact output, `raw` off by default | JSON only, 40-83% `raw` (A2, A3) | `--format md|compact|jsonl`, `--raw`, `--fields` | S |
| 6 | X replies that work | `url_mismatch` on most posts (R1) | Reply tree with depth, validating only the root | S |
| 7 | No-binary YouTube with date filters | yt-dlp plus deno; no date filter; inferred dates (S2, F1, R4) | InnerTube search `sp` filters, `/player` plus timedtext captions | M |
| 8 | Bring back and extend the missing sources | Bluesky, GH, PH and others removed; Lobsters and SO never present (C4) | Bluesky, Lobsters, Stack Exchange, Mastodon tags, GitHub, Dev.to, arXiv, Google Play | M |
| 9 | HN comment search and quality filters | Stories only, no `min-points` (C3) | Algolia `tags=comment`, `numericFilters` | S |
| 10 | Redundant X read backends | FxTwitter is a single point of failure (R2, R3) | Syndication, oEmbed, vx/fixup, parallel with circuit breakers | S |
| 11 | Caching plus "new since last run" | No cache (A5, F5) | SQLite cache with a TTL per source, `--fresh` | S |
| 12 | `npx` install with no Python or uv | uv plus git install plus brew binaries (S1, S3) | A pure npm package with a CLI, MCP server and skill | S |
| 13 | Errors the machine can act on, and a small skill | ~7k-token skill with manual retry and stop rules (A7, A8, R12) | `retryable`, `retry_after_s`, `suggested_command`, auto-fallback | S |
| 14 | Honest capability checks and freshness labels | `check` says reddit ok; frozen archive scores (R6, F2) | Status per capability, `captured_at` on each item, live score refresh | S |
| 15 | Cross-platform and opt-in logged-in routes | macOS-only Ego routes, user account by default (P-2, M6) | Linux, macOS and Windows CI. A consent-gated Playwright route with per-source rate budgets | M |
