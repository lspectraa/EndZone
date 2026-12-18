# Agent adapters

Canonical instructions: `/AGENTS.md`  
Canonical skills: `/skills/<name>/SKILL.md`  
Canonical notes: `/docs/`

This folder is optional. If an IDE or CLI looks here for skills, copy or symlink `/skills/*` into `.agents/skills/` — do not fork the bodies.

Other thin pointers shipped with the kit:

- `CLAUDE.md` — Claude Code
- `.github/copilot-instructions.md` — GitHub Copilot
- `.cursor/rules/agent-knowledge-base.mdc` — Cursor always-on (short)
- `.cursor/hooks/session-start.cjs` — Cursor env-only hook; skip on other tools
