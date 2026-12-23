"use strict";
const { crHome } = require("../lib/home"); // the app's home folder (lib/home.js)
// The background restarter's launchd job (SPEC "Background restarter"): installed only on the user's yes (first open or
// Settings › Quit and restart), taken out on their no. Label <appIdPrefix>.restarter in ~/Library/LaunchAgents; it runs
// src/bin/restarter.js with this app's own binary as node every minute. Switchboard itself never restarts an agent in
// the background. A Mac whose config names watchdogDir has its own lanes watchdog: there the job runs only as the
// plan-only shadow run (config restarterShadow; main.js reconciles it, the setting never does).
// deps (tests pass fakes): { home, appDir, execPath, cfg, uid, run(bin, args) → Promise<stdout>,
//   files: { read(p) → text (throws when none), write(p, text), unlink(p), mkdir(p) } }

const path = require("path");
const { plistXml } = require("../lib/restarter");
const { appId } = require("../lib/appid");
const { runsFromTempPlace } = require("../lib/onboard");

const LAUNCHCTL = "/bin/launchctl";

function createRestarterJob(d) {
  const label = appId(d.cfg, "restarter");
  const plist = path.join(d.home, "Library", "LaunchAgents", `${label}.plist`);
  const stateDir = path.join(crHome(d.home), "restarter");
  const domain = `gui/${d.uid}`;
  const body = () => plistXml({ label, exec: d.execPath, script: path.join(d.appDir, "src", "bin", "restarter.js"), logFile: path.join(stateDir, "launchd.log") });
  const readPlist = () => { try { return d.files.read(plist); } catch { return null; } };
  const loaded = () => d.run(LAUNCHCTL, ["print", `${domain}/${label}`]).then(() => true, () => false);
  const bootout = () => d.run(LAUNCHCTL, ["bootout", `${domain}/${label}`]).catch(() => null);

  // Install (or bring up to date: the app moved, or its binary did) and load. → { ok, error? }
  async function on() {
    if (runsFromTempPlace(d.appDir)) return { ok: false, error: "Drag Switchboard to Applications, then open it from there." };
    const text = body(), same = readPlist() === text;
    try {
      d.files.mkdir(stateDir);
      d.files.mkdir(path.dirname(plist));
      if (!same) { await bootout(); d.files.write(plist, text); }
    } catch (e) { return { ok: false, error: `The background job couldn't be saved (${String((e && e.code) || e)}).` }; }
    if (same && await loaded()) return { ok: true };
    try { await d.run(LAUNCHCTL, ["bootstrap", domain, plist]); } catch (e) {
      if (await loaded()) return { ok: true };
      return { ok: false, error: `macOS didn't start the background job (${String((e && e.message) || e).split("\n")[0].slice(0, 120)}).` };
    }
    return { ok: true };
  }

  // Unload and remove. Its state folder stays (the log is the user's to read). → { ok }
  async function off() {
    await bootout();
    try { d.files.unlink(plist); } catch (e) { if (!e || e.code !== "ENOENT") return { ok: false, error: "The background job's file couldn't be removed." }; }
    return { ok: true };
  }

  // At launch: the job follows the setting. wanted false removes a job only when its file is there.
  const reconcile = (wanted) => (wanted ? on() : readPlist() !== null ? off() : Promise.resolve({ ok: true }));

  return { label, plist, stateDir, body, on, off, reconcile };
}

module.exports = { createRestarterJob };
