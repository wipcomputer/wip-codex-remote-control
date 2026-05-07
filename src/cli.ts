#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync, openSync, rmSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { startServer } from "./server.js";
import { readToken } from "./auth.js";
import { CodexManager } from "./codex-manager.js";
import { RelayClient } from "./relay-client.js";
import { linkCmd } from "./relay-cli.js";
import { DAEMON_DIR, PID_FILE, LOG_FILE, RELAY_KEY_FILE, RELAY_WS_DEFAULT } from "./paths.js";
import { loadOrCreateDaemonIdentity } from "./e2ee.js";

/**
 * Read the installed package version from package.json.
 * Resolves relative to this script: dist/cli.js -> ../package.json.
 * Returns "unknown" if anything goes wrong (worktree dev, missing file, etc.).
 */
function readPackageVersion(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const pkgPath = join(here, "..", "package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: string };
    return pkg.version ?? "unknown";
  } catch {
    return "unknown";
  }
}

function versionCmd(): void {
  console.log(readPackageVersion());
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readRelayKey(): string | null {
  if (!existsSync(RELAY_KEY_FILE)) return null;
  return readFileSync(RELAY_KEY_FILE, "utf8").trim() || null;
}

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Background-mode entry. Re-spawns the same script detached + foreground-mode,
 * waits briefly for the child's pidfile, then exits cleanly.
 *
 * Without this, `codex-daemon start` ran foreground and blocked the terminal.
 * That broke the install flow because the install spec called
 * `codex-daemon start` as one of three sequential commands, and the user (or
 * AI) had to improvise nohup/tmux to keep the daemon alive after the spec
 * moved on. One documented lifecycle path now: `codex-daemon start` returns,
 * daemon survives.
 */
async function startBackground(): Promise<void> {
  if (existsSync(PID_FILE)) {
    const existing = Number(readFileSync(PID_FILE, "utf8").trim());
    if (existing && processAlive(existing)) {
      console.error(`codex-daemon: already running (pid ${existing})`);
      process.exit(1);
    }
    unlinkSync(PID_FILE);
  }
  if (!existsSync(DAEMON_DIR)) mkdirSync(DAEMON_DIR, { recursive: true, mode: 0o700 });

  const out = openSync(LOG_FILE, "a");
  const err = openSync(LOG_FILE, "a");
  const child = spawn(process.execPath, [process.argv[1], "start", "--foreground"], {
    detached: true,
    stdio: ["ignore", out, err],
    env: { ...process.env, CODEX_DAEMON_DETACHED: "1" },
  });
  child.unref();

  // Wait up to 3s for the child to write its pidfile.
  let pid: number | null = null;
  for (let i = 0; i < 30; i++) {
    await sleep(100);
    if (existsSync(PID_FILE)) {
      const text = readFileSync(PID_FILE, "utf8").trim();
      const n = Number(text);
      if (n && processAlive(n)) { pid = n; break; }
    }
  }
  if (!pid) {
    console.error(`codex-daemon: child did not write pidfile (check log: ${LOG_FILE})`);
    process.exit(1);
  }
  console.log(`codex-daemon: started (pid ${pid})`);
  console.log(`codex-daemon: log ${LOG_FILE}`);
  console.log(`codex-daemon: stop with 'codex-daemon stop'`);
  process.exit(0);
}

async function startForeground(): Promise<void> {
  if (existsSync(PID_FILE)) {
    const pid = Number(readFileSync(PID_FILE, "utf8").trim());
    if (pid && processAlive(pid)) {
      console.error(`codex-daemon: already running (pid ${pid})`);
      process.exit(1);
    }
    unlinkSync(PID_FILE);
  }
  if (!existsSync(DAEMON_DIR)) mkdirSync(DAEMON_DIR, { recursive: true, mode: 0o700 });

  const manager = new CodexManager();
  const server = await startServer({ manager });
  writeFileSync(PID_FILE, `${process.pid}\n`);

  console.log(`codex-daemon: listening on ws://${server.host}:${server.port}`);
  console.log(`codex-daemon: token ${server.token}`);
  console.log(`codex-daemon: pidfile ${PID_FILE}`);

  const relayKey = readRelayKey();
  let relay: RelayClient | null = null;
  if (relayKey) {
    // Load or generate the E2EE identity so the relay client can
    // respond to e2ee.hello from browser sessions.
    const identity = loadOrCreateDaemonIdentity();
    relay = new RelayClient({ url: RELAY_WS_DEFAULT, apiKey: relayKey, manager, identity });
    relay.start();
    console.log(`codex-daemon: relay enabled (${RELAY_WS_DEFAULT})`);
    console.log(`codex-daemon: e2ee identity loaded`);
  } else {
    console.log("codex-daemon: relay disabled (run 'codex-daemon link' to pair)");
  }

  console.log("codex-daemon: stop with 'codex-daemon stop' or SIGINT");

  const shutdown = async (sig: NodeJS.Signals): Promise<void> => {
    console.log(`\ncodex-daemon: received ${sig}, shutting down...`);
    if (relay) await relay.stop();
    await server.close();
    if (existsSync(PID_FILE)) unlinkSync(PID_FILE);
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

async function startCmd(): Promise<void> {
  // Default: detach and return. Foreground mode for debug + for the
  // detached child re-exec (CODEX_DAEMON_DETACHED=1).
  const wantForeground = process.argv.includes("--foreground");
  const isDetachedChild = process.env.CODEX_DAEMON_DETACHED === "1";

  if (wantForeground || isDetachedChild) {
    await startForeground();
    return;
  }
  await startBackground();
}

function stopCmd(): void {
  if (!existsSync(PID_FILE)) {
    console.error("codex-daemon: not running (no pidfile)");
    process.exit(1);
  }
  const pid = Number(readFileSync(PID_FILE, "utf8").trim());
  if (!pid) {
    console.error("codex-daemon: invalid pidfile");
    unlinkSync(PID_FILE);
    process.exit(1);
  }
  try {
    process.kill(pid, "SIGTERM");
    console.log(`codex-daemon: SIGTERM sent to pid ${pid}`);
  } catch (err) {
    console.error(`codex-daemon: failed to signal ${pid}: ${(err as Error).message}`);
    unlinkSync(PID_FILE);
    process.exit(1);
  }
}

function statusCmd(): void {
  if (!existsSync(PID_FILE)) {
    console.log("codex-daemon: not running");
    process.exit(1);
  }
  const pid = Number(readFileSync(PID_FILE, "utf8").trim());
  if (!pid || !processAlive(pid)) {
    console.log(`codex-daemon: stale pidfile (pid ${pid})`);
    process.exit(1);
  }
  const token = readToken();
  const paired = readRelayKey() != null;
  console.log(`codex-daemon: running (pid ${pid})`);
  console.log(`codex-daemon: token ${token ?? "(missing)"}`);
  console.log(`codex-daemon: relay ${paired ? "paired" : "not paired"}`);
  console.log(`codex-daemon: log ${LOG_FILE}`);
}

/**
 * Stop daemon (best-effort, no exit). Used as the first step of uninstall.
 * Distinct from stopCmd() which is its own subcommand and exits.
 */
async function stopBestEffort(): Promise<void> {
  if (!existsSync(PID_FILE)) return;
  const pid = Number(readFileSync(PID_FILE, "utf8").trim());
  if (!pid) {
    try { unlinkSync(PID_FILE); } catch {}
    return;
  }
  if (!processAlive(pid)) {
    try { unlinkSync(PID_FILE); } catch {}
    return;
  }
  try {
    process.kill(pid, "SIGTERM");
  } catch {}
  // Wait up to 2s for the process to exit + remove its own pidfile.
  for (let i = 0; i < 20; i++) {
    if (!processAlive(pid)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  if (existsSync(PID_FILE)) {
    try { unlinkSync(PID_FILE); } catch {}
  }
}

/**
 * Uninstall: cleanup what `start`, `link`, and `codex mcp add` set up. Does
 * NOT touch ~/.codex/ or ~/.ldm/. Does NOT remove unrelated MCP servers.
 *
 * Default keeps ~/.codex-daemon/ (pairing key, e2ee identity) so the user
 * can reinstall + reuse pairing. --purge wipes that too. --dry-run prints
 * the plan without doing anything.
 *
 * The npm-package removal stays explicit: this command can't reliably
 * uninstall its own bin while running. The final summary tells the user
 * the exact next command (npm uninstall -g or ldm uninstall).
 */
async function uninstallCmd(): Promise<void> {
  const args = process.argv.slice(3);
  const isPurge = args.includes("--purge");
  const isDryRun = args.includes("--dry-run");

  console.log("codex-daemon uninstall:");
  console.log("");

  type Action =
    | { kind: "stop"; pid: number }
    | { kind: "stale-pidfile" }
    | { kind: "mcp-remove" }
    | { kind: "purge-daemon-dir" };

  const plan: Action[] = [];
  const skipped: string[] = [];

  // 1. Daemon process
  if (existsSync(PID_FILE)) {
    const pid = Number(readFileSync(PID_FILE, "utf8").trim());
    if (pid && processAlive(pid)) {
      plan.push({ kind: "stop", pid });
    } else {
      plan.push({ kind: "stale-pidfile" });
    }
  } else {
    skipped.push("daemon: not running");
  }

  // 2. Codex MCP entry
  const mcpListed = isMcpRegistered();
  if (mcpListed) {
    plan.push({ kind: "mcp-remove" });
  } else {
    skipped.push(`MCP entry: not present in ~/.codex/config.toml`);
  }

  // 3. State directory (only with --purge)
  if (isPurge) {
    if (existsSync(DAEMON_DIR)) {
      plan.push({ kind: "purge-daemon-dir" });
    } else {
      skipped.push(`--purge: ${DAEMON_DIR} already gone`);
    }
  }

  if (plan.length === 0) {
    if (skipped.length > 0) {
      for (const s of skipped) console.log(`  - ${s}`);
      console.log("");
    }
    console.log("Nothing to do.");
    if (!isPurge) {
      console.log("");
      console.log(`(state in ${DAEMON_DIR} kept; pass --purge to remove)`);
    }
    console.log("");
    console.log("To remove the npm package itself:");
    console.log("  ldm uninstall wip-codex-remote-control");
    console.log("  # or:  npm uninstall -g wip-codex-remote-control");
    return;
  }

  console.log("Will:");
  for (const a of plan) {
    switch (a.kind) {
      case "stop":
        console.log(`  - stop running daemon (pid ${a.pid})`);
        break;
      case "stale-pidfile":
        console.log(`  - remove stale pidfile ${PID_FILE}`);
        break;
      case "mcp-remove":
        console.log(`  - remove Codex MCP entry: codex mcp remove wip-codex-remote-control`);
        break;
      case "purge-daemon-dir":
        console.log(`  - (--purge) remove ${DAEMON_DIR} (relay key, E2EE key, pidfile, log)`);
        break;
    }
  }
  for (const s of skipped) console.log(`  - skipped: ${s}`);
  console.log("");
  console.log("Will NOT touch ~/.codex/ or ~/.ldm/. Will NOT remove unrelated MCP servers.");
  console.log("");

  if (isDryRun) {
    console.log("(dry run; no changes made)");
    console.log("");
    console.log("Re-run without --dry-run to apply.");
    return;
  }

  // Execute
  for (const a of plan) {
    switch (a.kind) {
      case "stop":
        console.log(`stopping daemon (pid ${a.pid})...`);
        await stopBestEffort();
        console.log("  done.");
        break;
      case "stale-pidfile":
        try { unlinkSync(PID_FILE); console.log(`removed ${PID_FILE}`); } catch (err) {
          console.error(`  failed: ${(err as Error).message}`);
        }
        break;
      case "mcp-remove":
        await runCodexMcpRemove();
        break;
      case "purge-daemon-dir":
        try {
          rmSync(DAEMON_DIR, { recursive: true, force: true });
          console.log(`removed ${DAEMON_DIR}`);
        } catch (err) {
          console.error(`  failed to remove ${DAEMON_DIR}: ${(err as Error).message}`);
        }
        break;
    }
  }

  console.log("");
  if (!isPurge && existsSync(DAEMON_DIR)) {
    console.log(`(state in ${DAEMON_DIR} kept; pass --purge to remove)`);
  }
  console.log("To remove the npm package itself:");
  console.log("  ldm uninstall wip-codex-remote-control");
  console.log("  # or:  npm uninstall -g wip-codex-remote-control");
}

function isMcpRegistered(): boolean {
  // Cheap parse: look for the section header in ~/.codex/config.toml.
  // Avoids pulling a TOML lib into the daemon binary.
  const cfg = process.env.HOME ? process.env.HOME + "/.codex/config.toml" : null;
  if (!cfg || !existsSync(cfg)) return false;
  try {
    const text = readFileSync(cfg, "utf8");
    return /\[mcp_servers\.wip-codex-remote-control\]/.test(text)
      || /\[mcp_servers\."wip-codex-remote-control"\]/.test(text);
  } catch {
    return false;
  }
}

async function runCodexMcpRemove(): Promise<void> {
  console.log(`removing Codex MCP entry...`);
  const result = spawnSync("codex", ["mcp", "remove", "wip-codex-remote-control"], {
    stdio: "inherit",
  });
  if (result.error) {
    console.error(`  failed to spawn codex: ${result.error.message}`);
    console.error(`  manual cleanup: edit ~/.codex/config.toml and remove the [mcp_servers.wip-codex-remote-control] section.`);
    return;
  }
  if (result.status !== 0) {
    console.error(`  codex mcp remove exited ${result.status}.`);
    console.error(`  if 'codex mcp remove' is not supported, manually edit ~/.codex/config.toml and remove the [mcp_servers.wip-codex-remote-control] section.`);
    return;
  }
  console.log("  done.");
}

function usage(): void {
  console.error("usage: codex-daemon <command>");
  console.error("");
  console.error("  version                print installed package version (also: --version, -v)");
  console.error("  start                  start daemon in background, return cleanly");
  console.error("  start --foreground     keep daemon attached to terminal (debug)");
  console.error("  stop                   stop the running daemon");
  console.error("  status                 show running pid, token, relay state, log path");
  console.error("  link                   pair daemon with a phone (one-time)");
  console.error("  uninstall              stop daemon, remove Codex MCP entry; keep ~/.codex-daemon/");
  console.error("  uninstall --purge      same + remove ~/.codex-daemon/ (pairing key, e2ee key, log)");
  console.error("  uninstall --dry-run    preview what uninstall would do; no changes");
  console.error("");
  console.error("  After uninstall, remove the npm package:");
  console.error("    ldm uninstall wip-codex-remote-control");
  console.error("    (or: npm uninstall -g wip-codex-remote-control)");
}

const cmd = process.argv[2];
switch (cmd) {
  case "version":
  case "--version":
  case "-v":
    versionCmd();
    break;
  case "start":
    startCmd().catch((err: unknown) => {
      console.error("codex-daemon: failed to start:", err);
      process.exit(1);
    });
    break;
  case "stop":
    stopCmd();
    break;
  case "status":
    statusCmd();
    break;
  case "uninstall":
    uninstallCmd().catch((err: unknown) => {
      console.error("codex-daemon: uninstall failed:", err);
      process.exit(1);
    });
    break;
  case "link":
    linkCmd().catch((err: unknown) => {
      console.error("codex-daemon: link failed:", err);
      process.exit(1);
    });
    break;
  case undefined:
    usage();
    process.exit(1);
    break;
  case "help":
  case "--help":
  case "-h":
    usage();
    process.exit(0);
    break;
  default:
    console.error(`codex-daemon: unknown command "${cmd}"`);
    usage();
    process.exit(1);
}
