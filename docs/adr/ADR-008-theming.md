# ADR-008: Design tokens; Control Room is the default theme

**Status:** Accepted · 2026-11-14 (updated the same night after the owner picked a look) · Updated 2026-11-17 (Floodlight v3, see below)

## Context
Three visual directions were mocked (Control Room, Gazette, Blitz). The owner chose **Control
Room "for now"**. Other looks should remain possible.

## Decision
- All colours, fonts, radii, spacing and motion durations are CSS custom properties defined in
  `src/theme/tokens.css`; a theme is one file that overrides tokens on `[data-theme=…]`.
- The shipped default theme is **Control Room** (dark broadcast truck, red PGM tally, monospace
  data). Components never hard-code colours.
- Shared structure every direction has: top bar, ticker, stage, caption, break overlays, rail
  (director score list + news), clip strip, footer key legend.
- Break presentation was a setting: **dim in place** (default) or **collapse**. Superseded on
  2026-11-18, see the update below.

## Consequences
Adding Gazette/Blitz later is a theme file plus small layout variants, not a rewrite.

## Update (2026-11-17): Floodlight v3 is the app theme

The owner approved the "Floodlight v3" makeover for Home and Settings. It is a token set on
`[data-theme='floodlight']` in `src/theme/tokens.css` (night-game palette, paper and amber,
`--f-head`/`--eh-*` for the Endline headings, shard and cut shapes, `--ease`/`--snap`/`--k`
motion), with its layout in `src/styles/floodlight.css` and `src/styles/settings.css`. The app
root sets `data-theme="floodlight"`, so it covers the whole app, the Watch screen included. The
Control Room tokens stay as the root defaults the Floodlight block overrides.

- Fonts are bundled (`src/assets/fonts/`, SIL OFL 1.1, see the README there).
- Endline headings come from one `<Heading>` component; the painted letters are decoration and
  the heading text is in a visually hidden span.
- Motion respects `prefers-reduced-motion` (and the in-app `.rm` switch): no animation or
  transition runs, and headings render settled.
- Components still never hard-code colours; team colours come from data as CSS variables.

## Update (2026-11-18): multiview v3; break presentation is a lower-third

Spectra approved the multiview redesign on 2026-11-18. Breaks are no longer a presentation
choice: a commercial, halftime, intermission or weather delay draws a lower-third band (a
gradient on the bottom ≈45% of the tile) over the still-visible stream, never a full overlay,
dim or filter. The **collapse** presentation ("Collapse to a bar"), its Settings chooser and the
`breakPresentation` setting are removed; a stored `"collapse"` loads as the default without an
error. Multiview chrome (tiles, overlays, control bar, popovers, sheet) lives in
`src/styles/multiview.css` and uses theme tokens only.
