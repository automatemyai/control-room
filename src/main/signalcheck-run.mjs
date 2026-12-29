// The Claude Code signals check, the run itself (SPEC "Self-check", Claude Code signals). A child process of main
// (src/main/signalcheck.js: 3-minute cap, one at a time), so the UI never waits on it. Prints one JSON line of facts
// (lib/signalcheck.js combine reads them); nothing it reads is printed beyond field names, words and exit codes.
//   1. Four throwaway INTERACTIVE claude sessions in a private tmux server (`tmux -L cr-selfcheck`, killed after),
//      each against its own local mock API (selfcheck-mock.mjs) and its own temp events file: plan, r429, r529, r402.
//   2. The live events log's newest Stop / PostCompact / UserPromptSubmit / StopFailure field shapes (read only).
//   3. The project's self-tests (config selfTests, each run with --self-test): exit codes, last 5 lines.
//   4. ~/.claude/settings.json runs cr-hook.mjs on PermissionDenied (read only).
// Usage: node signalcheck-run.mjs <claude version>
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { startMock } from "./selfcheck-mock.mjs";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../lib/home.js"); // the app's home folder (src/lib/home.js)

const require = createRequire(import.meta.url);
const SG = require("../lib/signalcheck.js");
const Bundled = require("../lib/bundled.js");
const { isTrustScreen, trustKeys } = require("../lib/onboard.js");

const HERE = path.dirname(fileURLToPath(import.meta.url));
// Where the throwaway sessions start: a folder claude already trusts, or each stops at "Do you trust this folder?"
// (default No, exit) and sends no SessionStart. The installed app's own folder is not trusted (2026-11-06 7:52 AM CST:
// every scenario failed from /Applications, passed from the source folder), so the source folder comes first, then the
// keeper's folder (the first-open page trusted it when the keeper started). A Mac with neither starts them in an empty
// folder of the app's own and answers the question there, and only there (lib/signalcheck.js startFolder).
const CFG = require("./config.js");
const SRC_DIR = CFG.absPath(CFG.config(), "sourceDir");
const KEEPER_DIR = path.join(crHome(os.homedir()), "keeper");
const OWN_DIR = path.join(crHome(os.homedir()), "signalcheck");
// True only while the app's folder is a real directory (never a link) with nothing in it; makes it when missing.
function ownEmpty() {
  try {
    fs.mkdirSync(OWN_DIR, { recursive: true, mode: 0o700 });
    return fs.lstatSync(OWN_DIR).isDirectory() && fs.readdirSync(OWN_DIR).length === 0;
  } catch { return false; }
}
const { dir: CR_DIR, mayTrust: MAY_TRUST } = SG.startFolder({ src: SRC_DIR, keeper: KEEPER_DIR, own: OWN_DIR, app: path.resolve(HERE, "..", "..") }, { exists: fs.existsSync, ownEmpty });
const PROJECT_DIR = CFG.projectPath();
const HOME = os.homedir();
const SOCKET = "cr-selfcheck";
const PROMPT_WAIT_MS = 20000, START_WAIT_MS = 30000, END_WAIT_MS = 12000, RUN_BUDGET_MS = 150000;
// The usual folders first, then the folders on this process's PATH (lib/signalcheck.js findBin).
const pick = (xs, name) => SG.findBin(xs, name, { env: process.env, isFile: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } } });
const TMUX = Bundled.pickTmux(["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux", "/usr/bin/tmux"], { env: process.env, execPath: process.execPath, isFile: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } } });
const CLAUDE = pick(["/opt/homebrew/bin/claude", "/usr/local/bin/claude", path.join(HOME, ".local", "bin", "claude"), path.join(HOME, ".claude", "local", "claude")], "claude");
const NODE = pick(["/opt/homebrew/bin/node", "/usr/local/bin/node"], "node");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const started = Date.now();
const late = () => Date.now() - started > RUN_BUDGET_MS;

const exec = (cmd, args, opts = {}) => new Promise((resolve) => {
  execFile(cmd, args, { timeout: 10000, maxBuffer: 1 << 20, ...opts }, (err, stdout, stderr) =>
    resolve({ code: err ? (typeof err.code === "number" ? err.code : null) : 0, out: String(stdout || ""), err: String(stderr || "") }));
});

// The environment the throwaway sessions inherit: no CLAUDE* (CLAUDE_CODE_CHILD_SESSION breaks transcripts), no tmux
// pane, no Electron-as-node, and Homebrew on PATH (the hook runs under node).
function cleanEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^CLAUDE/.test(k) || ["TMUX", "TMUX_PANE", "ELECTRON_RUN_AS_NODE", "ANTHROPIC_BASE_URL", "CR_EVENTS_FILE"].includes(k)) continue;
    env[k] = v;
  }
  env.PATH = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", env.PATH || ""].filter(Boolean).join(":");
  return env;
}
const ENV = cleanEnv();
const tmux = (...args) => exec(TMUX, ["-L", SOCKET, "-f", "/dev/null", ...args], { env: ENV });
const killServer = () => tmux("kill-server");

const readEvents = (file) => { try { return SG.parseEvents(fs.readFileSync(file, "utf8")); } catch { return []; } };
async function waitFor(test, ms, every = 300) {
  const until = Date.now() + ms;
  while (Date.now() < until && !late()) { if (await test()) return true; await sleep(every); }
  return !!(await test());
}
const has = (file, kind) => readEvents(file).some((e) => e.event === kind && !e.agent_id);

async function scenario(name, dir, offset) {
  await sleep(offset);
  const events = path.join(dir, `${name}.jsonl`);
  const mock = await startMock(name);
  const target = `${name}:0.0`;
  try {
    const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
    const r = await tmux("new-session", "-d", "-s", name, "-x", "200", "-y", "50", "-c", CR_DIR,
      "-e", `ANTHROPIC_BASE_URL=http://127.0.0.1:${mock.port}`, "-e", "CLAUDE_CODE_MAX_RETRIES=0", "-e", `CR_EVENTS_FILE=${events}`,
      `env -u TMUX -u TMUX_PANE ${q(CLAUDE)}`);
    if (r.code !== 0) return { scenario: name, ok: false, problems: ["tmux would not start the session"] };
    // "Do you trust this folder?" instead of a start. In the app's own empty folder the run answers Yes, with the keys
    // read from the screen itself (onboard.js trustKeys), once, and only while the folder is still empty. Anywhere
    // else it is never answered: nothing will be measured here, so say that and stop.
    let screen = "";
    const startedOrAsked = async () => has(events, "SessionStart") || isTrustScreen(screen = (await tmux("capture-pane", "-p", "-t", target)).out);
    await waitFor(startedOrAsked, START_WAIT_MS);
    if (!has(events, "SessionStart") && isTrustScreen(screen)) {
      const keys = MAY_TRUST && ownEmpty() ? trustKeys(screen) : null;
      if (!keys) return SG.untrustedVerdict(name);
      for (const k of keys) { await tmux("send-keys", "-t", target, ...k); await sleep(300); }
      await waitFor(() => has(events, "SessionStart"), START_WAIT_MS);
      if (!has(events, "SessionStart") && isTrustScreen((await tmux("capture-pane", "-p", "-t", target)).out)) return SG.untrustedVerdict(name);
    }
    // The input box: claude's prompt mark on screen (the screen is the throwaway session's own).
    await waitFor(async () => /❯|>\s*$/m.test((await tmux("capture-pane", "-p", "-t", target)).out), 10000, 400);
    await sleep(800);
    await tmux("send-keys", "-t", target, "-l", "Reply ok");
    await sleep(400);
    await tmux("send-keys", "-t", target, "Enter");
    if (!(await waitFor(() => has(events, "UserPromptSubmit"), 5000))) { await tmux("send-keys", "-t", target, "Enter"); await waitFor(() => has(events, "UserPromptSubmit"), 5000); }
    await waitFor(() => has(events, "StopFailure") || has(events, "Stop"), PROMPT_WAIT_MS);
    await sleep(1000); // a second StopFailure, if any, lands too
    await tmux("send-keys", "-t", target, "-l", "/exit");
    await sleep(500);
    await tmux("send-keys", "-t", target, "Enter");
    await waitFor(() => has(events, "SessionEnd"), END_WAIT_MS);
    return SG.scenarioVerdict(name, readEvents(events));
  } finally {
    await tmux("kill-session", "-t", name);
    await mock.close();
  }
}

// The live log's last 8 MB, read only.
async function liveFields() {
  const file = path.join(crHome(HOME), "events", "events.jsonl");
  try {
    const fh = await fs.promises.open(file, "r");
    try {
      const { size } = await fh.stat();
      const n = Math.min(size, 8 << 20), buf = Buffer.alloc(n);
      await fh.read(buf, 0, n, size - n);
      return SG.fieldShapeCheck(SG.parseEvents(buf.toString("utf8")));
    } finally { await fh.close(); }
  } catch { return SG.fieldShapeCheck([]); }
}

async function selfTest(script) {
  const r = await exec(NODE || process.execPath, [script, "--self-test"],
    { cwd: PROJECT_DIR, timeout: 60000, env: NODE ? ENV : { ...ENV, ELECTRON_RUN_AS_NODE: "1" } });
  return { name: path.basename(script), code: r.code, tail: (r.out + r.err).trimEnd().split("\n").slice(-5) };
}

function settings() { try { return JSON.parse(fs.readFileSync(path.join(HOME, ".claude", "settings.json"), "utf8")); } catch { return null; } }

let dir = null;
async function cleanup() {
  await killServer();
  if (dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* none */ } }
}
process.on("SIGTERM", () => { cleanup().finally(() => process.exit(143)); });

async function main() {
  const out = { version: process.argv[2] || null, scenarios: [], fields: null, selfTests: [], permissionDenied: null };
  const [fields, tests] = [liveFields(), Promise.all(PROJECT_DIR ? CFG.selfTests().map(selfTest) : [])];
  out.permissionDenied = SG.permissionDeniedWired(settings());
  if (!TMUX) out.error = "tmux not found";
  else if (!CLAUDE) out.error = "claude not found";
  else {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-signals-"));
    await killServer(); // a server left by a cut-off run
    out.scenarios = await Promise.all(SG.SCENARIO_ORDER.map((name, i) => scenario(name, dir, i * 1500)
      .catch((e) => ({ scenario: name, ok: false, problems: [`run broke (${e && e.code ? e.code : "error"})`] }))));
    if (late()) out.error = "ran out of time";
  }
  out.fields = await fields;
  out.selfTests = await tests;
  await cleanup();
  process.stdout.write(JSON.stringify(out) + "\n");
}

main().catch(async (e) => {
  await cleanup();
  process.stdout.write(JSON.stringify({ version: process.argv[2] || null, error: `run broke (${e && e.name ? e.name : "error"})` }) + "\n");
});
