"use strict";
// The move to the app's new identity: the parts with no Electron in them (SPEC "The move: the switch"). The old app
// places the new one beside itself, writes a TICKET and exits; a detached shell (shellScript) opens the new app; the
// new app takes the settings in at its first start (takeIn), before Electron reads its folder. Whatever fails, the old
// app's own two folders are as they were: the settings folder is only ever COPIED, the home folder is renamed and can
// be renamed back. Node only (fs): never loaded by a page.
const fs = require("fs");
const path = require("path");
const H = require("./home");
const { projectDirName } = require("./sessions");
const { keeperClaudeMd } = require("./onboard");
const { carryOk } = require("./rehearsal");

const TICKET = "move-ticket.json"; // in the home folder: { v, state, from, to, fromExec, at, pid, uid, port, paused, hidden, why?, raw? }
const BACK = "move-back";          // beside it, written by the shell when it put the old app back
const BACKUPS = "move-backup";     // <home>/move-backup/<time>/: config.json + the settings folder's own files
const OLD_APP = "old-app";         // <new home>/old-app/: the old app, kept as the way back
const NEW_APP = "Switchboard.app";
const EXIT_S = 30;                 // the shell waits this long for the old app to be gone
const ANSWER_S = 90;               // … and this long for the new one to answer
const FRESH_MS = 10 * 60 * 1000;   // a ticket older than this was left by a try that died: never acted on
const KEEP_BACKUPS = 3;
const STATES = ["going", "taken", "done", "failed"];

// Not carried: Chromium's caches and its three lock files (each is rebuilt, and a lock names the old process).
const SKIP = new Set(["Cache", "Code Cache", "GPUCache", "GPUPersistentCache", "DawnCache", "DawnGraphiteCache", "DawnWebGPUCache",
  "GraphiteDawnCache", "ShaderCache", "GrShaderCache", "Crashpad", "blob_storage", "SingletonLock", "SingletonCookie", "SingletonSocket"]);

const lst = (p) => { try { return fs.lstatSync(p); } catch { return null; } };
const isLink = (p) => { const s = lst(p); return !!s && s.isSymbolicLink(); };
const isRealDir = (p) => { const s = lst(p); return !!s && s.isDirectory(); };
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return !!e && e.code === "EPERM"; } };
const absPath = (p) => typeof p === "string" && p.startsWith("/") && !/[\x00-\x1f]/.test(p);
const appPath = (p) => absPath(p) && p.endsWith(".app") && !p.endsWith("/.app");

// Why a step failed, in words for the user. Our own throws are already a sentence; a system error (a code, a failed
// command) never is, so it becomes one here and its raw line goes to move.log only.
const CODE_WHY = { EACCES: "this Mac didn't allow the settings to be changed", EPERM: "this Mac didn't allow the settings to be changed",
  EROFS: "the disk can't be written to", ENOSPC: "the disk is full", EDQUOT: "the disk is full" };
const rawLine = (e) => String((e && e.message) || e).split("\n")[0].slice(0, 200);
function plainWhy(e, other = "a step didn't work") {
  if (e && e.constructor === Error && !e.code && e.status === undefined && e.signal === undefined) return rawLine(e);
  return (e && Object.prototype.hasOwnProperty.call(CODE_WHY, e.code) && CODE_WHY[e.code]) || other;
}

const oldHomeOf = (home) => path.join(home, H.OLD_HOME);
const newHomeOf = (home) => path.join(home, H.NEW_HOME);
// The ticket is always named through the OLD home's path: before the move that is the folder, after it the link.
const ticketFile = (home) => path.join(oldHomeOf(home), TICKET);
const backFile = (home) => path.join(oldHomeOf(home), BACK);

function validTicket(t) {
  return !!t && typeof t === "object" && !Array.isArray(t) && STATES.includes(t.state) && appPath(t.from) && appPath(t.to) && t.from !== t.to &&
    Number.isInteger(t.pid) && t.pid > 1 && Number.isInteger(t.uid) && t.uid >= 0 && Number.isInteger(t.port) && t.port > 0 && t.port < 65536 &&
    Number.isFinite(t.at) && Array.isArray(t.paused) && t.paused.every((j) => j && typeof j.label === "string" && /^[A-Za-z0-9._-]+$/.test(j.label) && absPath(j.plist));
}
function readTicket(home) {
  try { const t = JSON.parse(fs.readFileSync(ticketFile(home), "utf8")); return validTicket(t) ? t : null; } catch { return null; }
}
// One line, no spaces: the shell reads the state with grep.
function writeTicket(home, t) {
  if (!validTicket(t)) throw new Error("the move's ticket is not whole");
  const file = ticketFile(home);
  fs.writeFileSync(file + ".tmp", JSON.stringify(t), { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
}
const dropTicket = (home) => { for (const f of [ticketFile(home), backFile(home)]) { try { fs.rmSync(f, { force: true }); } catch { /* read again next start */ } } };

// ---------- the copy ----------
// The settings folder's own files: everything but SKIP at its top, and only files, folders and links (never a socket).
function copyOwn(from, to) {
  fs.cpSync(from, to, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, errorOnExist: true, force: false,
    filter: (src) => {
      const rel = path.relative(from, src);
      if (rel && SKIP.has(rel.split(path.sep)[0])) return false;
      const s = lst(src);
      return !!s && (s.isFile() || s.isDirectory() || s.isSymbolicLink());
    } });
}

// Step 2, by the old app: config.json and the settings folder's own files, to <home>/move-backup/<stamp>/. Only the
// newest KEEP_BACKUPS stay. → the backup's folder.
function backup({ home, appData, stamp }) {
  const root = path.join(oldHomeOf(home), BACKUPS), dest = path.join(root, String(stamp));
  fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
  const cfg = path.join(oldHomeOf(home), "config.json");
  if (fs.existsSync(cfg)) fs.copyFileSync(cfg, path.join(dest, "config.json"));
  const data = path.join(appData, H.OLD_DATA);
  if (isRealDir(data)) copyOwn(data, path.join(dest, "settings"));
  const all = fs.readdirSync(root).filter((n) => isRealDir(path.join(root, n))).sort();
  for (const n of all.slice(0, Math.max(0, all.length - KEEP_BACKUPS))) if (n !== String(stamp)) fs.rmSync(path.join(root, n), { recursive: true, force: true });
  return dest;
}

// ---------- step 7, by the new app, before Electron is ready ----------
// A hook that ran between the rename and the link made the old folder again (hooks/cr-hook.mjs makes it when missing).
// What it wrote goes into the real folder: a new file moves in, a log's lines are added, anything else already there
// is kept as it was (the stray copy is seconds old).
function mergeStray(stray, into) {
  for (const name of fs.readdirSync(stray)) {
    const a = path.join(stray, name), b = path.join(into, name), s = lst(a), have = lst(b);
    if (!s) continue;
    if (!have) { fs.renameSync(a, b); continue; }
    if (s.isDirectory() && have.isDirectory()) { mergeStray(a, b); continue; }
    if (s.isFile() && have.isFile() && /\.(jsonl|log)$/.test(name)) fs.appendFileSync(b, fs.readFileSync(a));
  }
  fs.rmSync(stray, { recursive: true, force: true });
}
function linkHome(oldHome, newHome) {
  for (let i = 0; ; i++) {
    try { fs.symlinkSync(H.NEW_HOME, oldHome); return; } catch (e) {
      if (!e || e.code !== "EEXIST" || i >= 2) throw e;
      if (isLink(oldHome)) { if (fs.readlinkSync(oldHome) === H.NEW_HOME) return; fs.unlinkSync(oldHome); } else mergeStray(oldHome, newHome);
    }
  }
}

// Claude Code keeps an agent's chats and memory in a folder named after the agent's REAL folder. An agent living inside
// the home folder (the keeper) is under a new real path from here on, so its chats' new folder name becomes a link to
// the folder they are in: nothing is moved, and an app that is put back finds them where they were. A name already
// taken is left alone, and no failure here stops a move. → the links made
function linkChats({ home, oldHome, newHome }) {
  const projects = path.join(home, ".claude", "projects"), made = [];
  let names = [];
  try { names = fs.readdirSync(newHome).filter((n) => isRealDir(path.join(newHome, n))); } catch { return made; }
  for (const n of ["", ...names]) {
    const was = projectDirName(path.join(oldHome, n)), link = path.join(projects, projectDirName(path.join(newHome, n)));
    try { if (isRealDir(path.join(projects, was)) && !lst(link)) { fs.symlinkSync(was, link); made.push(link); } } catch { /* its older chats stay under the old name */ }
  }
  return made;
}

// → { ok: true, took: false } nothing to do (no ticket, not this app's, not waiting, too old)
//   { ok: true, took: true }  both folders are under their new names, marked; the ticket says "taken"
//   { ok: false, error }      everything it changed is put back and the ticket says "failed": the caller exits non-zero
function takeIn({ home, appData, bundle, version = "", alive = pidAlive, now = Date.now, cp = copyOwn }) {
  const t = readTicket(home);
  if (!t || t.state !== "going" || t.to !== bundle || Math.abs(now() - t.at) > FRESH_MS) return { ok: true, took: false };
  const oldHome = oldHomeOf(home), newHome = newHomeOf(home);
  const oldData = path.join(appData, H.OLD_DATA), newData = path.join(appData, H.NEW_DATA), staging = newData + ".taking";
  const undo = [];
  try {
    if (alive(t.pid)) throw new Error("the old app was still running");
    if (!isRealDir(oldHome)) throw new Error("the app's home folder was not where it should be");
    // A folder already under a new name with no mark of ours (another program's, or a Switchboard opened by hand
    // before the move): set aside, never deleted, and put back if this fails.
    for (const dir of [newData, newHome]) {
      if (!lst(dir)) continue;
      const aside = `${dir}.before-move-${now()}`;
      fs.renameSync(dir, aside);
      undo.push(() => fs.renameSync(aside, dir));
    }
    fs.rmSync(staging, { recursive: true, force: true });
    undo.push(() => fs.rmSync(staging, { recursive: true, force: true }));
    if (isRealDir(oldData)) cp(oldData, staging); else fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
    fs.renameSync(staging, newData);
    undo.push(() => fs.rmSync(newData, { recursive: true, force: true }));
    fs.renameSync(oldHome, newHome);
    undo.push(() => { if (isLink(oldHome)) fs.unlinkSync(oldHome); else if (isRealDir(oldHome)) mergeStray(oldHome, newHome); fs.renameSync(newHome, oldHome); });
    linkHome(oldHome, newHome);
    const chats = linkChats({ home, oldHome, newHome });
    undo.push(() => { for (const l of chats) if (isLink(l)) fs.unlinkSync(l); });
    // The mark, last: from here on every caller of lib/home.js gets the new folders.
    const mark = JSON.stringify({ from: t.from, at: now(), version: String(version) }) + "\n";
    fs.writeFileSync(path.join(newData, H.MARK), mark, { mode: 0o600 });
    fs.writeFileSync(path.join(newHome, H.MARK), mark, { mode: 0o600 });
    undo.push(() => fs.rmSync(path.join(newHome, H.MARK), { force: true }));
    writeTicket(home, { ...t, state: "taken" });
    return { ok: true, took: true };
  } catch (e) {
    const error = plainWhy(e, "the settings couldn't be moved over"), raw = rawLine(e);
    for (const u of undo.reverse()) { try { u(); } catch { /* the shell's own put-back covers what is left */ } }
    try { writeTicket(home, { ...t, state: "failed", why: error, ...(raw !== error ? { raw } : {}) }); } catch { /* the shell waits its full time instead */ }
    return { ok: false, error, ...(raw !== error ? { raw } : {}) };
  }
}

// ---------- a new-identity app started with no move under way (SPEC "The move: two builds") ----------
// → "moved"    a mark is there: this Mac moved, or was set up as Switchboard. Nothing to do.
//   "unmoved"  the old app's folders are here and unmarked: this app must not run over them (the caller says so and quits).
//   "fresh"    a Mac that never had the old app: both folders are made under their new names and marked, so every
//              caller of lib/home.js gets them from this first start on.
// An unmarked folder already under a new name is some other program's: set aside, never deleted, as in takeIn.
function freshStart({ home, appData, version = "", now = Date.now }) {
  const newHome = newHomeOf(home), newData = path.join(appData, H.NEW_DATA);
  if (fs.existsSync(path.join(newHome, H.MARK)) || fs.existsSync(path.join(newData, H.MARK))) return "moved";
  if (lst(oldHomeOf(home)) || lst(path.join(appData, H.OLD_DATA))) return "unmoved";
  for (const dir of [newData, newHome]) if (lst(dir)) fs.renameSync(dir, `${dir}.before-move-${now()}`);
  const mark = JSON.stringify({ from: "", at: now(), version: String(version) }) + "\n";
  for (const dir of [newData, newHome]) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(dir, H.MARK), mark, { mode: 0o600 }); }
  return "fresh";
}
const UNMOVED = "This Mac still has Control Room and its settings. Open Control Room: it becomes Switchboard from there, keeping everything. Switchboard will now quit.";

// ---------- steps 6 and R: the detached shell ----------
const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
const reEsc = (s) => String(s).replace(/[.[\]{}()*+?^$|\\]/g, "\\$&");
// "" when anything in the ticket is not what it should be: nothing is run from a ticket that does not read whole.
// openEnv: "NAME=value" pairs every app opened here gets (a rehearsal's switch, lib/rehearsal.js carry); none otherwise.
function shellScript(t, { home, appData, openEnv = [] }) {
  if (!validTicket(t) || !absPath(home) || !absPath(appData) || !Array.isArray(openEnv) || !openEnv.every(carryOk)) return "";
  const oh = shq(oldHomeOf(home)), nh = shq(newHomeOf(home)), nd = shq(path.join(appData, H.NEW_DATA));
  const ticket = shq(ticketFile(home)), to = shq(t.to), from = shq(t.from), open = `/usr/bin/open ${openEnv.map((v) => `--env ${shq(v)} `).join("")}${t.hidden === true ? "-g -j " : ""}`;
  const jobs = t.paused.map((j) => `/bin/launchctl bootstrap gui/${t.uid} ${shq(j.plist)} 2>/dev/null; `).join("");
  // R: end the new app, put the home folder back (it is ours only when the ticket is inside), drop the copied
  // settings (ours only when marked), start the paused jobs, leave the mark the old app reads, open the old app.
  const back = `/usr/bin/pkill -9 -f ${shq("^" + reEsc(t.to) + "/Contents/MacOS/")}; sleep 1; ` +
    `if [ -f ${nh}/${TICKET} ]; then [ -L ${oh} ] && rm -f ${oh}; [ -d ${oh} ] && mv ${oh} ${oh}.stray.$$; mv ${nh} ${oh}; fi; rm -f ${oh}/${H.MARK}; ` +
    `[ -f ${nd}/${H.MARK} ] && rm -rf ${nd}; rm -rf ${nd}.taking; ` +
    `${jobs}/bin/date > ${oh}/${BACK}; `;
  return `n=0; while kill -0 ${t.pid} 2>/dev/null && [ $n -lt ${EXIT_S} ]; do sleep 1; n=$((n+1)); done; ` +
    `if kill -0 ${t.pid} 2>/dev/null; then ${jobs}/bin/date > ${oh}/${BACK}; exit 1; fi; ` +
    `${open}${to}; n=0; while [ $n -lt ${ANSWER_S} ]; do ` +
    `/usr/bin/curl -s -m 3 -o /dev/null http://127.0.0.1:${t.port}/ && exit 0; ` +
    `/usr/bin/grep -q '"state":"failed"' ${ticket} 2>/dev/null && break; sleep 2; n=$((n+2)); done; ` +
    `${back}${open}${from}`;
}

// "Go Back" from a move that never settled, run by the new app: once it is gone, R as above. No job is started here:
// the job files name the new app by now, and the old app rewrites and loads them at its own start.
function goBackScript(t, { home, appData, pid, openEnv = [] }) {
  if (!Number.isInteger(pid) || pid < 2) return "";
  const whole = shellScript({ ...t, pid, paused: [] }, { home, appData, openEnv }), at = whole.indexOf("/usr/bin/pkill -9 -f ");
  return at < 0 ? "" : `n=0; while kill -0 ${pid} 2>/dev/null && [ $n -lt ${EXIT_S} ]; do sleep 1; n=$((n+1)); done; ${whole.slice(at)}`;
}

// ---------- step 8: the hook commands that name the old app ----------
// The app's own scripts: hooks/cr-*.mjs and the optional hooks/templates/*.mjs (src/keeper/hook-templates.md).
const SCRIPT = "(?:cr-[a-z]+|hooks\\/templates\\/[a-z0-9-]+)\\.mjs", SCRIPT_RE = new RegExp(SCRIPT);
// Only a command that runs one of them from inside `from` is touched: the binary's own path first (its name changes
// with the app), then the folder. Hooks that name another place (a source folder) are left exactly as they are.
// → { settings (a new object), repointed }
function repointHooks(settings, { from, to, fromExec = "", toExec = "" }) {
  const out = JSON.parse(JSON.stringify(settings && typeof settings === "object" && !Array.isArray(settings) ? settings : {}));
  let repointed = 0;
  const fix = (h) => {
    if (!h || typeof h.command !== "string" || !SCRIPT_RE.test(h.command) || !h.command.includes(from + "/")) return;
    let c = h.command;
    if (fromExec && toExec) c = c.split(fromExec).join(toExec);
    c = c.split(from + "/").join(to + "/");
    if (c !== h.command) { h.command = c; repointed++; }
  };
  if (out.hooks && typeof out.hooks === "object") for (const groups of Object.values(out.hooks)) if (Array.isArray(groups)) for (const g of groups) if (g && Array.isArray(g.hooks)) g.hooks.forEach(fix);
  fix(out.statusLine);
  return { settings: out, repointed };
}
// Every command running one of the app's scripts in the settings, as { command, names(dir) }: for "does any hook still name the old app".
function hookCommands(settings) {
  const s = settings && typeof settings === "object" ? settings : {}, out = [];
  const take = (h) => { if (h && typeof h.command === "string" && SCRIPT_RE.test(h.command)) out.push(h.command); };
  if (s.hooks && typeof s.hooks === "object") for (const groups of Object.values(s.hooks)) if (Array.isArray(groups)) for (const g of groups) if (g && Array.isArray(g.hooks)) g.hooks.forEach(take);
  take(s.statusLine);
  return out;
}
// The app's script files one command names (quoted either way, or bare): for "is every hook's script there".
function hookScripts(command) {
  const out = [];
  for (const m of String(command || "").matchAll(new RegExp(`"(/[^"]*${SCRIPT})"|'(/[^']*${SCRIPT})'|(/\\S*${SCRIPT})`, "g"))) out.push(m[1] || m[2] || m[3]);
  return out;
}

// The keeper folder's CLAUDE.md, written once at setup (lib/onboard.js keeperClaudeMd), names the old app's folder.
// → its new text, or null when nothing in it changes. Still the text setup wrote (either name): today's text. One the
// user or the keeper has edited: only the app's path changes, never their words.
const flat = (s) => String(s).replace(/\s+/g, " ").trim();
function keeperGuide(text, { from, to }) {
  const dir = (b) => `${b}/Contents/Resources/app`, was = keeperClaudeMd(dir(from));
  const older = was.replace(/Switchboard/g, "Control Room"); // before 0.1.139
  const own = [was, older].some((t) => flat(t) === flat(text));
  const next = own ? keeperClaudeMd(dir(to)) : String(text).split(from + "/").join(to + "/");
  return next === text ? null : next;
}

// ---------- step 9: the old app steps aside ----------
// The old app goes to <new home>/old-app/ (the way back) and a link under its old path points at the new app, so a
// script, a guide or a running agent that still names the old path reaches the new one. → { ok, oldApp } | { ok: false, error }
function settleOld({ home, from, to }) {
  const keep = path.join(newHomeOf(home), OLD_APP), oldApp = path.join(keep, path.basename(from));
  try {
    if (isLink(from)) return { ok: true, oldApp: fs.existsSync(oldApp) ? oldApp : null };
    if (!isRealDir(from)) return { ok: true, oldApp: null };
    if (!fs.existsSync(path.join(newHomeOf(home), H.MARK))) throw new Error("this Mac's home folder has not moved");
    fs.rmSync(keep, { recursive: true, force: true });
    fs.mkdirSync(keep, { recursive: true, mode: 0o700 });
    fs.renameSync(from, oldApp);
    try { fs.symlinkSync(path.dirname(from) === path.dirname(to) ? path.basename(to) : to, from); }
    catch (e) { fs.renameSync(oldApp, from); throw e; }
    return { ok: true, oldApp };
  } catch (e) { return { ok: false, error: plainWhy(e, "it couldn't be moved"), raw: rawLine(e) }; }
}

module.exports = { TICKET, BACK, BACKUPS, OLD_APP, NEW_APP, EXIT_S, ANSWER_S, FRESH_MS, SKIP, ticketFile, backFile, validTicket, readTicket, writeTicket,
  dropTicket, copyOwn, backup, mergeStray, takeIn, freshStart, UNMOVED, shellScript, goBackScript, isRealDir, repointHooks, hookCommands, hookScripts, linkChats, keeperGuide, settleOld, pidAlive, plainWhy };
