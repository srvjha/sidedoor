# Contributing

Thanks for helping keep the side doors open.

## Setup

```bash
npm install
npm test          # build + offline tests (node:test, recorded fixtures, no network)
npm run smoke     # low-volume LIVE check of every capability (network)
```

## Layout

- `src/core/`: HTTP (cache, rate limits, retries, block-page detection), the envelope and error types, routing/fallback (`context.ts`), formatting and cursors, dates, HTML helpers, config.
- `src/sources/<name>.ts`: one file per source. It exports a `SourceDef` with commands, routes, an optional `search` (for `sidedoor search`), `matchUrl` (for `sidedoor read URL`) and `checks` (for `sidedoor check`).
- `test/`: `helpers.mjs` provides `mockFetch` (serves fixtures; unmocked URLs fail the test) and `runCli`. Fixtures in `test/fixtures/<source>/` are real upstream responses, trimmed.
- `bench/`: tasks and the benchmark runner.

## Adding a route or a source

1. Record a real response into `test/fixtures/<source>/` and trim it. Never commit cookies or tokens.
2. Write a pure parser (`string|json -> Item[]`). Throw `SidedoorError` with a precise code: `not_found`, `mismatch`, `blocked`, `auth_required`, `upstream_error`...
3. Add the route to the source's `fallback(ctx, [...])` list. A route must **never** return items it did not verify (always check the id).
4. Add a parser test and a route test (including the fallback path) and a `checks` entry.
5. Keep it free: no paid APIs, no required keys, no runtime dependencies.

## Rules

- **Honesty over coverage.** An error with a good hint beats a plausible wrong answer.
- **Logged-in routes stay opt-in.** Anything that acts as the user's account must sit behind `sidedoor login <site>` with a risk warning and a typed confirmation. It must never print cookies, and it is never enabled by default.
- **Be polite.** Set per-host spacing in `src/core/http.ts` for new hosts. Respect `rate_limited` and don't add retry loops.
- Don't copy code from other projects. Write it from scratch and credit ideas in the PR.
