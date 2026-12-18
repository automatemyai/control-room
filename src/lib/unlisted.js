"use strict";
// Unlisted browsers (SPEC "Browser live view › Unlisted Chrome"): an automation Chrome that never wrote a registry entry
// still shows, so nothing hides (ruled 2026-11-13 8:58 AM CST: every browser shows until it is fully closed; no RAM
// leaks). Pure: main hands in `ps -axo pid=,ppid=,rss=,etime=,command=` and the live registry entries.
// 🚨 Listed, never viewed: no port is read and nothing connects to it. A live view needs a registry entry (the
// launcher writes one); this list only names what skipped it, with its age and memory.

// A Chrome-family main process: Google Chrome (+ for Testing, Canary), Playwright's Chromium, the headless shell.
const BIN_RE = /\/(Google Chrome(?: for Testing| Canary)?|Chromium|chrome-headless-shell|headless_shell)(?=\s|$)/;
const MAX_LINES = 5000;

// "[[dd-]hh:]mm:ss" → seconds, or null.
function etimeSecs(s) {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(String(s || ""));
  if (!m) return null;
  return (+(m[1] || 0)) * 86400 + (+(m[2] || 0)) * 3600 + (+m[3]) * 60 + (+m[4]);
}

// One flag's value from a command line: --name=value (value up to the next " --", so a path with spaces survives).
function flagOf(cmd, name) {
  const i = cmd.indexOf(`--${name}=`);
  if (i < 0) return null;
  const rest = cmd.slice(i + name.length + 3);
  const end = rest.search(/ --[a-z]/);
  return (end < 0 ? rest : rest.slice(0, end)).trim() || null;
}

// The profile's short name for a row: the folder's last part, a Playwright temp profile as "temporary".
function profileName(dir) {
  if (!dir) return "temporary";
  const base = dir.replace(/\/+$/, "").split("/").pop() || "";
  if (/^playwright_/.test(base) || /^\/(private\/)?var\/folders\//.test(dir)) return "temporary";
  return base.slice(0, 60) || "temporary";
}

// ps text + live entries ([{ pid, profileDir }]) → the automation Chromes no entry covers, oldest first:
// [{ pid, profile, headless, mb, ageSecs }]. Automation = a --user-data-dir, a remote-debugging flag or --headless;
// The user's own Chrome (none of those) is never listed. Covered = an entry's pid is the Chrome or its parent (a hold
// process), or an entry names its --user-data-dir. mb sums the Chrome and every process under it.
function rowsOf(psText) {
  const rows = [];
  for (const line of String(psText || "").split("\n").slice(0, MAX_LINES)) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line);
    if (m) rows.push({ pid: +m[1], ppid: +m[2], rss: +m[3], etime: m[4], cmd: m[5] });
  }
  return rows;
}
const isHeadless = (cmd) => / --headless(=|\s|$)/.test(cmd) || /headless_shell|chrome-headless-shell/.test(cmd);
const trimDir = (d) => String(d).replace(/\/+$/, "");
function unlistedChromes(psText, listed) {
  const rows = rowsOf(psText);
  const kids = new Map();
  for (const r of rows) { if (!kids.has(r.ppid)) kids.set(r.ppid, []); kids.get(r.ppid).push(r); }
  const kb = (r, seen = new Set()) => {
    if (seen.has(r.pid)) return 0;
    seen.add(r.pid);
    return r.rss + (kids.get(r.pid) || []).reduce((s, k) => s + kb(k, seen), 0);
  };
  const pids = new Set((listed || []).map((e) => e && e.pid).filter(Number.isInteger));
  const dirs = new Set((listed || []).map((e) => e && e.profileDir).filter((d) => typeof d === "string").map((d) => d.replace(/\/+$/, "")));
  const out = [];
  for (const r of rows) {
    if (!BIN_RE.test(r.cmd) || / --type=/.test(r.cmd)) continue;
    const dir = flagOf(r.cmd, "user-data-dir");
    const headless = isHeadless(r.cmd);
    if (!dir && !headless && !/ --remote-debugging-(port|pipe)/.test(r.cmd)) continue; // The user's own Chrome
    if (pids.has(r.pid) || pids.has(r.ppid) || (dir && dirs.has(dir.replace(/\/+$/, "")))) continue;
    out.push({ pid: r.pid, profile: profileName(dir), headless, mb: Math.round(kb(r) / 1024), ageSecs: etimeSecs(r.etime) });
  }
  return out.sort((a, b) => (b.ageSecs ?? 0) - (a.ageSecs ?? 0));
}

// "3 h", "12 min", "40 s" for a row.
// ps text + live entries ([{ id, pid, profileDir }]) → the ids whose Chrome runs with a visible window (SPEC "Visible
// window note"). An entry's Chrome is a Chrome-family main process whose pid or parent is the entry's pid, or whose
// --user-data-dir is the entry's profileDir (the same match unlistedChromes covers by). Headed = any of its Chromes runs
// without --headless. No Chrome found → not listed (a closed browser is never noted).
function headedIds(psText, entries) {
  const chromes = rowsOf(psText).filter((r) => BIN_RE.test(r.cmd) && !/ --type=/.test(r.cmd));
  const out = new Set();
  for (const e of entries || []) {
    if (!e || typeof e.id !== "string") continue;
    const dir = typeof e.profileDir === "string" ? trimDir(e.profileDir) : null;
    const mine = chromes.filter((r) => (Number.isInteger(e.pid) && (r.pid === e.pid || r.ppid === e.pid)) || (dir && trimDir(flagOf(r.cmd, "user-data-dir") || "") === dir));
    if (mine.some((r) => !isHeadless(r.cmd))) out.add(e.id);
  }
  return out;
}

function ageWords(secs) {
  if (!Number.isFinite(secs)) return "";
  if (secs >= 86400) return `${Math.floor(secs / 86400)} d`;
  if (secs >= 3600) return `${Math.floor(secs / 3600)} h`;
  if (secs >= 60) return `${Math.floor(secs / 60)} min`;
  return `${secs} s`;
}

module.exports = { unlistedChromes, headedIds, etimeSecs, flagOf, ageWords };
