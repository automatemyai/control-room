// Puts tmux inside the app so a copy installed from the disk image needs no Homebrew (src/lib/bundled.js finds it,
// after any tmux the user already has).
//   Contents/Helpers/tmux                 the program
//   Contents/Frameworks/<lib>.dylib       libevent, utf8proc, jemalloc, each pointed at by @executable_path
// The four files come from Homebrew's own builds FOR THE OLDEST macOS THE APP RUNS ON (BOTTLES below: the "tahoe"
// bottles, built for macOS 26), not from this Mac's Homebrew: that one is built for this Mac's macOS, and a program
// built for a newer macOS will not start on an older one. Each download is pinned by its SHA-256 and kept in
// ~/Library/Caches/control-room-build, so only the first build needs the network. After the copy every file's
// "minos" (`vtool -show-build`) is read back and a file newer than `minOs` stops the build.
// Homebrew's ncurses is NOT copied: tmux only reads terminal descriptions with it (setupterm, tigetstr, …), which
// macOS's own /usr/lib/libncurses.5.4.dylib also has, and that one finds macOS's /usr/share/terminfo. Each copied
// file is re-signed ad hoc (a changed Mach-O will not run on Apple silicon unsigned); build-app signs the bundle after.
// Apple silicon only. → true when bundled, false when the downloads could not be had (no network on a first build).
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Homebrew's bottles for macOS 26 on Apple silicon (ghcr.io/v2/homebrew/core/<name>/manifests/<version> lists each
// one's digest under "<version>.arm64_tahoe"). To move to a newer tmux: change the version and digest, build, and
// read the build's minos line.
export const BOTTLES = [
  { name: "tmux", version: "3.7c", sha256: "7752f62ec95bf0e4ce2ff72b5d3a93ea0416f74011bfbd9a162e6313a9f21212" },
  { name: "libevent", version: "2.1.13_1", sha256: "a718c5bf998957d5c75e242ad4a0e42d86730d3321facbea282cc37cca74ff45" },
  { name: "utf8proc", version: "2.12.0", sha256: "8486e0373e5c6cb0d3e6363ed03628c92949eb2ae628e427e7b0344600d79156" },
  { name: "jemalloc", version: "5.4.0", sha256: "2d6b12cd49be74b19e4fbae76ee7d7cb8b9556bbc3ee8a16a001742ab866675b" },
];
const CACHE = path.join(os.homedir(), "Library", "Caches", "control-room-build", "bottles");
const SYSTEM_NCURSES = "/usr/lib/libncurses.5.4.dylib";
const out = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" });

// otool -L lines → the dylib paths a Mach-O loads, minus its own id line.
export function linkedLibs(otoolText) {
  return String(otoolText).split("\n").slice(1).map((l) => l.trim().split(" (")[0]).filter(Boolean);
}
// A library Homebrew owns: by its real folder, or by the stand-in a bottle carries until Homebrew installs it.
export const isHomebrew = (lib) => /^(\/opt\/homebrew|@@HOMEBREW_(PREFIX|CELLAR)@@)\//.test(lib);
export const isNcurses = (lib) => /\/libncursesw?\.\d+\.dylib$/.test(lib);
// "@@HOMEBREW_PREFIX@@/opt/libevent/lib/libevent_core-2.1.7.dylib" → that file inside the unpacked bottle, or null
// when the library belongs to no pinned bottle.
export function bottleFile(lib, dir, bottles = BOTTLES) {
  const m = /\/opt\/([^/]+)\/lib\/([^/]+\.dylib)$/.exec(String(lib));
  const b = m && bottles.find((x) => x.name === m[1]);
  return b ? path.join(dir, b.name, b.version, "lib", m[2]) : null;
}
// `vtool -show-build` text → the oldest macOS the file starts on ("26.0"), or "" when it names none.
export const minosOf = (vtoolText) => (/^\s*minos\s+(\d+(?:\.\d+)*)\s*$/m.exec(String(vtoolText)) || [])[1] || "";
// "27.0" newer than "26.0"? Compared number by number.
export function newerThan(a, b) {
  const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

const shaOf = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
// Every pinned bottle, downloaded once, checked against its SHA-256 and unpacked → the folder holding
// <name>/<version>/…; throws when one cannot be had or does not match.
export function fetchBottles({ cache = CACHE, bottles = BOTTLES } = {}) {
  fs.mkdirSync(cache, { recursive: true });
  for (const b of bottles) {
    const tar = path.join(cache, `${b.name}-${b.sha256.slice(0, 16)}.tar.gz`);
    if (!fs.existsSync(tar) || shaOf(tar) !== b.sha256) {
      const part = tar + ".part";
      // Homebrew's registry answers anonymous reads with this fixed bearer word.
      execFileSync("curl", ["-fsSL", "-m", "180", "-H", "Authorization: Bearer QQ==", "-o", part, `https://ghcr.io/v2/homebrew/core/${b.name}/blobs/sha256:${b.sha256}`], { stdio: ["ignore", "ignore", "pipe"] });
      if (shaOf(part) !== b.sha256) { fs.rmSync(part, { force: true }); throw new Error(`${b.name} ${b.version}: the download does not match its SHA-256`); }
      fs.renameSync(part, tar);
      fs.rmSync(path.join(cache, b.name, b.version), { recursive: true, force: true });
    }
    if (!fs.existsSync(path.join(cache, b.name, b.version))) execFileSync("tar", ["-xzf", tar, "-C", cache]);
  }
  return cache;
}

export function bundleTmux(app, { run, minOs, cache = CACHE } = {}) {
  let dir;
  try { dir = fetchBottles({ cache }); } catch (e) { console.log("tmux was not put inside the app: " + String(e.message || e).split("\n")[0]); return false; }
  const tmux = BOTTLES[0];
  const helpers = path.join(app, "Contents/Helpers"), frameworks = path.join(app, "Contents/Frameworks");
  fs.mkdirSync(helpers, { recursive: true });
  const bin = path.join(helpers, "tmux");
  fs.copyFileSync(path.join(dir, tmux.name, tmux.version, "bin", "tmux"), bin);
  fs.chmodSync(bin, 0o755);
  const signed = [bin];
  for (const lib of linkedLibs(out("otool", ["-L", bin])).filter(isHomebrew)) {
    if (isNcurses(lib)) { run("install_name_tool", ["-change", lib, SYSTEM_NCURSES, bin]); continue; }
    const from = bottleFile(lib, dir);
    if (!from) throw new Error(`tmux needs a library with no pinned bottle: ${lib}`);
    const name = path.basename(lib), copy = path.join(frameworks, name);
    fs.copyFileSync(fs.realpathSync(from), copy);
    fs.chmodSync(copy, 0o644);
    const extra = linkedLibs(out("otool", ["-L", copy])).filter(isHomebrew).filter((l) => path.basename(l) !== name);
    if (extra.length) throw new Error(`${name} needs more Homebrew libraries: ${extra.join(", ")}`);
    run("install_name_tool", ["-id", `@executable_path/../Frameworks/${name}`, copy]);
    run("install_name_tool", ["-change", lib, `@executable_path/../Frameworks/${name}`, bin]);
    signed.push(copy);
  }
  const left = linkedLibs(out("otool", ["-L", bin])).filter(isHomebrew);
  if (left.length) throw new Error(`tmux still loads from Homebrew: ${left.join(", ")}`);
  for (const f of signed) run("codesign", ["--force", "--sign", "-", f]);
  // The promise the app's Info.plist makes (LSMinimumSystemVersion): nothing inside needs a newer macOS than that.
  if (minOs) for (const f of signed) {
    const has = minosOf(out("vtool", ["-show-build", f]));
    if (!has || newerThan(has, minOs)) throw new Error(`${path.basename(f)} is built for macOS ${has || "?"}, newer than the app's oldest macOS ${minOs}`);
  }
  return true;
}
