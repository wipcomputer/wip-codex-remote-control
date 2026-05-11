// Self-contained integration test for the four pre-dogfood gates.
// Exercises real daemon code (dist/) against in-process fakes so we
// can run the gates end-to-end without a paired daemon, a phone, or
// the live wip.computer relay.
//
// Coverage:
//   Gate 1 (privacy)           - code audit (see assertions in audit())
//   Gate 2 (plaintext reject)  - real RelayClient + in-proc relay server
//   Gate 3 (attach)            - real CodexManager + dispatch routing
//   Gate 4 (interrupt)         - real CodexManager + fake Codex thread
//
// Run with:  node test/gates.test.mjs
// Exit code is the number of failing gates.

import { WebSocketServer } from "ws";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

import {
  AppServerCodexBackend,
  CodexManager,
  SessionAttachError,
} from "../dist/codex-manager.js";
import { AppServerUnavailableError } from "../dist/app-server-client.js";
import { RelayClient } from "../dist/relay-client.js";
import { handleMessage } from "../dist/dispatch.js";
import {
  UNTITLED_CODEX_SESSION,
  displayThreadName,
  selectRemoteControlEntry,
} from "../dist/remote-control-link.js";

import { generateKeyPairSync } from "node:crypto";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ───────────────────────────── helpers ─────────────────────────────

let totalPass = 0;
let totalFail = 0;

function ok(label, cond, detail) {
  if (cond) {
    console.log("  PASS  " + label);
    totalPass++;
  } else {
    console.log("  FAIL  " + label + (detail ? "\n        " + detail : ""));
    totalFail++;
  }
}

function makeEphemeralIdentity() {
  // Mirrors loadOrCreateDaemonIdentity but in-memory only, so we don't
  // touch the user's ~/.codex-daemon/e2ee-key.json.
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = publicKey.export({ format: "der", type: "spki" });
  return {
    privateKey,
    publicKey,
    publicKeySpkiB64url: Buffer.from(spki).toString("base64url"),
  };
}

// ─────────────────── Gate 1: privacy (code audit) ───────────────────

async function gate1_privacy_audit() {
  console.log("\n[Gate 1] Privacy: code audit of relay + daemon data paths");
  const repoRoot = join(__dirname, "..");
  const dispatchSrc = readFileSync(join(repoRoot, "src/dispatch.ts"), "utf8");
  const codexMgrSrc = readFileSync(join(repoRoot, "src/codex-manager.ts"), "utf8");
  const relayClientSrc = readFileSync(join(repoRoot, "src/relay-client.ts"), "utf8");

  // dispatch + codex-manager: zero console.* in the data path.
  ok(
    "dispatch.ts has no console.* calls",
    !/console\.(log|info|debug|error|warn)/.test(dispatchSrc),
  );
  ok(
    "codex-manager.ts has no console.* calls",
    !/console\.(log|info|debug|error|warn)/.test(codexMgrSrc),
  );

  // relay-client: console calls exist (connect/close/error metadata)
  // but NONE may include payload variables. Spot-check the lines
  // that contain console.log/console.error and confirm they only
  // reference url / code / reason / err.message / msg.session id.
  const consoleLines = relayClientSrc
    .split("\n")
    .filter((l) => /console\.(log|info|debug|error|warn)/.test(l));
  const suspicious = consoleLines.filter((l) =>
    /\b(prompt|frame|payload|aggregated_output|item|event|plaintext|inner|parsed)\b/.test(l),
  );
  ok(
    "relay-client.ts console lines never log payload variables",
    suspicious.length === 0,
    suspicious.length ? suspicious.join("\n        ") : undefined,
  );

  // The wip.computer relay is in another repo; its codex-relay path
  // is handled in wip-ldm-os-private/src/hosted-mcp/server.mjs and
  // forwards data.toString() opaquely. Cross-repo audit was recorded
  // in the master plan's "Test results" section. We don't re-audit
  // it here; this test stays self-contained inside the daemon repo.
}

// ─────────────────── Gate 2: plaintext rejection ───────────────────

async function gate2_plaintext_rejection() {
  console.log("\n[Gate 2] Plaintext rejection on E2EE-capable daemon");
  const wss = new WebSocketServer({ port: 0 });
  await new Promise((resolve) => wss.once("listening", resolve));
  const port = wss.address().port;

  const opened = new Promise((resolve) => wss.once("connection", resolve));
  const identity = makeEphemeralIdentity();
  const manager = { /* not used; rejection happens before dispatch */ };
  const client = new RelayClient({
    url: "ws://127.0.0.1:" + port,
    apiKey: "fake",
    manager,
    identity,
  });
  client.start();

  const serverWs = await opened;
  const inboundMessages = [];
  const closes = [];
  serverWs.on("message", (data) => {
    try { inboundMessages.push(JSON.parse(data.toString())); }
    catch { inboundMessages.push({ _raw: data.toString() }); }
  });
  serverWs.on("close", (code, reason) => {
    closes.push({ code, reason: reason ? reason.toString() : "" });
  });

  // Send plaintext session.send (the worst-case leak attempt).
  serverWs.send(JSON.stringify({
    type: "session.send",
    id: "g2-probe",
    sessionId: "x",
    prompt: "PROBE-PLAINTEXT-2026-04-28-XJ7Q must be rejected",
  }));

  // Wait for daemon to process + close.
  await delay(300);

  await client.stop();
  wss.close();
  await delay(50);

  const errFrame = inboundMessages.find((m) => m && m.type === "error");
  const identityFrame = inboundMessages.find((m) => m && m.type === "daemon.identity");
  const closed4002 = closes.find((c) => c.code === 4002);
  const promptLeaked = inboundMessages.some((m) =>
    JSON.stringify(m).includes("PROBE-PLAINTEXT-2026-04-28-XJ7Q"),
  );

  ok(
    "daemon re-registers E2EE identity on relay connect",
    identityFrame?.daemon_public_key === identity.publicKeySpkiB64url
      && identityFrame.crypto_versions?.includes("e2ee-v1"),
    JSON.stringify(inboundMessages),
  );
  ok("daemon emits an error frame", !!errFrame, errFrame ? undefined : JSON.stringify(inboundMessages));
  ok(
    "error frame mentions plaintext rejection",
    !!(errFrame && /plaintext rejected/i.test(errFrame.message || "")),
    errFrame && JSON.stringify(errFrame),
  );
  ok("daemon closes the WS with code 4002", !!closed4002, JSON.stringify(closes));
  ok("probe prompt token is NOT echoed back to client", !promptLeaked);
}

async function gate2b_legacy_back_compat() {
  console.log("\n[Gate 2b] Pre-E2EE daemons (no identity) still accept plaintext");
  const wss = new WebSocketServer({ port: 0 });
  await new Promise((resolve) => wss.once("listening", resolve));
  const port = wss.address().port;

  const opened = new Promise((resolve) => wss.once("connection", resolve));
  // Fake manager: just records what dispatch tried to do. session.list
  // is the easiest verb because it doesn't need any state.
  const fakeManager = {};
  // We won't actually run dispatch successfully here; we just want to
  // observe that the daemon does NOT immediately close with 4002.
  const client = new RelayClient({
    url: "ws://127.0.0.1:" + port,
    apiKey: "fake",
    manager: fakeManager,
    // No identity -> legacy plaintext path stays open.
  });
  client.start();

  const serverWs = await opened;
  const closes = [];
  serverWs.on("close", (code, reason) => {
    closes.push({ code, reason: reason ? reason.toString() : "" });
  });

  serverWs.send(JSON.stringify({ type: "session.list", id: "g2b-probe" }));
  await delay(300);

  const closed4002 = closes.find((c) => c.code === 4002);
  ok("legacy daemon does NOT close with 4002 on plaintext", !closed4002);

  await client.stop();
  wss.close();
  await delay(50);
}

// ─────────────────── Gate 3: attach behavior ───────────────────

async function gate3_attach() {
  console.log("\n[Gate 3] session.attach: unknown_thread + already-attached + dispatch routing");

  // 3a: real CodexManager rejects unknown threadId before touching SDK.
  {
    const mgr = new CodexManager();
    let caught;
    try {
      await mgr.attach("definitely-not-a-real-thread-id-XYZ");
    } catch (err) { caught = err; }
    ok(
      "attach('unknown') throws SessionAttachError",
      caught instanceof SessionAttachError,
      caught ? String(caught) : "no error thrown",
    );
    ok(
      "reason is 'unknown_thread'",
      caught && caught.reason === "unknown_thread",
      caught && JSON.stringify({ reason: caught.reason, msg: caught.message }),
    );
  }

  // 3b: pre-populated session map -> attach returns resumed=false.
  {
    let runTurnOpts;
    const mgr = new CodexManager({
      async attachThread() {
        return { historyEvents: [{ type: "item.completed", item: { type: "agent_message", text: "hydrated" } }] };
      },
      async *runTurn(_threadId, _prompt, opts) {
        runTurnOpts = opts;
        yield { type: "turn.started", turn_id: "turn-after-attach" };
        yield { type: "turn.completed", turn_id: "turn-after-attach" };
      },
      async interrupt() { return false; },
      subscribeThread() { return () => {}; },
    });
    // Reach into the private map. This mirrors what runStreamed expects.
    const fakeRecord = {
      sessionId: "already-here",
      abortController: null,
      activeTurnId: "stale-turn-before-attach",
      name: "Existing Title",
      subscriptions: new Set(),
    };
    // sessions is private but JS lets us through.
    mgr["sessions"].set("already-here", fakeRecord);
    const result = await mgr.attach("already-here");
    ok(
      "attach(known-in-memory) returns resumed=false",
      result && result.sessionId === "already-here" && result.resumed === false,
      JSON.stringify(result),
    );
    ok(
      "attach(known-in-memory) returns session title",
      result && result.threadName === "Existing Title",
      JSON.stringify(result),
    );
    ok(
      "attach(known-in-memory) hydrates existing thread history",
      result && result.historyEvents?.[0]?.item?.text === "hydrated",
      JSON.stringify(result),
    );
    ok(
      "attach(known-in-memory) clears stale active turn state",
      fakeRecord.activeTurnId === undefined,
      JSON.stringify(fakeRecord),
    );
    for await (const _event of mgr.runStreamed("already-here", "first send after attach")) {
      // Drain the immediate-send regression stream.
    }
    ok(
      "first send after reattach does not steer a stale turn id",
      runTurnOpts?.activeTurnId === undefined,
      JSON.stringify(runTurnOpts),
    );
  }

  // 3c: explicit UUIDs can attach before session_index.jsonl catches up.
  {
    const fakeBackend = {
      async attachThread(threadId) {
        resumedThreadId = threadId;
        return { historyEvents: [{ type: "turn.completed", thread_id: threadId, turn_id: "turn-1" }] };
      },
      async *runTurn() {},
      async interrupt() { return false; },
      subscribeThread() { return () => {}; },
    };
    const mgr = new CodexManager(fakeBackend);
    const liveThreadId = "019df9d6-e754-7613-bcc3-68a6eb85546e";
    let resumedThreadId;
    const result = await mgr.attach(liveThreadId);
    ok(
      "attach(explicit UUID missing from session_index) calls App Server resume",
      resumedThreadId === liveThreadId,
      JSON.stringify({ resumedThreadId, result }),
    );
    ok(
      "attach(explicit UUID missing from session_index) succeeds without title metadata",
      result.sessionId === liveThreadId && result.resumed === true && result.threadName === undefined,
      JSON.stringify(result),
    );
    ok(
      "attach(explicit UUID missing from session_index) returns hydrated history",
      result.historyEvents?.[0]?.type === "turn.completed",
      JSON.stringify(result),
    );
  }

  // 3d: missing active TUI socket fails visibly and does not fall back to SDK.
  {
    const mgr = new CodexManager({
      async attachThread() {
        throw new AppServerUnavailableError("Remote Control needs an active codex-wip TUI for this session.");
      },
      async *runTurn() {},
      async interrupt() { return false; },
      subscribeThread() { return () => {}; },
    });
    const liveThreadId = "019df9d6-e754-7613-bcc3-68a6eb85546e";
    let caught;
    try {
      await mgr.attach(liveThreadId);
    } catch (err) {
      caught = err;
    }
    ok(
      "attach(active UUID) fails closed when the TUI App Server socket is missing",
      caught instanceof SessionAttachError && caught.reason === "resume_unavailable",
      caught && JSON.stringify({ reason: caught.reason, msg: caught.message }),
    );
  }

  // 3e: dispatch routes session.attach -> session.attached / session.attach.failed.
  {
    const messages = [];
    const sender = (msg) => messages.push(msg);
    const mgr = {
      attach(threadId) {
        if (threadId === "happy") {
          return {
            sessionId: "happy",
            resumed: true,
            threadName: "Happy Thread",
            model: "gpt-5.5",
            reasoningEffort: "high",
            workingDirectory: "/Users/lesa/wipcomputerinc",
            statusLine: "gpt-5.5 high · ~/wipcomputerinc · Happy Thread",
            historyEvents: [{ type: "item.completed", item: { type: "user_message", text: "old prompt" } }],
          };
        }
        if (threadId === "missing") {
          throw new SessionAttachError("unknown_thread", "no such thread");
        }
        if (threadId === "no-resume") {
          throw new SessionAttachError("resume_unavailable", "active TUI App Server unavailable");
        }
        throw new Error("boom");
      },
      subscribe() { return () => {}; },
    };

    await handleMessage(sender, { type: "session.attach", id: "h", threadId: "happy" }, mgr);
    await handleMessage(sender, { type: "session.attach", id: "m", threadId: "missing" }, mgr);
    await handleMessage(sender, { type: "session.attach", id: "n", threadId: "no-resume" }, mgr);
    await handleMessage(sender, { type: "session.attach", id: "b", threadId: "explode" }, mgr);

    ok(
      "happy path emits session.attached resumed=true",
      messages[0]?.type === "session.attached" && messages[0].resumed === true,
      JSON.stringify(messages[0]),
    );
    ok(
      "happy path emits session title",
      messages[0]?.type === "session.attached" && messages[0].threadName === "Happy Thread",
      JSON.stringify(messages[0]),
    );
    ok(
      "happy path emits session status metadata",
      messages[0]?.type === "session.attached"
        && messages[0].model === "gpt-5.5"
        && messages[0].reasoningEffort === "high"
        && messages[0].workingDirectory === "/Users/lesa/wipcomputerinc"
        && messages[0].statusLine === "gpt-5.5 high · ~/wipcomputerinc · Happy Thread",
      JSON.stringify(messages[0]),
    );
    ok(
      "happy path emits session.history after session.attached",
      messages[1]?.type === "session.history" && messages[1].events?.[0]?.item?.text === "old prompt",
      JSON.stringify(messages),
    );
    ok(
      "missing emits session.attach.failed reason=unknown_thread",
      messages[2]?.type === "session.attach.failed" && messages[2].reason === "unknown_thread",
      JSON.stringify(messages[2]),
    );
    ok(
      "no-resume emits session.attach.failed reason=resume_unavailable",
      messages[3]?.type === "session.attach.failed" && messages[3].reason === "resume_unavailable",
      JSON.stringify(messages[3]),
    );
    ok(
      "unknown error emits session.attach.failed reason=codex_error",
      messages[4]?.type === "session.attach.failed" && messages[4].reason === "codex_error",
      JSON.stringify(messages[4]),
    );
  }

  // 3d: remote_control selects the current Codex thread before stale recent sessions.
  {
    const entries = [
      { id: "old-id", thread_name: "old-session", updated_at: "2026-05-04T21:00:00.000Z" },
      { id: "current-id", thread_name: "current-session", updated_at: "2026-05-04T20:00:00.000Z" },
    ];
    const selected = selectRemoteControlEntry(entries, { currentThreadId: "current-id" });
    ok(
      "remote_control defaults to CODEX_THREAD_ID over most recent session",
      selected?.id === "current-id",
      JSON.stringify(selected),
    );
    const staleFallback = selectRemoteControlEntry(entries, {});
    ok(
      "remote_control fails closed instead of choosing most recent session",
      staleFallback === null,
      JSON.stringify(staleFallback),
    );
    const untitled = selectRemoteControlEntry([], { currentThreadId: "missing-current" });
    ok(
      "remote_control can still generate a URL for an untitled current thread",
      untitled?.id === "missing-current" && displayThreadName(untitled) === UNTITLED_CODEX_SESSION,
      JSON.stringify(untitled),
    );
    const manualUuid = selectRemoteControlEntry([], {
      sessionId: "019df4cd-a4f2-7751-be82-9300381f69a2",
    });
    ok(
      "remote_control accepts a manual Codex thread UUID when title metadata is missing",
      manualUuid?.id === "019df4cd-a4f2-7751-be82-9300381f69a2",
      JSON.stringify(manualUuid),
    );
    const manualName = selectRemoteControlEntry([], { sessionId: "missing-name" });
    ok(
      "remote_control rejects a manual title that is not in session_index",
      manualName === null,
      JSON.stringify(manualName),
    );
    const uniqueTitle = selectRemoteControlEntry(
      [
        { id: "title-id", thread_name: "unique-session", updated_at: "2026-05-04T20:00:00.000Z" },
      ],
      { sessionId: "unique-session" },
    );
    ok(
      "remote_control accepts an explicit unique Codex thread title",
      uniqueTitle?.id === "title-id",
      JSON.stringify(uniqueTitle),
    );
    const duplicateTitle = selectRemoteControlEntry(
      [
        { id: "first-id", thread_name: "duplicate-session", updated_at: "2026-05-04T20:00:00.000Z" },
        { id: "second-id", thread_name: "duplicate-session", updated_at: "2026-05-04T21:00:00.000Z" },
      ],
      { sessionId: "duplicate-session" },
    );
    ok(
      "remote_control rejects an explicit title when it is not unique",
      duplicateTitle === null,
      JSON.stringify(duplicateTitle),
    );
  }
}

// ─────────────────── Gate 4: interrupt ───────────────────

async function gate4_interrupt() {
  console.log("\n[Gate 4] runStreamed honors AbortController via interrupt()");

  // Inject a fake backend whose runTurn yields slowly and respects
  // the signal. This is what interrupt() must abort.
  let abortObserved = false;
  let interruptedTurnId = null;
  const fakeBackend = {
    async attachThread() { return {}; },
    async *runTurn(_threadId, _prompt, opts) {
      const signal = opts?.signal;
      yield { type: "turn.started", turn_id: "turn-g4" };
      for (let i = 0; i < 50; i++) {
        if (signal?.aborted) {
          abortObserved = true;
          const err = new Error("aborted");
          err.name = "AbortError";
          throw err;
        }
        await delay(50);
        yield { type: "item.completed", turn_id: "turn-g4", item: { type: "agent_message", text: "tick " + i } };
      }
    },
    async interrupt(_threadId, turnId) {
      interruptedTurnId = turnId;
      return true;
    },
    subscribeThread() { return () => {}; },
  };
  const mgr = new CodexManager(fakeBackend);
  mgr["sessions"].set("g4", {
    sessionId: "g4",
    abortController: null,
  });

  const seen = [];
  const turnPromise = (async () => {
    try {
      for await (const ev of mgr.runStreamed("g4", "long prompt")) {
        seen.push(ev);
      }
    } catch (err) {
      seen.push({ _err: err.name + ": " + err.message });
    }
  })();

  // Let the turn run for a moment so it actually starts streaming.
  await delay(120);
  const interruptOk = mgr.interrupt("g4");
  ok("interrupt() returns true while a turn is running", interruptOk === true);

  await turnPromise;

  ok("AbortController signal observed inside fake thread", abortObserved);
  ok("interrupt() sends the active turn id to App Server", interruptedTurnId === "turn-g4");
  ok(
    "iterator stopped early (saw < 50 events)",
    seen.length < 50,
    "saw " + seen.length + " events",
  );
  ok(
    "iterator surfaced AbortError to the caller",
    seen.some((e) => e?._err && /AbortError/.test(e._err)),
    JSON.stringify(seen.slice(-3)),
  );

  // After abort: session record's abortController is reset, so a
  // subsequent interrupt() returns false and the session is reusable.
  ok("interrupt() returns false when no turn is active", mgr.interrupt("g4") === false);
}

// ─────────────────── Gate 5: App Server adapter ───────────────────

async function gate5_app_server_adapter() {
  console.log("\n[Gate 5] App Server adapter: turn/start, turn/steer, and attach fanout");

  const makeClient = () => {
    const calls = [];
    const listeners = new Set();
    return {
      calls,
      listeners,
      async connect() {},
      notify() {},
      onNotification(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async request(method, params) {
        calls.push({ method, params });
        if (method === "thread/resume") {
          return {
            thread: { id: params.threadId, name: "Live Thread", cwd: "/Users/lesa/wipcomputerinc" },
            model: "gpt-5.5",
            reasoningEffort: "high",
            cwd: "/Users/lesa/wipcomputerinc",
          };
        }
        if (method === "thread/read") {
          return {
            thread: {
              id: params.threadId,
              cwd: "/Users/lesa/wipcomputerinc",
              turns: [
                {
                  id: "turn-history",
                  status: "completed",
                  items: [
                    { type: "userMessage", id: "user-history", content: [{ type: "text", text: "old browser prompt" }] },
                    { type: "agentMessage", id: "agent-history", text: "old answer", phase: null, memoryCitation: null },
                  ],
                },
              ],
            },
          };
        }
        if (method === "turn/start") {
          setTimeout(() => {
            for (const listener of listeners) {
              listener({ method: "turn/started", params: { threadId: params.threadId, turn: { id: "turn-started" } } });
              listener({
                method: "item/completed",
                params: {
                  threadId: params.threadId,
                  turnId: "turn-started",
                  item: { type: "agentMessage", id: "agent-1", text: "hello", phase: null, memoryCitation: null },
                },
              });
              listener({
                method: "turn/completed",
                params: { threadId: params.threadId, turn: { id: "turn-started", status: "completed", error: null } },
              });
            }
          }, 0);
          return { turn: { id: "turn-started" } };
        }
        if (method === "turn/steer") {
          setTimeout(() => {
            for (const listener of listeners) {
              listener({
                method: "turn/completed",
                params: { threadId: params.threadId, turn: { id: params.expectedTurnId, status: "completed", error: null } },
              });
            }
          }, 0);
          return { turnId: params.expectedTurnId };
        }
        return {};
      },
    };
  };

  const client = makeClient();
  const backend = new AppServerCodexBackend(client);
  const attached = await backend.attachThread("thread-1");
  ok("attachThread resumes over App Server", attached.threadName === "Live Thread");
  ok(
    "attachThread returns status line metadata",
    attached.model === "gpt-5.5"
      && attached.reasoningEffort === "high"
      && attached.statusLine === "gpt-5.5 high · ~/wipcomputerinc · Live Thread",
    JSON.stringify(attached),
  );
  const readCall = client.calls.find((call) => call.method === "thread/read");
  ok(
    "attachThread reads turns for refresh hydration",
    readCall?.params?.threadId === "thread-1" && readCall.params.includeTurns === true,
    JSON.stringify(readCall),
  );
  ok(
    "attachThread maps thread/read turns to hydrated daemon events",
    attached.historyEvents?.some((event) => event.type === "item.completed" && event.item?.type === "user_message" && event.item.text === "old browser prompt")
      && attached.historyEvents?.some((event) => event.type === "item.completed" && event.item?.type === "agent_message" && event.item.text === "old answer")
      && attached.historyEvents?.some((event) => event.type === "turn.completed"),
    JSON.stringify(attached.historyEvents),
  );

  const events = [];
  for await (const event of backend.runTurn("thread-1", "browser text", {})) {
    events.push(event);
  }
  const turnStartCall = client.calls.find((call) => call.method === "turn/start");
  ok(
    "browser prompt is sent as turn/start text input",
    turnStartCall?.params?.input?.[0]?.text === "browser text"
      && turnStartCall.params.input[0].text_elements.length === 0,
    JSON.stringify(turnStartCall),
  );
  ok(
    "App Server item/completed maps to existing daemon event shape",
    events.some((event) => event.type === "item.completed" && event.item?.type === "agent_message"),
    JSON.stringify(events),
  );

  const steerEvents = [];
  for await (const event of backend.runTurn("thread-1", "steer text", { activeTurnId: "active-turn" })) {
    steerEvents.push(event);
  }
  const steerCall = client.calls.find((call) => call.method === "turn/steer");
  ok(
    "browser prompt during active turn is sent as turn/steer",
    steerCall?.params?.expectedTurnId === "active-turn" && steerCall.params.input[0].text === "steer text",
    JSON.stringify(steerCall),
  );

  const staleClient = makeClient();
  staleClient.request = async (method, params) => {
    staleClient.calls.push({ method, params });
    if (method === "turn/steer") throw new Error("no active turn to steer");
    if (method === "turn/start") {
      setTimeout(() => {
        for (const listener of staleClient.listeners) {
          listener({ method: "turn/started", params: { threadId: params.threadId, turn: { id: "turn-recovered" } } });
          listener({
            method: "turn/completed",
            params: { threadId: params.threadId, turn: { id: "turn-recovered", status: "completed", error: null } },
          });
        }
      }, 0);
      return { turn: { id: "turn-recovered" } };
    }
    return {};
  };
  const staleBackend = new AppServerCodexBackend(staleClient);
  const staleEvents = [];
  for await (const event of staleBackend.runTurn("thread-1", "after reconnect", { activeTurnId: "stale-turn" })) {
    staleEvents.push(event);
  }
  const staleSteerCall = staleClient.calls.find((call) => call.method === "turn/steer");
  const recoveryStartCall = staleClient.calls.find((call) => call.method === "turn/start");
  ok(
    "stale active turn falls back from turn/steer to turn/start",
    staleSteerCall?.params?.expectedTurnId === "stale-turn"
      && recoveryStartCall?.params?.input?.[0]?.text === "after reconnect"
      && staleEvents.some((event) => event.type === "turn.completed" && event.turn_id === "turn-recovered"),
    JSON.stringify({ calls: staleClient.calls, staleEvents }),
  );

  const fanoutBackend = {
    async attachThread() { return { threadName: "Fanout Thread" }; },
    async *runTurn() {},
    async interrupt() { return false; },
    subscribeThread(_threadId, listener) {
      fanoutBackend.listener = listener;
      return () => {};
    },
    listener: null,
  };
  const manager = new CodexManager(fanoutBackend);
  const messages = [];
  await handleMessage((msg) => messages.push(msg), {
    type: "session.attach",
    id: "attach-fanout",
    threadId: "019df9d6-e754-7613-bcc3-68a6eb85546e",
  }, manager);
  fanoutBackend.listener?.({ type: "turn.started", thread_id: "019df9d6-e754-7613-bcc3-68a6eb85546e", turn_id: "turn-live" });
  ok(
    "attached browser receives live subscribed session.event without session.send",
    messages.some((msg) => msg.type === "session.event" && msg.event?.type === "turn.started"),
    JSON.stringify(messages),
  );
  ok(
    "attached browser receives a session.history snapshot before live events",
    messages[1]?.type === "session.history",
    JSON.stringify(messages),
  );
}

// ─────────────────── runner ───────────────────

async function main() {
  console.log("Codex Remote Control: gates integration test");
  console.log("daemon repo: " + join(__dirname, ".."));
  console.log("");

  const t0 = Date.now();
  await gate1_privacy_audit();
  await gate2_plaintext_rejection();
  await gate2b_legacy_back_compat();
  await gate3_attach();
  await gate4_interrupt();
  await gate5_app_server_adapter();
  const dur = Date.now() - t0;

  console.log("");
  console.log("─".repeat(60));
  console.log(
    "Gates: " + totalPass + " passed, " + totalFail + " failed " +
    "(" + dur + "ms)",
  );
  console.log("─".repeat(60));

  if (totalFail > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("test runner crashed:", err);
  process.exit(2);
});
