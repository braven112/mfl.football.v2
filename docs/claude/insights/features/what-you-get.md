# /what-you-get — the video tour

Insights for the prospect page, its videos and the sale wording around it.

## 2026-12-31 - What the page may promise

- **The League is the only league on screen**, plus the two pages built for Archie's. Never the AFL.
- **Captions and transcript are one text.** Captions are burned into each `.mp4`, so re-recording a clip means updating its `transcript` and `seconds` in `src/data/what-you-get.ts` too.
- **Nothing loads until play.** `TourVideo.astro` uses `preload="none"` with a `.webp` poster, because the folder is about 29 MB. Keep it that way when adding a clip.
- **The $49 two-for-one has four homes**: the homepage bundle, the sales page, and the note and cost line in `mfl-services.ts`. The terms sentence is `BUNDLE_SALE_TERMS` (`pricing.ts`). `public/llms.txt` types its prices by hand and drifted for six weeks, so check it with any price change.
- **`STEP_DOWN_PRICE_YEAR` is derived** from the two regular prices, so it can never undercut them.
