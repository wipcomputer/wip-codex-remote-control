// Wire protocol for codex-daemon WebSocket.
// Pass-through philosophy: SDK event objects ride inside `session.event`
// payloads as-is. We type them as `unknown` so a future SDK bump doesn't
// require recompiling clients.

export type WsRequest =
  | {
      type: "session.start";
      id?: string;
      name?: string;
      workingDirectory?: string;
      skipGitRepoCheck?: boolean;
    }
  | {
      type: "session.attach";
      id?: string;
      threadId: string;
      workingDirectory?: string;
    }
  | {
      type: "session.send";
      id?: string;
      sessionId?: string;
      name?: string;
      prompt: string;
    }
  | { type: "session.interrupt"; id?: string; sessionId?: string; name?: string }
  | { type: "session.close"; id?: string; sessionId?: string; name?: string }
  | { type: "session.list"; id?: string };

export type WsResponse =
  | { type: "session.started"; id?: string; sessionId: string; name?: string }
  | {
      type: "session.attached";
      id?: string;
      sessionId: string;
      threadId: string;
      threadName?: string;
      model?: string;
      reasoningEffort?: string;
      workingDirectory?: string;
      statusLine?: string;
      resumed: boolean;
    }
  | {
      type: "session.attach.failed";
      id?: string;
      threadId: string;
      reason: "unknown_thread" | "resume_unavailable" | "codex_error";
      message?: string;
    }
  | { type: "session.event"; sessionId: string; event: unknown }
  | { type: "session.history"; sessionId: string; events: unknown[] }
  | {
      type: "session.list.result";
      id?: string;
      threads: Array<{ id: string; name?: string; updatedAt?: string }>;
    }
  | { type: "session.closed"; sessionId: string }
  | { type: "ack"; id?: string }
  | { type: "error"; id?: string; message: string };

// E2EE handshake messages (Phase 2.5). These ride the WebSocket as
// JSON before the encrypted channel is established. Once `e2ee.ready`
// arrives both sides switch to `e2ee.frame` for everything else.
export type E2EEHandshakeMessage =
  | {
      type: "e2ee.hello";
      version: 1;
      session: string;
      browser_public_key: string; // SPKI base64url, ephemeral P-256
      crypto_version: "e2ee-v1";
    }
  | {
      type: "e2ee.ready";
      version: 1;
      session: string;
      crypto_version: "e2ee-v1";
    }
  | {
      type: "e2ee.error";
      version: 1;
      session?: string;
      reason: "unsupported_version" | "bad_handshake" | "bad_key" | "session_taken" | "internal";
      message?: string;
    };
