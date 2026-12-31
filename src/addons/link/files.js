"use strict";
// Files a linked Mac's agents showed, opened on this Mac (SPEC "Files over the link"; ruled 2026-12-31 12:42 PM CST: one
// Mac may read files agents shared on another). A chat read from a linked Mac carries that Mac's own file ids; this side
// remembers which Mac each came from (`learn`, memory only) and asks that Mac by id, never by a path. That Mac checks the
// file again at every answer (main/chatfiles.js), so what it refuses is refused here.
// The bytes land once as a private copy in `dir` (0700, files 0600; emptied at start and stop, a copy dropped an hour
// after its last use, 1 GB in all), and this Mac's own chatfiles.js serves that copy: the same viewer, seal and saves.
// A copy is asked about again after a minute, and fetched again only when that Mac's file changed. Never opened in
// an app or shown in Finder from here (canOpen false): an edit to the copy would be lost.
// deps: { dir, client (client.js box, file), files (this Mac's createChatFiles deps: pickSave, downloadsDir, pdfPages,
//         thumbnail), now?, log?, maxAll? }
// Every answer is chatfiles.js's own shape; one that failed on the way also carries `words` (naming the Mac) and `again`.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const L = require("./lib");
const CF = require("../../lib/chatfiles");
const { createChatFiles } = require("../../main/chatfiles");

const MAX_IDS = 5000;
const FRESH_MS = 60 * 1000;
const KEEP_MS = 60 * 60 * 1000;
const MAX_ALL = 1 << 30;

function createLinkFiles({ dir, client, files = {}, now = Date.now, log = () => {}, maxAll = MAX_ALL }) {
  const macOf = new Map();   // id → the Mac's name
  const copies = new Map();  // id → { local (its id in `own`), folder, size, info, checked, used }
  const busy = new Map();    // id → the fetch under way
  let own = null, timer = null;

  // The ids in what a linked Mac's chat read answered. The newest 5,000 are kept.
  function learn(mac, result) {
    let text = "";
    try { text = JSON.stringify(result) || ""; } catch { return; }
    for (const m of text.matchAll(/cr-file:([0-9a-f]{32})(?![0-9a-f])/g)) { macOf.delete(m[1]); macOf.set(m[1], mac); }
    while (macOf.size > MAX_IDS) macOf.delete(macOf.keys().next().value);
  }

  const wipe = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* tried again at the next start */ } };
  function local() {
    if (own) return own;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    own = createChatFiles({ ...files, shell: null, home: dir, now });
    timer = setInterval(sweep, 10 * 60 * 1000);
    if (timer.unref) timer.unref();
    return own;
  }
  function drop(id) {
    const c = copies.get(id);
    if (!c) return;
    copies.delete(id);
    try { fs.rmSync(c.folder, { recursive: true, force: true }); } catch { /* the next start empties it */ }
  }
  // Copies past their hour go; then the longest unused, until `need` more bytes fit.
  function sweep(need = 0) {
    for (const [id, c] of [...copies]) if (now() - c.used > KEEP_MS) drop(id);
    let all = Number(need) || 0;
    for (const c of copies.values()) all += c.size;
    for (const [id, c] of [...copies].sort((a, b) => a[1].used - b[1].used)) { if (all <= maxAll) break; all -= c.size; drop(id); }
  }

  // This side's failure (offline, an older Mac, no answer), never "expired": the words name the Mac.
  const lost = (r) => ({ ok: false, reason: "away", words: r.error, again: r.update !== true });

  // The owning Mac's answer now → { ok: true, id, name, size, where, mtime } | { ok: false, reason, words?, again? }
  async function ask(id) {
    const r = await client.box(macOf.get(id), "fileInfo", [id]);
    return r.ok ? L.fileInfoOf(r.result, id) : lost(r);
  }
  async function info(id) {
    const mac = macOf.get(id), i = await ask(id);
    if (!i.ok) { if (i.reason !== "away") drop(id); return { ...i, id }; }
    return { ok: true, id, name: i.name, ext: CF.extOf(i.name), kind: CF.kindOf(i.name), preview: CF.previewOf(i.name), size: i.size,
      where: `${mac} · ${i.where}`, canOpen: false, mac };
  }

  async function fetched(id) {
    const had = copies.get(id);
    if (had && now() - had.checked < FRESH_MS) { had.used = now(); return { ok: true, c: had }; }
    const i = await ask(id);
    if (!i.ok) {
      if (i.reason === "away" && had && copies.has(id)) { had.used = now(); return { ok: true, c: had }; } // offline: what is already here still shows
      if (i.reason !== "away") drop(id);
      return i;
    }
    if (had && copies.has(id) && had.info.size === i.size && had.info.mtime === i.mtime && had.info.name === i.name) { had.checked = had.used = now(); return { ok: true, c: had }; }
    drop(id);
    const mine = local();
    sweep(i.size);
    const folder = path.join(fs.realpathSync(dir), crypto.randomBytes(12).toString("hex")), file = path.join(folder, i.name);
    fs.mkdirSync(folder, { mode: 0o700 });
    const r = await client.file(macOf.get(id), id, file);
    if (!r.ok) { try { fs.rmSync(folder, { recursive: true, force: true }); } catch { /* the next start empties it */ } return r.reason ? r : lost(r); }
    const c = { local: mine.register(file), folder, size: r.size, info: i, checked: now(), used: now() };
    copies.set(id, c);
    return { ok: true, c };
  }
  // One fetch at a time per id: a card, its viewer and a save asked together share it.
  function copy(id) {
    if (!busy.has(id)) busy.set(id, fetched(id).catch((e) => { log(`file: could not keep a copy (${(e && e.code) || "error"})`); return { ok: false, reason: "failed" }; }).finally(() => busy.delete(id)));
    return busy.get(id);
  }
  const through = (method) => async (id, ...rest) => { const r = await copy(id); return r.ok ? own[method](r.c.local, ...rest) : r; };
  const save = (method) => async (id) => { const r = await copy(id); return r.ok ? own[method](r.c.local) : { ok: false, error: `Can't: ${r.words || CF.reasonWords(r.reason)}`.replace(/\.?$/, ".") }; };
  const there = async (id) => ({ ok: false, error: `This file is on ${macOf.get(id)}. Save a copy to open it here.` });

  return { learn, has: (id) => macOf.has(id), info, text: through("text"), serve: through("serve"), servePage: through("servePage"), serveThumb: through("serveThumb"),
    open: there, reveal: there, saveCopy: save("saveCopy"), saveToDownloads: save("saveToDownloads"), sweep,
    start: wipe, stop() { clearInterval(timer); timer = null; own = null; copies.clear(); wipe(); } };
}

module.exports = { createLinkFiles };
