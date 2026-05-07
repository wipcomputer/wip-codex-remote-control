// Pairing flow: `codex-daemon link`.
//
// 1. POST /api/codex-relay/pair-init  -> { code, pairing_id, pair_poll_token, web_url, expires_at }
// 2. Print code + URL. Tell user to sign in on wip.computer and enter code.
// 3. Poll  GET /api/codex-relay/pair-status/{pairing_id}  every 2s
//    with Authorization: Bearer {pair_poll_token}
//    -> { status: "pending" | "completed" | "expired", api_key?, handle? }
// 4. On completed, save api_key to ~/.codex-daemon/relay-key (chmod 600).

import { writeFileSync, mkdirSync, existsSync, chmodSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { DAEMON_DIR, RELAY_KEY_FILE, RELAY_HTTP_DEFAULT } from "./paths.js";
import { loadOrCreateDaemonIdentity, SUPPORTED_CRYPTO_VERSIONS } from "./e2ee.js";

interface PairInitResponse {
  code: string;
  pairing_id: string;
  pair_poll_token: string;
  web_url: string;
  expires_at: string;
}

interface PairStatusResponse {
  status: "pending" | "completed" | "expired";
  api_key?: string;
  handle?: string;
}

const POLL_INTERVAL_MS = 2_000;
const POLL_TIMEOUT_MS = 5 * 60 * 1_000;

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`POST ${url} -> ${res.status} ${res.statusText}`);
  }
  return (await res.json()) as T;
}

async function getJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`GET ${url} -> ${res.status} ${res.statusText}`);
  }
  return (await res.json()) as T;
}

export async function linkCmd(): Promise<void> {
  const base = RELAY_HTTP_DEFAULT;
  console.log(`codex-daemon: pairing against ${base}`);

  // Load or generate the daemon's E2EE identity keypair before pairing.
  // The pubkey ships in pair-init so the relay can register it against
  // the user's handle on pair-complete (Phase 2.5).
  const identity = loadOrCreateDaemonIdentity();
  console.log(`codex-daemon: e2ee identity ready (P-256 SPKI ${identity.publicKeySpkiB64url.length} chars)`);

  const init = await postJson<PairInitResponse>(`${base}/api/codex-relay/pair-init`, {
    hostname: process.env.HOSTNAME ?? "unknown",
    platform: process.platform,
    arch: process.arch,
    daemon_public_key: identity.publicKeySpkiB64url,
    crypto_versions: [...SUPPORTED_CRYPTO_VERSIONS],
  });

  console.log("");
  console.log(`  code:     ${init.code}`);
  console.log(`  open:     ${init.web_url}`);
  console.log(`  expires:  ${init.expires_at}`);
  console.log("");
  console.log("Sign in on wip.computer with your passkey, then enter the code above.");
  console.log("Waiting...");

  const startedAt = Date.now();
  while (Date.now() - startedAt < POLL_TIMEOUT_MS) {
    await sleep(POLL_INTERVAL_MS);
    let status: PairStatusResponse;
    try {
      status = await getJson<PairStatusResponse>(
        `${base}/api/codex-relay/pair-status/${encodeURIComponent(init.pairing_id)}`,
        { Authorization: `Bearer ${init.pair_poll_token}` },
      );
    } catch (err) {
      console.error(`codex-daemon: pair-status request failed: ${(err as Error).message}`);
      continue;
    }
    if (status.status === "expired") {
      console.error("codex-daemon: pairing code expired. Run 'codex-daemon link' again.");
      process.exit(1);
    }
    if (status.status === "completed") {
      if (!status.api_key) {
        console.error("codex-daemon: server returned completed without api_key.");
        process.exit(1);
      }
      if (!existsSync(DAEMON_DIR)) {
        mkdirSync(DAEMON_DIR, { recursive: true, mode: 0o700 });
      }
      writeFileSync(RELAY_KEY_FILE, status.api_key + "\n");
      chmodSync(RELAY_KEY_FILE, 0o600);
      console.log("");
      console.log(`codex-daemon: paired as ${status.handle ?? "(unknown handle)"}`);
      console.log(`codex-daemon: relay key saved to ${RELAY_KEY_FILE}`);
      console.log("codex-daemon: run 'codex-daemon start' to bring the daemon online.");
      return;
    }
    // status === "pending": keep polling
  }
  console.error("codex-daemon: pairing timed out (5 min). Run 'codex-daemon link' again.");
  process.exit(1);
}
