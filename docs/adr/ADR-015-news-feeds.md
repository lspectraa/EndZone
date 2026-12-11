# ADR-015: News feeds

**Status:** Accepted · 2026-12-10 · Yahoo `content:encoded` and image lifting open (S1).

## Context

The 2026-12 feasibility report, the approved mockups (`endzone-news/2026-12-10/final`), and the
owner's decision on 2026-12-10. AGENTS.md used to say news was "RSS headlines plus link-out only"
and "no bundled feed lists". `media.rs` kept only a headline and a link from a substring scan.
The publishers' RSS terms are ESPN `https://www.espn.com/espn/news/story?page=rssinfo` and Yahoo
`https://legal.yahoo.com/xw/en/yahoo/terms/otos/index.html`.

## Decision

1. Six built-in feeds (the Tier 1 table) live in a reviewed const table. Prefs store only the id,
   whether the feed is on, and the user's order. The URL is never taken from the settings file.
2. Show the headline, the publisher's teaser as plain text, the thumbnail, the date, the author
   and the categories, with the feed's name as attribution. Never render article bodies
   (`content:encoded`, Atom `<content>`). Articles open in the system browser through `open_news`
   with the stored URL.
3. Parsing stays in the core with quick-xml (ADR-002 amendment). A DOCTYPE is refused. Size,
   depth and item caps apply.
4. One JSON store in the app cache directory (7 days, 500 items). Not SQLite.
5. Conditional GET, deterministic jitter, backoff, and at most 4 fetches in flight. Feeds are
   polled in every mode.
6. Pictures load only through the `ezimg:` cache. The CSP adds only that local scheme.
7. Dedup by guid, canonical URL and title tokens. The top feed in the user's order wins a
   duplicate.
8. Stories appear on the News page, the Home lane and spare multiview tiles. They never affect
   the director, the auto layout, audio or the phone's slots.

## Consequences

A terms re-check per publisher is part of a release that changes the table. URL rot is fixed by
editing one table. The CSP gains `ezimg:`.

## Alternatives rejected

`feed-rs` pulls a much larger tree, including its own date and HTML stacks. Fetching in the
webview needs a wider `connect-src` and skips the shell's redirect rules. SQLite is a native
build and an NDK cost for 500 rows. Rendering `content:encoded` is a terms question and stays
flagged as S1.

## Enforced by

`builtin_feeds_are_the_reviewed_table_only`, `agents_md_news_rule_is_current`,
`content_encoded_is_never_a_teaser`, `production_csp_is_tight`,
`remote_image_urls_never_reach_the_snapshot`, and the ESLint `dangerouslySetInnerHTML` rule.
The last four land with the parser, the picture cache and the shell.
