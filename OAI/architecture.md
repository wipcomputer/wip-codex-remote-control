# App Server Peer Client Architecture

Codex Remote Control proves one product-level use case:

```text
A browser or phone can drive the same live Codex thread as the local TUI.
```

The important upstream question is whether Codex App Server is the intended surface for that kind of peer client.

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
