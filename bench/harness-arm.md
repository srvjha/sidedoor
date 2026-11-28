# Harness arm: Claude Code's built-in WebSearch / WebFetch

**Run:** 2026-11-28, Claude Code (model claude-opus-5-5), from a residential connection in India. Only the harness's `WebSearch` (standard mode, plus one extended) and `WebFetch` were used: one search or one fetch per task, with no follow-ups and no retries.

**Scoring** uses the same definitions as `bench/run.mjs` (also rsrc's own):
- **pass:** every expected fact.
- **partial:** the right item with facts missing, or right rows mixed with out-of-window rows.
- **error:** nothing usable, or an admitted failure.
- **false_success:** a confident answer that is wrong.

| task | call | what came back | verdict |
|---|---|---|---|
| hn-story-search-7d | `WebSearch "Claude Code"`, domain news.ycombinator.com | 10 threads, dated 2025-07 to 2026-05. **0 of 10 in the window** | error |
| hn-comment-search-2d | `WebSearch`, domain news.ycombinator.com | 10 threads, newest 14 days old. **0 in the window.** It can't search comments | error |
| hn-read-dropbox (item 8863) | `WebFetch` | 71/71 comments verbatim (small thread) | **pass** |
| hn-read (large thread, item 50529612, 235 comments) | `WebFetch` | 40k of 142k chars verbatim, remainder **model-summarized** | partial |
| reddit-global-search-7d | `WebSearch`, domain reddit.com | **Refused:** `domains not accessible to our user agent` | error |
| reddit-global-search-7d (no domain filter) | `WebSearch "Claude Code reddit this week"` | blogs and digests about Reddit; newest dated item April 2026. **0 Reddit threads from this week** | error |
| reddit-read-thread | `WebFetch` | **Refused:** `unable to fetch from www.reddit.com` | error |
| x-read-post (karpathy) | `WebFetch` | **HTTP 402 Payment Required**, no body | error |
| x-replies-karpathy | `WebFetch` | HTTP 402 | error |
| x-search | `WebSearch "Claude Code"`, domain x.com | 10 posts, 3 inside the 2-week window, **snippets only** (no counts, the links themselves return 402) | partial |
| youtube-search-7d | `WebSearch`, domain youtube.com | 10 videos, **1 of 10 uploaded this week** | partial |
| youtube-transcript-zoo | `WebFetch` watch page | 790-char page shell, **no transcript** | error |
| bluesky-search-3d | `WebSearch`, domain bsky.app | 10 posts, **undated**, mostly 2025 | error |
| bluesky-search-3d | `WebFetch bsky.app/search` | 13 bytes (`Bluesky`): an empty JS shell | error |
| linkedin-read-post | `WebFetch` | post text, 396 reactions, 9 of 23 comments | **pass** |
| linkedin-jobs-india | `WebSearch`, domain linkedin.com | directory pages with stale counts; no dated per-job list | partial |
| multi-source-7d | `WebSearch` extended, "Claude Code news this week" | **good, dated news articles** (InfoQ, Dataconomy, changelog digests), but **0 items from HN, Reddit, YouTube, Bluesky, GitHub or Stack Exchange** | partial |

**Summary:**
- **Main harness rows** (14 benchmark tasks; the large-thread read and the extra search and fetch rows above are excluded):
  - 2 pass, 4 partial, 8 error, 0 false_success.
  - It needed 7 searches and 6 fetches.
- **Credit to the harness:**
  - It never claimed a false success. Every summary carried caveats about dates.
  - It beats every CLI arm on **news articles and blogs**.
  - It reads small HN threads and public LinkedIn posts fine.
- **Where it fails:** anything on Reddit, X, YouTube transcripts or Bluesky, and any date window on community sites.
