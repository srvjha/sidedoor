# X / Twitter

| Capability | Routes |
|---|---|
| `x read` (one or many ids) | FxTwitter -> vxTwitter -> syndication CDN -> oEmbed; every route checks the returned id |
| `x replies` | FxTwitter conversation API: nested reply tree (`depth`, `parent_id`), `--rank thread\|likes\|recency`, `--cursor`/`--max-pages` paging. Only the root is validated, so nested replies are never rejected as mismatches. |
| `x thread` | the author's self-replies from the conversation |
| `x timeline` | FxTwitter profile statuses (retried once on 404) -> syndication timeline sample |
| `x search` | **no anonymous route.** Returns `auth_required` with `suggested_command: sidedoor bluesky search ...` |

## Opt-in X search (user decision only)

`sidedoor login x` stores the user's own `auth_token` and `ct0` cookies in `~/.config/sidedoor/config.json` (mode 600) after a risk warning and a typed `I ACCEPT` (or `--i-accept-the-risk`). Then `x search` calls X's web GraphQL SearchTimeline as that user. It is experimental, because the query id is discovered from X's JS bundle (`SIDEDOOR_X_SEARCH_QUERY_ID` overrides it).

An agent must never run this itself. Ask the user, and let the user run it. `SIDEDOOR_DISABLE_LOGINS=1` turns off every logged-in route.
