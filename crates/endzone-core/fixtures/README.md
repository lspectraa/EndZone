# Fixtures

Responses shaped like the public data APIs the adapters read. Tests never call the network.

The files in `cfbd/`, `espn/` (except `espn/recorded/`), `addon/`, `tuner/`, `m3u/` and `replay/`
are synthetic. Every team, score, channel label and play in those is fictional.

`espn/recorded/` is different: trimmed excerpts of public scoreboard and summary responses from
2026-12-06 (a 2026-12-05 final and a 2026-10-24 baseball game where that day had nothing in
progress). The teams and scores are the real ones. Athlete names, headshots and tracking links
are stripped. What each field did is in `docs/ESPN_DATA.md`.

- `cfbd/` — CollegeFootballData-shaped: `scoreboard.json`, `live_plays.json`, `wp.json`,
  `pregame_wp.json`.
- `espn/` — ESPN site API-shaped: `scoreboard.json`, `summary.json` (opt-in adapter), plus
  `baseball-scoreboard.json`, `college-basketball-scoreboard.json` and `soccer-scoreboard.json`
  (one synthetic board per sport; the soccer league name is made up). `recorded/` holds the
  trimmed live boards.
- `addon/`, `tuner/`, `m3u/` — source fixtures using `example.org`/`example.com` hosts.
- `replay/` — the synthetic Saturday slate used by the replay harness, and `baseline.json`, the
  24-seed eval baseline the regression gate compares against (see `docs/EVAL.md`).
