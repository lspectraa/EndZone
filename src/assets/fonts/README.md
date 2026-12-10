# Bundled fonts

The Floodlight theme ships four font families as woff2 files served by the app itself, so the
CSP's `font-src 'self'` holds and nothing is fetched at runtime. All four are licensed under the
SIL Open Font License 1.1; each licence text sits next to the files.

| File | Family | Use | Licence |
|---|---|---|---|
| `anybody-italic-800-wdth.woff2` | Anybody Italic, weight 800, width axis 50–150 % | Endline headings (`--f-head`) | `OFL-Anybody.txt` |
| `big-shoulders-var.woff2` | Big Shoulders Display (variable weight) | Display numbers, tags, menu (`--f-disp`) | `OFL-BigShoulders.txt` |
| `geist-var.woff2` | Geist (variable weight) | UI text (`--f-ui`) | `OFL-Geist.txt` |
| `geist-mono-var.woff2` | Geist Mono (variable weight) | Kickers, clocks, data (`--f-num`) | `OFL-GeistMono.txt` |

Latin subsets (U+0020–007E, U+00A0–00FF, general punctuation, arrows, ×, •, ▲ ▶ ▼, ★ ☆, ♪),
the same range and instancing as the mockup build. `@font-face` rules are in
`src/styles/fonts.css`. The repo itself is licensed GPL-3.0 (root `LICENSE`); the fonts keep their
own SIL OFL 1.1 licences, and these texts cover the fonts only.
