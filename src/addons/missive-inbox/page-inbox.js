"use strict";
// The missive-inbox add-on's Inbox, step (4), both doors: the
// entry pinned above the Lanes (count badge, "Next: <oldest subject>"), the Inbox pane listing the user's Inbox from
// main's read (window.cr.inboxList → watch.items(): { id, subject, author, at, guest }), and the phone's card and
// pane. A row's tap opens that conversation in Missive (the Mac's app; the phone's web link). Read only.
// Step (5): the pane's Drafts tab (main's drafts.js through core's inboxDrafts: { id, subject, to, preview, at }), read only
// while that tab shows: again every 2 min, every 3 s while main is still reading. A tap opens the thread, where they send it.
// Step (6): Clear and Snooze on each Inbox row, both doors (the snapshot's desk.rules: the actions set up; main's
// inboxAct posts the user's own rule's code word). Snooze opens a small menu of the snooze rules set up.
// Its `function`s replace core renderer/inboxshim.js's shims; helpers are prefixed `mi` (one global scope per page).

let miView = null;      // the snapshot's inbox: { count, more, subtitle, at } while a token is saved, else null
let miSet = false;      // the snapshot's desk.set: a token is saved
let miRows = null;      // the last list read, or null before one
let miErr = "";         // the last list read's error
let miReadAt = null;    // the snapshot `at` the rows were read for
let miBusy = false;
let miTab = "inbox";    // the pane's tab: "inbox" | "drafts"
let miDrafts = null;    // the last Drafts read's rows, or null before one
let miDErr = "";        // the last Drafts read's error
let miDReading = false; // main is still reading
let miDTimer = null;
let miRules = [];       // the snapshot's desk.rules: the Clear and Snooze actions set up
let miActing = null;    // the conversation id a Clear or Snooze is running on
let miActLine = "";     // the last Clear or Snooze's line, shown above the list
const MI_SNOOZE = [["snooze-mon", "Monday"], ["snooze-tue", "Tuesday"], ["snooze-wed", "Wednesday"], ["snooze-thu", "Thursday"],
  ["snooze-fri", "Friday"], ["snooze-month", "A month"]];
const MI_DRAFTS_AGAIN_MS = 2 * 60 * 1000, MI_DRAFTS_WAIT_MS = 3000;

INBOX = "Inbox"; // core inboxshim.js declares it; never an agent's key (tmux window names are lane letters and names)
function isInbox(k) { return k === INBOX; }
function inboxRestorable() { return !!miView; }

const MI_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5 5h14l2 8v6H3v-6z"/></svg>';

// The entry's parts, both doors: the badge only above zero ("500+" when the read stopped at its page cap).
function miModel() {
  const v = miView || { count: null, more: false, subtitle: "" };
  const n = Number.isInteger(v.count) ? v.count : null;
  const shown = n === null ? "" : v.more ? `${n}+` : n > 999 ? "999+" : String(n);
  return { count: n, badge: n ? shown : "", line: v.subtitle || "", quiet: !n,
    label: n === null ? "Inbox" : n === 0 ? "Inbox, inbox zero" : `Inbox, ${shown} thread${n === 1 && !v.more ? "" : "s"}` };
}

function inboxEntryHtml() {
  if (!miView) return "";
  const m = miModel(), on = panes.includes(INBOX);
  return `<button class="inbox-entry${m.quiet ? " quiet" : ""}${focusedId === INBOX ? " focused" : on ? " split" : ""}" data-inbox aria-label="${esc(m.label)}" title="${esc(m.line ? m.line + "\n" : "")}⌘-click to open beside">
    <span class="ib-icon">${MI_ICON}</span>
    <span class="ib-t"><b>Inbox</b>${m.line ? `<span class="ib-s">${esc(m.line)}</span>` : ""}</span>
    ${m.badge ? `<span class="ib-n">${esc(m.badge)}</span>` : ""}</button>`;
}

// A status-line part or an alert names the tab first (core app.js / phone.js / alerts.js): drafts → Drafts, else the Inbox.
function inboxPick(go) { miTab = go === "drafts" ? "drafts" : "inbox"; }

function miTabsHtml() {
  const t = (k, label) => `<button type="button" role="tab" data-mi-tab="${k}" aria-selected="${miTab === k}"${miTab === k ? ` class="on"` : ""}>${label}</button>`;
  return `<span class="ib-tabs" role="tablist" data-mi-tabs${miSet ? "" : " hidden"}>${t("inbox", "Inbox")}${t("drafts", "Drafts")}</span>`;
}

// A row's age: "now", "12m", "3h", "5d".
function miAge(at) {
  if (!Number.isFinite(at)) return "";
  const m = Math.max(0, Math.round((Date.now() - at) / 60000));
  return m < 1 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
}

// A row's Clear and Snooze buttons (Inbox tab only; never on a guest thread).
function miActsHtml(id) {
  const clear = miRules.includes("clear"), snooze = MI_SNOOZE.some(([a]) => miRules.includes(a));
  if (!clear && !snooze) return "";
  const off = miActing ? " disabled" : "";
  return `<span class="mi-acts">${miActing === id ? `<span class="mi-busy">Working…</span>` : ""}` +
    (clear ? `<button type="button" class="btn" data-mi-act="clear" data-mi-id="${esc(id)}"${off}>Clear</button>` : "") +
    (snooze ? `<button type="button" class="btn" data-mi-snooze="${esc(id)}"${off}>Snooze</button>` : "") + `</span>`;
}

// A row: the phone's is a plain link to Missive's web app; the Mac's asks main to open the app.
function miRowHtml(id, inner, acts = "") {
  const row = window.CR_PHONE
    ? `<a class="mi-row" href="https://mail.missiveapp.com/#inbox/conversations/${encodeURIComponent(id)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
    : `<button type="button" class="mi-row" data-mi-open="${esc(id)}" title="Open in Missive">${inner}</button>`;
  return acts ? `<li class="mi-li">${row}${acts}</li>` : `<li>${row}</li>`;
}

// The open tab's list.
function miListHtml() { return miSet && miTab === "drafts" ? miDraftsHtml() : miInboxHtml(); }

// The Drafts: one row per conversation with a draft, newest first; subject over "To …" and the preview.
function miDraftsHtml() {
  if (miDrafts === null) return `<div class="desk-msg">${esc(miDErr || "Reading your drafts…")}</div>`;
  const note = miDErr ? `<div class="mi-more">${esc(miDErr)}</div>` : "";
  if (!miDrafts.length) return note + `<div class="desk-msg">No drafts.</div>`;
  return note + `<ul class="mi-list">` + miDrafts.map((r) => {
    const sub = [r.to ? `To ${r.to}` : "", r.preview].filter(Boolean).join(" · ");
    return miRowHtml(r.id, `<span class="mi-t"><span class="mi-s">${esc(r.subject || "(no subject)")}</span>${sub ? `<span class="mi-a">${esc(sub)}</span>` : ""}</span><time class="mi-at">${esc(miAge(r.at))}</time>`);
  }).join("") + `</ul>`;
}

// The Inbox: one row per conversation, newest first.
function miInboxHtml() {
  if (!miSet) return `<div class="desk-msg">${esc(window.CR_PHONE ? "Add your Missive API token in Settings on the Mac to see your Inbox here." : "Add your Missive API token in Settings › Inbox to see your Inbox here.")}</div>`;
  if (miRows === null) return `<div class="desk-msg">${esc(miErr || "Reading your inbox…")}</div>`;
  if (!miRows.length) return `<div class="desk-msg">${esc(miView && Number.isInteger(miView.count) ? "Inbox zero." : (miView && miView.subtitle) || "Reading your inbox…")}</div>`;
  return (miActLine ? `<div class="mi-more" role="status">${esc(miActLine)}</div>` : "") + `<ul class="mi-list">` + miRows.map((r) => {
    const subj = r.guest ? "(no access)" : r.subject || "(no subject)";
    return miRowHtml(r.id, `<span class="mi-t"><span class="mi-s${r.guest ? " quiet" : ""}">${esc(subj)}</span>${r.author ? `<span class="mi-a">${esc(r.author)}</span>` : ""}</span><time class="mi-at">${esc(miAge(r.at))}</time>`, r.guest ? "" : miActsHtml(r.id));
  }).join("") + `</ul>` + (miView && miView.more ? `<div class="mi-more">Showing the newest ${miRows.length}. Missive has more.</div>` : "");
}

function miBody() { return `<div class="mi-body" data-mi-body>${miListHtml()}</div>`; }
function miPaint() {
  const pane = document.querySelector(`[data-pane="${CSS.escape(INBOX)}"]`);
  if (!pane) return;
  const tabs = pane.querySelector("[data-mi-tabs]");
  if (tabs) { const h = miTabsHtml(); if (tabs.outerHTML !== h) tabs.outerHTML = h; }
  const el = pane.querySelector("[data-mi-body]");
  if (!el) return;
  const html = miListHtml();
  if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; }
}

// The Drafts tab's read: main answers at once (a stale list starts its read there); ask again in 3 s while main reads,
// else in 2 min, and only while the pane shows that tab.
async function miDraftsLoad() {
  clearTimeout(miDTimer); miDTimer = null;
  if (!miSet || miTab !== "drafts" || !document.querySelector(`[data-pane="${CSS.escape(INBOX)}"]`)) return;
  let r;
  try { r = await window.cr.inboxDrafts(); } catch { r = null; }
  if (r && r.ok) { if (Array.isArray(r.drafts)) miDrafts = r.drafts; miDErr = String(r.error || ""); miDReading = r.reading === true; }
  else { miDErr = (r && r.error) || "Couldn't read your drafts."; miDReading = false; }
  miPaint();
  if (miTab === "drafts" && !miDTimer) miDTimer = setTimeout(miDraftsLoad, miDReading ? MI_DRAFTS_WAIT_MS : MI_DRAFTS_AGAIN_MS);
}
function miSetTab(k) {
  miTab = k === "drafts" ? "drafts" : "inbox";
  miPaint();
  if (miTab === "drafts") miDraftsLoad(); else { clearTimeout(miDTimer); miDTimer = null; miLoad(false); }
}

// Read the list for the latest snapshot's reading (once per reading), while the pane shows.
async function miLoad(force) {
  if (!miSet) { miRows = null; miPaint(); return; }
  const at = miView && miView.at;
  if (miBusy || (!force && miRows !== null && at === miReadAt)) return;
  miBusy = true;
  try {
    const r = await window.cr.inboxList();
    if (r && r.ok && Array.isArray(r.items)) { miRows = r.items; miErr = ""; miReadAt = at; }
    else miErr = (r && r.error) || "Couldn't read your inbox.";
  } catch { miErr = "Couldn't read your inbox."; }
  finally { miBusy = false; }
  miPaint();
}

function inboxPaneHtml() {
  const m = miModel();
  return `<section class="pane inbox-pane read${focusedId === INBOX ? " focused" : ""}" data-pane="${esc(INBOX)}">
    <div class="pane-head window-drag">
      <div class="pane-title${panes.length > 1 ? " reorder" : ""}"${panes.length > 1 ? ` draggable="true" data-drag="${esc(INBOX)}" title="Drag to reorder"` : ""}><span class="ib-icon sm">${MI_ICON}</span><b>Inbox</b><span class="pane-st" data-pstatus>${esc(m.line)}</span></div>
      ${miTabsHtml()}
      ${panes.length > 1 ? `<button class="ghost" data-close="${esc(INBOX)}" title="Close split (⌘W)">${ICON.close}</button>` : ""}
    </div>
    ${miBody()}
  </section>`;
}

function deskSetStage(stage, html) { stage.innerHTML = html; }
function deskMount(k) { if (isInbox(k)) { miLoad(true); if (miTab === "drafts") miDraftsLoad(); } }
function deskOpenFromLink() { openHere(INBOX); } // controlroom://inbox and thread links: the Inbox pane

function deskTake(s) {
  const set = !!(s && s.desk && s.desk.set), changed = set !== miSet;
  miSet = set;
  miRules = Array.isArray(s && s.desk && s.desk.rules) ? s.desk.rules.filter((a) => typeof a === "string") : [];
  const v = s && s.inbox;
  miView = v && typeof v === "object" ? { count: Number.isInteger(v.count) ? v.count : null, more: v.more === true, subtitle: String(v.subtitle || ""), at: v.at || null } : null;
  if (changed) { miRows = null; miErr = ""; miReadAt = null; miDrafts = null; miDErr = ""; miDReading = false; }
  return changed;
}

// Every state push: the open pane's head follows the entry, and a new reading refreshes the list.
function inboxRefreshHead() {
  const p = document.querySelector(`[data-pane="${CSS.escape(INBOX)}"]`);
  if (!p) return;
  const st = p.querySelector("[data-pstatus]"), line = miModel().line;
  if (st && st.textContent !== line) st.textContent = line;
  miLoad(false);
}

function inboxPhoneCards() {
  if (!miView) return [];
  const m = miModel();
  const html = `<span class="ib-icon">${MI_ICON}</span><span class="ib-t"><b>Inbox</b>${m.line ? `<span class="ib-s">${esc(m.line)}</span>` : ""}</span>` +
    (m.badge ? `<span class="ib-n">${esc(m.badge)}</span>` : "");
  return [{ id: "inbox", tag: "button", cls: "inbox-card" + (m.quiet ? " quiet" : ""), html, attrs: { "data-inbox": "", "aria-label": m.label } }];
}

function inboxPhonePane() {
  return `<section class="pane inbox-pane read focused" data-pane="${esc(INBOX)}">
    <header class="phead">
      <button type="button" class="pback" data-pv-back aria-label="Back to agents">${P_ICON.back}</button>
      <span class="ib-icon sm">${MI_ICON}</span>
      <span class="phead-t"><b>Inbox</b><span class="phead-s" data-pstatus>${esc(miModel().line)}</span></span>
      ${miTabsHtml()}
    </header>
    ${miBody()}
  </section>`;
}

// One Clear or Snooze: main posts the code word, waits for the rule, deletes the post and reads the Inbox again.
async function miAct(id, action) {
  if (miActing) return;
  miActing = id; miActLine = ""; miPaint();
  let r;
  try { r = await window.cr.inboxAct(id, action); } catch { r = null; }
  miActing = null;
  miActLine = r && r.ok && r.instant ? String(r.instant.line || "") : (r && r.error) || "Couldn't reach Control Room on the Mac.";
  if (r && r.ok && r.instant && r.instant.landed) miRows = (miRows || []).filter((x) => x.id !== id);
  miPaint();
  miLoad(true);
}

function miSnoozeMenu(id) {
  const opts = MI_SNOOZE.filter(([a]) => miRules.includes(a));
  const el = openOverlay(`<div class="run-title">Snooze until</div><div class="mi-snooze">${opts.map(([a, l]) =>
    `<button type="button" class="btn" data-mi-pick="${a}">${esc(l)}</button>`).join("")}</div>
    <div class="confirm-actions"><button class="btn" data-mi-cancel>Cancel</button></div>`, null, "Snooze until");
  el.onclick = (e) => {
    const p = e.target.closest("[data-mi-pick]");
    if (p) { closeOverlay(); miAct(id, p.dataset.miPick); return; }
    if (e.target.closest("[data-mi-cancel]")) closeOverlay();
  };
}

// Both doors: a tab's click. The Mac: a row's click opens that conversation in Missive's app (main checks the id).
document.addEventListener("click", (e) => {
  const tab = e.target.closest && e.target.closest("[data-mi-tab]");
  if (tab) { miSetTab(tab.dataset.miTab); return; }
  const act = e.target.closest && e.target.closest("[data-mi-act]");
  if (act) { if (!act.disabled) miAct(act.dataset.miId, act.dataset.miAct); return; }
  const sn = e.target.closest && e.target.closest("[data-mi-snooze]");
  if (sn) { if (!sn.disabled) miSnoozeMenu(sn.dataset.miSnooze); return; }
  const b = e.target.closest && e.target.closest("[data-mi-open]");
  if (!b || window.CR_PHONE) return;
  Promise.resolve(window.cr.mailThreadOpen(b.dataset.miOpen)).then((r) => {
    if (!r || !r.ok) { miErr = (r && r.error) || "Could not open Missive."; b.title = miErr; }
  }, () => {});
});
