# CLAUDE.md

@AGENTS.md

## Notes for Claude Code sessions

- The rails in AGENTS.md are hard rules. If a request would add real team/network names, a source
  list, peer-to-peer support, account scraping or DRM workarounds, stop and say so instead.
- Never print, log or commit secrets (the CFBD API key lives only in the local settings file in the
  OS app-config dir). `.env*` and local settings files are git-ignored.
- Prefer `cargo build -p endzone` over `npm run tauri build` for a quick shell build check; the
  Tauri CLI can stall on network checks in sandboxed machines.
- Run the full check list in AGENTS.md before committing. Keep commits focused.
