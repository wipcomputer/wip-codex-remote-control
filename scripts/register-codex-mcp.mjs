#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SERVER_NAME = "wip-codex-remote-control";
const SERVER_COMMAND = "codex-daemon-mcp";
const __dirname = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = join(__dirname, "..");
const SKILL_SOURCE = join(PACKAGE_ROOT, "skills", SERVER_NAME, "SKILL.md");

function isGlobalInstall() {
  return process.env.npm_config_global === "true"
    || process.env.npm_config_location === "global";
}

function runCodex(args) {
  return spawnSync("codex", args, { encoding: "utf8" });
}

function resultDetail(result) {
  return (result.stderr || result.stdout || result.error?.message || "").trim();
}

function fail(message, result) {
  const detail = result ? resultDetail(result) : "";
  console.error(`codex-remote-control: ${message}${detail ? `\n${detail}` : ""}`);
  process.exit(1);
}

function codexMcpGet() {
  return runCodex(["mcp", "get", SERVER_NAME]);
}

function codexMcpAdd() {
  return runCodex(["mcp", "add", SERVER_NAME, "--", SERVER_COMMAND]);
}

function codexMcpRemove() {
  return runCodex(["mcp", "remove", SERVER_NAME]);
}

function installCodexSkill() {
  const home = process.env.HOME;
  if (!home) {
    throw new Error("HOME is not set.");
  }

  const codexHome = process.env.CODEX_HOME || join(home, ".codex");
  const skillDir = join(codexHome, "skills", SERVER_NAME);
  mkdirSync(skillDir, { recursive: true });
  copyFileSync(SKILL_SOURCE, join(skillDir, "SKILL.md"));
  console.log(`codex-remote-control: installed Codex skill ${SERVER_NAME}.`);
}

function parseMcpGet(text) {
  const out = { command: "", args: "" };
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    const command = /^command:\s*(.+)$/.exec(trimmed);
    if (command) out.command = command[1].trim();
    const args = /^args:\s*(.*)$/.exec(trimmed);
    if (args) out.args = args[1].trim();
  }
  return out;
}

function isExpectedMcpRegistration(text) {
  const parsed = parseMcpGet(text);
  return parsed.command === SERVER_COMMAND && (parsed.args === "-" || parsed.args === "");
}

function ensureCodexMcpRegistration() {
  const current = codexMcpGet();
  if (current.error?.code === "ENOENT") {
    console.warn("codex-remote-control: Codex CLI not found. Skipping Codex MCP registration.");
    return false;
  }

  if (current.status === 0) {
    if (isExpectedMcpRegistration(current.stdout)) {
      return true;
    }

    const removed = codexMcpRemove();
    if (removed.status !== 0) {
      fail(`could not remove drifted Codex MCP server ${SERVER_NAME}.`, removed);
    }
  }

  const added = codexMcpAdd();
  if (added.status !== 0) {
    fail(`could not register Codex MCP server ${SERVER_NAME}.`, added);
  }

  const verified = codexMcpGet();
  if (verified.status !== 0 || !isExpectedMcpRegistration(verified.stdout)) {
    fail(`could not verify Codex MCP server ${SERVER_NAME} after registration.`, verified);
  }

  console.log(`codex-remote-control: registered Codex MCP server ${SERVER_NAME}.`);
  return true;
}

if (!isGlobalInstall()) {
  process.exit(0);
}

const codexPresent = ensureCodexMcpRegistration();
if (!codexPresent) {
  process.exit(0);
}

try {
  installCodexSkill();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  fail(`could not install Codex skill. ${message}`);
}
