"use strict";
// The move's switch on main's side (SPEC "The move: the switch"; the parts with no Electron are lib/move.js).
//   old app   start(): check, back up, place the new app beside this one, pause the jobs, write the ticket, start the
//             detached shell, exit. Nothing of the old app's is changed before the new one has answered.
//   new app   firstStart() before Electron is ready (takes the settings in), then afterStart(): the hook commands
//             that named the old app, and, once healthy() says so, the old app steps aside.
//   old app   cameBack() at a start after the shell put it back: one sentence saying why.
// Its own code path: the updater (release.js) stays exactly as strict about the app's name and id.
// Nothing here stops, clears or types into an agent.
const fs = require("fs");
const path = require("path");
const M = require("../lib/move");
const Identity = require("../lib/identity");
const { crHome } = require("../lib/home"); // the app's home folder (lib/home.js)
const { bundleOf } = require("../addons/link/lib-setup");
const { runsFromTempPlace } = require("../lib/onboard");
const { backstopScript } = require("./relaunch");

const HEALTH_EVERY_MS = 5000, HEALTH_MAX_MS = 5 * 60 * 1000;
const FLAG = "--cr-move-from="; // hidden, for rehearsals: the built new app to move to (main.js)
const line = (e) => String((e && e.message) || e).split("\n")[0].slice(0, 200);

// Before Electron is ready, first thing in main.js. An app that is not the ticket's `to` returns at once.
// exit(1) is called only when the take-in failed: the shell then puts the old app back.
// The NEW identity with no move to take in (SPEC "The move: two builds"): a Mac that never had the old app gets its
// folders made and marked; a Mac whose old app has not moved is told so (refuse) and this app quits, exit(0).
function firstStart({ home, appData, appDir, version = "", exit, take = M.takeIn, fresh = M.freshStart, refuse = () => {} }) {
  const bundle = bundleOf(appDir);
  if (!bundle) return { ok: true, took: false };
  let r;
  try { r = take({ home, appData, bundle, version }); } catch (e) { r = { ok: false, error: line(e) }; }
  if (!r.ok) { exit(1); return r; }
  if (r.took || Identity.ofBundle(bundle).key !== "new") return r;
  let was;
  try { was = fresh({ home, appData, version }); } catch { was = "unmoved"; } // folders that could not be made: never run half set up
  if (was === "unmoved") { try { refuse(M.UNMOVED); } catch { /* it still must not run */ } exit(0); }
  return { ...r, fresh: was };
}

// Step 3's check, by the old app: the new app is this app's own new identity (the same id prefix) and is signed by
// the certificate this build names (build.json move.leaf, written by scripts/build-app.mjs). A release must name
// one; a Mac that built for itself with no such certificate can only check the signature is whole.
// codesign(args) throws when the check fails. Throws with the reason.
function verifyNew({ ownId, newId, leaf, release, newApp, codesign }) {
  const want = Identity.movedId(ownId);
  if (!want || newId !== want) throw new Error("the new app is not Switchboard");
  const req = Identity.requirement(want, leaf);
  if (!req && release) throw new Error("this version does not know Switchboard's certificate");
  try { codesign(["--verify", "--deep", "--strict", ...(req ? [`-R=${req}`] : []), newApp]); }
  catch { throw new Error(req ? "the new app is not signed by Switchboard's certificate" : "the new app's signature does not check out"); }
}

// The new app named on the command line, or "" (only an absolute path to a .app).
const flagApp = (argv) => { const a = (argv || []).find((x) => typeof x === "string" && x.startsWith(FLAG)); const p = a ? a.slice(FLAG.length) : ""; return p.startsWith("/") && p.endsWith(".app") ? p : ""; };

// deps (tests pass fakes for all of them):
//   home, appData, appDir, execPath, uid, port, hidden (a Mac with no window), version, installDir? (where the new app
//   goes: beside this one unless set), settingsFile (~/.claude/settings.json),
//   check() → Promise<{ ready, fix }> (the readiness check), verify(newApp) → Promise<void> (throws with the reason),
//   swap(src, dest) (lib/swapinstall.js with ditto), hold(bundle) → { jobs: [{ label, plist }], release() },
//   spawn (child_process), save() (as the Update's relaunch), exit(code), onMoving() (the window says "Moving…"),
//   healthy() → { ok, why? } (hooks firing, agents reporting), openApp(bundle), log(line), now, timers,
//   openEnv? (a rehearsal only: what the shell's `open` carries on, lib/rehearsal.js)
function createMove(d) {
  const bundle = bundleOf(d.appDir);
  const now = d.now || Date.now, timers = d.timers || globalThis, log = d.log || (() => {});
  let going = false, said = null, health = null;

  const readSettings = () => { try { return JSON.parse(fs.readFileSync(d.settingsFile, "utf8")); } catch (e) { if (e && e.code === "ENOENT") return null; throw e; } };
  // A backup beside the file first, then the whole file in one rename. → how many commands changed.
  function repoint(from, to, fromExec, toExec) {
    const before = readSettings();
    if (!before) return 0;
    const { settings, repointed } = M.repointHooks(before, { from, to, fromExec, toExec });
    if (!repointed) return 0;
    fs.copyFileSync(d.settingsFile, `${d.settingsFile}.before-cr-move-${now()}`);
    fs.writeFileSync(d.settingsFile + ".tmp", JSON.stringify(settings, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(d.settingsFile + ".tmp", d.settingsFile);
    return repointed;
  }

  // Steps 1-5. → { ok: true } (this app is about to exit) | { ok: false, error } (one sentence; nothing was changed
  // but, past step 3, a Switchboard.app left beside this one, which the next try replaces).
  // placed(): the new app is in place, so its download can go. moving(): from here this app only leaves.
  async function start({ newApp, placed = () => {}, moving = () => {} } = {}) {
    if (going) return { ok: false, error: "The move is already under way." };
    if (!bundle || runsFromTempPlace(d.appDir)) return { ok: false, error: "Drag the app to Applications and open it from there, then move." };
    if (path.basename(bundle) === M.NEW_APP) return { ok: false, error: "This Mac has already moved." };
    if (typeof newApp !== "string" || !newApp.startsWith("/") || !newApp.endsWith(".app")) return { ok: false, error: "There is no new app to move to yet." };
    going = true;
    let held = null;
    try {
      const c = await d.check();
      if (!c || c.ready !== true) return { ok: false, error: (c && c.fix) || "This Mac is not ready to move." };
      const kept = M.backup({ home: d.home, appData: d.appData, stamp: now() });
      log(`backup at ${kept}`);
      await d.verify(newApp);
      const dest = path.join(d.installDir || path.dirname(bundle), M.NEW_APP);
      if (path.resolve(newApp) !== dest) d.swap(newApp, dest);
      log(`new app at ${dest}`);
      placed();
      held = d.hold(bundle);
      const ticket = { v: 1, state: "going", from: bundle, to: dest, fromExec: d.execPath, at: now(), pid: d.pid || process.pid, uid: d.uid, port: d.port,
        paused: held.jobs || [], hidden: d.hidden === true, ...(d.agentsUp && d.agentsUp() > 0 ? { agents: d.agentsUp() } : {}) }; // agents: how many were running, for the new app's "do they show here too"
      const script = M.shellScript(ticket, { home: d.home, appData: d.appData, openEnv: d.openEnv || [] });
      if (!script) throw new Error("the move's ticket did not read whole");
      M.dropTicket(d.home);
      M.writeTicket(d.home, ticket);
      d.spawn("/bin/sh", ["-c", script], { detached: true, stdio: "ignore" }).unref();
      held = null; // from here the shell starts the jobs again if it has to put this app back
      log(`handed over: ${bundle} → ${dest}`);
      try { moving(); await d.onMoving(); } catch { /* no window: the move still goes */ }
      d.save();
      d.spawn("/bin/sh", ["-c", backstopScript(ticket.pid)], { detached: true, stdio: "ignore" }).unref();
      d.exit(0);
      return { ok: true };
    } catch (e) {
      log(`stopped: ${line(e)}`);
      if (held) { try { held.release(); } catch { /* opening the app starts them */ } }
      return { ok: false, error: `The move stopped: ${M.plainWhy(e)}. Nothing was changed.` };
    } finally { going = false; }
  }

  // The new app, once it is up (main.js has rewritten the job files by then). Step 8's hooks, then step 9 when healthy.
  function afterStart() {
    timers.clearTimeout(health); health = null;
    let t = M.readTicket(d.home);
    if (t && t.state === "done" && t.to === bundle) tidy(t);
    if (!t || t.state !== "taken" || t.to !== bundle) return false;
    try {
      if (t.toExec !== d.execPath) { t = { ...t, toExec: d.execPath }; M.writeTicket(d.home, t); } // the way back needs this app's binary name
      const n = repoint(t.from, t.to, t.fromExec, d.execPath); log(`hooks: ${n} command(s) now name ${t.to}`);
    } catch (e) { said = { state: "taken", stuck: true, why: `The hook commands couldn't be changed: ${M.plainWhy(e, "their file couldn't be read or written")}.` }; log(`hooks: ${line(e)}`); return true; }
    const until = now() + HEALTH_MAX_MS;
    const look = () => {
      let h;
      try { h = d.healthy(); } catch (e) { h = { ok: false, why: line(e) }; }
      if (h && h.ok === true) return settle(t);
      said = { state: "taken", why: (h && h.why) || "Not every check has passed yet." };
      if (now() < until) health = timers.setTimeout(look, HEALTH_EVERY_MS); else { said = { ...said, stuck: true }; log(`not settled: ${said.why}`); }
      if (d.onSaid) d.onSaid();
    };
    look();
    return true;
  }
  // What a finished move by an older version left naming the old app (field report 2026-12-29: the hook templates'
  // commands, the keeper's CLAUDE.md). Run at the end of a move and at every start of a moved Mac; nothing left = no write.
  function tidy(t) {
    try { const n = repoint(t.from, t.to, t.fromExec, d.execPath); if (n) log(`hooks: ${n} more command(s) now name ${t.to}`); } catch (e) { log(`hooks: ${line(e)}`); }
    try {
      const f = path.join(crHome(d.home), "keeper", "CLAUDE.md"), next = M.keeperGuide(fs.readFileSync(f, "utf8"), t);
      if (next !== null) { fs.writeFileSync(f + ".tmp", next, { mode: 0o600 }); fs.renameSync(f + ".tmp", f); log("the keeper's CLAUDE.md names the new app"); }
    } catch (e) { if (!e || e.code !== "ENOENT") log(`the keeper's CLAUDE.md: ${line(e)}`); }
  }
  function settle(t) {
    const r = M.settleOld({ home: d.home, from: t.from, to: t.to });
    if (!r.ok) { said = { state: "taken", stuck: true, why: `The old app couldn't be set aside (${r.error}).` }; log(`settle: ${r.raw || r.error}`); if (d.onSaid) d.onSaid(); return; }
    M.writeTicket(d.home, { ...t, state: "done", doneAt: now(), ...(r.oldApp ? { oldApp: r.oldApp } : {}) });
    said = { state: "done" };
    tidy(t);
    log(`done: the old app is at ${r.oldApp || "(already set aside)"}`);
    if (d.onSaid) d.onSaid();
  }
  // "Check Again" on a move that did not settle: the same look, for its full time again.
  const again = () => (said && said.state === "taken" && said.stuck && afterStart() ? { ok: true } : { ok: false, error: "There is nothing to check." });

  // "Go Back": the old app is still in place (it steps aside only once settled). The jobs are paused first, so none
  // opens the new app while the shell puts the folders back; the old app loads them again at its start.
  function goBack() {
    const t = M.readTicket(d.home);
    if (!t || t.state !== "taken" || t.to !== bundle || !M.isRealDir(t.from)) return { ok: false, error: "The old app isn't here to go back to." };
    let held = null;
    try {
      const script = M.goBackScript(t, { home: d.home, appData: d.appData, pid: d.pid || process.pid, openEnv: d.openEnv || [] });
      if (!script) throw new Error("the move's ticket did not read whole");
      timers.clearTimeout(health); health = null;
      held = d.hold(bundle);
      M.writeTicket(d.home, { ...t, state: "failed", why: "You chose to go back" });
      d.spawn("/bin/sh", ["-c", script], { detached: true, stdio: "ignore" }).unref();
      log("going back to the old app");
      d.save();
      d.exit(0);
      return { ok: true };
    } catch (e) {
      log(`go back: ${line(e)}`);
      try { M.writeTicket(d.home, t); } catch { /* read again at the next start */ }
      if (held) { try { held.release(); } catch { /* the next start loads them */ } }
      return { ok: false, error: `Going back didn't start: ${M.plainWhy(e)}. Nothing was changed.` };
    }
  }

  // The old app's start. → the sentence to show once, or null. The shell put this app back (its mark is there), or a
  // try died before the new app ever started (a ticket past its time): the hook commands name this app again and the
  // ticket goes.
  function cameBack() {
    const t = M.readTicket(d.home);
    if (!t || t.from !== bundle || t.state === "done") return null;
    const back = fs.existsSync(M.backFile(d.home));
    if (!back && (t.state === "taken" || Math.abs(now() - t.at) <= M.FRESH_MS)) return null; // under way, or moved and not yet settled: not this start's to undo
    try { repoint(t.to, t.from, typeof t.toExec === "string" ? t.toExec : "", t.fromExec || ""); } catch { /* the readiness check names a hook that points nowhere */ }
    M.dropTicket(d.home);
    const why = typeof t.why === "string" && t.why ? `${t.why[0].toUpperCase()}${t.why.slice(1)}` : back ? "Switchboard didn't start" : "The move didn't finish";
    said = { state: "back", why: `${why.replace(/\.$/, "")}, so this Mac is back as it was. Nothing was changed.` };
    log(`back: ${said.why}${typeof t.raw === "string" && t.raw ? ` [${t.raw}]` : ""}`);
    return said.why;
  }

  // An old app opened by hand after the move (from its kept copy): the new app to open instead, or "".
  function supersededBy() {
    const t = M.readTicket(d.home);
    return t && t.state === "done" && t.oldApp === bundle && fs.existsSync(t.to) ? t.to : "";
  }

  return { start, afterStart, again, goBack, cameBack, supersededBy, view: () => said, stop: () => { timers.clearTimeout(health); health = null; } };
}

module.exports = { createMove, firstStart, verifyNew, flagApp, FLAG, HEALTH_EVERY_MS, HEALTH_MAX_MS };
