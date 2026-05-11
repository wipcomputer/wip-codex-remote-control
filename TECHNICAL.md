# Codex Remote Control Technical Documentation

This document describes the current v0.0.2-alpha.22 architecture.

The important product invariant is co-presence, not handoff. The local WIP Codex TUI remains the authoritative live session. The browser or phone is a peer client attached to that same live thread through Codex App Server.

## Current Status

Working in private dogfood:

- one WIP Codex TUI plus one browser or phone;
- browser to TUI messages;
- TUI to browser messages;
- multiple browser tabs attached to the same thread;
- closing one browser without disconnecting the other;
- refreshing a browser tab and hydrating thread history;
- mobile Safari and Chrome web clients;
- Stop as App Server turn interrupt for the active turn;
- E2EE between browser and daemon;
- hosted relay reloads and PM2 restarts that do not require `codex-daemon link`.

Still not ready for broad non-Parker users:

- daemon-side commands must be bound to the thread granted by the browser ticket;
- pair and relink need stronger replacement policy;
- established WebSocket paths need frame, byte, and rate limits;
- browser plaintext handling after E2EE is ready needs to be locked down.

## High-Level Architecture

```text
[WIP Codex TUI on Mac]
        |
        | local WebSocket over Unix domain socket
        | $CODEX_HOME/app-server-control/app-server-control.sock
        v
[Codex App Server in the TUI process]
        ^
        |
[codex-daemon on Mac]
        |
        | wss://wip.computer/api/codex-relay/daemon
        | Authorization: Bearer ck-...
        v
[wip.computer relay]
        ^
        |
        | wss://wip.computer/api/codex-relay/web/<threadId>
        | short-lived route-bound ticket
        v
[Browser or phone Remote Control page]
```

The daemon dials out to wip.computer. No inbound port, NAT traversal, LAN setup, or firewall change is required.

The relay is transport only. It routes browser frames to the paired daemon and daemon frames back to authorized browser peers. With E2EE enabled, the relay does not read prompts, assistant output, command output, or errors.

## Repos and Components

| Piece | Location | Role |
|-------|----------|------|
| Local daemon | `wip-codex-remote-control-private/src/cli.ts` | Starts, stops, reports status, links pairing, owns relay client. |
| App Server adapter | `wip-codex-remote-control-private/src/app-server-client.ts` | Connects to WIP Codex TUI control socket over WebSocket-over-UDS. |
| Session manager | `wip-codex-remote-control-private/src/codex-manager.ts` | Attaches threads, starts or steers turns, hydrates history, interrupts turns, fans subscribed events to callers. |
| Protocol dispatcher | `wip-codex-remote-control-private/src/dispatch.ts` | Handles `session.*` messages for local WS and relay transports. |
| Relay client | `wip-codex-remote-control-private/src/relay-client.ts` | Maintains outbound daemon WebSocket and browser-daemon E2EE sessions. |
| E2EE | `wip-codex-remote-control-private/src/e2ee.ts` | P-256 ECDH, HKDF-SHA256, AES-256-GCM frame encryption. |
| Codex MCP wrapper | `wip-codex-remote-control-private/src/mcp.ts` | Natural-language `start remote control` tool. |
| Hosted relay | `wip-ldm-os-private/src/hosted-mcp/server.mjs` | Pairing, bootstrap, relay tickets, daemon and browser WebSocket routing. |
| Web client | `kaleidoscope-private/web/src/app/codex-remote-control/[threadId]/page.tsx` | Auth, bootstrap, E2EE handshake, transcript rendering, composer, Stop. |
| WIP Codex fork | `openai-codex-private` | TUI-owned App Server control socket, MCP `CODEX_THREAD_ID`, multi-subscriber App Server support. |

## WIP Codex Requirement

Remote Control live co-presence requires WIP Codex.

Stock Codex can be used to install the package, but under the no-upstream assumption it cannot expose the live TUI App Server surface that the daemon needs. The runtime that actually drives the phone session is:

```bash
codex-wip
```

or, for an existing session:

```bash
codex-wip resume <thread-uuid>
```

Then inside WIP Codex:

```text
start remote control
```

The MCP tool uses `CODEX_THREAD_ID` when Codex provides it. If no active thread id is available, the tool fails closed instead of guessing from recent sessions.

Correct stock-Codex install handoff:

```text
Remote Control is installed, but this session is running in stock Codex.

To control this same session from your phone, resume it in WIP Codex:

codex-wip resume <thread-uuid>

After it opens, say:

start remote control
```

## Runtime Flow

### 1. Install

The package installs:

- `codex-daemon`;
- `codex-daemon-mcp`;
- a Codex MCP registration for `wip-codex-remote-control`;
- a Codex skill trigger for natural language such as `start remote control`.

The package does not replace `codex`. WIP Codex is installed and managed separately as `codex-wip`.

### 2. Pair

`codex-daemon link` starts the pairing flow:

1. daemon generates or loads its E2EE identity from `~/.codex-daemon/e2ee-key.json`;
2. daemon POSTs `/api/codex-relay/pair-init` with hostname metadata and daemon public key;
3. relay returns a 6-character code, pairing id, daemon-bound pair-poll token, URL, and expiry;
4. user opens the URL on phone and signs in with passkey;
5. phone POSTs `/api/codex-relay/pair-complete`;
6. relay binds the pairing to the user's `ck-` API key and stores the daemon public key under the immutable tenant id;
7. daemon polls `/api/codex-relay/pair-status/<pairing_id>` with `Authorization: Bearer <pair_poll_token>`;
8. relay returns the `ck-` relay key once on completed status, then consumes the pair-poll token;
9. daemon saves the `ck-` relay key to `~/.codex-daemon/relay-key`.

### 3. Start Daemon

`codex-daemon start` daemonizes by default. It writes:

- pidfile: `~/.codex-daemon/daemon.pid`;
- log: `~/.codex-daemon/daemon.log`;
- local bearer token: `~/.codex-daemon/token`;
- relay key: `~/.codex-daemon/relay-key`, if paired;
- E2EE identity: `~/.codex-daemon/e2ee-key.json`.

The daemon starts a local loopback WebSocket server for local clients and an outbound relay client if paired.

### 4. Open Remote Control

Inside WIP Codex, the user says:

```text
start remote control
```

The MCP tool returns:

```text
https://wip.computer/login?next=/codex-remote-control/<threadId>
```

The URL is scoped to one Codex thread id. The title is display metadata only. The UUID is the routing identity.

### 5. Browser Attach

The browser page:

1. checks login state;
2. fetches `/api/codex-relay/bootstrap/<threadId>`;
3. verifies daemon is online and E2EE is available;
4. exchanges its `ck-` key for a 60-second route-bound relay ticket via `/api/codex-relay/ws-ticket`;
5. opens `wss://wip.computer/api/codex-relay/web/<threadId>` with the ticket;
6. generates a fresh browser ECDH keypair;
7. sends `e2ee.hello`;
8. waits for `e2ee.ready`;
9. sends encrypted `session.attach { threadId }`.

### 6. Daemon Attach

The daemon decrypts `session.attach` and calls the WIP Codex TUI App Server:

```text
thread/resume { threadId, cwd? }
thread/read { threadId, includeTurns: true }
```

The daemon returns:

```text
session.attached { sessionId, threadId, threadName?, resumed }
session.history { sessionId, events }
```

History events are normalized into the same shape as live events so the browser can render refresh hydration and live streaming with one pipeline.

### 7. Browser Send

Browser prompt:

```text
session.send { sessionId: threadId, prompt }
```

Daemon maps it to Codex App Server:

```text
turn/start { threadId, input: [{ type: "text", text, text_elements: [] }] }
```

If there is already an active turn, the daemon uses:

```text
turn/steer { threadId, input, expectedTurnId }
```

The TUI sees the browser message as a real user message in the same live Codex thread.

### 8. TUI Output and Browser Fanout

The WIP Codex App Server emits notifications:

- `turn/started`;
- `item/completed`;
- `turn/completed`;
- `thread/status/changed`;
- `thread/name/updated`.

The daemon maps those into `session.event` frames and sends them through each browser's own E2EE session.

The hosted relay tracks web clients as:

```text
agentId:threadId -> Set<web socket>
agentId:e2eeSession -> { threadId, web socket }
```

This allows:

- two browser tabs on the same thread to stay connected;
- daemon frames for one E2EE session to return only to that browser;
- daemon frames routed by thread id to fan out to every browser peer for that same thread;
- closing one browser to remove only that browser route.

### 9. Stop

Browser Stop sends:

```text
session.interrupt { sessionId: threadId }
```

The daemon aborts the local in-flight async generator and asks Codex App Server to interrupt the active turn:

```text
turn/interrupt { threadId, turnId }
```

Stop should affect only the active turn for the bound thread. Thread-bound command enforcement is still a required hardening item before broad users.

## Wire Protocol

All relay `session.*` messages ride inside `e2ee.frame` after handshake.

Requests:

- `session.start { name?, workingDirectory? }`: legacy placeholder only. It must not start a separate Codex runner for v1 co-presence.
- `session.attach { threadId, workingDirectory? }`: attaches the browser to an existing live WIP Codex thread.
- `session.send { sessionId | name, prompt }`: sends a browser prompt into the attached Codex thread.
- `session.interrupt { sessionId | name }`: interrupts the active turn.
- `session.close { sessionId | name }`: drops the daemon's in-memory handle and subscriptions.
- `session.list`: lists local Codex threads from `~/.codex/session_index.jsonl`.

Responses:

- `session.attached { sessionId, threadId, threadName?, resumed }`;
- `session.attach.failed { threadId, reason, message? }`;
- `session.history { sessionId, events }`;
- `session.event { sessionId, event }`;
- `session.list.result { threads }`;
- `session.closed { sessionId }`;
- `ack`;
- `error`.

Attach failure reasons:

- `unknown_thread`: not found in `~/.codex/session_index.jsonl` and not UUID-shaped;
- `resume_unavailable`: WIP Codex TUI App Server socket missing or unavailable;
- `codex_error`: App Server or daemon error.

## Event Normalization

The daemon normalizes WIP Codex App Server items before sending them to the browser:

| App Server item | Remote Control item |
|-----------------|---------------------|
| `userMessage` | `user_message` |
| `agentMessage` | `agent_message` |
| `commandExecution` | `command_execution` |
| `reasoning` | `reasoning` |

Hydrated history events include `source: "history"`. The browser dedupes by item id, turn id, and fallback text keys so refresh hydration does not duplicate live events that arrive during the handoff.

## End-to-End Encryption

The relay carries ciphertext once E2EE is established.

- Daemon identity: long-lived P-256 ECDH keypair at `~/.codex-daemon/e2ee-key.json`.
- Browser identity: fresh P-256 ECDH keypair per browser session.
- Key derivation: ECDH shared secret through HKDF-SHA256.
- Cipher: AES-256-GCM.
- Direction split: separate daemon-to-web and web-to-daemon keys.
- AAD: `session|sender|seq`.
- Replay defense: monotonic per-direction sequence numbers.
- Frame:

```text
e2ee.frame { session, sender, seq, nonce, ciphertext }
```

E2EE-capable daemons reject plaintext `session.*` messages on the relay socket with a clear error and close code 4002.

Known gap: the browser still has a legacy plaintext response path for pre-handshake errors and back-compat. Once E2EE is ready, only `e2ee.frame` should be accepted except narrowly allowlisted handshake errors.

The daemon E2EE public key is registered in two durable ways:

- pair completion persists the daemon public key server-side in Postgres under the immutable tenant id;
- every authenticated daemon relay WebSocket reconnect sends `daemon.identity` with the existing daemon public key and supported crypto versions.

The hosted relay loads persisted daemon public keys during startup before serving Remote Control bootstrap. If the process has just restarted and the database has no key yet, the daemon reconnect path self-heals the in-memory registry. Routine PM2 reloads must not require `codex-daemon link`.

## Auth Surfaces

Daemon to relay:

- WebSocket: `/api/codex-relay/daemon`;
- auth: `Authorization: Bearer ck-...`;
- no query-token auth on daemon path.
- daemon reconnect sends public identity metadata only: `daemon.identity { daemon_public_key, crypto_versions }`.

Browser to relay:

- login uses the existing wip.computer passkey auth flow;
- bootstrap and ticket mint use `Authorization: Bearer ck-...`;
- web WebSocket uses a single-use route-bound ticket, preferably in `Sec-WebSocket-Protocol`;
- production rejects browser `?token=ck-...` WebSocket auth.

Local loopback server:

- listens on localhost only;
- requires `Authorization: Bearer ct-...`;
- is mainly for local test/client tooling, not the phone relay path.

## Hardening Completed

The first three Remote Control security hardening slices are shipped and documented in the product bug tracker.

### Tenant Boundary

Status: shipped in `wip-ldm-os-private` PR #835 with follow-up clarification in PR #856.

The hosted relay no longer treats the user-entered label from "What should Lēsa call you?" as the tenant boundary. That value is display metadata only. It is not a username, payment identity, public handle, daemon namespace, or routing authority.

Relay tenancy now uses immutable identity:

- passkey accounts: `acct:<userId>`;
- legacy credentials: `key:<hash>`.

Duplicate display labels are allowed. Future WIP Directory handles are a separate DNS-like identity system for ownership, routing, Agent Pay, and trust. They must not be smuggled into this signup display label field.

Regression coverage lives in `wip-ldm-os-private`:

```bash
npm run test:crc-agentid-tenant-boundary
```

### Pair-Status Poll Token

Status: shipped across `wip-codex-remote-control-private` PR #56 and `wip-ldm-os-private` PR #860.

`/api/codex-relay/pair-status/<pairing_id>` no longer returns the daemon `ck-` relay key to callers that only know the pairing id. `pair-init` mints a daemon-bound one-time pair-poll token. The daemon must send that token as a bearer credential on pair-status requests.

Pair-status behavior:

- no poll token: `401`;
- wrong poll token: `401`;
- correct poll token before completion: pending status;
- correct poll token after completion: returns `apiKey` once;
- reused or expired token: rejected.

Regression coverage:

```bash
npm run test:pair-status-poll-token
```

in this repo, plus:

```bash
npm run test:crc-pair-status-poll-token
npm run test:crc-pair-login-flow
```

in `wip-ldm-os-private`.

### E2EE Key Persistence and Reconnect Registration

Status: shipped across `wip-codex-remote-control-private` PR #62 and `wip-ldm-os-private` PR #867, with automated restart regression coverage in `wip-ldm-os-private` PR #871 and hosted deploy inventory coverage in PR #873.

The relay no longer loses the daemon E2EE public key permanently when hosted MCP reloads. The daemon persists its private E2EE identity locally, the hosted relay persists the public key server-side, and the daemon re-registers the public key on authenticated relay reconnect.

Operational behavior:

- `codex-daemon link` is still required for first pairing, lost credentials, or explicit account changes;
- routine hosted deploys and PM2 reloads must not require relink;
- if the hosted process restarts with no in-memory pubkey registry, it loads persisted keys from Postgres;
- if the persisted row is missing, a newly reconnected daemon can re-register via `daemon.identity`.

Live dogfood evidence on 2026-05-11:

- hosted relay deploy and PM2 reload completed;
- `/health` returned healthy with `database=postgres`;
- deploy manifest verified `24 ok, 0 mismatched`, including `codex-relay-e2ee-registry.mjs`;
- VPS log showed `loaded 0 persisted E2EE daemon pubkey(s)` then `registered E2EE pubkey ... via daemon-reconnect`;
- existing Remote Control URL for thread `019dfa1e-0c3d-7f01-86b9-9a22cd452bde` attached without `codex-daemon link`;
- browser to TUI and TUI to browser both worked in that same thread.

Restart regression follow-up:

- `wip-ldm-os-private` test coverage now simulates registering a daemon public key, losing in-memory relay state, loading from persisted storage, and self-healing through daemon reconnect when the database row is absent;
- hosted deploy verification now asserts the registry module is copied with `server.mjs`;
- alpha.11 briefly exposed the missing deploy inventory by importing a module that was not copied to the VPS, causing a live 502;
- live service was restored by copying the merged module, then alpha.12 permanently fixed the deploy manifest and verified the module on the VPS;
- this is closed as product behavior and regression coverage. Future failures should reopen the restart regression, not the original E2EE persistence product bug.

Regression coverage:

```bash
npm test
```

in this repo, including the daemon reconnect identity gate, plus:

```bash
npm run test:crc-e2ee-key-persistence
npm run test:crc-e2ee-session-route
```

in `wip-ldm-os-private`.

## Installed Commands

```bash
codex-daemon start
codex-daemon start --foreground
codex-daemon stop
codex-daemon status
codex-daemon link
codex-daemon uninstall
codex-daemon uninstall --dry-run
codex-daemon uninstall --purge
codex-daemon --version
codex-daemon-mcp
```

`codex-daemon start` returns after launching a detached child. No `nohup`, `tmux`, or manual backgrounding is part of the user path.

## Validation

This repo's primary test entrypoint is:

```bash
npm test
```

It runs:

- `test:gates`: builds and runs integration gates;
- `test:codex-postinstall`: verifies MCP registration behavior;
- `test:release-shape`: verifies packaged build shape.

Current gate coverage includes:

- no prompt or payload logging in daemon dispatch paths;
- plaintext relay rejection for E2EE-capable daemons;
- daemon E2EE identity re-registration on relay reconnect;
- legacy plaintext back-compat for pre-E2EE daemons;
- attach success and attach failure shapes;
- explicit UUID attach before `session_index.jsonl` catches up;
- fail-closed when active WIP Codex App Server socket is missing;
- `CODEX_THREAD_ID` selection over stale recent sessions;
- interrupt maps to active App Server turn id;
- App Server `turn/start`, `turn/steer`, history hydration, and live fanout.

Cross-repo validation lives in the hosted relay and Kaleidoscope repos:

- immutable tenant boundary;
- daemon-bound pair-status poll token;
- hosted E2EE pubkey persistence and reconnect registration;
- relay fanout: `agentId:threadId -> Set<web socket>`;
- ticket and E2EE routing;
- mobile web rendering and composer behavior.

## What Is Built

- Natural-language MCP entrypoint: `start remote control`.
- Current-thread targeting through `CODEX_THREAD_ID`.
- Fail-closed behavior when current thread id is missing.
- Explicit UUID and unique-title session selection.
- Daemon lifecycle with background start, status, stop, uninstall, and version.
- Phone pairing and relay key persistence on the Mac.
- E2EE browser-daemon channel.
- TUI-owned App Server attach path.
- Browser-to-TUI and TUI-to-browser co-presence.
- Multi-browser same-thread fanout.
- Refresh hydration through `thread/read`.
- User, assistant, reasoning, command, status, and error rendering.
- Mobile Safari and Chrome composer behavior.

## Not Built or Not Fully Hardened

- Stock Codex live co-presence. Use WIP Codex via `codex-wip`.
- Native iOS app. The mobile web page is the current phone client.
- Approval-needed UX on phone when Codex asks for sandbox approval.
- Voice or audio.
- Multi-daemon-per-user routing.
- Thread-bound command authority at the daemon dispatch boundary.
- Fresh passkey assertion for daemon re-pair or key replacement.
- Browser key pinning for daemon public key changes.
- WebSocket frame size, rate, byte, and socket-count limits.
- Atomic mode-0600 private-key file creation.

## Distribution Model

Under the no-upstream assumption, WIP ships a compatible Codex build:

```text
openai/codex upstream snapshot
+ WIP Remote Control patches
= WIP Codex release build
```

Users keep normal `codex` untouched and install `codex-wip` side by side. Existing stock Codex sessions can be resumed in WIP Codex by UUID if the thread store remains compatible:

```bash
codex-wip resume <thread-uuid>
```

The release pipeline goal is:

1. detect upstream `openai/codex` changes;
2. rebase WIP Codex patches;
3. run Codex focused tests;
4. build candidate `codex-wip`;
5. publish alpha candidate;
6. human dogfood;
7. promote only after the Remote Control contract stays green.

## Regression Contract

Before broad users, these must stay green:

- fresh `codex-wip`;
- `start remote control`;
- browser attaches to the current thread;
- browser A to TUI;
- browser B to TUI;
- TUI to both browsers;
- close one browser, other stays alive;
- refresh browser, transcript hydrates without duplicates;
- Stop interrupts only the active turn for the bound thread;
- relay reload does not require relink or daemon re-registers automatically;
- browser ticket for thread A cannot attach, send, interrupt, close, or receive thread B;
- plaintext is ignored after E2EE is ready;
- established WebSocket frame floods are rate-limited or disconnected;
- pair/relink rotates the daemon pubkey cleanly and invalidates stale assumptions.

## Historical Note

Early alphas used a daemon-owned Codex SDK runner path. That was intentionally replaced. The product requirement is a phone or browser peer attached to the same live TUI thread, not a second runner that happens to share a thread id.
