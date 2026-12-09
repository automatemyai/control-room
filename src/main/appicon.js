"use strict";
// This Mac's app icon (SPEC "App icon"; setting `appIcon`, lib/appicons.js). Two places on the Mac show it:
// - the Dock, while the app runs: app.dock.setIcon, at start and on every change;
// - Finder (Applications, Launchpad, the Dock when the app is shut): the bundle's custom icon, set the way Finder's own
//   Get Info paste sets it (NSWorkspace setIcon: an `Icon\r` file at the bundle's root plus its Finder flag). Only for a
//   real bundle (…/X.app/Contents/MacOS/<binary>), never the dev Electron. An install or Update replaces the bundle and
//   drops it; the next start puts it back. Measured 2026-12-09 on a copy: `codesign --verify` still passes; only
//   `--strict` (which the Update runs on the NEW app from the disk image, never this one) calls it detritus.
// The phone's home-screen icon is served by phone/server.js from the same setting.

const fs = require("fs");
const path = require("path");
const Icons = require("../lib/appicons");

const ICONS = path.join(__dirname, "..", "icons");
const macPng = (id) => path.join(ICONS, Icons.pick(id), "mac.png");
// NSWorkspace setIcon from JXA: argv[0] = a PNG ("" = remove the custom icon), argv[1] = the bundle.
const JXA = 'function run(a){ObjC.import("AppKit");var i=a[0]?$.NSImage.alloc.initWithContentsOfFile(a[0]):$();' +
  'return $.NSWorkspace.sharedWorkspace.setIconForFileOptions(i,a[1],0)?"ok":"no";}';

// The .app holding this binary, or null (a dev run inside node_modules' Electron.app is not ours to mark).
function bundleOf(execPath) {
  const m = /^(.*?\.app)\/Contents\/MacOS\/[^/]+$/.exec(String(execPath || ""));
  if (!m || m[1].includes("/node_modules/")) return null;
  return m[1];
}

// deps: { dock (app.dock or null), nativeImage, execPath, run(bin, args) → Promise<stdout>, exists(p), log }
function createAppIcon({ dock, nativeImage, execPath, run, exists = fs.existsSync, log = () => {} }) {
  const bundle = bundleOf(execPath);
  const marked = () => !!bundle && exists(path.join(bundle, "Icon\r"));

  function setDock(id) {
    if (!dock) return;
    try { const img = nativeImage.createFromPath(macPng(id)); if (!img.isEmpty()) dock.setIcon(img); } catch (e) { log("dock: " + e.message); }
  }
  async function setFinder(id) {
    if (!bundle) return { ok: false, why: "not a bundle" };
    const on = Icons.pick(id) !== Icons.DEFAULT;
    try {
      const out = String(await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", JXA, on ? macPng(id) : "", bundle])).trim();
      if (out !== "ok") log("finder: setIcon said " + out);
      return { ok: out === "ok" };
    } catch (e) { log("finder: " + e.message); return { ok: false, why: e.message }; }
  }

  return {
    bundle,
    // At start: the Dock always; Finder only when it disagrees (a fresh install has no mark, the default wants none).
    start(id) {
      const on = Icons.pick(id) !== Icons.DEFAULT;
      setDock(id);
      return on !== marked() ? setFinder(id) : Promise.resolve({ ok: true, same: true });
    },
    // A pick in Settings: both, now.
    change(id) { setDock(id); return setFinder(id); },
  };
}

module.exports = { createAppIcon, bundleOf, macPng, JXA };
