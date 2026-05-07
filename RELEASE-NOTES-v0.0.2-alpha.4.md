# 0.0.2-alpha.4

Adds a clean uninstall / reset path so dogfood test cycles can start from a known state.

## What's new

- **`codex-daemon uninstall`** ... new subcommand. Stops the running daemon, removes the Codex MCP entry. Keeps `~/.codex-daemon/` (pairing key + E2EE key) so a reinstall reuses pairing.
- **`codex-daemon uninstall --purge`** ... same plus `rm -rf ~/.codex-daemon/`. Use when the user wants a fully fresh next install (new pair, new keys).
- **`codex-daemon uninstall --dry-run`** ... print the plan without doing anything.

Safety:

- Never touches `~/.codex/` or `~/.ldm/`.
- Never removes unrelated Codex MCP servers (only `wip-codex-remote-control`).
- Idempotent. Running twice exits cleanly.

After `codex-daemon uninstall`, remove the npm package itself with `ldm uninstall wip-codex-remote-control` (or `npm uninstall -g wip-codex-remote-control`). The daemon binary can't reliably uninstall its own bin while running, so the package-removal step stays explicit.

## Why

The narrow pre-hardening baseline test ran into ambiguous post-state on the first attempt (daemon process management). Without a one-command reset, every retry needed manual cleanup of MCP entries, pidfiles, and pairing artifacts. `codex-daemon uninstall --purge` is now that reset.

## Install / reset cycle

```bash
# Install
ldm install --alpha wip-codex-remote-control
codex mcp add wip-codex-remote-control -- codex-daemon-mcp
codex-daemon start

# Reset to fresh
codex-daemon uninstall --purge
ldm uninstall wip-codex-remote-control
```

## Caveats

- Approval-needed UX (Phase 4) is not yet implemented.
- Multi-device hardening (Phase 5) is not yet implemented.
- App Server pivot (Phase 7) queued post-dogfood.
- The `codex mcp remove` step depends on Codex CLI supporting the `mcp remove` subcommand. If your Codex CLI version doesn't support it, `codex-daemon uninstall` prints fallback instructions to manually remove the `[mcp_servers.wip-codex-remote-control]` block from `~/.codex/config.toml`.
