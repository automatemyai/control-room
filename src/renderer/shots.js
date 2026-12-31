"use strict";
// Screenshots (SPEC "Screenshots"): one of the two parts of the Mac's right sidebar (#notes), under Notes unless he
// swapped them; both show at once, and either folds to its title bar (settings.sideFold, sideOrder).
// A grid of iCloud Drive's Screenshots folder, newest first, and Keep/ in a fold. The list lives in main
// (window.cr.shots()); the state push carries only a change stamp (shots.rev), which tells an open list to read again.
// The divider between the two drags (settings.sideSplit: Notes' share, CRShots.clampSplit; two thirds by default).
// The phone (SPEC "Screenshots" › Phone): no room to stack, so Notes and Screenshots are two tabs of its bottom bar
// (phone.js ptabSync; notes.js ntIcon opens either) drawn in the one Notes screen; the side is the page's own, never a setting. Thumbnails and files come one by one over GET /api/shot (CRShots.shotUrl); a tap on a
// picture opens it full screen (shView), Save to Photos hands the file to the share sheet, Send to attaches it to that lane's
// composer and opens its chat. No Copy, Finder or drag there. A tile is its picture: the time sits on it, and every tool
// waits in the sheet (shSheetHtml, drawn into notes.js's #nt-sheet host; the phone's ⋯, the Mac's ⋯ among its hover icons).
// Every name here is sh…, every class sh- (the sheet's shell is notes.css's nt-). File names are esc()'d.
// Off by default (SPEC "Screenshots" › Off): main's state carries shots: null until the user's config names a folder,
// and then nothing of Screenshots shows on either door (shOnSet) and Notes has the whole sidebar.

const sh = { on: false, ready: false, side: "notes", split: CRShots.SPLIT, fold: "", order: "notes", rev: 0, items: null, failed: "", loading: false, again: false, showKept: false, pick: null, busy: null, err: {}, gone: {},
  save: {}, files: new Map(), view: null, sheet: null, pop: null };
const shPhone = () => !!window.CR_PHONE;
// On the phone with another Mac in view (shim.js crMac.base) the list is that Mac's, so its files are fetched from it.
const shBase = () => (window.CR_PHONE && window.crMac && window.crMac.base) || "";
const shUrl = (i, which) => shBase() + CRShots.shotUrl(i, which);
const shImg = (u) => (window.crImgSrc ? window.crImgSrc(u) : u); // the neutral page: read with the token (phone/shim.js)
const SH_UNDO_MS = 6000;

const shEl = (id) => document.getElementById(id);
const shId = (i) => (i.kept ? "k/" : "t/") + i.name;
const shFind = (id) => (sh.items || []).find((i) => shId(i) === id) || null;
// The Mac shows the list whenever the sidebar is open; the phone only on its Screenshots tab.
const shShowing = () => sh.on && typeof nt !== "undefined" && nt.open && (!shPhone() || sh.side === "shots");

// app.js takeState, after ntTake: the remembered split once (the Mac), then the folder's stamp.
function shTake(s) {
  const rev = (s && s.shots && s.shots.rev) || 0, on = !!(s && s.shots);
  if (on !== sh.on || !sh.ready) shOnSet(on);
  if (!sh.ready) {
    sh.ready = true; sh.rev = rev;
    if (!shPhone()) {
      const st = (s && s.settings) || {};
      shSplitSet(st.sideSplit); shOrderSet(st.sideOrder); shFoldSet(st.sideFold);
    }
    shApply();
    if (shShowing()) shLoad();
    return;
  }
  if (rev !== sh.rev) { sh.rev = rev; if (shShowing()) shLoad(); }
}

// On or off (main's word: state.shots is null while the user's config names no folder). Off: the phone's Screenshots
// tab (the Mac has no Screenshots icon), the swap button, the divider, its part and Notes' fold bar are hidden, a saved fold or order counts for
// nothing, and no list is read. picker.js (the + menu's row) and search.js (Find's action) ask shOn().
const SH_PARTS = ["sh-toggle", "sh-swap", "sh-split", "sh-body", "sh-bar-notes"];
function shOn() { return sh.on; }
function shOnSet(on) {
  sh.on = !!on;
  for (const id of SH_PARTS) { const n = shEl(id); if (n) n.hidden = !sh.on; }
  const panel = shEl("notes");
  if (panel && !shPhone()) panel.setAttribute("aria-label", sh.on ? "Notes and Screenshots" : "Notes");
  if (!sh.on) { sh.side = "notes"; sh.items = null; sh.pick = null; shViewClose(); shSheetOff(); }
  shFoldSet(sh.fold);
  shApply();
}

// Which part notes.js's toggle should focus for: always "notes" on the Mac (the jot box), the phone's tab there.
function shSide() { return sh.side; }

// notes.js ntSet: the panel opened or closed.
function shOpened(on) { if (on && shShowing()) shLoad(); if (!on) { shViewClose(); shSheetOff(); } }

// The phone's side (its bottom bar's Notes / Screenshots tabs; phone.js wraps this to mark the tab). The Mac has none:
// both parts show, #notes[data-side] stays "notes".
function shApply() {
  const panel = shEl("notes"), body = shEl("sh-body");
  if (!panel || !body || !shPhone()) return;
  panel.dataset.side = sh.side;
  body.hidden = !sh.on || sh.side !== "shots";
}

// The phone: shows that tab. The Mac (Find's Screenshots action): reads the folder and puts focus on the first tile.
function shTab(side) {
  if (!sh.on || (side !== "notes" && side !== "shots")) return;
  if (!shPhone()) {
    if (side === "shots" && CRShots.folded(sh.fold, "shots")) shFoldSave(CRShots.foldToggle(sh.fold, "shots"));
    if (side === "shots") shLoad().then(() => shEl("sh-list")?.querySelector("button")?.focus({ preventScroll: true }));
    return;
  }
  sh.side = side;
  shApply();
  if (side === "shots") shLoad();
}

// ---------- the Mac: fold either part, swap which is on top ----------

// notes.js's two sidebar icons: is that part folded, and show it (unfold; Screenshots also reads the folder and takes the focus).
function shFolded(part) { return sh.on && !shPhone() && CRShots.folded(sh.fold, part); }
function shShow(part) {
  if (shPhone() || !sh.on) return;
  if (part === "shots") { shTab("shots"); return; }
  if (CRShots.folded(sh.fold, part)) shFoldSave(CRShots.foldToggle(sh.fold, part));
}

// The folded parts ("", "notes", "shots", "notes shots"): the CSS hides a folded part's body and the divider.
function shFoldSet(v) {
  sh.fold = CRShots.foldOf(v);
  const panel = shEl("notes");
  if (panel) { if (sh.fold && sh.on) panel.dataset.fold = sh.fold; else delete panel.dataset.fold; }   // off: Notes is never folded away
  for (const part of CRShots.ORDERS) {
    const bar = shEl("sh-bar-" + part), off = CRShots.folded(sh.fold, part), word = part === "notes" ? "Notes" : "Screenshots";
    if (bar) { bar.setAttribute("aria-expanded", String(!off)); bar.title = (off ? "Show " : "Fold ") + word; }
  }
  if (typeof ntApply === "function" && typeof nt !== "undefined" && nt.ready) ntApply();   // the sidebar button's pressed state and label
  return sh.fold;
}
function shFoldSave(v) {
  shFoldSet(v);
  if (typeof settings !== "undefined") settings.sideFold = sh.fold;
  window.cr.setSetting("sideFold", sh.fold);
}

// Which part is on top. The nodes move, so the keyboard's order is the order on screen.
function shOrderSet(v) {
  sh.order = CRShots.orderOf(v);
  const panel = shEl("notes"), body = shEl("sh-body"), bar = shEl("sh-split"), first = shEl("sh-bar-notes"), swap = shEl("sh-swap");
  if (panel && body && bar && first && typeof panel.insertBefore === "function") {
    if (sh.order === "shots") { panel.insertBefore(body, first); panel.insertBefore(bar, first); }
    else { panel.appendChild(bar); panel.appendChild(body); }
  }
  if (swap) { const say = sh.order === "shots" ? "Put Notes on top" : "Put Screenshots on top"; swap.title = say; swap.setAttribute("aria-label", say); }
  return sh.order;
}
function shOrderSave(v) {
  shOrderSet(v);
  if (typeof settings !== "undefined") settings.sideOrder = sh.order;
  window.cr.setSetting("sideOrder", sh.order);
}

// ---------- the Mac: the divider between Notes and Screenshots ----------

// Notes' share of the height the two lists divide; the CSS reads it as two flex weights.
function shSplitSet(v) {
  sh.split = CRShots.clampSplit(v);
  const panel = shEl("notes"), bar = shEl("sh-split");
  if (panel) { panel.style.setProperty("--sh-notes", String(sh.split)); panel.style.setProperty("--sh-shots", String(Math.round((1 - sh.split) * 1000) / 1000)); }
  if (bar) bar.setAttribute("aria-valuenow", String(Math.round(sh.split * 100)));
  return sh.split;
}
function shSplitSave() {
  if (typeof settings !== "undefined") settings.sideSplit = sh.split;
  window.cr.setSetting("sideSplit", sh.split);
}
(function () {
  const bar = shEl("sh-split");
  if (!bar || shPhone()) return;
  const at = (e) => {
    // The two parts that divide the height: Notes' list and Screenshots (its bar included); the top one's edge is the zero.
    const list = shEl("nt-list"), body = shEl("sh-body");
    if (!list || !body) return sh.split;
    const top = (sh.order === "shots" ? body : list).getBoundingClientRect().top, h = bar.offsetHeight;
    return shSplitSet(CRShots.splitFor(sh.order, CRShots.splitAt(e.clientY, top, top + list.offsetHeight + body.offsetHeight + h, h)));
  };
  bar.addEventListener("pointerdown", (e) => { e.preventDefault(); bar.setPointerCapture(e.pointerId); bar.classList.add("sh-drag"); });
  bar.addEventListener("pointermove", (e) => { if (bar.classList.contains("sh-drag")) at(e); });
  bar.addEventListener("pointerup", (e) => { if (!bar.classList.contains("sh-drag")) return; bar.classList.remove("sh-drag"); at(e); shSplitSave(); });
  bar.addEventListener("pointercancel", () => { if (bar.classList.contains("sh-drag")) { bar.classList.remove("sh-drag"); shSplitSave(); } });
  bar.addEventListener("dblclick", () => { shSplitSet(CRShots.SPLIT); shSplitSave(); });
  bar.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const down = (e.key === "ArrowDown") === (sh.order === "notes");   // the divider moves the way the arrow points
    shSplitSet(sh.split + (down ? 0.05 : -0.05)); shSplitSave();
  });
})();

// Reads the list again. The promise settles when this read (and any read asked for during it) is done, so the + menu's
// Screenshots level can wait on it.
function shLoad() {
  if (!sh.on) return Promise.resolve();
  if (sh.loading) { sh.again = true; return sh.pending; }
  sh.loading = true;
  sh.pending = (async () => {
    let v = null;
    try { v = await window.cr.shots(); } catch { v = null; }
    sh.loading = false;
    if (v && Array.isArray(v.items)) { sh.items = v.items; sh.failed = ""; }
    else sh.failed = (v && v.error) || "Could not read the Screenshots folder.";
    shDraw(); shViewDraw();
    if (sh.again) { sh.again = false; await shLoad(); }
  })();
  return sh.pending;
}

const shErrHtml = (id) => (sh.err[id] ? `<div class="sh-err" role="alert">${esc(sh.err[id])}</div>` : "");

// The lane letters: a tap attaches the file to that lane's composer and opens it. Never a send.
function shLettersHtml(i, cls) {
  const id = esc(shId(i)), off = sh.busy ? " disabled" : "";
  const lanes = typeof roster !== "undefined" ? CRUi.sidebarOrder(roster) : [];
  return `<div class="${cls}">${lanes.map((a) => `<button type="button" data-sh="to" data-id="${id}" data-key="${esc(a.key)}" title="Attach to ${esc(a.name)}"${off}>${esc(a.letter || a.name)}</button>`).join("")}</div>`;
}

// A tile is its picture, in the picture's own shape (SPEC "Screenshots" › A tile): the time on a scrim along its bottom edge, a bookmark when kept.
// The phone adds one ⋯ (the sheet). The Mac shows four icons while the pointer is on the tile: Send (the letters row
// under the picture), Copy (pictures), Keep, ⋯. No word buttons.
function shTileHtml(i) {
  const key = shId(i), id = esc(key), name = esc(i.name), phone = shPhone();
  // The tile takes the picture's own shape, within limits (CRShots.boxOf); a wide strip shows whole in a 2:1 tile.
  const box = CRShots.boxOf(i.ratio), shape = ` style="aspect-ratio:${box.ratio}"`, picCls = box.whole ? "sh-pic sh-whole" : "sh-pic";
  if (sh.gone[key]) {
    return `<div class="sh-tile sh-gone"${shape}><span>Deleted</span> · <button type="button" data-sh="undo" data-id="${id}">Undo</button></div>`;
  }
  const time = esc(i.kept ? CRShots.timeLabel(i.at, Date.now()) : CRShots.clockLabel(i.at));
  const kept = i.kept ? `<span class="sh-kept" title="Kept" aria-label="Kept">${NT_ICON.keep}</span>` : "";
  if (i.cloud) {
    return `<div class="sh-tile sh-cloud" title="${name}"><div class="sh-pic"${shape}><div class="sh-thumb"><span class="sh-wait">Downloading…</span></div>${kept}<div class="sh-cap"><span class="sh-time">${time}</span></div></div></div>`;
  }
  const src = shThumbSrc(i);
  const pic = src ? `<img src="${esc(src)}" alt="${name}" draggable="false"${phone ? ' loading="lazy"' : ""}>` : `<span class="sh-noimg">${name}</span>`;
  const off = sh.busy === key ? " disabled" : "", on = sh.pick === key || sh.sheet === key;
  const more = `<button type="button" class="sh-more" data-sh="sheet" data-id="${id}" aria-label="More" title="More"${sh.sheet === key ? ' aria-expanded="true"' : ""}>${NT_ICON.more}</button>`;
  let h = `<div class="sh-tile"${phone ? "" : ` draggable="true" data-sh-drag="${id}"`} title="${name}"><div class="${picCls}"${shape}>` +
    `<button type="button" class="sh-thumb" data-sh="open" data-id="${id}" aria-label="Open ${name}">${pic}${i.kind === "video" ? '<span class="sh-play" aria-hidden="true">▶</span>' : ""}</button>` +
    kept + `<div class="sh-cap"><span class="sh-time">${time}</span>${phone ? more : ""}</div>` +
    (phone ? "" : `<div class="sh-hover${on ? " sh-on" : ""}">` +
      `<button type="button" data-sh="pick" data-id="${id}" aria-label="Send to a lane" title="Send to a lane"${sh.pick === key ? ' aria-expanded="true"' : ""}>${NT_ICON.send}</button>` +
      (i.kind === "image" ? `<button type="button" data-sh="copy" data-id="${id}" aria-label="Copy" title="Copy">${NT_ICON.copy}</button>` : "") +
      `<button type="button" data-sh="${i.kept ? "unkeep" : "keep"}" data-id="${id}" aria-label="${i.kept ? "Unkeep" : "Keep"}" title="${i.kept ? "Unkeep" : "Keep"}"${off}>${NT_ICON.keep}</button>` +
      more + "</div>") + "</div>";
  if (!phone && sh.pick === key) h += shLettersHtml(i, "sh-pick");
  return h + shErrHtml(key) + "</div>";
}

// The Mac's list carries data URLs; the phone's says only whether a thumbnail exists, and fetches it by address.
function shThumbSrc(i) {
  if (!i.thumb) return "";
  return shPhone() ? shImg(shUrl(i, "thumb")) : i.thumb;
}

// Two columns of tiles of unlike heights: each tile goes to the shorter column (CRShots.columns), newest first.
const shGridHtml = (items) => `<div class="sh-grid">${CRShots.columns(items, 2).map((col) => `<div class="sh-col">${col.map(shTileHtml).join("")}</div>`).join("")}</div>`;

function shListHtml() {
  if (sh.failed && !sh.items) return `<div class="sh-empty">${esc(sh.failed)}</div>`;
  if (!sh.items) return `<div class="sh-empty">Reading…</div>`;
  const top = sh.items.filter((i) => !i.kept), kept = sh.items.filter((i) => i.kept);
  let h = top.length ? CRShots.byDay(top, Date.now()).map((g) => `<div class="sh-day"><span>${esc(g.label)}</span><span class="sh-n">${g.items.length}</span></div>` +
    shGridHtml(g.items)).join("") : `<div class="sh-empty">No screenshots.</div>`;
  if (kept.length) {
    h += `<button type="button" class="sh-fold" data-sh="kept" aria-expanded="${sh.showKept}">${sh.showKept ? "▾" : "▸"} Kept · <span class="sh-n">${kept.length}</span></button>`;
    if (sh.showKept) h += shGridHtml(kept);
  }
  return h;
}

function shDraw() {
  const list = shEl("sh-list");
  if (!list) return;
  const html = shListHtml();
  if (list.dataset.key !== html) { list.dataset.key = html; list.innerHTML = html; }   // unchanged: no rebuild under the pointer
  shSheetDraw();
}

// ---------- the sheet: one screenshot's tools (notes.js's host and shell, SPEC "Screenshots" › The sheet) ----------

// notes.js ntSheetDown calls this (the veil, the grabber, Escape, the phone's Back): the sheet is no longer ours.
function shSheetShut() { if (!sh.sheet) return; sh.sheet = null; sh.pop = null; shDraw(); }
function shSheetOff() { sh.sheet = null; sh.pop = null; if (typeof ntSheetOff === "function") ntSheetOff("sh"); }

// Its picture and when it was made, "Send to" with the lane letters (attaches and opens that lane, never sends), then
// the rows: the phone's Save to Photos and Keep, the Mac's Show in Finder, Copy and Keep. Delete sits alone, in red.
// The phone's sheet leads with the picture; the Mac's menu sits beside the tile, so it leaves the picture out.
function shSheetHtml(i) {
  const key = shId(i), id = esc(key), name = esc(i.name), phone = shPhone(), off = sh.busy === key ? " disabled" : "";
  const src = shThumbSrc(i);
  const what = (i.kind === "video" ? "Recording" : "Screenshot") + (i.kept ? " · Kept" : ` · goes away ${CRShots.goneLabel(i.at, Date.now())} unless kept`);
  const keep = ntRowHtml(`data-sh="${i.kept ? "unkeep" : "keep"}" data-id="${id}"${off}`, NT_ICON.keep, i.kept ? "Unkeep" : "Keep");
  return `<div class="nt-veil" data-sh="sheet-x"></div><div class="nt-sheet-in" role="dialog" aria-modal="true" aria-label="Screenshot">` +
    `<button type="button" class="nt-grab" data-sh="sheet-x" aria-label="Close"></button>` +
    `<div class="sh-head">${src && phone ? `<img src="${esc(src)}" alt="${name}" draggable="false">` : ""}<div><div class="sh-head-t">${esc(CRShots.whenLabel(i.at, Date.now()))}</div>` +
    `<div class="sh-head-s">${esc(what)}</div></div></div>` +
    `<div class="nt-sheet-lab">Send to</div>` + ntLanesHtml("nt-send", (a) => `data-sh="to" data-id="${id}" data-key="${esc(a.key)}" title="Attach to ${esc(a.name)}"`, "", sh.busy ? " disabled" : "") + shErrHtml(key) +
    `<div class="nt-rows">` +
    (phone ? ntRowHtml(`data-sh="photos" data-id="${id}"`, NT_ICON.photos, shSaveWord(key))
      : ntRowHtml(`data-sh="reveal" data-id="${id}"`, NT_ICON.finder, "Show in Finder") + (i.kind === "image" ? ntRowHtml(`data-sh="copy" data-id="${id}"`, NT_ICON.copy, "Copy") : "")) +
    keep + "</div>" +
    `<div class="nt-rows">${ntRowHtml(`data-sh="del" data-id="${id}"`, NT_ICON.del, "Delete", "nt-red")}</div></div>`;
}

// After every list draw: the sheet follows its file, and goes when the file left the list or the list stopped showing.
// A read still under way may not hold a file that was just kept: it waits for the next one.
function shSheetDraw() {
  if (!sh.sheet || typeof ntSheetPut !== "function") return;
  const i = shFind(sh.sheet);
  if (!i && (sh.loading || sh.again)) return;
  if (!i || i.cloud || sh.gone[sh.sheet] || !shShowing()) { shSheetOff(); return; }
  // The Mac's menu hangs from the tile's ⋯: a tile no longer drawn (kept into the folded Kept) has no place for it.
  if (!shPhone() && !sh.pop && document.querySelector && !document.querySelector(shMoreSel(sh.sheet))) { shSheetOff(); return; }
  ntSheetPut("sh", shSheetHtml(i));
  if (typeof ntPopPlace === "function") ntPopPlace(sh.pop, shMoreSel(sh.sheet));
}
// The Mac: the sheet is a menu beside its tile (notes.js ntPopPlace; SPEC "Notes" › The sheet): under the tile's ⋯,
// or at the pointer of a right-click (sh.pop). A file's name may hold a quote, so its selector is escaped.
const shMoreSel = (id) => `#sh-list [data-sh="sheet"][data-id="${String(id).replace(/["\\]/g, "\\$&")}"]`;

// One click's action on one file; a refusal reads under its tile.
async function shAct(id, action) {
  const i = shFind(id);
  if (!i) return null;
  delete sh.err[id];
  let r = null;
  try { r = await window.cr.shotAct(action, i.name, i.kept); } catch { r = null; }
  if (!r || !r.ok) { sh.err[id] = (r && r.error) || "That did not go."; shDraw(); shViewDraw(); return null; }
  return r;
}

// A copy of the file goes into lane key's composer as an attachment. Never sent: only the user's own Send sends it.
// true when it went in; a refusal is in sh.err[id] (shown under the tile and in its sheet). Used by Send to… and the + menu's Screenshots.
async function shAttach(id, key) {
  if (sh.busy) return false;
  const i = shFind(id);
  if (!i || i.cloud || typeof draft !== "function") return false;
  sh.busy = id; shDraw();
  const r = await shAct(id, "attach");
  sh.busy = null;
  if (!r) { shDraw(); return false; }
  const src = i.kind === "image" ? shThumbSrc(i) : "";
  if (typeof isLinked === "function" && isLinked(key) && typeof carryFile === "function") { // on to the Mac that owns the chat (compose.js)
    const entry = { name: i.name, path: "", uploading: true, ...(src ? { src } : {}) };
    draft(key).files.push(entry); syncComposer(key);
    if (await carryFile(key, entry, r.path)) { syncComposer(key); sendIfAdded(key); return true; }
    sh.err[id] = draft(key).msg || "Couldn't attach that screenshot. Try again."; return false;
  }
  if (typeof fcHisNote === "function") fcHisNote(r.path, r.id);
  draft(key).files.push({ name: i.name, path: r.path, ...(src ? { src } : {}) });
  return true;
}

// Send to…: attached, then the lane opens in the focused pane (the phone: its chat, the draft holding the file).
async function shSend(id, key) {
  if (!(await shAttach(id, key))) return;
  sh.pick = null; shSheetOff(); shDraw();
  if (shPhone()) { if (typeof ntSet === "function") ntSet(false); if (typeof openHere === "function") openHere(key); }
  else if (typeof openByKey === "function") openByKey(key, false);
  if (typeof syncComposer === "function") syncComposer(key);
}

// The + menu's Screenshots level (picker.js): the newest n on the top level that can be attached now (no iCloud
// placeholder, none waiting on its Undo).
const shRecent = (n) => (sh.items || []).filter((i) => !i.kept && !i.cloud && !sh.gone[shId(i)]).slice(0, n);

// Delete: the tile hides at once and offers Undo for 6 s; only then does the file go to the Trash.
function shDelete(id) {
  const i = shFind(id);
  if (!i || sh.gone[id]) return;
  delete sh.err[id];
  if (sh.pick === id) sh.pick = null;
  if (sh.sheet === id) shSheetOff();
  if (sh.view === id) shViewClose();
  sh.gone[id] = setTimeout(async () => {
    const r = await shAct(id, "trash");
    delete sh.gone[id];
    if (r) await shLoad(); else shDraw();
  }, SH_UNDO_MS);
  shDraw();
}

function shUndo(id) {
  if (!sh.gone[id]) return;
  clearTimeout(sh.gone[id]); delete sh.gone[id];
  shDraw();
}

// ---------- the phone: Save to Photos and the viewer ----------

const shSaveWord = (id) => (sh.save[id] === "get" ? "Getting…" : sh.save[id] === "tap" ? "Save now" : "Save to Photos");

// Save to Photos: the file is fetched, then handed to the share sheet (Save Image / Save Video). iOS wants the share from a
// tap with no wait in between; when the fetch took too long it refuses, so the button reads "Save now" and the next tap
// shares the file already here. The last three files are kept in memory, no more.
async function shPhotos(id) {
  const i = shFind(id);
  if (!i || sh.save[id] === "get") return;
  delete sh.err[id];
  let f = sh.files.get(id);
  if (!f) {
    sh.save[id] = "get"; shDraw(); shViewDraw();
    try {
      const r = await (window.crGet || fetch)(shUrl(i, "full"), { credentials: shBase() ? "include" : "same-origin", cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const blob = await r.blob();
      f = new File([blob], i.name, { type: blob.type || CRShots.typeOf(i.name) });
      sh.files.set(id, f);
      while (sh.files.size > 3) sh.files.delete(sh.files.keys().next().value);
    } catch {
      delete sh.save[id]; sh.err[id] = "Couldn't get the file from the Mac."; shDraw(); shViewDraw(); return;
    }
  }
  if (!(navigator.canShare && navigator.canShare({ files: [f] }))) {
    delete sh.save[id]; sh.err[id] = "This phone can't save it from here."; shDraw(); shViewDraw(); return;
  }
  try {
    await navigator.share({ files: [f] });
    delete sh.save[id];
  } catch (e) {
    if (e && e.name === "NotAllowedError") sh.save[id] = "tap";   // the wait used up the tap: the next tap shares at once
    else delete sh.save[id];                                      // cancelled
  }
  shDraw(); shViewDraw();
}

// A picture's tap on the phone: full screen over the Notes screen. Under it "Send to" and the lane letters, always
// there (one tap attaches and opens that lane), then Photos, Keep, Delete. A video shows its thumbnail (Switchboard's
// page does not play video): Save to Photos saves it, Photos plays it.
function shView(id) {
  if (!shFind(id)) return;
  sh.view = id; sh.pick = null; shSheetOff();
  let el = shEl("sh-view");
  if (!el) {
    el = document.createElement("div");
    el.id = "sh-view"; el.className = "sh-view"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
    document.body.appendChild(el);
  }
  el.dataset.key = "";
  shViewDraw();
}
function shViewOpen() { return !!sh.view; }
function shViewClose() {
  sh.view = null;
  shEl("sh-view")?.remove();
}
function shViewDraw() {
  const el = shEl("sh-view");
  if (!el || !sh.view) return;
  const i = shFind(sh.view);
  if (!i && (sh.loading || sh.again)) return;   // just kept: the read that holds its new place is still coming
  if (!i) { shViewClose(); return; }
  const key = shId(i), id = esc(key), name = esc(i.name), off = sh.busy === key ? " disabled" : "";
  const body = i.kind === "image"
    ? `<img src="${esc(shImg(shUrl(i, "full")))}" alt="${name}">`
    : `<div class="sh-view-vid">${shThumbSrc(i) ? `<img src="${esc(shThumbSrc(i))}" alt="${name}">` : ""}<span>Videos play in Photos: tap Save to Photos.</span></div>`;
  const html = `<header class="sh-view-top"><button type="button" class="pback" data-sh="close" aria-label="Close">${typeof P_ICON !== "undefined" ? P_ICON.back : ""}<span>Screenshots</span></button>` +
    `<span class="sh-view-t">${esc(CRShots.whenLabel(i.at, Date.now()))}</span></header>` +
    `<div class="sh-view-body">${body}</div>` +
    `<div class="sh-view-lab">Send to</div>` + shLettersHtml(i, "sh-pick") + shErrHtml(key) +
    `<div class="sh-view-foot"><button type="button" data-sh="photos" data-id="${id}">${NT_ICON.photos}<span>${shSaveWord(key)}</span></button>` +
    `<button type="button" data-sh="${i.kept ? "unkeep" : "keep"}" data-id="${id}"${off}>${NT_ICON.keep}<span>${i.kept ? "Unkeep" : "Keep"}</span></button>` +
    `<button type="button" class="sh-red" data-sh="del" data-id="${id}">${NT_ICON.del}<span>Delete</span></button></div>`;
  if (el.dataset.key !== html) { el.dataset.key = html; el.innerHTML = html; }
}

// The viewer's neighbours, in the order the list shows them: an unkept one steps through the unkept (newest first),
// a kept one through Kept. One waiting on its Undo is skipped.
function shViewIds() {
  const cur = shFind(sh.view);
  if (!cur) return [];
  return (sh.items || []).filter((i) => !!i.kept === !!cur.kept && (!sh.gone[shId(i)] || shId(i) === sh.view)).map(shId);
}
function shViewNext(dir) { const ids = shViewIds(), at = ids.indexOf(sh.view); return at < 0 ? null : ids[at + dir] || null; }
function shViewStep(dir) {
  const id = shViewNext(dir);
  if (!id) return false;
  sh.view = id; sh.pick = null;
  shViewDraw();
  return true;
}

// Phone: a sideways swipe on the picture steps to the next or previous screenshot (ruled 2026-12-14), the way a
// reply's files step in chat (files.js): past 70px or a flick it goes, else it springs back; at either end it gives a
// little and springs back. Never from the left edge (Back's), never with two fingers down.
(function () {
  let g = null;
  const bodyOf = () => shEl("sh-view")?.querySelector?.(".sh-view-body") || null;
  const still = () => !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  document.addEventListener("touchstart", (e) => {
    g = null;
    if (!shPhone() || !sh.view || e.touches.length !== 1 || e.touches[0].clientX <= 24) return;
    const body = bodyOf();
    if (!body || !body.contains(e.target)) return;
    g = { body, id: sh.view, x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp, axis: null, dx: 0, speed: 0 };
  }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (!g) return;
    if (e.touches.length !== 1 || sh.view !== g.id) { g.body.style.transform = ""; g = null; return; }
    const dx = e.touches[0].clientX - g.x, dy = e.touches[0].clientY - g.y;
    if (!g.axis) g.axis = CRUi.gestureAxis(dx, dy);
    if (!g.axis) return;
    if (g.axis === "y") { g = null; return; }
    e.preventDefault();
    const atEnd = !shViewNext(dx < 0 ? 1 : -1);
    g.speed = (dx - g.dx) / Math.max(1, e.timeStamp - g.t); g.t = e.timeStamp; g.dx = dx;
    g.body.style.transition = "none";
    g.body.style.transform = `translateX(${atEnd ? dx * 0.3 : dx}px)`;
  }, { passive: false });
  const end = () => {
    if (!g) return;
    const s = g; g = null;
    if (s.axis !== "x") return;
    const dir = s.dx < 0 ? 1 : -1, quick = still();
    const go = sh.view === s.id && !!shViewNext(dir) && (Math.abs(s.dx) > 70 || (Math.abs(s.speed) > 0.5 && Math.abs(s.dx) > 30));
    if (!go) { s.body.style.transition = quick ? "none" : "transform 200ms ease"; s.body.style.transform = ""; return; }
    s.body.style.transition = quick ? "none" : "transform 160ms ease";
    s.body.style.transform = `translateX(${-dir * 100}%)`;
    setTimeout(() => {
      if (sh.view !== s.id || !shViewStep(dir)) { s.body.style.transition = "none"; s.body.style.transform = ""; return; }
      const b = bodyOf();   // the step drew a new body
      if (quick || !b) return;
      b.style.transition = "none"; b.style.transform = `translateX(${dir * 40}px)`;
      requestAnimationFrame(() => { b.style.transition = "transform 180ms ease"; b.style.transform = ""; });
    }, quick ? 0 : 160);
  };
  document.addEventListener("touchend", end);
  document.addEventListener("touchcancel", end);
})();

document.addEventListener("click", (e) => {
  const fold = e.target.closest?.("#notes [data-sh-fold]");
  if (fold) { e.stopPropagation(); shFoldSave(CRShots.foldToggle(sh.fold, fold.dataset.shFold)); return; }
  if (e.target.closest?.("#notes [data-sh-swap]")) { e.stopPropagation(); shOrderSave(sh.order === "shots" ? "notes" : "shots"); return; }
  const b = e.target.closest?.("#notes [data-sh], #sh-view [data-sh], #nt-sheet [data-sh]");
  if (!b || b.disabled) return;
  e.stopPropagation();
  const a = b.dataset.sh, id = b.dataset.id || "";
  if (a === "close") { e.preventDefault(); shViewClose(); return; }
  if (a === "sheet-x") { if (typeof ntSheetDown === "function") ntSheetDown(); return; }
  if (a === "sheet") {
    if (sh.sheet === id) { shSheetOff(); shDraw(); return; }
    if (typeof ntSheetDown === "function") ntSheetDown();   // a note's sheet, were one up: one sheet at a time
    sh.sheet = id; sh.pop = null; sh.pick = null; delete sh.err[id]; shDraw(); return;
  }
  if (a === "kept") { sh.showKept = !sh.showKept; shDraw(); return; }
  if (a === "pick") { sh.pick = sh.pick === id ? null : id; delete sh.err[id]; shDraw(); shViewDraw(); return; }
  if (a === "to") { shSend(id, b.dataset.key || ""); return; }
  if (a === "del") { shDelete(id); return; }
  if (a === "undo") { shUndo(id); return; }
  if (a === "photos") { shPhotos(id); return; }
  if (a === "open" && shPhone()) { shView(id); return; }
  if (a === "open" || a === "reveal") { shAct(id, a); return; }
  if (a === "keep" || a === "unkeep") {
    if (sh.busy) return;
    sh.busy = id; shDraw(); shViewDraw();
    shAct(id, a).then((r) => {
      sh.busy = null;
      if (!r) { shDraw(); shViewDraw(); return; }
      // The file moved, so its id did: whatever was open on it follows it.
      const now = (a === "keep" ? "k/" : "t/") + id.slice(2);
      for (const k of ["sheet", "view", "pick"]) if (sh[k] === id) sh[k] = now;
      sh.again = sh.loading;   // a read under way may predate the move
      shLoad();
    });
    return;
  }
  if (a === "copy") {
    shAct(id, "copy").then((r) => {
      if (!r || !b.isConnected) return;
      const t = b.querySelector && b.querySelector(".nt-row-t");   // a sheet row says it; a tile's icon lights
      if (t) { t.textContent = "Copied"; setTimeout(() => { if (t.isConnected) t.textContent = "Copy"; }, 1200); return; }
      b.classList.add("sh-did"); b.title = "Copied";
      setTimeout(() => { if (b.isConnected) { b.classList.remove("sh-did"); b.title = "Copy"; } }, 1200);
    });
  }
});

// The Mac: a right-click on a tile opens its menu at the pointer (a tile still downloading or waiting on its Undo has
// none), and the menu shuts when the list scrolls under it. notes.js shuts it on a press anywhere else and on Escape.
document.addEventListener("contextmenu", (e) => {
  const t = shPhone() ? null : e.target.closest?.("#sh-list [data-sh-drag]");
  if (!t || !shFind(t.dataset.shDrag)) return;
  e.preventDefault();
  if (typeof ntSheetDown === "function") ntSheetDown();   // one menu at a time
  const id = t.dataset.shDrag;
  sh.sheet = id; sh.pop = { x: e.clientX, y: e.clientY }; sh.pick = null; delete sh.err[id];
  shDraw();
});
document.addEventListener("scroll", (e) => { if (!shPhone() && sh.sheet && e.target === shEl("sh-list")) { shSheetOff(); shDraw(); } }, true);

// A tile's drag is the real file (main's startDrag): it drops into the mail app, Finder, any app, or onto a lane's chat
// (compose.js attaches dropped files).
document.addEventListener("dragstart", (e) => {
  const t = e.target.closest?.("#notes [data-sh-drag]");
  if (!t) return;
  e.preventDefault();
  const i = shFind(t.dataset.shDrag);
  if (i && !i.cloud) window.cr.shotDrag(i.name, i.kept);
});

// The slow fallback to the folder's watch, and the days ("Today" → "Yesterday").
setInterval(() => { if (shShowing()) shLoad(); }, 60000);
