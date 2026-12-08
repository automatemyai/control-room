// Puts tmux inside the app so a copy installed from the disk image needs no Homebrew (src/lib/bundled.js finds it,
// after any tmux the user already has). Copied from this Mac's Homebrew tmux:
//   Contents/Helpers/tmux                 the program
//   Contents/Frameworks/<lib>.dylib       libevent, utf8proc, jemalloc, each pointed at by @executable_path
// Homebrew's ncurses is NOT copied: tmux only reads terminal descriptions with it (setupterm, tigetstr, …), which
// macOS's own /usr/lib/libncurses.5.4.dylib also has, and that one finds macOS's /usr/share/terminfo. Each copied
// file is re-signed ad hoc (a changed Mach-O will not run on Apple silicon unsigned); build-app signs the bundle after.
// Apple silicon only: Homebrew's tmux is arm64. → true when bundled, false when this Mac has no Homebrew tmux.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const SOURCE = "/opt/homebrew/bin/tmux";
const SYSTEM_NCURSES = "/usr/lib/libncurses.5.4.dylib";
const out = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" });

// otool -L lines → the dylib paths a Mach-O loads, minus its own id line.
export function linkedLibs(otoolText) {
  return String(otoolText).split("\n").slice(1).map((l) => l.trim().split(" (")[0]).filter(Boolean);
}
export const isHomebrew = (lib) => /^\/opt\/homebrew\//.test(lib);
export const isNcurses = (lib) => /\/libncursesw?\.\d+\.dylib$/.test(lib);

export function bundleTmux(app, { run, source = SOURCE } = {}) {
  if (!fs.existsSync(source)) return false;
  const helpers = path.join(app, "Contents/Helpers"), frameworks = path.join(app, "Contents/Frameworks");
  fs.mkdirSync(helpers, { recursive: true });
  const bin = path.join(helpers, "tmux");
  fs.copyFileSync(fs.realpathSync(source), bin);
  fs.chmodSync(bin, 0o755);
  const signed = [bin];
  for (const lib of linkedLibs(out("otool", ["-L", bin])).filter(isHomebrew)) {
    if (isNcurses(lib)) { run("install_name_tool", ["-change", lib, SYSTEM_NCURSES, bin]); continue; }
    const name = path.basename(lib), copy = path.join(frameworks, name);
    fs.copyFileSync(fs.realpathSync(lib), copy);
    fs.chmodSync(copy, 0o644);
    const extra = linkedLibs(out("otool", ["-L", copy])).filter(isHomebrew).filter((l) => l !== lib);
    if (extra.length) throw new Error(`${name} needs more Homebrew libraries: ${extra.join(", ")}`);
    run("install_name_tool", ["-id", `@executable_path/../Frameworks/${name}`, copy]);
    run("install_name_tool", ["-change", lib, `@executable_path/../Frameworks/${name}`, bin]);
    signed.push(copy);
  }
  const left = linkedLibs(out("otool", ["-L", bin])).filter(isHomebrew);
  if (left.length) throw new Error(`tmux still loads from Homebrew: ${left.join(", ")}`);
  for (const f of signed) run("codesign", ["--force", "--sign", "-", f]);
  return true;
}
