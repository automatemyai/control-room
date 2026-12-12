"use strict";
// Start at login for a Mac with no window (SPEC "Device-only mode" › Start at login): a launchd job that opens the
// app, hidden, once at each login. Label <appIdPrefix>.device in ~/Library/LaunchAgents. It follows config deviceOnly
// at every app start (main.js): there in device-only mode, taken out when the Mac has a window again. Nothing is kept
// alive: a Control Room that was quit stays quit until the next login.
// The same job under another name is Settings › Quit and restart's "Open at login" on a Mac with a window (SPEC "Quit
// and restart"): label <appIdPrefix>.login, opened behind whatever is in front (-g) but not hidden; it follows the
// setting openAtLogin. name: "device" (unset) | "login"; flags: what `open` gets (unset = hidden).
// deps (tests pass fakes): { home, appDir, cfg, uid, run(bin, args) → Promise<stdout>,
//   files: { read(p) → text (throws when none), write(p, text), unlink(p), mkdir(p) } }

const path = require("path");
const { loginPlist, bundleOf } = require("../addons/link/lib-setup");
const { appId } = require("../lib/appid");
const { runsFromTempPlace } = require("../lib/onboard");

const LAUNCHCTL = "/bin/launchctl";

function createLoginJob(d) {
  const label = appId(d.cfg, d.name === "login" ? "login" : "device");
  const plist = path.join(d.home, "Library", "LaunchAgents", `${label}.plist`);
  const domain = `gui/${d.uid}`;
  const bundle = bundleOf(d.appDir);
  const readPlist = () => { try { return d.files.read(plist); } catch { return null; } };
  const loaded = () => d.run(LAUNCHCTL, ["print", `${domain}/${label}`]).then(() => true, () => false);
  const bootout = () => d.run(LAUNCHCTL, ["bootout", `${domain}/${label}`]).catch(() => null);

  // Install or bring up to date (the app moved), and load. Loading runs it once: `open` on the app already running
  // is a second launch, which device-only mode ignores. → { ok, error? }
  async function on() {
    if (!bundle || runsFromTempPlace(d.appDir)) return { ok: false, error: "not installed in Applications" };
    const text = loginPlist({ label, bundle, ...(Array.isArray(d.flags) ? { flags: d.flags } : {}) }), same = readPlist() === text;
    try {
      d.files.mkdir(path.dirname(plist));
      if (!same) { await bootout(); d.files.write(plist, text); }
    } catch (e) { return { ok: false, error: `the login job couldn't be saved (${String((e && e.code) || e)})` }; }
    if (same && await loaded()) return { ok: true };
    try { await d.run(LAUNCHCTL, ["bootstrap", domain, plist]); } catch (e) {
      if (await loaded()) return { ok: true };
      return { ok: false, error: `macOS didn't take the login job (${String((e && e.message) || e).split("\n")[0].slice(0, 120)})` };
    }
    return { ok: true };
  }

  async function off() {
    await bootout();
    try { d.files.unlink(plist); } catch (e) { if (!e || e.code !== "ENOENT") return { ok: false, error: "the login job's file couldn't be removed" }; }
    return { ok: true };
  }

  const reconcile = (wanted) => (wanted ? on() : readPlist() !== null ? off() : Promise.resolve({ ok: true }));
  return { label, plist, on, off, reconcile };
}

module.exports = { createLoginJob };
