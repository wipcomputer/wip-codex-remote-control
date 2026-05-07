import { join } from "node:path";
import { homedir } from "node:os";

export const HOME = process.env.HOME || homedir();

export const DAEMON_DIR = join(HOME, ".codex-daemon");
export const TOKEN_FILE = join(DAEMON_DIR, "token");
export const PID_FILE = join(DAEMON_DIR, "daemon.pid");
export const LOG_FILE = join(DAEMON_DIR, "daemon.log");
export const RELAY_KEY_FILE = join(DAEMON_DIR, "relay-key");

export const CODEX_DIR = join(HOME, ".codex");
export const CODEX_SESSION_INDEX = join(CODEX_DIR, "session_index.jsonl");

export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 7777;

export const RELAY_HTTP_DEFAULT =
  process.env.CODEX_DAEMON_RELAY_HTTP ?? "https://wip.computer";
export const RELAY_WS_DEFAULT =
  process.env.CODEX_DAEMON_RELAY_WS ?? "wss://wip.computer/api/codex-relay/daemon";
