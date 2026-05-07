// Shared message dispatch. Used by both the local WS server (server.ts)
// and the outbound relay client (relay-client.ts).
//
// The transport layer hands us a `Sender` callback; dispatch never
// touches the underlying WebSocket directly. That lets the relay
// client wrap responses in E2EE frames per session without dispatch
// knowing or caring about encryption.

import type { WebSocket } from "ws";
import { CodexManager, SessionAttachError } from "./codex-manager.js";
import { listThreads, resolveThread } from "./names.js";
import type { WsRequest, WsResponse } from "./protocol.js";

export type Sender = (msg: WsResponse) => void;

export function send(ws: WebSocket, msg: WsResponse): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

export function makePlainSender(ws: WebSocket): Sender {
  return (msg) => send(ws, msg);
}

function resolveSession(
  manager: CodexManager,
  ref: { sessionId?: string; name?: string },
): string | null {
  if (ref.sessionId && manager.has(ref.sessionId)) return ref.sessionId;
  if (ref.name) {
    const idx = resolveThread(ref.name);
    if (idx && manager.has(idx.id)) return idx.id;
  }
  return null;
}

export async function handleMessage(
  sender: Sender,
  req: WsRequest,
  manager: CodexManager,
): Promise<void> {
  switch (req.type) {
    case "session.start": {
      const { sessionId } = manager.start({
        workingDirectory: req.workingDirectory,
        skipGitRepoCheck: req.skipGitRepoCheck,
        name: req.name,
      });
      sender({ type: "session.started", id: req.id, sessionId, name: req.name });
      return;
    }
    case "session.attach": {
      try {
        const {
          sessionId,
          resumed,
          threadName,
          model,
          reasoningEffort,
          workingDirectory,
          statusLine,
          historyEvents,
        } = await manager.attach(req.threadId, {
          workingDirectory: req.workingDirectory,
        });
        sender({
          type: "session.attached",
          id: req.id,
          sessionId,
          threadId: req.threadId,
          threadName,
          model,
          reasoningEffort,
          workingDirectory,
          statusLine,
          resumed,
        });
        sender({ type: "session.history", sessionId, events: historyEvents });
        manager.subscribe(sessionId, (event) => {
          sender({ type: "session.event", sessionId, event });
        });
      } catch (err) {
        if (err instanceof SessionAttachError) {
          sender({
            type: "session.attach.failed",
            id: req.id,
            threadId: req.threadId,
            reason: err.reason,
            message: err.message,
          });
        } else {
          sender({
            type: "session.attach.failed",
            id: req.id,
            threadId: req.threadId,
            reason: "codex_error",
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }
      return;
    }
    case "session.send": {
      const sid = resolveSession(manager, req);
      if (!sid) {
        sender({ type: "error", id: req.id, message: "unknown session" });
        return;
      }
      try {
        let currentSid = sid;
        const hasFanout = manager.hasSubscribers(sid);
        for await (const event of manager.runStreamed(sid, req.prompt)) {
          const evtAny = event as { type?: string; thread_id?: string };
          if (evtAny.type === "thread.started" && typeof evtAny.thread_id === "string") {
            const realId = evtAny.thread_id;
            if (realId !== currentSid) {
              manager.rekey(currentSid, realId);
              currentSid = realId;
            }
          }
          if (!hasFanout) sender({ type: "session.event", sessionId: currentSid, event });
        }
        sender({ type: "ack", id: req.id });
      } catch (err) {
        sender({
          type: "error",
          id: req.id,
          message: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }
    case "session.interrupt": {
      const sid = resolveSession(manager, req);
      const ok = sid ? manager.interrupt(sid) : false;
      sender(
        ok
          ? { type: "ack", id: req.id }
          : { type: "error", id: req.id, message: "no active turn" },
      );
      return;
    }
    case "session.close": {
      const sid = resolveSession(manager, req);
      if (!sid) {
        sender({ type: "error", id: req.id, message: "unknown session" });
        return;
      }
      manager.close(sid);
      sender({ type: "session.closed", sessionId: sid });
      return;
    }
    case "session.list": {
      const threads = listThreads().map((t) => ({
        id: t.id,
        name: t.thread_name,
        updatedAt: t.updated_at,
      }));
      sender({ type: "session.list.result", id: req.id, threads });
      return;
    }
    default: {
      const exhaustive: never = req;
      void exhaustive;
      sender({ type: "error", message: "unknown request type" });
    }
  }
}
