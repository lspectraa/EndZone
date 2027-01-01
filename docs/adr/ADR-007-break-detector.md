# ADR-007: Hybrid break detector (data prior + scorebug confirmation)

**Status:** Accepted · 2026-11-14 · Finals part amended by ADR-016 (2026-12-10)

## Context
Media timeouts aren't logged as plays. Breaks follow natural stoppages (kickoff, score/PAT, change
of possession, quarter end, team timeout, the Q2/Q4 2:00 mark) and run 2:00–3:20 (halftime ≈ 18
min). Data alone sees breaks late; the on-screen scorebug disappearing is the best video cue.
DRM tiles can't be inspected.

## Decision
Per-tile FSM: `LIVE → LIKELY_BREAK → BREAK → LIVE`.
1. **Data prior (every tile):** a stoppage puts the tile in LIKELY_BREAK; no snap for ≈ 45 s →
   BREAK; the next snap (shifted by the tile's stream delay) → LIVE.
2. **Scorebug confirmation (unencrypted tiles only):** a pure function over downscaled grayscale
   frames: normalized template match inside a user-drawn box. Missing 3/3 samples → BREAK, back 2/2
   → LIVE (often before the next play reaches the feed).
3. **Boundary hints:** a black frame or silence while LIKELY → BREAK immediately.
4. Low confidence never goes beyond LIKELY (no mute). Confidence and plain-words evidence are
   exposed ("94% sure · scorebug gone 3/3 · no snap 47s").
5. Countdown seeded from pod length; shows "Back any moment" instead of going negative.
6. Manual overrides "It's back" (B) and "Not a break" (N) are logged as labelled examples for the
   replay harness.

## Consequences
DRM/provider tiles return late (data-only) and the sources panel says so. Frame sampling for the
scorebug requires access to decoded frames (hls.js canvas readback or mpv screenshots).

## Addendum (2026-11-16): baseball stoppages

Baseball has no snaps and no play feed. The slate reads cues from consecutive scoreboard
boards, and any movement in the count, outs, runners or score counts as a pitch, which clears
a stoppage the way a snap does.

- **Half-inning end** (the third out, or the half flipping): prior 0.95, pod 2:15. A data-only
  tile calls the break after 20 s with no pitch, sooner than football's 45 s, because the third
  out is an explicit cue. On a decoded tile the scorebug decides, as before.
- **Pitching change inside a half**: not a stoppage since 2027-01-01 (see the last update). It was
  one, with a prior of 0.8, a pod of 2:05 and a toggle.
- **Review**: an on-air hold. The tile goes LIKELY with the chip showing but never mutes, and
  the next pitch clears it.
- **Mound visit**: not a stoppage.
- **Weather delay**: `BreakState::Delay`, muted, with a lower-third band "Back when play
  resumes" and no countdown. It respects the stream delay going in and coming out.
- **Postponed**: handled like a final (final card; the user decides).

A run never takes the football try/score path. Inning numbers are not halftimes.

Decoded baseball tiles have no game clock to line up against, so the picture can't learn their
stream delay; the user sets it per tile.

## Update (2026-11-18): finals stay until the user decides

**Superseded in part on 2026-12-10 by ADR-016:** finals close themselves again, now after
1:00 with a visible countdown, Keep watching (stops the countdown) and Close now. The rest of
this update stands: the director never features a final, and R11 (a kept final is audible
when it holds the audio tile) is unchanged. The text below is the record of 2026-11-18.

Approved by Spectra on 2026-11-18. A final tile no longer closes itself after 10 minutes
(`FINAL_CLOSE_MS` and the pending-close path are removed). The final card offers Keep watching,
Swap in a live game and Remove tile; the director still never features a final. The audio rules
R1–R10 are unchanged, with one exception (R11): a final the user keeps watching is audible when
it holds the audio tile. `keep_stream` only applies to a final. If the final had the audio when
it went final, the UI follows `keep_stream` with `set_audio_tile` (audio-follow turns off);
otherwise Keep watching keeps the picture only.

## Update (2026-12-05): the game clock decides, not any text

The picture watch used to call the scorebug "on" whenever a still plate showed any number. A
commercial's "SAVE 25%", a phone number, a channel number or a promo time ("SAT 7:30") kept the
tile live and could end a break early. Now the game clock decides (`breaks/picture.rs`, the
same path for the desktop's system OCR, the built-in reader and ML Kit on the phone, which all
arrive as `ScreenWord`s):

- **Clocked stream.** A stream becomes clocked once its game clock has been seen running: two
  reads where the clock moved by 1–20 s on a still plate. A promo time never ticks, so it can't
  teach this. Sports with no game clock (baseball, `Sport::has_game_clock`) never become clocked.
- **On a clocked stream** the scorebug is on only when the frame shows the game clock (running,
  stopped or 0:00), a halftime mark, an overtime mark (football overtime has no clock), or a
  score pair (not lower than the last score read beside the clock; the engine checks it against
  this game's totals). Other text, digits included, is a missing scorebug, i.e. break evidence.
  `PictureUpdate.clock_expected` says the rule is in effect, and `game_graphic_on` returns
  `Some(false)` for a clocked frame that shows only text.
- **Stopped clock:** still the scorebug (timeouts, reviews). `clock_stuck` stays a finals cue
  only. **0:00:** still the scorebug; it does not hold back a period break.
- **The game clock** on a clocked stream is a time within 20 s of the last game clock (it stops
  for a commercial, so the return matches), or one where the period moved forward, or within 20 s
  of the feed clock at the stream delay, or one a second read moved from (a running clock). Right
  after a scorebug frame, one read that jumped keeps the previous time, as on any stream; a time
  that then does not move is dropped. A promo's period word is not taken as the period.
- **Not clocked yet** (first samples, baseball, a clock font the reader can't read): the old rule,
  a number on a still plate.

Because only game-graphic frames count as "scorebug up", an ad banner can no longer lock the
scorebug box or teach the network mark.

Highlights and replays (the scorebug gone, a REPLAY/HIGHLIGHT tag or a trusted network mark on
screen) are not misses, and a black frame or silence during one does not confirm a LIKELY; see
ADR-011's 2026-12-05 update.

## Update (2026-12-05): commercial detection off wins

Spectra's per-stream toggle (`Command::SetCommercials`, `Tile`/`Source.breaks_off`, merged from
main at 6ae6bf7) and a linear channel (`linear`) turn commercial detection off for a stream. The
detector knows it per tile (`BreakDetector::set_commercials_off`). The engine sets it from
`breaks_off || linear` before the detector reads anything for the tile, and at every tick:

- **Nothing calls a commercial or a likely break there.** `set` refuses LIKELY_BREAK and BREAK.
  Scorebug and highlight samples, a quiet picture with no period status, and black-frame or
  silence hints are ignored. A stoppage in the feed leaves the tile live. The engine applies
  the flag before it routes a feed event, not only at the next tick, so a kickoff in the first
  poll after a saved toggle cannot call one. The clock rule and the highlight path both sit
  behind this, so neither can call a commercial, end one or learn that
  the network mark leaves for commercials while detection is off. The picture watch still reads
  the game clock, because it syncs the delay.
- **Halftime, intermission, a delay and the final** apply as before.
- **A change either way starts the picture evidence over:** the miss run, a highlight, the
  replay-return count and a pending return check. A highlight or a miss run from before the
  change is not stranded. Turning detection off also drops a commercial call
  (`release_commercial`, which now clears a highlight read during the call). The engine's own
  guard from 6ae6bf7 stays.
- **The director** does not take the learned mark going away as "off air" (`Other`) for such a
  tile.

## Update (2026-12-06): college basketball and soccer

Commercial detection is explicit per sport.

- **College basketball** (`Sport::CollegeBasketball`, two 20-minute halves) takes media
  timeouts at the first dead ball under 16, 12, 8 and 4 minutes of each half (official;
  `Sport::media_timeout_marks`). The scoreboard has no timeout flag — a live board on
  2026-12-06 put only a last play and a win probability in `situation` (`docs/ESPN_DATA.md`) —
  so the slate cues `Cue::MediaTimeout` when the clock passes a mark on one poll and stands
  still on a later one, once per mark. The detector turns it into `Stoppage::MediaTimeout` (prior 0.9, pod
  2:30): LIKELY, then BREAK on a provider tile after 45 s with no play, or on the scorebug on a
  decoded tile. Halftime (status, or the end of the 1st half) and the break before overtime
  (an intermission) are as for the pro game.
- **Soccer** (`Sport::Soccer`) takes no commercials while the game is on
  (`Sport::in_play_commercials` is false). `BreakDetector::no_commercials` is the one check:
  detection off for the stream, or a sport without in-play commercials. On a soccer tile a
  feed stoppage, a period end, a scorebug miss run, a stale network mark, a quiet picture with
  no period status, a black frame and silence never call LIKELY_BREAK or BREAK. Unlike detection
  off, the scorebug is still read, so a replay without it is scored as a highlight. Halftime,
  the pause before extra time (an intermission), a delay and the final still apply. The clock
  counts up: the feed clock is passed to the picture in scorebug form (`Game::match_secs`), a
  time past 20:00 is only read when the feed's clock is past it too, and stoppage time counts
  as the clock running.
- **`breaks_off` and `linear` win exactly as for the other sports:** no LIKELY_BREAK or BREAK,
  the clock rule and the highlight path ignored, halftime, delay and final still apply (a
  linear channel stays on air), and Auto and the phone's screens treat the tile as on.

A final is still a break state. It leaves the grid on its own after 1:00 unless the user keeps
watching (ADR-016). The detector does not start that countdown; the engine does, from the
injected clock.

## Update (2026-12-18): a clock under a minute

Under a minute the scorebug writes `:51`, with no leading zero. Windows OCR often misses that
clock on the bottom band at its captured size, and the play clock beside it (`40`) is the
number that comes back. When the first read has no clock, the shell reads the band again at
twice the size and keeps only a clock word from that read (`looks_like_clock` in
`src-tauri/src/ocr.rs`). A bare `40` is not kept.

The text engine may also drop the leading colon and return `51`. The picture watch puts the
colon back only when the frame shows one packed against those digits
(`restore_subminute_clock` in `breaks/picture.rs`). A nearby number joins the clock only when
it is packed against the colon the same way. `.51` is the same clock with the colon read as a
dot. Bare seconds with no packed colon stay a number, so the play clock does not become the
game clock.

Code anchors: `src-tauri/src/ocr.rs` (`looks_like_clock`),
`crates/endzone-core/src/breaks/picture.rs` (`restore_subminute_clock`, `clock_from_tokens`).

## Update (2026-12-25): MMA

An MMA card has no commercials to find in play. A bout, the minute between two rounds and the walkouts
are on the air, whatever the scorebug does. The gap between two bouts is an intermission with a cause of
its own (`Stoppage::BetweenBouts`). It has no countdown, because even the middle half of the gaps in 2026
ran from 12 to 21 minutes: the tile says "Back at the next bout". See
[ADR-018](../adrs/018-fight-cards.md).

## Update (2026-12-26): a partly read clock is not a clock

On a real phone the scorebug said `1ST 6:46` and the tile said `0:07`, and commercials were called during
play (ez-040). Two things were wrong.

- **The wrong reader.** ML Kit failed on every frame in release builds ([ADR-012](ADR-012-android.md), point 9),
  so the built-in reader read every game. It is made for the demo's block letters and gets a few digits of a
  real scorebug right. Android now skips a frame ML Kit could not read, as Windows does when it has a text
  engine.
- **A colon with one digit.** That reader made `:7` out of `6:46`, and the rule for `:07` took it as seven
  seconds. A scorebug always has two digits after the colon, so one digit there is a time that was only partly
  read, and is dropped. `:7.3` and `7.3` still are 7 seconds. The same half-read times went `:7`, `:4`, `:7`
  from frame to frame, which looked like a running clock, and once a stream has a running clock a scorebug
  without one counts towards a commercial. That was the false `BREAK 0:05`.

Android also reads a band a second time at twice the size when the first read has a number and no clock,
much as Windows has done since 2026-12-18.

Code anchors: `crates/endzone-core/src/breaks/picture.rs` (`colon_seconds`), `src-tauri/src/ocr.rs`
(`read_or_rest`, `add_missed_clock`).

## Update (2027-01-01): a pitching change is not a break

Spectra (ez-089): "do not count pitching changes as breaks going forward." `Stoppage::PitchingChange`, its
setting and `BreakConfig::pitching_change_breaks` are gone. The slate still reads the change
(`Cue::PitchingChange`), and the detector does nothing with it, as with a mound visit.

- **A tile with no picture to read** stays live through a pitching change, also when the broadcast goes to
  a commercial. Nothing else in the feed tells the two apart.
- **A tile with a picture** still calls a commercial it sees: the scorebug is gone for eight samples. That is a
  real commercial, and the change has no part in it.
- **The other baseball breaks** (the half-inning end, a weather delay, a final) are as they were. A change on the
  board during the half-inning commercial neither ends it nor starts it over.

The cost in the replays is in [EVAL.md](../EVAL.md), "Baseball refresh for pitching changes". Code anchor:
`Cue::PitchingChange` in `crates/endzone-core/src/breaks/mod.rs`.
