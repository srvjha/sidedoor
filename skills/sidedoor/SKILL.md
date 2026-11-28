---
name: sidedoor
description: Read and search community sites that WebSearch/WebFetch cannot reach or date-filter - Reddit (global search, threads), X/Twitter (posts, nested replies, timelines), Hacker News (story AND comment search), YouTube (this-week search, transcripts, comments), Bluesky search, LinkedIn posts and jobs, GitHub issues, Stack Exchange, Lobsters, Discourse forums, Substack, Hugging Face papers, arXiv, Mastodon. Use for "what are people saying about X", recent discussions in a date window, reading a thread/post/video by URL, or multi-source research. Free, no keys required.
---

# sidedoor

`sidedoor` is a CLI that prints one JSON envelope per call. Run it with Bash:
`sidedoor ...`. Installing the plugin puts `sidedoor` on PATH. If the command isn't found, run `node "${CLAUDE_PLUGIN_ROOT}/bin/sidedoor.js" ...`. If that path doesn't exist either (the skill was copied without the plugin), ask the user to install it: `/plugin install sidedoor --marketplace srvjha/sidedoor` or `npm i -g https://github.com/srvjha/sidedoor/tarball/main`.

**Query tip:** wrap multi-word names in double quotes inside the query, for example `sidedoor hn search '"Claude Code"' --type comment --since 2d`. Without the quotes, HN, Reddit and Bluesky match the words separately and return loosely related results.

## When to use which command

| Need | Command |
|---|---|
| What's being said about a topic, across sites, recently | `sidedoor search "QUERY" --since 7d` (default sources: reddit, hn, youtube, bluesky, github, stackexchange; `--sources all` or a list) |
| Read any URL (Reddit, X, HN, YouTube, Bluesky, LinkedIn, GitHub, SE, Lobsters, Substack, arXiv, Mastodon, Discourse, other pages) | `sidedoor read URL` |
| Reddit search (global or `--subreddit S`) | `sidedoor reddit search "Q" --since 7d` |
| Reddit thread + comment tree | `sidedoor reddit read URL --comments 40` (`--live` for current scores) |
| X post / replies / author's thread / timeline | `sidedoor x read URL`, `x replies URL --limit 50`, `x thread URL`, `x timeline HANDLE` |
| X keyword search | Not available anonymously. Use `sidedoor bluesky search "Q"` (and `hn`, `reddit`) instead. |
| HN stories or **comments** in a window | `sidedoor hn search "Q" --type story\|comment\|all --since 2d --sort date` |
| HN thread | `sidedoor hn read ID\|URL --comments 40 --depth 4` |
| YouTube videos uploaded recently | `sidedoor youtube search "Q" --since 7d` |
| YouTube transcript / comments | `sidedoor youtube read URL` (timestamped text), `youtube comments URL` |
| Bluesky search (the free X-search substitute) | `sidedoor bluesky search "Q" --since 3d [--author h] [--sort top]` |
| LinkedIn post / jobs | `sidedoor linkedin read URL`, `linkedin jobs "ai engineer" --location India --since 7d` (no post search exists: find post URLs via web search) |
| GitHub issues/PRs, Stack Overflow, Lobsters, Discourse, Substack, HF papers, arXiv, Mastodon tags | `sidedoor <source> search ...` - run `sidedoor <source>` to list its commands |
| Which routes work right now | `sidedoor check [source]` |

Prefer one targeted source command over `search --sources all` when the site is known.

## Reading the envelope

`{"ok", "error": {"code","message","hint","suggested_command"} | null, "items": [...], "meta": {"source","backend","attempts","notes","truncated","next","sources"?,"partial"?}}`

- Items carry `source, kind, id, url, title, text, author, created_at, date_precision, score, comments, depth, parent_id`. Cite `url`.
- `created_at` with `date_precision: "approx"` (YouTube "3 days ago") is not exact; say so if it matters.
- Reddit items with `frozen: true` have archive scores captured near posting time; `captured_at` says when. Do not quote them as current. Use `--live` for current scores.
- **Always read `meta.notes`**: they report dropped out-of-window items, client-side filtering, partial comment coverage, fallbacks.
- `meta.truncated: true` means the output budget was hit; pass `--cursor <meta.next>` to continue. Shrink output with `--fields id,url,title,created_at`, `--text-cap 300`, `--limit`, `--comments`, `--depth`, or `--max-chars`.
- Multi-source `search`: `meta.sources.<name>` gives each source's ok/count/error. Report sources that failed rather than implying full coverage.

## Error rules (honesty)

Exit codes: `0` items returned, `66` ran fine but nothing matched, `1` runtime error, `2` usage/config error.

- Never present an error or empty result as an answer. Say what failed, using `error.code`.
- `ok: false` with items and `meta.partial: true` means partial results: use them, and say they are partial.
- `not_found`: every route agreed the thing does not exist. `mismatch`: upstream returned a different object; do not use it.
- `rate_limited`: do not retry in a loop. Wait (`retry_after_s`), or use another source. sidedoor already rotates routes and cools down hosts.
- `blocked` (login wall, CAPTCHA, bot check), `upstream_error`, `network_error`, `timeout`: try `suggested_command` if present, else another source, else report it.
- `auth_required` (for example X search): follow the hint (use Bluesky/HN/Reddit). **Do not enable a login to get around it** (see below).
- `usage`: fix the command (`sidedoor <source>` prints valid commands).

## Logged-in routes: ASK FIRST, NEVER ENABLE YOURSELF

Logged-in routes (currently only `sidedoor login x`, which searches X with the user's own browser cookies) are **off by default** and carry real risk: they may break the site's Terms of Service, and the account can be rate-limited, locked or suspended.

- **Never run `sidedoor login ...`, pass `--i-accept-the-risk`, or set `SIDEDOOR_X_AUTH_TOKEN`/`SIDEDOOR_X_CT0` on your own initiative.**
- If a task truly needs X search, first offer the free alternatives. Only if the user still wants it, **ask the user for explicit approval**, explain the risk in one sentence, and let **the user** run `sidedoor login x` themselves in their terminal. It asks for a typed confirmation and the cookies there.
- Never ask the user to paste cookie values into the chat, and never print or log them.
- `sidedoor login status` (read-only) and `sidedoor logout x` are always fine to run.

## Etiquette

Keep calls few and small. Results are cached for about 10 minutes (`--no-cache` to bypass). Don't fan out dozens of parallel calls; `search` already parallelizes per source with timeouts.

Per-source details: `references/` (reddit.md, x.md, youtube.md, others.md).
