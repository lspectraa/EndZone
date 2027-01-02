# Changelog

All notable changes to EndZone. Dates are UTC.

## [Unreleased] — Brackets for every sport (ez-091, 2027-01-01)

- **Brackets is a new button with the sports on Live:** last in the row on the desktop, first on the phone. It opens the
  playoffs of the NFL, NBA, MLB, NHL, NCAA Football or NCAA Men's Basketball, and you can go from one to the next there.
- **In the regular season it is a projection:** who would play if the season ended now, with each league's own rules for
  divisions, wild cards, byes and the play-in. It says Projected, what it comes from and from when.
- **Once the teams are set it is the real bracket,** and the projection is gone. In the off-season you see the last one,
  with its champion.
- **A series shows the games won,** which game is next or on, and the points of the one that is on.
- The NCAA tournament is shown by region, then from the Elite 8 on. On the phone it is a round at a time.
- College basketball uses ESPN's projected field, and college football the committee's ranking or the AP poll.
- The Premier League and MMA have no playoffs, so they have no bracket.
- A bracket is read when you open it, and not in the background. If it can't be read, the page says so, with Try again.
- The College Football Playoff works as before, and is now behind this button too.

## [Unreleased] — Finals look final (ez-092, 2027-01-01)

- **A finished game says FINAL on its thumbnail,** in the place of the clock: on the cards of Home on the desktop and
  the phone, beside the score of the latest final on the phone, and on the small tiles under On the multiview. Those
  said Break before.
- **The picture behind it goes grey.** On the desktop it kept its full colors. On the phone it was grey already, but so
  were the logos; now the logos, the score and the text stay clear.
- Overtime reads Final / OT. A baseball game with extra innings says how many, as in Final / 11, and no longer OT.
- A fight card has its result in the middle, so Final is in a light tag at the top.
- A thumbnail turns final only when your stream has reached the end, like the score. Live, upcoming and postponed games
  look as before.

## [Unreleased] — Playoff bracket (ez-090, 2027-01-01)

- **The College Football Playoff has a bracket:** every round, with seeds, scores, the clock of a live game, and a line
  from each game to the winner's next one. Winners move on as soon as their game ends.
- **Open it from the page of any playoff or bowl game,** with Playoff bracket. During the playoff it is also on Live: at
  the right of the jump links on the desktop, and as CFP bracket on the phone.
- **Tap a game to open its page.** From there you can watch it, or add it at the start. A game that is on also has
  Watch in the bracket, which puts it on the multiview.
- A team with a bye, a side that waits for a winner, and a game with no date yet each have their place. A slot says whose
  winner comes there.
- On the phone the bracket is one round at a time, and the whole tree when you hold it sideways.
- A bracket shows a result only when your stream has reached it, like every other score.
- On the phone, a game's page opened from Catch me up had no title and no close button to see. It has both again.

## [Unreleased] — No more Baseball settings (ez-089, 2027-01-01)

- **The Baseball section is gone from Settings,** on the desktop and the phone. It had two switches, and both are now
  fixed. What you had saved for them no longer counts.
- **The no-hit watch is always on,** also if you had turned it off.
- **A pitching change is never a break.** The tile keeps its sound, and the director doesn't leave the game for it. If
  the picture shows that a commercial is on, the tile still goes to a break. Breaks between half-innings are as before.

## [Unreleased] — Remove clears Sources too (ez-088, 2027-01-01)

- **Removing a game on the phone also takes its stream out of Sources.** Before, the tile was only off the screen: the
  stream stayed in Sources, and the game could be back after five minutes. Now it stays away, also after a restart,
  until you open it again.
- **Remove on the desktop follows the same rule.** A removed game no longer opens by itself from another stream you
  saved. And only the game's own stream goes: removing a tile with a channel used to delete that channel from your
  playlist.
- Channels, networks, playlists, add-ons and tuners stay in Sources. A channel you removed from the multiview doesn't
  open by itself until you open it again.
- A game you remove before it starts doesn't open at the start.
- Settings › Diagnostics lists what you removed, with "you removed it".

## [Unreleased] — The phone removes any tile (ez-087, 2027-01-01)

- **Remove tile works on every tile, every time.** The main game could refuse to go while the other games were in a
  commercial, delayed, over or had no score, and "… is still leaving · try again in a moment" came up when you tried
  again. It is now gone at once, and its sound goes to the next best game on screen.
- **It stays off.** The director brought the main game back 30 seconds after you removed it. Now it leaves a removed game
  alone for five minutes, and one you swapped out for 20 seconds, big moments included. Open the game to have it back
  sooner.
- Swap game on the main game puts your pick on that screen at once, also when its game is in a break.
- A tile that closes by itself leaves nothing behind for the next game that gets its place.

## [Unreleased] — Old games leave the multiview and Sources (ez-087, 2027-01-01)

- **A game that ends now closes on every tile.** The Final card counts down for a minute, and the tile is free. Before,
  the tile lost its game as soon as the scoreboard said "final", so the countdown never began: the stream stayed, and
  was back after every restart.
- **No game stays for more than 12 hours.** EndZone saves when each stream was opened, and the clock goes on while the
  app is closed or the computer sleeps. Pinned games and ones you keep watching go too. Networks and channels with no
  game stay.
- **Old games are gone before the multiview shows after a start.** A saved game waits up to five seconds for the
  scoreboard, so one that ended while the app was closed doesn't come up first.
- **The game's stream leaves Sources with it:** a stream an add-on found for it, or a link named after the two teams. Your
  playlists, add-ons, tuners and channels stay.
- A postponed or cancelled game closes the same way. A delayed one stays.
- A game that was removed doesn't open by itself again. You can still open it.
- **Settings › Diagnostics says which games were removed, when, why, and since when they were open.** Each tile there
  shows when it was opened. Both are in the copied report.
- Screen readers hear about every tile that closes. Before, the phone said nothing and the desktop only the first time.
- After this update, streams you saved before it count as opened at the update.

## [Unreleased] — The release workflow guards the signing keys (ez-086, 2027-01-01)

- **The Android release key no longer shares a job with the build.** One job builds an unsigned APK and has no secrets. A
  second one signs it, deletes the key file right away and adds the APK to the draft. Releases have the same files as
  before.
- Every GitHub Action in the release workflow is pinned to an exact commit, so a moved tag can't bring in other code.
- The workflow's token can only read, except in the jobs that push the tag or work with the draft.

## [Unreleased] — Multipliers for sports and teams (ez-085, 2026-12-31)

- **Settings › Multipliers turns a sport or a team up or down for the director,** on the desktop and the phone. Each
  of the eight sports has a number from 0× to 3×, and so does every team you add, up to 40. 1× changes nothing, and
  that is where everything starts.
- A game's score is multiplied by its sport's number and its team's. When both teams have one, the higher one counts.
  Your favorite bonuses are part of the score, so they go up and down with it.
- **At 0× a game is on the big screen only when nothing else is on,** and its big moments don't cut in. Your own pins
  and clicks still work.
- **Reset to defaults** puts everything back to 1×, with an undo.

## [Unreleased] — A tile says when it is finding a stream (ez-084, 2026-12-31)

- **A tile with no moving picture tells you why.** A small note says "Finding a new stream…", "Loading stream…" or
  "Reconnecting…" on the desktop and the phone, in every layout: when a stream fails or freezes, when you ask for
  another one or swap to a game with no stream yet, and while a new one starts.
- **The picture stays in view.** The note replaces the cover that hid the whole tile during a search. It is in the
  picture's corner while the picture moves, and in the middle while there is none, it stands still or a break has the
  corner.
- It waits half a second, so a quick change shows nothing, and it is gone when the picture is back or the tile shows
  an error.
- Screen readers announce it, and with reduced motion it stands still.

## [Unreleased] — Signed Android builds in the release (ez-077, 2026-12-31)

- **Releases get an Android APK.** The release workflow builds it for arm64 phones after the Windows and macOS
  installers, signs it with EndZone's release key and adds it to the same draft with `android-latest.json`, which the
  phone's updater reads.
- The build stops when a signing secret is missing. A manual run no longer falls back to a debug-signed APK, and the
  workflow refuses to upload one.
- The workflow checks the APK and its manifest on the draft, because a published release can't be changed.
- The README has the steps to install the app on a phone.

## [Unreleased] — The scorebug next to the picture, and Side by side again (ez-083, 2026-12-31)

- **The score moves off the picture when there is room above or below it,** on desktop and on the phone, both ways
  round. It becomes a bar along the edge of the picture: a team at each end with its logo and its color, and the clock
  between them. The games themselves stay where they are and as large as they were.
- Without that room, the score is in the picture's top-left corner as before. That goes for a game between two others,
  and for a picture that fills the screen.
- **While the controls are open, a score below a picture goes back to its corner.** It returns when they close.
- The buttons of a tile and the small pin of a pinned one are in the corner of the picture, not on the score or in the
  black above the picture. They stay where they are when the control bar opens or closes.
- **Side by side (2 × 1) is back on the desktop.** It is in the Layout menu and on `G`, and a Side by side you had saved
  counts again. It shows the whole picture until you pick another Picture setting.
- **Auto puts two games side by side,** on the desktop and on a phone held sideways. A pinned game still gets the large
  tile, Focus on one game still shows one, and a third game in a commercial still has its place. With two games there
  are no spare tiles for headlines.
- The phone has team logos in the bar. Where a team has none, its letters stand alone.
- **On the phone, the red outline is around the picture itself,** as on the desktop, and not around the black beside it.
  It follows the picture when you turn the phone, open the controls, or change the layout, the stream or the Picture
  setting. The score in the corner, the pin and a break's label are on the picture too, where the outline would cross
  them.

## [Unreleased] — Even volume, hidden tile controls, more switches (ez-082, 2026-12-31)

- **Streams play at the same volume.** A quiet stream is turned up much further than before (up to 24 dB instead of 7.6),
  and a loud one is turned down. Each stream is measured the way broadcasters do it, which leaves out pauses and whistles.
- The volume is right as soon as the sound moves to another game. Streams on mute are measured in the background, and each
  one starts at the level it had last time. Before, every switch started from scratch and took several seconds.
- A limiter and a ceiling keep a boosted stream from distorting, also with several streams on at once.
- **The buttons on a multiview tile stay hidden until the pointer is over their corner.** Before, a pointer anywhere on
  the tile brought them up, so they were always there with one stream on screen. A tap on the tile shows them for 4
  seconds, and Tab or a controller shows them too. A pinned tile keeps a small pin in the corner.
- **The director switches games more often:** about 12% more on a full football slate and 14% more in baseball. Right after
  a switch a game is as hard to replace as before. From 15 seconds on it gets easier, and the game it just left has to be
  clearly better to come straight back. Your Switch margin and Stickiness settings keep their values.
- **The switch for a big play lands at least 10 seconds before the play starts on your stream.** It used to come 10 seconds
  before the score reached your stream, so the play was often already on. Auto's one-game layout keeps to the same 10
  seconds. EndZone has to know of the play first: a stream less than about 20 to 35 seconds behind the score feed gets
  the switch as soon as the feed has the play.
- **The outline of the tile buttons is whole.** The slanted corners were cut off.

## [Unreleased] — Scores under the logos on the phone (ez-081, 2026-12-31)

- **Each team's score is right below its own logo** on the phone's game cards: on Live, in Your teams, in Recommended
  today and in All games. The two scores stood between the logos and ran into each other, sooner with a larger font size.
- Three-digit scores fit on the narrowest cards, and the clock has a line of its own under both scores.
- The pictures on these cards are 8px taller. The desktop's cards are as they were.

## [Unreleased] — Auto layout focuses on one game (ez-080, 2026-12-31)

- **Auto shows one game alone when it matters.** With several games on, it goes to the Focus layout while the featured
  game scores far above every other one, or a big moment is coming up in it: the two-minute drill, overtime, a scoring
  chance in a close game late, or a score that is about to reach the stream. Then your usual Auto layout is back.
- It stays for at least 20 seconds and waits 15 before the next time, so the layout doesn't jump.
- Every game stays in view while you have one pinned, while another game has a big moment of its own, and while a final
  is counting down. A layout you picked yourself never changes.
- On the phone it works held sideways. Upright, the games are already as wide as the screen.
- **Focus on one game** in Settings › Director turns it off. On the phone it is in Settings › Multiview.

## [Unreleased] — Your teams in Recommended today, and the top of Live (ez-078, 2026-12-31)

- **Your teams' games are always in Recommended today,** on desktop and on the phone. A full list left them out, for
  example under eight NFL games. They keep their place in the order, the list stays at 8 games, and Watch in multiview
  opens them like the rest.
- **The gold outline goes all the way around the featured game** when it is one of your teams'. On the desktop its lower
  edge was hidden under the picture.
- **The filter bar and the section links are at the very top of the desktop's Live page** before you scroll, too. There
  was a gap above them.

## [Unreleased] — Android fixes for the first phone release (ez-077, 2026-12-30)

- **Tuners, playlists and add-ons at home keep working on Android 17.** The app now targets Android 16, because Android
  17 closes the home network to newer targets unless the user allows it.
- **A new font size or display size no longer reloads the app** in the middle of a game, and the notification's
  buttons go on working after it.
- **Starting and stopping a game quickly** no longer risks a crash in the playback service.
- **On Android 7 to 11, Back on the first screen leaves the app running,** as it does on newer versions.
- **The README, the security page and Settings › About say what Google ML Kit sends.** It reads the score on the phone
  and reports usage and performance metrics to Google. The README and the security page said "no telemetry" before.
- Android 7.0 is the oldest version the app installs on. The docs said Android 8.
- The app is built for phones with 16 KB memory pages.
- Settings › Notifications shows the answer to the permission prompt right away.
- An update download that stands still for a minute ends with an error. Before, it could wait forever.
- A release build can take its signing key from environment variables
  ([docs/android.md](docs/android.md#release-signing)).
- The add-on card in Settings › Sources and the docs say "add-on install link".

## [Unreleased] — Spacing and alignment on the News page (ez-079, 2026-12-31)

- **The sections of the News page no longer touch.** On the desktop the filters and the first day had no gap between
  them. Now every section is the same distance from the next, on the desktop and the phone, and the cards inside a
  section are a little closer together than the sections are.
- **Your feeds lines up with the filters,** at the top of the page and while it scrolls. The page's header goes across
  both columns.

## [Unreleased] — The desktop's final-score screen on the phone, and a new README (ez-073, ez-017, 2026-12-30)

- **When a game ends, the phone shows the same final-score screen as the desktop:** the two teams' colours, their
  marks and scores with the winner's on paper, and the countdown with Keep watching and Close now. The phone's own
  box and the small Final plate are gone.
- It is on every game on screen and fits its size. On the smallest tiles the teams and the score are in the score bug
  above it.
- **A hidden result stays hidden.** The phone's old box gave the margin away. A postponed game now says Postponed.
- Keep watching shows "Keeping it open" for 6 seconds, then the Final tag, as on the desktop. Swap in a live game and
  Close final are in the game's menu.
- The README describes the app as it is now.

## [Unreleased] — Fixes to stream recovery and Moments (ez-075, 2026-12-30)

- **A frozen stream that then fails completely waits for the search.** EndZone was already looking for another
  stream of the game, and the error could start a second search or give the tile to another game too early. The error
  now shows only when the search finds nothing. On desktop and phone.
- **A stream found for one game no longer lands on another.** When a tile changes its game or its stream during the
  search, the search is dropped and the tile keeps what it has.
- **Moments has goals and late baskets that come within a minute of another score.** Before, the second one was
  missing from the list.
- "Finding another stream" goes away when the search ends, also when the tile was matched to another game meanwhile.

## [Unreleased] — A tile menu under your thumb on the phone (ez-072, 2026-12-29)

- **Holding a game in Multiview opens a dial in the corner,** not a list over the whole screen. The game you held
  lifts out of its way, and the others stay in view. It opens at the bottom left for a game in the left column
  and at the bottom right for any other.
- **Swipe along it to turn it, and tap any action you see.** The action does not have to be in the middle first.
  It has the same actions as before, and Back.
- **Remove tile has to be held** for a bit more than half a second, so a slip can't take a game off. With a
  keyboard, a controller or TalkBack it asks first.
- The dial ticks lightly as it turns, on phones that can. The app asks for the vibration permission for this;
  Android does not show a prompt for it.

## [Unreleased] — A cleaner title bar on the desktop (ez-074, 2026-12-29)

- **The title bar is plain.** The grainy noise texture over it is gone.
- **On Windows, the window buttons reach the edge.** There was an empty strip to the right of Close. Close now
  sits in the corner of the window, so moving the pointer all the way there and clicking works.

## [Unreleased] — Day summary (ez-065, 2026-12-29)

- **When the day's last game ends, a short summary comes up:** the biggest swings (wins from far behind), the
  upsets, and how your teams and fighters did. Each result can open its game page at the scoring plays.
- It is first under the top event on Live and at the top of Moments, on desktop and phone. When the multiview is
  empty, Day summary is next to the button that leaves it. It stays until the next day's first game starts.
- A swing needs EndZone to have been open while it happened. A day with no swings, no upsets and none of your
  teams has no summary.

## [Unreleased] — Moments: what happened across the slate (ez-056, 2026-12-29)

- **Catch me up opens Moments,** a list of today's big moments from every game on the board, newest first:
  touchdowns, field goals, goals, lead changes, turnovers, explosive plays, and the knockdowns and finishes of a
  fight card. Each has the game, the clock, the score and the time. Before, the button opened the top game.
- **Show this game** puts the game on the multiview, or makes it the main one when it is already there.
  **Scoring plays** opens its page at them, and Back returns to the list.
- On the desktop it is on Live and in the multiview's side panel, and What you missed on Live has the newest
  five. On the phone it is on Live and in the multiview's Controls.
- A game on a tile adds its moments when its stream gets there, not before. The list is for one day, and starts
  again with the next day's first game or when EndZone is restarted.

## [Unreleased] — A picture setting for each tile (ez-071, 2026-12-29)

- **Picture is in the tile menu,** next to Mute and Pin, with Fit, Fill, Stretch, Zoom, 4:3 and 16:9. What you
  pick is for that tile's stream only. Use default puts it back on the setting the other tiles share.
- **A pick no longer becomes the default for other streams.** To change the default, pick a picture and then
  choose Set as default in the same menu. Tiles without their own picture follow it at once.
- What you had picked for a stream stays, and the default stays what it was. On desktop and phone.

## [Unreleased] — A frozen stream keeps its game (ez-054, 2026-12-29)

- **A frozen stream no longer costs you the game.** EndZone reloads the stream at the live point first. If it
  freezes again within two minutes, or the reload brings no picture in 20 seconds, EndZone looks for another
  stream of the same game. Only when there is none does the tile go to another game. Before, the tile
  went to another game right away. On desktop and phone.
- If no other game can take the tile either, the stream is reloaded about every 30 seconds.

## [Unreleased] — The screen stays on while games play (ez-055, 2026-12-29)

- **Your display no longer dims, sleeps or locks during a game.** While a stream plays on Multiview, EndZone asks
  Windows, macOS or Linux to keep the display on, and the Android app does the same. It lets go 30 seconds
  after the last stream stops, and at once when you leave Multiview or hide the window.
- **Keep the screen on** turns it off: Settings › Breaks & display on desktop, Settings › Playback on the
  phone. It is on by default.

## [Unreleased] — Switches wait for the whistle (ez-058, 2026-12-29)

- **The director no longer leaves in the middle of a play.** When another game becomes the better one to watch,
  the switch now waits until play stops on the game you are watching: between downs, at a whistle, a timeout
  or a stopped clock, after a score. It waits 25 seconds at most.
- **Big moments, commercials and close finishes do not wait.** Nor does a switch away from a replay, a lost
  picture or a finished game. Soccer never waits, because its play has no regular stops.

## [Unreleased] — Power plays and empty nets in hockey (ez-059, 2026-12-29)

- **The director now sees a power play, a 5-on-3 and an empty net.** In a one-goal or tied game a power play lifts a
  game's rating and a 5-on-3 lifts it more. A team that is one goal down in the last six minutes and has pulled
  its goalie counts as one of the biggest moments there are. The Director list and the game's page say which it is.
  Before, none of these moved a hockey game up. The feed can be up to a minute behind.

## [Unreleased] — All games by day (ez-070, 2026-12-29)

- **All games can be grouped by day.** When the board has games on more than one day, as in a week of bowls,
  Group by has a Day choice: Today, Tomorrow, then each day by weekday and date. Days follow your computer's
  or phone's own time zone. A game that is on counts as today, also after midnight. Games with no start time
  are under Time TBD, and last night's finals come last. On desktop and phone.

## [Unreleased] — Highlights under a see-through channel logo (ez-047, 2026-12-29)

- **A highlight on a channel with a half-transparent logo is no longer taken for a commercial.** EndZone
  recognized a channel's corner logo only when it was nearly solid. It now also learns one the picture shows
  through, after about 25 seconds of play. As with solid logos, this starts after the first commercial on that
  stream, and covers up to 30 seconds without the scorebug.
- **A commercial is called on time on channels with a solid logo.** Some commercial pictures were read as
  "can't tell" instead of "the logo is gone", which could hold the call back by several seconds.

## [Unreleased] — Faster everywhere (ez-039, 2026-12-27)

Nothing looks or works differently. The numbers before and after are in the pull request, and how they were
measured is in `docs/PERFORMANCE.md`.

- **A big playlist costs next to nothing while you watch.** EndZone looked up every channel against every game
  once a second. It now keeps the answers until a channel or the board changes.
- **The app opens sooner.** It loads the desktop's or the phone's pages, not both, and no longer builds a demo
  it throws away.
- **Live, Multiview, News and Settings are drawn when something on them changes,** not every second. Live
  opens with the part you can see and adds the rest right after.
- **The app sends its window what changed,** not the whole board every second.
- **Reading the picture of a stream** (the clock, the scorebug, the channel's logo) takes a fraction of the
  time, with the same answers.
- **Headlines, clips and scoreboards** are read and sorted much faster, with the same result.

## [Unreleased] — Stream fallback, phone Live buttons, and live-edge resume (2026-12-26)

- **Content sits on proper cards over the dynamic background,** on desktop and phone. Section names and the links beside them are solid slanted nameplates: amber for Your teams, Sources, Box score, Channels and On the grid, slate for the rest. Games, headlines, clips, settings and the game page's sections are frosted cards, with the background in the gaps. On the phone the blur is on by default. The cards turn 92% solid with no blur in Battery Saver, or when the system asks for reduced transparency. A game's page now shows that game's own background, unless Dynamic background is off (ez-041).
- **Commercial-break tiles dim further** on desktop and phone Multiview, so live games stand out. The lower-third, scorebug and tile controls stay at full contrast. A pinned game keeps its full picture through a commercial (ez-051).
- **Recommended today lists at most 8 games,** on desktop and on the phone, and NFL games lead every other league. Each league group keeps the ranking order, including a favorite team's place. Watching a list in the multiview opens and replaces games in that same NFL-first order (ez-052).
- **A stream frozen for more than 5 seconds switches to another live game.** The frozen slot is replaced in place, including when that tile is the featured or audio game. A failed replacement is cooled down, and a stream opened for the switch is closed if it does not land (ez-045).
- **A final closes after 1:00** unless you keep watching. The countdown, Keep watching copy and tests use that one-minute default (ez-049).
- **Auto layout stays on 1 + n while the pinned game is live,** on the desktop and the phone. If that game is on a commercial, halftime, intermission, delay or final, Auto uses its usual shape, then returns to 1 + n when the game is back. Halftime still counts as a break when commercial detection is off. A layout you picked by hand stays as you set it (ez-050).
- **A stuck scorebug resets after more than five minutes of commercial,** unless the game is on an intermission, halftime, delay or other period break. The same Reset scorebug action also runs when a live picture has been watched for a full five minutes with fewer than five successful clock reads. The commercial timer and the clock-read span clear on reset, a game or source switch, or a break. The clock-read reset waits when no text engine is reading the picture, or when frame capture stalls (ez-046).
- **The director counts more than touchdowns as big moments.** Interceptions, fumbles, blocked kicks, turnovers on downs, 4th-down stops, big sacks and explosive football plays, plus a baseball triple play and a soccer red card, are labeled and hold the featured game. A decisive one in the late window still cuts early; a mid-game exciting play does not pull the feature off another game (ez-048).
- **A stream that won't play tries another source on its own.** Opening a stream that fails looks for a saved mirror, then searches the catalogs the way Find another stream does. Tried addresses are skipped, the search is capped, and Stream won't play (Retry / Sources) shows only when nothing else is left. Desktop and phone.
- **Recommended today on the phone uses real buttons.** All games, Watch in multiview, Watching and Stop are separate hit targets that wrap on a narrow screen.
- **The phone's empty Multiview is the same No games on panel as the desktop,** sized for portrait and landscape, with Go to Live.
- **A double tap on Multiview focuses that game** and gives it the audio. The other games stay on screen. Show only this game is still in the tile menu.
- **Coming back from the background jumps live streams to the live edge,** or reloads them if the paused point is too far behind. Catch-up runs only after a real hide or pause, once per return, and it does not restart a stream that is still opening or already reloading.
- **Phone Auto layout hides games in a commercial** the way desktop Auto does, so the live games take the smaller layout. They come back when the commercial ends. If every game is in a commercial, they stay up. A layout you picked still shows them.
- **The football game clock stays on the phone.** Quarter and time (NCAAF and NFL) show on Multiview tiles, including the small ones, and on Live cards, rows and the game page. Down and distance stay off the phone scorebug.
- **Upright and sideways Multiview have their own layouts.** Upright offers Auto, 1×N and 2×2, and Auto prefers the stack. Sideways offers Auto, 2×1, Focus, 1+2, 1+3 and 2×2. Desktop still has no 2×1. Turning the phone switches to that hold's saved choice.
- **The audio chip is off the phone's Multiview pictures.** Mute and listen stay on the bottom controls and in the tile menu.
- **Sideways Multiview and Live keep the clock, scores and matchup.** Period, quarter and team names stay on every landscape tile and on the landscape Live board.
- **The PGM chip is off the Multiview scorebug** on desktop and phone. Teams, scores and the clock stay.
- **A pinned game on the phone comes back as the program** when it leaves a commercial, halftime or intermission, with the audio, the same way a desktop pin does. Pin still keeps the tile on the phone's screens.

## [Unreleased] — Fixes from the first phone test (ez-040, 2026-12-26)

Ten things Spectra found on a real phone. The fixes were checked with tests and in the browser preview; the
clock and the saved settings still need a look on the phone itself, with a release build.

- **The phone reads the scorebug's clock again.** In release builds the phone's text reader failed on every
  frame, and a much weaker one took its place: `0:07` for `6:46`, and commercials during play. The reader works
  again, a frame it can't read is skipped, and half of a time no longer counts as a clock (on any device).
- **Saved settings load on the phone.** The app could ask for them before they were ready. It then showed
  "state not managed for field `state` on command `get_settings`" and stayed on the defaults, so the ESPN
  notice and the data choice looked lost.
- **Live and Multiview are separate tabs again.** Watch on Live opens Multiview. There is still no player for
  one game: a double tap on Multiview shows one game, and again shows them all. Fight cards are there too.
- **Sideways the games fill the screen.** Nothing scrolls and there is no navigation. Upright the tabs always
  stay.
- **A layout for each way of holding the phone.** Auto, 1 game only, 1 + 3 or 2 × 2. Everyone starts on Auto,
  also if you had picked a layout before.
- **More picture.** Games go from edge to edge. The corner line, the list of waiting games, the headlines beside
  the games and the layout label are gone.
- **The score on a game is shorter.** No down and distance on the phone, and no tile numbers on the phone or
  the desktop. On the desktop the numbers are still in the side panel, and the keys 1 to 8 work as before.
- **Only errors show at the bottom of the phone's screen.** Keep, after the director changes a game, is on that
  game.
- The card with "Score", "Situation" and "Key numbers" between Headlines and Clips is gone.

## [Unreleased] — UFC and PFL cards (ez-038, 2026-12-25)

No card was on while this was built, so it has not been seen live yet. The first check is the UFC card of
January 16, 2027.

- **MMA is on the board,** UFC and PFL together, on the desktop and the phone. A card is one entry on Live and
  one tile. Where a game has its score, it has the round, the clock and the two in the cage. If you have picked
  your sports in Settings › Favorites, tick UFC and PFL there.
- **A card's page lists every bout:** the main card, the prelims and the early prelims, with each fighter's
  flag and record, and how it ended. Star a fighter, and the director gives their bout more weight.
- **The stream opens when the card starts,** or with its first bout if that is on earlier. It doesn't close
  again between bouts.
- **The director follows the bouts.** It leaves in the gap between two, and comes back when the next one's
  first round starts, not at the walkouts. Later rounds, the main event, a title fight and a knockdown count
  for more.
- **Streams are found** by the card's name, the fighters' last names or the network.
- Boxing is not in this version. No structured feed was found for it.

## [Unreleased] — Real pictures on Clips cards (ez-036, 2026-12-25)

- **Clips show the video's own YouTube thumbnail** on the desktop and the phone, cropped to a clean 16:9 with
  no black bars. It needs no YouTube key. The title, the play mark and the length are where they were.
- **When there is no picture** or it can't be loaded, the card keeps the app's own art, as before.
- The app downloads each picture once and keeps it with the news pictures. On the phone, "Pictures on mobile
  data" covers these too: with it off, new ones wait for Wi-Fi.

## [Unreleased] — The phone, redesigned around one Watch button (ez-033, 2026-12-25)

The desktop looks and works as before. Nothing here was tried on a real phone yet.

- **One button on every game.** Watch plays the game on its tile, or finds a stream and plays it, in one tap.
  Before the start it is Add feed with the time, and after the end it is Box score. Find, Add, Details and the
  star no longer sit side by side: the rest is in the `…` menu, with Switch stream, Add to Multiview, Select
  for Multiview, the two teams to favorite, and the game page.
- **Less at the top, more games.** Live has two bars instead of five: the top bar, and one row of sports with
  Filters. All games is a view of its own, with every league, status and grouping in one Filters sheet.
- **What is on screen, always there.** A bar over the tabs says how many games are playing and which one is the
  program. A tap opens the multiview.
- **Sideways** the tabs are a narrow rail with icons and names, and the page has the rest of the width.
- **Multiview starts with the games.** A tap brings up four large buttons: Layout, Director, Audio and Controls.
  The games that wait off screen are listed with what they are doing, and one tap swaps one in. Sideways the
  games move beside the controls, so neither covers the other.
- **The player** has the score, the director and sound switches and the director's queue under the picture, and
  the tabs stay. Back returns to the page you came from.
- **News** leads with one large story, then the clips. Top stories, Clips, My teams and Feeds are one row, and
  sport, publisher and team are in Filters.
- **Settings has six groups** instead of ten rows, with your sources on top, and the tabs stay. A new switch,
  Lower-third scorebug, hides the score and clock on the games. The layout can be picked here too.
- **The background that follows the games** is behind News, Manage feeds and Settings too, held still. With the
  phone's battery saver on it does not move anywhere.
- **Gone from the phone:** the score ticker, the jump links, the line that counted the games, and Catch me up.
  "Use mpv for MPEG-TS tuner streams" is no longer shown, because it does nothing on Android.
- Fixed: a team without a short name in the feed had no name on the player.

## [Unreleased] — A full game page (ez-032, 2026-12-24)

- **A game's page fills the window now,** instead of a drawer on the right. The teams, the score and the
  clock are across the top with the football field under them, and Watch, the channel, its star and the
  stadium are in one row below.
- **The numbers have room.** Once a game is on, the box score and team stats are on the left, with the leaders
  and the scoring on the right. Recent results, the pregame line and the director are under them.
- **Before the start** the recent results, season stats and season leaders are beside the betting line and
  the injuries. The weather and the season series are now rows under the line.
- **Nothing empty.** A section the feed has nothing for is left out, and the rest close up around it.
- **Back to Live and ✕** are in the top bar, where Multiview and News still work. Esc and B go back too.
- **On the phone** the page has the same look, with BOX SCORE, LEADERS and SCORING as three equal tabs. A
  tab with nothing in it isn't there. The director cut message no longer covers the last card.
- **The focus ring is easier to see** on both pages: amber with a dark gap, around the button's own shape.
- Fixed: after leaving Live with a game's page open, the keyboard shortcuts on Multiview did nothing until you
  went back to Live.

## [Unreleased] — Channel cards you can read across the room (ez-030, 2026-12-24)

- **Channel cards look like the game cards now.** Each is a dark monitor with a light in the channel's own
  colour, a big name, its logo when the add-on has one, and its initials when it doesn't. The red light
  and LIVE say a game is on. With nothing live the light goes grey and the card dims, but the name and
  the buttons don't.
- **Multiview is on the card.** It puts the channel on a tile and you stay on Live. The button then says In
  Grid, and pressing it again takes the channel off. It is in the card's menu as well (right-click, or
  hold A).
- **A card is one stop for a controller or the keyboard:** A or Enter watches, hold A opens the menu, R3 pins.
  The amber frame around it is no longer cut off at the edges of the list.
- **On the phone** the channels are in two columns, with one line for the game that is on or next. A long
  name gets a little smaller before any of it is left out.
- Watch works as before, and so does the rule about games that haven't started: a channel is always open, but
  a listing that is really one game waits for its start.

## [Unreleased] — No stream before the start, and hover on every button (ez-029, ez-034, ez-035, 2026-12-24)

- **A game's stream opens from its scheduled start, not before.** Until then Watch and Find say when it
  starts and can't be pressed, on Live, the game's page, News and the phone, Swap included. It can't be
  selected for the multiview either. The game's page still opens, and Add at game start works as before.
- A game that is already in play is never held back, and neither is one with no start time. A stream that
  is already on a tile stays.
- **Worth a look is gone from Live,** on the desktop and the phone. Recommended today and the other
  recommendation lists cover it. Headlines stay where they were.
- **Every button reacts to the mouse.** The ones that didn't now brighten their edge, go a lighter amber or
  turn amber, like the others. Touch is unchanged: a tap leaves nothing lit.

## [Unreleased] — Clips without a key (ez-028, 2026-12-24)

- **Clips work right away.** With live scores on, Live shows highlights from seven YouTube channels, one per
  sport. No API key and no account. They come from YouTube's public feeds and play in its own player.
- **Settings › News & clips lists the channels,** on the desktop and the phone. Rename one, change its link,
  turn it off or remove it. Each says how many clips it has, or why it couldn't be read.
- **Adding one is easy:** paste a channel or playlist link, an `@name` or an id, or press a suggestion.
- **The video API key is optional now.** With one, the same channels are read through the API. If the key is
  refused, the public feeds are used and a message says so. The key can be removed.
- **A fair mix.** Up to three clips from each channel come first, so one busy channel no longer fills the
  list. Turning a channel off keeps the others' clips.
- **Your list is kept.** Playlists and channels you had added stay, and nothing is added to them. An empty
  list gets the seven channels; remove them all and it stays empty.
- The phone app does not read clip channels while it is in the background.

## [Unreleased] — A background that follows what is on (ez-026, 2026-12-24)

- **The Live page has a stadium behind it:** floodlights, the upper deck, and a field or court drawn for the
  sport. Football, basketball, hockey, soccer and baseball each have their own. The two teams' colours glow
  softly at the left and right edges. A game still to come is warmer and dimmer, and a quiet night is nearly dark.
- **It changes as you scroll.** The page starts on the top event. When another league's games reach the middle
  of the window, the background fades to their sport. With one league picked it stays on that league.
- **Some depth.** The stands and the lights move a little as you start to scroll, half as much on the phone.
  With reduced motion on nothing moves, and the sport changes at once.
- **Settings › Breaks & display › Dynamic background** turns it off, which leaves the background as it was.
- Multiview, News and Settings look the same as before.

## [Unreleased] — Phone bug audit and polish (ez-025, 2026-12-24)

The whole phone app was checked, upright and sideways. Nothing here was tried on a real phone yet.

- **Buttons on a game work sideways.** It's back, Keep watching, Close now and Not a break were under the
  control bar, or it slid over them as you pressed. They now sit above it, and pressing one no longer
  shows or hides the controls.
- **Messages can be seen.** With Controls, Swap, a tile menu, a story or Settings open, messages were hidden
  behind it, so a refused change looked like nothing had happened. They now show on top.
- **"No games on right now" shows** in Auto, in Single and in the Player. It was a blank page.
- **Sound and the notification.** Muting or pressing Stop during a call is kept when the call ends. Stop
  ends the background session instead of only muting. Turn the sound on in the app to start it again.
- **Picture-in-picture shows only the game,** whatever was open.
- **News and Manage feeds say what went wrong** instead of loading for ever, and can be tried again. Two
  quick changes to feeds both stay. Teams the app can't name are left out: with live scores they
  were numbers.
- **Settings fits the phone.** No page scrolls sideways, no line runs through the text, and Stream delay has
  buttons, because its dial only answered a keyboard.
- **Easier to use by touch.** Small buttons take presses over about 44 px, a little past their edges. A scroll
  that starts on the volume bar scrolls, and leaves the volume alone. The control bar stays while you use it.
- **Live.** Game cards are one height, with nothing over the logos. No "Tied 0–0" before a game starts, and
  no tray that says 0 on screen. Sideways, the headlines are beside the top game.
- **Multiview.** The final plate on a small tile no longer covers the score or gets cut off. Sideways, a
  1 + 3 with fewer than four games keeps its big game big.
- **Smaller fixes:** a tile menu closes when its game leaves, the tap hint goes away, Swap says Live only for a
  game in play, two searches for a stream at once are both marked, and quick changes to the switch margin
  count up as pressed.
- **On the desktop too:** a story that can't be read says why, and its teams have names. A read of the feeds
  that fails no longer leaves an unhandled error.

## [Unreleased] — The followed list moves off the multiview (ez-031, 2026-12-23)

- **Full height for the games.** While the multiview follows a recommended list, nothing sits over the grid
  any more, on desktop or on the phone.
- **Desktop:** the list's name, how many of its games are on, Switch list and Stop are at the top of the
  side panel. With the panel hidden, the control bar's List button and `L` still switch and stop.
- **Phone:** they are in Controls, as the first card.

## [Unreleased] — Pregame matchup and the game page (ez-023, 2026-12-23)

- **The top event before it starts.** With nothing on, Live leads with the next day's best game: its start
  time, both records, recent results, season stats, the betting line, the weather and injuries. On the
  phone the top game of the day has the same.
- **A full game page.** Clicking a game opens a page for it, in every sport. Before the start it is the
  matchup. During the game it is the score, the situation, the line score, team stats, leaders and
  scoring. After it, the final numbers and the results around the game. Watch, Add at game start, the
  channel, stars and the director score are where they were.
- **Only what the feed has.** A part the feed doesn't send is left out. Injuries are for the NFL, NBA, NHL
  and MLB; weather is for outdoor football. The betting line names its sportsbook, and is called the
  pregame line once the game starts.
- **No spoilers.** While a stream is behind, its page hides the score and the numbers.
- **Soccer and baseball have numbers** on the page too, and goals show the running score.
- **Fixed:** the lead changes count on the numbers panel was always blank.

## [Unreleased] — Clips play in the app (ez-022, 2026-12-23)

- **Clips on Live.** Highlights from your clip playlists (Settings › News & clips) are on the Live page
  again, on desktop and on the phone, after Recommended today. Each card has the title, the channel, its
  age, and its length when the feed gives one. The desktop section can be collapsed.
- **They play here.** A clip opens in the official YouTube player over the page, with Pause, Previous,
  Next, Close and Open in browser. The keyboard, a controller and Android's Back all work.
- **One sound at a time.** Live tiles are silent while a clip is open, and their sound is back when it
  closes. The clip follows the app's volume and mute. On the phone a clip pauses when you leave the app.
- **No blank player.** A clip that can't play here (removed, not allowed outside YouTube, offline, no
  answer from the player) says why and offers the browser. Demo clips have no video and say so.
- **Nothing to set up, nothing shown.** With no playlists there is no section. Playlists without a video
  API key show a note with a button to the setting.
- **Better clips in the list.** Private, deleted and unplayable videos are left out, the newest clips come
  first whichever playlist they are from, and a clip's age is when it was published, not when the app
  found it.

## [Unreleased] — Recommended today (ez-021, 2026-12-23)

- **The best games for each part of the day.** Live has a new section, Recommended today, on desktop
  and on the phone: On now, then This morning, This afternoon, This evening and Late night by local
  start time, and Time TBD for a game with no start time yet. A part with no games is hidden. A
  football game with no start time is not listed, because it may be on another day of the week.
- **The same order as the top game.** Each list follows the top-game ranking (ez-019), so your
  teams' games move up here too. A list shows up to 6 games on desktop and 4 on the phone, and says
  when there are more. All games still has every one.
- **Only what you can still watch.** Finals, postponed games and games their scoreboard dropped are
  not listed. The day runs to 06:00, so a game after midnight belongs to the night before.
- **Sport, status and conference chips** filter the lists. The desktop section can be collapsed.

## [Unreleased] — Add at game start (ez-020, 2026-12-23)

- **Add at game start.** Open a game that has not started and press Add at game start. When it
  starts, its stream opens in a free tile. It works for every sport, on desktop and on the phone.
  On desktop it is also in the game's right-click menu. Press it again to undo.
- **Marked games say so.** Their cards and rows show "Adds at start". The choice is kept when the
  app restarts. A game that is already on by then is added; one that is over is not.
- **It does not take over.** The page, the featured tile, the audio and the layout stay as they are.
  If every tile is busy nothing is replaced: a toast says so, and so does the game's sheet.
- **No stream yet.** If none is found at the start time, the app looks once more when play begins,
  then stops.

## [Unreleased] — Top-game ranking fixes (ez-024, 2026-12-23)

- **A close live game no longer loses the top spot to a blowout.** Several games about to start in
  one league pushed that league's live game down. Now only games in the same state (live, upcoming
  or final) count toward a long run. A run is broken up by moving a close game from another league
  up, so games from one league always keep their own order.
- **Games that pass midnight finish.** The app moved to the new date's scoreboard at local midnight,
  so an NBA, college basketball, NHL, MLB or soccer game still going then stuck at its last score
  and could lead Live for hours. The app now keeps reading the previous date's boards until 06:00,
  and longer while a game there is still on.
- **A stuck game never leads.** An unfinished game that its league's scoreboard has dropped for more
  than 10 minutes loses its place, and Live does not offer it.

## [Unreleased] — Top-game ranking (ez-019, 2026-12-22)

- **One order for every sport.** The core ranks the day's games by how close and how late a live
  game is, what is at stake, and how soon a game starts or how long ago it ended. Your teams' games
  move up. With no favorite sports picked, a long run of one league is broken up when another game
  is close behind. The old order looked only at the score gap, with a small bump for a ranked team.
- **The game at the top of Live.** When the featured tile has no stream, the top-ranked game in
  play leads. A favorite team's game leads even when it is one-sided.
- **Worth a look** follows the same order. Routs still stay off it.
- **Phone.** With scores and no streams, the game at the top used to come from the few score-only
  tiles. Now it is the top-ranked game of the day, one that is on before one that is not. The
  director's line under it shows only when it is about that game.
- **No spoilers.** A game on a delayed stream is ranked by the score that stream has reached.
- **Tuning.** Every weight is in `crates/endzone-core/src/ranking/ranking.json` (ADR-017). What the
  feeds do not have, and the defaults still open, are in `docs/OPEN_QUESTIONS.md`.

## [Unreleased] — Mac updater manifest (2026-12-17)

- **Mac update check.** Release builds now bundle the `.app` as well as the DMG, which is what
  produces the signed `EndZone.app.tar.gz` the updater installs. The publish job checks that archive
  the way Texture Manager 2 checks the app in the DMG: `codesign --verify --deep --strict` and a
  `Signature=` line, plus the minisign `.sig` beside the archive. v0.2.0's published `latest.json`
  lists only Windows, so that release still cannot update a Mac. The publish workflow fails if the
  next draft's manifest is missing a desktop platform.

## [Unreleased] — ESPN odds, every board, no monthly cap (2026-12-17)

- **Upset alert reads ESPN odds.** The spread and moneyline already on the scoreboard fill
  `Game.pregame`. A missing, null or unreadable price leaves no favorite, so the alert stays
  quiet. A pick'em and a favorite flag with no price do not fire it. Football and basketball
  keep a point spread for the caption; a puck or run line does not.
- **No favorite sports polls every supported board** (NCAA Football, NFL, NCAA Men's Basketball,
  NBA, NHL, MLB, Premier League). Picked sports still poll only those. A typed path replaces
  that sport's built-in board.
- **No monthly call budget.** Scoreboard and play-by-play intervals stay, and so does the
  high-leverage play cap. A 401, 403 or 429 still backs off and retries. The old `budget`
  counter in `settings.json` is ignored and omitted on the next save.
- **CFBD replay importer removed.** `--cfbd-dir` and its fixture directory are gone. The replay
  harness still runs a synthetic slate or a fixture JSON.
- **All-sports copy and real league names.** The product line no longer says college football
  only. Tabs, favorites and fallbacks use the league's own name (NFL, NBA, MLB, NHL, WNBA,
  Premier League, NCAA Football, NCAA Men's Basketball, and the rest). Sport-group headings
  stay Football, Basketball, Hockey, Baseball, Softball and Soccer.
- **`bad_key` is gone.** A refused ESPN request is a data error with Retry now. It uses the
  same backoff as any other error. The stored `cfbd` adapter name still loads as the demo.

## [Unreleased] — ESPN-only data for every sport (ez-008, 2026-12-16)

- **CollegeFootballData removed.** The ESPN site API (opt-in, personal use only) is the only live
  score source; it needs no key. Settings › Data and first-run setup offer Demo and ESPN. A
  settings file that still picks CFBD opens in the demo, and its old key leaves the file on the
  next save. The CFBD adapter, its fixtures and its key handling are gone.
- **Every sport reports feed health.** With favorites that leave out college football, the first
  board of each round now leads: its outages show on the status line, and "No games today" counts
  every board. A refused request (401/403) backs off and retries instead of waiting for a key.
- **Copy for all sports.** The ESPN switch, setup notes and the streams-only status no longer say
  only college football has scores. Once sports are picked, setup's Live preview and Home's
  followed leagues list only theirs, so a board that isn't polled no longer shows as an
  off-season strip. League names and the three items below were closed in the section above.

## [Unreleased] — Blitz redesign: control panel, onboarding, Home by league (2026-12-15)

Spectra approved the "A · Blitz" design on 2026-12-15 (backlog ez-001, ez-007, ez-009).

- **Controller.** R3 (right-stick click) pins and unpins the focused multiview tile. A on a tile
  now selects it and makes it main, like a click; it used to pin it. The keyboard's Enter still
  pins when no controller is connected. X mute all, Y game fullscreen, hold A options, B back,
  LB/RB pages and Menu Settings are unchanged. The hint bar, the Shortcuts sheet and
  `docs/CONTROLLER.md` use the approved legend.
- **No numbers from the director.** The side panel's Director list, the game sheet and the phone
  show each game's place in line and its reason ("Close & late, Q4 4:05", "Upset alert"), not a
  score, bar or formula.
- **Control panel (ez-001).** The dock shows what you hear ("♪ Hearing T1 ·" with the league and game), the
  tucked dock tab shows "4 tiles · ♪ T1", and the layout menu has a Back chip. Up to 8 tiles on
  desktop and Steam Deck, 4 on Android. The phone's multiview opens with its controls tucked away
  until a tap.
- **Home by league (ez-009).** Group by League is first and the desktop default, with ★ Your teams
  on top. League chips carry game and live counts; a followed league with no games today keeps
  an "off" chip and a collapsed "off-season · no games today" strip. League names come from the
  ESPN scoreboard (`leagues[0].abbreviation`, now `Game.league`); NFL, NBA, MLB, NHL, CFB, CBB and
  Soccer are only the fallback (Spectra's approved override of the generic-names rule). Cards and
  rows get a ⋮ options button, and live cards say "from your sources", never a network name.
- **First-run setup (ez-007).** Nine steps (Welcome, Score data, Sports, Teams, Streams, Layout +
  director, News, Controller, All set) open by itself on a first run. Steps 02–08 can be skipped,
  and Skip setup is on every step. Picking a sport favorites it, and its scoreboard is found on
  its own; typing a path stays an optional advanced field in Settings › Data. Six sports are
  tagged Limited. Settings gets Run setup again. A new `setupDone` setting (false only on a fresh
  install; older settings files load as done) keeps it from opening twice.

## [Unreleased] — Cheaper picture samples and break detection (ez-006, 2026-12-15)

A performance audit of the scorebug reading and commercial-break detection, requested by
Spectra. Numbers are from this repo's timing harness (`perf_tests.rs`, release build) and the
webview's pixel code under Node, on one Linux machine.

- **Same answers, less work per sample.** The webview's base64 encoder and the core's decoder use
  lookup tables (webview gray + base64: motion sample 4.8 → 0.9 ms, bands 33.9 → 5.3 ms; core
  decode 0.29 → 0.06 ms). The built-in reader finds each strip's median with a histogram and
  reads the text once instead of three times (one sample through the core: about 7 → 2 ms). The
  capture canvases keep their size between samples. Replay and the reader's outputs are identical.
- **Fewer snapshots.** A picture sample sends a UI snapshot only when it changed a decision (a
  break call, the featured game, the sound, a caption…), so a window of decoded tiles gets about
  one snapshot a second instead of one per sample plus the loop's.
- **Nothing sampled that nothing reads.** Linear channels are no longer sampled (the engine never
  read them). A build with no system text engine (Linux, the Steam Deck) skips the large OCR
  bands (per sample 4.6 → 0.6 ms of JS and 907 → 127 KB over IPC).
- **Paused while away.** Sampling stops while the app is hidden or its window minimized (the
  shell's new `window-away` event as well as `visibilitychange`). The first sample after a gap
  restarts the scorebug counts, so a break call after coming back is made on fresh samples.
- **Ranked sampling.** Each tick the decoded tiles are ranked by FeatureScore. The upper half and
  the featured, pinned and heard tiles sample at the commercial-check interval, the lower half at
  twice it, with a 5-point hysteresis (`DirectorConfig::sampling`). At 8 tiles that is 6.5
  samples a second instead of 8. The trade: a commercial on a lower-half game is called in about
  15 s instead of 8 s, and the return of a game in a commercial is seen in about 4 s instead of 2 s.
  A slowed tile's watermark state and a return's owed picture check wait three of its own
  intervals, so one skipped sample does not clear them.
- **Windows with no OCR language.** A PC with no Windows OCR language installed skipped every
  picture sample. It now reads them with the built-in reader, and looks for the engine again once
  a minute.

## [Unreleased] — Controller follow-up: one mode, native pads (2026-12-14)

Requested by Spectra after a first test with a controller on Windows.

- **One mode.** TV mode is gone, with its switch, the text size (webview zoom) and the tile cap
  (Settings › Controller & TV is removed). A controller works on the normal desktop app with nothing
  to turn on. The arrow keys always move focus, so Steam layouts that send keys work too; the
  volume keys are now **−** and **+** (or **=**). Old settings files with `tvMode`, `textSize` or
  `tvTileCap` still load. Steam Game Mode still starts fullscreen and keeps the window fullscreen,
  and still pauses tiles nobody sees.
- **Controllers read natively.** The shell reads every controller with gilrs and sends the UI
  standard-layout snapshots (the `pads` event; `endzone-core/src/gamepad.rs`), merged with the
  webview's Gamepad API. LB/RB, the left stick, View and Menu now work when the webview doesn't see
  the pad (WebView2 with the Steam overlay, WebKitGTK). Linux builds need `libudev-dev` (added to CI).
- **Buttons.** LB/RB switch Live · Multiview · News from any page (an open menu closes). Menu opens
  and closes Settings. View opens the side panel everywhere, and a focused multiview tile's menu.
  X mutes and unmutes every stream (it used to give the focused tile the sound, which its menu
  still does). Y toggles game fullscreen from any page: the multiview hides the app chrome and
  fills the window, and the OS window stays as it is. From Live or News the Multiview opens first
  (F still works on the Multiview only). In Steam Game Mode the window stays fullscreen.
- **Buttons by place.** X is the left face button and Y the top one on every controller. Nintendo
  pads (`057e`) get their own legend letters (B A Y X, L R, ZL ZR, + −) instead of numbers.
- **Sliders take A first.** A controller moves past a slider (the volume, the Settings meters, the
  delay knob) until A starts adjusting it; A or B stops. The keyboard's arrows change it at once,
  as before. A on a Settings meter no longer sets it to its minimum.
- **Ticker.** The score ticker takes no focus at all (D-pad, click or Tab). Only with reduced
  motion, when it wraps into a box that scrolls, can Tab reach it, so a keyboard can scroll it.
- **Picks bar on the triggers.** With games selected on the Live page, LT presses "Add to
  multiview" and RT "Clear"; the D-pad no longer stops on the bar. The buttons show LT / RT while
  a controller is the input, and so does the legend (`data-pad-trigger`).
- **The focus ring follows the shape**, for the keyboard and the controller alike (a Steam layout
  that sends keys showed the old box). Skewed buttons get a parallelogram ring; the page and
  Settings tabs, the control bar's handle and menu rows a contour of their shape; switches, mini
  tiles, preset cards and Settings' tile buttons a ring inside their cut edge; sliders a ring round
  their rail. A focused tile button no longer clips its own ring, and a focused preset card keeps
  its "✓ ON" badge.
- **Card menus.** Hold A (or right-click, or the ContextMenu key / Shift+F10) on a Live game or
  channel card for its menu: watch, select for the multiview, favorite each team, pin a channel,
  details. A controller no longer stops on the pins and stars; the menu has them. The Select boxes
  stay stops, and A or Enter ticks them (Enter didn't).
  Holding A on a multiview tile opens its menu too. Menus move with the D-pad (the tile menu
  didn't).
- **Channel grid.** The arrows go to the channel cards, not to the whole grid.
- **Legend.** It also shows when Steam sends the controller's D-pad, A and B as keys, while a
  controller is connected (or on a Deck).
- **Menus' colours.** Menus opened over the page (a tile's, a card's) take the floodlight theme,
  focus ring included, instead of the old blue.
- **Scrolling.** Moving focus up or down scrolls the control clear of the Live page's sticky
  filters, and goes all the way to the top (or bottom) when nothing focusable lies further, so the
  page heading shows again. Up from the rows under the stuck filters no longer jumps into them
  (skipping the rows scrolled behind), reaching the top bar or ticker brings the page and rail back
  to their tops by any path, and Up from the top bar no longer dives into the rail's scrolled-away
  rows.
- **Focus ring.** A warm floodlight white (`--focus`) instead of the blue; informational text that
  used the blue now reads `--info`.
- **Removed:** the "Skip to games" link.
- **Fixed:** a clippy 1.95 `collapsible_match` finding in the news parser, without changing what a
  second `<guid>` does.

## [Unreleased] — Controller and Steam Deck support (2026-12-14)

Backlog item ez-002, assigned by Spectra.

- **Controller.** The desktop app works with a gamepad (Xbox, PlayStation, generic) as well as the
  keyboard. The D-pad or arrows move real focus, A or Enter selects, and B or Esc goes back. X gives
  the sound to the focused tile, Y is fullscreen, LB/RB switch pages or Settings sections, Menu
  opens Settings, View opens the tile or layout menu, and LT/RT set the volume. The Steam and QAM
  buttons are never bound. A legend along the bottom shows the active controller's glyphs, or the
  keys. Off TV mode and without a controller, the keyboard map is unchanged.
- **Steam Deck / TV mode.** SteamOS Game Mode is detected from the environment. TV mode then
  starts fullscreen, sets the text to 110 %, always shows a 4 px focus ring, and offers the
  Steam + X keyboard hint in text fields. New: `--fullscreen`, and Settings › Controller & TV (TV
  mode, Text size 100/110/120 %, Tiles that play: 1/4/6/8, default 4).
- **Multiview in TV mode.** Layouts are capped at the tile limit. Off-screen tiles, and every tile
  but the one you hear while the app is hidden, stop their stream. Streams reconnect after a
  suspend, a long hide or a network drop.
- **Back.** Esc (and B) close the top menu or dialog, then unpin, then step back to the page you came
  from. Esc in the feed and channel rename fields only cancels the edit.
- **Fixed:** the side rail scrolls instead of clipping at 1280×800.
- **Packaging:** a Flatpak manifest (`packaging/flatpak/`), not built in CI.
- **Docs:** [CONTROLLER.md](docs/CONTROLLER.md), [STEAM_DECK.md](docs/STEAM_DECK.md); SECURITY.md lists
  `get_display_mode`. Y and F use multiview fullscreen (`window_mode`).

## [Unreleased] — News feeds, game numbers and finals auto-close (2026-12-11)

Requested by Spectra on 2026-12-10 (approved mockups `endzone-news/2026-12-10/final`).

- **News.** A News page (key J) with sport, source and team filters, a summary card and Open
  article. Six built-in feeds (ESPN college football, college basketball, baseball, soccer;
  Yahoo Sports college football and college basketball) that you can turn off, and Manage feeds
  to add your own with a preview first. Headlines on the Live page and in spare multiview tiles.
  EndZone shows the headline, teaser, picture, date, author and categories, never article text.
- **The game in numbers.** Box score, leaders and scoring plays for the featured game from the
  ESPN summary (football; basketball and hockey while the panel is open).
- **Finals close after 5:00** with a countdown. Keep watching stops it; Close now closes it.
- **No games on right now** on Multiview when nothing is live, with Go to Home.
- **Phone:** News tab, landscape Home, News and Stats with a side rail.
- **Phone tile menu matches the desktop's** (2026-12-12): Mute, Not a break, It's back for every
  kind of break, Keep watching and Swap in a live game on finals, Picture (crop), Reset scorebug,
  commercial detection off/on, Find another stream and Sources. Score sync opens for the tile you
  pressed. Swap game trades places with a tile on screen (core `trade_slots`) and has Sources and
  Remove tile. Remove and Swap work on the audio or program tile: its audio moves to the next game
  first. Kept finals on small tiles get Close; the stream error card gets Sources; the audio chip
  is a button with the director off; the break band covers halftime, intermission and delays.
- **Phone Live page matches the desktop's:** the filter bar (sport, status, league or
  conference, Top 25, My teams, jump links; hidden sideways per S10), Catch me up, Show and Remove
  on the multiview strip, the director's queue, Channels from a saved add-on, Worth a look, Your
  teams, All games with Group by, Cards or Rows, Your teams first and Clear filters, team stars,
  select several games and add them together, and Open settings on the data banner.
- **Phone News and Manage feeds match the desktop's:** counts, favourite-team pills and an Any
  team list, Show more past 60 stories, the stale and all-off notices with Clear filters, a Feed
  status sheet, and "N feeds need attention" opens Manage feeds. Manage feeds gets the failing-feed
  band with Fix it, Check all and Where stories show. News filters now survive a trip to Feeds.
- **Phone Settings:** News & clips opens the video key and clip playlists (with Manage feeds), and
  **Pictures on mobile data** gets a switch (Settings › Phone and Manage feeds; off by default).
- **Phone headline fillers rotate** like the desktop's: a new set every 20 s, held while pressed
  or focused; with reduced motion they stay put and show Next set ›.
- **Removed:** spoiler-free mode (an old setting is ignored).
- **Fixed:** a spare multiview tile stayed blank when more tiles existed than were shown.
- **Security:** the CSP `img-src` adds only the local `ezimg:` scheme; feeds are parsed as plain
  text in the core. Picture and logo downloads connect to public addresses only, including a
  URL whose host is a raw IP address (2026-12-11 audit E1). Through a proxy (`HTTPS_PROXY`,
  `ALL_PROXY`, or on macOS and Windows the OS proxy settings) the proxy resolves host names, so
  EndZone looks each picture host up first, proxy or not, and refuses it without a public
  address; the proxy's own resolver still decides where it connects (2026-12-12 audit E1).
- **Docs:** ADR-015 (news feeds), ADR-016 (finals auto-close); AGENTS.md news rule updated.

## [0.2.0] — 2026-12-09

The `EndZone 0.2.0` commit on `main`. It contains every section below, from Hardening pass 1
(2026-11-15) to the audit fixes of 2026-12-08, plus these changes made just before it:

- **Phone Multiview layouts.** Auto (the default), Single game, 1 + 3 and 2 × 2. Auto shows a
  single game when one game or none is on screen.
- **Phone landscape** for watching: the controls hide until a tap.
- **Android back** closes the top sheet, overlay or page instead of leaving the app.
- **Phone screens.** A stream the phone can't play leaves its screen and stays off for the
  removal window.
- **Sources.** Refresh now keeps a channel whose address only changed its access token and stores
  the new address; a channel you renamed keeps its name. Streams opened with Watch, Watch channel
  and Find another stream stay with the add-on they came from.
- **Spoiler-free mode** is switched off (removed fully in the news-feeds section above).
- **Releases.** Before it builds, the publish workflow creates the version tag if it is missing
  (`pin-release-tag`, see `docs/RELEASING.md`).

## [Unreleased] — Audit fixes: Nov 28, Dec 6 and Dec 7 audits (2026-12-08)

Requested by Spectra on 2026-12-07 and 2026-12-08: fix the open EndZone Nov 28, Dec 6 and Dec 7 audit findings on
this branch. Finding IDs are given with each item.

- **License (Dec 7 E5).** The repo is licensed GPL-3.0 (root `LICENSE`). `package.json`, `package-lock.json`, the
  Cargo workspace (members inherit it) and `tauri.conf.json` `bundle.license` now say `GPL-3.0-only`; AGENTS.md and
  the fonts README say so too, and the fonts keep their own OFL licences. A test keeps the four in step.
- **Updater key (Dec 7 E1).** The real updater public key is committed; the test pins its exact value and the docs no
  longer call it a placeholder. **Signing helper (E6):** the test fails if `-p ""` returns.
- **Updates.** Android: the APK URL is pinned to this repo's release, fetched with public roots only, taken from the
  shell's own check, and checked against the installed app's signer before install (Dec 6 E1, E2). Backing out of
  the installer no longer breaks "Download and install" (E3). A Windows install or a relaunch saves the learned
  state first (E7). Linux and an Android release without an APK say "No update is published for this device yet"
  instead of an error (Dec 6 E8, Dec 7 E2).
- **Director and detection.** "Linear channel" is decided on every mapping pass, and linear tiles are no longer
  sampled (Nov 28 E1, E7). The add-on channel walk is capped and stream lists expire (E2). A return check is no
  longer owed forever when the picture checks stop (E3). A click holds only its own tile and not through halftime
  (E4). Dash, "v" and "x" event titles are games; "… at Night" is a channel (E5).
- **Guards and cleanup.** `tests/ships_empty.rs` checks again that no source list or logo image ships (Nov 28 E6).
  The phone ticker hides a pending score (Dec 6 E9). Unused Live-page storage helpers are gone (E10).
- **Empty states and key hints (Dec 7 E3, E4, E7).** Empty Live sections and the empty phone Multiview say what to
  do again (one short line each, the phone card has a Live button); the college-only feed's pointer to the
  personal-use scoreboard sits next to the feed picker in Settings › Data. Controls with a key binding carry
  `aria-keyshortcuts`. The `.m-empty`, `.note-in` and `.ch-empty` rules are in use again.

## [Unreleased] — Settings › Sources: a playlist and source manager (2026-12-08)

Requested by Spectra on 2026-12-07 (via The Designer): "this will be for settings sources and managing streams as
needed", "it functions more as a playlist and source manager rather than a game browser". ADR-014 has the decisions
and the defaults still waiting on Spectra.

- **Sources moved into Settings** as section 02. The top-bar Sources button, the `S` key and a tile's Sources button
  open it. The old Sources modal is gone on desktop and phone.
- **One ranked list** with one entry per playlist, add-on, stream link or antenna tuner. Each entry has a switch to
  pause it, Manage, Check now, and Remove with a 10-second Undo. Entries reorder with a drag handle or the Move up /
  Move down buttons.
- **The fallback follows the list.** When a stream fails, EndZone tries the game's pinned stream, then your sources
  from top to bottom. Paused sources, hidden channels and groups switched off are skipped. A failed stream is still
  skipped for 10 minutes.
- **Adding only saves.** Nothing starts playing and no "Add to tile" appears. Watch from Live as before.
- **One paste box.** It takes a link, M3U text or a dropped `.m3u` file and works out what it is: playlist, playlist
  link, add-on (`/manifest.json` or an add-on install link), stream link or antenna tuner. A preview shows the checks, the
  groups to keep, the first channels and the skipped lines before anything is saved. Errors say what went wrong and
  what to try, with "Save anyway" and "pick the type".
- **Manage views.** Playlist: channel search, hide and unhide, multi-select, hide a group, group switches, rename,
  Refresh now. Add-on: what it provides, catalog switches, Check now with a version check, Configure, and paste the
  new address. Stream link: name, address, "it carries", Referer / User-Agent behind Advanced, and Test with a
  reason and next step.
- **Find streams** searches enabled sources by team or game and shows how each result matched. Each result has
  Test, Pin / Preferred, or Turn on for a paused source. It never plays anything. Pins are per game and tried first.
- **Status** is checked by hand with Check now and Check all: Working, Failing, Needs set-up, Paused, "checked
  2 min ago". One quiet banner appears when a source fails. There is a loading line and an empty state with the four
  "what can I add" cards.
- **The per-tile delay table left Sources.** It lives in Settings › Stream delay, and the Sources footer links
  there. The notices "Only add sources you're authorized to use." and the DRM line stay.
- **Settings migrate** on load: per-channel sources and `savedAddons` become entries without loss, and older files
  still load.
- **IPC:** 12 new commands, 5 old add/import commands removed (36 in all). The main window sets
  `dragDropEnabled: false` so HTML5 drag and drop reaches the UI.
- **Tests:** core (entries, ranking and fallback, pins, undo window, migration, detection, check verdicts), runtime
  (fallback follows the rank, reorder changes the outcome, paused skipped, pin first, undo, add-on removal, add only
  saves, old settings load) and vitest for the section and the demo driver. No test calls the network.

## [Unreleased] — Auto updater and release pipeline (2026-12-06)

Requested by Spectra on 2026-12-06: "begin planning and implementing an auto updater and build pipeline. should work
exactly as tm2 does. i will generate keys after youre done". Everything mirrors Texture Manager 2 (`release/0.5.0`);
ADR-013 and `docs/RELEASING.md` list the few EndZone differences.

- **Release workflow.** New `.github/workflows/publish.yml` (TM2's), run only by a pushed `v*` tag or by hand. It
  builds the Windows MSI and the macOS DMGs for Apple Silicon and Intel (ad-hoc signed, signature verified) with
  `--locked`, signs the updater artifacts, and uploads them with `latest.json` to a **draft** release. The Android
  job is in the workflow and skipped (`if: false`), so a publish does not build an APK or upload
  `android-latest.json` yet. `ci.yml` is unchanged.
- **Desktop auto updater.** `tauri-plugin-updater` and `tauri-plugin-process` (desktop only), `plugins.updater` in
  `tauri.conf.json` with the release endpoint and the public key (a placeholder at first; Release Setup committed
  the real key),
  `createUpdaterArtifacts`, and macOS `signingIdentity "-"`.
- **Android in-app updates.** TM2's APK updater: `android-latest.json`, GitHub-only https downloads, SHA-256 check,
  the system installer through a FileProvider limited to `cache/updates/`, and `REQUEST_INSTALL_PACKAGES`. Pure logic
  in `endzone-core/src/update.rs`; five Android-only commands (29 in all).
- **Update UI.** One silent check 1.5 s after launch, an "Update available" banner (Install and restart / Download
  and install / Later) on the desktop and the phone, and Settings › Updates with "Check for updates".
  `?simulateUpdate=1` tries it without a release.
- **Version and dependency scripts** from TM2: `npm run sync:version` (package.json is the one version source),
  `check:env`, `check:deps`, `check-tauri-versions.mjs`, and `npm run setup:updater-signing` (generates the updater
  key and writes the public key; not run here). `.gitignore` blocks `*.key`, `*.jks`, `*.keystore`.
- **Tooling.** Tauri pinned to 2.12.5 / tauri-build 2.7.4; MSRV 1.90 (the plugins need it); `.nvmrc` 24.
- **Tests.** Vitest for the updater service (TM2's 10 tests plus the desktop path), the hook, the banner and both
  Settings entries; Rust tests for the core update logic, the Android download helpers, the release config (versions,
  updater config, workflow triggers and secrets, key patterns) and the updated security and Android config checks.
  No test calls the network.

## [Unreleased] — College basketball, soccer and the director score in the game sheet (2026-12-06)

Requested by Spectra on 2026-12-06 (PR #11 follow-up).

- **College basketball and soccer are real sports.** `Sport::CollegeBasketball` (two 20-minute
  halves, 5-minute overtimes) and `Sport::Soccer` (two 45-minute halves, a clock that counts up,
  stoppage and extra time, the shootout) go through the core, the ESPN boards (league numbers
  only; the path is learned or typed), the director and the Live page. Clocks read
  "2nd half 13:20" and "67'" / "90+3'". Team stats (field goal %, 3-pointers, rebounds, assists,
  free throw %; possession, shots, shots on target, corners, fouls, yellow cards) and soccer
  cards come from the board when it sends them and are blank while a delayed stream catches
  up. The older boards stay synthetic. Trimmed public payloads from 2026-12-06 are in
  `fixtures/espn/recorded/`. No test calls the network.
- **Their own director rules** (`CollegeBasketballRules`, `SoccerRules` in `director/config.rs`).
  College: the clutch lines on halves, a 30-second last shot, overtime, the safe-lead garbage
  rule. Soccer: close is a goal or level, late is the last 15 minutes plus stoppage and extra
  time, extra time is overtime, the shootout is sudden death, three up (or two up late) is
  garbage, and every goal is a big moment.
- **Commercials per sport.** College basketball's media timeouts (the first dead ball under 16,
  12, 8 and 4 minutes) are cued from the scoreboard. Soccer takes none while the game is on:
  nothing calls a likely break or a commercial on a soccer tile; halftime, the pause before
  extra time, a delay and the final still apply. `breaks_off` and linear win as for every sport
  (ADR-007 update).
- **College BB and Soccer tabs and heroes.** The tabs appear on days those games exist. College
  basketball uses the court hero, soccer the pitch with the minute, stoppage time and cards.
  Stat bars read "7/18" and "45.5" correctly.
- **The director score shows in the game sheet**, desktop and phone (tap a game row on the
  phone's Live page), labelled, with its main factors. It stays off the rail, the phone stage,
  the tiles and the game cards, and spoiler-free hides it.
- **The live scoreboards were checked** (`docs/ESPN_DATA.md`). College basketball now requests
  group 50, so the board is the division rather than the short list of games that involve a
  ranked team. Dark logos come from `logoDark`. Pro basketball uses the same team-stat rows as
  college. A game that has not started, and a postponed one, do not show statistics (those are
  season totals or zeros).   The hoops situation bar no longer names a team with the ball when
  the feed didn't say who has it: the live college basketball situation is a last play and a
  win probability.
- **Hero names stay off the center slash** on the narrower Live hero, and the phone game sheet
  keeps the director score's factors above the tab bar.

## [Unreleased] — Director, multiview and commercial tweaks (2026-12-05)

Requested by Spectra on 2026-12-05.

- **One Live page.** Games and channels share Live. The nav is Live and Multiview. The settings
  gear is in the top bar and hidden on Multiview; on the phone it opens the full settings sheet
  instead of a bottom tab. The director score is not shown. A sport with no game today has no
  tab. Each sport's hero uses its own field, and the story line is a stat line.
- **Side by side is gone from the PC multiview.** The layout and its "Also live" bench are
  removed from the Layout menu, `G`, Auto and the code (CSS, geometry, tests). Seven layouts
  remain: Focus, 1 + 3, Quad, 1 + 5, Six, 1 + 7, Eight. A saved Side by side pick falls back to
  Auto. Two games on Auto use 1 + 3 (the spare slots take games in commercial, else stay empty).
  The phone's 1 + 3 / 2 × 2 screens are unchanged.
- **Auto uses an equal grid when no game stands out.** The core now decides Auto's shape
  (`director/auto_layout.rs`, `snap.autoStyle`): 1 + n only while one game in play leads the
  runner-up by more than the switch margin (`directorMargin`); otherwise Quad, Six or Eight.
  Exactly on the margin and ties count as close. A new shape waits 5 s while the same games
  stay on; a change in which games are on applies at once. Settings → Switch margin says so.
  The demo timeline was re-exported with the new field.
- **A commercial is called from the game clock, not from any text.** Once a stream's game
  clock has been seen running, only the clock (running, stopped or 0:00), a halftime mark,
  overtime or the game's score mean the scorebug is up. An ad's "SAVE 25%", a phone number or a
  promo time ("SAT 7:30") is now a missing scorebug instead of keeping the tile live. Baseball
  and streams whose clock hasn't been read yet keep the old number rule. Desktop and Android
  use the same core path (ADR-007 update).
- **A highlight is never a commercial.** A frame without the scorebug that shows a REPLAY or
  HIGHLIGHT tag, or the network mark, is a highlight: it no longer counts toward "back after
  break", a black frame or silence during it doesn't confirm a likely break, and a tagged
  replay with the network mark can end a commercial. The mark alone counts only on streams
  where it has been seen to leave for a commercial, and for at most 30 s after the scorebug was
  last up. The highlight discount (×0.55) is unchanged (ADR-011 update).
- **Commercial detection off wins over the clock rule and the highlight path.** Spectra's
  per-stream toggle (merged from main, 6ae6bf7) and linear channels turn commercial detection
  off. There, neither the game-clock rule, the highlight path, nor a stoppage in the feed can
  call, end or learn from a commercial, and a black frame or silence is ignored. The flag is
  applied before a feed event is routed, not only at the next tick. Halftime, intermission, a
  delay and the final still apply. Flipping the toggle mid-highlight or mid-miss-run starts the picture
  evidence over, and the director no longer puts such a stream "off air" when the network mark
  goes away (ADR-007 update).

## [Unreleased] — Android audit fixes (2026-12-05)

Fixes for the Dec 4 audit of the Android work (E1–E14). Built and tested on the build machine;
device behaviour still needs the checklist in `docs/android.md` (items 15–21 are new).

- **The phone's four tiles moved into the core** (`crates/endzone-core/src/director/slots.rs`,
  `SlotConfig`, run by `Engine::tick`, Rust tests incl. real-engine scenarios). The phone turns
  it on with the `set_slots` engine command and reads `snap.slots`; Keep, pin, swap, add and
  remove are engine commands. `src/mobile/lib/tileSlots.ts` is a thin adapter; the browser
  preview mirrors it approximately (`src/bridge/browserSlots.ts`).
- **Fixed: a game in a break scored 0 and lost its screen.** Tiles keep the director's real
  score; commercials, halftime and other stoppages get 3 min of grace, an unconfirmed return
  30 s. Pins always leave room for the program, the tile you hear and one director screen, and
  re-trim when capacity drops. Keep suppressions last until they expire, clock restarts reset
  the timers, and a forced cut never bounces a fresh tile straight back.
- **One margin.** The separate "Director sensitivity 1–7" dial is gone; the swap margin is the
  director's switch margin (`directorMargin`, Settings › Director).
- **Backups off.** `allowBackup="false"` plus backup and data-extraction rules that exclude
  every domain, so `settings.json` and its API keys stay out of cloud backup and device
  transfer. The unused FileProvider is removed.
- **TLS trusts the phone's CAs.** On Android the shell's own HTTP trusts the bundled webpki roots
  plus the phone's `AndroidCAStore` (system and user-added CAs, read over JNI, validated and
  de-duplicated). Nothing is restricted; desktop TLS is unchanged.
- **Release signing fails loudly.** A release build without a complete `keystore.properties`
  stops with a clear error unless you ask for a debug-signed sideload build
  (`npm run android:build:sideload`, `ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE=1` or
  `-Pendzone.allowDebugSignedRelease=true`). The Gradle download is pinned with
  `distributionSha256Sum`.
- **`npm run clippy:android`** lints the Android-only Rust code for `aarch64-linux-android`
  with `-D warnings` (CI wiring is the owner's call).
- **Phone media bridge** probes the native plugin before use, surfaces failures (`lastError`,
  a console warning) and clamps the volume.
- **Provider tiles on Android** say "Opens in the desktop app." instead of offering a button
  that hits Tauri's ACL error; refused commands show plain text.
- **Config checks.** Every key in `tauri.android.conf.json` is checked against an allowlist, and
  the dangerous-switch checks run on the merged Android config. The Android dev CSP allows
  `ws://*:1421` for live reload over Wi-Fi.
- **Docs.** `docs/android.md` (signing table, the sideload opt-in, `clippy:android`, new device
  checks), `docs/SECURITY.md` (23 commands, three capabilities, `mobile_media` limits, Android
  TLS, backups), `docs/ARCHITECTURE.md` and ADR-012 amendments; tests keep the command list and
  doc references in sync. `MainActivity` takes its background from the theme colour resource.

## [Unreleased] — Android app (2026-12-04)

ADR-012. Built and unit-tested; device behaviour still needs a test on the phone
(checklist in `docs/android.md`).

- **Android shell.** Tauri 2 mobile target with the Gradle project committed
  (`src-tauri/gen/android`), `tauri.android.conf.json`, capabilities split into `default`,
  `desktop` (provider windows) and `mobile` (`mobile_media`). Cleartext and mixed content are
  allowed in every build type (all domains, system + user CAs), so streams play as on the
  desktop. TLS on Android uses rustls with `webpki-root-certs` (2026-12-05: plus the phone's CA
  store); desktop TLS is unchanged. Release APKs use an optional, git-ignored
  `keystore.properties` (2026-12-05: required for release builds unless explicitly opted out).
- **Phone UI** (`src/mobile`, chosen at boot; `?mobile=1` in a browser): On now, Games,
  Multiview (1 + 3 / 2 × 2), Player and Settings. Controls hide ~4 s after the last touch, a tap
  reveals them, double-tap opens the Player, long-press opens the tile menu. One persistent wall,
  so streams never reload between views. The toast lane, the final card and the dock never
  overlap; safe areas respected. Provider-window tiles say "Opens on the desktop".
- **Four tiles, no held queue.** A pure layer over the engine picks the four playing tiles by
  FeatureScore: a swap margin (2026-12-05: the director's `directorMargin`; the sensitivity dial
  was removed), 20 s protection, 3 min break grace, pinned and listening tiles never demoted,
  big-moment cuts at once, and a toast with **Keep** for every director promotion. Fewer tiles on
  mobile data (Settings › Phone). Moved into the core on 2026-12-05 (above).
- **Background audio and PiP.** A Kotlin media plugin: foreground `mediaPlayback` service with a
  media session and notification (Mute/Unmute, Stop), audio focus (calls mute and restore),
  headphones-out mute, the WebView kept running in the background and in PiP, PiP with
  auto-enter on Android 12+ and a Mute button. Side keys change the phone's media volume; one
  EndZone volume + mute sits on top.
- **Scorebug OCR on Android** with ML Kit Text Recognition v2 (Latin model bundled, no
  download); the core reader is the fallback after a failed or slow read.
- **Tooling.** `.vscode` Android launch configs and tasks (desktop ones kept),
  `scripts/android.mjs` (cross-platform) and `scripts/android-dev.ps1` (Windows), npm
  `android:*` scripts, `npm run screenshots:mobile` (412 × 915 captures + layout audit).

## [Unreleased] — Source restrictions removed (2026-11-28)

- Add-on results are no longer dropped because they include a peer-to-peer, usenet, or archive
  field. A plain URL, video id, or external link is used for playback. A result with nothing
  the player can open is skipped, with no policy warning.
- The disabled "Import add-ons from an account" control is removed. Account import was never
  implemented.
- The repo-wide `portfolio_safe.rs` denylist is removed. The "Only add sources you're authorized
  to use." notice and the ESPN "personal use only" acknowledgement stay.

## [Unreleased] — Big moments, tunable intervals and watermark detection (2026-11-23)

ADR-011 amends ADR-010.

### Director

- **Fixed: big moments never caused a cut.** Scoring events never reached the FeatureScore
  director: `Engine::route` sent them only to the break detector, the scoring game's own
  triggers switched off on the dead ball after the score, the swing bonus couldn't clear the
  22-point barrier, the lookahead ignored scores, and an unsynced decoded stream had its
  triggers cleared (ADR-011 has the file references).
- **Big-moment path:** a touchdown, field goal, safety, goal, home run, run or lead-changing
  basket in another game is a moment with a tier per sport. It preempts the hysteresis and is
  scheduled for 10 s before it reaches that tile's stream (the feed's lead over the video is
  used, not wasted). A moment learned too late still cuts up to 30 s after it aired, logged as
  late. Guards: pin, director off and a recent click make it a suggestion; never a BREAK or
  LIKELY tile; a hold lets only a stronger moment through; a featured decisive spot yields only
  to a decisive moment; two simultaneous scores give one cut, not two.
- **Big-moment hold:** after the moment airs the director stays on that game for 15 s (longer
  while its stream shows the replay, up to 20 s). The rail says "… touchdown · coming up" until
  it airs, the dwell says "big moment, holding Ns".
- **Stream latency:** each tile uses its own learned or locked delay, else the new default
  stream delay. Unsynced decoded streams can now win the feature on a big moment.
- **Imminent signals:** goal to go +10, red zone +5, runner in scoring position +6, close and
  late +4 (hockey power play +8 once a feed reports strength). Priority only; the barrier is
  unchanged.
- **Watermark detection replaces the stub:** REPLAY / HIGHLIGHT / LIVE tags (system text read
  or the built-in reader) and the network mark learned while the scorebug is up, with
  confidence and hysteresis. A replay or highlight gets the 0.55 discount from the real signal;
  a replay on the featured game waives the barrier only after 8 s and never costs two cuts; a
  late cut into a replay is logged as one; a tagged replay is not taken for a commercial.

### Settings

- **08 Timing:** commercial check (0.25–5 s, default 1 s), scoreboard poll and play-by-play poll
  (5–120 s, default 15 s), big-moment hold (0–120 s, default 15 s), default stream delay
  (0–180 s, default 0). Stored, clamped, and applied to the running app without a restart. The
  old fixed 1 s shell tick and frame sampler and the fixed 15 s polls are gone.
- **Director → Watermark confidence** (0.50–0.95, default 0.70; SPEC §6).

### Fixed

- Mirror failover cycled back to a failed address on a tile that wasn't mapped to a game
  (`runtime::tests::a_failed_addon_stream_tries_the_next_mirror_from_that_channel` passes).
- A frame narrower than 24 px no longer panics the picture watch.
- The Settings section kicker read "of 07" after a section was added; it now counts sections.

### Eval

- Football (24 seeds): scoring plays caught live 59.7% → 90.5%, red-zone trips featured
  77.2% → 90.1%, switches per hour 26.6 → 32.2, median dwell 94.1 s → 75.6 s. Baseball: runs
  caught live 48.8% → 75.5%. Both baselines refreshed with the rationale in docs/EVAL.md; the
  baseball probe test now turns big moments off too. New report rows: big-moment cuts and
  outcomes.

## [Unreleased] — Featured game algorithm: the FeatureScore director (2026-11-22)

Spectra's Featured Game Algorithm spec (v1.1, 2026-11-21) replaces the director. ADR-010
supersedes ADR-006.

### Director

- **One score per stream:** `FeatureScore = SituationScore × SportBaseWeight ×
  PlayoffMultiplier × LivenessMultiplier × ContentTypeMultiplier + UserTeamBonus +
  UserSportBonus + AnticipationBonus + RecentSwingBonus + UpsetOrRankedBonus`, returned with its
  breakdown.
- **Situation rules per sport** on the P1–P9 tiers (100 … 10), for college and pro football,
  basketball, hockey and baseball, with close / late definitions and a sticky garbage line.
  The top trigger counts in full, the others it doesn't subsume add 10% (cap 10), plus
  win-probability tension (≤ 15) and leverage index points (≤ 20).
- **Playoffs and favourites:** postseason 1.6, elimination 2.2, clinch 2.5; favourite sport
  1.3 / 1.15; favourite team +20, +15 close and late or +10 trailing in a big spot, cap 50;
  optional "always feature my team when close and late".
- **Lookahead of delayed streams:** a P1–P3 moment that hasn't reached a stream yet adds
  50 / 40 / 30, fading with how far ahead it is. A cut it drives toasts "Switched early to …".
- **Highlights:** content type is live (1.0), highlight (0.55), unknown (0.75) or non-content
  (excluded), smoothed over 1.5 s. The network-watermark detector is a stub, so highlights are
  not detected yet.
- **Anti-thrash:** stickiness 10 + margin 12. Waived when the featured game's moment ends, it
  enters garbage time or its picture degrades. A moment that ended in the data before the
  featured stream showed it is held until it airs, and the must-feature override holds the
  user's game instead of flip-flopping.
- **Kept:** never feature a break, the stream-delay hold, the score-in-flight hold, pin /
  manual feature / director off, determinism, data-only captions, audio follows the director.
- **Fixed:** the hold-slate break policy no longer keeps a finished game featured; a swing
  caption uses the swing the stream shows, so its numbers match the printed win probability;
  a garbage-time line no longer rises with a growing lead.
- **Removed:** the leverage scorer (`signals.rs`, `Weights`), sensitivity 1–7, minimum dwell,
  the fading switch cost, the red-zone and scoring-position locks, and the "Just scored" and
  "Scoring position" reasons. Red zone, Close & late, Upset, Win-prob swing, No-hit watch and
  Pinned carry over into the new 28-reason set. No flag brings the old director back.
- **Stubs** (named, documented, listed in ADR-010 and docs/OPEN_QUESTIONS.md): watermark
  detector, leverage index (approximated), win probability when the feed has none (estimated),
  series stakes / high implication, hockey strength and empty net, onside kicks. Soccer,
  college basketball and the lower-priority sports are follow-ups.

### UI

- **Director rail:** "feature score now", bars scaled to the top score, the featured game's
  reason ("Live — CWT two-minute drill"), Highlight / Coming up / Garbage time markers, a
  formula tooltip per row, and the hysteresis rule in place of "Min dwell · red-zone lock".
- **Caption:** a switch-pressure meter replaces the dwell countdown; a highlight is tagged.
- **Settings → Director:** switch margin (0–40), stickiness (0–20), highlight discount (0.1–1),
  lookahead on/off. **Favorites:** "Always feature my team when close and late". The
  sensitivity dial, minimum-dwell meter and red-zone lock are gone; stored values are ignored.

### Eval

- Both replay baselines refreshed for the intended change (docs/EVAL.md has the before and
  after). Football scoring caught live 74.7% → 59.7%, red-zone trips 90.9% → 77.2%; baseball
  late, close spots 86.0% → 90.8%. Floors and tolerances unchanged; no break featured on any
  seed. `replay` takes `--margin`, `--stickiness` and `--director-config`.

## [Unreleased] — Multiview v3: layouts, control bar, lower-third breaks, finals (2026-11-18)

Approved by Spectra on 2026-11-18. Spec: the multiview NOTES "Implementation brief" and mockup.

### Layouts

- **Up to 8 tiles, 8 layouts:** Focus, Side by side (with an "Also live" bench), 1 + 3, Quad,
  1 + 5, Six, 1 + 7 and Eight (3 · 3 · 2). Every tile is exactly 16:9. The Layout menu in the
  control bar groups them by tile count (1 · 2 · 4 · 6 · 8); `G` steps through. Until the user
  picks one, the layout follows the tile count (the main-plus shape). Tiles past a layout's
  count stay mounted off-screen, muted, so swapping one in is instant.
- **Swap:** the hover swap button and `W` open a picker that trades slots with another tile or
  opens a live game that is on no tile. `Z` / double-click makes a tile main.

### Control bar

- Score sync (−/+ 0.5 s, AUTO), **one master volume for all streams** (slider, `M`, `↑`/`↓`,
  saved as `masterVolume`/`masterMuted` in settings), "Audio on T#" with the audio-follow
  switch, Layout, Director auto-switch, Quality, CC, PiP and Fullscreen. There is no
  play/pause, no Go live and no LIVE indicator.
- The bar collapses to a slim strip (handle or `H`; the choice is remembered) and idles to the
  strip after 2.6 s, never while a menu is open or the bar is hovered or focused.
- `M` is a client-side master mute; it never clears the engine's audio tile. The auto
  mute/unmute rules (R1–R10) are unchanged. `?` opens the shortcuts sheet.

### Breaks: a lower-third, never a full overlay

- A commercial, halftime, intermission or weather delay draws a lower-third band over the
  still-visible stream: a gradient on the bottom ≈45% of the tile, the title, the held score
  (dashes in spoiler-free), time in break with a meter, the clock and audio state, It's back
  (`B`) and Listen to the best live game. Compact tiles get one line: title, timer, It's back.
  Nothing dims, blurs or filters the picture.
- **Removed (2026-11-18): "Collapse to a bar".** The `collapse` break presentation, its
  Settings chooser ("Tiles in break") and the Dim/Bar summary are gone. A stored
  `"breakPresentation": "collapse"` is ignored and loads as the default without an error.

### Finals: the user decides

- **Changed (2026-11-18): no auto-close.** `FINAL_CLOSE_MS` (a final tile closed itself after
  10 minutes) is removed; a final stays until the user acts. The final card offers Keep
  watching (`K`), Swap in a live game and Remove tile. The director never features a final.
- **R11 (new):** a final the user keeps watching plays with sound when it had the audio
  (engine `audible` exception; the shell sends `keep_stream`, then `set_audio_tile`, which turns
  audio-follow off until `A`). If the user wasn't hearing it, Keep watching keeps the picture
  only and the audio chip offers Listen. A final that isn't kept stays muted.
- Remove tile removes at once with a confirmation toast (no undo).

### Defaults for the six minor questions (mockup defaults)

1. No separate director-caption toggle: CC means broadcast captions; the director caption
   always shows on the large main tile.
2. `M` is a client-side master mute, not `clear_audio`.
3. Remove tile on a final removes immediately, with a toast and no undo.
4. Keep watching a final you weren't hearing keeps the picture only; the chip offers Listen.
5. Audio-follow turns off after Keep watching brings the sound back (manual pick, until `A`).
6. The break gradient is the ≈45% bottom band, as mocked.

### Tooling

- `src-tauri/src/ocr.rs`: `place_word` is Windows-only; it now carries
  `#[cfg_attr(not(windows), allow(dead_code))]` (clippy `-D warnings` failed on Linux on
  `main`).

## [Unreleased] — Floodlight v3 and team logos (2026-11-17)

### Floodlight v3 (Home and Settings)

- **Theme:** Floodlight tokens on `[data-theme='floodlight']` (night-game palette, paper and
  amber, shard/cut shapes, `--ease`/`--snap`/`--k` motion) cover the whole app. Fonts are
  bundled as woff2 subsets (Anybody, Big Shoulders Display, Geist, Geist Mono; SIL OFL texts in
  `src/assets/fonts/`); nothing is fetched at runtime.
- **Endline headings:** one `<Heading>` component for ON NOW, SETTINGS, section and card titles:
  Anybody Italic caps with the yard-line slice, a run-on line and a lamp-sweep entrance (the
  Home title plays once per session). The painted letters are decoration; the heading text is in
  a visually hidden span.
- **Home:** featured-game hero (team-colour split, amber slash, logo slots with faded logo
  ghosts, big scores with a score flash, field strip, win-probability bar, "Just scored" chip),
  On the multiview and Your teams cards, Picks (the hero is left out), all games by sport, and
  the Home ⇄ Settings shard wipe. Spoiler-free renders dashes in the hero, cards and picks, hides
  the win-probability bar and drops score-based reasons (Tied, One score, Toss-up).
- **Settings:** full-screen control room with a vertical tablist of seven sections. Every
  control drives a real setting or command: director dial (sensitivity), shot-clock meter
  (minimum dwell), picture-card radios (data source, break policy, pinning, tiles in break),
  big switches, the NO SPOILERS reveal (spoiler-free), and a stream-delay knob for each tile's
  real delay (`nudge_delay`; follow-picture switch = `set_delay_follow`). Esc or "← On now"
  closes it through the wipe and focus returns to the gear.
- **Accessibility:** reduced motion (media query or the in-app switch) runs no animation or
  transition on Home or in Settings and shows headings settled. Tablist, dial, meter, knob and
  radios are keyboard operable with visible focus rings. axe-core reports 0 violations on Home,
  Home spoiler-free, Home with logos and every Settings tab. Monograms pick dark or light ink by
  contrast; the ticker is focusable when it scrolls.
- **Tooling:** clippy 1.100's `drain_collect` lint fixed in the ESPN adapter; `Rail.tsx` and
  `recommend.test.ts` formatted (they failed `prettier --check` on `main`).

### Team logos (on by default)

- **Policy:** ADR-003 has a dated amendment (2026-11-17): team logos delivered by the data
  adapters are shown by default, with no opt-in and no gating. AGENTS.md rule 1 now reads "No
  real names or marks in what we write; team logos from the feeds are on". Everything we author
  (demo slate, fixtures, tests, docs examples, screenshots) stays fictional, and no logo image
  file ships in the repo; `portfolio_safe.rs` checks that.
- **Adapters:** the ESPN-style adapter reads the team `logos` list and prefers the
  dark-background variant (then the plain `logo`, then the first https entry). The CFBD adapter
  reads `logos`/`logo` when the scoreboard response carries them; no extra request was added.
- **Local cache:** the shell (`src-tauri/src/logos.rs`) downloads each logo once into the app
  cache dir (`logos/`): https only, at most 3 redirects (each re-checked), no cookies, 10 s
  timeout, 512 KiB per file, PNG/JPEG/GIF/WebP checked by magic bytes (no SVG), 3 downloads at
  a time, 48 MiB total with oldest-first eviction, re-fetch after 7 days, 30 min back-off after a
  failure. Snapshots carry `ezlogo://localhost/<key>` (or `http://ezlogo.localhost/<key>` on
  Windows) once a logo is cached, and no logo until then, so the webview never loads a remote
  host.
- **CSP:** `img-src` is now `'self' data: blob: ezlogo: http://ezlogo.localhost` in both `csp`
  and `devCsp`. The `https:` source added in ca21571 for direct feed logos is removed, so this
  narrows the policy.
- **UI:** `TeamLogo` shows the cached logo and falls back to the team-colour monogram only when
  there is no logo or it fails to load. The browser demo stays fictional and shows monograms;
  `?logos=demo` attaches locally generated placeholder shields for screenshots.

## [Unreleased] — Baseball support (2026-11-16)

### Added

- **Baseball through the opt-in ESPN-style adapter.** Add a "baseball" row under Extra
  scoreboards and type the path yourself. No league path ships. Boards are scoreboard-only:
  inning and half, outs, count, runners, pitcher, hits and errors, delays, postponements and
  doubleheader numbers. Source matching prefers the doubleheader game a title names.
- **Director:** runners in scoring position are baseball's red zone, with a scoring-position
  lock. It also weighs baseball's own close-and-late rule, walk-off chances, a full count with
  runners on, the tying or go-ahead run late, a no-hit/perfect-game watch (toggle) and the
  board's win-probability swing. New reasons are "Scoring position" and "No-hit watch".
  Captions use inning, outs, runners and count, and each has a spoiler-safe twin.
- **Breaks:** half-inning ends and mid-inning pitching changes (toggle) are commercials.
  Reviews hold on screen without muting, and mound visits stay live. A weather delay dims the
  tile with "Back when play resumes", and a postponement closes like a final.
- **UI:** scorebug with inning arrow, outs, count and base diamond; baseball ticker rows;
  sport filter and favorites; Delay/Postponed titles; spoiler-free captions; an Extra
  scoreboards editor and the two baseball toggles in Settings.
- **Eval:** `sim::baseball` replays pitch-level synthetic baseball days with ground-truth
  breaks. A second gate (`baseline-baseball.json`) covers runs caught, half-innings with a
  runner in scoring position featured, late and close spots, switches, dwell and breaks. Also
  added: `replay --sport baseball` and a committed baseball replay fixture.
- **Scanner:** baseball league, club, ballpark, event and network terms, in any case.
  Hyphenated compounds are checked by their parts.

### Eval

Baseball (24 seeds, debug): runs caught live 57.9%, seen 72.7%, half-innings with a runner in
scoring position featured 73.3%, late and close spots 86.0%, 13.4 switches per hour, median
dwell 150 s, featured in break 0 s. Scorebug precision/recall 98.8%/95.2%, data-only
87.1%/98.3%. Football is identical to `main` on all 24 seeds, so `baseline.json` was not
refreshed.

## [Unreleased] — Nov 15 audit (2026-11-16)

### Fixed

- A playback error or an auto-close unassigns the tile and keeps the source. A failed mirror is
  skipped for ten minutes, then can be tried again.
- Port 11470 is refused on every host, including IPv6 loopback, mapped addresses, and names the
  core cannot resolve.
- A picture-watch size change no longer reads off the previous frame.
- A settings file with one bad section keeps the other sections. A file that is not JSON is
  renamed aside and survives the next save.
- Data-only tiles enter a commercial break again after a named stoppage and 45 seconds with no
  snap. Decoded tiles stay picture-driven. The eval gate now checks the worst seed and absolute
  floors, and `--write-baseline` will not replace the file with a regression.
- YouTube embeds smaller than 200×200 link out instead of embedding. The iframe is not created
  before the tile has been measured.
- The slate date uses the machine's local offset, including a daylight bias on Windows.
- Favorite teams are keyed by sport and team id. Team-name matching uses whole tokens.
- Extra scoreboard sports are paths the user supplies. The built-in board stays college
  football. The portfolio scanner matches league slugs in any case.

### Eval (24 seeds, release)

Data-only recall went from 32.9% on the pre-fix tree to 78.8% after the restore (the stale
baseline file had said 82.1%). Data-only precision is 67.3%, detect lag 36.9 s, return lag
41.3 s. Scorebug detect lag stays 6.9 s, which is where current main already was. Median dwell
is 112.6 s. The committed baseline is the debug sweep, which is what `cargo test` runs. See
`docs/EVAL.md`.

## [Unreleased] — hardening pass 2 (2026-11-15)

### Added

- **Miss log.** Every scoring play that isn't caught live gets a reason: no warning, outranked,
  tile in break, lock, dwell, delay hold, margin, or cut away. The reasons show in the replay
  and sweep reports, alongside a split of switches into forced leaves and leverage cuts.
- **Data-feed status line** (`health.rs`, `FeedStatus`). Covers offline, rate limited, refused
  API key, data error, no games today, and streams only. Each line shows the age of the data,
  a retry countdown, and Retry now / Open settings buttons. Polling backs off on failures.
  There's a new `retry_data` command.
- **"Stream won't play" tile state.** Shows Retry and Sources buttons and never shows the URL.

### Changed

- **Director catches more scores.** Caught live rose from 64.8% to 74.3% on the 24-seed sweep,
  and red-zone trips featured from 84.8% to 89.7%. Changes:
  - a scoring-threat signal
  - imminent-score cuts
  - no red-zone signal on the dead ball after a score
  - a score-in-flight hold
  - retuned weights
- **Less churn.** Switches dropped from 35.3 to 24.6 per hour, and median dwell rose from 77 s
  to 114 s. Changes:
  - a scorebug-aware LIKELY hold
  - a fading switch cost
  - the detector needs 7 missing scorebug samples after a weak stoppage, so scorebug false
    mute episodes fell from 43% to 15%
- **Red-zone trip metric:** a trip now ends at the scoring play.
- **`featuredLikelyShare`** now counts LIKELY time without the scorebug on screen.

## Hardening pass 1 (2026-11-15)

### Added

- **Eval baseline and regression gate.** `replay --sweep N` replays N synthetic Saturdays and
  reports the mean ± sd and range of 17 director and break-detector metrics, including the new
  median dwell. `fixtures/replay/baseline.json` holds the 24-seed baseline.
  `tests/eval_gate.rs` fails `cargo test` on a regression, a hard-rule breach, or a stale
  baseline. Metrics are explained in `docs/EVAL.md`.

### Changed

- **Control Room pixel match.** Region boxes and the type scale match the 01 mockup at
  1440×900 and 1280×800 (`docs/screenshots/comparison.md`).
  - Small-tile scorebug: the clock truncates with an ellipsis instead of being cut off behind
    the badges.
  - Toasts: those already in the first snapshot are no longer replayed, and only one shows at
    a time.
- **`npm run screenshots`** (`scripts/screenshots.mjs`) captures both sizes and audits the
  layout for clipped text, overlaps and offscreen regions. The browser preview accepts
  `?frame=N&freeze=1` for deterministic captures.

### Security

- **IPC is now ACL-controlled.** `build.rs` declares the app's 17 commands, and the one
  capability grants exactly those plus event listen/unlisten to the main window. The unused
  `core_version` command and `core:default` are gone.
- **Stricter URL rules everywhere a URL enters.** Credentials, control characters, bad ports,
  odd numeric hosts and non-ASCII hosts are rejected. The local streaming-server port is
  refused for every URL.
- **Redirects are checked hop by hop.** API keys never follow a redirect to another host.
- **Untrusted headers and labels from add-ons, playlists and tuners are cleaned.**
- **`add_channel` accepts only channels the shell itself read**, so the webview can't forge
  the DRM flag.
- **Tighter CSP**, with no inline styles and no remote images, plus a separate `devCsp`.
  Video embeds are sandboxed, and provider windows navigate to http(s) only.
- **Keys stay out of output.** Settings `Debug` output is redacted, and toasts scrub both
  keys.
- **Settings are re-validated on load.**
- **New tests:** property/fuzz tests (`tests/input_fuzz.rs`) and config tests
  (`src-tauri/src/security_tests.rs`). Findings and fixes are in `docs/SECURITY.md`.

## [0.1.0] — 2026-11-15 (MVP, unreleased)

First working build: a local, ad-free whiparound multiview for college football with a
deterministic director, commercial-break detection and a bring-your-own-sources model.
All data in the repo is fictional.

### Added

- **Scaffold.** A Cargo workspace (`crates/endzone-core`, `src-tauri`) plus a React 19 /
  TypeScript / Vite frontend, with ESLint, Prettier, rustfmt and clippy configured. It also
  includes the project rules (`AGENTS.md`) and ADR-001 to ADR-009.
- **Data.** CollegeFootballData adapter (the default; you bring your own key) and an opt-in
  ESPN site API adapter labelled "personal use only". Both work as request descriptors plus
  tolerant JSON parsing. A polling budget does one scoreboard call for every game and fetches
  play-by-play only for high-leverage games, stretching intervals as the monthly budget runs
  low.
- **Director.**
  - Leverage comes from red zone, close and late, win-probability swing, upset, just scored,
    rank and favourite signals.
  - Switching rules: sensitivity 1–7, a 20 s minimum dwell, the red-zone lock, a stream-delay
    hold, and never featuring a tile in break.
  - Pin modes and the featured-break policy are configurable.
  - Captions are deterministic: a 70-character headline using numbers from data only.
- **Break detector.** A LIVE → LIKELY → BREAK state machine from stoppage priors and "no snap"
  timers, optionally confirmed by scorebug template matching, black frames and silence. It
  counts down using pod lengths, shows "Back any moment" instead of going negative, and records
  B and N overrides as labelled examples.
- **Sources.**
  - Accepts an HLS stream URL, an add-on manifest URL (`url`, `ytId` and `externalUrl` only;
    peer-to-peer, usenet and archive results are ignored), or a local tuner lineup or M3U file
    (copy-protected channels are refused).
  - Provider windows run in remote-control mode.
  - Sources auto-match to games by broadcast hint, with manual mapping available.
  - The sources list ships empty and shows the authorisation notice.
- **Engine, simulator, demo and replay.**
  - One tick runs data → breaks → director → `UiSnapshot`.
  - A deterministic synthetic Saturday drives the demo (seed 7, 30-minute loop).
  - The `replay` binary scores the director and break detector against synthetic or
    CFBD-format slates and writes Markdown and JSON reports.
- **Control Room UI** (Spectra's pick).
  - Layout: top bar switches, a monospace ticker with win-probability bars, and a 4×3 stage
    with the "PGM · Featured" tally and FLIP moves.
  - Panels: a caption box with reason chip, "Why we're here" and dwell meter, a director
    leverage rail, news, highlights, and the sources and settings panels.
  - Breaks dim in place by default; collapse is a setting.
  - Accessibility: keyboard map, focus-trapped dialogs, reduced motion, and AA contrast.
- **Desktop shell.**
  - Storage: a settings store in the OS app-config dir. It is written atomically, is
    owner-only, and returns keys to the UI only as hints.
  - Runtime: a demo/live runtime with a 1 s snapshot loop and budgeted polling.
  - Commands: all sources and settings commands, plus provider windows with no IPC access.
  - Hardening: a CSP, and a headless smoke-exit hook used by `scripts/smoke-xvfb.sh`.
- **Docs and CI.** `docs/ARCHITECTURE.md`, `docs/OPEN_QUESTIONS.md` (Q1 answered: Control
  Room), a sample replay report, a demo screenshot, and one pull-request-only Linux CI
  workflow.

### Known limitations

- Live tiles use data-only break detection; frame sampling from players isn't wired yet.
- mpv is not spawned yet: tuner and MPEG-TS tiles show a "Needs mpv" note.
- The CFBD field mapping follows the public docs and has not been checked against a live
  response in this build.
- Spoiler-free mode is a beta that hides scores in the grid and ticker only.
