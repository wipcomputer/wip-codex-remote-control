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
