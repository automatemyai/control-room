#!/usr/bin/env node
"use strict";
// The keeper's "restart one agent" (src/keeper/agents.md "Restart one agent", SPEC "Restart agent"):
//
//   node src/bin/restart-agent.js <key>
//
// Reads the Mac as the background restarter does (bin/restarter.js readMac: the agent's CURRENT session id, from its
// session file), refuses as the app's row menu does (lib/restartagent.js), then /exits it and resumes that session with
// its launch profile, keeping Remote Control when it was linked (claudeact.js restartOne). No prompt is sent. One
// line printed; exit 0 restarted, 1 not. The caller's own agent is mid-turn, so it is refused as busy: an agent never
// restarts itself with this.

const fs = require("fs");
const os = require("os");
const path = require("path");
const RA = require("../lib/restartagent");
const SM = require("../lib/settingsmenu");
const { sessionName } = require("../lib/agents");
const OB = require("../lib/onboard");

const HOME = os.homedir();

// d: { key, roster (createRoster), claude, read(d) → { live }, profile ({ of(row) }), restartOne, tmux(args, opts?),
//   now(), sleep(ms), lock() → release | null, home?, envPath? } → { ok, line }
async function restartAgent(d) {
  const key = String(d.key || "");
  const row = d.roster.agents.find((x) => x.key === key);
  if (!row) return { ok: false, line: `No agent with the key "${key}" is in the roster.` };
  const name = sessionName(row) || key;
  const no = (why) => ({ ok: false, line: RA.note(name, { why }) });
  if (row.remote) return no(RA.refusal({ remote: true }));
  const mac = await d.read(d);
  const a = (mac.live || []).find((x) => x.key === key);
  // Remote Control: the user's choice (lane-power.json, settingsmenu.js rcWant), else kept when it was linked.
  const rc = !!a && SM.rcFlag(SM.rcWant((mac.power && mac.power.rc) || null, key), a.rc);
  const why = RA.refusal({ running: !!a, claude: d.claude, pane: a && a.pane, sessionId: a && a.sessionId, idle: !!(a && a.idle), boxClear: !!a && a.box === "" });
  if (why) return no(why);
  const release = d.lock();
  if (!release) return no("the background restarter is at work. Try again in a minute.");
  try {
    const prof = await d.profile.of(row).catch(() => ({}));
    // The agent's PATH on every tmux call: respawn-pane gives the pane the caller's (bin/restarter.js).
    const pathEnv = OB.agentPath({ claude: d.claude, home: d.home || HOME, envPath: d.envPath === undefined ? process.env.PATH : d.envPath });
    await d.restartOne({ ...a, name, ...prof }, d.claude, { tmux: (args, o = {}) => d.tmux(args, { path: pathEnv, ...o }), sleep: d.sleep, now: d.now }, RA.extra({ rc, name }));
  } catch (e) { return no(RA.failWords(e)); } finally { release(); }
  return { ok: true, line: `Restarted ${name}, resuming its own chat (${a.sessionId})${rc ? (a.rc ? ", Remote Control kept" : ", Remote Control on") : a.rc ? ", Remote Control off (Settings › Quit and restart)" : ""}. Send it nothing: it is waiting where it stopped.` };
}

async function main(argv) {
  const key = argv[0];
  if (!key || argv.length !== 1 || key.startsWith("-")) { process.stdout.write("Usage: node src/bin/restart-agent.js <key>\n"); return 1; }
  const B = require("./restarter");
  const CONFIG = require("../main/config");
  const { TMUX_SESSION, createRoster } = require("../lib/agents");
  const { pickTmux } = require("../lib/bundled");
  const { execFile } = require("child_process");
  const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
  const tmuxBin = process.env.CR_TMUX || pickTmux(["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux", "/usr/bin/tmux"], { env: process.env, execPath: process.execPath, isFile });
  if (!tmuxBin) { process.stdout.write("tmux isn't found; nothing done.\n"); return 1; }
  const run = (bin, args, opts = {}) => new Promise((resolve, reject) => execFile(bin, args, { timeout: opts.timeout || 5000, maxBuffer: 8 << 20, env: opts.path ? { ...process.env, PATH: opts.path } : process.env },
    (err, stdout, stderr) => (err ? reject(Object.assign(err, { stdout, stderr })) : resolve(String(stdout)))));
  const { createLaunchProfile } = require("../main/launchprofile");
  fs.mkdirSync(B.DIR, { recursive: true, mode: 0o700 });
  const r = await restartAgent({
    key, roster: createRoster(CONFIG.rosterRows()), claude: require("../main/claudebin").findClaude(), read: B.readMac,
    tmux: (args, o = {}) => run(tmuxBin, args, o), session: CONFIG.tmuxSession() || TMUX_SESSION,
    profile: createLaunchProfile({ home: HOME, template: CONFIG.launchSettings(), lean: (k) => require("../lib/leanstart").fileFor(CONFIG.leanStart(), path.join(HOME, ".control-room"), k),
      run: (a) => run(a[0], a.slice(1), { timeout: 10000 }), exists: (p) => fs.existsSync(p), log: () => {} }),
    restartOne: require("../main/claudeact").restartOne, now: Date.now, sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
    lock: () => B.takeLock(B.DIR, Date.now()),
  });
  process.stdout.write(r.line + "\n");
  return r.ok ? 0 : 1;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { process.stderr.write(`restart-agent: ${String((e && e.stack) || e).slice(0, 400)}\n`); process.exit(1); });

module.exports = { restartAgent };
