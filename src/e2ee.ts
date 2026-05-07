// E2EE for codex-daemon ↔ Kaleidoscope phone via the wip.computer relay.
//
// Protocol:
//
//   - Daemon owns a long-lived ECDH P-256 identity keypair, persisted at
//     ~/.codex-daemon/e2ee-key.json (chmod 600). The public key is
//     registered against the user's handle at pair time.
//   - Each browser session creates a fresh ephemeral ECDH P-256 keypair
//     and sends its public key in e2ee.hello.
//   - The daemon derives a per-session shared secret via ECDH, runs it
//     through HKDF-SHA-256 to produce two AES-256-GCM keys (one for each
//     direction, so a leak of one doesn't compromise the other).
//   - Frames are AES-GCM with a 12-byte random nonce. Authenticated data
//     binds session id + sender + seq to prevent cross-session replay
//     and message reordering.
//
// Shape: this module is transport-agnostic. The relay-client wires it
// up to the WS layer.

import {
  generateKeyPairSync,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  hkdfSync,
  randomBytes,
  createCipheriv,
  createDecipheriv,
  type KeyObject,
  type JsonWebKey as NodeJsonWebKey,
} from "node:crypto";
import { readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync } from "node:fs";
import { dirname } from "node:path";

import { DAEMON_DIR } from "./paths.js";
import { join } from "node:path";

export const E2EE_KEY_FILE = join(DAEMON_DIR, "e2ee-key.json");

export const SUPPORTED_CRYPTO_VERSIONS = ["e2ee-v1"] as const;
export type CryptoVersion = (typeof SUPPORTED_CRYPTO_VERSIONS)[number];

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const AES_KEY_BYTES = 32;
const HKDF_HASH = "sha256";

interface StoredKey {
  version: 1;
  algorithm: "ECDH-P256";
  private_jwk: object;
  public_jwk: object;
  public_key_spki_b64url: string;
  created_at: string;
}

export interface DaemonIdentity {
  privateKey: KeyObject;
  publicKey: KeyObject;
  publicKeySpkiB64url: string;
}

function b64url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString("base64url");
}

function fromB64url(s: string): Buffer {
  return Buffer.from(s, "base64url");
}

export function loadOrCreateDaemonIdentity(): DaemonIdentity {
  if (!existsSync(DAEMON_DIR)) {
    mkdirSync(DAEMON_DIR, { recursive: true, mode: 0o700 });
  }
  if (existsSync(E2EE_KEY_FILE)) {
    const raw = readFileSync(E2EE_KEY_FILE, "utf8");
    const stored = JSON.parse(raw) as StoredKey;
    if (stored.version !== 1 || stored.algorithm !== "ECDH-P256") {
      throw new Error("unsupported daemon E2EE key format at " + E2EE_KEY_FILE);
    }
    const privateKey = createPrivateKey({ key: stored.private_jwk as NodeJsonWebKey, format: "jwk" });
    const publicKey = createPublicKey({ key: stored.public_jwk as NodeJsonWebKey, format: "jwk" });
    return {
      privateKey,
      publicKey,
      publicKeySpkiB64url: stored.public_key_spki_b64url,
    };
  }

  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const privateJwk = privateKey.export({ format: "jwk" });
  const publicJwk = publicKey.export({ format: "jwk" });
  const spkiDer = publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const publicKeySpkiB64url = b64url(spkiDer);

  const stored: StoredKey = {
    version: 1,
    algorithm: "ECDH-P256",
    private_jwk: privateJwk,
    public_jwk: publicJwk,
    public_key_spki_b64url: publicKeySpkiB64url,
    created_at: new Date().toISOString(),
  };
  if (!existsSync(dirname(E2EE_KEY_FILE))) {
    mkdirSync(dirname(E2EE_KEY_FILE), { recursive: true, mode: 0o700 });
  }
  writeFileSync(E2EE_KEY_FILE, JSON.stringify(stored, null, 2) + "\n");
  chmodSync(E2EE_KEY_FILE, 0o600);
  return { privateKey, publicKey, publicKeySpkiB64url };
}

/**
 * Derive a per-session pair of AES-256-GCM keys from an ECDH shared
 * secret. We split into two keys so daemon -> web and web -> daemon
 * never share key material; an attacker who recovers one direction's
 * key can't decrypt the other.
 *
 * @param sharedSecret  raw ECDH output (32 bytes for P-256)
 * @param sessionId     opaque session id (same on both sides)
 * @returns { keyDaemonToWeb, keyWebToDaemon } as 32-byte Buffers
 */
export function deriveSessionKeys(sharedSecret: Buffer, sessionId: string): {
  keyDaemonToWeb: Buffer;
  keyWebToDaemon: Buffer;
} {
  const salt = Buffer.from("codex-remote-control/e2ee-v1", "utf8");
  const infoBase = Buffer.concat([Buffer.from("crc/e2ee-v1/", "utf8"), Buffer.from(sessionId, "utf8")]);
  const keyDaemonToWeb = Buffer.from(
    hkdfSync(HKDF_HASH, sharedSecret, salt, Buffer.concat([infoBase, Buffer.from("|d2w", "utf8")]), AES_KEY_BYTES),
  );
  const keyWebToDaemon = Buffer.from(
    hkdfSync(HKDF_HASH, sharedSecret, salt, Buffer.concat([infoBase, Buffer.from("|w2d", "utf8")]), AES_KEY_BYTES),
  );
  return { keyDaemonToWeb, keyWebToDaemon };
}

export function ecdhSharedSecret(daemonPrivateKey: KeyObject, browserPublicKeySpkiB64url: string): Buffer {
  const browserPublicKey = createPublicKey({
    key: fromB64url(browserPublicKeySpkiB64url),
    format: "der",
    type: "spki",
  });
  return Buffer.from(diffieHellman({ privateKey: daemonPrivateKey, publicKey: browserPublicKey }));
}

export interface E2EEFrame {
  type: "e2ee.frame";
  version: 1;
  session: string;
  sender: "daemon" | "web";
  seq: number;
  nonce: string;
  ciphertext: string;
}

function aad(session: string, sender: "daemon" | "web", seq: number): Buffer {
  return Buffer.from(`${session}|${sender}|${seq}`, "utf8");
}

export function encryptFrame(
  key: Buffer,
  payload: object,
  session: string,
  sender: "daemon" | "web",
  seq: number,
): E2EEFrame {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aad(session, sender, seq));
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const enc = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    type: "e2ee.frame",
    version: 1,
    session,
    sender,
    seq,
    nonce: b64url(nonce),
    ciphertext: b64url(Buffer.concat([enc, tag])),
  };
}

export function decryptFrame(key: Buffer, frame: E2EEFrame, expectedSender: "daemon" | "web"): object {
  if (frame.sender !== expectedSender) {
    throw new Error(`e2ee.frame sender mismatch: got ${frame.sender}, expected ${expectedSender}`);
  }
  const nonce = fromB64url(frame.nonce);
  if (nonce.length !== NONCE_BYTES) {
    throw new Error("e2ee.frame nonce wrong size");
  }
  const blob = fromB64url(frame.ciphertext);
  if (blob.length < TAG_BYTES) {
    throw new Error("e2ee.frame ciphertext too short");
  }
  const enc = blob.subarray(0, blob.length - TAG_BYTES);
  const tag = blob.subarray(blob.length - TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAuthTag(tag);
  decipher.setAAD(aad(frame.session, frame.sender, frame.seq));
  const dec = Buffer.concat([decipher.update(enc), decipher.final()]);
  return JSON.parse(dec.toString("utf8"));
}
