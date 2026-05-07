import { existsSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import WebSocket, { type RawData } from "ws";

type JsonRpcId = number;

type JsonRpcResponse = {
  jsonrpc?: "2.0";
  id: JsonRpcId;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
};

export type AppServerNotification = {
  method: string;
  params?: unknown;
};

type PendingRequest = {
  method: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

export interface AppServerClientLike {
  connect(): Promise<void>;
  request(method: string, params?: unknown): Promise<unknown>;
  notify(method: string, params?: unknown): void;
  onNotification(listener: (notification: AppServerNotification) => void): () => void;
}

export function defaultControlSocketPath(): string {
  const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  return process.env.CODEX_APP_SERVER_SOCK
    || path.join(codexHome, "app-server-control", "app-server-control.sock");
}

export class AppServerUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AppServerUnavailableError";
  }
}

export class AppServerClient implements AppServerClientLike {
  private ws: WebSocket | null = null;
  private connecting: Promise<void> | null = null;
  private nextId = 1;
  private pending = new Map<JsonRpcId, PendingRequest>();
  private listeners = new Set<(notification: AppServerNotification) => void>();

  constructor(private readonly socketPath: string = defaultControlSocketPath()) {}

  async connect(): Promise<void> {
    if (this.ws?.readyState === WebSocket.OPEN) return;
    if (this.connecting) return this.connecting;
    this.connecting = this.openAndInitialize().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  async request(method: string, params?: unknown): Promise<unknown> {
    await this.connect();
    return this.requestOpen(method, params);
  }

  notify(method: string, params?: unknown): void {
    this.send({ jsonrpc: "2.0", method, params });
  }

  onNotification(listener: (notification: AppServerNotification) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async openAndInitialize(): Promise<void> {
    if (!existsSync(this.socketPath)) {
      throw new AppServerUnavailableError(
        `Remote Control needs an active codex-wip TUI for this session. Missing App Server socket: ${this.socketPath}`,
      );
    }

    const ws = new WebSocket("ws://localhost/rpc", {
      createConnection: () => net.connect(this.socketPath),
      headers: { Host: "localhost" },
      perMessageDeflate: false,
      protocolVersion: 13,
    });
    this.ws = ws;
    ws.on("message", (data) => this.handleMessage(data));
    ws.on("close", () => this.rejectAll(new AppServerUnavailableError("Codex App Server socket closed")));
    ws.on("error", (error) => this.rejectAll(error instanceof Error ? error : new Error(String(error))));

    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        ws.off("open", onOpen);
        ws.off("error", onError);
      };
      const onOpen = () => {
        cleanup();
        resolve();
      };
      const onError = (error: Error) => {
        cleanup();
        reject(new AppServerUnavailableError(`Codex App Server socket error: ${error.message}`));
      };
      ws.once("open", onOpen);
      ws.once("error", onError);
    });

    await this.requestOpen("initialize", {
      clientInfo: {
        name: "wip-codex-remote-control",
        title: "WIP Codex Remote Control",
        version: "0.0.0",
      },
      capabilities: { experimentalApi: true },
    });
    this.notify("initialized");
  }

  private requestOpen(method: string, params?: unknown): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { method, resolve, reject });
      try {
        this.send({ jsonrpc: "2.0", id, method, params });
      } catch (err) {
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private send(message: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new AppServerUnavailableError("Codex App Server socket is not open");
    }
    this.ws.send(JSON.stringify(message));
  }

  private handleMessage(data: RawData): void {
    let message: unknown;
    try {
      message = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;
    const msg = message as Partial<JsonRpcResponse> & AppServerNotification;
    if (typeof msg.id === "number") {
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      this.pending.delete(msg.id);
      if (msg.error) {
        pending.reject(new Error(msg.error.message || `${pending.method} failed`));
      } else {
        pending.resolve(msg.result);
      }
      return;
    }
    if (typeof msg.method === "string") {
      const notification = { method: msg.method, params: msg.params };
      for (const listener of [...this.listeners]) listener(notification);
    }
  }

  private rejectAll(error: Error): void {
    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const req of pending) req.reject(error);
  }
}
