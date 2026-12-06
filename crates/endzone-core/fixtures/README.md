# Fixtures

Synthetic, hand-written responses shaped like the public data APIs the adapters read.
**Every team, score, channel label and play is fictional.** No fixture was recorded from a live
endpoint, and tests never call the network.

- `cfbd/` — CollegeFootballData-shaped: `scoreboard.json`, `live_plays.json`, `wp.json`,
  `pregame_wp.json`.
- `espn/` — ESPN site API-shaped: `scoreboard.json`, `summary.json` (opt-in adapter), plus
  `baseball-scoreboard.json`, `college-basketball-scoreboard.json` and `soccer-scoreboard.json`
  (one board per sport; the soccer league name is made up too).
- `addon/`, `tuner/`, `m3u/` — source fixtures using `example.org`/`example.com` hosts.
- `replay/` — the synthetic Saturday slate used by the replay harness, and `baseline.json`, the
  24-seed eval baseline the regression gate compares against (see `docs/EVAL.md`).
