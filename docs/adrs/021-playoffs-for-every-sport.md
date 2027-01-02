# ADR 021 — Any league's playoffs are read when they are opened, and projected from the seeds until they are real

- Status: accepted (its defaults are in [OPEN_QUESTIONS](../OPEN_QUESTIONS.md), to confirm)
- Date: 2027-01-01
- Deciders: Spectra, on 2027-01-01 (ez-091): a bracket for every sport, opened from the Sports section of the home
  screen with one new button, and a projected one for a sport still in its regular season. The rest is this session

## Context

[ADR-020](020-playoff-bracket.md) draws the College Football Playoff from the board the app polls. That can't be done for
the others (live checks in [ESPN_DATA](../ESPN_DATA.md), "Every league's playoffs"):

1. No board the app polls has a whole postseason of another league. Pro football's has one week, the others one day.
2. Best-of-seven series are many games and one matchup. The format table of ADR-020 has no place for them, for a
   play-in, or for a field that is drawn again.
3. Before the playoffs there are no games to draw at all. There are seeds: in the standings, in the committee's
   ranking, and in the feed's projected tournament field.
4. Nothing keyless has a bracket or a projected one to show as it is.

## Options

1. **More rows in the table of ADR-020**, with more boards polled. Rejected: it polls a month of games for a page that is
   mostly closed, and can't show a season that has no playoff games yet.
2. **A format table with the seeds as the start.** The seeds give the field and the pairs. The same table places the
   real games. Each league is read when it is opened.
3. **A projection that plays the season out** (odds, strength of schedule). Rejected: it would be this app's own
   forecast, and the request was for who is in now.

## Decision

We chose option 2.

1. **Nothing is read until a league is opened.** `open_bracket` with a sport asks for its seeds, then for its games
   when there are some. What was read counts as new for 10 minutes. A day, a month or a season that is over is never read
   again. There is no timer: an open page is read again only when the user opens it again or presses Try again.
2. **The seeds say what to draw.** They come with the league's calendar. In the regular season the seeds are
   put in the league's format: that is the projection. From four days before the first round the games are
   read too, and the real bracket takes over as soon as its first round has its teams. Between two seasons it is the last
   one that was played, with a line that says so.
3. **A projection and the real bracket are never on one page.** `PlayoffView.projected` says where the seeds are from.
   Only a projection has it, and it always has a time (`as_of`). A projection has no scores, no dates and no buttons.
4. **A league is a row** in `LEAGUES` (`playoffs/format.rs`): rounds and their lengths, the words of its headlines, the
   places, the pairs, and which boards have its games. The reading and the drawing are the same for all.
5. **The score of a series is the number of finished games won,** counted from the games. The feed's own tally is the
   one after each game, so a finished game in a stream that is behind would be given away.
6. **Scores of a game on a board come from the board,** with its stream delay, as in ADR-020. A winner moves on only
   when the game that decided it is over on screen, or the next game has started.
7. **College basketball uses the feed's projected field,** not its standings: a committee picks the field. **College
   football uses the committee's ranking,** or the AP poll before there is one, and keeps the 12th place for the best team
   from outside the four big conferences when none is in the first twelve.
8. **The Premier League and MMA have no bracket.** The first is decided by its table, and in the other nobody moves on.
9. **The College Football Playoff on the boards is still drawn by ADR-020.** Its ways in, its page and its polling are as
   before. The button shows the same bracket, and reads nothing for it.
10. **One button with a picker,** not one for each sport: the chips of the section are filters, and a phone has room for
    one more of them. It opens the league that is filtered to, else one with a bracket on the boards, else the first.

## Code anchors

- `crates/endzone-core/src/playoffs.rs` — what is read and when, which bracket is shown
- `crates/endzone-core/src/playoffs/format.rs` — the table, and who has which place
- `crates/endzone-core/src/playoffs/draw.rs` — the ties, the series, who goes on
- `crates/endzone-core/src/data/espn/playoffs.rs` — the addresses, and the seeds out of three kinds of answers
- `crates/endzone-core/src/session.rs` — `playoff_jobs`: four reads at a time, failures kept quiet
- `crates/endzone-core/src/engine.rs` — `UiSnapshot::playoffs`, `Command::OpenBracket`
- `src/lib/playoffs.ts` — the words, which league, and the parts of a large bracket
- `src/components/bracket/Playoffs.tsx`, `BracketPage.tsx`, `src/mobile/BracketSheet.tsx` — the page and the sheet
- `src/components/live/FilterBar.tsx`, `src/mobile/screens/LiveBoard.tsx` — the button

## Consequences

- An open bracket costs one answer of 165–490 KB in the regular season, and up to 2 MB once during or after the playoffs.
- To add a league: a row in `LEAGUES`, its addresses in `data/espn/playoffs.rs`, recorded answers, and a test that its
  seeds give a first round that was really played.
- **A league that changes its format needs a change here.** The table has the formats of 2026–27, among them the
  76 teams of the 2027 college tournament. A real game the seeds do not explain is shown in its round, without lines.
- A college conference that is renamed or joins the big four needs a change to `BIG_CONFERENCES`.
- If the feed changes the words of its headlines, those games are missing from the bracket. Tests read recorded ones.
- Brackets always read the built-in leagues, also when another board path is typed in Settings.
- A game that is on no board keeps the score it had when the bracket was opened. The page says so, with the time.

## Verification

- `crates/endzone-core/src/playoffs/tests.rs`, on recorded answers: a projection of each league, the real
  2025–26 brackets of all six, byes, the play-in, the NFL's second draw, series, a stream that is behind, what is read and
  how often
- `src/App.playoffs.test.tsx`, `src/mobile/MobileApp.playoffs.test.tsx`, `src/lib/playoffs.test.ts`
- Live: the NFL from 2027-01-11, the college tournament from 2027-03-14, the play-in and the series from April 2027
