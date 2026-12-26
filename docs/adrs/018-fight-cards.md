# ADR 018 — MMA fight cards

- Status: accepted (its defaults are in [OPEN_QUESTIONS](../OPEN_QUESTIONS.md), to confirm)
- Date: 2026-12-25
- Deciders: Spectra, on 2026-12-24 (ez-038, after the ez-037 research): UFC and PFL together (2), the site
  scoreboard as the live source with its words in one place (3, 4), the gate at card start (5), an
  `Intermission` between bouts and the return at Round Start (6, 7), which signals raise a bout (8), and no
  boxing (9). The rest is this session

## Context

Every other sport is one game between two teams, with a score and a clock. An MMA card is about a dozen
bouts on one broadcast. A bout has rounds and no score, it can end at any second, and the gap
to the next one is 17 minutes at the median (the UFC cards of 2026).

ESPN sends one event for a card and one competition for each bout. The parser read `competitions[0]`
and wanted a home and an away team, which a bout does not have, so every card was dropped. No card was
on while this was built: nothing about a live bout has been seen yet. The first capture is planned for
January 16, 2027.

## Options

1. **A game for each bout.** Rejected. One stream carries the whole card, so a dozen games would share a
   tile, the pre-start gate would close again before every bout, and the board would list a card a dozen
   times.
2. **A second kind of thing next to `Game`.** Rejected. Tiles, matching, breaks, the director, the
   ranking and both UIs take a `Game`. Each would need a second path.
3. **A card is one `Game` that carries its bouts.** Baseball and soccer carry their extras the same way.

## Decision

We chose option 3.

1. **One card, one game, one tile.** `Game.fight_card` has the bouts. The game's status, round and clock
   come from them (`FightCard::roll_up`). Its two sides are the main event's, so a card keeps its name
   all night, and the screens draw the two in the bout that is on.
2. **UFC and PFL have a board each.** `Board { sport, promotion }` is the key wherever the app keeps
   something per scoreboard. For every other sport it is the sport, as before.
3. **Live state comes from the site scoreboard only,** which its host caches for 8 seconds. The core API
   can be 10 minutes behind. The parts of the card come from the bouts' start times, and a title fight
   from the champion's belt. `docs/ESPN_DATA.md` has the fields and what is not used.
4. **The feed's words are matched in one file,** `fight.rs`: a table of status names, a table of plays,
   one function that reads both, and one for the direction of the clock. An unknown status with state
   `in` is a bout in play. What the January capture has to settle is marked `CHECK 2027-01-16` there.
5. **The pre-start gate (ez-035) is the card's.** It opens at the earliest time on the card, or with the
   first bout that is on. `Game::before_start` needed no change for it.
6. **The gap between two bouts is an `Intermission`,** from the moment the bout is over until the next
   one's fighters come out. The main event waits for its result instead, then the card is final.
7. **The director leaves for the gap and comes back at Round Start.**
   - A featured card is held for the finish and 30 seconds more, on its stream's own time. A finish the
     stream has not shown yet holds any cut, as a score does.
   - It never cuts *to* a card between bouts or on its walkouts, while another game is on.
   - When the next bout's Round Start reaches the stream, the card takes the picture back if it scores
     more than the game that is up. The usual switch barrier does not count against that return, or a
     quiet game would keep the picture until its next commercial. A pick or a pin by the user clears it.
8. **A bout is scored by the round, its place on the card and a knockdown** (`FightRules`), on the scale
   the other sports use. A main event goes from 30 in round 1 to 70 in round 5, 10 more for a title. A
   main card bout starts at 15. Prelims count 0.85, early prelims 0.75. A knockdown adds 15 for a
   minute. Between rounds a bout keeps 0.7 of its score, and the walkouts are worth 5.
9. **Boxing is not built.** No structured feed was found.

What the picture is not used for: a fight's clock is on screen only in a round, so a stream without its
clock is still the fight, not a replay or a commercial. The clock does not set the stream delay either,
because a graphic with the time of a finish looks the same. `Sport::scorebug_stays_up`,
`in_play_commercials` and `has_game_clock` say so in one place each.

## Code anchors

- `crates/endzone-core/src/fight.rs` — the card as one game, and the only place that matches words
- `crates/endzone-core/src/data/espn/mma.rs` — an event becomes one game with its bouts
- `crates/endzone-core/src/model.rs` — `Board`; `Game::before_start`; `Sport::scorebug_stays_up`
- `crates/endzone-core/src/session.rs` — `FIGHT_BOARD_REST_MS` and the rest of the board's reading times
- `crates/endzone-core/src/data/slate.rs` — `bout_just_ended`: how long the finish is held
- `crates/endzone-core/src/director/mod.rs` — leaving for the gap, and the return at Round Start
- `crates/endzone-core/src/director/config.rs` — `FightRules`: what a bout is worth
- `src/lib/fightCard.ts` — the words the screens use

## Consequences

- Good: the gate, matching, news, Add at game start, Watch, the multiview and the phone needed no second
  path. A saved game of another sport reads and writes as before.
- Good: a correction after January 16 is a row in a table or a line in one function, with its test in
  the same file.
- Bad: nothing here has met a live card. The tests edit a real scheduled card into the states the words
  in `fight.rs` expect.
- Bad: vacant, interim and PFL titles look like ordinary bouts, and a PFL stoppage has no method. The
  feed does not send either.
- Bad: the stream delay of a fight is set by hand, as for baseball.
- Open: a bout is a gap from the end of the fight, so the tile can dim before the judges are read out,
  about two minutes later at the median. See OPEN_QUESTIONS.
