# Architecture Decision Records

| # | Decision | Status |
|---|---|---|
| [001](ADR-001-stack.md) | Tauri 2 + React 19 + TypeScript + Vite | Accepted |
| [002](ADR-002-core-shell-split.md) | Pure Rust core crate, thin Tauri shell | Accepted, amended 2026-12-10 (quick-xml) |
| [003](ADR-003-no-sources-stance.md) | Ship no sources; source restrictions removed 2026-11-28; built-in news feeds are not sources (2026-12-10) | Accepted, amended |
| [004](ADR-004-player-abstraction.md) | Player abstraction: hls.js first, mpv as subprocess backend, provider windows, no DRM | Accepted |
| [005](ADR-005-data-adapters.md) | CFBD default adapter, ESPN opt-in, polling budget; CFBD removed 2026-12-16 (ESPN only); 2026-12-17 odds, every board, no monthly cap | Accepted, amended 2026-12-17 |
| [006](ADR-006-director.md) | Deterministic, explainable director | Superseded by 010 |
| [007](ADR-007-break-detector.md) | Hybrid break detector (data prior + scorebug confirmation) | Accepted, finals part amended by 016 |
| [008](ADR-008-theming.md) | Design tokens; Control Room is the default theme | Accepted |
| [009](ADR-009-demo-and-replay.md) | One engine for live, demo and replay | Accepted |
| [010](ADR-010-featured-game-algorithm.md) | Featured game algorithm (FeatureScore) | Accepted, amended by 011 |
| [011](ADR-011-big-moments-latency-watermarks.md) | Big moments, stream latency, tunable intervals, watermark detection | Accepted |
| [012](ADR-012-android.md) | Android app: phone UI, four tiles, background audio and PiP, ML Kit OCR | Accepted |
| [013](ADR-013-auto-updater.md) | Auto updater and tag-triggered release pipeline, as in Texture Manager 2 | Accepted |
| [014](ADR-014-source-manager.md) | Settings › Sources: a ranked playlist and source manager; adding only saves | Accepted (defaults open) |
| [015](ADR-015-news-feeds.md) | News feeds: built-in ESPN/Yahoo Tier 1 feeds, teasers and pictures, quick-xml parser, local store | Accepted |
| [016](ADR-016-finals-auto-close.md) | Finals auto-close after 1:00 with a countdown; Keep watching stops it | Accepted (defaults a/b open) |
| [017](../adrs/017-top-game-ranking.md) | Top-game ranking in the core, on the engine tick; a place per game, not a score | Accepted (defaults open) |
| [018](../adrs/018-fight-cards.md) | An MMA card is one game with its bouts; the director leaves between bouts and returns at Round Start | Accepted (defaults open) |
| [019](../adrs/019-old-games.md) | A game that is over, or open for 12 hours, leaves the multiview and Sources; its times are saved | Accepted (defaults open) |
| [020](../adrs/020-playoff-bracket.md) | The playoff bracket is drawn from the boards; a record of each game gives its lines, else the seeds | Accepted (defaults open) |
| [021](../adrs/021-playoffs-for-every-sport.md) | Any league's playoffs are read when they are opened, and projected from the seeds until they are real | Accepted (defaults open) |
