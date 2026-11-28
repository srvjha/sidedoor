# Reddit

Reddit's own API and old.reddit.com block anonymous datacenter clients. sidedoor uses:

| Capability | Routes (in order) |
|---|---|
| `reddit read` | Arctic Shift archive (post + full comment tree) -> Redlib mirrors (live). `--live` swaps the order. |
| `reddit search` with `--subreddit`/`--author` | Arctic Shift -> Redlib -> web index |
| `reddit search` global | Redlib mirror rotation -> web index (Brave; with `BRAVE_API_KEY` most reliable) |
| `reddit sub NAME` | Arctic Shift -> Redlib |
| `reddit comments Q --subreddit S` | Arctic Shift comment full-text search |
| `reddit user NAME` | Arctic Shift |

Notes:
- Archive items have `frozen: true` when the archive captured them within a day of posting. Their `score`/`comments` are from `captured_at`, not now.
- Arctic Shift full-text search is load-shed when busy (`rate_limited` attempt, then automatic Redlib fallback).
- Share links (`/r/x/s/CODE`) are resolved through Reddit's redirect.
- Redlib instances come from the public instance list; a failing instance is cooled down for 30 minutes. `SIDEDOOR_REDLIB=https://my.instance` adds your own.
