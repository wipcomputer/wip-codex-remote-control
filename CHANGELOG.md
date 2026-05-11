# Changelog

## 0.0.3-beta.1 (2026-05-11)

Public prerelease for the updated OAI packet, OpenAI response status, and E2EE restart-regression documentation. This publishes the current Remote Control evidence packet to the public mirror instead of leaving the public repo behind the private dogfood branch.

## 0.0.2-alpha.22 (2026-05-11)

alpha prerelease

## 0.0.2-alpha.21 (2026-05-11)

Document Remote Control hardening architecture for tenant boundary, pair-status poll token, and E2EE reconnect registration

## 0.0.2-alpha.20 (2026-05-11)

Remote Control daemon re-registers its E2EE public key on relay reconnect

## 0.0.2-alpha.19 (2026-05-11)

alpha prerelease

## 0.0.2-alpha.18 (2026-05-07)

alpha prerelease

## 0.0.2-alpha.17 (2026-05-07)

alpha prerelease

## 0.0.2-alpha.16 (2026-05-07)

alpha prerelease

## 0.0.2-alpha.15 (2026-05-06)

alpha prerelease

## 0.0.2-alpha.14 (2026-05-06)

Include model and reasoning effort in Remote Control session status metadata.

## 0.0.2-alpha.13 (2026-05-06)

Pass Remote Control session status metadata for mobile web header.

## 0.0.2-alpha.12 (2026-05-05)

alpha prerelease

## 0.0.2-alpha.11 (2026-05-05)

alpha prerelease

## 0.0.2-alpha.10 (2026-05-05)

alpha prerelease

## 0.0.2-alpha.9 (2026-05-05)

alpha prerelease

## 0.0.2-alpha.8 (2026-05-05)

alpha prerelease

## 0.0.2-alpha.7 (2026-05-04)

alpha prerelease

## 0.0.2-alpha.6 (2026-04-30)

# 0.0.2-alpha.6

Release-hygiene fix. Same daemonize semantics that alpha.5 documented but never actually shipped.

## Why this exists

alpha.5 added `startBackground` / `startForeground` to `src/cli.ts` and the install spec promised "`codex-daemon start` returns cleanly; the daemon keeps running." A baseline-retry walkthrough caught the real story: the published `dist/cli.js` in alpha.5 was the **old** foreground-only build (142 lines, no `startBackground`, no `--foreground`, no `detached`/`unref`). `dist/` is gitignored and the package had no `prepack` hook, so `wip-release` shipped whatever happened to be in the local `dist/` at the time.

Result: every alpha.5 install of `codex-daemon start` blocked the terminal. The install flow could not reach `link` or `/remote-control` without nohup/tmux/screen workarounds (which the spec explicitly forbids).

## What's in alpha.6

- **Same daemonize code path as alpha.5's source** ... `codex-daemon start` re-spawns itself detached with `--foreground`, parent waits for the pidfile and exits 0. This time it's actually in the published tarball.
- **`prepack` script**: cleans and rebuilds `dist/` before `npm pack` reads `files`. `npm publish` can no longer ship a stale build.
- **`prepublishOnly` script**: runs `npm test` before publish. A red test aborts the publish.
- **New release-shape test**: greps `dist/cli.js` for the seven required daemonize/version symbols (`startBackground`, `startForeground`, `--foreground`, `detached: true`, `.unref()`, `CODEX_DAEMON_DETACHED`, `readPackageVersion`). Fails the release if any are absent. This is the test that would have caught alpha.5.

## Acceptance for the next baseline retry

After upgrading:

```bash
codex-daemon --version          # should print 0.0.2-alpha.6
codex-daemon start              # returns to shell within ~3 seconds
codex-daemon status             # shows running
ls ~/.codex-daemon/daemon.log   # log file present and growing
```

No `nohup`, `tmux`, `screen`, `&`, or any other backgrounding mechanism should be needed. If `start` blocks the terminal, the install is wrong, not the user.

## Caveats

- Approval-needed UX (Phase 4) is not yet implemented.
- Multi-device hardening (Phase 5) is not yet implemented.
- App Server pivot (Phase 7) queued post-dogfood.

## 0.0.2-alpha.5 (2026-04-29)

# 0.0.2-alpha.5

Daemon-side fixes for Cody's installer/versioning blocker list. Pairs with an LDM OS PR (separate) that fixes the upgrade semantics on the LDM side.

## What's new

- **`codex-daemon --version`** (also `codex-daemon -v` and `codex-daemon version`). Prints the installed package version. Used by the install spec to detect upgrade-needed by comparing local against `npm view dist-tags`.
- **SKILL.md no longer pins a specific alpha version.** Frontmatter `version: "current @alpha"`. The "Detect whether stable is real" section uses `npm view ... dist-tags` as source of truth instead of hardcoded version strings.
- **New "Verify the upgrade" recipe** under "Already installed → 3. Ask": shows how to compare `codex-daemon --version` against `npm view`, and gives the documented force-upgrade path (`codex-daemon uninstall --purge` → `ldm uninstall` → reinstall) if they diverge.
- **New rules** in the AI directives:
  - **Stale-pidfile recovery** ... `codex-daemon stop` then `start`. Do not delete the pidfile by hand. Do not start a second daemon to "fix" it.
  - **Never pin a stale alpha version.** Use the `@alpha` tag, not a hardcoded version string.
  - **Detect upgrade-needed.** Compare `--version` against `npm view dist-tags` before recommending re-install.

## Why

The narrow pre-hardening baseline test ran into a cascade of installer/version issues: alpha.2 stayed installed even after npm alpha moved to alpha.3 and alpha.4; the test agent tried to pin alpha.3 after npm reported alpha.4; there was no `--version` command to verify what was actually installed. This release covers the three daemon-side items.

The remaining LDM-side item (`ldm install --alpha` upgrade semantics + `ldm uninstall <pkg>`) ships in a separate PR against `wip-ldm-os-private`.

## Caveats

- Approval-needed UX (Phase 4) is not yet implemented.
- Multi-device hardening (Phase 5) is not yet implemented.
- App Server pivot (Phase 7) queued post-dogfood.

## 0.0.2-alpha.4 (2026-04-29)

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

## 0.0.2-alpha.3 (2026-04-29)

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

## 0.0.2-alpha.2 (2026-04-28)

# 0.0.2-alpha.2

First alpha that's eligible for real dogfood. The four pre-dogfood gates are code-closed and CI-tested via `npm test`.

## What's new

- **Phase 2.5 E2EE landed.** The wip.computer relay carries only ciphertext now. ECDH P-256 + HKDF-SHA-256 + AES-256-GCM, per-direction keys, monotonic seq counters. The daemon refuses any plaintext `session.*` over the relay when it has an E2EE identity loaded (it closes the WS with code 4002).
- **Phase 3 session.attach landed.** Opening a URL for a known thread resumes via `codex.resumeThread`. Unknown thread shows a "Start new remote session" fallback. The daemon never silently allocates a new thread under a URL.
- **Gates 1-4 wired into CI.** `npm test` runs 20 assertions across privacy, plaintext rejection, attach, and interrupt. ~900ms.
- **Install spec at wip.computer/install/wip-codex-remote-control.txt.** Paste the prompt from the README into Codex (or any AI) and it walks you through install + pairing.

## Install

```bash
ldm install --alpha wip-codex-remote-control
codex-daemon link        # one-time pairing on your phone
codex-daemon start
```

## Test

Open `https://wip.computer/codex-remote-control/<any-thread-id>` on your phone. Composer enables when: signed in + daemon online + e2ee ready + attached.

## Caveats

- Approval-needed UX (Phase 4) is not yet implemented.
- Multi-device hardening (Phase 5) is not yet implemented.

## 0.0.2-alpha.1 (2026-04-28)

phase 1 daemon, phase 2a MCP wrapper, phase 2b relay client + codex-daemon link. alpha for end-to-end test with kaleidoscope.wip.computer/codex-remote-control.
