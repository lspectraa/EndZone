# Screenshots

All captures use placeholder data: fictional schools, scores and headlines, and canvas-drawn
fields.

| File | What |
|---|---|
| `control-room-1440x900.png` | Browser preview of the demo at 1440×900, timeline frame 47 with `t3=likely` |
| `control-room-1280x800.png` | Same frame at 1280×800 |
| `big-moment-cut-1280x800.png` | Timeline frame 16 at 1280×800: the director has just cut to tile 6 for a touchdown the feed reported before the stream showed it (rail: "Live — QHU touchdown · coming up") |
| `settings-timing-1280x800.png` | Settings → 08 Timing at 1280×800 (frame 16 behind it): commercial check, big-moment hold, scoreboard and play-by-play polls, default stream delay |
| `settings-watermark-1280x800.png` | Settings → 03 Director at 1280×800, scrolled to the highlight discount and the new watermark confidence meter (ADR-011) |
| `layout-report.json` | Layout audit for every capture: region boxes, type scale, clipped text, overlaps, offscreen regions |
| `news-1440x900.png` | News page: filters, day groups, a placeholder story |
| `feeds-1440x900.png` | Manage feeds, built-in rows, each with a drag handle |
| `feeds-add-preview-1440x900.png` | Add a feed: the preview before it is saved |
| `feeds-bad-link-1440x900.png` | A web page is refused as not a feed |
| `feeds-duplicate-1440x900.png` | The same address again: "Already added", shown before any check |
| `feeds-sport-and-team-1440x900.png` | A feed you added, ⋯ › Sport and team open below its row |
| `home-story-lane-1440x900.png` | Live, with the Headlines lane beside the hero |
| `multiview-fillers-1440x900.png` | Spare multiview cells filled with headlines |
| `final-countdown-1440x900.png` | A final counting down from 5:00, with Keep |
| `no-games-on-1440x900.png` | Multiview when nothing is live: No games on right now |
| `game-numbers-1440x900.png` | The game in numbers, open on Live: box score, leaders and timeline columns (each only when the summary has it) |
| `mobile/` | Taken on 2026-12-12, before the phone was redesigned (ez-033) and Multiview filled the screen (ez-040), so they don't show today's phone; the command below makes new ones. Phone captures at 412×915, plus landscape at 915×412 (`landscape-home`, `landscape-news`, `landscape-multiview`, `landscape-final`, `landscape-no-games`, `landscape-stats`). Portrait adds `news`, `feeds`, `multiview-2x2-fillers`, `multiview-1plus3-fillers` and `no-games`. Desktop parity (2026-12-12): `slab-menu` (the full tile menu), `swap-sheet` (trade places, Sources, Remove tile), `picture-sheet`, `controls-sheet-captions`, `live-filters-channels` (filter bar and Channels), `live-multiselect` (two games picked, Add to multiview), `live-your-teams`, `news-team-filter` (counts, attention link, team pills), `news-feed-status`, `feeds-failing-check-all` (Fix it band, Check all), `feeds-where-stories-show`, `settings-news-clips` and `settings-phone-pictures` (Pictures on mobile data) |
| `comparison.md` | Region and type-scale comparison with the 01 Control Room mockup (hardening pass 1) |
| `endzone-demo-control-room.png` | The real Tauri shell under Xvfb (hardening pass 1 build: strict CSP + command ACL) |
| `endzone-live-streams-only-status.png` | The real shell under Xvfb (pass 2) in live mode, with one placeholder stream and no data adapter. It shows the data-feed status line ("Streams only" · Open settings) in the top bar |

The browser-preview timeline (`src/demo/timeline.json`) is a fresh export from the FeatureScore
director (`replay --export-timeline src/demo/timeline.json --seconds 120 --every-ms 2000`).
The pass 1 export it replaces was kept for its frame 36, which matched the mockup, but its
snapshots carried the old director's leverage list and dwell meter. The current detector
doesn't put a tile in LIKELY_BREAK during these two minutes, so the capture adds the
likely-break chip with the preview's `t3=likely` switch (the same switches the mockup review
uses).

The timeline was re-exported again for the big-moment pass (same command), so the director in
the preview cuts to scores the feed reports before the stream shows them. Frame 47 with
`t3=likely` still has the mockup's layout:

- a featured game held after a field goal (tile 5; the rail reads "Live — LKS field goal")
- one tile in a commercial break (tile 2) and one at halftime (tile 7)
- one likely-break chip (tile 3)
- the director rail: every tile's FeatureScore, the featured game's reason, and break rows

Frame 16 is the touchdown cut: the feed reported the score on tile 6 (QHU–JFS), and the
director cut before the stream reached the play. The rail says "coming up" until it airs.

The control-room captures show 13 `overflow` entries in `layout-report.json` at each size
(1 px screen-reader-only labels and the tiles' hover "Fill" buttons). The base commit
(005a4d4) shows the same 13 with the old director, so they come from earlier UI changes, not
from the rail. The big-moment capture shows 12 of the same kind. The Timing and watermark
captures show 16 each: screen-reader-only labels plus the settings pages, which scroll by
design.

## Regenerate

```sh
npm run build
npm run screenshots                    # writes this folder; exits non-zero if the audit finds problems
npm run screenshots:mobile -- --out docs/screenshots/mobile

# With the mockup side by side (the mockup isn't in the repo):
node scripts/screenshots.mjs --mockup /path/to/01-control-room.html --out /tmp/mockup
npm run screenshots -- --compare /tmp/mockup/layout-report.json
```

The script needs Chrome or Chromium (set `CHROME=/path/to/chrome`) and Node 22 or newer. It
serves `dist/` itself, drives headless Chrome over the DevTools protocol, and adds no npm
dependencies.

How it captures:

- `?frame=N&freeze=1` pins a frame of the browser-preview demo timeline, so every run captures
  the same state. `tN=likely|break|…` forces a tile's break state.
- The Timing capture clicks the Settings button, then the Timing tab, before it shoots. The
  watermark capture clicks the Director tab and scrolls the watermark confidence meter into
  view.
- Reduced motion is emulated, so no frame is caught mid-transition.

## Pixel-match status (hardening pass 1)

**Matches the mockup** at 1440×900 and 1280×800 (`comparison.md`). Every region box is the
same to the pixel: top bar, ticker, stage, featured tile, rail, clip strip and footer. So is
the type scale: wordmark 13, ticker 12, caption 17/12, rail headings 11, leverage rows 11,
news 12.5 and footer 11 px.

**The one delta is the caption width** (+30 px). It comes from the headline text: the demo's
headline is longer than the mockup's sample. The caption CSS is identical
(`max-width: min(560px, 100% - 28px)`).

**Fixed in this pass:**

- **Small-tile scorebug.** At 1280×800 the clock was cut off mid-character, half hidden behind
  the tile-number badge. The mockup clips the same way, and the audit flags two such bugs in
  the mockup itself. Now the clock pill gives way first and ends in an ellipsis.
- **Switch toasts.** Three switch toasts stacked over the highlight strip on first load. Toasts
  that were already in the first snapshot are now treated as history and never shown, and only
  one toast shows at a time, as in the mockup.

**What the audit treats as intended:**

- The score crawl and the clip row scroll horizontally by design.
- The news list fades out under a mask, the same as in the mockup.

**Intentional differences from the mockup:**

- The wordmark is EndZone, not the mockup's working title, with a DEMO badge in the demo.
- There is a settings button.
- The key legend reads 1–8, because the app supports 8 tiles.
