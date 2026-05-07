import { randomUUID } from "node:crypto";
import {
  AppServerClient,
  AppServerUnavailableError,
  type AppServerClientLike,
  type AppServerNotification,
} from "./app-server-client.js";
import { resolveThread } from "./names.js";
import { looksLikeCodexThreadId } from "./remote-control-link.js";

interface SessionRecord {
  sessionId: string;
  abortController: AbortController | null;
  activeTurnId?: string;
  model?: string;
  reasoningEffort?: string;
  workingDirectory?: string;
  statusLine?: string;
  name?: string;
  subscriptions: Set<() => void>;
}

export interface StartOptions {
  workingDirectory?: string;
  skipGitRepoCheck?: boolean;
  name?: string;
}

export interface AttachResult {
  sessionId: string;
  resumed: boolean;
  threadName?: string;
  model?: string;
  reasoningEffort?: string;
  workingDirectory?: string;
  statusLine?: string;
  historyEvents: unknown[];
}

export type AttachFailureReason =
  | "unknown_thread"        // not in ~/.codex/session_index.jsonl and not a Codex UUID
  | "resume_unavailable"    // active TUI App Server socket is missing or cannot resume
  | "codex_error";          // any other App Server-side error

export class SessionAttachError extends Error {
  constructor(public readonly reason: AttachFailureReason, message?: string) {
    super(message ?? reason);
    this.name = "SessionAttachError";
  }
}

export interface CodexBackend {
  attachThread(threadId: string, opts?: StartOptions): Promise<{
    threadName?: string;
    model?: string;
    reasoningEffort?: string;
    workingDirectory?: string;
    statusLine?: string;
    historyEvents?: unknown[];
  }>;
  runTurn(
    threadId: string,
    prompt: string,
    opts: { signal?: AbortSignal; activeTurnId?: string },
  ): AsyncGenerator<unknown>;
  interrupt(threadId: string, turnId?: string): Promise<boolean>;
  subscribeThread(threadId: string, listener: (event: unknown) => void): () => void;
}

function paramsThreadId(params: unknown): string | undefined {
  if (!params || typeof params !== "object") return undefined;
  const candidate = (params as { threadId?: unknown; thread_id?: unknown }).threadId
    ?? (params as { threadId?: unknown; thread_id?: unknown }).thread_id;
  return typeof candidate === "string" ? candidate : undefined;
}

function textFromUserMessage(item: { content?: unknown }): string {
  if (!Array.isArray(item.content)) return "";
  return item.content
    .map((part) => {
      if (!part || typeof part !== "object") return "";
      const p = part as { type?: unknown; text?: unknown; path?: unknown; url?: unknown; name?: unknown };
      if (p.type === "text" && typeof p.text === "string") return p.text;
      if (p.type === "localImage" && typeof p.path === "string") return `[image: ${p.path}]`;
      if (p.type === "image" && typeof p.url === "string") return `[image: ${p.url}]`;
      if (p.type === "mention" && typeof p.name === "string") return `@${p.name}`;
      if (p.type === "skill" && typeof p.name === "string") return p.name;
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function mapThreadItem(item: unknown): unknown {
  if (!item || typeof item !== "object") return item;
  const raw = item as Record<string, unknown>;
  switch (raw.type) {
    case "agentMessage":
      return { type: "agent_message", id: raw.id, text: raw.text };
    case "userMessage":
      return { type: "user_message", id: raw.id, text: textFromUserMessage(raw) };
    case "commandExecution":
      return {
        type: "command_execution",
        id: raw.id,
        command: raw.command,
        status: raw.status,
        aggregated_output: raw.aggregatedOutput,
        exit_code: raw.exitCode,
      };
    case "reasoning": {
      const summary = Array.isArray(raw.summary) ? raw.summary.join("\n") : "";
      const content = Array.isArray(raw.content) ? raw.content.join("\n") : "";
      return { type: "reasoning", id: raw.id, text: [summary, content].filter(Boolean).join("\n\n") };
    }
    default:
      return item;
  }
}

function threadTurnsFromReadResult(result: unknown): unknown[] {
  const thread = (result as { thread?: { turns?: unknown } } | undefined)?.thread;
  return Array.isArray(thread?.turns) ? thread.turns : [];
}

function mapThreadTurnsToHistoryEvents(threadId: string, turns: unknown[]): unknown[] {
  const events: unknown[] = [];
  for (const turn of turns) {
    if (!turn || typeof turn !== "object") continue;
    const rawTurn = turn as Record<string, unknown>;
    const turnId = typeof rawTurn.id === "string" ? rawTurn.id : undefined;
    const items = Array.isArray(rawTurn.items) ? rawTurn.items : [];
    for (const item of items) {
      events.push({
        type: "item.completed",
        thread_id: threadId,
        turn_id: turnId,
        item: mapThreadItem(item),
        source: "history",
      });
    }
    if (rawTurn.status === "completed" || rawTurn.status === "failed") {
      events.push({
        type: rawTurn.status === "failed" ? "turn.failed" : "turn.completed",
        thread_id: threadId,
        turn_id: turnId,
        error: rawTurn.error,
        source: "history",
      });
    }
  }
  return events;
}

function shortPath(path: string): string {
  return path.replace(/^\/Users\/[^/]+/, "~");
}

function statusLineFromThread(
  threadName?: string,
  workingDirectory?: string,
  model?: string,
  reasoningEffort?: string,
): string | undefined {
  const modelSegment = [model, reasoningEffort]
    .filter((value): value is string => Boolean(value && value.trim()))
    .join(" ");
  const parts = [
    modelSegment,
    workingDirectory ? shortPath(workingDirectory) : null,
    threadName,
  ].filter((value): value is string => Boolean(value && value.trim()));
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

function mapNotification(notification: AppServerNotification, threadId: string): unknown | null {
  const params = notification.params;
  if (paramsThreadId(params) !== threadId) return null;
  if (!params || typeof params !== "object") return null;
  const p = params as Record<string, unknown>;
  switch (notification.method) {
    case "turn/started": {
      const turn = p.turn as { id?: unknown } | undefined;
      return { type: "turn.started", thread_id: threadId, turn_id: turn?.id };
    }
    case "item/completed":
      return {
        type: "item.completed",
        thread_id: threadId,
        turn_id: p.turnId,
        item: mapThreadItem(p.item),
      };
    case "turn/completed": {
      const turn = p.turn as { id?: unknown; status?: unknown; error?: unknown } | undefined;
      return {
        type: turn?.status === "failed" ? "turn.failed" : "turn.completed",
        thread_id: threadId,
        turn_id: turn?.id,
        error: turn?.error,
      };
    }
    case "thread/status/changed":
      return { type: "thread.status.changed", thread_id: threadId, status: p.status };
    case "thread/name/updated":
      return { type: "thread.name.updated", thread_id: threadId, threadName: p.threadName };
    default:
      return null;
  }
}

function turnIdFromEvent(event: unknown): string | undefined {
  if (!event || typeof event !== "object") return undefined;
  const candidate = (event as { turn_id?: unknown }).turn_id;
  return typeof candidate === "string" ? candidate : undefined;
}

function isTerminalTurnEvent(event: unknown): boolean {
  if (!event || typeof event !== "object") return false;
  const t = (event as { type?: unknown }).type;
  return t === "turn.completed" || t === "turn.failed";
}

function isNoActiveTurnToSteerError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /\bno active turn to steer\b/i.test(message);
}

export class AppServerCodexBackend implements CodexBackend {
  constructor(private readonly client: AppServerClientLike = new AppServerClient()) {}

  async attachThread(
    threadId: string,
    opts: StartOptions = {},
  ): Promise<{
    threadName?: string;
    model?: string;
    reasoningEffort?: string;
    workingDirectory?: string;
    statusLine?: string;
    historyEvents?: unknown[];
  }> {
    try {
      await this.client.connect();
      const result = await this.client.request("thread/resume", {
        threadId,
        cwd: opts.workingDirectory,
      });
      const resume = result as {
        thread?: { name?: unknown; threadName?: unknown; cwd?: unknown };
        model?: unknown;
        reasoningEffort?: unknown;
        cwd?: unknown;
      } | undefined;
      const thread = resume?.thread;
      const name = thread?.name ?? thread?.threadName;
      const model = typeof resume?.model === "string" ? resume.model : undefined;
      const reasoningEffort = typeof resume?.reasoningEffort === "string" ? resume.reasoningEffort : undefined;
      const workingDirectory = typeof resume?.cwd === "string"
        ? resume.cwd
        : typeof thread?.cwd === "string"
          ? thread.cwd
          : opts.workingDirectory;
      let historyEvents: unknown[] = [];
      try {
        const readResult = await this.client.request("thread/read", { threadId, includeTurns: true });
        const readThread = (readResult as { thread?: { cwd?: unknown } } | undefined)?.thread;
        const readWorkingDirectory = typeof readThread?.cwd === "string" ? readThread.cwd : undefined;
        const finalWorkingDirectory = readWorkingDirectory ?? workingDirectory;
        historyEvents = mapThreadTurnsToHistoryEvents(threadId, threadTurnsFromReadResult(readResult));
        return {
          threadName: typeof name === "string" ? name : undefined,
          model,
          reasoningEffort,
          workingDirectory: finalWorkingDirectory,
          statusLine: statusLineFromThread(
            typeof name === "string" ? name : undefined,
            finalWorkingDirectory,
            model,
            reasoningEffort,
          ),
          historyEvents,
        };
      } catch (err) {
        historyEvents = [{
          type: "history.failed",
          thread_id: threadId,
          message: err instanceof Error ? err.message : String(err),
        }];
      }
      return {
        threadName: typeof name === "string" ? name : undefined,
        model,
        reasoningEffort,
        workingDirectory,
        statusLine: statusLineFromThread(
          typeof name === "string" ? name : undefined,
          workingDirectory,
          model,
          reasoningEffort,
        ),
        historyEvents,
      };
    } catch (err) {
      if (err instanceof AppServerUnavailableError) throw err;
      throw new Error(err instanceof Error ? err.message : String(err));
    }
  }

  async *runTurn(
    threadId: string,
    prompt: string,
    opts: { signal?: AbortSignal; activeTurnId?: string } = {},
  ): AsyncGenerator<unknown> {
    await this.client.connect();
    const queue: unknown[] = [];
    let wake: (() => void) | null = null;
    let terminal = false;
    let activeTurnId: string | undefined;

    const push = (event: unknown): void => {
      const eventTurnId = turnIdFromEvent(event);
      if (!activeTurnId && eventTurnId) activeTurnId = eventTurnId;
      if (activeTurnId && eventTurnId && eventTurnId !== activeTurnId) return;
      queue.push(event);
      if (isTerminalTurnEvent(event)) terminal = true;
      wake?.();
      wake = null;
    };

    const unsubscribe = this.client.onNotification((notification) => {
      const event = mapNotification(notification, threadId);
      if (event) push(event);
    });

    const abortHandler = (): void => {
      terminal = true;
      wake?.();
      wake = null;
    };
    opts.signal?.addEventListener("abort", abortHandler, { once: true });

    try {
      const input = [{ type: "text", text: prompt, text_elements: [] }];
      let response: unknown;
      if (opts.activeTurnId) {
        try {
          response = await this.client.request("turn/steer", { threadId, input, expectedTurnId: opts.activeTurnId });
        } catch (err) {
          if (!isNoActiveTurnToSteerError(err)) throw err;
          response = await this.client.request("turn/start", { threadId, input });
        }
      } else {
        response = await this.client.request("turn/start", { threadId, input });
      }
      const turn = (response as { turn?: { id?: unknown } } | undefined)?.turn;
      const steerTurnId = (response as { turnId?: unknown } | undefined)?.turnId;
      if (typeof turn?.id === "string") activeTurnId = turn.id;
      if (typeof steerTurnId === "string") activeTurnId = steerTurnId;

      while (!terminal || queue.length > 0) {
        if (queue.length) {
          yield queue.shift();
          continue;
        }
        if (opts.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        if (opts.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
      }
    } finally {
      opts.signal?.removeEventListener("abort", abortHandler);
      unsubscribe();
    }
  }

  async interrupt(threadId: string, turnId?: string): Promise<boolean> {
    if (!turnId) return false;
    await this.client.request("turn/interrupt", { threadId, turnId });
    return true;
  }

  subscribeThread(threadId: string, listener: (event: unknown) => void): () => void {
    return this.client.onNotification((notification) => {
      const event = mapNotification(notification, threadId);
      if (event) listener(event);
    });
  }
}

export class CodexManager {
  private sessions = new Map<string, SessionRecord>();

  constructor(private readonly backend: CodexBackend = new AppServerCodexBackend()) {}

  /**
   * The v1 product controls an existing live TUI session by URL UUID.
   * Starting an independent runner would recreate the split-brain bug,
   * so this only allocates a placeholder for legacy local clients.
   */
  start(opts: StartOptions = {}): { sessionId: string } {
    const tempId = "pending-" + randomUUID();
    this.sessions.set(tempId, {
      sessionId: tempId,
      abortController: null,
      workingDirectory: opts.workingDirectory,
      name: opts.name,
      subscriptions: new Set(),
    });
    return { sessionId: tempId };
  }

  async attach(threadId: string, opts: StartOptions = {}): Promise<AttachResult> {
    if (!threadId) throw new SessionAttachError("unknown_thread", "missing threadId");
    const existing = this.sessions.get(threadId);
    const indexEntry = resolveThread(threadId);
    if (existing) {
      existing.activeTurnId = undefined;
      existing.name = indexEntry?.thread_name ?? existing.name;
      existing.workingDirectory = opts.workingDirectory ?? existing.workingDirectory;
      let historyEvents: unknown[] = [];
      try {
        const attached = await this.backend.attachThread(threadId, opts);
        existing.name = attached.threadName ?? existing.name;
        existing.model = attached.model ?? existing.model;
        existing.reasoningEffort = attached.reasoningEffort ?? existing.reasoningEffort;
        existing.workingDirectory = attached.workingDirectory ?? existing.workingDirectory;
        existing.statusLine = attached.statusLine ?? existing.statusLine;
        historyEvents = attached.historyEvents ?? [];
      } catch {
        historyEvents = [{
          type: "history.failed",
          thread_id: threadId,
          message: "failed to hydrate existing attached thread",
        }];
      }
      return {
        sessionId: threadId,
        resumed: false,
        threadName: existing.name,
        model: existing.model,
        reasoningEffort: existing.reasoningEffort,
        workingDirectory: existing.workingDirectory,
        statusLine: existing.statusLine,
        historyEvents,
      };
    }
    if (!indexEntry && !looksLikeCodexThreadId(threadId)) {
      throw new SessionAttachError(
        "unknown_thread",
        `thread ${threadId} not found in ~/.codex/session_index.jsonl`,
      );
    }
    try {
      const attached = await this.backend.attachThread(threadId, opts);
      this.sessions.set(threadId, {
        sessionId: threadId,
        abortController: null,
        model: attached.model,
        reasoningEffort: attached.reasoningEffort,
        workingDirectory: attached.workingDirectory ?? opts.workingDirectory,
        statusLine: attached.statusLine,
        name: attached.threadName ?? indexEntry?.thread_name,
        subscriptions: new Set(),
      });
      return {
        sessionId: threadId,
        resumed: true,
        threadName: attached.threadName ?? indexEntry?.thread_name,
        model: attached.model,
        reasoningEffort: attached.reasoningEffort,
        workingDirectory: attached.workingDirectory ?? opts.workingDirectory,
        statusLine: attached.statusLine,
        historyEvents: attached.historyEvents ?? [],
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const reason = err instanceof AppServerUnavailableError ? "resume_unavailable" : "codex_error";
      throw new SessionAttachError(reason, msg);
    }
  }

  rekey(oldId: string, newId: string): void {
    const record = this.sessions.get(oldId);
    if (!record || oldId === newId) return;
    record.sessionId = newId;
    this.sessions.delete(oldId);
    this.sessions.set(newId, record);
  }

  has(sessionId: string): boolean {
    return this.sessions.has(sessionId);
  }

  get(sessionId: string): SessionRecord | null {
    return this.sessions.get(sessionId) ?? null;
  }

  hasSubscribers(sessionId: string): boolean {
    return (this.sessions.get(sessionId)?.subscriptions.size ?? 0) > 0;
  }

  subscribe(sessionId: string, listener: (event: unknown) => void): () => void {
    const record = this.sessions.get(sessionId);
    if (!record) return () => {};
    const unsubscribeBackend = this.backend.subscribeThread(sessionId, (event) => {
      const turnId = turnIdFromEvent(event);
      if (turnId) record.activeTurnId = turnId;
      if (isTerminalTurnEvent(event)) record.activeTurnId = undefined;
      listener(event);
    });
    const unsubscribe = () => {
      unsubscribeBackend();
      record.subscriptions.delete(unsubscribe);
    };
    record.subscriptions.add(unsubscribe);
    return unsubscribe;
  }

  async *runStreamed(sessionId: string, prompt: string): AsyncGenerator<unknown> {
    const record = this.sessions.get(sessionId);
    if (!record) throw new Error(`unknown sessionId: ${sessionId}`);
    if (record.abortController) {
      throw new Error(`sessionId ${sessionId} is already running a turn`);
    }
    const abortController = new AbortController();
    record.abortController = abortController;
    try {
      for await (const event of this.backend.runTurn(sessionId, prompt, {
        signal: abortController.signal,
        activeTurnId: record.activeTurnId,
      })) {
        const turnId = turnIdFromEvent(event);
        if (turnId) record.activeTurnId = turnId;
        yield event;
      }
    } finally {
      record.abortController = null;
      record.activeTurnId = undefined;
    }
  }

  interrupt(sessionId: string): boolean {
    const record = this.sessions.get(sessionId);
    if (!record || !record.abortController) return false;
    record.abortController.abort();
    void this.backend.interrupt(sessionId, record.activeTurnId).catch(() => {});
    return true;
  }

  close(sessionId: string): boolean {
    const record = this.sessions.get(sessionId);
    if (!record) return false;
    if (record.abortController) record.abortController.abort();
    for (const unsubscribe of [...record.subscriptions]) unsubscribe();
    this.sessions.delete(sessionId);
    return true;
  }

  closeAll(): void {
    for (const sessionId of [...this.sessions.keys()]) this.close(sessionId);
  }
}
