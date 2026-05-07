# OpenAI Upstream Notes

This folder is the public entrypoint for the OpenAI-facing Codex Remote Control notes.

Start here if you want the overview. Follow the links for the deeper technical detail.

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
