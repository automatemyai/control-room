"use strict";
// Email draft cards (SPEC "Email draft cards"), both doors. A lane's reply ending `[email-draft missive:<id>]` draws as
// the email itself (chat.js blockHtml hides that line and calls edCardHtml): To / Cc / Subject, attachment chips, the
// body in a sandboxed frame (no scripts, no same origin), and the user's buttons. "Drafts waiting" lists drafts still open
// across lanes, in the Inbox pane's Drafts tab with a count on the Inbox card (desk.js); a tap opens that chat at the card.
// 🚨 Mail HTML is drawn ONLY inside `<iframe sandbox="" srcdoc>`, or, while the user edits, in the editor after a strict
// allowlist (edClean). Nothing here logs a draft. Reads come from main: the full read (window.cr.emailDraft) when a card
// first shows or on Retry, then the cheap status (emailDraftStatus) at most once a minute while it stays in view.
// Its own folder, in every copy: the desk add-on loads it, and so does the link add-on for a linked Mac's chats (renderer.js).
// Send, Save to Missive and Discard are ON (the user, 2026-11-05 3:03 / 3:23 PM CST): edSendCall / edSaveCall /
// edDiscardCall reach main (window.cr.emailSend / emailDiscard), which runs lane C's write doors on the user's click or tap.

const ED = globalThis.CREmailDraft;
const edData = {};   // id -> { state, draft?, hash?, replacedBy?, at, asked }   (memory only)
const edUi = {};     // id -> { mode: view|edit|confirm|discard, html?, why?, fold?, msg?, shownHash?, busy? }
const edBusy = new Set();
const edSeen = new Set(); // cards in view at the last tick: a card coming into view reads again
let edWaiting = [];   // snapshot.emailDrafts: [{ id, key, at }], newest first (ids only)
let edSendOn = ED.SEND_ON, edSaveOn = ED.SAVE_ON;

// The reads and the write doors (the dev snapshot swaps these for fakes).
// A card in a linked Mac's chat (ruled 2026-12-31) goes to the Mac that owns the chat, by the chat's linked key.
const edFrom = Object.create(null); // id -> that linked key, or "" for this Mac's own; the first card seen settles it
const edFar = (id) => edFrom[id] || "";
let edFetch = (id, force) => (edFar(id) ? window.cr.linkEmailDraft(edFar(id), id, force) : window.cr.emailDraft(id, force));
let edStatus = (id, focus) => (edFar(id) ? window.cr.linkEmailDraftStatus(edFar(id), id, focus) : window.cr.emailDraftStatus(id, focus));
let edSendCall = (id, hash, html) => edWrite(id, { hash, bodyHtml: html ?? null, save: false });
let edSaveCall = (id, hash, html) => edWrite(id, { hash, bodyHtml: html, save: true });
let edDiscardCall = (id, why) => (edFar(id) ? window.cr.linkEmailDiscard(edFar(id), id, why) : window.cr.emailDiscard(id, why));
const edWrite = (id, opts) => (edFar(id) ? window.cr.linkEmailSend(edFar(id), id, opts) : window.cr.emailSend(id, opts));
// Settled before a card's first read, and kept after the view changes (isLinked knows only the Mac in view). A draft
// already read here stays this Mac's, so a linked chat naming its id can never re-route it.
function edBind(el) {
  const id = el.dataset.ed;
  if (id in edFrom) return;
  const k = el.closest("[data-log]")?.dataset.log;
  edFrom[id] = !edData[id] && k && typeof isLinked === "function" && isLinked(k) ? k : "";
}
// A rewrite or a saved edit is a new id on the same Mac.
const edSameMac = (id, next) => { if (edFar(id) && !(next in edFrom)) edFrom[next] = edFar(id); };

const edU = (id) => (edUi[id] ||= { mode: "view" });

// 🚨 Every card draw carries a fresh random nonce (data-ed-n) on the card and on each control it draws; a click acts only
// when its element carries the nonce of the card it sits in and that nonce was issued here. Lane text can't forge one
// (md() drops every data-* attribute, and it can't know the value), so a lane reply can never arm Send, Save or Discard.
const edNonces = new Set();
let edN = "";
function edMint() {
  const b = new Uint8Array(12); crypto.getRandomValues(b);
  const n = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  edNonces.add(n);
  // Bounded, but a card still on screen keeps its nonce (an idle lane's card, the open Drafts card): else its Send,
  // Discard and Edit went silently dead once 3000 newer draws had happened elsewhere.
  if (edNonces.size > 3000) {
    const live = new Set([...document.querySelectorAll(".ed-card[data-ed-n]")].map((c) => c.dataset.edN));
    for (const old of edNonces) if (!live.has(old) && old !== n) edNonces.delete(old);
  }
  return n;
}
const edNA = () => ` data-ed-n="${edN}"`;
// The card a control belongs to, or null: the nearest card, a nonce we issued, and the control's own nonce matches it.
function edCardOf(el) {
  const card = el && el.closest?.(".ed-card[data-ed]");
  if (!card || !edNonces.has(card.dataset.edN) || el.dataset.edN !== card.dataset.edN) return null;
  return card;
}
// The real cards for one id (our nonce on each).
const edCards = (id, root = document) => [...root.querySelectorAll(`.ed-card[data-ed="${CSS.escape(id)}"]`)].filter((c) => edNonces.has(c.dataset.edN));
const edCardsIn = (root) => [...root.querySelectorAll(".ed-card[data-ed]")].filter((c) => edNonces.has(c.dataset.edN));
// The editor inside one card (never a global lookup).
const edEditorIn = (card) => (card ? [...card.querySelectorAll(".ed-edit[data-ed-edit]")].find((b) => b.dataset.edN === card.dataset.edN) || null : null);
const ED_TAGS = ED.EDIT_TAGS; // the same allowlist main cleans with again
const ED_ATTACH_NOTE = "Attachments: send from Missive for now";

// ---------- the card ----------

// A signature's logo sits in a table cell, where max-width:100% shrinks an image to nothing; cells keep their own size.
function edFrame(html, cls, max) {
  const doc = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>` +
    `html{color-scheme:light}body{margin:0;padding:14px 16px;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif;` +
    `color:#1b1d1c;background:#fff;overflow-wrap:anywhere}img{max-width:100%;height:auto}td img,th img{max-width:none}a{color:#1f5bd6}` +
    `blockquote{margin:0 0 0 8px;padding-left:10px;border-left:2px solid #d6d8d4;color:#5b605d}</style></head><body>${html}</body></html>`;
  return `<iframe class="ed-frame${cls ? " " + cls : ""}" sandbox="" referrerpolicy="no-referrer" tabindex="-1" title="Email body"` +
    ` style="height:${ED.frameHeight(html, max)}px" srcdoc="${esc(doc)}"></iframe>`;
}

const edMax = () => (window.CR_PHONE ? 360 : 440);
const edFirstTo = (d) => String((d && d.to && d.to[0]) || "").replace(/\s*<[^>]*>\s*$/, "") || "the recipient";
const edMore = (d) => { const n = ((d && d.to) || []).length + ((d && d.cc) || []).length - 1; return n > 0 ? ` and ${n} more` : ""; };

function edOpenHtml(id, d, cls = "") {
  const url = d && (d.openUrl || d.missiveUrl); // openUrl: a linked Mac's read carries only that
  if (!url) return "";
  if (window.CR_PHONE || edFar(id)) return `<a class="ed-btn${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open in Missive</a>`;
  return `<button type="button" class="ed-btn${cls}" data-ed-open="${esc(id)}"${edNA()}>Open in Missive</button>`;
}

// One person in the head: "Sam Doe <sam@example.com>" draws as the name with the address small beside it (narrow panes
// and the phone hide the address; the line's title and the Send question carry it in full). A bare address draws as it is.
function edPerson(s) {
  const m = /^\s*"?(.*?)"?\s*<([^<>]*)>\s*$/.exec(String(s ?? ""));
  if (!m) return esc(String(s ?? ""));
  return m[1] ? `${esc(m[1])}<span class="ed-addr">${esc(m[2])}</span>` : esc(m[2]);
}
const edAddr = (s) => { const m = /<([^<>]*)>\s*$/.exec(String(s ?? "")); return (m ? m[1] : String(s ?? "")).trim(); };

// Who drafted it, at the head's right: a lane's letter as a chip then its name ("D Leasing & CRM"), any other writer as words.
function edByHtml(d, depth) {
  const by = String((d && d.draftedBy) || ""), m = /^([A-Z]) (.+)$/.exec(by);
  const who = m ? `<span class="ed-lane">${esc(m[1])}</span><span class="ed-by-n">${esc(m[2])}</span>` : by ? `<span class="ed-by-n">${esc(by)}</span>` : "";
  if (!who && !depth) return "";
  return `<div class="ed-by" title="${esc(`${depth ? "Rewritten" : "Drafted"}${by ? ` by ${by}` : ""}`)}">${depth ? `<span>Rewritten${who ? " ·" : ""}</span>` : ""}${who}</div>`;
}

function edHeadHtml(d, depth) {
  // title: the full text, since a narrow pane folds the addresses away and cuts a long line with "…" (emaildraft.css).
  const row = (label, list) => (list && list.length ? `<dt>${label}</dt><dd title="${esc(list.join(", "))}">${list.map(edPerson).join(", ")}</dd>` : "");
  const people = row("To", d.to) + row("Cc", d.cc);
  return `<div class="ed-head"><div class="ed-row1"><div class="ed-subject" title="${esc(d.subject || "")}">${esc(d.subject || "(no subject)")}</div>${edByHtml(d, depth)}</div>` +
    (people ? `<dl class="ed-people">${people}</dl>` : "") +
    (d.attachments && d.attachments.length ? `<div class="ed-atts">${d.attachments.map((n) => `<span class="ed-att" title="${esc(n)}">${ICON.clip}<span>${esc(n)}</span></span>`).join("")}</div>` : "") + `</div>`;
}

const ED_CHECK = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-6.5"/></svg>';
const ED_SEND = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M2 8l11-5-4 11-2-4.5z"/></svg>';

// One line for a card the user acted on (memory only): Sent, saved, or discarded.
function edFoldHtml(id, f, d) {
  const words = f.kind === "sent" ? `Sent to ${esc(f.to)}${f.at ? `<span class="ed-fold-t"> · ${esc(centralTime(f.at))}</span>` : ""}`
    : f.kind === "saved" ? "Draft saved in Missive" : f.lane ? `Discarded · asked ${esc(f.lane)} to rewrite` : "Discarded";
  // Saved: Open in Missive points at the NEW draft (its own read), never the deleted one.
  const open = f.kind === "discarded" ? "" : f.next ? edOpenHtml(f.next, edData[f.next] && edData[f.next].draft, " ed-g") : edOpenHtml(id, d, " ed-g");
  return `<div class="ed-card ed-fold${f.kind === "discarded" ? " ed-quiet" : ""}" data-ed="${esc(id)}"${edNA()}>` +
    `<span class="ed-mark${f.kind === "sent" ? " ok" : ""}">${f.kind === "sent" ? ED_CHECK : ICON.doc}</span><span class="ed-fold-l">${words}</span>` +
    `${f.note ? `<span class="ed-ghost">${esc(f.note)}</span>` : ""}${open}</div>`;
}

// One card, drawn with a fresh nonce (chat.js calls this for a reply ending with the marker).
// chat.js: a reply's trailing marker (core inboxshim.js's shim returns null without this add-on).
function edParseMarker(text) { return ED.parseMarker(text); }

function edCardHtml(id) {
  edN = edMint();
  return edCardInner(id, 0);
}

function edCardInner(id, depth) {
  const c = edData[id], u = edU(id), d = c && c.draft;
  if (u.fold) return edFoldHtml(id, u.fold, d);
  // A rewrite replaced this draft (C's --status): the card follows it to the new draft.
  if (c && c.state === "replaced" && c.replacedBy && depth < 5) return edCardInner(c.replacedBy, depth + 1);
  const wrap = (state, inner) => `<div class="ed-card ed-${state}" data-ed="${esc(id)}"${edNA()}>${inner}</div>`;
  // Every small state is the same quiet row: the mark, its words, then what it offers.
  const line = (state, words, rest = "") => `<div class="ed-card ed-fold ed-quiet ed-${state}" data-ed="${esc(id)}"${edNA()}>` +
    `<span class="ed-mark">${ICON.doc}</span><span class="ed-fold-l">${words}</span>${rest}</div>`;
  if (c && c.state === "discarded") return edFoldHtml(id, { kind: "discarded", lane: null }, d);
  if (c && c.state === "replaced") return line("gone", "Replaced by a newer draft");
  // Loading: the card's own shape (head, paper, button row), so nothing jumps when the draft lands.
  if (!c) return wrap("loading", `<div class="ed-head" role="status" aria-label="Loading the draft…"><span class="ed-sk" style="width:58%;height:12px"></span><span class="ed-sk" style="width:36%"></span></div>` +
    `<div class="ed-paper"><span class="ed-sk" style="width:92%"></span><span class="ed-sk" style="width:78%"></span><span class="ed-sk" style="width:44%"></span></div>` +
    `<div class="ed-acts"><span class="ed-sk" style="width:64px"></span><span class="ed-sk" style="width:52px"></span></div>`);
  if (c.state === "failed") return line("failed", esc(c.err || "Couldn't read this draft from Missive"), `<button type="button" class="ed-btn" data-ed-retry="${esc(id)}"${edNA()}>Retry</button>`);
  if (c.state === "notours") return line("notours", "Email draft · not built here");
  if (c.state === "gone") return line("gone", `Deleted in Missive${d && d.subject ? " ·" : ""}`, d && d.subject ? `<span class="ed-ghost">${esc(d.subject)}</span>` : "");
  // Sent and not by a Send click this page saw (sent in Missive, or a reload after a send here): the same one line as a
  // Send here, with no time: a read only knows when it last looked, not when the mail went (the user's 12-03 ask).
  if (c.state === "sent") return edFoldHtml(id, { kind: "sent", to: edFirstTo(d) }, d);
  // Draft.
  const att = !!(d.attachments && d.attachments.length);
  const sendOff = !edSendOn ? "Sending from Switchboard isn't on yet" : att ? ED_ATTACH_NOTE : "";
  const editOff = !edSaveOn ? "Editing here isn't on yet" : att ? ED_ATTACH_NOTE
    : typeof d.aboveSignatureHtml !== "string" ? "This draft's signature can't be told apart from its text: edit it in Missive" : "";
  const busy = u.busy ? "Working…" : "";
  const btn = (attr, text, off, cls = "") => `<button type="button" class="ed-btn${cls}" ${attr}${edNA()}${off || busy ? ` disabled title="${esc(off || busy)}"` : ""}>${text}</button>`;
  const discard = `<button type="button" class="ed-btn ed-g ed-d ed-push" data-ed-discard="${esc(id)}"${edNA()}>Discard</button>`;
  let body, acts;
  if (u.mode === "edit" || (u.edited && u.mode === "confirm")) { // The user's edits stay on screen while the user confirms
    const { signature } = ED.splitSignature(d.bodyHtml);
    body = `<div class="ed-paper ed-editing"><div class="ed-edit" contenteditable="true" spellcheck="true" data-ed-edit="${esc(id)}"${edNA()}>${edClean(u.html)}</div>` +
      (signature ? `<div class="ed-sig-l">Your signature is added below and isn't editable here</div>${edFrame(signature, "ed-sig", 200)}` : "") + `</div>`;
    acts = btn(`data-ed-send="${esc(id)}"`, `${ED_SEND}Send`, sendOff, " primary") + btn(`data-ed-save="${esc(id)}"`, "Save to Missive", editOff) +
      btn(`data-ed-cancel="${esc(id)}"`, "Cancel", "", " ed-g ed-push");
  } else {
    body = `<div class="ed-paper">${edFrame(d.bodyHtml, "", edMax())}</div>`;
    // A draft with attachments can't be sent or edited here yet (ruled 2026-11-05: hide what can't be used, don't grey it):
    // Open in Missive is its main button, with one quiet line saying why.
    if (att && edSendOn) acts = edOpenHtml(id, d, " primary") + `<span class="ed-att-why">Has attachments: send it from Missive</span>` + discard;
    else acts = btn(`data-ed-send="${esc(id)}"`, `${ED_SEND}Send`, sendOff, " primary") + btn(`data-ed-edit-go="${esc(id)}"`, "Edit", editOff) + edOpenHtml(id, d, " ed-g") + discard;
  }
  // Send's question and Discard's "What should change?" take the button row's place (never a strip added under it).
  if (u.mode === "confirm") {
    const all = [...(d.to || []), ...(d.cc || [])].map(edAddr).filter(Boolean).join(", ");
    acts = `<div class="ed-q">Send to ${esc(edFirstTo(d))}${esc(edMore(d))}?${all ? `<small>${esc(all)}</small>` : ""}</div>` +
      btn(`data-ed-send-go="${esc(id)}"`, u.busy ? "Sending…" : `${ED_SEND}Send`, "", " primary") + btn(`data-ed-back="${esc(id)}"`, "Back", "");
  } else if (u.mode === "discard") {
    acts = `<input type="text" class="ed-why" data-ed-why="${esc(id)}"${edNA()} maxlength="160" aria-label="What should change? (optional)" placeholder="What should change? (optional)" value="${esc(u.why || "")}">` +
      btn(`data-ed-discard-go="${esc(id)}"`, "Discard and rewrite", "", " primary") + btn(`data-ed-back="${esc(id)}"`, "Back", "");
  }
  // Send carries the id and the hash the card showed; C's door re-reads and refuses a change.
  return wrap("draft", `${edHeadHtml(d, depth)}${body}<div class="ed-acts">${acts}</div>${u.msg ? `<div class="ed-msg">${esc(u.msg)}</div>` : ""}`);
}

// The editor's HTML: the body only (the signature stays out), blocks as <p>, then a strict allowlist; links http(s) or
// mailto only. Every save and every draw of the editor goes through it.
function edClean(html) {
  const tpl = document.createElement("template"); // inert: nothing in it loads or runs
  tpl.innerHTML = String(html ?? "");
  tpl.content.querySelectorAll("div").forEach((el) => { const p = document.createElement("p"); p.append(...el.childNodes); el.replaceWith(p); });
  // No data-* or aria-* (DOMPurify keeps them by default): editor content can never carry the card's action attributes.
  const clean = DOMPurify.sanitize(tpl.innerHTML, { ALLOWED_TAGS: ED_TAGS, ALLOWED_ATTR: ["href"], ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
    KEEP_CONTENT: true, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false });
  const out = document.createElement("template");
  out.innerHTML = clean;
  out.content.querySelectorAll("a").forEach((a) => { a.removeAttribute("target"); a.removeAttribute("rel"); }); // md.js's global link hook
  return out.innerHTML;
}

// Redraw every copy of one card in place (never the whole log). A log at the bottom stays at the bottom. Returns the
// card that replaced `prefer` (the card the user clicked in), so a follow-up (focus) stays in that card.
function edRedraw(id, prefer) {
  let out = null;
  for (const el of edCards(id)) {
    const log = el.closest("[data-log]"), bottom = log && atBottom(log);
    const tpl = document.createElement("template");
    tpl.innerHTML = edCardHtml(id);
    const fresh = tpl.content.firstElementChild;
    if (!fresh) continue;
    el.replaceWith(fresh);
    if (el === prefer || !out) out = fresh;
    if (bottom) log.scrollTop = log.scrollHeight;
  }
  edRenderWaiting();
  return out;
}

// A card with nothing read yet (or the user's Retry) reads in full; one already drawn polls the cheap --status (main runs it at
// most once a minute per draft and settles a change: sent, replaced, discarded, gone).
// What a card draws from a read: the same words mean the same card.
const edSig = (c) => (c ? [c.state, c.hash || "", c.replacedBy || "", c.draft ? "d" : ""].join("|") : "");
async function edAsk(id, force = false, focus = false) {
  if (edBusy.has(id) || !ED.validId(id)) return;
  edBusy.add(id);
  const c = edData[id];
  if (c) c.asked = Date.now();
  let r = null;
  try { r = await (c && c.draft && !force ? edStatus(id, focus) : edFetch(id, force)); } catch { r = null; }
  edBusy.delete(id);
  const prev = edData[id], was = edSig(prev);
  // The other Mac out of reach for a moment: the card, and an edit being typed in it, stay as they are.
  if ((!r || !r.ok) && edFar(id) && prev && prev.state === "draft") { prev.asked = Date.now(); return; }
  if (!r || !r.ok) { edData[id] = { ...(prev || {}), state: "failed", err: edFar(id) && r && r.error ? r.error : null, at: Date.now(), asked: Date.now() }; }
  else edData[id] = { state: r.state, draft: r.draft || (prev && prev.draft) || null, hash: r.hash || (prev && prev.hash) || null,
    replacedBy: r.replacedBy || null, at: r.at || Date.now(), asked: Date.now() };
  if (r && r.replacedBy) edSameMac(id, r.replacedBy);
  if (r && r.replacedBy && !edData[r.replacedBy]) edAsk(r.replacedBy); // the rewrite's card
  if (edU(id).mode === "edit" && edData[id].state === "draft") { edRenderWaiting(); return; } // never redraw under the user's typing
  if (edData[id].state !== "draft") edU(id).mode = "view";
  if (edU(id).mode === "view") edU(id).shownHash = null; // a re-read: the next Send carries what the card now shows
  if (edData[id].state === "sent") edU(id).lockUntil = 0; // an unclear send that did go: the hold ends
  // A check that changed nothing draws nothing: a redraw reloads the email's frame, which shows as a blink.
  if (prev && was === edSig(edData[id]) && edCards(id).length) { edRenderWaiting(); return; }
  edRedraw(id);
}

// ---------- in view: read when a card shows, and at most once a minute while it stays ----------

function edVisible(el) {
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return false;
  const log = el.closest("[data-log]"), box = log ? log.getBoundingClientRect() : { top: 0, bottom: innerHeight };
  return r.bottom > box.top && r.top < box.bottom && r.bottom > 0 && r.top < innerHeight;
}
setInterval(() => {
  if (document.visibilityState !== "visible") return;
  const now = Date.now(), seen = new Set();
  edCardsIn(document).forEach((el) => {
    const id = el.dataset.ed; if (!edVisible(el)) return;
    edBind(el);
    seen.add(id);
    const c = edData[id], terminal = c && ED.drops(c.state);
    if (terminal || edU(id).fold) return;
    if (!c || !edSeen.has(id) || now - (c.asked || 0) >= ED.FRESH_MS) edAsk(id);
  });
  // Drafts waiting rows need a subject: read once, then every 5 minutes while listed (main caches a minute).
  for (const e of edWaiting) { const c = edData[e.id]; if (!seen.has(e.id) && (!c || now - (c.asked || 0) >= 5 * ED.FRESH_MS)) edAsk(e.id); }
  edSeen.clear(); seen.forEach((id) => edSeen.add(id));
}, 1000);

// Back to the window: each drawn card on screen checks now (main's floor drops to 10 s), so a draft the user discarded or sent
// in Missive leaves without the minute's wait.
function edOnFocus() {
  if (document.visibilityState !== "visible") return;
  const now = Date.now();
  edCardsIn(document).forEach((el) => {
    const id = el.dataset.ed, c = edData[id];
    if (!c || !c.draft || ED.drops(c.state) || edU(id).fold || !edVisible(el) || now - (c.asked || 0) < ED.FOCUS_MS) return;
    edAsk(id, false, true);
  });
}
window.addEventListener("focus", edOnFocus);
document.addEventListener("visibilitychange", edOnFocus);

// ---------- The user's clicks ----------

function edLaneOf(el, id) {
  return el.closest("[data-log]")?.dataset.log || (edWaiting.find((e) => e.id === id) || {}).key || null;
}

function edEnterEdit(id, card) {
  const c = edData[id], u = edU(id);
  if (!c || c.state !== "draft" || !edSaveOn || (c.draft.attachments || []).length || typeof c.draft.aboveSignatureHtml !== "string") return;
  u.mode = "edit"; u.edited = true; u.html = edClean(c.draft.aboveSignatureHtml); u.shownHash = c.hash; u.msg = "";
  const ed = edEditorIn(edRedraw(id, card)); if (ed) ed.focus();
}

async function edDiscard(id, card) {
  const far = edFar(id), k = far || edLaneOf(card, id), u = edU(id);
  if (u.busy || edLocked(id)) return; // no lane (a desk or thread-agent draft in Inbox › Drafts): the delete still runs
  // First C's delete door (it refuses a why with an amount: its reason shows here, and the lane is not asked).
  u.busy = true; u.msg = ""; edRedraw(id);
  let d = null;
  try { d = await edDiscardCall(id, u.why || ""); } catch { d = null; }
  u.busy = false;
  if (!d || !d.ok) { edUnclear(id, d); u.msg = (d && d.error) || "Not discarded."; edRedraw(id); return; }
  if (edData[id]) edData[id].state = "discarded";
  if (!k) { u.fold = { kind: "discarded", lane: null, at: Date.now(), note: "No lane wrote it, so nobody was asked to rewrite it." }; u.mode = "view"; u.why = ""; edRedraw(id); return; }
  // Then the lane, as the user's message through the normal send path, for the rewrite.
  const text = ED.discardText(id, u.why);
  // The user's why makes it the user's words (a bubble, as the composer's send shows it); with none it is the button's text alone.
  const button = CRButton.of("discard", !!String(u.why || "").trim());
  const entry = addPending(k, text, Date.now(), button); renderLog(k, { forceBottom: true });
  let r = null;
  try { r = await (far ? window.cr.linkSend(k, text) : window.cr.send(k, text, { button })); } catch { r = null; }
  if (!r || !r.ok) {
    removePending(k, entry); renderLog(k);
    u.fold = { kind: "discarded", lane: null, at: Date.now(), note: `Asking ${shortName(k)} to rewrite didn't send: ${(r && r.error) || "not sent"}` };
  } else u.fold = { kind: "discarded", lane: shortName(k), at: Date.now() };
  u.mode = "view"; u.why = "";
  edRedraw(id);
}

// After a write with no clear answer (a timeout, an unreadable reply) the card holds Send, Save and Discard for 5
// minutes (main holds them too): it may have gone through. A --status that reads Sent ends the hold early.
const ED_UNCLEAR_MS = 5 * 60000;
function edUnclear(id, r) { if (r && r.unclear) edU(id).lockUntil = Date.now() + ED_UNCLEAR_MS; }
function edLocked(id) {
  const u = edU(id);
  if (!u.lockUntil || Date.now() >= u.lockUntil) return false;
  u.msg = "Check Missive first: the last try had no clear answer and may have gone through."; edRedraw(id);
  return true;
}

async function edSend(id, card) {
  const c = edData[id], u = edU(id);
  if (!c || !c.draft || u.busy || edLocked(id)) return;
  // The user's edit, from the editor in THIS card only (never a document-wide lookup).
  const box = edEditorIn(card);
  const html = u.mode === "edit" || u.edited ? edClean(box ? box.innerHTML : u.html) : null;
  u.busy = true; u.msg = ""; edRedraw(id);
  let r = null;
  try { r = await edSendCall(id, u.shownHash || c.hash, html); } catch { r = null; }
  u.busy = false;
  if (!r || !r.ok) { edUnclear(id, r); u.msg = (r && r.error) || "Not sent."; u.mode = u.edited ? "edit" : "view"; edRedraw(id); return; }
  c.state = "sent";
  u.fold = { kind: "sent", to: edFirstTo(c.draft), at: Date.now(), ...(r.warning ? { note: r.warning } : {}) }; u.mode = "view";
  edRedraw(id);
}

// Save to Missive: C's door keeps the user's edit as a NEW draft and deletes this one. The card follows the new id: its own
// read gives Open in Missive the new draft's link, and Drafts waiting swaps the old id for the new one.
async function edSave(id, card) {
  const c = edData[id], u = edU(id), box = edEditorIn(card);
  if (!c || u.busy || !box || edLocked(id)) return; // Save exists only in the editor of this card
  const html = edClean(box.innerHTML);
  if (!html.replace(/<[^>]*>|&nbsp;|\s/g, "")) { u.msg = "Nothing to save: the text above the signature is empty."; edRedraw(id); return; }
  u.html = html; u.busy = true; u.msg = ""; edRedraw(id);
  let r = null;
  try { r = await edSaveCall(id, u.shownHash || c.hash, html); } catch { r = null; }
  u.busy = false;
  if (!r || !r.ok) { edUnclear(id, r); u.msg = (r && r.error) || "Not saved."; edRedraw(id); return; }
  const next = r.newDraftId;
  edSameMac(id, next);
  edData[id] = { ...c, state: "replaced", replacedBy: next };
  edWaiting = edWaiting.map((e) => (e.id === id ? { ...e, id: next } : e));
  u.fold = { kind: "saved", next, at: Date.now() }; u.mode = "view"; u.edited = false;
  edRedraw(id);
  let n = null;
  try { n = await edFetch(next, false); } catch { n = null; }
  if (n && n.ok) edData[next] = { state: n.state, draft: n.draft || null, hash: n.hash || null, replacedBy: n.replacedBy || null, at: n.at || Date.now(), asked: Date.now() };
  edRedraw(id);
}

document.addEventListener("click", (e) => {
  const t = e.target.closest?.("[data-ed-open],[data-ed-retry],[data-ed-send],[data-ed-send-go],[data-ed-back],[data-ed-edit-go],[data-ed-save],[data-ed-cancel],[data-ed-discard],[data-ed-discard-go],[data-edw]");
  if (!t) return;
  const d = t.dataset;
  // Drafts waiting rows: only inside our own list, the Inbox pane's Drafts tab (desk.js inboxDraftsHtml).
  if (d.edw !== undefined) { if (t.closest("[data-inbox-drafts]")) { e.stopPropagation(); edReveal(t.dataset.edwKey, d.edw); } return; }
  // 🚨 A card control acts only when it is one we drew inside that card (edCardOf: our nonce on both) and names that card.
  const card = edCardOf(t);
  if (!card) return;
  edBind(card);
  const id = card.dataset.ed, named = d.edOpen || d.edRetry || d.edSend || d.edSendGo || d.edBack || d.edEditGo || d.edSave || d.edCancel || d.edDiscard || d.edDiscardGo;
  const u = edU(id);
  if (d.edOpen) { // a saved card's Open points at the new draft
    if (named !== id && named !== (u.fold && u.fold.next)) return;
    e.stopPropagation();
    Promise.resolve(window.cr.emailDraftOpen(named)).then((r) => r, () => null).then((r) => { if (!r || !r.ok) { u.msg = (r && r.error) || "Could not open Missive."; edRedraw(id); } }); return;
  }
  if (named !== id) return;
  e.stopPropagation();
  if (d.edRetry) { delete edData[id]; u.shownHash = null; edRedraw(id); edAsk(id, true); return; }
  if (d.edEditGo) { edEnterEdit(id, card); return; }
  if (d.edCancel) { u.mode = "view"; u.html = ""; u.edited = false; u.msg = ""; u.shownHash = null; edRedraw(id); return; }
  if (d.edSave) { edSave(id, card); return; }
  if (d.edSend) { // the inline confirm, never a dialog
    if (u.mode === "edit") { const box = edEditorIn(card); if (box) u.html = edClean(box.innerHTML); u.edited = true; }
    u.shownHash ||= edData[id] && edData[id].hash; u.mode = "confirm"; u.msg = ""; edRedraw(id); return;
  }
  if (d.edSendGo) { edSend(id, card); return; }
  // Back: to the editor keeps the hash the user's edit was made against; back to the plain card drops it.
  if (d.edBack) { u.mode = u.edited ? "edit" : "view"; if (!u.edited) u.shownHash = null; u.msg = ""; edRedraw(id); return; }
  if (d.edDiscard) {
    u.mode = "discard"; u.msg = "";
    const fresh = edRedraw(id, card), why = fresh && [...fresh.querySelectorAll("[data-ed-why]")].find((w) => w.dataset.edN === fresh.dataset.edN);
    if (why) why.focus(); return;
  }
  if (d.edDiscardGo) edDiscard(id, card);
}, true);

document.addEventListener("input", (e) => {
  const el = e.target.closest?.("[data-ed-why],[data-ed-edit]"), card = el && edCardOf(el);
  if (!card) return;
  if (el.matches("[data-ed-why]")) { edU(card.dataset.ed).why = el.value; return; }
  edU(card.dataset.ed).html = el.innerHTML; // cleaned again before any save or send
});
// A paste into the editor is plain text only (never another page's HTML); nothing can be dropped into it.
document.addEventListener("paste", (e) => {
  if (!e.target.closest?.("[data-ed-edit]")) return;
  e.preventDefault();
  document.execCommand("insertText", false, (e.clipboardData && e.clipboardData.getData("text/plain")) || "");
}, true);
document.addEventListener("drop", (e) => { if (e.target.closest?.("[data-ed-edit]")) e.preventDefault(); }, true);
// A click into the body's frame (a sandboxed frame tells the page nothing, but it takes focus) opens Edit.
window.addEventListener("blur", () => setTimeout(() => {
  const f = document.activeElement;
  if (f && f.matches?.(".ed-frame:not(.ed-sig)")) {
    const card = f.closest(".ed-card[data-ed]"); f.blur();
    if (card && edNonces.has(card.dataset.edN)) edEnterEdit(card.dataset.ed, card);
  }
}, 0));

// The editor survives the log being redrawn under it (a new message, a state push): the live box is put back, card by
// card: each live editor of one of OUR cards goes back into the fresh card for that id, at the same position among that
// id's cards (never by a document- or log-wide selector), and takes the fresh card's nonce.
const edPrevRenderLog = renderLog;
renderLog = function (k, opts) {
  const log = logEl(k), live = [];
  if (log) for (const card of edCardsIn(log)) {
    const box = edEditorIn(card);
    if (box) live.push({ box, id: card.dataset.ed, nth: edCards(card.dataset.ed, log).indexOf(card), focus: document.activeElement === box });
  }
  const kept = edParkFrames(log);
  edPrevRenderLog(k, opts);
  const now = logEl(k);
  edReturnFrames(kept, now);
  for (const { box, id, nth, focus } of live) {
    const card = now && edCards(id, now)[nth], fresh = edEditorIn(card);
    if (fresh && fresh !== box) { box.dataset.edN = card.dataset.edN; fresh.replaceWith(box); if (focus) box.focus(); }
  }
};

// The email's frame survives the log being redrawn under it (ruled 2026-12-10: the body flickered whenever the lane's
// state changed). A rebuilt frame loads its page again, which shows as a blink; so each of OUR cards' frames waits in a
// hidden holder during the rebuild and takes the place of the fresh frame that shows the same email (same card id, same
// position, same srcdoc). moveBefore keeps a frame's page loaded where remove-and-insert reloads it (measured on
// Electron 45); a browser without it redraws as before.
function edParkFrames(log) {
  const kept = [];
  if (!log || typeof log.moveBefore !== "function") return kept;
  for (const card of edCardsIn(log)) {
    const id = card.dataset.ed, nth = edCards(id, log).indexOf(card);
    card.querySelectorAll("iframe.ed-frame").forEach((f, i) => kept.push({ f, id, nth, i, doc: f.getAttribute("srcdoc"), parent: f.parentNode, next: f.nextSibling }));
  }
  if (!kept.length) return kept;
  let park = document.getElementById("ed-park");
  if (!park) { park = document.createElement("div"); park.id = "ed-park"; park.hidden = true; document.body.appendChild(park); }
  try { for (const x of kept) park.moveBefore(x.f, null); } catch { edUnpark(kept); return []; }
  return kept;
}
// A frame goes back where it was (the draw was put off, or the move failed part-way).
function edUnpark(kept) {
  for (const x of kept) { try { if (x.parent.isConnected && x.f.parentNode !== x.parent) x.parent.moveBefore(x.f, x.next && x.next.parentNode === x.parent ? x.next : null); } catch { /* the fresh draw has its own */ } }
}
function edReturnFrames(kept, now) {
  for (const x of kept) {
    if (x.parent.isConnected) { edUnpark([x]); continue; } // the log was not rebuilt
    const card = now && edCards(x.id, now)[x.nth], fresh = card && card.querySelectorAll("iframe.ed-frame")[x.i];
    try {
      if (fresh && fresh.getAttribute("srcdoc") === x.doc && fresh.className === x.f.className) {
        x.f.style.height = fresh.style.height; fresh.parentNode.moveBefore(x.f, fresh); fresh.remove(); continue;
      }
    } catch { /* keep the fresh one */ }
    x.f.remove();
  }
}

// ---------- Drafts waiting ----------

function edTake(s) {
  edWaiting = Array.isArray(s && s.emailDrafts) ? s.emailDrafts.filter((e) => e && ED.validId(e.id)) : [];
  edRenderWaiting();
}

// The drafts still waiting, newest first: not settled by a read (sent, gone, not ours, replaced, discarded) and not
// folded on a card here. The Inbox card counts them; its pane's Drafts tab lists them (desk.js).
function edWaitList() {
  return edWaiting.filter((e) => { const c = edData[e.id], u = edUi[e.id]; return !(c && ED.drops(c.state)) && !(u && u.fold); });
}

// One row per draft: the lane chip, the subject (read from main; "Email draft" until then), the time.
function edWaitRowsHtml(list = edWaitList()) {
  return list.map((e) => {
    const c = edData[e.id], subj = c && c.draft ? c.draft.subject || "(no subject)" : "Email draft";
    const a = typeof byKey === "object" && byKey[e.key];
    return `<button type="button" class="edw-row" data-edw="${esc(e.id)}" data-edw-key="${esc(e.key)}" title="${esc(subj)} · open ${esc(a ? a.name : e.key)}'s chat at this draft">` +
      `<span class="edw-lane">${esc(shortName(e.key))}</span><span class="edw-s">${esc(subj)}</span><span class="edw-t">${e.at ? esc(S.rowTime ? S.rowTime(e.at, Date.now()) : centralTime(e.at)) : ""}</span></button>`;
  }).join("");
}

// Something the list shows changed: the Inbox card and its pane redraw (compared with what was last drawn).
let edWaitShown = "";
function edRenderWaiting() {
  const key = edWaitRowsHtml();
  if (key === edWaitShown) return;
  edWaitShown = key;
  if (typeof inboxDraftsChanged === "function") inboxDraftsChanged();
}

// Opens that lane's chat at the card: older pages first on the phone until the reply is loaded, then the search's
// reveal (scrolled to it, glowing 2 s).
async function edReveal(k, id) {
  if (!k || !byKey[k]) return;
  openHere(k);
  for (let i = 0; i < 40 && !items[k]; i++) await new Promise((r) => setTimeout(r, 100));
  const find = () => (items[k] || []).find((it) => it.kind === "assistant" && (ED.parseMarker((CRFiles.parseTail(it.text) || it).text) || {}).id === id);
  let it = find();
  for (let i = 0; i < 10 && !it && window.crLoadUntil && window.crHasOlder && window.crHasOlder(k) && items[k].length; i++) {
    await window.crLoadUntil(k, items[k][0].seq - 1); it = find();
  }
  if (it) await revealHit(k, { id: it.id, seq: it.seq ?? null });
}

window.cr.onState((s) => edTake(s));
window.cr.snapshot().then(edTake).catch(() => {});
