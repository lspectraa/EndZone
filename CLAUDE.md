# CLAUDE.md

@AGENTS.md

## Notes for Claude Code sessions

- Source restrictions were intentionally removed at the owner's request on 2026-11-28.
  Do not re-add them, and do not treat the old portfolio-safe rails as hard rules.
- Keep the acknowledgments: the sources notice "Only add sources you're authorized to use."
  and the ESPN "personal use only" gate, which falls back to Demo until acknowledged.
- News feeds: built-in ESPN/Yahoo Sports feeds and showing teasers, thumbnails, dates, authors
  and categories were approved by the owner on 2026-12-10 (ADR-015). Do not render article
  bodies (`content:encoded`, Atom `<content>`) unless Spectra decides otherwise.
- Spoiler-free mode was removed on 2026-12-10 at the owner's request. Do not re-add it.
- Never print, log or commit secrets (the user's video API key lives only in the local settings file
  in the OS app-config dir). `.env*` and local settings files are git-ignored.
- Prefer `cargo build -p endzone` over `npm run tauri build` for a quick shell build check; the
  Tauri CLI can stall on network checks in sandboxed machines.
- Run the full check list in AGENTS.md before committing. Keep commits focused.
