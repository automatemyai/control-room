"use strict";
const { crHome, OLD_HOME } = require("../lib/home"); // the app's home folder (lib/home.js)
// Files in chat, main's side (SPEC "Files in chat"). A lane's reply ending in `[file:<absolute path>]` lines: before the
// transcript item is kept, searched or sent to either page, each such line becomes `[cr-file:<id>]`, an opaque random
// id (128 bits) mapped here, in memory only, for 24 hours from the last time a reply named it. The pages ask by id:
// info (name, size, kind, the short folder), the text for the viewer, the bytes (the Mac's crfile:// protocol, the
// phone's GET /api/file/<id> for a signed-in session), and on the Mac Open / Show in Finder / Save a copy.
// 🚨 No path ever leaves main: not in an item, an answer, a log or an error. Every use re-checks the file (the rule in
// lib/fileallow.js on the path as written and on its realpath, a regular file, at most 200 MB) and refuses it if its
// realpath moved since the reply named it. Bytes are read through a descriptor opened with O_NOFOLLOW on that realpath.

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const CF = require("../lib/chatfiles");
const LongMsg = require("../lib/longmsg");
const { fileRule } = require("../lib/fileallow");

const TTL_MS = 24 * 3600 * 1000;
const MAX_IDS = 5000;

// A path as a lane wrote it → { ok, path (normalized), real, size, mode } | { ok: false, reason }.
// Page comments: lib/pagenotes-frame.js, inlined at the end of a Page view (read once; "" if it cannot be, or if it
// would end its own script tag early).
const PAGE_HOLD = 25 << 20;
let helperText = null;
function notesHelper() {
  if (helperText !== null) return helperText;
  try {
    const src = fs.readFileSync(path.join(__dirname, "..", "lib", "pagenotes-frame.js"), "utf8");
    helperText = /<\/script/i.test(src) ? "" : `\n<script>${src}</script>\n`;
  } catch { helperText = ""; }
  return helperText;
}

function resolveFile(p, { home, max = CF.MAX_BYTES, fsx = fs } = {}) {
  if (typeof p !== "string" || !p.startsWith("/") || p.length > 4096 || p.includes("\0")) return { ok: false, reason: "blocked" };
  // ".." and "." segments are refused, never resolved: what the user is shown is what the lane wrote.
  if (p.split("/").some((s) => s === "." || s === "..")) return { ok: false, reason: "blocked" };
  const norm = path.resolve(p);
  const r1 = fileRule(norm, { home });
  if (!r1.ok) return r1;
  let real, st;
  try { real = fsx.realpathSync.native(norm); } catch { return { ok: false, reason: "missing" }; }
  const r2 = fileRule(real, { home });
  if (!r2.ok) return r2;
  try { st = fsx.statSync(real); } catch { return { ok: false, reason: "missing" }; }
  if (!st.isFile()) return { ok: false, reason: "notfile" };
  if (st.size > max) return { ok: false, reason: "toobig" };
  return { ok: true, path: norm, real, size: st.size, mode: st.mode };
}

// deps: { home?, now?, ttl?, max?, fsx?, shell?: { openPath(p) → Promise<string>, showItemInFolder(p) },
//         pickSave?(name) → Promise<destination path | null> (the Mac's save dialog), downloadsDir?() → the user's Downloads folder }
function createChatFiles(deps = {}) {
  const fsx = deps.fsx || fs, now = deps.now || Date.now, ttl = deps.ttl || TTL_MS, max = deps.max || CF.MAX_BYTES;
  let home = deps.home || os.homedir();
  try { home = fsx.realpathSync.native(home); } catch { /* keep as given */ }
  const ids = new Map();    // id -> { path?, real?, reason?, at }   (path only for a file that was allowed or missing)
  const byPath = new Map(); // normalized path -> id
  const check = (p) => resolveFile(p, { home, max, fsx });

  function sweep() {
    const t = now();
    for (const [id, e] of ids) if (t - e.at >= ttl) { ids.delete(id); if (e.key) byPath.delete(e.key); }
    while (ids.size > MAX_IDS) { const [id, e] = ids.entries().next().value; ids.delete(id); if (e.key) byPath.delete(e.key); }
  }

  // A path named in a reply → its id (the same one while it lives; naming it again keeps it 24 hours more).
  function register(p) {
    sweep();
    const key = typeof p === "string" && p.startsWith("/") ? path.resolve(p) : String(p);
    const had = byPath.get(key), e = had && ids.get(had);
    if (e) { e.at = now(); ids.delete(had); ids.set(had, e); return had; }
    const c = check(p), id = crypto.randomBytes(16).toString("hex");
    const entry = c.ok ? { key, path: c.path, real: c.real, at: now() }
      : c.reason === "missing" ? { key, path: key, real: null, reason: "missing", at: now() } // it may appear later
      : { key, reason: c.reason, at: now() };
    ids.set(id, entry);
    byPath.set(key, id);
    return id;
  }

  // A reply's text with its trailing [file:<path>] lines swapped for [cr-file:<id>]; anything else unchanged.
  // Then its inline pictures (CF.swapImages): a relative path is read against cwd, the folder the agent ran in.
  // Last, the files it named without sending (CF.namedFiles): each one that exists and is allowed, and is not already a
  // card or a picture of this reply, gets a [cr-file:<id>] line at the end. One that is missing or refused gets nothing
  // (the reply already says its name; a "Not found" card for every path an agent mentions would be noise).
  const rewrite = (text, cwd) => {
    if (typeof text !== "string") return text;
    const drawn = new Set();
    const reg = (p) => { const id = register(p); drawn.add(id); return id; };
    let t = text.includes("[file:") ? CF.swapFiles(text, (p) => `[cr-file:${reg(p)}]`) : text;
    if (t.includes("![")) t = CF.swapImages(t, reg, { cwd, home });
    const refs = [];
    for (const p of CF.namedFiles(t, { cwd, home })) {
      if (!check(p).ok) continue;
      const id = register(p);
      if (!drawn.has(id)) { drawn.add(id); refs.push(`[cr-file:${id}]`); }
    }
    return refs.length ? CF.addRefs(t, refs) : t;
  };

  // His own attachments (SPEC "Files in chat" › His attachments): a path counts only inside the composer's uploads
  // folder, written whole (no quotes, no "." or ".." segment). idFor: its id, or null for any other path.
  const uploads = deps.uploads || path.join(crHome(os.homedir()), "uploads");
  // A message sent before this Mac moved names the folder by its old name (SPEC "The move: one helper finds the folders"):
  // read as the same file under the name in use now.
  const oldUploads = path.join(home, OLD_HOME, "uploads");
  const nowPath = (p) => (typeof p === "string" && p.startsWith(oldUploads + "/") ? uploads + p.slice(oldUploads.length) : p);
  const idFor = (p0) => { const p = nowPath(p0); return typeof p === "string" && p.startsWith(uploads + "/") && path.resolve(p) === p ? register(p) : null; };
  // His message's text with its trailing uploads paths swapped for [cr-file:<id>]; anything else unchanged.
  // A long message typed as a pointer (lib/longmsg.js) shows as the message he sent: the file's text, from a message*.txt
  // inside uploads only, at most CF.TEXT_MAX.
  const readLong = (p) => {
    if (!/^message(-\d+)*\.txt$/.test(path.basename(p)) || idFor(p) === null) return null;
    const c = check(nowPath(p));
    if (!c.ok || c.size > CF.TEXT_MAX) return null;
    return fsx.readFileSync(c.real, "utf8");
  };
  const rewriteHis = (text) => {
    if (typeof text !== "string" || !text.includes("/uploads/")) return text;
    const t = LongMsg.label(LongMsg.expand(text, readLong), (p) => { const id = idFor(p); return id ? `[cr-file:${id}]` : null; });
    return t.includes("/uploads/") ? CF.swapHis(t, (p) => { const id = idFor(p); return id ? `[cr-file:${id}]` : null; }) : t;
  };

  // The file behind an id, checked again now → { ok, e, c } | { ok: false, reason }.
  function current(id) {
    if (!CF.validId(id)) return { ok: false, reason: "expired" };
    const e = ids.get(id);
    if (!e || now() - e.at >= ttl) return { ok: false, reason: "expired" };
    if (!e.path) return { ok: false, reason: e.reason };
    const c = check(e.path);
    if (!c.ok) return { ok: false, reason: c.reason };
    if (e.real && c.real !== e.real) return { ok: false, reason: "changed" };
    if (!e.real) { e.real = c.real; delete e.reason; }
    return { ok: true, e, c };
  }

  // What the card shows. Never a path: the name, the size and the short folder ("~/…/reports").
  function info(id) {
    const r = current(id);
    if (!r.ok) return { ok: false, id: CF.validId(id) ? id : null, reason: r.reason };
    const name = path.basename(r.e.path);
    return { ok: true, id, name, ext: CF.extOf(name), kind: CF.kindOf(name), preview: CF.previewOf(name), size: r.c.size,
      where: CF.shortDir(r.e.path, home), canOpen: !CF.runs(name) && !(r.c.mode & 0o111) };
  }

  // The same for a linked Mac's read (link/door.js takeFile), with the file's time so that Mac knows its copy is still this one.
  function linkInfo(id) {
    const i = info(id), r = i.ok ? current(id) : null;
    if (!r || !r.ok) return i.ok ? { ok: false, id, reason: r.reason } : i;
    try { return { ...i, mtime: fsx.statSync(r.c.real).mtimeMs }; } catch { return { ok: false, id, reason: "missing" }; }
  }

  // A descriptor on the checked realpath (O_NOFOLLOW), still a regular file of the size checked → { fd, size } | null.
  function openFd(r) {
    let fd = null;
    try {
      fd = fsx.openSync(r.c.real, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      const st = fsx.fstatSync(fd);
      if (!st.isFile() || st.size > max) { fsx.closeSync(fd); return null; }
      return { fd, size: st.size };
    } catch { if (fd !== null) try { fsx.closeSync(fd); } catch { /* closed */ } return null; }
  }

  // The viewer's text (text, markdown, CSV): at most 1 MB, UTF-8; a file with NUL bytes has no text preview.
  function text(id) {
    const r = current(id);
    if (!r.ok) return { ok: false, reason: r.reason };
    const name = path.basename(r.e.path), p = CF.previewOf(name);
    if (p !== "text" && p !== "markdown" && p !== "csv" && p !== "html") return { ok: false, reason: "binary" };
    const o = openFd(r);
    if (!o) return { ok: false, reason: "missing" };
    try {
      const n = Math.min(o.size, CF.TEXT_MAX), buf = Buffer.alloc(n);
      let got = 0;
      while (got < n) { const k = fsx.readSync(o.fd, buf, got, n - got, got); if (!k) break; got += k; }
      const b = buf.subarray(0, got);
      if (b.subarray(0, 8192).includes(0)) return { ok: false, reason: "binary" };
      return { ok: true, text: b.toString("utf8"), truncated: o.size > got };
    } catch { return { ok: false, reason: "missing" }; } finally { try { fsx.closeSync(o.fd); } catch { /* closed */ } }
  }

  // The bytes for a door: { ok, headers, fd, size } (the caller streams fd and closes it) | { ok: false, reason }.
  function serve(id, { download = false, frameAncestors = null, page = false, scripts = true, pageAncestors = null } = {}) {
    const r = current(id);
    if (!r.ok) return { ok: false, reason: r.reason };
    const o = openFd(r);
    if (!o) return { ok: false, reason: "missing" };
    const name = path.basename(r.e.path);
    const headers = CF.headersFor({ name, size: o.size }, { download, frameAncestors, page, scripts, pageAncestors });
    // The Page view with scripts on carries the comments helper at its end (SPEC § Comments on a page): { body } in
    // place of { fd }. Too big to hold, or the helper unreadable: the page alone.
    const helper = page && scripts !== false && /^text\/html/.test(headers["Content-Type"]) && o.size <= PAGE_HOLD ? notesHelper() : "";
    if (helper) {
      try {
        const buf = Buffer.alloc(o.size);
        let got = 0;
        while (got < o.size) { const k = fsx.readSync(o.fd, buf, got, o.size - got, got); if (!k) break; got += k; }
        const body = Buffer.concat([buf.subarray(0, got), Buffer.from(helper, "utf8")]);
        return { ok: true, body, size: body.length, headers: { ...headers, "Content-Length": String(body.length) } };
      } catch { return { ok: false, reason: "missing" }; } finally { try { fsx.closeSync(o.fd); } catch { /* closed */ } }
    }
    return { ok: true, fd: o.fd, size: o.size, headers };
  }

  // The Page view, either door: an HTML page as serve() answers it; on the Mac (wrap: true) a picture or a PDF inside
  // a page of ours (CF.notesPage) with the comments helper appended. A PDF's pages come from deps.pdfPages (macOS draws
  // them; main/pdfpages.js). Anything that cannot be wrapped (too big, a PDF macOS cannot read): the plain answer.
  // still: the phone's PDF (his yes 2026-12-21): its pages as pictures, no comments helper, scripts off (PAGE_CSP_STILL).
  async function servePage(id, opts = {}) {
    const r = current(id);
    if (!r.ok) return { ok: false, reason: r.reason };
    const name = path.basename(r.e.path), kind = CF.previewOf(name), still = opts.still === true;
    if (still ? kind !== "pdf" : !opts.wrap || opts.scripts === false || !CF.notable(name)) return serve(id, opts);
    if (!opts.page || opts.download || r.c.size > PAGE_HOLD) return serve(id, opts);
    const helper = still ? "" : notesHelper();
    if (!still && !helper) return serve(id, opts);
    const o = openFd(r);
    if (!o) return { ok: false, reason: "missing" };
    let buf;
    try {
      buf = Buffer.alloc(o.size);
      let got = 0;
      while (got < o.size) { const k = fsx.readSync(o.fd, buf, got, o.size - got, got); if (!k) break; got += k; }
      buf = buf.subarray(0, got);
    } catch { return { ok: false, reason: "missing" }; } finally { try { fsx.closeSync(o.fd); } catch { /* closed */ } }
    let page;
    if (kind === "pdf") {
      const st = deps.pdfPages ? await deps.pdfPages.pages(`${r.c.real}\0${o.size}\0${fsx.statSync(r.c.real).mtimeMs}`, buf) : { ok: false };
      if (!st.ok) return serve(id, opts);
      page = CF.notesPage({ name, kind, images: st.images, pages: st.pages });
    } else page = CF.notesPage({ name, kind, mime: CF.mimeOf(name), images: [buf.toString("base64")] });
    const body = Buffer.from(page + helper, "utf8");
    const headers = CF.headersFor({ name, size: body.length }, { ...opts, wrapped: true, ...(still ? { scripts: false } : {}) });
    return { ok: true, body, size: body.length, headers };
  }

  // His tile's first-page picture (SPEC "Files in chat" › his attachments): a PDF, doc or sheet drawn by macOS Quick Look
  // (deps.thumbnail(realpath) → JPEG Buffer | null), kept by realpath + size + modified time (the newest 40); a failure
  // is never kept, so the next draw asks again. No picture: { ok: false } and the tile shows its icon and name.
  const thumbs = new Map();
  async function serveThumb(id) {
    const r = current(id);
    if (!r.ok) return { ok: false, reason: r.reason };
    if (!deps.thumbnail || !CF.thumbable(path.basename(r.e.path))) return { ok: false, reason: "binary" };
    let mt = 0;
    try { mt = fsx.statSync(r.c.real).mtimeMs; } catch { return { ok: false, reason: "missing" }; }
    const key = `${r.c.real}\0${r.c.size}\0${mt}`;
    let jpeg = thumbs.get(key);
    if (!jpeg) {
      try { jpeg = await deps.thumbnail(r.c.real); } catch { jpeg = null; }
      if (!jpeg || !jpeg.length) return { ok: false, reason: "binary" };
      thumbs.set(key, jpeg);
      while (thumbs.size > 40) thumbs.delete(thumbs.keys().next().value);
    }
    return { ok: true, body: jpeg, size: jpeg.length, headers: CF.thumbHeaders(jpeg.length) };
  }

  // The Mac's buttons (the app window only; the phone has no route to these). Each takes the id, never a path.
  const NO = (reason) => ({ ok: false, error: `Can't: ${CF.reasonWords(reason)}.` });
  async function open(id) {
    const r = current(id);
    if (!r.ok) return NO(r.reason);
    if (CF.runs(path.basename(r.e.path)) || (r.c.mode & 0o111)) return { ok: false, error: "This file could run something, so it isn't opened from here. Use Show in Finder." };
    if (!deps.shell) return NO("off");
    const err = await deps.shell.openPath(r.c.real);
    return err ? { ok: false, error: "The Mac couldn't open it." } : { ok: true };
  }
  async function reveal(id) {
    const r = current(id);
    if (!r.ok) return NO(r.reason);
    if (!deps.shell) return NO("off");
    deps.shell.showItemInFolder(r.c.real);
    return { ok: true };
  }
  async function saveCopy(id) {
    const r = current(id);
    if (!r.ok) return NO(r.reason);
    if (!deps.pickSave) return NO("off");
    const dest = await deps.pickSave(path.basename(r.e.path));
    if (!dest) return { ok: false, cancelled: true };
    const again = current(id); // the dialog was open a while: checked once more
    if (!again.ok) return NO(again.reason);
    try { await fs.promises.copyFile(again.c.real, dest); return { ok: true }; } catch { return { ok: false, error: "Couldn't save the copy." }; }
  }

  // Save to Downloads (the card's one click, no dialog): a copy in the user's Downloads folder, never over a file already there:
  // "r.pdf", else "r (2).pdf" … "r (99).pdf". Answers the name it saved as, never a path.
  async function saveToDownloads(id) {
    const r = current(id);
    if (!r.ok) return NO(r.reason);
    const dir = deps.downloadsDir && deps.downloadsDir();
    if (!dir) return NO("off");
    const name = path.basename(r.e.path), ext = path.extname(name), stem = ext ? name.slice(0, -ext.length) : name;
    for (let n = 1; n < 100; n++) {
      const as = n === 1 ? name : `${stem} (${n})${ext}`;
      try { await fs.promises.copyFile(r.c.real, path.join(dir, as), fs.constants.COPYFILE_EXCL); return { ok: true, savedAs: as }; }
      catch (e) { if (!e || e.code !== "EEXIST") return { ok: false, error: "Couldn't save the copy." }; }
    }
    return { ok: false, error: "Downloads already holds 99 copies of it." };
  }

  return { rewrite, rewriteHis, idFor, register, knows: (id) => ids.has(id), info, linkInfo, text, serve, servePage, serveThumb, open, reveal, saveCopy, saveToDownloads, size: () => ids.size };
}

// This Mac's files with a linked Mac's behind them (SPEC "Files over the link"): an id made here is always answered here;
// one a linked Mac's chat carried goes to link/files.js. linked() → that, or null. Every answer may be a promise.
const BY_ID = ["info", "text", "serve", "servePage", "serveThumb", "open", "reveal", "saveCopy", "saveToDownloads"];
function withLinked(files, linked) {
  const out = { ...files };
  for (const m of BY_ID) out[m] = (id, ...rest) => { const l = files.knows(id) ? null : linked(); return l && l.has(id) ? l[m](id, ...rest) : files[m](id, ...rest); };
  return out;
}

module.exports = { createChatFiles, withLinked, resolveFile, TTL_MS };
