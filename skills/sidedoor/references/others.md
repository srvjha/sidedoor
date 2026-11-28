# Other sources

- **hn**: Algolia (`search` = relevance, `--sort date` = search_by_date). `--type comment` searches comment text. Filters: `--since/--until/--min-points/--min-comments/--author`. `read` uses the Algolia items tree, ordered by HN rank from Firebase, and falls back to Firebase. Lists: `top new best ask show job`.
- **bluesky**: public AppView `searchPosts` (keyless) with `--since/--until/--author/--lang/--domain/--sort`; threads via `getPostThread`; `feed HANDLE`.
- **linkedin**: public posts and `/pulse/` articles via JSON-LD (counts plus the public comments only), then the embed page, then a reader. Guest jobs API with a posted-within filter (`--since`), `--remote`, `--location`. Profiles and company pages are login-walled (usage error). There is no post search: find post URLs with web search.
- **github**: REST issue/PR search (keyless 10 requests/min; `GITHUB_TOKEN` raises it). Discussions need a token (GraphQL); without one, the web index is used. `read` covers an issue/PR and its comments.
- **stackexchange**: `/search/advanced` with `fromdate/todate` on any `--site`; `read` covers the question and its answers. Keyless quota is 300 requests/day per IP.
- **lobsters**: JSON lists and threads; search is the HTML page (stories).
- **discourse**: any forum via `--host`; search with `after:/before:`; `read` covers a topic; `latest`.
- **substack**: `posts PUB` (API archive -> RSS), `read URL` (body plus the nested comment tree). Paywalled bodies are truncated upstream.
- **huggingface**: daily papers (`--date`), search. **arxiv**: Atom API with a `submittedDate` window, about 3s between calls (arXiv policy).
- **mastodon**: hashtag timelines merged across instances (no keyless full-text search exists); `read` covers a status and its context.
- **web**: `search` uses the Brave Search API with `BRAVE_API_KEY` (free tier), else Brave HTML (often unusable: result links are cloaked), and fails honestly. `news` uses Google News RSS. `read` uses r.jina.ai, then a direct fetch, with login-wall detection.
