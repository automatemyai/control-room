"use strict";
// Main's side of the flush view (SPEC "Flush view"): one small track per agent fed from its transcript items,
// the project's queue commits read with `git log` (read-only, never a fetch; every ~5 s), the push-queue
// folder, and the flush-delayed clock (waitclock.js). view() is what the snapshot carries as `flush`.

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { WaitClock } = require("./waitclock");
const { createTrack, applyTrackItem, parseGitLog, parseRefLog, pushTimes, readCommits, parseManifest, entryKeys, deriveFlush, partDone, holdOf } = require("./lib");
const { markFlushBack, compactingNow } = require("../../lib/state");
const { projectPath } = require("../../main/config");

const PROJECT = projectPath(); // "" → no project: the flush view stays empty
const GIT_EVERY_MS = 5000;
const GIT_ARGS = (ref) => ["-C", PROJECT, "log", "--format=%ct%x09%H%x09%s", "-n", "120", ref, "--"];
const REFLOG_ARGS = ["-C", PROJECT, "log", "-g", "--date=unix", "--format=%gd%x09%H", "-n", "60", "refs/remotes/origin/main", "--"];
// The flush manifest as committed at a queue read: what that read froze (lib.js parseManifest). Read once per commit.
const MANIFEST = "web/src/lib/flush-manifest.json";
const SHOW_ARGS = (sha) => ["-C", PROJECT, "show", `${sha}:${MANIFEST}`];
const READS_KEPT = 4;

class FlushWatch {
  // deps: { exec(bin, args, opts) → Promise<stdout>, clock (waitclock.js), records, isRunning(key), now(), saveRecords()?, doneN?, saveDoneN(n)?, derive? (tests) }
  constructor(deps) {
    this.d = deps;
    this.tracks = {};
    this.head = []; this.origin = []; this.entries = new Set();
    this.shown = new Map();   // queue-read sha → { at, list | null }: each manifest is read once (a commit never changes)
    this.manifests = {};      // { [read commit time]: list } for deriveFlush
    this.gitAt = 0;
    this.last = "null";
    this.cur = null;
    this.doneN = Number(deps.doneN) || 0; // the highest flush seen Done: never reopened (SPEC "Flush view")
  }

  // A tailer reset starts the track over (its items replay). carry: a new transcript in the same lane (a /clear, a
  // restart): the track goes on, so a lane that clears mid-flush keeps its "flush N" line and its part.
  reset(key, carry = false) { if (!carry || !this.tracks[key]) this.tracks[key] = createTrack(); }
  item(key, it) { return applyTrackItem(this.tracks[key] || (this.tracks[key] = createTrack()), it); }

  async pollGit() {
    const now = this.d.now();
    if (now - this.gitAt < GIT_EVERY_MS) return;
    this.gitAt = now;
    if (!PROJECT) return; // `git -C ""` would read whatever repo the app runs in
    // GIT_OPTIONAL_LOCKS=0: never take the index lock in a tree the lanes share.
    const opts = { env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } };
    try { this.head = parseGitLog(await this.d.exec("/usr/bin/git", GIT_ARGS("HEAD"), opts)); } catch { /* keep the last read */ }
    try {
      const log = parseGitLog(await this.d.exec("/usr/bin/git", GIT_ARGS("origin/main"), opts));
      // Each commit timed when main took it (lib.js pushTimes): a gate fix sent between the close and the push is not push three.
      let ref = [];
      try { ref = parseRefLog(await this.d.exec("/usr/bin/git", REFLOG_ARGS, opts)); } catch { /* commit times, as before */ }
      this.origin = pushTimes(log, ref);
    } catch { /* keep */ }
    try { this.entries = entryKeys(fs.readdirSync(path.join(PROJECT, "docs", "push-queue"))); } catch { this.entries = new Set(); }
    // The newest few queue reads' manifests. A read with no manifest (or a failed show) is kept as null and not asked
    // again: its lanes stay held until the close, as before.
    const reads = readCommits(this.head).slice(0, READS_KEPT);
    for (const c of reads) {
      if (this.shown.has(c.sha)) continue;
      let list = null;
      try { list = parseManifest(await this.d.exec("/usr/bin/git", SHOW_ARGS(c.sha), opts)); } catch { /* none at that commit */ }
      this.shown.set(c.sha, { at: c.at, list });
    }
    for (const sha of [...this.shown.keys()]) if (!reads.some((c) => c.sha === sha)) this.shown.delete(sha);
    this.manifests = {};
    for (const v of this.shown.values()) if (v.list) this.manifests[v.at] = v.list;
  }

  // Recomputes the view; returns true when it changed. Called about once a second.
  update() {
    const needs = {}, hookCompacting = {};
    for (const [k, r] of Object.entries(this.d.records)) if (r && r.status === "needs" && this.d.isRunning(k)) needs[k] = true;
    // PreCompact with no end yet (state.js compactingNow): the lane's "Compacting" stage starts at the hook.
    for (const [k, r] of Object.entries(this.d.records)) { const c = compactingNow(r, this.d.now()); if (c) hookCompacting[k] = c.at; }
    // PostCompact / SessionStart compact (state.js hookCompactedAt): compacted at once; the lane's newest Stop: its sign-off.
    // SessionStart clear (state.js clearStart): a clear ends the lane's part like a compact.
    const hookCompacted = {}, hookCleared = {}, stops = {};
    for (const [k, r] of Object.entries(this.d.records)) {
      if (r && r.hookCompactedAt) hookCompacted[k] = r.hookCompactedAt;
      if (r && r.clearStart && r.clearStart.at) hookCleared[k] = r.clearStart.at;
      if (r && r.lastStop) stops[k] = r.lastStop;
    }
    // The Integrator's live state: its row says "not running" / "idle N min" instead of a "Running the flush" that is not true.
    const ir = this.d.records.Integrator;
    const integrator = ir ? { running: !!this.d.isRunning("Integrator"), working: ir.status === "working" || ir.status === "needs", since: ir.since } : null;
    const view = (this.d.derive || deriveFlush)({ tracks: this.tracks, head: this.head, origin: this.origin, entries: this.entries, manifests: this.manifests, needs, hookCompacting, hookCompacted, hookCleared, stops, now: this.d.now(), doneN: this.doneN, integrator });
    if (view && view.phase === "done" && view.n > this.doneN) { this.doneN = view.n; if (this.d.saveDoneN) this.d.saveDoneN(view.n); }
    // The delayed clock runs only for a lane IN THIS FLUSH, while the flush runs.
    const inFlush = {};
    if (view && view.phase === "running") for (const [k, l] of Object.entries(view.lanes)) if (needs[k] && l.group === "flush") inFlush[k] = true;
    this.d.clock.tick(inFlush);
    // A lane whose part ended: its wake turn reads "Back from flush" and never turns it unread (lib/state.js).
    let marked = false;
    if (view) for (const k of partDone(view)) {
      const r = this.d.records[k], compactAt = Math.max((this.tracks[k] && this.tracks[k].compactAt) || 0, (r && r.hookCompactedAt) || 0, (r && r.clearStart && r.clearStart.at) || 0);
      if (!r) continue;
      // Released after push two without compacting: free, but no wake turn to call "Back from flush" (its unread
      // reply is a real one; flush 1202, lane A, 2026-11-05).
      if (Number.isFinite(view.startedAt) && compactAt <= view.startedAt) continue;
      const next = markFlushBack(r, view.n, compactAt);
      if (next !== r) { this.d.records[k] = next; marked = true; }
    }
    if (marked && this.d.saveRecords) this.d.saveRecords();
    const s = JSON.stringify(view);
    if (s === this.last) return marked;
    this.last = s; this.cur = view;
    return true;
  }

  view() { return this.cur; }
  // "" or why this agent takes no outside message now: its part in a running flush is open (lib.js holdOf).
  holdOf(key) { return holdOf(this.cur, key); }
}

// The live pair for main. Episodes (flushWaits) and the last flush seen Done (flushDoneN) are kept in the store across restarts.
function createFlushWatch({ store, records, isRunning }) {
  const saveRecords = () => store.set("agents", records);
  const clock = new WaitClock({ now: Date.now, saved: store.get("flushWaits") || {}, save: (v) => store.set("flushWaits", v) });
  const exec = (bin, args, opts) => new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: 3000, maxBuffer: 4 << 20, ...opts }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
  return { clock, flushWatch: new FlushWatch({ exec, clock, records, isRunning, now: Date.now, saveRecords,
    doneN: store.get("flushDoneN") || 0, saveDoneN: (n) => store.set("flushDoneN", n) }) };
}

module.exports = { FlushWatch, createFlushWatch };
