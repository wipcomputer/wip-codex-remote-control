# 0.0.2-alpha.7

Remote Control v1 session identity fix.

## What's in alpha.7

- `/remote-control` now prefers the invoking Codex session from `CODEX_THREAD_ID`, so the generated URL targets the current session instead of the most recently updated entry in `~/.codex/session_index.jsonl`.
- `session.attach` now returns `threadName` from Codex session metadata. The UUID remains the routing identity for attach, send, interrupt, and audit behavior.
- Untitled sessions can still generate and open a Remote Control URL. The browser shows `Untitled Codex session` plus the UUID.
- Regression coverage now proves the current session wins over stale recent sessions and manual UUID links still work when title metadata is missing.

## Scope

This is the boring v1 model: one URL controls one Codex session. No picker, no control panel, no alias registry, and no multi-session switching.
