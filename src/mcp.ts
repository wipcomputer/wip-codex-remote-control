#!/usr/bin/env node
// MCP server wrapper for Codex Remote Control. Exposes the daemon's
// ops as Codex MCP tools.
// Run via:  codex mcp add wip-codex-remote-control -- codex-daemon-mcp
// Or for dev:  codex mcp add wip-codex-remote-control-dev -- tsx /path/to/src/mcp.ts

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { listThreads } from "./names.js";
import {
  authUrl,
  displayThreadName,
  selectRemoteControlEntry,
} from "./remote-control-link.js";

const SERVER_NAME = "wip-codex-remote-control";
const SERVER_VERSION = "0.0.1";

const AUTH_ORIGIN = process.env.CODEX_REMOTE_CONTROL_ORIGIN ?? "https://wip.computer";

const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

server.registerTool(
  "remote_control",
  {
    title: "Open remote control",
    description:
      "Use when the user says start remote control, open remote control, or control " +
      "this session from my phone. Generates a one-time auth URL for the current " +
      "Codex session via wip.computer.",
    inputSchema: {
      sessionId: z
        .string()
        .optional()
        .describe(
          "Optional Codex thread id or thread_name to remote-control. Defaults to " +
            "the current Codex thread from CODEX_THREAD_ID.",
        ),
    },
  },
  async ({ sessionId }) => {
    const all = listThreads();
    const currentThreadId = process.env.CODEX_THREAD_ID;
    if (!sessionId && !currentThreadId) {
      return {
        content: [
          {
            type: "text",
            text:
              "Codex did not expose the active session id to this MCP server. " +
              "Remote Control will not guess from recent sessions because that can " +
              "open the wrong thread. Invoke this tool with an explicit sessionId, " +
              "or rename the current Codex session to a unique title and invoke this " +
              "tool with that exact title. Update Codex so MCP servers receive " +
              "CODEX_THREAD_ID for the current session to use the default flow.",
          },
        ],
        isError: true,
      };
    }
    const entry = selectRemoteControlEntry(all, { sessionId, currentThreadId });
    if (!entry) {
      return {
        content: [
          {
            type: "text",
            text: `No Codex session matched "${sessionId ?? ""}".`,
          },
        ],
        isError: true,
      };
    }
    const title = displayThreadName(entry);
    return {
      content: [
        {
          type: "text",
          text:
            `Open this URL to drive this Codex session remotely:\n` +
            `${authUrl(AUTH_ORIGIN, entry.id)}\n\n` +
            `Thread: ${title}\n` +
            `Thread id: ${entry.id}\n` +
            `Last updated: ${entry.updated_at ?? "unknown"}\n\n` +
            "First-time setup: if the daemon is not yet paired with the user's " +
            "phone, run `codex-daemon link` in a separate terminal and follow " +
            "the on-screen instructions (it prints a 6-char code + a /pair URL " +
            "for the phone). After pairing, this URL works from any device the " +
            "user is signed in on.\n\n" +
            "The page attaches to this thread through the active Codex TUI App Server. This URL " +
            "only controls the Codex session named above. End-to-end encrypted " +
            "between the browser and the daemon ... the wip.computer relay only sees ciphertext.",
        },
      ],
    };
  },
);

server.registerTool(
  "list_sessions",
  {
    title: "List Codex sessions",
    description:
      "List Codex sessions from ~/.codex/session_index.jsonl with id, thread_name, and updated_at. " +
      "Most recent first.",
    inputSchema: {
      limit: z.number().int().positive().max(200).optional().describe("Max entries to return."),
    },
  },
  async ({ limit }) => {
    const all = listThreads()
      .slice()
      .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""));
    const trimmed = limit ? all.slice(0, limit) : all;
    if (trimmed.length === 0) {
      return { content: [{ type: "text", text: "No Codex sessions found." }] };
    }
    const lines = trimmed.map(
      (e) => `${e.updated_at ?? "??"}  ${e.id}  ${e.thread_name ?? "(unnamed)"}`,
    );
    return { content: [{ type: "text", text: lines.join("\n") }] };
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
