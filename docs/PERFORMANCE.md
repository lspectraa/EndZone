# Performance

What keeps EndZone cheap to run, and how to measure it (ez-039). Read this before you add something that
runs every second, draws on every snapshot, or reads every saved stream.

## Rules

**One second on the shell.** The loop ticks once a second, whatever the user looks at.

- A game, and the view the page gets of it, is an `Arc` that stays the same object while nothing in it
  changed. Hand the `Arc` on; do not clone the game.
- An answer that depends on every saved stream or every headline is kept with what it was made from:
  `MatchBook` (which games a stream names), `ClipLinks` (which game a clip shows), `news::relevance::Matcher`
  (teams, leagues and event words, read once per headline). A new pass over all streams belongs in one of those.
- `Tracked<T>` is a value with a stamp. The same stamp means the same value, so a list of 1,000 streams is
  compared by one number.
- Nothing is built at launch that the first screen does not need. The demo engine takes hundreds of
  milliseconds (it plays three hours of games), so only demo mode makes one.

**What crosses the bridge.** The page asks for the whole snapshot once (`get_snapshot` → `{seq, snapshot}`).
After that, a `snapshot` event is a patch: `{seq, base, patch}` with `set`, `in` and `del`
(`crates/endzone-core/src/patch.rs`, `src/bridge/patch.ts`; `fixtures/patch.json` is read by the tests of
both). `Patch::between` names every field of `UiSnapshot`, so a new field does not compile until it is there. A
page that missed an event asks for the whole snapshot again. A value the page polls has a number too:
`list_linear_channels` gets the `rev` the page has, and answers without the list when it is still that one.

**When the page draws.** `App` and `MobileApp` render on every snapshot. What is under them draws when
something it shows changed:

- `applyPatch` keeps every object the patch did not reach, so `memo` works on games, tiles and stories.
- `steady(Component)` is `memo` for a component whose handlers are written in place. **A prop called `on…`
  must be a handler.** A function that is read while drawing needs another name, or the component will not
  draw again when its answer changes.
- Do not pass `snap.now` down. `cardClock`, `pageClock` and `ageClock` (`src/lib/pageClock.ts`) give the last
  time at which a card, a page or a list of stories looked different; the phone's Live uses `useBoardSnap`.
- A page opens with the part in view and draws the rest right after (`useLater`). A row of cards that has
  not been drawn yet is skipped by the browser until it is idle (`useRowRest`).
- An effect without a list runs when its component draws, which is no longer every second. Watch what it depends
  on instead (`FilterBar` has the browser say which section is in view).
- No `:has()` that waits for any element or restyles every element. `src/styles/restyle.test.ts` fails for one.

**What the page loads.** `src/main.tsx` loads one UI, the desktop's or the phone's. The preview's bridge and
its recorded games load in a browser only. `src/boot.test.ts` follows the imports.

**Pictures of the stream.** A sample is read a row at a time: `breaks/ink.rs` keeps one bit per pixel and joins
runs of them, and a crop is read once for its characters and its tokens (`breaks/text.rs`). The searches it
replaced are in `breaks/*/before.rs`, for the tests that compare the two. The search for a see-through
network mark (`breaks/watermark/see_through.rs`) runs for a minute at a time with longer and longer rests, and
stops when it has one.

## Measuring

All of it is offline and uses made-up data: 64 games, 8 tiles, 12 clips, and 0, 200 or 1,000 playlist channels.
Run one at a time on a computer that does nothing else.

```sh
# The engine tick, the feed parsers, headline and stream matching, memory
cargo test --release -p endzone-core --test perf_ez039 -- --ignored --nocapture --test-threads=1
# Picture samples: decoding, the scorebug, the picture watch
cargo test --release -p endzone-core --lib perf_ -- --ignored --nocapture --test-threads=1
# The shell's second, its events, the news, the channel poll, the launch
EZ_PERF_OUT=/tmp/ez-perf cargo test --release -p endzone --lib perf_ -- --ignored --nocapture --test-threads=1
# The built UI in headless Chrome, fed the events the line above recorded
npm run build
node scripts/perf/ui.mjs --dist dist --data /tmp/ez-perf --ui desktop
node scripts/perf/ui.mjs --dist dist --data /tmp/ez-perf --ui mobile
```

- They print times, allocations and bytes, and check nothing about them, so CI does not depend on how busy a
  runner is.
- The Rust harnesses also print a **digest** of everything that came out. A change that only makes something
  faster leaves every digest as it was. Compare them before the times.
- `ui.mjs` slows the CPU down four times for the phone. "Press to paint" is the part in view; the time until
  the whole page is there is printed beside it.
