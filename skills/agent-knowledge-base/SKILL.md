---
name: agent-knowledge-base
description: How to use this repo's docs vault without wasting tokens. Use when indexing an app, updating architecture or ADRs, or when unsure which note to open.
---

# Agent knowledge base

`AGENTS.md` is the always-on guide. This skill is for vault work only.

Do not open playbook, DoD, architecture, or pre-review QA before a targeted coding task. When a subsystem is unfamiliar, read one note — usually `docs/app/architecture.md`. After a large feature, run `docs/processes/pre-review-qa.md` before reporting done.

Skills live in `skills/` at the repo root. Editors that only scan `.cursor/skills/` or `.agents/skills/` may symlink each skill directory there. Do not keep a second edited copy under `docs/skills/`, `.cursor/skills/`, or `.agents/skills/`.

[[compounding-knowledge]] only when asked or after meaningful feature work. [[living-adr]] only if asked or a real decision was made.

EndZone keeps one systems note at `docs/ARCHITECTURE.md` (`docs/app/architecture.md` points at it). Open another product note only when that surface is the unfamiliar part: `docs/android.md`, `docs/RELEASING.md`, `docs/CONTROLLER.md`, `docs/ESPN_DATA.md`, `docs/NEWS_FEEDS.md`, `docs/STEAM_DECK.md`, `docs/EVAL.md`, `docs/OPEN_QUESTIONS.md`, `docs/SECURITY.md`, `docs/adr/`, `docs/screenshots/`. Commands: `docs/app/run-test-lint.md`. UI check: `docs/app/verify.md`.
