# sidedoor vs rsrc: CLI bench

Run 2026-11-28T08:43:07.118Z, N=3 run(s) per arm, node v24.16.0. Verdict is the majority over runs (ties go to the worse). Cells show medians.

| arm | pass | partial | false_success | error | no command | median tokens (shared passes) | median latency (shared passes) |
|---|---|---|---|---|---|---|---|
| sidedoor | 23/24 | 0 | 0 | 1 | 0 | 1433 | 1.6s |
| rsrc | 9/24 | 5 | 0 | 3 | 7 | 3389 | 1.0s |

Shared passes (both arms pass): 9 task(s): hn-story-search-7d, hn-read-dropbox, hn-search-fixed-window, x-read-post, x-timeline, x-read-missing, youtube-transcript-long, linkedin-read-post, check-all.

| task | sidedoor | rsrc |
|---|---|---|
| hn-story-search-7d | **pass** · 10 items (10 in window) · 1433 tok · 0.7s | **pass** · 10 items (10 in window) · 6521 tok · 0.7s |
| hn-comment-search-2d | **pass** · 10 items (10 in window) · 2094 tok · 0.7s | unsupported |
| hn-read-dropbox | **pass** · 21 items · 3430 tok · 1.6s | **pass** · 51 items · 13663 tok · 0.8s |
| hn-search-fixed-window | **pass** · 10 items (10 in window) · 964 tok · 0.7s | **pass** · 10 items (10 in window) · 3389 tok · 0.6s |
| reddit-global-search-7d | **pass** · 7 items (7 in window) · 1544 tok · 0.9s | **error** · 0 items · 120 tok · 0.1s |
| reddit-subreddit-search | **pass** · 10 items (10 in window) · 3005 tok · 2.6s | **error** · 0 items · 121 tok · 0.1s |
| reddit-read-thread | **pass** · 21 items · 3451 tok · 1.8s | **partial** · 51 items · 12058 tok · 1.5s |
| x-read-post | **pass** · 1 items · 430 tok · 0.9s | **pass** · 1 items · 768 tok · 0.7s |
| x-replies-karpathy | **pass** · 35 items · 5908 tok · 1.6s | **partial** · 2 items · 630 tok · 1.5s |
| x-timeline | **pass** · 5 items · 2732 tok · 1.9s | **pass** · 6 items · 7832 tok · 4.7s |
| x-read-missing | **pass** · 0 items · 300 tok · 3.4s | **pass** · 0 items · 132 tok · 2.3s |
| x-search-anonymous | **error** · 0 items · 130 tok · 0.1s | **error** · 0 items · 170 tok · 3.3s |
| youtube-search-7d | **pass** · 10 items (10 in window) · 1529 tok · 0.8s | **partial** · 10 items (3 in window) · 6132 tok · 1.6s |
| youtube-transcript-zoo | **pass** · 1 items · 305 tok · 1.1s | **partial** · 1 items · 488 tok · 1.9s |
| youtube-transcript-long | **pass** · 1 items · 5998 tok · 1.6s | **pass** · 1 items · 9379 tok · 2.7s |
| youtube-read-missing | **pass** · 0 items · 222 tok · 1.7s | **partial** · 0 items · 121 tok · 1.0s |
| bluesky-search-3d | **pass** · 10 items (10 in window) · 1867 tok · 1.3s | unsupported |
| linkedin-read-post | **pass** · 10 items · 1135 tok · 1.1s | **pass** · 10 items · 1016 tok · 1.0s |
| linkedin-jobs-india | **pass** · 10 items (10 in window) · 988 tok · 1.0s | unsupported |
| multi-source-7d | **pass** · 15 items (15 in window) · 2955 tok · 1.2s | unsupported |
| github-issues-30d | **pass** · 10 items (10 in window) · 2720 tok · 0.4s | unsupported |
| arxiv-recent | **pass** · 5 items (5 in window) · 1542 tok · 0.3s | unsupported |
| lobsters-hottest | **pass** · 10 items · 1173 tok · 1.3s | unsupported |
| check-all | **pass** · 35 items · 1928 tok · 7.0s | **pass** · 6 items · 773 tok · 5.6s |

## Failure reasons

- **hn-comment-search-2d** / rsrc: rsrc has no command for this task
- **reddit-global-search-7d** / rsrc: config: ego-browser not found; install Ego Lite and keep it running
- **reddit-subreddit-search** / rsrc: config: ego-browser not found; install Ego Lite and keep it running
- **reddit-read-thread** / rsrc: truth
- **x-replies-karpathy** / rsrc: contains_id, min_items, error envelope (url_mismatch) with 2 items
- **x-timeline** / sidedoor: rate_limited: all routes failed (fxtwitter-timeline: not_found; syndication-profile: rate_limited). syndication-profile: syndication.twitter.com returned HTTP 429: Rate limit
- **x-search-anonymous** / sidedoor: auth_required: X search has no free anonymous route (FxTwitter search returns 503, mirrors are dead). It needs your own X session, which is opt-in.
- **x-search-anonymous** / rsrc: upstream_error: fxtwitter search: HTTP 503. Public X search is unavailable. For Google Chrome, run rsrc x connect. ego-browser is unavailable. To install Ego Lite on macOS, run
- **youtube-search-7d** / rsrc: window
- **youtube-transcript-zoo** / rsrc: text_includes_all
- **youtube-read-missing** / rsrc: partial (upstream_error)
- **bluesky-search-3d** / rsrc: rsrc has no command for this task
- **linkedin-jobs-india** / rsrc: rsrc has no command for this task
- **multi-source-7d** / rsrc: rsrc has no command for this task
- **github-issues-30d** / rsrc: rsrc has no command for this task
- **arxiv-recent** / rsrc: rsrc has no command for this task
- **lobsters-hottest** / rsrc: rsrc has no command for this task
