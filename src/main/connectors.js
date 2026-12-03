"use strict";
// Main's side of Connectors (SPEC § Connectors, ruled 2026-11-13 10:02 AM CST): every 30 s, which of each lane's
// MCP servers came up, from Claude Code's own logs (lib/connectors.js parses). Read-only, local files only.
// Cheap reads: one readdir per server dir; the lane's process <ISO> is cached per sessionId and only NEWER ISOs are
// rechecked; only that ISO's files are read, and only when their size changed. Baseline ("connected at least once
// under this cwd") is scanned only for a server that reads down, and cached once true.

const fsp = require("fs").promises;
const path = require("path");
const os = require("os");
const C = require("../lib/connectors");

const EVERY_MS = 30 * 1000;
const BASELINE_RECHECK_MS = 10 * 60 * 1000;
const ROOT = path.join(os.homedir(), "Library", "Caches", "claude-cli-nodejs");
const ISO_RE = /^(.+)\.jsonl$/;
// "2026-11-13T14-27-04-442Z" → ms (NaN when not that shape).
const isoMs = (iso) => Date.parse(String(iso).replace(/^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, "$1T$2:$3:$4.$5Z"));

class ConnectorsWatch {
  // deps: { root, sessions() → [[key, { sessionId, cwd }]], onChange(), now(), fs: { readdir, stat, readFile }, fake }
  constructor(deps) {
    this.d = deps;
    this.byKey = {};          // key → laneConnectors result (or null)
    this.isoBySid = new Map(); // sessionId|startedAt → the process ISO (hits only)
    this.files = new Map();   // path → { size, text }
    this.base = new Map();    // cwdSlug|server → true | checkedAt (ms, a negative)
    this.busy = false;
    this.at = 0;
    this.live = new Set();
  }

  // { servers, missing, iso } or null (no claim) for one lane.
  of(key) { return this.byKey[key] || null; }

  async poll(force = false) {
    if (this.d.fake || this.busy) return;
    const now = this.d.now();
    if (!force && now - this.at < EVERY_MS) return;
    this.at = now;
    this.busy = true;
    try {
      const next = {};
      this.live = new Set();
      for (const [key, info] of this.d.sessions()) {
        try { next[key] = await this.lane(info); } catch { next[key] = null; }
      }
      for (const p of [...this.files.keys()]) if (![...this.live].some((iso) => p.endsWith(`${iso}.jsonl`))) this.files.delete(p);
      const changed = JSON.stringify(next) !== JSON.stringify(this.byKey);
      this.byKey = next;
      if (changed) this.d.onChange();
    } finally { this.busy = false; }
  }

  // One cwd's server dirs → [{ server, dir, isos: [sorted ascending] }].
  async dirs(cwd) {
    const slug = C.cwdSlug(cwd), top = path.join(this.d.root, slug);
    let names;
    try { names = await this.d.fs.readdir(top); } catch { return []; }
    const out = [];
    for (const n of names) {
      if (!n.startsWith("mcp-logs-")) continue;
      const dir = path.join(top, n);
      let files;
      try { files = await this.d.fs.readdir(dir); } catch { continue; }
      const isos = files.map((f) => (f.match(ISO_RE) || [])[1]).filter(Boolean).sort();
      out.push({ server: n.slice(9), dir, isos });
    }
    return out;
  }

  async read(p) {
    const st = await this.d.fs.stat(p);
    const c = this.files.get(p);
    if (c && c.size === st.size) return c.text;
    const text = await this.d.fs.readFile(p, "utf8");
    this.files.set(p, { size: st.size, text });
    return text;
  }

  // The lane's process ISO: its file names carry the process start, so only ISOs from just before its startedAt to two
  // minutes after are candidates (every lane starts in the same second, so the sessionId confirms which); no
  // startedAt → the newest 20. A hit is cached per sessionId + startedAt; a miss is not (the line may come later).
  async isoFor(dirs, sid, startedAt) {
    const ck = `${sid}|${startedAt || 0}`;
    if (this.isoBySid.has(ck)) return this.isoBySid.get(ck);
    let all = [...new Set(dirs.flatMap((d) => d.isos))].sort().reverse();
    all = startedAt ? all.filter((iso) => { const t = isoMs(iso); return t >= startedAt - 2000 && t <= startedAt + 120000; }) : all.slice(0, 20);
    for (const iso of all) {
      for (const d of dirs) {
        if (!d.isos.includes(iso)) continue;
        let text;
        try { text = await this.d.fs.readFile(path.join(d.dir, `${iso}.jsonl`), "utf8"); } catch { continue; }
        if (C.processIso([{ server: d.server, iso, text }], sid)) { this.isoBySid.set(ck, iso); return iso; }
      }
    }
    return null;
  }

  async baseline(cwd, d, skipIso) {
    const k = `${C.cwdSlug(cwd)}|${d.server}`, c = this.base.get(k), now = this.d.now();
    if (c === true) return true;
    if (typeof c === "number" && now - c < BASELINE_RECHECK_MS) return false;
    for (const iso of [...d.isos].reverse()) {
      if (iso === skipIso) continue;
      let text;
      try { text = await this.d.fs.readFile(path.join(d.dir, `${iso}.jsonl`), "utf8"); } catch { continue; }
      if (C.hasConnected(text)) { this.base.set(k, true); return true; }
    }
    this.base.set(k, now);
    return false;
  }

  async lane(info) {
    if (!info || !info.sessionId || !info.cwd) return null;
    const dirs = await this.dirs(info.cwd);
    const iso = await this.isoFor(dirs, info.sessionId, info.startedAt);
    if (iso == null) return null;
    // Only live lanes' files stay cached.
    this.live.add(iso);
    const files = [];
    for (const d of dirs) {
      if (!d.isos.includes(iso)) continue;
      try { files.push({ server: d.server, iso, text: await this.read(path.join(d.dir, `${iso}.jsonl`)) }); } catch { /* gone */ }
    }
    // Baseline: up in this process counts; a down one is looked up in the cwd's other processes.
    const base = new Set();
    for (const f of files) {
      if (C.hasConnected(f.text)) { base.add(f.server); continue; }
      const st = C.serverState(f.text).state;
      if (st === "down" && await this.baseline(info.cwd, dirs.find((d) => d.server === f.server), iso)) base.add(f.server);
    }
    return C.laneConnectors(files, info.sessionId, base);
  }
}

function createConnectorsWatch({ sessions, onChange, fake, root }) {
  return new ConnectorsWatch({ root: root || ROOT, sessions, onChange, now: Date.now, fake: !!fake,
    fs: { readdir: fsp.readdir, stat: fsp.stat, readFile: fsp.readFile } });
}

module.exports = { ConnectorsWatch, createConnectorsWatch, EVERY_MS, isoMs };
