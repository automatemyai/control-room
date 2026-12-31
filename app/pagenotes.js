"use strict";
// Page comments (SPEC "Files in chat" › Comments on a page), both doors. In an HTML file's Page view the head has a
// speech-bubble button: on, a click or tap on the page drops a numbered pin there and opens a note for it; the foot
// becomes "Comment on the whole page" and Send. Send puts every note in ONE message to the lane whose chat the file
// came from (its draft, then its Send), with a picture of each spot on the Mac. The pins live inside the page
// (lib/pagenotes-frame.js, which main appends to the Page view), so they move with the page and with any box in it
// that scrolls. Notes are kept per file in this page's memory until sent.
// 🚨 A message from the frame is the page's word, not ours: taken only from that frame's own window, and every field
// bounded (lib/pagenotes.js cleanAnchor).

const PN = globalThis.CRPageNotes;
const pnStore = new Map(); // file id -> { notes: [{ n, a, text, shot? }], whole, next }
let pnEdit = null;         // the open note: { n (0 = a new one), a, x, y, shot? }

const PN_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11.5a7.5 7.5 0 0 1-11.2 6.5L4 19.5l1.4-4.3A7.5 7.5 0 1 1 20 11.5z"/></svg>';

const pnOf = (id) => { if (!pnStore.has(id)) pnStore.set(id, { notes: [], whole: "", next: 1 }); return pnStore.get(id); };

// Unsent notes outlive a reload: an Update restarts the app, and his 22 notes went with it (2026-12-18 11:05 AM CST).
// Each file's notes, pictures and all, sit in this device's IndexedDB until sent, deleted or 30 days old.
const PN_DB = "crPageNotes", PN_OS = "drafts";
let pnDbP = null;
function pnDb() {
  if (!pnDbP) pnDbP = new Promise((res) => {
    try {
      const r = indexedDB.open(PN_DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(PN_OS);
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
    } catch { res(null); }
  });
  return pnDbP;
}
async function pnPut(id) {
  const db = await pnDb();
  if (!db || !FC.validId(id)) return;
  const st = pnStore.get(id);
  try {
    const os = db.transaction(PN_OS, "readwrite").objectStore(PN_OS);
    if (st && pnCount(st)) os.put({ notes: st.notes.map((x) => ({ a: x.a, text: x.text, shot: x.shot || null })), whole: st.whole, at: Date.now() }, id);
    else os.delete(id);
  } catch { /* off or full: the notes stay in this page's memory */ }
}
let pnPutT = null;
const pnPutSoon = (id) => { clearTimeout(pnPutT); pnPutT = setTimeout(() => pnPut(id), 400); };
(async () => {
  const db = await pnDb();
  if (!db) return;
  const stale = [];
  await new Promise((res) => {
    try {
      const rq = db.transaction(PN_OS, "readonly").objectStore(PN_OS).openCursor();
      rq.onsuccess = () => {
        const c = rq.result;
        if (!c) return res();
        const st = FC.validId(c.key) ? PN && PN.cleanDraft(c.value) : null;
        if (!st) stale.push(c.key);
        else if (!pnStore.has(c.key)) pnStore.set(c.key, st);
        c.continue();
      };
      rq.onerror = () => res();
    } catch { res(); }
  });
  if (stale.length) try { const os = db.transaction(PN_OS, "readwrite").objectStore(PN_OS); stale.forEach((k) => os.delete(k)); } catch { /* next start */ }
  if (fcViewer) pnSync(fcViewer);
})();
// The viewer closing or moving to another file: a note still being written is kept, as a click elsewhere keeps it.
function pnLeave(v) {
  const box = v && v.el && v.el.querySelector(".pn-pop textarea");
  if (box && box.value.trim() && pnEdit) pnSaveEdit(v);
}
const pnCount = (st) => st.notes.length + (st.whole.trim() ? 1 : 0);
// The lane chat the file came from (its card sits in that pane); none (the Inbox pane, the mail door): no comments.
function pnTarget(v) {
  const pane = v && v.from && v.from.closest && v.from.closest("[data-pane]");
  const k = pane && pane.dataset.pane;
  return k && typeof draft === "function" && typeof sendDraft === "function" ? k : null;
}
const pnFrame = (v) => v && v.el.querySelector("iframe.fv-page");
// A picture or a PDF is drawn inside the page (files.js fvShow) once comments start on it, while it has unsent notes,
// or when it shows sent ones.
const pnWants = (v, id) => !!PN && (v.pnWrap === id || (pnStore.has(id) && pnCount(pnStore.get(id)) > 0) || !!pnRev(v, id));

// The head's button (files.js fvShow): Page view of an HTML file in a lane's chat only.
// The sent comments this viewer shows (no comment mode then), or null.
const pnRev = (v, id) => (v.pnReview && v.pnId === id ? v.pnReview : pnOpening && pnOpening.fileId === id ? pnOpening : null);
const pnPins = (v) => (v.pnReview ? v.pnReview.notes : pnOf(v.id).notes).map((x) => ({ n: x.n, a: x.a }));

function pnHeadHtml(v, id, paged) {
  if (!paged || !PN || !pnTarget(v) || pnRev(v, id)) return "";
  const n = pnCount(pnOf(id));
  return `<button type="button" class="pn-btn" data-pn-mode aria-pressed="${!!v.pnOn}" title="Comment" aria-label="Comment">${PN_ICON}` +
    `<span class="pn-badge"${n ? "" : " hidden"}>${n}</span></button>`;
}

// After files.js drew the file: the foot's comment bar (hidden until the mode is on) and the frame told where the pins are.
function pnShown(v, id, paged) {
  pnEdit = null;
  const rev = paged && PN ? pnRev(v, id) : null;
  if (v.pnId !== id) { v.pnOn = false; v.pnId = id; } // another file: the mode starts off
  v.pnReview = rev;
  v.el.querySelector(".fv-panel").classList.toggle("pn-review", !!rev);
  if (rev) { // the sent comments: pins drawn, the list beside, no mode
    v.pnOn = false;
    v.el.querySelector(".fv-stage").insertAdjacentHTML("beforeend", pnListHtml(rev));
    pnSync(v);
    return;
  }
  if (!paged || !PN || !pnTarget(v)) { v.pnOn = false; return; }
  const foot = v.el.querySelector("[data-fv-foot]"), st = pnOf(id);
  const bar = document.createElement("div");
  bar.className = "pn-bar";
  bar.innerHTML = `<textarea class="pn-whole" rows="1" maxlength="${PN.NOTE_MAX}" placeholder="Comment on the whole page" aria-label="Comment on the whole page"></textarea>` +
    `<button type="button" class="fv-btn primary" data-pn-send>Send</button>`;
  bar.querySelector("textarea").value = st.whole;
  foot.appendChild(bar);
  pnMode(v, !!v.pnOn);
}

function pnMode(v, on) {
  // A picture or a PDF still shown as itself: comments start by drawing it again inside the page (files.js fvNotable).
  if (on && !pnFrame(v)) { v.pnWrap = v.id; v.pnOn = true; fvShow(v.idx); return; }
  v.pnOn = on;
  const b = v.el.querySelector("[data-pn-mode]");
  if (b) b.setAttribute("aria-pressed", String(on));
  v.el.querySelector("[data-fv-foot]").classList.toggle("pn-on", on);
  if (!on) pnCloseEdit(v);
  pnSync(v);
  if (on && !window.CR_PHONE) pnFocusSoon(v.el.querySelector(".pn-whole"), false);
}

// The pins and the mode to the frame, the counts to the head and Send.
function pnSync(v) {
  if (!v || !fcViewer || fcViewer !== v) return;
  if (v.pnReview) { const f = pnFrame(v); if (f && f.contentWindow) f.contentWindow.postMessage({ crNotes: 1, on: false, pins: pnPins(v), draft: null, edit: null }, "*"); return; }
  const st = pnOf(v.id), n = pnCount(st);
  const badge = v.el.querySelector(".pn-badge");
  if (badge) { badge.textContent = String(n); badge.hidden = !n; }
  // A new note still being typed counts for Send (pnSend adds it first): left out, Send stayed greyed and his click
  // did nothing until closing the viewer saved the note (his report 2026-12-21 1:41 PM CST).
  const box = pnEdit && !pnEdit.n ? v.el.querySelector(".pn-pop textarea") : null;
  const sn = n + (box && box.value.trim() && st.notes.length < PN.MAX_NOTES ? 1 : 0);
  const send = v.el.querySelector("[data-pn-send]");
  if (send) { send.textContent = sn ? `Send ${sn}` : "Send"; send.disabled = !sn; }
  const f = pnFrame(v);
  if (f && f.contentWindow) f.contentWindow.postMessage({ crNotes: 1, on: !!v.pnOn, pins: st.notes.map((x) => ({ n: x.n, a: x.a })), draft: pnEdit && !pnEdit.n ? pnEdit.a : null, edit: pnEdit ? pnEdit.n : null }, "*");
}

function pnFocusSoon(el, select) { if (el) setTimeout(() => { el.focus({ preventScroll: true }); if (select) el.select(); }, 0); }

// The note box: near the spot on the Mac (x, y: CSS px in the frame), at the bottom on the phone.
function pnOpenEdit(v, e) {
  pnCloseEdit(v, true);
  pnEdit = e;
  const st = pnOf(v.id), old = e.n ? st.notes.find((x) => x.n === e.n) : null;
  const stage = v.el.querySelector(".fv-stage"), f = pnFrame(v);
  const box = document.createElement("div");
  box.className = "pn-pop" + (window.CR_PHONE ? " pn-dock" : "");
  box.innerHTML = `<textarea rows="3" maxlength="${PN.NOTE_MAX}" placeholder="Add a comment" aria-label="Comment"></textarea>` +
    `<div class="pn-pop-row">${old ? `<button type="button" class="pn-quiet" data-pn-del>Delete</button>` : ""}<span class="pn-gap"></span>` +
    `<button type="button" class="fv-btn" data-pn-cancel>Cancel</button><button type="button" class="fv-btn primary" data-pn-save>${old ? "Save" : "Add"}</button></div>`;
  stage.appendChild(box);
  const ta = box.querySelector("textarea");
  if (old) ta.value = old.text;
  pnPlace(v, e.x, e.y);
  pnSync(v);
  pnFocusSoon(ta, false);
}
// The note box beside its spot (x, y: CSS px in the frame); the side it opened on is kept while it follows a scroll,
// so it never flips across the pin mid-scroll.
function pnPlace(v, x, y) {
  const box = v.el.querySelector(".pn-pop"), stage = v.el.querySelector(".fv-stage"), f = pnFrame(v);
  if (!box || !stage || !f || window.CR_PHONE) return;
  const s = stage.getBoundingClientRect(), r = f.getBoundingClientRect();
  const W = 300, H = box.offsetHeight || 132, gap = 12;
  if (!box.dataset.side) box.dataset.side = r.left - s.left + x + gap + W > s.width - 8 ? "l" : "r"; // no room on the right: the spot's left
  const left = box.dataset.side === "l" ? r.left - s.left + x - W - gap - 26 : r.left - s.left + x + gap;
  box.style.left = Math.max(8, Math.min(left, s.width - W - 8)) + "px";
  box.style.top = Math.max(8, Math.min(r.top - s.top + y - 20, s.height - H - 8)) + "px";
}
function pnCloseEdit(v, quiet) {
  const box = v && v.el.querySelector(".pn-pop");
  if (box) box.remove();
  const had = !!pnEdit;
  pnEdit = null;
  if (had && !quiet) pnSync(v);
}
function pnSaveEdit(v) {
  const box = v.el.querySelector(".pn-pop");
  if (!box || !pnEdit) return;
  const text = box.querySelector("textarea").value.trim(), st = pnOf(v.id);
  if (pnEdit.n) {
    const old = st.notes.find((x) => x.n === pnEdit.n);
    if (old) { if (text) old.text = text; else st.notes.splice(st.notes.indexOf(old), 1); }
  } else if (text && st.notes.length < PN.MAX_NOTES) st.notes.push({ n: st.next++, a: pnEdit.a, text, shot: pnEdit.shot || null });
  pnRenumber(st);
  pnPut(v.id);
  pnCloseEdit(v);
}
// Pins stay 1, 2, 3 … after a delete, as the message numbers them.
function pnRenumber(st) { st.notes.forEach((x, k) => { x.n = k + 1; }); st.next = st.notes.length + 1; }

// From the frame: { t: "ready" | "at" | "pin" | "esc", … }.
window.addEventListener("message", async (e) => {
  const v = fcViewer, f = pnFrame(v), m = e.data;
  if (!v || !f || e.source !== f.contentWindow || !m || m.crNotes !== 1 || typeof m.t !== "string") return;
  const id = v.id;
  if (m.t === "ready") { pnSync(v); return; }
  if (m.t === "esc") { if (pnEdit) pnCloseEdit(v); else if (v.pnOn) pnMode(v, false); return; }
  if (v.pnReview && m.t === "pin") { // a sent pin: its note in the list
    const r = v.el.querySelector(`.pn-row[data-pn-go="${Number(m.n) || 0}"]`);
    if (r) { pnGo(v, Number(m.n)); r.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
    return;
  }
  if (!v.pnOn) return;
  const fr = f.getBoundingClientRect();
  const x = Math.max(0, Math.min(fr.width, Number(m.x) || 0)), y = Math.max(0, Math.min(fr.height, Number(m.y) || 0));
  if (m.t === "move") { if (pnEdit) pnPlace(v, x, y); return; }
  if (m.t === "pin") {
    const n = Number(m.n), note = pnOf(id).notes.find((z) => z.n === n);
    if (note) pnOpenEdit(v, { n, a: note.a, x, y });
    return;
  }
  if (m.t !== "at") return;
  const a = PN.cleanAnchor(m.a);
  if (!a) return;
  // A note being written when he clicks somewhere else is kept, as in any comments tool; an empty one just moves.
  const box = v.el.querySelector(".pn-pop textarea");
  if (box && box.value.trim()) pnSaveEdit(v); else pnCloseEdit(v, true);
  pnEdit = { n: 0, a, x, y };
  pnSync(v);
  let shot = null;
  if (!window.CR_PHONE && window.cr && typeof window.cr.pageNoteShot === "function") {
    try { const r = await window.cr.pageNoteShot(PN.shotRect(fr, x, y)); if (r && r.ok && r.png) shot = r.png; } catch { shot = null; }
  }
  if (fcViewer !== v || v.id !== id || !v.pnOn || !pnEdit || pnEdit.a !== a) return;
  pnEdit.shot = shot;
  pnOpenEdit(v, pnEdit);
});

// All the notes as one message to the lane, then the viewer closes so he sees it go. The notes go as ONE file (their
// pictures saved first, each named by its path in it) and the lane gets a line and that file's path (lib/pagenotes.js
// pointer): typed whole, 22 notes were 4,178 characters that took minutes and never went (2026-12-18 10:46 AM CST).
// A save that fails sends as before: the words typed, the pictures attached.
let pnSending = false;
async function pnSend(v) {
  if (pnSending) return;
  const k = pnTarget(v), st = pnOf(v.id), i = fcInfo[v.id];
  const whole = v.el.querySelector(".pn-whole");
  if (whole) st.whole = whole.value;
  const box = v.el.querySelector(".pn-pop textarea");
  if (box && box.value.trim()) pnSaveEdit(v);
  const text = k && PN.message(i, st.notes, st.whole);
  if (!text) return;
  pnSending = true;
  let file = null;
  // A linked agent's: the words themselves (the file saved here is not on its Mac); pictures are carried there by attachFiles.
  if (!(typeof isLinked === "function" && isLinked(k))) try { file = await pnSaveFile(i, st.notes, st.whole); } finally { pnSending = false; }
  pnSending = false;
  const add = file ? PN.pointer(i, st.notes, st.whole) : text;
  const cur = draft(k).text.trim();
  setDraftText(k, cur ? `${cur}\n\n${add}` : add); // after anything already typed there, as fillDraft does
  if (file) { draft(k).files.push({ name: file.name, path: file.path }); syncComposer(k); }
  else {
    const shots = st.notes.filter((x) => x.shot).map((x) => new File([x.shot], `comment-${x.n}.png`, { type: "image/png" }));
    if (shots.length) attachFiles(k, shots); // each goes in as an uploading file; the Send below waits for them
  }
  pnStore.delete(v.id);
  pnPut(v.id); // nothing left: its kept copy goes too
  v.pnOn = false;
  if (fcViewer === v) fcClose(); // (still open after the save)
  sendDraft(k);
}
// → { name, path, id } of the saved comments file, or null when a save failed. What was sent is kept on this device
// (pnKeep), so his card in the chat opens the page with these pins.
async function pnSaveFile(i, notes, whole) {
  if (!window.cr || typeof window.cr.attachFile !== "function") return null;
  try {
    const withPics = [];
    for (const x of notes) {
      if (!x.shot) { withPics.push(x); continue; }
      const r = await window.cr.attachFile(new File([x.shot], `comment-${x.n}.png`, { type: "image/png" }));
      if (!r || !r.ok || !r.path) return null;
      fcHisNote(r.path, r.id);
      withPics.push({ ...x, pic: r.path, picId: r.id });
    }
    const stem = String((i && i.name) || "page").replace(/\.[A-Za-z0-9]+$/, "").replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60) || "page";
    const name = `comments-on-${stem}.md`;
    const r = await window.cr.attachFile(new File([PN.message(i, withPics, whole) + "\n"], name, { type: "text/markdown" }));
    if (!r || !r.ok || !r.path) return null;
    fcHisNote(r.path, r.id);
    pnKeep(r.id, { fileId: i && i.id, name: (i && i.name) || "", notes: withPics.map((x) => ({ n: x.n, a: x.a, text: x.text, picId: x.picId || null })), whole: String(whole || "").trim() });
    return { name, path: r.path, id: r.id };
  } catch { return null; }
}

// ---------- the sent comments, as his card in the chat (his yes 2026-12-18 10:43 AM CST) ----------
// His message reads "My comments on <page> (…) are in this file" with the comments file attached: his chat shows ONE
// card instead (lib/pagenotes.js sentCard); the lane still gets the line and the file. A click opens the page with
// the sent pins drawn (no comment mode) and the notes listed beside it; a note in the list scrolls the page to its
// pin. Nothing kept on this device for it (the other door sent it, or the page is gone): the comments file itself.
const PN_KEEP = "crPageNotesSent:", PN_KEEP_MAX = 40;
function pnKeep(mdId, entry) {
  if (!FC.validId(mdId)) return;
  try {
    localStorage.setItem(PN_KEEP + mdId, JSON.stringify({ ...entry, at: Date.now() }));
    const keys = [];
    for (let n = 0; n < localStorage.length; n++) { const key = localStorage.key(n); if (key && key.startsWith(PN_KEEP)) keys.push(key); }
    if (keys.length > PN_KEEP_MAX) keys.map((key) => [key, (pnKept(key.slice(PN_KEEP.length)) || {}).at || 0]).sort((a, b) => a[1] - b[1])
      .slice(0, keys.length - PN_KEEP_MAX).forEach(([key]) => localStorage.removeItem(key));
  } catch { /* full or off: the card opens the comments file instead */ }
}
function pnKept(mdId) {
  try {
    const e = JSON.parse(localStorage.getItem(PN_KEEP + mdId) || "null");
    if (!e || !FC.validId(e.fileId) || !Array.isArray(e.notes)) return null;
    const notes = e.notes.map((x) => x && { n: Number(x.n) || 0, a: PN.cleanAnchor(x.a), text: String(x.text || ""), picId: FC.validId(x.picId) ? x.picId : null })
      .filter((x) => x && x.a && x.n).slice(0, PN.MAX_NOTES);
    return { fileId: e.fileId, name: String(e.name || ""), notes, whole: String(e.whole || ""), at: Number(e.at) || 0 };
  } catch { return null; }
}

const PN_CHEV = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
// His bubble's inside when it is a comments send: his other words (if any) and the card. null: not one.
function pnHisInner(ht) {
  const c = PN && ht && ht.items && ht.items.length === 1 && PN.sentCard(ht.text);
  if (!c) return null;
  const it = ht.items[0], id = it.id || fcPathId[it.path] || "";
  const card = `<div class="mf"><button type="button" class="mf-t pn-card" data-pn-card="${FC.validId(id) ? id : ""}" data-pn-path="${esc(it.path || "")}" aria-label="Open comments on ${esc(c.name)}">` +
    `${PN_ICON}<span class="pn-card-t"><span class="pn-card-n">Comments on ${esc(FC.midName(c.name, 40))}</span><span class="pn-card-m">${esc(c.what[0].toUpperCase() + c.what.slice(1))}</span></span>${PN_CHEV}</button></div>`;
  return card + (c.before ? `<div class="me-text">${md(c.before, true)}</div>` : "");
}

async function pnInfo(id) {
  if (!FC.validId(id)) return null;
  if (fcInfo[id] && fcInfo[id].ok) return fcInfo[id];
  try { const r = await fcApi.info(id); if (r && r.ok && r.id === id) { fcInfo[id] = r; return r; } } catch { /* below */ }
  return null;
}
let pnOpening = null; // the sent entry the viewer is opening on (read by pnHeadHtml and pnShown as it draws)
async function pnOpenCard(btn) {
  const id = btn.dataset.pnCard || fcPathId[btn.dataset.pnPath] || "";
  const kept = FC.validId(id) ? pnKept(id) : null;
  if (kept && await pnInfo(kept.fileId)) {
    pnOpening = kept;
    try { fcOpen(kept.fileId, btn, [kept.fileId]); } finally { pnOpening = null; }
    return;
  }
  if (await pnInfo(id)) fcOpen(id, btn, [id]);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-pn-card]");
  if (!b) return;
  e.stopPropagation(); e.preventDefault();
  pnOpenCard(b);
});

// The list beside the page (below it on the phone): each note's number, words and picture; the whole-page note last.
function pnListHtml(rev) {
  const rows = rev.notes.map((x) => `<button type="button" class="pn-row" data-pn-go="${x.n}"><span class="pn-num">${x.n}</span>` +
    `<span class="pn-row-t">${esc(x.text)}${x.picId ? `<img src="${fcImg(fcUrl(x.picId))}" alt="" decoding="async" draggable="false">` : ""}</span></button>`).join("");
  const whole = rev.whole ? `<div class="pn-row pn-row-whole"><span class="pn-row-h">On the whole page</span><span class="pn-row-t">${esc(rev.whole)}</span></div>` : "";
  return `<aside class="pn-list" aria-label="Comments sent">${rows}${whole}</aside>`;
}
function pnGo(v, n) {
  for (const r of v.el.querySelectorAll(".pn-row[data-pn-go]")) r.classList.toggle("on", Number(r.dataset.pnGo) === n);
  const f = pnFrame(v);
  if (f && f.contentWindow) f.contentWindow.postMessage({ crNotes: 1, on: false, pins: pnPins(v), draft: null, edit: null, go: n }, "*");
}

document.addEventListener("click", (e) => {
  const v = fcViewer, t = e.target;
  if (!v || !v.el.contains(t)) return;
  const go = t.closest("[data-pn-go]");
  if (go && v.pnReview) { e.stopPropagation(); pnGo(v, Number(go.dataset.pnGo)); return; }
  if (t.closest("[data-pn-mode]")) { e.stopPropagation(); pnMode(v, !v.pnOn); return; }
  if (t.closest("[data-pn-send]")) { e.stopPropagation(); pnSend(v); return; }
  if (t.closest("[data-pn-cancel]")) { e.stopPropagation(); pnCloseEdit(v); return; }
  if (t.closest("[data-pn-save]")) { e.stopPropagation(); pnSaveEdit(v); return; }
  if (t.closest("[data-pn-del]")) {
    e.stopPropagation();
    const st = pnOf(v.id), at = st.notes.findIndex((x) => pnEdit && x.n === pnEdit.n);
    if (at >= 0) st.notes.splice(at, 1);
    pnRenumber(st); pnPut(v.id); pnCloseEdit(v);
  }
}, true);

document.addEventListener("input", (e) => {
  const v = fcViewer;
  if (v && e.target.closest && e.target.closest(".pn-pop")) { pnSync(v); return; } // Send's count follows the note box
  if (!v || !e.target.classList || !e.target.classList.contains("pn-whole")) return;
  pnOf(v.id).whole = e.target.value;
  pnPutSoon(v.id);
  pnSync(v);
});

// Enter adds the note (Shift+Enter a new line); Esc puts the note away, then the mode, then (files.js) the viewer.
window.addEventListener("keydown", (e) => {
  const v = fcViewer;
  if (!v || !v.pnOn) return;
  const t = e.target, inPop = t && t.closest && t.closest(".pn-pop");
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && (inPop || (t && t.classList && t.classList.contains("pn-whole")))) {
    e.preventDefault(); e.stopImmediatePropagation();
    if (inPop) pnSaveEdit(v); else pnSend(v);
    return;
  }
  if (e.key !== "Escape") return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (pnEdit) pnCloseEdit(v); else pnMode(v, false);
}, true);
