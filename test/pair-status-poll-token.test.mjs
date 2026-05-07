import { readFileSync } from "node:fs";

const relayCli = readFileSync("src/relay-cli.ts", "utf8");

function assertContains(needle, label) {
  if (!relayCli.includes(needle)) {
    throw new Error(`${label} missing expected text: ${needle}`);
  }
}

assertContains("pair_poll_token: string;", "pair-init response includes poll token");
assertContains("with Authorization: Bearer {pair_poll_token}", "pairing flow documents bearer poll token");
assertContains("headers: Record<string, string> = {}", "getJson accepts headers");
assertContains("const res = await fetch(url, { headers });", "getJson passes headers to fetch");
assertContains("{ Authorization: `Bearer ${init.pair_poll_token}` }", "pair-status sends poll token bearer");

console.log("pair-status poll token daemon checks passed");
