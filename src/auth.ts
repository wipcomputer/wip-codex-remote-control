import { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { DAEMON_DIR, TOKEN_FILE } from "./paths.js";

export function loadOrCreateToken(): string {
  if (existsSync(TOKEN_FILE)) {
    return readFileSync(TOKEN_FILE, "utf8").trim();
  }
  if (!existsSync(DAEMON_DIR)) {
    mkdirSync(DAEMON_DIR, { recursive: true, mode: 0o700 });
  }
  const token = "ct-" + randomBytes(24).toString("hex");
  writeFileSync(TOKEN_FILE, token + "\n");
  chmodSync(TOKEN_FILE, 0o600);
  return token;
}

export function readToken(): string | null {
  if (!existsSync(TOKEN_FILE)) return null;
  return readFileSync(TOKEN_FILE, "utf8").trim();
}

export function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}
