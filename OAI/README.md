# OpenAI Upstream Notes

This folder is the public entrypoint for the OpenAI-facing Codex Remote Control notes.

Start here if you want the overview. Follow the links for the deeper technical detail.

## Current Status

The upstream packet has been posted and answered.

- RFC issue: <https://github.com/openai/codex/issues/21551>
- Follow-up discussion: <https://github.com/openai/codex/discussions/21558>

OpenAI's issue response confirmed the current App Server assumption: one active client interacts with a thread at a time, each client starts its own App Server instance, and those instances do not currently talk to each other. That directly affects live TUI plus browser plus phone co-presence.

The discussion response says OpenAI is actively discussing this surface internally, any guidance may change, and the practical recommendation is to use a short-term solution for exploration while staying ready to pivot.

Since the RFC, related public Codex issues have continued to appear:

- #21743: Codex Desktop open thread view does not refresh after another app-server client appends a turn.
- #21848: Cross Application Context Sharing. Closed as duplicate.
- #22003: Support injecting command output from background completion into the active Codex session.

These are not all duplicates of Remote Control. They are continuing evidence that users and integrators keep touching the same broader surface: multiple clients, app-server-visible thread updates, background work entering an active session, and shared context across Codex surfaces.

For WIP, that means:

- keep dogfooding the patched Codex fork;
- keep the App Server delta isolated and easy to remove or replace;
- do not press for an upstream PR until OpenAI's direction settles;
- continue product work on daemon, relay, pairing, browser, and phone surfaces because those are WIP-owned and do not depend on Codex App Server direction.

## Overview

Codex Remote Control lets a browser or phone drive the same live Codex thread as the local TUI.

The core architecture is:

```text
Codex TUI -> Codex App Server -> local daemon -> relay -> browser or iOS client
```

Remote Control is not a terminal screen mirror and not a second Codex runner. It is a peer client path for the same live Codex thread. Codex still runs locally on the user's machine.

The OpenAI upstream question is narrow:

```text
Is Codex App Server the intended surface for external peer clients that attach to the live TUI thread?
```

## Reading Order

1. [Architecture](architecture.md): the system overview, component diagram, and trust boundary.
2. [Issue draft](app-server-peer-client-issue-draft.md): the exact OpenAI issue text we can post after final review.
3. [Codex-only patch boundary](codex-only-patch-boundary.md): what belongs in a Codex upstream patch and what stays in WIP product code.
4. [Artifacts](artifacts/README.md): screenshots, short demo videos, and public proof links.

Two diagrams are intentional: `architecture.md` shows WIP's specific deployment; the issue draft shows the abstract peer-client surface for upstream framing.

For current product behavior, see [TECHNICAL.md](../TECHNICAL.md).

## Public Boundary

These docs are safe to publish with the Remote Control repo. They intentionally exclude:

- private WIP repo paths;
- private product tickets;
- security-review notes;
- internal dogfood transcripts;
- hosted relay implementation details beyond the architecture boundary.

The Codex fork patch is a separate artifact. It should live on a clean Codex fork branch or be summarized in the OpenAI issue. It should not be mixed into this product repo.

## Upstream Contribution License

The docs and product code in this repo stay under this repo's normal license.

If OpenAI wants the Codex-only patch as an upstream PR, we will submit that PR to `openai/codex` under that repository's license and contribution terms. The current `openai/codex` repository is Apache-2.0 licensed. The intent is to follow OpenAI's upstream rules for the Codex contribution rather than create a special company-specific license carve-out in this repo.

## Credits

Prepared by Parker Todd Brooks with Lēsa, Claude Code, and Codex.
