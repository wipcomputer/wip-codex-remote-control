import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { WebSocketServer } from "ws";
import { CodexManager } from "./codex-manager.js";
import { loadOrCreateToken, constantTimeEquals } from "./auth.js";
import { handleMessage, makePlainSender, send } from "./dispatch.js";
import type { WsRequest } from "./protocol.js";
import { DEFAULT_HOST, DEFAULT_PORT } from "./paths.js";

export interface StartServerOptions {
  host?: string;
  port?: number;
  token?: string;
  manager?: CodexManager;
}

export interface RunningServer {
  host: string;
  port: number;
  token: string;
  manager: CodexManager;
  close(): Promise<void>;
}

const LOCALHOST_ADDRS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export async function startServer(options: StartServerOptions = {}): Promise<RunningServer> {
  const host = options.host ?? DEFAULT_HOST;
  const port = options.port ?? DEFAULT_PORT;
  const token = options.token ?? loadOrCreateToken();
  const manager = options.manager ?? new CodexManager();
  const ownsManager = !options.manager;

  const httpServer = createServer((_req: IncomingMessage, res: ServerResponse) => {
    res.writeHead(426, { "Content-Type": "text/plain" });
    res.end("upgrade required\n");
  });

  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (req, socket, head) => {
    const remote = req.socket.remoteAddress ?? "";
    if (!LOCALHOST_ADDRS.has(remote)) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    const auth = req.headers["authorization"];
    if (!auth || !auth.startsWith("Bearer ")) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    if (!constantTimeEquals(auth.slice(7).trim(), token)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const sender = makePlainSender(ws);
      ws.on("message", (data) => {
        let parsed: WsRequest;
        try {
          parsed = JSON.parse(data.toString()) as WsRequest;
        } catch {
          send(ws, { type: "error", message: "invalid JSON" });
          return;
        }
        handleMessage(sender, parsed, manager).catch((err) => {
          sender({
            type: "error",
            message: err instanceof Error ? err.message : String(err),
          });
        });
      });
    });
  });

  await new Promise<void>((resolve) => httpServer.listen(port, host, () => resolve()));

  return {
    host,
    port,
    token,
    manager,
    close: () =>
      new Promise<void>((resolve) => {
        if (ownsManager) manager.closeAll();
        wss.close();
        httpServer.close(() => resolve());
      }),
  };
}
