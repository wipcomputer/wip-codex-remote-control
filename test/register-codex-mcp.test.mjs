import { chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { spawnSync } from "node:child_process";

const SERVER_NAME = "wip-codex-remote-control";
const SERVER_COMMAND = "codex-daemon-mcp";
const scriptPath = join(process.cwd(), "scripts", "register-codex-mcp.mjs");

let passed = 0;
let failed = 0;

function ok(label, condition, detail = "") {
  if (condition) {
    console.log(`  PASS  ${label}`);
    passed++;
  } else {
    console.error(`  FAIL  ${label}${detail ? `\n        ${detail}` : ""}`);
    failed++;
  }
}

function readJSON(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function makeFakeCodex(root, initial = {}) {
  const binDir = join(root, "bin");
  mkdirSync(binDir, { recursive: true });
  const statePath = join(root, "state.json");
  writeFileSync(statePath, JSON.stringify({ calls: [], ...initial }, null, 2));
  const codexPath = join(binDir, "codex");
  writeFileSync(codexPath, `#!/usr/bin/env node
const fs = require("node:fs");
const path = process.env.FAKE_CODEX_STATE;
const state = JSON.parse(fs.readFileSync(path, "utf8"));
state.calls ||= [];
const args = process.argv.slice(2);
state.calls.push(args);
function save() { fs.writeFileSync(path, JSON.stringify(state, null, 2)); }
if (args[0] !== "mcp") {
  console.error("unsupported");
  save();
  process.exit(2);
}
if (args[1] === "get") {
  const entry = state.entry;
  save();
  if (!entry) {
    console.error("Error: No MCP server named '" + args[2] + "' found.");
    process.exit(1);
  }
  console.log(args[2]);
  console.log("  enabled: true");
  console.log("  transport: stdio");
  console.log("  command: " + entry.command);
  console.log("  args: " + (entry.args && entry.args.length ? entry.args.join(" ") : "-"));
  console.log("  cwd: -");
  console.log("  env: -");
  process.exit(0);
}
if (args[1] === "remove") {
  delete state.entry;
  save();
  process.exit(0);
}
if (args[1] === "add") {
  if (state.failAdd) {
    save();
    console.error("fake add failure");
    process.exit(42);
  }
  const marker = args.indexOf("--");
  state.entry = { command: args[marker + 1], args: args.slice(marker + 2) };
  save();
  process.exit(0);
}
console.error("unsupported mcp command");
save();
process.exit(2);
`);
  chmodSync(codexPath, 0o755);
  return { binDir, statePath };
}

function runPostinstall({ fakeCodex, state = {}, env = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), "codex-remote-control-postinstall-"));
  const home = join(root, "home");
  const codexHome = env.CODEX_HOME ?? join(root, "codex-home");
  mkdirSync(home, { recursive: true });

  let binDir = join(root, "empty-bin");
  let statePath = "";
  mkdirSync(binDir, { recursive: true });
  if (fakeCodex) {
    const fake = makeFakeCodex(root, state);
    binDir = fake.binDir;
    statePath = fake.statePath;
  }
  const pathValue = fakeCodex
    ? binDir + delimiter + dirname(process.execPath)
    : binDir;

  const result = spawnSync(process.execPath, [scriptPath], {
    encoding: "utf8",
    env: {
      PATH: pathValue,
      HOME: home,
      CODEX_HOME: codexHome,
      npm_config_global: "true",
      FAKE_CODEX_STATE: statePath,
      ...env,
    },
  });

  return {
    root,
    codexHome,
    result,
    statePath,
    skillPath: join(codexHome, "skills", SERVER_NAME, "SKILL.md"),
  };
}

console.log("Codex Remote Control: postinstall registration test");

{
  const { result, statePath, skillPath } = runPostinstall({ fakeCodex: true });
  const state = readJSON(statePath);
  ok("global install copies the Codex skill", existsSync(skillPath));
  ok("global install registers direct MCP command", state.entry?.command === SERVER_COMMAND, JSON.stringify(state.entry));
  ok("global install registers no MCP args", Array.isArray(state.entry?.args) && state.entry.args.length === 0, JSON.stringify(state.entry));
  ok("registration exits 0", result.status === 0, result.stderr);
}

{
  const { result, statePath, skillPath } = runPostinstall({
    fakeCodex: true,
    state: { entry: { command: SERVER_COMMAND, args: [] } },
  });
  const state = readJSON(statePath);
  const added = state.calls.some((call) => call[0] === "mcp" && call[1] === "add");
  const removed = state.calls.some((call) => call[0] === "mcp" && call[1] === "remove");
  ok("healthy existing MCP exits 0", result.status === 0, result.stderr);
  ok("healthy existing MCP is not re-added", !added, JSON.stringify(state.calls));
  ok("healthy existing MCP is not removed", !removed, JSON.stringify(state.calls));
  ok("healthy existing MCP still copies skill", existsSync(skillPath));
}

{
  const { result, statePath } = runPostinstall({
    fakeCodex: true,
    state: { entry: { command: "npx", args: ["codex-daemon-mcp"] } },
  });
  const state = readJSON(statePath);
  const removed = state.calls.some((call) => call[0] === "mcp" && call[1] === "remove");
  const added = state.calls.some((call) => call[0] === "mcp" && call[1] === "add");
  ok("drifted MCP exits 0 after repair", result.status === 0, result.stderr);
  ok("drifted MCP is removed", removed, JSON.stringify(state.calls));
  ok("drifted MCP is re-added", added, JSON.stringify(state.calls));
  ok("drifted MCP final command is direct", state.entry?.command === SERVER_COMMAND, JSON.stringify(state.entry));
  ok("drifted MCP final args are empty", Array.isArray(state.entry?.args) && state.entry.args.length === 0, JSON.stringify(state.entry));
}

{
  const { result, skillPath } = runPostinstall({ fakeCodex: true, state: { failAdd: true } });
  ok("add failure exits nonzero", result.status !== 0, result.stderr);
  ok("add failure does not copy misleading skill", !existsSync(skillPath));
}

{
  const { result, skillPath } = runPostinstall({ fakeCodex: false });
  ok("missing Codex exits 0", result.status === 0, result.stderr);
  ok("missing Codex does not copy misleading skill", !existsSync(skillPath));
}

{
  const root = mkdtempSync(join(tmpdir(), "codex-remote-control-skill-fail-"));
  const codexHomeFile = join(root, "codex-home-file");
  writeFileSync(codexHomeFile, "not a directory");
  const { result } = runPostinstall({
    fakeCodex: true,
    env: { CODEX_HOME: codexHomeFile },
  });
  ok("skill copy failure exits nonzero", result.status !== 0, result.stderr);
}

if (failed > 0) {
  console.error(`postinstall tests failed: ${failed}`);
  process.exit(1);
}

console.log(`postinstall tests passed: ${passed}`);
