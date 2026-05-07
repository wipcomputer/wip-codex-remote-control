// Release-shape guard. Ensures the built dist/cli.js carries the
// daemonize logic that the install spec promises ("codex-daemon start
// returns cleanly; the daemon keeps running"). Catches the alpha.5
// regression: src/cli.ts had the fix, but a stale dist/ shipped to
// npm without it because dist/ is gitignored and no prepack hook
// rebuilt before publish.
//
// Run with:  node test/release-shape.test.mjs
// Hooked into `npm test` via package.json (after gates).

import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const distCli = readFileSync(join(__dirname, "..", "dist", "cli.js"), "utf8");
const repoRoot = join(__dirname, "..");
const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
const rootSkill = readFileSync(join(repoRoot, "SKILL.md"), "utf8");
const codexSkill = readFileSync(
  join(repoRoot, "skills", "wip-codex-remote-control", "SKILL.md"),
  "utf8",
);
const postinstallScript = readFileSync(join(repoRoot, "scripts", "register-codex-mcp.mjs"), "utf8");

const REQUIRED_SYMBOLS = [
  // Background-mode entry that re-spawns detached + --foreground.
  "startBackground",
  // Foreground-mode entry the detached child runs.
  "startForeground",
  // The CLI must understand --foreground so the detached child
  // re-enters foreground mode.
  "--foreground",
  // The detached spawn must use detached:true so the parent can exit.
  "detached: true",
  // child.unref() releases the parent's wait so it can return cleanly.
  ".unref()",
  // Env marker the parent sets on the detached child re-exec.
  "CODEX_DAEMON_DETACHED",
  // Version flag (alpha.5+). Used by the install-spec verify recipe.
  "readPackageVersion",
];

const failures = [];
for (const sym of REQUIRED_SYMBOLS) {
  if (!distCli.includes(sym)) {
    failures.push(sym);
  }
}

if (failures.length > 0) {
  console.error("RELEASE SHAPE FAIL: dist/cli.js is missing required symbols:");
  for (const sym of failures) {
    console.error(`  - ${sym}`);
  }
  console.error("");
  console.error("This usually means dist/ is stale relative to src/cli.ts.");
  console.error("Run `npm run build` (or `npm run prepack`) and try again.");
  process.exit(1);
}

console.log(`release-shape: dist/cli.js carries all ${REQUIRED_SYMBOLS.length} required symbols`);

const packageFailures = [];
for (const requiredFile of ["skills", "scripts/register-codex-mcp.mjs"]) {
  if (!pkg.files?.includes(requiredFile)) packageFailures.push(`package.json files missing ${requiredFile}`);
}
if (pkg.scripts?.postinstall !== "node scripts/register-codex-mcp.mjs") {
  packageFailures.push("package.json postinstall does not register Codex MCP");
}
if (!existsSync(join(repoRoot, "scripts", "register-codex-mcp.mjs"))) {
  packageFailures.push("Codex MCP postinstall script is missing");
}
for (const phrase of ["start remote control", "open remote control", "control this session from my phone"]) {
  if (!rootSkill.includes(phrase)) packageFailures.push(`root SKILL.md missing trigger phrase: ${phrase}`);
  if (!codexSkill.includes(phrase)) packageFailures.push(`Codex skill missing trigger phrase: ${phrase}`);
}
if (rootSkill.includes("type `/remote-control`") || rootSkill.includes("typing `/remote-control`")) {
  packageFailures.push("SKILL.md still instructs users to type /remote-control");
}
if (codexSkill.includes("type `/remote-control`") || codexSkill.includes("typing `/remote-control`")) {
  packageFailures.push("Codex skill still instructs users to type /remote-control");
}
if (!postinstallScript.includes("\"mcp\", \"get\"") || !postinstallScript.includes("codexMcpRemove") || !postinstallScript.includes("process.exit(1)") || !postinstallScript.includes(".codex")) {
  packageFailures.push("postinstall script does not contain Codex skill and MCP registration logic");
}

if (packageFailures.length > 0) {
  console.error("RELEASE SHAPE FAIL: package is missing Codex natural-language install shape:");
  for (const failure of packageFailures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}

console.log("release-shape: package ships Codex skill trigger and MCP registration script");
