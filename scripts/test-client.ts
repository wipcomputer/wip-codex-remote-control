// Reference test client. Run with: pnpm test:client (or npm run test:client).
// Connects to codex-daemon, opens a session, sends one prompt, prints
// streamed events to stdout, exits when the turn completes.

import { WebSocket } from "ws";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const HOME = process.env.HOME || homedir();
const TOKEN_FILE = join(HOME, ".codex-daemon", "token");

const token = readFileSync(TOKEN_FILE, "utf8").trim();
const url = process.env.CODEX_DAEMON_URL ?? "ws://127.0.0.1:7777";
const prompt = process.env.CODEX_TEST_PROMPT ?? "list files in this repo";

const ws = new WebSocket(url, {
  headers: { Authorization: `Bearer ${token}` },
});

let sessionId: string | null = null;

ws.on("open", () => {
  console.log(`# connected to ${url}`);
  ws.send(JSON.stringify({ type: "session.start", id: "req-1" }));
});

ws.on("message", (raw: Buffer | ArrayBuffer | Buffer[]) => {
  const text = Array.isArray(raw)
    ? Buffer.concat(raw).toString()
    : raw instanceof ArrayBuffer
      ? Buffer.from(raw).toString()
      : raw.toString();

  let msg: { type: string; sessionId?: string; event?: { type?: string }; message?: string };
  try {
    msg = JSON.parse(text);
  } catch {
    console.error("# non-JSON message:", text);
    return;
  }

  console.log(text);

  if (msg.type === "session.started" && msg.sessionId) {
    sessionId = msg.sessionId;
    ws.send(
      JSON.stringify({
        type: "session.send",
        id: "req-2",
        sessionId,
        prompt,
      }),
    );
    return;
  }

  if (msg.type === "session.event" && msg.event?.type === "turn.completed") {
    console.log("# turn complete, closing");
    ws.close();
    process.exit(0);
  }

  if (msg.type === "error") {
    console.error("# error:", msg.message);
    ws.close();
    process.exit(1);
  }
});

ws.on("error", (err: Error) => {
  console.error("# ws error:", err.message);
  process.exit(1);
});

ws.on("close", () => {
  console.log("# socket closed");
});
