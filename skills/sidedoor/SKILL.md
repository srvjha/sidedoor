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
| X keyword search | `sidedoor x search "Q" --since 7d`. This needs the user's opt-in X login (see "X search" below). Without the login you can still read posts, replies and timelines. |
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

## X search: offer the login, never enable it yourself

X keyword search has no free anonymous route. It works only after the user turns on their own X session. That is opt-in and carries real risk: automated use may break X's Terms of Service, and the account can be rate-limited, locked or suspended.

**Ask upfront, before any research, even if the user never mentioned X.** This applies to any open research question: opinions or sentiment ("what are people saying"), comparisons, trends, launch reactions, product, market or tech research, or anything that spans several sources. X is often where these conversations happen, so the user should get to decide.

**Skip the question** only for narrow tasks that clearly don't need X search:
- reading a specific URL (an X post URL is read without a login)
- a transcript
- a request limited to named non-X sources ("only HN", "Reddit threads about...")
- jobs, papers or GitHub issues

Steps:

1. Run `sidedoor login status`. It's read-only and never shows cookies.
2. If X is enabled, use `sidedoor x search`. `sidedoor search` also includes X automatically.
3. If X is not enabled, **ask the user before you run any research command. Don't silently skip X.** Make it your first reply, in one short message like this:
   > X search needs your own X login (opt-in; X may rate-limit or restrict accounts used this way, so a secondary account is safer). Want to enable it? You'd run this in your own terminal:
   > `node "${CLAUDE_PLUGIN_ROOT}/bin/sidedoor.js" login x`
   > (or `sidedoor login x` if you installed the CLI with npm). It asks you to type I ACCEPT, then for the `auth_token` and `ct0` cookies from x.com (browser DevTools → Application → Cookies).
   > Or I can continue without X search. I can still read specific X posts, their replies and an account's timeline.
4. Wait for the answer. If they enable it, run `sidedoor login status` to confirm, then search. If they decline, continue without X and say so in the caveats.

**Hard rules:**
- **Never run `sidedoor login ...` yourself, never pass `--i-accept-the-risk`, and never set `SIDEDOOR_X_AUTH_TOKEN`/`SIDEDOOR_X_CT0`.** The user runs the login in their own terminal. It needs an interactive terminal, so a `!` command inside the chat won't work.
- Never ask the user to paste cookie values into the chat, and never print or log them.
- Ask once per session. If the user declined, don't ask again unless they bring it up.
- `sidedoor login status` and `sidedoor logout x` are always fine to run.
- If X search returns `rate_limited` or `auth_required` after login, stop using X search for the session and tell the user. The cookies may have expired, in which case they re-run the login.

## Etiquette

Keep calls few and small. Results are cached for about 10 minutes (`--no-cache` to bypass). Don't fan out dozens of parallel calls; `search` already parallelizes per source with timeouts.

Per-source details: `references/` (reddit.md, x.md, youtube.md, others.md).
