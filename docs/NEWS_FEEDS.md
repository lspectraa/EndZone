# News feeds you can add yourself

EndZone ships six reviewed feeds (ESPN and Yahoo Sports). They live only in
`crates/endzone-core/src/news/builtin.rs`. This page is a reading list for people who want more.
Nothing here is fetched, bundled or turned on. Paste an address in Manage feeds only if you are
allowed to use it. The app shows the headline, the publisher's teaser, a picture, the date, the
author and the categories, and opens the article in the browser. It never shows the article body.

## Tier 2 — add it yourself if you are allowed to

These are the publishers a 2026-12 feasibility read listed after the built-in six. Each one is
your feed to add, not EndZone's.

- **CBS.** The terms read for this report are restrictive. Add the feed only if those terms allow
  a personal reader that stores the headline and links out.
- **NCAA.com.** The terms are restrictive, and the reading used here allows home-page links only.
  A headline list that stores items and opens articles is outside that reading, so do not add it
  unless a later reading of the terms says you may.
- **SIDEARM school feeds.** Many athletics sites publish their own feed. Add the school's address
  only when that school lets you.
- **SB Nation.** Add it only if the site's terms allow this kind of reader.
- **MLB.com.** The built-in baseball row is the ESPN baseball feed, and it is off until you turn
  it on. An MLB.com feed is separate. Add it only if you are allowed to.
- **BBC.** Add a sport feed only if the BBC's terms allow it for the way you use EndZone.

## Tier 3 — not supported

- **Google News.** It is not a publisher feed EndZone can store as headlines with a stable link.
  It is not a built-in and there is no adapter for it.
- **The ESPN JSON news API.** Scores use the ESPN site API only after you acknowledge personal
  use. News stays on the RSS feeds. The JSON news API is not implemented.
- **Yahoo's full-text field (`content:encoded`).** It carries article HTML. EndZone skips it and
  does not lift pictures out of it (open question S1). Yahoo cards stay text until a feed also
  offers a normal picture URL.

No address in this file is read at runtime. `builtin_feeds_are_the_reviewed_table_only` does not
scan `docs/`.
