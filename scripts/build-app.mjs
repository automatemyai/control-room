// Builds "Control Room.app" from the local Electron runtime and copies it into /Applications.
// `--identity new --no-install` builds the app's other identity, dist/Switchboard.app, from the same files (src/lib/identity.js).
// Run with `npm run install-app` after each finished step; the running app shows "New version ready" and he
// relaunches from that pill (SPEC "Updates").
// (electron-packager dies silently while extracting on this Mac, so the bundle is assembled by hand.)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runtimeDeps } from "./runtime-deps.mjs";
import { swapInstall } from "./swap-install.mjs";
import { bundleTmux } from "./bundle-tmux.mjs";
import Stamp from "../src/lib/stamp.js";
import Addons from "../src/main/addons.js";
import AppId from "../src/lib/appid.js";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../src/lib/home.js"); // the app's home folder (src/lib/home.js)
const Identity = homeRequire(import.meta.url)("../src/lib/identity.js"); // the app's two identities

const root = path.resolve(import.meta.dirname, "..");
// Which identity this build is: its folder name, its id's last part and its certificate (SPEC "The move: two builds").
const ID = Identity.pick(process.argv);
// A rehearsal build (SPEC "The move: the switch" › Rehearsal): `--rehearsal-out <folder> --no-install` builds into that
// folder, never dist or /Applications, under a throwaway id prefix, reading no config, and with NO link schemes in its
// Info.plist (macOS reads them from the plist the moment it sees an app, whatever the running app registers).
const REH = (() => {
  const i = process.argv.indexOf("--rehearsal-out"), p = i < 0 ? "" : String(process.argv[i + 1] || "");
  if (i < 0) return "";
  if (!p.startsWith("/") || path.resolve(p) !== p || p.startsWith(root + "/") || p.startsWith("/Applications") || process.argv.includes("--release") || !process.argv.includes("--no-install")) throw new Error("--rehearsal-out takes a whole folder path outside this folder and /Applications, with --no-install, never with --release.");
  return p;
})();
const REH_PREFIX = "local.rehearsal";
const out = REH ? path.join(REH, ID.app) : path.join(root, "dist", ID.app);
const dest = "/Applications/" + ID.app;
// The new identity reaches a Mac only through the move (src/main/move.js), never by this script's install.
if (ID.key === "new" && !process.argv.includes("--no-install")) throw new Error("--identity new builds with --no-install: a Mac gets Switchboard through the move.");
const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit" });
// The user's config, read once: the app ids' prefix (lib/appid.js) and, after install, the add-ons list. Unreadable = {}.
// A release build (scripts/release.mjs passes --release) reads no config: the download carries the neutral ids.
let cfg = {}, cfgRead = false;
if (!process.argv.includes("--release") && !REH) try { cfg = JSON.parse(fs.readFileSync(path.join(crHome(os.homedir()), "config.json"), "utf8")) || {}; cfgRead = true; } catch { /* no config */ }
const idPrefix = REH ? REH_PREFIX : AppId.appIdPrefix(cfg);
const URL_TYPES = [{ CFBundleURLName: `${idPrefix}.${ID.id}.link`, CFBundleURLSchemes: ["controlroom", "switchboard"] }]; // both names read (src/lib/home.js SCHEMES)

// Electron 45+ has no install script: `npm install` leaves its runtime undownloaded until first use, so a fresh
// checkout has no Electron.app to copy. Its own install.js fetches it, and exits at once when it is already there.
run(process.execPath, [path.join(root, "node_modules/electron/install.js")]);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.dirname(out), { recursive: true });
run("ditto", [path.join(root, "node_modules/electron/dist/Electron.app"), out]);

const res = path.join(out, "Contents/Resources");
fs.rmSync(path.join(res, "default_app.asar"), { force: true });
fs.mkdirSync(path.join(res, "app"));
fs.copyFileSync(path.join(root, "package.json"), path.join(res, "app/package.json"));
fs.cpSync(path.join(root, "src"), path.join(res, "app/src"), { recursive: true });
// Main's run-time packages (the phone's passkey checks: @simplewebauthn/server and what it needs).
for (const rel of runtimeDeps(root)) fs.cpSync(path.join(root, rel), path.join(res, "app", rel), { recursive: true });
// The hooks Claude Code runs (src/keeper/hooks.md), run by this app's own binary as node, plus the script that adds the
// listening ones: a copy installed from the disk image has no source folder and may have no node.
fs.cpSync(path.join(root, "hooks"), path.join(res, "app/hooks"), { recursive: true });
fs.mkdirSync(path.join(res, "app/scripts"));
fs.copyFileSync(path.join(root, "scripts/add-listen-hooks.mjs"), path.join(res, "app/scripts/add-listen-hooks.mjs"));
// tmux inside the app (scripts/bundle-tmux.mjs: Homebrew's builds for macOS 26, downloaded once and checked). A
// release must carry it; a Mac building for itself with no network on its first build just goes without (it found
// tmux somewhere else to run agents at all). MIN_MACOS is also the Info.plist's LSMinimumSystemVersion below.
const MIN_MACOS = "26.0";
if (!bundleTmux(out, { run, minOs: MIN_MACOS }) && process.argv.includes("--release")) throw new Error("A release needs the tmux downloads (scripts/bundle-tmux.mjs); this build could not get them.");
// Voice dictation's speech helper (build/dictate.swift → Contents/Helpers/dictate; src/main/dictate.js runs it), built
// for MIN_MACOS with Xcode's compiler. A release must carry it; a Mac building for itself without the compiler goes
// without, and its app draws no mic (the state's `dictate` is false).
const dictateOut = path.join(out, "Contents/Helpers/dictate");
try {
  fs.mkdirSync(path.dirname(dictateOut), { recursive: true });
  execFileSync("xcrun", ["swiftc", "-O", "-parse-as-library", "-target", `arm64-apple-macos${MIN_MACOS}`, path.join(root, "build/dictate.swift"), "-o", dictateOut], { stdio: ["ignore", "ignore", "pipe"] });
} catch (e) {
  fs.rmSync(dictateOut, { force: true });
  if (process.argv.includes("--release")) throw new Error("A release needs the speech helper (build/dictate.swift), and it did not compile: " + String((e && e.stderr) || e).slice(0, 2000));
  console.log("No speech helper (Xcode's swiftc did not build it): this copy has no voice dictation.");
}
fs.copyFileSync(path.join(root, "build/icon.icns"), path.join(res, "electron.icns"));
// The version stamp (SPEC "Updates"): the running app watches it and offers Reload or Relaunch; it never restarts itself.
// A copy built from the shared repo (no shared.private.json: it never ships) also records where it came from, so it can
// offer "Update available" (src/main/source.js). His own app never gets a source: he is updated by H's installs.
// A release (the disk image) instead records its version and the feed it reads for the next one (src/main/release.js):
// it has no source folder, so it updates by download, never by git.
const stamp = Stamp.makeStamp(Stamp.readTree(root));
if (process.argv.includes("--release")) {
  stamp.release = { version: JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version, feed: process.env.CR_RELEASE_FEED || "" };
} else if (!fs.existsSync(path.join(root, "shared.private.json"))) {
  try { stamp.source = { dir: root, commit: execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() }; } catch { /* not a git checkout: no source */ }
}
// An old-identity build names the certificate the app it moves to must be signed by (src/main/move.js checks it): a
// release carries the pinned one; a Mac building for itself carries its own "Switchboard Local", or none ("").
const certLeaf = (name) => { try { const m = /SHA-1 hash: ([0-9A-F]{40})/i.exec(execFileSync("security", ["find-certificate", "-c", name, "-Z"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })); return m ? m[1].toLowerCase() : ""; } catch { return ""; } };
if (ID.key === "old") stamp.move = { leaf: process.argv.includes("--release") ? Identity.NEW_LEAF : certLeaf(Identity.NEW.cert) };
fs.writeFileSync(path.join(res, "app/build.json"), JSON.stringify(stamp));

const plist = path.join(out, "Contents/Info.plist");
// The version Finder's Get Info shows is Control Room's own (package.json), not the Electron runtime's.
const appVersion = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
for (const [key, val] of [["CFBundleName", ID.name], ["CFBundleDisplayName", ID.name],
  ["CFBundleIdentifier", `${idPrefix}.${ID.id}`], ["CFBundleShortVersionString", appVersion], ["CFBundleVersion", appVersion]]) {
  run("plutil", ["-replace", key, "-string", val, plist]);
}
// Local Network (SPEC "Links"): reaching the laptop (its SSH port, then ssh) needs his Allow in Privacy › Local Network.
// The tmux and its three libraries inside the app are built for macOS 26 (bundle-tmux.mjs reads each one's minos back
// and stops the build on a newer one), so Finder refuses an older Mac up front instead of the app opening with agents
// that can never start. Keep the number equal to MIN_MACOS above and install.sh's MIN_OS (a test reads all three).
run("plutil", ["-replace", "LSMinimumSystemVersion", "-string", "26.0", plist]);
run("plutil", ["-replace", "NSLocalNetworkUsageDescription", "-string", "Switchboard checks whether your laptop is here and opens links on it.", plist]);
// Voice dictation (SPEC "Voice dictation"): macOS shows this the first time the user clicks the mic.
run("plutil", ["-replace", "NSMicrophoneUsageDescription", "-string", "Switchboard listens only while you dictate a message. The words are made on this Mac.", plist]);
// Deep links (SPEC "Deep links"): macOS opens controlroom://… in this app. Navigation only; main checks every link.
if (!REH) run("plutil", ["-replace", "CFBundleURLTypes", "-json", JSON.stringify(URL_TYPES), plist]);
// Signed by the identity's own certificate ("Control Room Local" or "Switchboard Local") once scripts/make-signing-cert.mjs
// has added it (one identity across builds, so macOS keeps his keychain Always Allow); ad hoc otherwise.
const signId = process.env.CR_ADHOC ? "-" : (() => { try { execFileSync("security", ["find-certificate", "-c", ID.cert], { stdio: "ignore" }); return ID.cert; } catch { return "-"; } })();
run("codesign", ["--force", "--deep", "--sign", signId, out]);

if (!process.argv.includes("--no-install")) {
  // Copied beside the installed app, then swapped in: a failed copy never leaves /Applications without Control Room.
  swapInstall(out, dest, (from, to) => run("ditto", [from, to]));
  console.log("Installed " + dest);

  // Each add-on the user's config turns on may add its own install step (src/addons/<name>/build.mjs install()):
  // the link router's helper app is one, so a Mac without that add-on gets no /Applications/Link Router.app.
  const on = cfgRead ? Addons.parseAddonNames(cfg.addons) : [], listed = cfgRead && Array.isArray(cfg.addons);
  for (const name of on) {
    const step = path.join(root, "src", "addons", name, "build.mjs");
    if (fs.existsSync(step)) (await import(pathToFileURL(step).href)).install({ fs, path, run, signId, root, idPrefix });
  }
  // An add-on the config leaves out may clean up what its install step made (build.mjs uninstall(), when it has one).
  // Only when the config was read and holds an addons list: an unreadable config removes nothing.
  for (const name of listed ? Addons.parseAddonNames(fs.readdirSync(path.join(root, "src", "addons"))).filter((n) => !on.includes(n)) : []) {
    const step = path.join(root, "src", "addons", name, "build.mjs");
    const mod = fs.existsSync(step) ? await import(pathToFileURL(step).href) : {};
    if (typeof mod.uninstall === "function") mod.uninstall({ fs, path, run, root, idPrefix });
  }
}
