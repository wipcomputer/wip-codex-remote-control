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
