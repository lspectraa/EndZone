# Screenshots

All captures use placeholder data: fictional schools, scores and headlines, and canvas-drawn
fields.

| File | What |
|---|---|
| `control-room-1440x900.png` | Browser preview of the demo at 1440×900, timeline frame 47 with `t3=likely` |
| `control-room-1280x800.png` | Same frame at 1280×800 |
| `layout-report.json` | Layout audit for both sizes: region boxes, type scale, clipped text, overlaps, offscreen regions |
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

Frame 47 with `t3=likely` is the mockup's moment:

- a goal-to-go feature (tile 4)
- one tile in a commercial break (tile 2) and one at halftime (tile 7)
- one likely-break chip (tile 3)
- the director rail: every tile's FeatureScore, the featured game's reason, and break rows

The captures from this pass show 13 `overflow` entries in `layout-report.json` at each size
(1 px screen-reader-only labels and the tiles' hover "Fill" buttons). The base commit
(005a4d4) shows the same 13 with the old director, so they come from earlier UI changes, not
from the rail.

## Regenerate

```sh
npm run build
npm run screenshots                    # writes this folder; exits non-zero if the audit finds problems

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
