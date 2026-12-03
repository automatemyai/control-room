"use strict";
// Screenshots (SPEC "Screenshots"): the Mac's right sidebar's second part reads the user's screenshots folder (config
// screenshotsDir; top level and Keep/) and does the user's clicks on one file. Every call takes a bare file name and whether it is in Keep/,
// never a path: the name is checked (lib/shots.js validName) and the resolved path must sit in that folder, as a plain
// file (no link). The folder's changes bump a stamp (rev) the state push carries, so an open tab reads the list again.
// No folder set = Screenshots is off (SPEC "Screenshots" › Off): nothing is read or watched, and every call refuses.

const fs = require("fs");
const path = require("path");
const S = require("../lib/shots");

const OFF = "Screenshots are off.";
const KEEP = "Keep";
const THUMB = { width: 480, height: 480 };
const THUMBS_AT_ONCE = 4;

// deps: { dir (absolute; none = off), nativeImage, shell, clipboard, copyIn(path) → prompt path (uploads.js), fileId?(path) → its chat file id (chatfiles.js idFor), onChange(), spawn? (child_process) }
function createShots(deps) {
  if (!(typeof deps.dir === "string" && path.isAbsolute(deps.dir))) return shotsOff();
  const dir = path.resolve(deps.dir);
  const keepDir = path.join(dir, KEEP);
  const thumbs = new Map();      // path → { at (mtime), url, jpeg (the bytes, for the phone), icon (a small nativeImage for a drag) }
  const pending = new Map();     // path|mtime → Promise of a thumb, so two reads make one
  const asked = new Set();       // placeholders already handed to brctl
  let rev = 0, watcher = null, timer = null, retry = null;

  const changed = () => { rev++; if (deps.onChange) deps.onChange(); };

  // iCloud has not downloaded it yet: ask once per file, never wait.
  function download(p) {
    if (asked.has(p) || !deps.spawn) return;
    asked.add(p);
    try {
      const c = deps.spawn("/usr/bin/brctl", ["download", p], { stdio: "ignore", detached: true });
      c.on("error", () => {});
      c.unref();
    } catch { /* the tile keeps saying Downloading… */ }
  }

  async function thumbOf(p, at) {
    const had = thumbs.get(p);
    if (had && had.at === at) return had;
    const k = p + "|" + at;
    if (!pending.has(k)) {
      pending.set(k, (async () => {
        let t = { at, url: null, jpeg: null, icon: null, ratio: null };
        try {
          const img = await deps.nativeImage.createThumbnailFromPath(p, THUMB);
          if (img && !img.isEmpty()) {
            const jpeg = img.toJPEG(75);
            // The picture's shape, width / height, for the tile (lib/shots.js boxOf): off the JPEG's bytes, never
            // img.getSize(), which answers the 480 x 480 asked for whatever the picture is.
            const ratio = S.jpegRatio(jpeg);
            t = { at, url: "data:image/jpeg;base64," + jpeg.toString("base64"), jpeg, icon: img.resize({ width: 64 }), ratio };
          }
        } catch { /* no thumbnail: the tile shows its name */ }
        if (t.url) thumbs.set(p, t); // a failure is never kept: a file still downloading draws once it lands (same mtime)
        pending.delete(k);
        return t;
      })());
    }
    return pending.get(k);
  }

  function group(folder, kept) {
    let names = [];
    try { names = fs.readdirSync(folder); } catch { return []; }
    const real = new Set(names);
    const out = [];
    for (const entry of names) {
      const f = S.fromEntry(entry);
      if (!f || (f.cloud && real.has(f.name))) continue;   // downloaded since: the real file wins
      const p = path.join(folder, entry);
      let st;
      try { st = fs.lstatSync(p); } catch { continue; }
      if (!st.isFile()) continue;
      out.push({ name: f.name, kind: S.kindOf(f.name), at: Math.round(st.mtimeMs), kept, cloud: f.cloud || S.dataless(st), p });
    }
    return S.newestFirst(out);
  }

  // { items: [{ name, kind, at, kept, cloud, thumb, ratio (width / height, null when unknown) }] }: the top level then Keep/, each newest first, 60 at most.
  // thumb: a data URL for the Mac window; for the phone (phone: true) only whether one exists, since its bytes come
  // one by one over GET /api/shot (serve) instead of 120 data URLs riding one answer.
  async function list({ phone = false } = {}) {
    const all = [...group(dir, false), ...group(keepDir, true)];
    const live = new Set(all.map((i) => i.p));
    for (const p of thumbs.keys()) if (!live.has(p)) thumbs.delete(p);
    const items = new Array(all.length);
    let next = 0;
    const work = async () => {
      while (next < all.length) {
        const n = next++, i = all[n];
        let thumb = null, ratio = null;
        if (i.cloud) download(path.join(path.dirname(i.p), i.name));
        else { const t = await thumbOf(i.p, i.at); thumb = t.url; ratio = t.ratio || null; }
        items[n] = { name: i.name, kind: i.kind, at: i.at, kept: i.kept, cloud: i.cloud, thumb: phone ? !!thumb : thumb, ratio };
      }
    };
    await Promise.all(Array.from({ length: THUMBS_AT_ONCE }, work));
    return { items };
  }

  // The checked path of one file, or a thrown reason in the user's words.
  function resolve(name, kept) {
    if (!S.validName(name)) throw new Error("That is not a screenshot.");
    const folder = kept ? keepDir : dir;
    const p = path.resolve(folder, name);
    if (path.dirname(p) !== folder || !p.startsWith(dir + path.sep)) throw new Error("That is not a screenshot.");
    let st = null;
    try { st = fs.lstatSync(p); } catch { st = null; }
    if (!st) {
      if (fs.existsSync(path.join(folder, `.${name}.icloud`))) throw new Error("Still downloading from iCloud.");
      throw new Error("That screenshot is gone.");
    }
    if (!st.isFile()) throw new Error("That is not a screenshot.");
    return p;
  }

  const wrap = (fn) => async (...a) => {
    try { return { ok: true, ...((await fn(...a)) || {}) }; } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  };

  // keep: top level → Keep/; unkeep: back. Never over a file of the same name.
  function move(name, toKeep) {
    const from = resolve(name, !toKeep);
    const folder = toKeep ? keepDir : dir;
    if (toKeep) fs.mkdirSync(keepDir, { recursive: true });
    const to = path.join(folder, name);
    if (fs.existsSync(to) || fs.existsSync(path.join(folder, `.${name}.icloud`))) {
      throw new Error(toKeep ? "Keep already has a file with that name." : "The Screenshots folder already has a file with that name.");
    }
    fs.renameSync(from, to);
    thumbs.delete(from);
    changed();
  }

  const acts = {
    open: async (name, kept) => { const e = await deps.shell.openPath(resolve(name, kept)); if (e) throw new Error(e); },
    copy: async (name, kept) => {
      if (S.kindOf(name) !== "image") throw new Error("Copy works for pictures only. Drag the video, or use Send to.");
      const img = deps.nativeImage.createFromPath(resolve(name, kept));
      if (!img || img.isEmpty()) throw new Error("Could not read that picture.");
      deps.clipboard.writeImage(img);
    },
    keep: async (name, kept) => { if (kept) throw new Error("Already in Keep."); move(name, true); },
    unkeep: async (name, kept) => { if (!kept) throw new Error("Not in Keep."); move(name, false); },
    reveal: async (name, kept) => { deps.shell.showItemInFolder(resolve(name, kept)); },
    trash: async (name, kept) => { const p = resolve(name, kept); await deps.shell.trashItem(p); thumbs.delete(p); changed(); },
    // Send to…: a copy in the composer's uploads (uploads.js copyIn), never sent from here.
    attach: async (name, kept) => { const p = deps.copyIn(resolve(name, kept)), id = deps.fileId && deps.fileId(p); return id ? { path: p, id } : { path: p }; },
  };

  const act = wrap(async (action, name, kept) => {
    if (!Object.prototype.hasOwnProperty.call(acts, action)) throw new Error("Unknown action.");
    return acts[action](name, kept === true);
  });

  // The phone's taps (SPEC "Screenshots" › Phone): Keep, Unkeep, Delete and Send to. Open, Copy and Finder are the Mac's.
  const PHONE_ACTS = new Set(["keep", "unkeep", "trash", "attach"]);
  const phoneAct = (action, name, kept) => (PHONE_ACTS.has(action) ? act(action, name, kept) : Promise.resolve({ ok: false, error: "Not on the phone." }));

  // The bytes for the phone's GET /api/shot: which = "thumb" (the cached JPEG) | "full" (the file itself, opened
  // O_NOFOLLOW and checked again as a plain file). → { ok, type, body } | { ok, type, fd, size } | { ok: false }.
  async function serve(name, kept, which) {
    let p;
    try { p = resolve(name, kept === true); } catch { return { ok: false }; }
    if (which === "thumb") {
      let st;
      try { st = fs.lstatSync(p); } catch { return { ok: false }; }
      const t = await thumbOf(p, Math.round(st.mtimeMs));
      return t && t.jpeg ? { ok: true, type: "image/jpeg", body: t.jpeg } : { ok: false };
    }
    if (which !== "full") return { ok: false };
    let fd = null;
    try {
      fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      const st = fs.fstatSync(fd);
      if (!st.isFile()) throw new Error("not a file");
      return { ok: true, type: S.typeOf(name), fd, size: st.size };
    } catch {
      if (fd !== null) try { fs.closeSync(fd); } catch { /* closed */ }
      return { ok: false };
    }
  }

  // A tile's drag: the real file, so it drops into any app or onto a lane's chat. sender = the window's webContents.
  function drag(sender, name, kept) {
    let p;
    try { p = resolve(name, kept === true); } catch { return; }
    const t = thumbs.get(p);
    let icon = t && t.icon;
    if (!icon || icon.isEmpty()) icon = deps.nativeImage.createFromBitmap(Buffer.alloc(32 * 32 * 4, 160), { width: 32, height: 32 });
    sender.startDrag({ file: p, icon });
  }

  // fs.watch on the folder and Keep/ (recursive), 500 ms after the last change; a folder not there yet is tried each minute.
  function watch() {
    if (watcher || retry) return;
    try {
      watcher = fs.watch(dir, { recursive: true }, () => {
        clearTimeout(timer);
        timer = setTimeout(changed, 500);
      });
      watcher.on("error", () => { stop(); retry = setTimeout(() => { retry = null; watch(); }, 60000); });
    } catch {
      watcher = null;
      retry = setTimeout(() => { retry = null; watch(); }, 60000);
    }
  }
  function stop() {
    if (watcher) { try { watcher.close(); } catch { /* gone */ } watcher = null; }
    clearTimeout(timer); clearTimeout(retry); retry = null;
  }

  // The phone's two routes (routes.js phoneShots, phoneShotAct): main hands them to the phone door; no IPC door.
  const phoneApi = { phoneShots: () => list({ phone: true }), phoneShotAct: (action, name, kept) => phoneAct(action, name, kept) };
  return { on: true, list, act, phoneAct, phoneApi, serve, drag, watch, stop, rev: () => rev, resolve, dir };
}

// Off: the same doors, each refusing, and no folder ever named, read or watched.
function shotsOff() {
  const no = async () => ({ ok: false, error: OFF });
  return { on: false, list: no, act: no, phoneAct: no, phoneApi: { phoneShots: no, phoneShotAct: no }, serve: async () => ({ ok: false }),
    drag() {}, watch() {}, stop() {}, rev: () => 0, resolve() { throw new Error(OFF); }, dir: "" };
}

// The app window's top frame only: the list, a click's action, a drag.
function registerShotsIpc(ipc, shots, { fromApp }) {
  const NOT_APP = { ok: false, error: "Not from the app window." };
  ipc.handle("cr:shots", (e) => (fromApp(e) ? shots.list() : NOT_APP));
  ipc.handle("cr:shot", (e, action, name, kept) => (fromApp(e) ? shots.act(action, name, kept) : NOT_APP));
  ipc.on("cr:shot-drag", (e, name, kept) => { if (fromApp(e)) shots.drag(e.sender, name, kept); });
}

module.exports = { createShots, registerShotsIpc, OFF };
