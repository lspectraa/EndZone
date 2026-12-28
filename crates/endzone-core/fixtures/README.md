# Fixtures

Responses shaped like the public data APIs the adapters read. Tests never call the network.

The files in `espn/` (except `espn/recorded/`), `addon/`, `tuner/`, `m3u/`, `replay/` and `news/`
are synthetic. Every team, score, channel label, play and headline in those is fictional.
`news/` copies the element shape of public feeds (CDATA, namespaces, whitespace) and never their
text. Hosts are reserved names such as `news.example` and `feeds.example.org`. Nothing in the
suite fetches a feed.

`espn/recorded/` is different: trimmed excerpts of public scoreboard and summary responses from
2026-12-06 (a 2026-12-05 final and a 2026-10-24 baseball game where that day had nothing in
progress). The teams and scores are the real ones. Athlete names, headshots and tracking links
are stripped. What each field did is in `docs/ESPN_DATA.md`.

The three `mma-*.json` boards are from 2026-12-24. They keep the fighters' names, because a bout's two
sides are people. Headshots, links and tracking are stripped here too. `mma-ufc-final.json` is UFC 335
and the card before it, `mma-ufc-upcoming.json` the two next ones, and `mma-pfl-final.json` PFL Dubai
and PFL Lyon. **None is of a card that was on.** The tests make a live one by editing the next UFC card
(`edited` in `data/espn/mma.rs`). Put a real one here after the capture of January 16, 2027.

- `espn/` — ESPN site API-shaped: `scoreboard.json`, `summary.json` (opt-in adapter), plus
  `baseball-scoreboard.json`, `college-basketball-scoreboard.json` and `soccer-scoreboard.json`
  (one synthetic board per sport; the soccer league name is made up). `recorded/` holds the
  trimmed live boards.
  `pregame-*.json` are synthetic summaries of a game that has not started, one per sport, with
  the parts that sport's feed sends, and `pregame-malformed.json` has every part broken.
  `scoreboard-pregame.json` is a board with records, a line and a forecast. `final-soccer.json`
  and `final-baseball.json` are synthetic finals. The teams, players and prices are made up.
- `addon/`, `tuner/`, `m3u/` — source fixtures using `example.org`/`example.com` hosts.
- `replay/` — the synthetic Saturday slate used by the replay harness, and `baseline.json`, the
  24-seed eval baseline the regression gate compares against (see `docs/EVAL.md`).
- `patch.json` — pairs of small snapshots and the patch between them. The core writes the patches
  (`patch.rs`) and the page applies them (`src/bridge/patch.test.ts`).
