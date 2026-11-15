# ADR-008: Design tokens; Control Room is the default theme

**Status:** Accepted · 2026-11-14 (updated the same night after the owner picked a look)

## Context
Three visual directions were mocked (Control Room, Gazette, Blitz). The owner chose **Control
Room "for now"**. Other looks should remain possible.

## Decision
- All colours, fonts, radii, spacing and motion durations are CSS custom properties defined in
  `src/theme/tokens.css`; a theme is one file that overrides tokens on `[data-theme=…]`.
- The shipped default theme is **Control Room** (dark broadcast truck, red PGM tally, monospace
  data). Components never hard-code colours.
- Shared structure every direction has: top bar, ticker, stage, caption, break overlays, rail
  (leverage list + news), clip strip, footer key legend.
- Break presentation is a setting: **dim in place** (default) or **collapse**.

## Consequences
Adding Gazette/Blitz later is a theme file plus small layout variants, not a rewrite.
