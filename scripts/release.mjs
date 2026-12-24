#!/usr/bin/env node
// Cuts the downloadable disk image a new user opens: dist/release/Control Room-<version>.dmg, holding the app and an
// Applications shortcut to drag it onto (easy-install plan, step 1).
//   node scripts/release.mjs          build it; prints its path, size and SHA-256
//   node scripts/release.mjs --keep   also keep the temporary build folder (its path is printed)
//   --feed <https url>                 where the app looks for the next release (GitHub's
//                                      https://api.github.com/repos/<owner>/<repo>/releases/latest); or env
//                                      CR_RELEASE_FEED. Required: an image without one could never update itself, unless
//                                      --no-feed says so on purpose (each user's config updateFeed can still give one).
//   --source <https url> --author "Name <email>"
//                                      once the image is ready, refresh that public source repo with the same shared
//                                      copy (scripts/publish-source.mjs), so its code matches the download. Run
//                                      `gh release create` after: the new tag lands on that commit.
//   --identity new                     build the app's other identity instead: dist/release/Switchboard-<version>.dmg,
//                                      signed "Switchboard Local" (src/lib/identity.js). One commit, two images: run this
//                                      once per identity, each with its own --feed (and --source), then `gh release
//                                      create` on each repo. The old image names the new certificate (its build.json
//                                      `move.leaf`); the new image must be signed by exactly that one. Both are checked here.
// Bump package.json's version before each release: the app offers an update only for a higher version, and the
// release's tag must be that version (v1.2.3 or 1.2.3), with this image its only .dmg asset.
// The app is built from the SHARED copy only (scripts/shared-copy.mjs: word scan + gitleaks; any hit stops here),
// with a clean `npm ci`, the neutral app ids (build-app --release ignores this Mac's config) and this Mac's fixed
// signing certificate, "Control Room Local" (scripts/make-signing-cert.mjs; the key never leaves this Mac).
// 🚨 Never ad hoc: an ad hoc build's identity is its exact bytes, so on every other Mac each update was a new app to
// macOS, which asked for Desktop, Documents and Downloads again and forgot the keychain's Always Allow (reported
// 2026-12-14). With one certificate the identity is the app id plus that certificate, the same in every version;
// measured 2026-12-14: such a signature verifies and runs on a Mac that does not hold the certificate. The release
// stops if the built app's identity is a cdhash. `--adhoc` builds one on purpose (a Mac with no certificate).
// No Apple developer account, so the user's first open still goes through Privacy & Security › Open Anyway.
// Nothing is installed on this Mac: the image is laid out by dmgbuild (build/dmg/, pinned by checksum) from a
// throwaway Python environment in the temporary folder. Needs python3 on the PATH.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { publishSource } from "./publish-source.mjs";
import Identity from "../src/lib/identity.js";

const root = path.resolve(import.meta.dirname, "..");
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: "inherit", ...opts });
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const argAt = process.argv.indexOf("--feed");
const feed = argAt > 0 ? process.argv[argAt + 1] || "" : process.env.CR_RELEASE_FEED || "";
if (feed && !/^https:\/\/[^/\s]+\/\S+$/.test(feed)) { console.error("--feed must be an https link"); process.exit(2); }
// Every release says what it changed (src/keeper/whats-new.md, the keeper's briefing; README § What's new).
if (!new RegExp(`^## ${version.replace(/\./g, "\\.")}\\s*$`, "m").test(fs.readFileSync(path.join(root, "src/keeper/whats-new.md"), "utf8"))) {
  console.error(`src/keeper/whats-new.md has no "## ${version}" section: write what this release changes first.`); process.exit(2);
}
if (!feed && !process.argv.includes("--no-feed")) { console.error("Name the release feed: --feed <https url> (or --no-feed on purpose)."); process.exit(2); }
const opt = (n) => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1] || ""; };
const source = opt("--source"), author = opt("--author");
if (source != null && (!/^https:\/\/[^/\s]+\/\S+$/.test(source) || !/<[^<>\s]+@[^<>\s]+>\s*$/.test(author || ""))) {
  console.error('--source needs an https link and --author "Name <email>"'); process.exit(2);
}
const adhoc = process.argv.includes("--adhoc");
let ID;
try { ID = Identity.pick(process.argv); } catch (e) { console.error(e.message); process.exit(2); }
if (ID.key === "new" && adhoc) { console.error("--identity new is never ad hoc: no app would move to it."); process.exit(2); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cr-release-"));
const copy = path.join(tmp, "control-room");
const outDir = path.join(root, "dist", "release"), out = path.join(outDir, `${ID.name}-${version}.dmg`);

try {
  run(process.execPath, [path.join(root, "scripts/shared-copy.mjs"), "--out", copy]);
  run("npm", ["ci", "--no-audit", "--no-fund"], { cwd: copy });
  run(process.execPath, [path.join(copy, "scripts/build-app.mjs"), "--no-install", "--release", "--identity", ID.key], { cwd: copy, env: { ...process.env, ...(adhoc ? { CR_ADHOC: "1" } : {}), CR_RELEASE_FEED: feed } });
  const app = path.join(copy, "dist", ID.app);
  run("codesign", ["--verify", "--deep", "--strict", app]);
  // codesign prints the requirement on stdout and the rest on stderr.
  const req = execFileSync("codesign", ["-d", "-r-", app], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const fixed = /designated => identifier "[^"]+" and certificate leaf = H"[0-9a-f]{40}"/.test(req);
  if (!fixed && !adhoc) { console.error(`The built app's identity changes with every build (${req.trim() || "no requirement read"}). Run scripts/make-signing-cert.mjs first, or pass --adhoc on purpose.`); process.exit(1); }
  console.log("SIGNED: " + (fixed ? req.trim().replace(/^.*designated => /s, "") : "ad hoc (--adhoc)"));
  // The move's pin, both ends (SPEC "The move: two builds"): the old image must name the new certificate, and the new
  // image must be exactly what an old app will accept (the neutral id and that certificate).
  if (ID.key === "old") {
    const leaf = (JSON.parse(fs.readFileSync(path.join(app, "Contents/Resources/app/build.json"), "utf8")).move || {}).leaf;
    if (leaf !== Identity.NEW_LEAF) { console.error(`The built app does not name the new certificate (build.json move.leaf is ${JSON.stringify(leaf)}).`); process.exit(1); }
  } else {
    const want = Identity.requirement(Identity.movedId(`local.${Identity.OLD.id}`), Identity.NEW_LEAF);
    if (!want || !req.includes(`designated => ${want}`)) { console.error(`The built app is not the pinned identity.\n  want: ${want}\n  got:  ${req.trim()}`); process.exit(1); }
    run("codesign", ["--verify", "--deep", "--strict", `-R=${want}`, app]);
  }

  // The image's look (app left, Applications right, the arrow and the first-open line: build/dmg/) is written by
  // dmgbuild, pinned by checksum and installed into the temporary folder only. No Finder scripting: no macOS ask.
  const dmgDir = path.join(root, "build", "dmg"), venv = path.join(tmp, "venv");
  run("python3", ["-m", "venv", venv]);
  run(path.join(venv, "bin", "pip"), ["install", "--quiet", "--disable-pip-version-check", "--no-deps", "--require-hashes", "-r", path.join(dmgDir, "requirements.txt")]);
  fs.mkdirSync(outDir, { recursive: true });
  fs.rmSync(out, { force: true });
  run(path.join(venv, "bin", "dmgbuild"), ["-s", path.join(dmgDir, "settings.py"), "-D", "app=" + app, "-D", "background=" + path.join(dmgDir, "background.png"), ID.name, out]);
  run("hdiutil", ["verify", out]);

  const sha = crypto.createHash("sha256").update(fs.readFileSync(out)).digest("hex");
  console.log(`RELEASE READY: ${out}\n  ${(fs.statSync(out).size / 1e6).toFixed(1)} MB  sha256 ${sha}`);
  if (source != null) publishSource({ repo: source, author });
} finally {
  if (process.argv.includes("--keep")) console.log("kept " + tmp);
  else fs.rmSync(tmp, { recursive: true, force: true });
}
