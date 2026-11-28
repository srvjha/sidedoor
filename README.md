# sidedoor

**Let AI agents read and search the community web that their built-in web tools can't reach.**

`sidedoor` is a free, open-source Claude Code plugin with a bundled TypeScript CLI. It gives agents Reddit, X/Twitter, Hacker News, YouTube, Bluesky, LinkedIn, GitHub, Stack Exchange, Lobsters, Discourse, Substack, Hugging Face, arXiv, Mastodon and the open web. Results arrive as one compact JSON envelope with real date filtering and honest errors. It has zero runtime dependencies and needs no API keys.

```bash
/plugin install sidedoor --marketplace srvjha/sidedoor     # in Claude Code
sidedoor search "claude code" --since 7d                    # or the CLI
```

## Why harness web tools fail here

Measured in Claude Code on 2026-11-28 with its built-in `WebSearch` and `WebFetch`. Full log: [bench/harness-arm.md](bench/harness-arm.md).

| Attempt | What the harness got |
|---|---|
| `WebSearch` limited to reddit.com | **Refused:** `domains not accessible to our user agent` |
| `WebFetch` on a Reddit thread | **Refused:** `unable to fetch from www.reddit.com` |
| `WebFetch` on an x.com post | **HTTP 402 Payment Required**: no text, no counts, no replies |
| `WebFetch` on a YouTube watch page | 790-character page shell, **no transcript** |
| `WebFetch` on Bluesky search | 13 bytes (`Bluesky`): an empty JS app shell |
| `WebFetch` on a 235-comment HN thread | 40k of 142k characters verbatim, **the rest replaced by a model summary** |
| `WebSearch` for "HN comments, last 2 days" / "YouTube this week" | **0 of 10** and **1 of 10** results inside the window: search engines don't filter by date |

The cause is **identity and policy, not capability**. Harness tools run on the vendor's servers and announce themselves as an AI crawler. Reddit blocks that user agent and licenses its data instead, and X answers AI fetchers with `402`. The harness honours those blocks. Search engines index community sites late and thinly, and can't filter by upload or post date.

sidedoor runs **on your machine** and uses plain HTTP against the public side doors these sites leave open for other reasons. It doesn't use a headless browser. The side doors include embed and unfurl APIs (FxTwitter, X syndication), public app APIs (the Bluesky AppView, YouTube innertube, Algolia HN), and archives and mirrors (Arctic Shift, Redlib). Login-based routes stay off unless you opt in.

The harness is still better at news articles and blogs. Use both: harness search for discovery, sidedoor for the community layer.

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

**As a Claude Code plugin (recommended).** The plugin bundles the CLI, so there's nothing else to install. It needs Node.js 20+.

```
/plugin install sidedoor --marketplace srvjha/sidedoor
```

On older Claude Code versions, add the marketplace first: `/plugin marketplace add srvjha/sidedoor`, then `/plugin install sidedoor@sidedoor`. From a shell: `claude plugin install sidedoor --marketplace srvjha/sidedoor`.

Then just ask, for example "what is Reddit saying about Cursor this week?". You can also invoke the skill directly with `/sidedoor:sidedoor`.

**As a standalone CLI** (other agents, scripts, Codex):

```bash
npm i -g https://github.com/srvjha/sidedoor/tarball/main     # adds the `sidedoor` binary (prebuilt, zero deps)
sidedoor check                                              # live probe of every source
```

**Skill only** (other skill-aware agents): `npx skills add srvjha/sidedoor`, with the CLI installed as above.

yt-dlp is optional: it's the last-resort YouTube fallback. Optional free keys: `GITHUB_TOKEN` (higher GitHub limits, discussions) and `BRAVE_API_KEY` (reliable general web search).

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

When a question needs X, the skill has Claude **ask you first** whether to enable it. Claude never logs in for you. Run the login in your own terminal:

```bash
sidedoor login x          # prints the risks, asks you to type I ACCEPT, then reads auth_token and ct0 (hidden input)
# plugin install (sidedoor isn't on your shell PATH): node ~/.claude/plugins/cache/sidedoor/sidedoor/<version>/bin/sidedoor.js login x
sidedoor login status     # never shows cookie values
sidedoor logout x
```

Once you're logged in, `sidedoor search` includes X automatically.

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

<!-- BENCHMARK:START -->
Run on 2026-11-28 from one machine (macOS, Node 24, residential connection in India), with **no logins** for any tool. The CLI arm is N=3 per task; the verdict is the majority, with ties going to the worse verdict. Expected facts are fetched live from each upstream API, not from any tool's output.

| arm | pass | partial | error | false success | no command | tasks covered |
|---|---|---|---|---|---|---|
| **sidedoor** | **23** | 0 | 1 | **0** | 0 | 24/24 |
| [rsrc](https://github.com/SamuelZ12/research-sources) | 9 | 5 | 3 | 0 | 7 | 17/24 |
| Claude Code `WebSearch` + `WebFetch` | 2 | 4 | 8 | 0 | n/a | 14 tasks run |

**Where the harness breaks** (details in [bench/harness-arm.md](bench/harness-arm.md)):
- **Reddit:** search refused and fetch refused.
- **X:** posts return `402`.
- **YouTube:** no transcript.
- **Bluesky:** an empty app shell.
- **Date windows:** HN and YouTube searches had 0/10 and 1/10 results inside the window.
- **Large HN threads:** model-summarized after 40k characters.

**Where rsrc breaks, without its optional logins:**
- **Reddit search:** needs the Ego Lite browser.
- **X replies:** rejects nested replies (`url_mismatch`, 2 of 35+ replies).
- **YouTube search:** has no date filter (3/10 this week).
- **"Me at the zoo":** no transcript.
- **Removed reddit posts:** reads lose the title.
- **No command** for HN comment search, Bluesky, LinkedIn jobs, GitHub, arXiv, Lobsters or multi-source search.

**Where sidedoor loses or is honest about limits:**
- **X keyword search:** no free anonymous route, so it returns `auth_required` and suggests Bluesky. rsrc fails here too.
- **`x timeline`:** 1 of 3 runs was rate-limited by X's syndication CDN.
- **Speed on shared tasks:** rsrc is faster, with a median of 1.0 s vs 1.6 s.
- **Default comment caps:** sidedoor's are smaller (HN Dropbox: 21 items vs 51). Use `--comments N`.
- **News articles and blogs:** the harness is better.

**Token cost on the 9 tasks both CLIs pass:** sidedoor's median is **1,433 tokens** per call, against **3,389** for rsrc (2.4x less). For an HN thread it's 3,430 vs 13,663; for a YouTube search 1,529 vs 6,132.

Per-task table: [bench/results/latest.md](bench/results/latest.md). To reproduce: `npm run build && node bench/run.mjs --n 3`.

**Caveats:**
- The sidedoor author wrote the tasks and the judge, so 7 tasks favour sidedoor by construction; they're marked "no command".
- Everything ran on one machine and one network, on one day.
- Upstream routes change, so rerun before quoting the numbers.
<!-- BENCHMARK:END -->

## sidedoor vs rsrc

[rsrc](https://github.com/SamuelZ12/research-sources) is a good Python tool covering X, Reddit, HN, LinkedIn, YouTube and the App Store. Factual differences, as of this writing:

| | sidedoor | rsrc |
|---|---|---|
| Runtime | Node 20+, zero runtime deps | Python (uv), yt-dlp for YouTube |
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
