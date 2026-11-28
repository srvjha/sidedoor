# sidedoor

**Let AI agents read and search the community web that their built-in web tools can't reach.**

`sidedoor` is a free, open-source TypeScript CLI and Claude Code skill. It gives agents Reddit, X/Twitter, Hacker News, YouTube, Bluesky, LinkedIn, GitHub, Stack Exchange, Lobsters, Discourse, Substack, Hugging Face, arXiv, Mastodon and the open web. Results arrive as one compact JSON envelope with real date filtering and honest errors. It has zero runtime dependencies and needs no API keys.

```bash
npx -y @srvjha/sidedoor search "claude code" --since 7d
```

## Why harness web tools fail here

Agent harness `WebSearch`/`WebFetch` tools are built for articles. Community sites defeat them:

- **Reddit** blocks anonymous datacenter clients (403 / "blocked by network security"), and old.reddit is walled too.
- **X** serves a JS shell with no post text, and has no anonymous search.
- **YouTube** pages contain no transcript, and search engines can't filter "uploaded this week".
- **Hacker News comment search** and **Bluesky search** aren't exposed through general search engines at all.
- **LinkedIn** answers bots with HTTP 999 or a login wall.
- **Date windows** ("last 7 days") are mostly ignored by general web search, so agents get stale results presented as fresh.

## How sidedoor gets in

Each source has several free routes, tried in order with automatic fallback. Every attempt is recorded with its latency.

| Source | Routes (fallback order) | Search | Read |
|---|---|---|---|
| **reddit** | Arctic Shift archive -> Redlib mirror rotation -> web index | global + subreddit/author, `--since` | thread + comment tree, share links, `--live` scores |
| **x** | FxTwitter -> vxTwitter -> syndication CDN -> oEmbed | `auth_required` (opt-in only, see below) | posts, **nested reply trees with paging**, self-threads, timelines |
| **hn** | Algolia (stories + **comments**, encoded numericFilters) -> Firebase | stories/comments/ask/show, dates, points | ranked comment trees, front-page lists |
| **youtube** | innertube WEB/ANDROID/IOS over plain HTTP -> results HTML -> yt-dlp (optional) | **server-side upload-date filter** | details + timestamped transcript, comments, channel RSS |
| **bluesky** | api.bsky.app -> public.api.bsky.app | full text with since/until/author/lang/domain | threads, author feeds |
| **linkedin** | JSON-LD post page -> embed -> reader; guest jobs API | **jobs** with posted-within filter | public posts/articles with counts + public comments |
| **github** | REST search; GraphQL discussions with optional `GITHUB_TOKEN` | issues/PRs with dates | issue + comments |
| **stackexchange** | API 2.3 `/search/advanced` | any site, dates, tags | question + answers |
| **lobsters** | JSON + HTML search | yes | thread tree |
| **discourse** | any forum's JSON API (`--host`) | dates via `after:`/`before:` | topics |
| **substack** | publication API -> RSS | archive | post + nested comments |
| **huggingface**, **arxiv** | HF API; arXiv Atom with `submittedDate` window | yes | arXiv by id |
| **mastodon** | hashtag timelines merged across instances | tags | status + context |
| **web** | Brave API (optional free `BRAVE_API_KEY`) -> Brave HTML -> Google News RSS; r.jina.ai reader -> direct | web/news | any page -> text, login-wall detection |

On top of the routes:

- **`sidedoor search`**: parallel fan-out to many sources, with per-source timeouts, dedupe by canonical URL, and interleaving (or `--sort recent|engagement`). Each source's status is reported in `meta.sources`.
- **Real date filtering**: server-side wherever the upstream supports it, else client-side with a note saying so.
- **Honest results**: login walls, CAPTCHAs, bot checks, not-found pages and id mismatches become typed errors. Partial results are kept and flagged, and archived Reddit scores are labelled `frozen` with `captured_at`.
- **`sidedoor check`**: a truthful live probe of each capability (read vs search vs replies...). A capability that answers with nothing is `degraded`, never `ok`.
- **Polite**: disk cache with TTL (`--no-cache`, `--cache-ttl`), per-host spacing, one retry on 429/5xx, host cooldown after a 429, and a descriptive User-Agent.

## Install

Requires Node.js 20+. yt-dlp is optional (last-resort YouTube fallback).

```bash
npx -y @srvjha/sidedoor --help      # no install
npm i -g @srvjha/sidedoor           # or install the `sidedoor` binary
```

**Claude Code skill:** copy `skills/sidedoor` into `~/.claude/skills/` (or your project's `.claude/skills/`). The skill tells the agent which command to use, how to read the envelope, and that it must **ask you before any login**.

Optional free keys: `GITHUB_TOKEN` (higher GitHub limits, discussions), `BRAVE_API_KEY` (reliable general web search).

## Quickstart

```bash
sidedoor search "claude code" --since 7d                       # multi-source, last week
sidedoor reddit search "cursor vs claude code" --since 30d     # global Reddit search
sidedoor hn search "sqlite" --type comment --since 2d          # HN *comment* search
sidedoor youtube search "mcp server tutorial" --since 7d       # uploaded this week
sidedoor youtube read https://youtu.be/jNQXAC9IVRw             # transcript
sidedoor x replies https://x.com/karpathy/status/1886192184808149383 --limit 50
sidedoor bluesky search "local llm" --since 3d --sort top
sidedoor linkedin jobs "ai engineer" --location India --since 7d
sidedoor read https://news.ycombinator.com/item?id=8863        # any supported URL
sidedoor check                                                 # what works right now
```

## Output and token budget

Every command prints one envelope:

```json
{"ok":true,"error":null,"items":[{"source":"hn","kind":"comment","id":"...","url":"...","text":"...","author":"...","created_at":"2026-11-27T10:01:00Z","date_precision":"exact","score":12,"depth":2,"parent_id":"..."}],
 "meta":{"source":"hn","command":"search","backend":"algolia","attempts":[{"route":"algolia","ok":true,"status":200,"ms":412}],"notes":[],"truncated":false,"next":null}}
```

- `--format compact` (default: minified, no raw upstream data, long texts capped per item), `json` (pretty) or `md`.
- `--max-chars N` is the total budget (default 24000 ≈ 6k tokens). On overflow, `meta.truncated: true` and `meta.next` hold a cursor; `--cursor` resumes at the next item or mid-transcript.
- `--fields id,url,title,created_at`, `--text-cap N`, `--comments N`, `--depth D`, `--limit N` and `--raw` (include upstream data).
- Exit codes: `0` items, `66` no items, `1` runtime error, `2` usage/config.
- Error codes: `usage, config, auth_required, rate_limited, blocked, not_found, mismatch, upstream_error, network_error, timeout` (plus `internal_error` for bugs), with `hint` and `suggested_command` where useful.

## Opt-in logged-in routes (off by default)

The only logged-in route is **X search** using your own browser session cookies. It is disabled unless you run:

```bash
sidedoor login x          # prints the risks, asks you to type I ACCEPT, then reads auth_token and ct0 (hidden input)
sidedoor login status     # never shows cookie values
sidedoor logout x
```

**Risks:**
- Automated use of a logged-in account may violate X's Terms of Service.
- X may rate-limit, lock or suspend the account, so use a secondary one.
- The cookies grant full account access. They are stored in `~/.config/sidedoor/config.json` with mode 600 and are never printed or logged.
- The route is experimental, because X's web client changes often.

Non-interactive use needs `--i-accept-the-risk`, and `SIDEDOOR_DISABLE_LOGINS=1` turns all logged-in routes off. The skill instructs agents to **ask you for approval and never enable a login themselves**.

## Limits and terms of use

- sidedoor only reads public data, through public endpoints, mirrors and archives (Arctic Shift, Redlib, FxTwitter/vxTwitter, Algolia, the Bluesky AppView, YouTube innertube and so on). Those services can change, rate-limit or disappear. `sidedoor check` tells you the current state.
- Respect each site's terms and rate limits. Keep volume low. This tool is for research, not bulk scraping.
- Known gaps right now:
  - X keyword search has no free anonymous route.
  - LinkedIn has no public post search, and only the public subset of comments is visible.
  - Arctic Shift full-text search is often load-shed, so Redlib is used instead.
  - Keyless general web search is weak, because Brave HTML now cloaks result links. Set `BRAVE_API_KEY`.
  - Archived Reddit scores can be stale (labelled `frozen`).

## Benchmark

`bench/` holds 24 tasks. Expected facts are fetched from the upstream APIs at run time, and every task runs against both sidedoor and [rsrc](https://github.com/SamuelZ12/research-sources). Each run is scored as pass, partial, error or false_success.

```bash
npm run build && node bench/run.mjs --n 3     # writes bench/results/latest.{json,md}
```

<!-- BENCHMARK:START (filled in by the orchestrator: CLI arm + harness arm, see bench/harness-arm.md) -->
_Results pending._
<!-- BENCHMARK:END -->

## sidedoor vs rsrc

[rsrc](https://github.com/SamuelZ12/research-sources) is a good Python tool covering X, Reddit, HN, LinkedIn, YouTube and the App Store. Factual differences, as of this writing:

| | sidedoor | rsrc |
|---|---|---|
| Runtime | Node 20+, zero deps, `npx` | Python (uv), yt-dlp for YouTube |
| Reddit search | global + subreddit without extra software | requires the Ego Lite browser running |
| X replies | nested tree with depth/parent and paging | rejects nested replies as `url_mismatch` |
| HN | stories **and comments**, points/author filters | stories only |
| YouTube search | server-side upload-date filter | no date filter |
| YouTube transcripts | innertube over HTTP (also videos where yt-dlp finds no original-language track) | yt-dlp |
| Bluesky, LinkedIn jobs, GitHub, Stack Exchange, Lobsters, Discourse, Substack, HF, arXiv, Mastodon | yes | no |
| Multi-source search | yes, with per-source status | no |
| App Store reviews | no | yes |
| Logged-in X search | opt-in, typed confirmation | Chrome/cookie connect |

## License

MIT © Saurav Jha. See [CONTRIBUTING.md](CONTRIBUTING.md) to add a source or route.
