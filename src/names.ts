import { readFileSync, existsSync } from "node:fs";
import { CODEX_SESSION_INDEX } from "./paths.js";

export interface ThreadIndexEntry {
  id: string;
  thread_name?: string;
  updated_at?: string;
}

export function listThreads(): ThreadIndexEntry[] {
  if (!existsSync(CODEX_SESSION_INDEX)) return [];
  const raw = readFileSync(CODEX_SESSION_INDEX, "utf8");
  const out: ThreadIndexEntry[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const entry = JSON.parse(trimmed) as ThreadIndexEntry;
      if (typeof entry.id === "string") out.push(entry);
    } catch {
      // skip malformed lines; codex CLI may rewrite the file mid-read
    }
  }
  return out;
}

export function resolveThread(idOrName: string): ThreadIndexEntry | null {
  const all = listThreads();
  const byId = all.find((e) => e.id === idOrName);
  if (byId) return byId;
  // Last entry with matching name wins. The index is append-only;
  // later entries supersede earlier ones for the same name.
  for (let i = all.length - 1; i >= 0; i--) {
    if (all[i].thread_name === idOrName) return all[i];
  }
  return null;
}
