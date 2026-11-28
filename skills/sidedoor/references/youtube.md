# YouTube

Plain HTTP; yt-dlp is only a last fallback if it is on PATH (`SIDEDOOR_NO_YTDLP=1` disables it).

| Capability | Routes |
|---|---|
| `youtube search` | innertube WEB search with the upload-date filter (`--since` maps to last hour/today/this week/this month/this year) -> results page HTML -> yt-dlp. Remaining items outside the window are dropped client-side (noted). |
| `youtube read` | innertube ANDROID player -> IOS player -> yt-dlp. The transcript is the caption track in `--lang` (default en), else the original-audio auto track (`extra.transcript_note` says which). The text has `[m:ss]` stamps about every 30s. The exact publish date comes from the watch page. |
| `youtube comments` | innertube `next` continuation (`--sort new` supported) -> yt-dlp |
| `youtube channel` | resolves the @handle, then reads the channel RSS (exact dates) |

Search dates are relative ("3 days ago"), so `date_precision: "approx"`. Long transcripts are cut by `--max-chars`; continue with `--cursor`.
