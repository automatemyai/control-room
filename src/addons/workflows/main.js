"use strict";
// Workflows, main's side (SPEC "Workflows"): every ~5 s, lists each configured workflow's run folder (`*.json`, plain
// files only) and reads the files that changed since the last look. view() is what the snapshot carries as
// `workflows`: one strip per open run (lib.js stripOf). READ ONLY: no file is written, moved or removed, and nothing
// here reaches an agent.

const fs = require("fs");
const path = require("path");
const W = require("./lib");

const EVERY_MS = 5000, MAX_FILES = 400, MAX_BYTES = 256 * 1024;

// deps: { entries (lib.js parseWorkflows), now?(), leadTurnAt?(lead name) → ms | null, fsp? (tests) }
function createWorkflows(d = {}) {
  const entries = d.entries || [], now = d.now || Date.now, fsp = d.fsp || fs.promises;
  const seen = new Map(); // file path → { mtime, size, run | null }
  let found = [], at = 0, last = "[]", cur = [];

  async function readDir(entry) {
    let names = [];
    try { names = (await fsp.readdir(entry.dir)).filter((n) => n.endsWith(".json") && !n.startsWith(".")).sort().slice(-MAX_FILES); } catch { return []; }
    const runs = [];
    for (const n of names) {
      const file = path.join(entry.dir, n);
      let st = null;
      try { st = await fsp.lstat(file); } catch { /* gone between the listing and the look */ }
      if (!st || !st.isFile() || st.size > MAX_BYTES) { seen.delete(file); continue; }
      let c = seen.get(file);
      if (!c || c.mtime !== st.mtimeMs || c.size !== st.size) {
        let run = null;
        try { run = W.parseRun(await fsp.readFile(file, "utf8"), entry, n.slice(0, -5)); } catch { /* unreadable: not a run */ }
        c = { mtime: st.mtimeMs, size: st.size, run };
        seen.set(file, c);
      }
      if (c.run) runs.push({ run: c.run, mtime: c.mtime });
    }
    return runs;
  }

  // Reads when 5 s have passed (force: now) and recomputes the strips; true when they changed.
  async function poll(force = false) {
    const t = now();
    if (force || !at || t - at >= EVERY_MS) {
      at = t;
      const next = [];
      for (const entry of entries) next.push({ entry, runs: await readDir(entry) });
      found = next;
    }
    const view = W.stripsOf(found, { now: t, leadTurnAt: d.leadTurnAt });
    const s = JSON.stringify(view);
    if (s === last) return false;
    last = s; cur = view;
    return true;
  }

  return { poll, view: () => cur };
}

module.exports = { createWorkflows };
