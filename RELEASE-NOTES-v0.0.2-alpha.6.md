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
