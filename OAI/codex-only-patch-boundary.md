# Codex-Only Patch Boundary

The Remote Control product spans several pieces:

- WIP-patched local Codex runtime for dogfood;
- local daemon;
- hosted relay;
- browser client;
- future iOS client;
- install and pairing flow.

The OpenAI upstream patch is not that whole stack.

The upstreamable question is narrower:

```text
Can Codex App Server support peer clients attached to the live TUI thread?
```

## Current Upstream Signal

OpenAI responded to the RFC issue and discussion:

- Issue #21551: <https://github.com/openai/codex/issues/21551>
- Discussion #21558: <https://github.com/openai/codex/discussions/21558>

The issue response confirmed the current implementation model: one active client per thread, separate App Server instances per client, and no current inter-instance communication. The discussion response says the relevant area is under active internal discussion and recommends using a short-term solution for exploration while being ready to pivot.

Practical boundary after that response:

- keep this patch as a dogfood fork, not a permanent upstream assumption;
- do not broaden it into WIP product code;
- do not open a formal upstream PR until OpenAI indicates that an external contribution is useful;
- keep the delta small enough to rebase, delete, or replace when OpenAI's direction becomes public.

Follow-on public issues #21743, #21848, and #22003 show that adjacent active-session coherence questions keep appearing across Codex Desktop, App Server clients, background work, and shared context. That strengthens the reason to document the patch clearly, but it does not change the boundary: the Codex-only patch remains a narrow exploration of App Server live thread fanout.

## What Belongs In The Codex Patch

A clean Codex-only candidate should include only Codex-side changes such as:

- live thread event fanout;
- independent App Server listener subscriptions;
- preservation of legacy `next_event()` behavior;
- tests showing two App Server clients can subscribe to the same loaded thread and receive matching turn notifications;
- optional follow-up work for current-thread metadata, if maintainers ask for launch or discovery details.

Expected Codex-side files:

```text
codex-rs/core/src/codex_thread.rs
codex-rs/app-server/src/request_processors/thread_lifecycle.rs
codex-rs/app-server/tests/suite/v2/connection_handling_websocket.rs
```

## What Does Not Belong In The Codex Patch

Do not include:

- WIP relay code;
- local daemon protocol code;
- Kaleidoscope or browser UI code;
- native iOS code;
- passkey or account-wallet code;
- install flow;
- WIP product tickets;
- private security notes;
- dogfood transcripts;
- private repo paths.

## Branch Shape

The Remote Control product docs can live on `main`.

The Codex candidate patch should stay on a separate Codex fork branch until OpenAI confirms direction. That branch should be based on fresh upstream `main`, pass focused Codex tests, and contain no WIP product code.

That separation lets us do both things at once:

- publish public Remote Control docs from this repo;
- keep the Codex patch reviewable as a small upstream contribution.

## License Shape

The Remote Control repo keeps its normal license.

The Codex-only patch should be submitted to `openai/codex` under OpenAI's repository license and contribution terms. As of this note, `openai/codex` is Apache-2.0 licensed. We should not add an OpenAI-only MIT carve-out here. The clean path is to contribute the upstream patch on OpenAI's terms if maintainers ask for it.

## Validation Before Sharing Upstream

Before opening an OpenAI issue or PR:

- rebase the Codex candidate on fresh upstream `main`;
- run the upstream hygiene check;
- run focused Rust tests for event fanout and App Server peer subscription;
- confirm no `ai/**` files are present;
- confirm no WIP relay, daemon, browser, iOS, passkey, install, or product-security notes are present;
- link to public-safe Remote Control docs only.
