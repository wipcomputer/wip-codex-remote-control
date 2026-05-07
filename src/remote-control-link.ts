import type { ThreadIndexEntry } from "./names.js";

export const UNTITLED_CODEX_SESSION = "Untitled Codex session";

export function authUrl(origin: string, threadId: string, handle?: string): string {
  const next = handle
    ? `/${encodeURIComponent(handle)}/codex-remote-control/${threadId}`
    : `/codex-remote-control/${threadId}`;
  return `${origin}/login?next=${encodeURIComponent(next)}`;
}

export function displayThreadName(entry: Pick<ThreadIndexEntry, "thread_name"> | null): string {
  const name = entry?.thread_name?.trim();
  return name || UNTITLED_CODEX_SESSION;
}

export function resolveThreadFromEntries(
  entries: ThreadIndexEntry[],
  idOrName: string,
): ThreadIndexEntry | null {
  const byId = entries.find((e) => e.id === idOrName);
  if (byId) return byId;
  const titleMatches = entries.filter((e) => e.thread_name === idOrName);
  return titleMatches.length === 1 ? titleMatches[0] : null;
}

export function looksLikeCodexThreadId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function selectRemoteControlEntry(
  entries: ThreadIndexEntry[],
  opts: { sessionId?: string; currentThreadId?: string },
): ThreadIndexEntry | null {
  if (opts.sessionId) {
    return (
      resolveThreadFromEntries(entries, opts.sessionId) ??
      (looksLikeCodexThreadId(opts.sessionId) ? { id: opts.sessionId } : null)
    );
  }
  if (opts.currentThreadId) {
    return (
      resolveThreadFromEntries(entries, opts.currentThreadId) ?? {
        id: opts.currentThreadId,
      }
    );
  }
  return null;
}
