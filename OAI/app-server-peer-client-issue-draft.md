# OpenAI Issue Draft: App Server Peer Clients

This issue was posted at <https://github.com/openai/codex/issues/21551>.

Follow-up discussion moved to <https://github.com/openai/codex/discussions/21558>.

## Response Status

OpenAI responded on the issue with a clear current-architecture answer:

- Codex currently assumes one active client interacts with a thread at a time.
- Starting a thread in the TUI and then starting the desktop app assumes the user closes the TUI thread before interacting with it from the desktop app.
- Each client starts its own App Server instance.
- Those App Server instances do not currently talk to each other.
- The issue was closed procedurally because it was framed as a question; follow-up questions were directed to the Discussions forum.

OpenAI then responded in the discussion:

- the relevant topics are under active internal discussion;
- any guidance provided now may be invalidated in the future;
- the recommendation is to pick a short-term solution that works for the exploration and be ready to pivot.

WIP's working interpretation:

- the one-active-client model is the exact boundary the three-way co-presence patch ran into;
- our patched fork is an acceptable short-term dogfood path;
- the App Server delta should stay isolated so it can be removed, rebased, or replaced when OpenAI's direction settles;
- no formal upstream PR should be opened unless OpenAI asks for one or publishes direction that matches the patch shape.

## Continuing Public Signal

After this RFC and discussion, GitHub Actions mentioned the issue in additional public Codex issues:

- #21743: <https://github.com/openai/codex/issues/21743>. Codex Desktop open thread view does not refresh after another app-server client appends a turn. Open.
- #21848: <https://github.com/openai/codex/issues/21848>. Cross Application Context Sharing. Closed as duplicate.
- #22003: <https://github.com/openai/codex/issues/22003>. Support injecting command output from background completion into the active Codex session. Open.

These issues should not be collapsed into one exact feature request. The useful signal is broader: public users keep running into adjacent active-session coherence problems across Codex Desktop, App Server clients, background work, and shared context. That supports keeping the WIP patch isolated, documented, and ready to pivot rather than treating the RFC as a one-off conversation.

## Title

```text
App Server: peer-client co-presence with the live TUI thread (RFC)
```

## Body

````markdown
## Summary

We are building a remote rich client for a local Codex TUI session. The goal is not to run a second Codex agent and not to scrape terminal pixels. The goal is for a second local client to attach to the same live Codex thread as the TUI, hydrate history, receive streamed thread events, start or steer turns when appropriate, and surface approvals or Stop state through the same App Server protocol.

The public App Server docs describe `codex app-server` as the interface for rich clients that need conversation history, approvals, and streamed agent events. That sounds like the right layer, but we want to confirm the intended architecture before preparing a formal PR.

Docs reference:
https://developers.openai.com/codex/app-server

We are not asking about exposing the experimental App Server WebSocket transport to the public internet. The question here is the local App Server peer-client semantics for a live TUI thread.

Related public issues:

- https://github.com/openai/codex/issues/9224: Codex Remote Control (open; previously closed and then reopened due to continued user requests)
- https://github.com/openai/codex/issues/13543: Remote Control Sessions via QR Pairing (Local-first) (closed as completed; this RFC is about the live multi-subscriber event-fanout gap we still observed)
- https://github.com/openai/codex/issues/14722: Sync CLI and app-server sessions (open)
- https://github.com/openai/codex/issues/16614: Clarify expected codex app-server thread visibility in Desktop history and why custom-client threads are recorded as vscode (open)

## Architecture

```mermaid
flowchart TD
    subgraph Local["User machine: local Codex runtime"]
        TUI["Codex TUI\nCodex-owned\nLocal interactive client"]
        AppServer["Codex App Server\nCodex-owned\nProposed peer-client surface"]
        Peer["External peer client\nIntegration-owned\nLocal App Server client"]

        TUI <--> AppServer
        AppServer <--> Peer
    end

    subgraph Transport["Optional external transport"]
        Relay["Encrypted frame transport\nNot runtime authority"]
    end

    subgraph Remote["Remote UI"]
        UI["Browser or mobile client\nThread mirror, not terminal pixels"]
    end

    Peer <--> Relay
    Relay <--> UI
```

In our proof, Codex still runs locally. The external client is a peer client of App Server, not a second Codex runner. Any hosted transport outside the machine only carries encrypted client frames and is not authoritative over Codex runtime state.

## What we observed

With stock App Server, a separate client can initialize, resume a stored thread, hydrate persisted history, and start a turn.

With stock App Server, full co-presence was not observed in our tested build: an additional observer did not reliably receive a normal TUI-originated turn stream, and an App Server-started turn was not live-rendered back through the active TUI/browser path as one shared event bus.

With a narrow local Codex patch that adds multi-subscriber live thread event fanout, we observed full co-presence across three surfaces: TUI, desktop web, and phone web. The demo video shows three originating turns, one from each surface, each appearing live on the other two. Three originations, two observers each, no handoff, no terminal mirror.

That suggests the missing primitive may be multi-subscriber live thread events, not a product-specific remote-control feature.

Demo artifacts:

[Demo video (MP4): TUI, desktop web, and phone web on the same thread, three originating turns](https://github.com/wipcomputer/wip-codex-remote-control/blob/main/OAI/artifacts/wip-remote-control-coherence-demo-2026-05-07.mp4)

![Static still from the WIP Remote Control Coherence demo](https://raw.githubusercontent.com/wipcomputer/wip-codex-remote-control/main/OAI/artifacts/wip-remote-control-coherence-demo-screenshot.png)

Static still note: captured at the end of the recording after one client had disconnected; the live three-way flow is in the video.

## Codex-only patch shape

We have a narrow local branch based on upstream `main` that only changes Codex-side event fanout:

- add an event fanout in `CodexThread`;
- let legacy callers keep using `next_event()`;
- let App Server listener tasks subscribe independently;
- add a websocket App Server test where two clients resume the same thread, one starts a turn, and both receive matching turn notifications.

Touched files:

```text
codex-rs/core/src/codex_thread.rs
codex-rs/app-server/src/request_processors/thread_lifecycle.rs
codex-rs/app-server/tests/suite/v2/connection_handling_websocket.rs
```

This branch does not include any hosted relay code, browser UI, mobile UI, install flow, or product-specific protocol.

Patch branch: https://github.com/wipcomputer/codex/tree/cc-mini/app-server-multi-listener-rfc
Compare: https://github.com/openai/codex/compare/main...wipcomputer:codex:cc-mini/app-server-multi-listener-rfc

## Question

Is App Server intended to support this kind of live peer-client co-presence with the Codex TUI?

If yes, is multi-subscriber live thread event fanout the right direction for an upstream PR, or is there a different App Server surface OpenAI wants external rich clients to use for attaching to the active TUI thread?

Happy to iterate on patch shape, prepare a formal upstream PR under Apache-2.0, or redirect to a different App Server surface if maintainers indicate the intended direction.
````
