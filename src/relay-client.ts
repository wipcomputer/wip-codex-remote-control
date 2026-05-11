// Outbound WebSocket client to wip.computer's codex-relay endpoint.
//
// The daemon dials out (no inbound port required). The relay server
// forwards messages between the daemon and the matching paired user's
// browser sessions. With Phase 2.5 E2EE enabled, the relay carries
// only ciphertext frames; this module is the daemon side of the
// handshake.
//
// Inbound shape:
//   - { type: "e2ee.hello", session, browser_public_key, ... }   handshake start
//   - { type: "e2ee.frame", session, sender:"web", seq, ... }   encrypted request
//   - any other plaintext { type: "session.*" }                  legacy back-compat
//
// Outbound shape mirrors: e2ee.ready or e2ee.frame (encrypted) when
// inside an E2EE session; plaintext WsResponse for legacy clients.

import { WebSocket } from "ws";
import { CodexManager } from "./codex-manager.js";
import { handleMessage, send, type Sender } from "./dispatch.js";
import type { WsRequest, WsResponse, E2EEHandshakeMessage } from "./protocol.js";
import {
  type DaemonIdentity,
  type E2EEFrame,
  decryptFrame,
  deriveSessionKeys,
  ecdhSharedSecret,
  encryptFrame,
  SUPPORTED_CRYPTO_VERSIONS,
} from "./e2ee.js";

interface EncryptedSession {
  session: string;
  keyDaemonToWeb: Buffer;
  keyWebToDaemon: Buffer;
  seqOut: number;       // next outbound seq (daemon -> web)
  seqInLast: number;    // last accepted inbound seq; -1 means none yet
}

export interface RelayClientOptions {
  url: string;
  apiKey: string;
  manager: CodexManager;
  identity?: DaemonIdentity;
}

export class RelayClient {
  private ws: WebSocket | null = null;
  private reconnectAttempts = 0;
  private stopped = false;
  private readonly url: string;
  private readonly apiKey: string;
  private readonly manager: CodexManager;
  private readonly identity: DaemonIdentity | null;
  private sessions: Map<string, EncryptedSession> = new Map();

  constructor(opts: RelayClientOptions) {
    this.url = opts.url;
    this.apiKey = opts.apiKey;
    this.manager = opts.manager;
    this.identity = opts.identity ?? null;
  }

  start(): void {
    this.connect();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.ws?.close();
  }

  private sendHandshake(ws: WebSocket, msg: E2EEHandshakeMessage): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }

  private sendDaemonIdentity(ws: WebSocket): void {
    if (!this.identity || ws.readyState !== ws.OPEN) return;
    ws.send(JSON.stringify({
      type: "daemon.identity",
      daemon_public_key: this.identity.publicKeySpkiB64url,
      crypto_versions: SUPPORTED_CRYPTO_VERSIONS,
    }));
  }

  private encryptedSenderFor(ws: WebSocket, session: EncryptedSession): Sender {
    return (msg: WsResponse) => {
      if (ws.readyState !== ws.OPEN) return;
      const seq = session.seqOut++;
      const frame = encryptFrame(session.keyDaemonToWeb, msg, session.session, "daemon", seq);
      ws.send(JSON.stringify(frame));
    };
  }

  private handleE2EEHello(ws: WebSocket, msg: E2EEHandshakeMessage & { type: "e2ee.hello" }): void {
    if (!this.identity) {
      this.sendHandshake(ws, {
        type: "e2ee.error",
        version: 1,
        session: msg.session,
        reason: "internal",
        message: "daemon has no E2EE identity loaded",
      });
      return;
    }
    if (msg.crypto_version !== "e2ee-v1" || !SUPPORTED_CRYPTO_VERSIONS.includes(msg.crypto_version)) {
      this.sendHandshake(ws, {
        type: "e2ee.error",
        version: 1,
        session: msg.session,
        reason: "unsupported_version",
        message: `daemon supports ${SUPPORTED_CRYPTO_VERSIONS.join(",")}`,
      });
      return;
    }
    if (this.sessions.has(msg.session)) {
      // Re-hello on the same session id: replace the old keys.
      this.sessions.delete(msg.session);
    }
    let shared: Buffer;
    try {
      shared = ecdhSharedSecret(this.identity.privateKey, msg.browser_public_key);
    } catch (err) {
      this.sendHandshake(ws, {
        type: "e2ee.error",
        version: 1,
        session: msg.session,
        reason: "bad_key",
        message: err instanceof Error ? err.message : String(err),
      });
      return;
    }
    const { keyDaemonToWeb, keyWebToDaemon } = deriveSessionKeys(shared, msg.session);
    this.sessions.set(msg.session, {
      session: msg.session,
      keyDaemonToWeb,
      keyWebToDaemon,
      seqOut: 0,
      seqInLast: -1,
    });
    console.log(`relay-client: e2ee session established for ${msg.session.slice(0, 12)}...`);
    this.sendHandshake(ws, {
      type: "e2ee.ready",
      version: 1,
      session: msg.session,
      crypto_version: "e2ee-v1",
    });
  }

  private async handleEncryptedFrame(ws: WebSocket, frame: E2EEFrame): Promise<void> {
    const session = this.sessions.get(frame.session);
    if (!session) {
      this.sendHandshake(ws, {
        type: "e2ee.error",
        version: 1,
        session: frame.session,
        reason: "bad_handshake",
        message: "no e2ee session; send e2ee.hello first",
      });
      return;
    }
    if (typeof frame.seq !== "number" || frame.seq <= session.seqInLast) {
      this.sendHandshake(ws, {
        type: "e2ee.error",
        version: 1,
        session: frame.session,
        reason: "bad_handshake",
        message: "out-of-order or replayed seq",
      });
      return;
    }
    let plaintext: object;
    try {
      plaintext = decryptFrame(session.keyWebToDaemon, frame, "web");
    } catch (err) {
      this.sendHandshake(ws, {
        type: "e2ee.error",
        version: 1,
        session: frame.session,
        reason: "bad_handshake",
        message: err instanceof Error ? err.message : String(err),
      });
      return;
    }
    session.seqInLast = frame.seq;
    const inner = plaintext as WsRequest;
    const sender = this.encryptedSenderFor(ws, session);
    try {
      await handleMessage(sender, inner, this.manager);
    } catch (err) {
      sender({
        type: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private connect(): void {
    if (this.stopped) return;
    const ws = new WebSocket(this.url, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
    });
    this.ws = ws;

    ws.on("open", () => {
      this.reconnectAttempts = 0;
      this.sessions.clear();
      this.sendDaemonIdentity(ws);
      console.log(`relay-client: connected to ${this.url}`);
    });

    ws.on("message", (data: Buffer | ArrayBuffer | Buffer[]) => {
      const text = Array.isArray(data)
        ? Buffer.concat(data).toString()
        : data instanceof ArrayBuffer
          ? Buffer.from(data).toString()
          : data.toString();

      // Branch on message envelope. e2ee.hello/e2ee.frame are the
      // E2EE channel; anything else is treated as legacy plaintext
      // (back-compat, will be rejected once the relay enforces
      // E2EE-only for E2EE-capable daemons).
      let parsed: { type?: string; [k: string]: unknown };
      try {
        parsed = JSON.parse(text);
      } catch {
        send(ws, { type: "error", message: "invalid JSON" });
        return;
      }

      if (parsed.type === "e2ee.hello") {
        this.handleE2EEHello(ws, parsed as E2EEHandshakeMessage & { type: "e2ee.hello" });
        return;
      }

      if (parsed.type === "e2ee.frame") {
        this.handleEncryptedFrame(ws, parsed as unknown as E2EEFrame).catch((err) => {
          console.error("relay-client: e2ee dispatch error:", err instanceof Error ? err.message : err);
        });
        return;
      }

      // E2EE-capable daemons reject any non-E2EE traffic on the relay
      // socket. This closes Gate 2 in the master plan: a phone that
      // tries to send plaintext session.* against an E2EE daemon must
      // get a clear error and a closed connection, not a silent
      // back-compat path that hands prompts to the relay in cleartext.
      if (this.identity) {
        try {
          send(ws, {
            type: "error",
            message: "plaintext rejected: this daemon requires e2ee-v1. Send e2ee.hello first.",
          });
        } catch {}
        try { ws.close(4002, "plaintext rejected on e2ee-capable daemon"); } catch {}
        return;
      }

      // Pre-E2EE legacy daemons (no identity loaded) still accept
      // plaintext for back-compat. Such daemons should be upgraded.
      const sender: Sender = (msg) => send(ws, msg);
      handleMessage(sender, parsed as WsRequest, this.manager).catch((err) => {
        sender({
          type: "error",
          message: err instanceof Error ? err.message : String(err),
        });
      });
    });

    ws.on("close", (code, reason) => {
      console.log(`relay-client: closed (code ${code}${reason.length ? ", " + reason.toString() : ""})`);
      this.sessions.clear();
      if (!this.stopped) this.scheduleReconnect();
    });

    ws.on("error", (err: Error) => {
      console.error("relay-client: socket error:", err.message);
    });
  }

  private scheduleReconnect(): void {
    this.reconnectAttempts += 1;
    const delayMs = Math.min(30_000, 1_000 * 2 ** Math.min(5, this.reconnectAttempts));
    console.log(
      `relay-client: reconnecting in ${delayMs}ms (attempt ${this.reconnectAttempts})`,
    );
    setTimeout(() => this.connect(), delayMs);
  }
}
