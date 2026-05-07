# 0.0.2-alpha.3

Daemon lifecycle fix. `codex-daemon start` now forks into the background and returns cleanly.

## What's new

- **`codex-daemon start` daemonizes by default.** The command writes the pidfile, prints "started (pid N)", and returns. The daemon keeps running. No more terminal-blocking, no more nohup/tmux improvisation in the install flow.
- **`codex-daemon start --foreground`** keeps the daemon attached to the terminal. Use this for debugging.
- **Daemon log file** at `~/.codex-daemon/daemon.log`. `codex-daemon status` now prints the log path so you can `tail` it.
- **`usage()` rewritten** to document each subcommand inline.

## Why

The 0.0.2-alpha.2 install flow had three sequential commands: `ldm install`, `codex mcp add`, `codex-daemon start`. The third one ran foreground and blocked the terminal, which broke installer agents that expected commands to return cleanly. Agents then improvised `nohup` / `tmux` / `screen` to keep the daemon alive, creating brittle and inconsistent state. Now there's one documented lifecycle path: `start` returns, daemon survives, `stop` shuts it down.

## Install

```bash
ldm install --alpha wip-codex-remote-control
codex mcp add wip-codex-remote-control -- codex-daemon-mcp
codex-daemon start          # returns cleanly
codex-daemon link           # one-time pair
```

Then in Codex: `/remote-control`.

## Caveats

- Approval-needed UX (Phase 4) is not yet implemented.
- Multi-device hardening (Phase 5) is not yet implemented.
- App Server pivot (Phase 7) queued post-dogfood.
