#!/usr/bin/env node
// cr-move: is this Mac ready to move to the app's new identity, and what must that move carry? (guide
// src/keeper/move.md; the rules are src/lib/movecheck.js). Not a hook. READ-ONLY: it writes no file, changes no
// setting, opens no window and starts nothing that can ask the user a question.
//
//   cr-move check          the rows, one per line, then "Ready" or "Not ready: <the one thing to do>"
//   cr-move check --json   { ready, fix, rows: [{ id, name, result, reason, fix? }] } for a script
//
// Exit 0: checked (ready or not; the last line says which). Exit 1: usage.
// What it reads: sw_vers, sysctl, the app's Info.plist and signature (codesign -dv: no keychain is touched), free
// space, claude --version (which copy: ~/.claude.json's installMethod), ~/.control-room/config.json, the NAMES of files in the app's data folder and three counts
// from its state file, ~/.claude/settings.json's hook commands, ~/Library/LaunchAgents, ~/.claude/sessions, and
// macOS's own list of what this app was allowed (readable only where the program running this has Full Disk Access;
// macOS refuses silently otherwise, it never asks). It prints no token, key, host or message.
// Tests: CR_MOVE_HOME (a scratch home), CR_MOVE_APP (the app bundle), CR_MOVE_NO_SYSTEM=1 (ask the Mac nothing).

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const MC = require("../src/lib/movecheck.js");
const { appIdPrefix } = require("../src/lib/appid.js");
const { claudeBins } = require("../src/lib/onboard.js");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const HOME = process.env.CR_MOVE_HOME || os.homedir();
const SYSTEM = process.env.CR_MOVE_NO_SYSTEM !== "1";
const APP_NAME = "Control Room";
const CR_HOME = path.join(HOME, ".control-room"); // the OLD folder by name, on purpose: this check reads what the move will carry
const DATA = path.join(HOME, "Library", "Application Support", APP_NAME);

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };
const exists = (p) => { try { fs.statSync(p); return true; } catch { return false; } };
// One read-only command → its stdout, or null when it failed. `loose`: stdout and stderr, whatever the exit code
// (codesign -dv prints to stderr; du exits 1 on one unreadable folder and still gives the total). Never a shell.
function ask(cmd, args, { loose = false, timeout = 8000 } = {}) {
  if (!SYSTEM) return null;
  const r = spawnSync(cmd, args, { timeout, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 20 });
  if (r.error || (!loose && r.status !== 0)) return null;
  return loose ? String(r.stdout || "") + String(r.stderr || "") : String(r.stdout || "");
}
const kb = (dir) => { const out = ask("/usr/bin/du", ["-sk", dir], { loose: true, timeout: 20000 }); const m = /^(\d+)\s/m.exec(out || ""); return m ? Number(m[1]) : 0; };

// The app this Mac runs: the bundle this script sits in, else the one in Applications.
function appFacts(cfg) {
  const inBundle = /^(.*\.app)\/Contents\/Resources\/app$/.exec(ROOT);
  const candidates = [process.env.CR_MOVE_APP, inBundle && inBundle[1], `/Applications/${APP_NAME}.app`, path.join(HOME, "Applications", `${APP_NAME}.app`)].filter(Boolean);
  const bundle = candidates.find((p) => exists(path.join(p, "Contents", "Info.plist"))) || null;
  if (!bundle) return { path: null };
  const pkg = readJson(path.join(bundle, "Contents", "Resources", "app", "package.json")) || readJson(path.join(ROOT, "package.json")) || {};
  const id = ask("/usr/bin/plutil", ["-extract", "CFBundleIdentifier", "raw", path.join(bundle, "Contents", "Info.plist")]);
  const sourceDir = cfg && typeof cfg.sourceDir === "string" ? cfg.sourceDir.replace(/^~(?=\/)/, HOME) : null;
  return {
    path: bundle,
    version: typeof pkg.version === "string" ? pkg.version : null,
    bundleId: id ? id.trim() : null,
    signature: MC.parseSignature(ask("/usr/bin/codesign", ["-dv", "--verbose=2", bundle], { loose: true })),
    fromImage: bundle.startsWith("/Volumes/") || bundle.includes("/AppTranslocation/"),
    fromSource: !!(sourceDir && exists(path.join(sourceDir, "package.json"))),
  };
}

function configFacts() {
  const file = process.env.CR_CONFIG_FILE || path.join(CR_HOME, "config.json");
  const cfg = readJson(file);
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return { cfg: null, facts: null };
  const roster = Array.isArray(cfg.roster) ? cfg.roster.filter((r) => r && typeof r === "object") : [];
  const prefix = appIdPrefix(cfg);
  return { cfg, roster, facts: {
    keys: Object.keys(cfg).length,
    agents: roster.length,
    addons: Array.isArray(cfg.addons) ? cfg.addons.filter((a) => typeof a === "string") : [],
    deviceOnly: cfg.deviceOnly === true,
    appIdPrefix: prefix === "local" ? null : prefix,
    macName: typeof cfg.macName === "string" && cfg.macName.trim() ? cfg.macName.trim().slice(0, 60) : null,
    phone: typeof cfg.phoneHost === "string" && cfg.phoneHost.length > 0,
  } };
}

function dataFacts() {
  let names;
  try { names = fs.readdirSync(DATA); } catch { return null; }
  const state = readJson(path.join(DATA, "control-room-state.json")) || {};
  const peers = readJson(path.join(DATA, "link-peers.json"));
  const fa = state.folderAccess && state.folderAccess.folders;
  return {
    files: MC.DATA_FILES.map((d) => d.file).filter((f) => names.includes(f)),
    phones: Array.isArray(state.phoneCredentials) ? state.phoneCredentials.length : 0,
    peers: Array.isArray(peers) ? peers.length : 0,
    folderAccess: fa && typeof fa === "object" ? Object.keys(fa).length : 0,
    tokens: names.filter((n) => n.endsWith(".token")).length,        // an add-on's token, kept as a file
    keychainStore: names.some((n) => n.endsWith("-sidebar.bin")),    // an add-on's token in its older keychain store
  };
}

function hookFacts(app) {
  const settings = readJson(path.join(HOME, ".claude", "settings.json"));
  if (!settings) return null;
  const cmds = MC.hookCommands(settings);
  const by = new Map();
  for (const c of cmds) by.set(c.base, (by.get(c.base) || 0) + 1);
  const kindOf = (base) => (app.path && base.startsWith(app.path) ? "the installed app" : /\.app\/Contents\/Resources\/app$/.test(base) ? "another copy of the app" : "the source folder");
  const bases = [...by].map(([base, count]) => ({ count, kind: kindOf(base), there: exists(path.join(base, "hooks", "cr-hook.mjs")) }));
  return { commands: cmds.length, bases: bases.map(({ count, kind }) => ({ count, kind })), missing: bases.filter((b) => !b.there).reduce((n, b) => n + b.count, 0) };
}

// The app's own launchd jobs: <prefix>.login, <prefix>.device, <prefix>.restarter (main/loginjob.js, restarterjob.js).
function jobFacts(cfg) {
  const dir = path.join(HOME, "Library", "LaunchAgents"), prefix = appIdPrefix(cfg || {});
  const out = [];
  for (const name of ["login", "device", "restarter"]) {
    const label = `${prefix}.${name}`;
    let text;
    try { text = fs.readFileSync(path.join(dir, `${label}.plist`), "utf8"); } catch { continue; }
    const m = /<string>(\/[^<]*\.app)(?:\/[^<]*)?<\/string>/.exec(text);
    out.push({ label, targetMissing: !!(m && !exists(m[1])) });
  }
  return out;
}

function busyFacts() {
  let waiting = 0, busy = 0;
  try { waiting = fs.readdirSync(path.join(CR_HOME, "update-wait")).filter((n) => /^\d+\.json$/.test(n)).length; } catch {}
  const sdir = process.env.CR_SESSIONS_DIR || path.join(HOME, ".claude", "sessions");
  let names = [];
  try { names = fs.readdirSync(sdir); } catch {}
  for (const n of names) {
    const m = /^(\d+)\.json$/.exec(n);
    if (!m) continue;
    const s = readJson(path.join(sdir, n));
    if (!s || (s.kind !== undefined && s.kind !== "interactive") || !s.status || s.status === "idle") continue;
    try { process.kill(Number(m[1]), 0); busy++; } catch {}
  }
  return { waiting, busy };
}

function claudeVersion() {
  const bin = claudeBins(HOME, readJson(path.join(HOME, ".claude.json"))).find(exists); // the copy the app itself runs
  const out = bin ? ask(bin, ["--version"], { timeout: 15000 }) : null;
  const m = /(\d+\.\d+\.\d+)/.exec(out || "");
  return m ? m[1] : null;
}

// macOS's own list for this app. The file is behind Full Disk Access: without it the read is refused, with no dialog.
function grantFacts(bundleId) {
  if (!bundleId || !/^[A-Za-z0-9.-]+$/.test(bundleId)) return null;
  const db = path.join(HOME, "Library", "Application Support", "com.apple.TCC", "TCC.db");
  const out = ask("/usr/bin/sqlite3", ["-readonly", db, `select service, auth_value from access where client = '${bundleId}';`]);
  return out === null ? null : MC.parseGrants(out);
}

export function gather() {
  const { cfg, roster, facts: config } = configFacts();
  const app = appFacts(cfg);
  const busy = busyFacts();
  let freeKb = null;
  try { const s = fs.statfsSync(HOME); freeKb = Math.floor((s.bavail * s.bsize) / 1024); } catch {}
  const silicon = ask("/usr/sbin/sysctl", ["-n", "hw.optional.arm64"]);
  return {
    macos: (ask("/usr/bin/sw_vers", ["-productVersion"]) || "").trim() || null,
    appleSilicon: silicon === null ? null : silicon.trim() === "1",
    app,
    freeKb,
    dataKb: exists(DATA) ? kb(DATA) : 0,
    homeKb: exists(CR_HOME) ? kb(CR_HOME) : 0,
    updateWaiting: busy.waiting,
    busyAgents: busy.busy,
    claude: claudeVersion(),
    config,
    data: dataFacts(),
    hooks: hookFacts(app),
    jobs: jobFacts(cfg),
    permissions: { granted: grantFacts(app.bundleId), folders: MC.guardedFolders((roster || []).map((r) => r.dir), HOME) },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] !== "check" || args.slice(1).some((a) => a !== "--json")) {
    process.stderr.write("usage: cr-move check [--json]\n");
    process.exit(1);
  }
  const rs = MC.rows(gather());
  const v = MC.verdict(rs);
  process.stdout.write((args.includes("--json") ? JSON.stringify({ ready: v.ready, fix: v.fix || null, rows: rs }) : MC.render(rs)) + "\n");
}
