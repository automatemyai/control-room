#!/usr/bin/env node
// Template "quietBrowser" (keeper hook-templates.md), on PreToolUse for Bash (and Edit|Write|MultiEdit when codeDoor
// is set): a command that would open a browser window IN FRONT (taking focus from whatever the user is typing in) is
// refused, with the quiet way to do it.
// Always refused: Playwright Test with --headed, --ui or --debug, or PWDEBUG / HEADED=1 set on it; `open` of a web
// link or of a browser app without -g (background). Allowed: headless runs, `open -g …`, and a window the user asked
// to see: start that one command with FOR_USER=1 (only when they asked for the window; a leading assignment on the
// segment that opens it, nowhere else). `bash -c '<text>'`, `eval <text>`, `echo <text> | bash` are checked as the
// commands they run; a heredoc body counts only when the heredoc feeds a code runner (node, tsx, bun, deno, python).
//
// Options (all off by default, so a Mac that sets none keeps the rule above):
//   forUser: false      FOR_USER=1 exempts nothing.
//   noOpenUrl: true     `open <http(s) link>` is refused even with -g (it goes to the user's default browser).
//   oneDoor: { say }    the Mac has ONE door for starting Chrome (say: where it is). Refused from the shell: open -a/-b
//                       naming Chrome (with -g too), a Chrome .app, a Chrome binary, `defaults write … app-bindings`
//                       naming Chrome (a desktop binding pulls the user to that desktop). Reading about one passes.
//   scripts: { doorWords?, exempt?, byHand?, runners? }   a script file run by node/tsx/ts-node/bun/deno (npx and
//                       run-one in front too), or inline code (-e / --eval / -p / a heredoc), that calls a chromium,
//                       webkit or firefox launch or launchPersistentContext with headless not literally true and none
//                       of doorWords is refused. exempt: absolute paths never refused; byHand: absolute paths always
//                       refused (they open in front by design). runners: the project's own runner names.
//   codeDoor: { words, skip? }   Edit|Write of a code file that ADDS a raw chromium, webkit or firefox launch,
//                       launchPersistentContext or connectOverCDP call, with no door word in the file, is refused.
//                       Tests (.test. .spec. /e2e/ /__tests__/) and paths matching a skip regex pass.
//   say: "<sentence>"   added to every refusal (e.g. where to ask for a site).
// Not seen: a script that launches only through an imported module.
import { readFileSync, realpathSync } from "node:fs";
import { basename } from "node:path";
import { main, deny, segments, leadingEnv, expand, regex } from "./_lib.mjs";

const BROWSER_APP = /^(google chrome|chrome|safari|arc|firefox|brave browser|brave|microsoft edge|chromium|opera|vivaldi)(\.app)?$/i;
const LAUNCH = /\b(chromium|webkit|firefox)\.(launch|launchPersistentContext)\(/;
const HEADED = /\bheadless\s*:(?!\s*true\b)|^\s*headless\s*,/m;
const RAW_CALL = /\b(chromium|webkit|firefox)\s*\.\s*(launch|launchPersistentContext|connectOverCDP)\s*\(/g;
const TEST_PATH = /(\.test\.|\.spec\.|\/e2e\/|\/__tests__\/)/;
const CODE_FILE = /\.(m|c)?[tj]sx?$|\.py$/;
const SCRIPT_FILE = /\.(m|c)?ts$|\.(m|c)?js$|\.tsx$/;
const CHROME_BIN = /(^|\/)(Google Chrome( for Testing| Canary)?|Chromium|chrome|google-chrome(-stable)?|chromium(-browser)?)$/;
const CODE_RUNNERS = new Set(["node", "tsx", "ts-node", "bun", "deno"]);
const FEEDS = new Set(["node", "tsx", "ts-node", "bun", "deno", "python", "python3"]);
const SHELLS = new Set(["bash", "sh", "zsh"]);
const WRAPPERS = new Set(["env", "time", "exec", "nohup", "command", "caffeinate", "sudo"]);
const OPEN_APP = new Set(["-a", "-na", "-an", "-b", "-nb", "-bn", "-ga", "-gna", "-nga", "-gb", "-bg"]);

const real = (p) => { try { return realpathSync(p); } catch { return p; } };
const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x) : []);

// A command → { text without heredoc bodies, bodies: [{ line, body }] }. A body ends at its tag alone on a line.
export function heredocs(cmd) {
  const lines = String(cmd || "").split("\n");
  const keep = [], bodies = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    keep.push(l);
    const re = /(?<!<)<<(-?)[ \t]*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2/g;
    let m;
    const tags = [];
    while ((m = re.exec(l))) tags.push({ dash: m[1] === "-", tag: m[3] });
    for (const t of tags) {
      const body = [];
      for (i++; i < lines.length && (t.dash ? lines[i].replace(/^\t+/, "") : lines[i]) !== t.tag; i++) body.push(lines[i]);
      bodies.push({ line: l, body: body.join("\n") });
    }
  }
  return { text: keep.join("\n"), bodies };
}

// One simple command → { env (every NAME=value set on it), lead (its own leading assignments), w (the program and
// its words, wrappers, npx and runners dropped) }.
export function unwrap(words, runners = []) {
  const first = leadingEnv(words);
  const env = { ...first.env };
  let w = first.rest;
  for (let k = 0; k < 8 && w.length; k++) {
    const b = basename(w[0]);
    if (WRAPPERS.has(b)) { w = w.slice(1); while (w.length && w[0].startsWith("-")) w = w.slice(1); const e = leadingEnv(w); Object.assign(env, e.env); w = e.rest; continue; }
    if (b === "nice") { let i = 1; while (i < w.length && w[i].startsWith("-")) i += w[i] === "-n" ? 2 : 1; w = w.slice(i); continue; }
    if (b === "node" && w[1] && basename(w[1]) === "run-one.mjs") { w = w.slice(2); continue; }
    if (b === "run-one.mjs" || runners.includes(b)) { w = w.slice(1); continue; }
    if (b === "npx" || b === "bunx" || b === "pnpm" || b === "yarn") {
      w = w.slice(1);
      if (b === "pnpm" && (w[0] === "exec" || w[0] === "dlx")) w = w.slice(1);
      while (w.length && w[0].startsWith("-")) w = w.slice(1);
      continue;
    }
    break;
  }
  return { env, lead: first.env, w };
}

export function inFront(text, doors = []) {
  const s = String(text || "");
  return LAUNCH.test(s) && HEADED.test(s) && !doors.some((d) => s.includes(d));
}

function chromeStart(w) {
  const b = basename(w[0] || "");
  if (b === "defaults") return w.includes("write") && w.some((x) => x.includes("app-bindings")) && w.some((x) => /chrome/i.test(x)) ? "binding" : null;
  if (b === "open") {
    for (let i = 1; i < w.length; i++) {
      if (OPEN_APP.has(w[i]) && /chrom/i.test(w[i + 1] || "")) return "door";
      if (/Google Chrome|Chromium/.test(w[i]) && /\.app\/?$/.test(w[i])) return "door";
    }
    return null;
  }
  if (CHROME_BIN.test(w[0] || "") || (/\.app\/Contents\/MacOS\//.test(w[0] || "") && /chrom/i.test(w[0] || ""))) return "door";
  return null;
}

function scriptRefused(path, cwd, sc) {
  const p = real(expand(path, cwd));
  if (list(sc.byHand).some((x) => real(expand(x)) === p)) return true;
  if (list(sc.exempt).some((x) => real(expand(x)) === p)) return false;
  try { return inFront(readFileSync(p, "utf8"), list(sc.doorWords)); } catch { return false; }
}

// The command → the kind of refusal, or null.
export function why(command, opts = {}, cwd = process.cwd(), depth = 0) {
  const sc = opts.scripts && typeof opts.scripts === "object" ? opts.scripts : null;
  const runners = sc ? list(sc.runners) : [];
  const { text, bodies } = heredocs(command);
  if (sc) {
    for (const { line, body } of bodies) {
      if (segments(line).some((seg) => FEEDS.has(basename(unwrap(seg, runners).w[0] || ""))) && inFront(body, list(sc.doorWords))) return "script";
    }
  }
  const segs = segments(text);
  for (let si = 0; si < segs.length; si++) {
    const { env, lead, w } = unwrap(segs[si], runners);
    if (!w.length) continue;
    const b = basename(w[0]);
    if (b === "cd" && w[1]) { cwd = expand(w[1], cwd); continue; }
    if (opts.forUser !== false && lead.FOR_USER === "1") continue;
    // Text a shell runs: bash -c '<text>', eval <text>, echo <text> | bash.
    if (depth < 3) {
      let fed = null;
      if (SHELLS.has(b)) { const i = w.findIndex((x, j) => j > 0 && /^-[a-z]*c[a-z]*$/.test(x)); fed = i > 0 ? w[i + 1] || null : null; }
      else if (b === "eval") fed = w.slice(1).join(" ");
      else if ((b === "echo" || b === "printf") && segs[si + 1] && segs[si + 1].length === 1 && SHELLS.has(basename(segs[si + 1][0]))) fed = w.slice(1).join(" ");
      if (fed) { const hit = why(fed, opts, cwd, depth + 1); if (hit) return hit; }
    }
    if (opts.oneDoor) { const hit = chromeStart(w); if (hit) return hit; }
    if (b === "playwright" && w[1] === "test") {
      if (w.some((x) => x === "--headed" || x === "--ui" || x === "--debug")) return "playwright";
      if (env.PWDEBUG || env.HEADED === "1") return "playwright";
    }
    if (b === "open") {
      const args = w.slice(1);
      if (opts.noOpenUrl && args.some((x) => /^https?:\/\//i.test(x))) return "openUrl";
      if (!args.includes("-g")) {
        const ai = args.findIndex((x) => x === "-a" || x === "-na");
        if (ai >= 0 && BROWSER_APP.test(String(args[ai + 1] || "").replace(/^.*\//, ""))) return "app";
        if (args.some((x) => /^https?:\/\//i.test(x))) return "page";
      }
    }
    if (sc && CODE_RUNNERS.has(b)) {
      const ei = w.findIndex((x) => x === "-e" || x === "--eval" || x === "-p" || x === "--print");
      if (ei > 0 && inFront(w[ei + 1], list(sc.doorWords))) return "script";
      for (const x of w.slice(1)) if (!x.startsWith("-") && SCRIPT_FILE.test(x) && scriptRefused(x, cwd, sc)) return "script";
    }
  }
  return null;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Edit|Write|MultiEdit that adds a raw launch to a code file with no door word in it → true.
export function addsRawLaunch(tool, ti, cd) {
  const path = String(ti.file_path || "");
  if (!CODE_FILE.test(path) || TEST_PATH.test(path)) return false;
  if (list(cd.skip).some((s) => { const r = regex(s); return r && r.test(path); })) return false;
  let old = "";
  try { old = readFileSync(path, "utf8"); } catch { /* a new file */ }
  const n = (s) => (String(s || "").match(RAW_CALL) || []).length;
  let added = false, after = old;
  const edit = (a, b) => { if (n(b) > n(a)) added = true; after = a ? after.replace(a, () => b) : after + b; };
  if (tool === "Write") { after = String(ti.content || ""); added = n(after) > n(old); }
  else if (tool === "Edit") edit(String(ti.old_string || ""), String(ti.new_string || ""));
  else if (tool === "MultiEdit") for (const e of Array.isArray(ti.edits) ? ti.edits : []) edit(String((e && e.old_string) || ""), String((e && e.new_string) || ""));
  else return false;
  return added && !list(cd.words).some((d) => new RegExp(`\\b${escape(d)}\\b`).test(after));
}

const TEXT = {
  playwright: "Playwright with a visible window takes focus from the user. Playwright Test stays headless (no --headed, --ui, --debug).",
  page: "a web page opened in front takes focus from the user. Fetch it headless, or add -g to open so it stays in the background.",
  app: "a browser opened in front takes focus from the user. Run it headless, or add -g to open so it stays in the background.",
  openUrl: "`open <link>` sends the page to the user's default browser and takes focus. Fetch it headless, or open a window through the Mac's browser door.",
  door: "every Chrome launch goes through this Mac's ONE browser door, so it opens off the user's screen and shows in Control Room. Starting Chrome from the shell (open -a Chrome, a Chrome binary or .app) skips it.",
  binding: "a desktop assignment for Chrome (com.apple.spaces app-bindings) pulls the user to that desktop on every Chrome launch.",
  script: "this script or inline code launches a browser that is not headless, so its window opens in front and takes the user's typing. Run it headless, or launch through the Mac's browser door.",
  code: "this adds a raw browser launch (launch, launchPersistentContext or connectOverCDP) with no browser door in the file. Every launch goes through the door, so it stays off the user's screen and shows in Control Room.",
};

export function decide(input, opts = {}) {
  const tool = input.tool_name;
  let kind = null;
  if (tool === "Bash") kind = why((input.tool_input || {}).command, opts, input.cwd || process.cwd());
  else if ((tool === "Edit" || tool === "Write" || tool === "MultiEdit") && opts.codeDoor && typeof opts.codeDoor === "object") {
    if (addsRawLaunch(tool, input.tool_input || {}, opts.codeDoor)) kind = "code";
  }
  if (!kind) return null;
  const front = kind === "playwright" || kind === "page" || kind === "app";
  const door = !front && opts.oneDoor && typeof opts.oneDoor.say === "string" && opts.oneDoor.say ? ` The door: ${opts.oneDoor.say}` : "";
  const user = front && opts.forUser !== false ? " Only when the user asked to see this window: start the command with FOR_USER=1." : "";
  const say = typeof opts.say === "string" && opts.say ? ` ${opts.say}` : "";
  return deny(`Refused: ${TEXT[kind]}${door}${user}${say}`);
}

main(import.meta, "quietBrowser", decide);
