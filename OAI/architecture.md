# App Server Peer Client Architecture

Codex Remote Control proves one product-level use case:

```text
A browser or phone can drive the same live Codex thread as the local TUI.
```

The important upstream question is whether Codex App Server is the intended surface for that kind of peer client.

## OpenAI Response Status

The public RFC was posted at <https://github.com/openai/codex/issues/21551> and moved to Discussions at <https://github.com/openai/codex/discussions/21558>.

OpenAI clarified that Codex currently assumes one active client per thread. Each client starts its own App Server instance, and those instances do not currently talk to each other. That explains why stock App Server did not provide the live shared event bus we needed for TUI plus browser plus phone co-presence.

OpenAI also said this area is under active internal discussion and recommended choosing a short-term solution for exploration while staying ready to pivot.

Follow-on public issues after the RFC reinforce that this surface keeps recurring:

- #21743 covers Codex Desktop not refreshing an open thread view after another App Server client appends a turn.
- #21848 covered cross-application context sharing and was closed as duplicate.
- #22003 asks for background command output to be injected into the active Codex session.

The shared theme is not only phone remote control. It is active-session coherence across Codex clients, background work, and app-server-visible state.

WIP's current architecture response:

- keep the patched-fork dogfood path;
- keep the App Server multi-listener delta narrow and isolated;
- treat the patch as exploration infrastructure, not final upstream direction;
- continue WIP-owned daemon, relay, pairing, and client work independently.

## Diagram

```mermaid
flowchart TD
    subgraph Local["User machine: local Codex runtime"]
        TUI["Codex TUI\nCodex-owned\nLocal interactive client"]
        AppServer["Codex App Server\nCodex-owned\nProposed peer-client surface"]
        Daemon["WIP daemon\nWIP-owned\nLocal bridge client"]

        TUI <--> AppServer
        AppServer <--> Daemon
    end

    subgraph Hosted["Hosted transport boundary"]
        Relay["WIP relay\nWIP-owned\nEncrypted frame transport only"]
    end

    subgraph Client["Remote client"]
        Browser["Browser or iOS client\nWIP-owned\nThread mirror, not terminal pixels"]
    end

    Daemon <--> Relay
    Relay <--> Browser
```

## Boundary Notes

- Codex runs locally on the user's machine.
- The local TUI remains the live Codex session.
- The local daemon is a peer App Server client, not a second Codex runner.
- The browser or iOS client mirrors the Codex thread and turn stream. It does not scrape terminal pixels.
- The hosted relay transports encrypted frames. It is not the authority over Codex runtime state.
- The Codex-side surface is App Server peer access plus live event fanout.
- WIP relay, browser UI, iOS UI, passkeys, install flow, and product pairing are outside the proposed OpenAI surface.

## What We Want To Ask OpenAI

The question is not whether WIP's relay should be upstreamed.

The question is:

```text
Is Codex App Server intended to support external peer clients that attach to the same live TUI thread?
```

If yes, the Codex-only patch should stay narrow: live thread event fanout and independent App Server subscriptions. If no, we should align with whatever surface OpenAI intends rich clients to use.
