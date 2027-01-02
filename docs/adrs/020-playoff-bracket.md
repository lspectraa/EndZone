# ADR 020 — The playoff bracket is drawn from the boards, and a record of each game gives its lines

- Status: accepted (its defaults are in [OPEN_QUESTIONS](../OPEN_QUESTIONS.md), to confirm)
- Date: 2027-01-01
- Deciders: Spectra, on 2027-01-01 (ez-090): a bracket for the College Football Playoff first, opened from a playoff
  or bowl game's page, where a tap opens the game or adds it to the multiview. The rest is this session

## Context

A bracket needs the games of each round, the seeds, the scores, and which winner plays where. It has to come from a
public source with no key, be polite to it, and fit other tournaments later.

What is there (live checks in [ESPN_DATA](../ESPN_DATA.md), "The College Football Playoff bracket"):

1. No address has a whole bracket. Every likely one answers 404, or has only a name.
2. The college football board the app already polls has all playoff games, with seeds, scores and the round. It does
   not say which game feeds which.
3. The core API's record of one game does: `tournamentMatchup`.
4. Other sports have less. Pro football's board has no seeds, no tournament number, and one week at a time.

## Options

1. **Read a bracket page or a third site.** Rejected: one more source to keep working, and nothing keyless was
   found.
2. **Work the whole bracket out from the seeds.** Needs no request. But it is a guess before the teams are known,
   and it can't work for a tournament that has no seeds on its board.
3. **The board for the games, a record of each game for the lines, and the seeds when a record is missing.** More
   parts, but each is checked against the other, and the scores need no polling of their own.

## Decision

We chose option 3.

1. **The games come from the boards.** `BracketBook` takes each drawn `GameView` of a tournament game once a tick.
   So the bracket shows what the rest of the app shows: the same score, and a result only once the stream has
   reached it.
2. **The lines come from the record of each game,** read after the user first opens a bracket: once for each game,
   four at a time, again after five minutes if one did not come. A failed read is not shown and is not a fault of
   the data feed, except a rate limit, which counts as everywhere.
3. **The feed's structure counts only when it adds up:** every game has a place of its own, in the round its
   headline names. Otherwise, and until it is read, the seeds and the headlines give the places. A place no one
   knows is filled in order and gets no line. The line into a round with one game is always drawn.
4. **A winner goes on at once,** before the feed puts it in its next game. Until a game is over, the slot after it
   names the two teams, or the bowl when the teams are not known. A bye is the team that has no game before this
   one.
5. **A tournament is a row** in `TOURNAMENTS`: its sport, the feed's number for it, the words of its headlines, its
   rounds, and the seeds of each line. Nothing else in the core, the shell or the two screens names a sport or a
   tournament.
6. **A bracket is on the snapshot while one of its games is on a board,** and 10 minutes after, as a final can miss
   one poll. That is when the buttons to it show.
7. **Tapping a game opens the page it has everywhere else.** Watch, Add at game start and the numbers are there
   already. A game that is on has Watch in the bracket as well, with the action of Catch me up. A game that no board
   has yet can't be opened.

## Code anchors

- `crates/endzone-core/src/bracket.rs` — the table, the places, who goes on
- `crates/endzone-core/src/data/espn.rs` — `tournament_id`, `bracket_request`, `parse_bracket_spot`
- `crates/endzone-core/src/session.rs` — `bracket_jobs`: what is read, and when
- `crates/endzone-core/src/engine.rs` — `UiSnapshot::brackets`, `GameView::postseason`, `Command::OpenBracket`
- `src/lib/bracket.ts` — the words and where the lines are
- `src/components/bracket/`, `src/mobile/BracketSheet.tsx` — the page and the sheet

## Consequences

- No new polling. Opening the bracket asks for at most 11 small records, once while the app runs.
- The other leagues are in [ADR-021](021-playoffs-for-every-sport.md), with a table of their own.
- To add a tournament the app's boards have whole: a row in `TOURNAMENTS`, a recorded board and a test like
  `another_sports_tournament_is_one_more_row`. A tournament whose board shows one week at a time also needs the
  other weeks' boards, which nothing reads yet. One whose pairs are drawn again after each round leaves `lines`
  empty.
- A bracket with more than one game in its last round, or a best-of-seven series, does not fit the table. A game is
  one matchup. Those are in ADR-021.
- A final that is tied has no winner here. College football can't end that way; a shoot-out in soccer could.
- If the feed renames the rounds in its headlines, those games are placed by their records alone, or not at all. A
  test reads the recorded headlines.

## Verification

- `crates/endzone-core/src/bracket/tests.rs`: recorded boards of 2025 and 2026, byes, sides not known, a stream that
  is behind, a structure that does not add up, and a made-up tournament of another sport
- `crates/endzone-core/src/session.rs`: nothing is read before a bracket is opened, then each record once
- `src/App.bracket.test.tsx`, `src/mobile/MobileApp.bracket.test.tsx`: the way in, the way back, Watch, and no
  bracket
- Live: the semifinals on 2027-01-14 and 15
