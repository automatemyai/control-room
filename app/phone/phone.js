"use strict";
// Phone layout layer (SPEC "Phone"; approved mockup: Agents, Chat, Broadcast sheet, Flush, Notes, Sign in). The phone page
// loads the desktop renderer as is (chat.js, compose.js, card.js, bcast.js, flushview.js, mail.js, themer.js, md.js…)
// and swaps only the layout: one screen at a time. Agents list (flush strip, Needs you, Lanes, Desk) → tap opens that
// agent's chat full screen with Back; Broadcast is a bottom sheet (bcast.js, styled by phone.css); Flush is its own
// screen. The bottom bar (Lanes / Notes / Screenshots, Find beside them) shows on the list and the Notes screen. The functions replaced here are app.js's layout ones (renderRail, paneHtml, openHere, openSplit,
// closeSplit, refreshPanes) and compose.js's pickFiles (the Mac's file picker becomes the phone's).
// Not on the phone: Run (hidden), splits, keyboard shortcuts, the Mac's window layout.

const PV = { view: "agents", from: "agents" }; // from: the screen Back (or the edge swipe) returns the chat to
// The home-screen app keeps ONE history entry: iOS's own edge swipe would slide a snapshot of the page (the tank
// included) back to a pushed entry. Back there is the button and our own edge swipe (swipeback.js).
const NAV_HISTORY = !(navigator.standalone === true || (window.matchMedia && matchMedia("(display-mode: standalone)").matches));
const P_ICON = {
  back: '<svg width="22" height="22" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.5 4L6.5 10l6 6"/></svg>',
  chev: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5"/></svg>',
  check: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-6.5"/></svg>',
};

function setView(v) { PV.view = v; document.body.dataset.pv = v; ptabSync(); }
// The bottom bar (Lanes / Notes / Screenshots; SPEC "Phone" › The bottom bar): the tab of the screen showing reads
// selected. Notes and Screenshots are one screen (#notes), told apart by shots.js's side.
function ptabSync() {
  const on = PV.view === "agents" ? "lanes" : PV.view !== "notes" ? "" : typeof shSide === "function" && shSide() === "shots" ? "shots" : "notes";
  for (const b of document.querySelectorAll("[data-ptab]")) b.setAttribute("aria-selected", String(b.dataset.ptab === on));
}
const deskShApply = shApply;
shApply = function () { deskShApply(); ptabSync(); };

// ---------- pieces ----------

const discHtml = (a, cls = "") => `<span class="disc${cls ? " " + cls : ""}" aria-hidden="true">${esc(a.letter || (a.name || "?")[0])}</span>`;

// Context ring only (no %), amber from 60%, red from 85%, as the desktop's. It is the compact button (ringBtn).
function pringHtml(ctx) {
  if (!ctx || typeof ctx.pct !== "number") return `<span class="pring ctx none" aria-hidden="true">${ringSvg(0, 26)}</span>`;
  const lvl = CRUsage.ctxLevel(ctx.pct);
  return `<span class="pring ctx${lvl ? " " + lvl : ""}" aria-hidden="true">${ringSvg(ctx.pct, 26)}</span>`;
}
const ringLabel = (ctx) => (ctx && typeof ctx.pct === "number" ? `Context ${Math.round(ctx.pct)}% used. Compact` : "Context not known yet. Compact");
// A tap opens the compact confirm (compact.js, via compose.js's [data-compact] click), never the chat behind it.
// A linked Mac's chat: the same button (ruled 2026-12-16); the Mac that owns the agent runs the compact or clear.
const ringBtn = (k, tag = "button") => `<${tag} ${tag === "button" ? 'type="button"' : 'role="button" tabindex="0"'} class="pring-btn" data-compact="${esc(k)}" data-pctx aria-haspopup="dialog" aria-label="${esc(ringLabel(rec(k).ctx))}">${pringHtml(rec(k).ctx)}</${tag}>`;
// A row's ring: the context ring on every row, the compact button (ruled 2026-11-05 5:47 PM CST: "the context
// rings were not a problem for me. Those can come back").
const rowRingHtml = (k) => ringBtn(k, "span");
// A bare bell, crossed out when muted (ruled 11-26: the word squeezed the name and status).
const muteHtml = (k) => (muted[k] ? ICON.bellOff : ICON.bell);

// The Needs you row's button: Review for a permission on screen, Answer for a question, else Open (the row's own
// words come from app.js modelOf, the same "Needs your OK: …" / "Asks: …" as the desktop).
function needsCta(k) {
  const d = rec(k).dialog;
  return d && d.kind === "permission" ? "Review" : d && d.kind === "menu" ? "Answer" : d && d.kind === "question" && d.questions && d.questions[0] ? "Answer" : "Open";
}

// One row, as the desktop's (ruled 2026-11-05 8:01 AM CST; app.js modelOf / timeHtml / line2Html): line 1 the name
// and ONE time, the unread dot after it; line 2 the label, the newest message and the chips at its right.
// A linked Mac's row (the link add-on; look-only): no broadcast or mode mark, the ring is no button, the button reads Open.
function agentRow(a) {
  const k = a.key, r = rec(k), look = lookOf(k), m = modelOf(k), linked = isLinked(k);
  const chips = waitPillHtml(m.chip) + activityChipHtml(k, r, !!(m.chip || mailChipHtml(k) || outsideChipHtml(k))) + mailChipHtml(k) + outsideChipHtml(k);
  const cls = ["ag", look, muted[k] ? "muted" : "", r.running ? "" : "offline", m.kind === "stage" ? "staged" : ""].filter(Boolean).join(" ");
  const html = `${discHtml(a)}
    <span class="ag-t"><span class="ag-n"><b>${esc(a.name)}</b>${muted[k] ? `<span class="ag-mu" role="img" aria-label="Muted">${ICON.bellOff}</span>` : ""}${linked ? (typeof lkBcMark === "function" ? lkBcMark(k) : "") : bcMarkHtml(k)}${rowModeHtml(k)}${timeHtml(m.time, "ag-tm")}${look === "unread" ? `<span class="udot" aria-label="Unread"></span>` : ""}</span>
      <span class="ag-p${fitCls(lineFit(k, r, m))}">${line2Html(k, m)}${chips ? `<span class="ag-c">${chips}</span>` : ""}</span></span>
    ${m.kind === "needs" ? `<span class="cta">${esc(linked ? "Open" : needsCta(k))}</span>` : linked ? pringHtml(r.ctx) : rowRingHtml(k)}`;
  return { id: "a:" + k, tag: "button", cls, html, attrs: { "data-ag": k, "aria-label": a.name } };
}

// Keyed patching: a row is rebuilt only when its own markup changed, so a tap is never lost to a redraw. Anything
// in the box this did not draw (no data-pid) is removed: each lane is listed exactly once.
const noPhase = (s) => s.replace(/ style="animation-delay:-\d+ms"/g, "");
function patchList(box, list) {
  const have = new Map();
  for (const el of [...box.children]) { if (el.dataset.pid && !have.has(el.dataset.pid)) have.set(el.dataset.pid, el); else el.remove(); }
  let prev = null;
  for (const it of list) {
    let el = have.get(it.id);
    if (!el || el.tagName.toLowerCase() !== it.tag) {
      el = document.createElement(it.tag);
      el.dataset.pid = it.id;
      if (it.tag === "button") el.type = "button";
    }
    for (const [n, v] of Object.entries(it.attrs || {})) if (el.getAttribute(n) !== v) el.setAttribute(n, v);
    have.delete(it.id);
    if (el.className !== it.cls) el.className = it.cls;
    const key = noPhase(it.html);
    if (el.dataset.key !== key) { el.dataset.key = key; el.innerHTML = it.html; }
    const want = prev ? prev.nextSibling : box.firstChild;
    if (want !== el) box.insertBefore(el, want);
    prev = el;
  }
  for (const el of have.values()) el.remove();
}

// ---------- the Agents screen ----------

// The Agents screen's groups: Needs you · n, then the desktop sidebar's two groups (a.desk falsy, then a.desk true; config groupNames,
// flushview.js railGroups); empty groups left out, each agent in exactly one.
function phoneGroups(order, isNeeds) {
  const needs = order.filter(isNeeds), rest = order.filter((a) => !isNeeds(a));
  return [["needs", `Needs you · ${needs.length}`, needs], ["lanes", groupNames.agents, rest.filter((a) => !a.desk)], ["desk", groupNames.desk, rest.filter((a) => a.desk)]]
    .filter(([, , list]) => list.length).map(([id, label, list]) => ({ id, label, list }));
}

renderRail = function () {
  const order = CRUi.sidebarOrder(roster);
  const box = document.getElementById("pinbox");
  // A linked Mac in view (the link add-on; SPEC "Stage 2 piece D"): its rows stand in, without this Mac's Inbox card or robots.
  if (box && linkView) patchList(box, []);
  else if (box) patchList(box, inboxPhoneCards()); // the Inbox card: the desk add-on's, else none (inboxshim.js)
  const list = [];
  for (const g of phoneGroups(order, (a) => lookOf(a.key) === "needs")) {
    list.push({ id: "g:" + g.id, tag: "div", cls: "pgroup" + (g.id === "needs" ? " needs" : ""), html: esc(g.label) }, ...g.list.map(agentRow));
  }
  // The Robots group (robots.js): running or needing a look, folded until the user opens it; a tap opens that robot's page.
  if (linkView && !roster.length && typeof lkEmpty === "function") list.push({ id: "lk:none", tag: "div", cls: "lk-none", html: esc(lkEmpty()) });
  const bots = !linkView && typeof robotsShown === "function" ? robotsShown() : [];
  if (bots.length) list.push({ id: "g:robots", tag: "button", cls: "pgroup rb-fold" + (rbRailOpen ? " open" : ""), html: robotsHeadInner(bots), attrs: robotsHeadAttrs() },
    ...(rbRailOpen ? bots : []).map((b) => ({ id: "rb:" + b.id, tag: "button", cls: "srobot", html: robotRailInner(b), attrs: { "data-rb-rail": b.id } })));
  if (linkView && typeof lkRobotRows === "function") list.push(...lkRobotRows()); // the Mac in view's robots, plain rows (the link add-on)
  patchList(document.getElementById("rows"), list);
  if (typeof lkRailDraw === "function") lkRailDraw(); // the Mac picker atop the list (the link add-on)
  renderFlushStrip();
  renderNotice(); // tmux not answering, and the self-check banner (selfcheck.js)
  renderUsage();
  if (PV.view === "flush") renderFlushView();
};

// The Flush strip and screen are the flush add-on's (src/addons/flush/renderer.js replaces both functions). Without it:
// no strip, and the screen (reached only from an old alert or a carried view) says so.
function renderFlushStrip() {
  const el = document.getElementById("pflush");
  if (el) { el.hidden = true; el.innerHTML = ""; }
}

function renderFlushView() {
  const el = document.getElementById("pflushview");
  if (el) el.innerHTML = `<header class="ptop sub"><button type="button" class="pback" data-pv-back>${P_ICON.back}<span>Control Room</span></button></header><div class="empty">No flush is running.</div>`;
}

function showFlush(fromHistory) {
  closeMenu();
  setView("flush");
  renderFlushView();
  if (!fromHistory && NAV_HISTORY) history.pushState({ pv: "flush", from: "agents" }, "");
}

// The Notes screen (renderer/notes.js draws it; SPEC "Notes"): the list is read as the screen shows.
function showNotes(fromHistory) {
  closeMenu();
  const was = PV.view;   // Notes → Screenshots is a tab on the same screen: one history entry, not two
  setView("notes");
  if (typeof ntSet === "function") ntSet(true);
  if (!fromHistory && NAV_HISTORY && was !== "notes") history.pushState({ pv: "notes", from: "agents" }, "");
}

// ---------- the Chat screen ----------

paneHtml = function (k) {
  if (isInbox(k)) return inboxPhonePane();
  const a = byKey[k], linked = isLinked(k); // a linked Mac's chat: its box is the link add-on's (lkFoot)
  return `<section class="pane ${lookOf(k)} focused" data-pane="${esc(k)}">
    <header class="phead">
      <button type="button" class="pback" data-pv-back aria-label="Back to agents">${P_ICON.back}</button>
      ${discHtml(a, "sm")}
      <span class="phead-t"><b>${esc(a.name)}</b><span class="phead-l"><span class="phead-s" data-pstatus>${headHtml(k)}</span><span class="hd-act" data-pact>${headActHtml(k)}</span></span></span>
      ${ringBtn(k)}
      <button type="button" class="pmute" data-mute="${esc(k)}" aria-pressed="${!!muted[k]}" aria-label="Mute" title="Muted: shows only working and needs you">${muteHtml(k)}</button>
    </header>
    <div class="log-wrap"${bvWrapAttrs(k)}><div class="log" data-log="${esc(k)}">${logHtml(k)}</div>
      <button class="jump" data-jump="${esc(k)}" title="Jump to latest" aria-label="Jump to latest" tabindex="-1">${ICON.arrowDown}<span class="jump-l">New messages</span></button>
      ${youJumpHtml(k)}
      <div class="bv-slot" data-bv-slot="${esc(k)}">${bvSlotHtml(k)}</div></div>
    ${linked ? `<div class="runp-slot" data-runp="${esc(k)}">${runPanelHtml(k)}</div>${typeof lkFoot === "function" ? lkFoot(k) : ""}` : `<div class="runp-slot" data-runp="${esc(k)}">${runPanelHtml(k)}</div>
    <div class="ask-slot" data-ask="${esc(k)}">${askHtml(k)}</div>
    <div class="conn-slot" data-conn="${esc(k)}">${connHtml(k)}</div>
    <div class="bgt-slot" data-bgt="${esc(k)}">${bgtHtml(k)}</div>
    ${composerHtml(k)}`}
  </section>`;
};

// Ring and bell follow every state push (the desktop's refreshPanes does the rest, the header line included).
const deskRefreshPanes = refreshPanes;
refreshPanes = function () {
  deskRefreshPanes();
  for (const k of panes) {
    const p = document.querySelector(`[data-pane="${CSS.escape(k)}"]`); if (!p) continue;
    const set = (sel, html) => { const el = p.querySelector(sel); if (el && noPhase(el.innerHTML) !== noPhase(html)) el.innerHTML = html; };
    set("[data-pctx]", pringHtml(rec(k).ctx));
    p.querySelector("[data-pctx]")?.setAttribute("aria-label", (isLinked(k) ? roLabel : ringLabel)(rec(k).ctx));
    const m = p.querySelector(".pmute");
    if (m) { if (m.innerHTML !== muteHtml(k)) m.innerHTML = muteHtml(k); m.setAttribute("aria-pressed", String(!!muted[k])); }
  }
};

openHere = function (k, fromHistory = false) {
  if (notInView(k)) { lkPick(null, k); return; } // one of This Mac's chats asked for while a linked Mac shows (app.js)
  if (!byKey[k] && !isInbox(k)) return;
  closeMenu();
  if (typeof closeSlash === "function") closeSlash();
  const was = PV.view;
  panes = [k]; focusedId = k;
  if (isLinked(k)) { window.cr.focus(null); if (typeof lkMark === "function") lkMark(k, "read"); } // a look at another Mac: no chat of this Mac's is in view; it is marked read on the Mac that owns it
  else {
    window.cr.focus(k); // looking at it while the page is visible (shim.js reportFocus); the Inbox: main takes it as none
    window.cr.markRead(k);
  }
  setView("chat");
  render();
  loadItems(k);
  // from: the screen Back returns to, so Back can switch at once instead of waiting on popstate.
  if (was !== "chat") PV.from = was === "flush" ? "flush" : "agents";
  if (!fromHistory && NAV_HISTORY) {
    if (was === "chat") history.replaceState({ pv: "chat", k, from: (history.state && history.state.from) || "agents" }, "");
    else history.pushState({ pv: "chat", k, from: was === "flush" ? "flush" : "agents" }, "");
  }
};
openSplit = (k) => openHere(k);

// Coming back to the app with a chat open reads it: the chat fills the screen, so a reply that ended while the phone
// was locked or away is on screen the moment the page shows (his report 2026-12-12: swiping back showed it unread).
// A linked Mac's chat is read on the Mac that owns it (openHere).
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || PV.view !== "chat" || !focusedId) return;
  if (isLinked(focusedId)) { if (typeof lkMark === "function") lkMark(focusedId, "read"); return; }
  window.cr.markRead(focusedId);
});

closeSplit = () => back();

// The Agents screen shows at once; the chat behind it is torn down on the next frame, after the list has painted.
function goAgents() {
  closeMenu();
  if (typeof closeSlash === "function") closeSlash();
  document.activeElement?.blur?.();
  panes.forEach(rememberPlace); // while the chat is still on screen (chat.js)
  setView("agents");
  if (typeof ntSet === "function") ntSet(false);
  leaveChat();
  renderRail();
}
function leaveChat() { panes = []; focusedId = null; window.cr.focus(null); requestAnimationFrame(() => setTimeout(() => { if (PV.view !== "chat") renderStage(); }, 0)); }
// Back switches the screen first, then steps the history back; the popstate that follows is already drawn.
let skipPop = 0;
function back() {
  if (typeof fcViewer !== "undefined" && fcViewer) { fcClose(); return; } // a file's viewer closes first (files.js)
  if (typeof bvOverlay !== "undefined" && bvOverlay) { bvClose(); return; } // the enlarged live view closes first, the chat stays
  if (typeof ntSheetUp === "function" && ntSheetUp()) { ntSheetDown(); return; } // a note's or a screenshot's sheet closes first (notes.js)
  if (typeof shViewOpen === "function" && shViewOpen()) { shViewClose(); return; } // a screenshot's viewer closes first (shots.js)
  if (PV.view === "chat" && PV.from === "flush") { panes.forEach(rememberPlace); leaveChat(); showFlush(true); } else goAgents();
  if (NAV_HISTORY && history.state && history.state.pv) { skipPop++; history.back(); }
}
window.addEventListener("popstate", (e) => {
  if (skipPop) { skipPop--; return; }
  if (typeof fcViewer !== "undefined" && fcViewer) { fcClose(true); return; } // the back gesture closes a file's viewer first
  if (typeof bvOverlay !== "undefined" && bvOverlay) { bvClose(true); return; } // the back gesture closes the live view first
  if (typeof ntSheetUp === "function" && ntSheetUp()) { ntSheetDown(); return; } // a note's or a screenshot's sheet
  if (typeof shViewOpen === "function" && shViewOpen()) { shViewClose(); return; } // and a screenshot's viewer
  const s = e.state || {};
  if (s.pv === "chat" && s.k) openHere(s.k, true);
  else if (s.pv === "flush") { leaveChat(); showFlush(true); }
  else if (s.pv === "notes") { leaveChat(); showNotes(true); }
  else goAgents();
});

// Attach: the phone's own picker (photos, camera, files); the bytes go to main like a pasted file.
pickFiles = function (k) {
  const inp = document.createElement("input");
  inp.type = "file"; inp.multiple = true; inp.hidden = true;
  inp.onchange = () => { if (inp.files && inp.files.length) attachFiles(k, inp.files); inp.remove(); };
  inp.addEventListener("cancel", () => inp.remove());   // a cancelled pick leaves no input behind
  document.body.appendChild(inp);
  inp.click();
};

// The keyboard stays down unless the user taps a text box: the sheet and a sent broadcast don't raise it.
const deskOpenBc = openBc, deskCloseBc = closeBc;
openBc = function () { deskOpenBc(); if (bc.open) document.activeElement?.blur?.(); };
closeBc = function (toPill) { deskCloseBc(toPill); document.activeElement?.blur?.(); };

// Compacting from an agent row: the chat need not be open. Its transcript is loaded first (the held /compact
// waits on it, compact.js), focus stays where it is, and a refusal shows as a toast (no composer on screen).
const deskPaneFocus = paneFocus, deskRunCompact = runCompact, deskSay = say;
paneFocus = function (k) { if (panes.includes(k)) deskPaneFocus(k); };
runCompact = async function (k) { await loadItems(k); return deskRunCompact(k); };
const deskRunClear = runClear, deskRingSay = ringSay;
runClear = async function (k) { await loadItems(k); return deskRunClear(k); };
// The ring's notes ("Didn't clear: …", "Not cleared: …") live in the chat; from the list, a toast says them too.
ringSay = function (k, msg) { deskRingSay(k, msg); if (msg && !panes.includes(k)) showToast(namesLane(k, msg) ? msg : `${shortName(k)}: ${msg}`, null, 5000); };
// The toast names the lane only when the note doesn't already ("E: E Accounting cleared." read twice; ruled 2026-11-10).
const namesLane = (k, msg) => { const n = byKey[k] && byKey[k].name; return !!(n && msg.includes(n)) || msg.split(/\W+/).includes(shortName(k)); };
say = function (k, msg) { deskSay(k, msg); if (msg && !panes.includes(k)) showToast(namesLane(k, msg) ? msg : `${shortName(k)}: ${msg}`, null, 5000); };

// Every sheet has a visible way out: Settings (settings-menu.js) has Done in its header, the + menu a Cancel row (Broadcast
// has its ×, the compact confirm its Cancel), and each closes on a swipe down.
// The + button: a short sheet (Attach, Screenshots, Notes, Prompts, Commands, Mode, Model); Notes, Prompts and Commands each open a full-width list, one
// row per item, the name over its description (wrapped, never sideways). Picking does what the desktop menu does.
const PS_ICON = {
  clip: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.4 11.1-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8"/></svg>',
  mega: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 11 15-6v14L3 13z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/><path d="M21 9v6"/></svg>',
  cmd: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M14.5 7.5l-5 9"/></svg>',
  auto: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m13 2-9 12h8l-1 8 9-12h-8z"/></svg>',
  edits: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  chip: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/></svg>',
};
const PS_SEARCH_FROM = 8; // a list this long gets a search box
const plusRow = (attrs, icon, label, more) => `<button type="button" class="psr" ${attrs}><span class="psr-i">${icon}</span><span class="psr-l">${esc(label)}</span>${more ? `<span class="psr-c">${P_ICON.chev}</span>` : ""}</button>`;
// Mode and Model live in this sheet, not the composer row (ruled 2026-11-05). The Mode row carries data-mode, so
// compose.js's click handler toggles it exactly as the desktop button; the Model row is text, no tap.
// The Mode row shows the switch's state (compose.js shownMode): "Switching…", then the mode main read off the footer.
const plusMode = (k) => CRUi.plusModeRows(shownMode(k).mode, modelLabel(rec(k).model), MODE_LABEL);
// The Model row opens the picker (compose.js pickModel); while the watchdog waits it says so in words, no tooltip here.
const modelRowText = (k) => { const v = modelShown(k); return v.switching ? `Switching to ${v.label} — waits until ${shortName(k)} is idle` : plusMode(k).model; };
const modeRow = (k) => plusRow(`data-mode="${esc(k)}"`, shownMode(k).mode === "acceptEdits" ? PS_ICON.edits : PS_ICON.auto,
  shownMode(k).switching ? "Switching…" : plusMode(k).mode, false);
const modelRow = (k) => canSwitchModel(k) ? plusRow(`data-pm-model data-ps-open="model"`, PS_ICON.chip, modelRowText(k), true)
  : plusRow(`data-pm-model data-model-fixed title="${esc(CRUi.MODEL_FIXED)}"`, PS_ICON.chip, modelRowText(k), false);
// The same rows as the Mac's menu (ui.js modelMenuRows), drawn as iOS inset groups: one group per family ("Latest",
// then each version), the current one ticked on the right; a locked lane asks before a pick that differs (view
// "modelask", el.dataset.ask holds the pick). Lock is a switch row of its own (his 12-22 7:07 PM: "could be a toggle").
function modelPickRows(k) {
  const v = modelShown(k), pin = rec(k).pin || null, groups = [];
  for (const m of CRUi.modelMenuRows(rec(k).model, pin)) {
    if (!m.sub) groups.push({ name: String(m.label).split(" · ")[0], rows: [] });
    const g = groups[groups.length - 1]; if (!g) continue;
    const right = v.switching && v.want === m.alias ? `<span class="pm-st">Switching…</span>` : m.cur ? `<span class="pm-tick">${P_ICON.check}</span>` : m.locked ? `<span class="pm-st">Locked</span>` : "";
    g.rows.push(`<button type="button" class="pm-pick${m.cur ? " cur" : ""}" data-pick-model="${m.alias}"><span class="pm-n">${esc(m.sub ? m.label : "Latest")}</span>${right}</button>`);
  }
  const picks = groups.map((g) => `<div class="pm-glabel">${esc(g.name)}</div><div class="pm-grp">${g.rows.join("")}</div>`).join("");
  const lock = isLinked(k) || !rec(k).model ? "" : `<div class="pm-grp pm-lockg"><button type="button" class="pm-pick pm-lock sm-tog" role="switch" aria-checked="${pin ? "true" : "false"}" data-model-lock="${pin ? "0" : "1"}">` +
    `<span class="pm-t"><span class="pm-n">Lock model</span><span class="pm-d">${pin ? `Stays on ${esc(modelLabel(pin))}` : `Keep ${esc(shortName(k))} on ${esc(modelLabel(rec(k).model))}`}</span></span><span class="sm-sw" aria-hidden="true"></span></button></div>`;
  return picks + lock + `<div class="pm-foot">A switch restarts ${esc(shortName(k))} when it is idle; held messages wait.</div>`;
}
const itemRow = (it) => cmdGroup(it.group) + `<button type="button" class="psi" ${it.attr}="${esc(it.val)}">${it.cmd ? `<span class="psi-n cmd-n">${cmdName(it.cmd)}</span>` : `<span class="psi-n">${esc(it.name)}</span>`}${it.desc ? `<span class="psi-d">${esc(it.desc)}</span>` : ""}</button>`;
const itemRows = (items) => (items || []).map(itemRow).join("") || `<div class="pm-none">${plusEmpty(items)}</div>`;

function drawPlusSheet(k, view) {
  const el = menuEl; if (!el) return;
  el.dataset.view = view;
  if (view === "root") {
    // The rows are the Mac's too (picker.js plusRoot); Mode and Model are the phone's own.
    el.innerHTML = plusRoot(k).map((r) => plusRow(r.attr, r.icon, r.label, r.more)).join("") + modeRow(k) + modelRow(k) + `<hr><button type="button" class="menu-done">Cancel</button>`;
    return;
  }
  if (view === "modelask") {
    const want = el.dataset.ask || "";
    el.innerHTML = `<div class="ps-head"><button type="button" class="pback" data-ps-open="model" aria-label="Back">${P_ICON.back}</button><b>Model</b></div>` +
      `<div class="ps-list"><div class="pm-none">Locked to ${esc(CRUi.pickBreaksLock(want, rec(k).pin) || "")}. Switch to ${esc(CRUi.modelPickLabel(want))} anyway?</div>` +
      `<button type="button" class="psi" data-model-go="${esc(want)}"><span class="psi-n">Switch</span></button></div><hr><button type="button" class="menu-done">Cancel</button>`;
    return;
  }
  if (view === "model") {
    el.innerHTML = `<div class="ps-head"><button type="button" class="pback" data-ps-back aria-label="Back">${P_ICON.back}</button><b>Model</b></div>` +
      `<div class="ps-list">${modelPickRows(k)}</div><hr><button type="button" class="menu-done">Cancel</button>`;
    return;
  }
  if (view === "shots") {
    el.innerHTML = `<div class="ps-head"><button type="button" class="pback" data-ps-back aria-label="Back">${P_ICON.back}</button><b>${PLUS_TITLE.shots}</b></div>` +
      `<div class="ps-list">${plusShotsHtml()}</div><hr><button type="button" class="menu-done">Cancel</button>`;
    return;
  }
  const title = PLUS_TITLE[view];
  const n = view === "prompts" ? prompts().length : view === "notes" ? (plusNotes.list || []).length : (cmdCache[k] ? cmdCache[k].list.length : 0);
  el.innerHTML = `<div class="ps-head"><button type="button" class="pback" data-ps-back aria-label="Back">${P_ICON.back}</button><b>${title}</b></div>` +
    (n >= PS_SEARCH_FROM ? `<input type="search" class="ps-q" placeholder="Search ${title.toLowerCase()}" aria-label="Search ${title.toLowerCase()}">` : "") +
    `<div class="ps-list">${itemRows(plusItems(view, k))}</div>` +
    `<hr><button type="button" class="menu-done">Cancel</button>`;
}

// After a pick, main's answer or a state push, the open sheet's rows follow (Switching…, then the new mode).
function drawPlusMode(k) {
  const el = menuEl; if (!el || el.dataset.plusFor !== k || el.dataset.view !== "root") return;
  const row = el.querySelector("[data-mode]"); if (row) row.outerHTML = modeRow(k);
  const m = el.querySelector("[data-pm-model]"); if (m) m.outerHTML = modelRow(k);
}
const deskRefreshLabels = refreshComposerLabels;
refreshComposerLabels = function (k) { deskRefreshLabels(k); drawPlusMode(k); };

showPlusMenu = function (btn, k) {
  closeMenu();
  menuEl = document.createElement("div");
  menuEl.className = "menu plus-menu psheet"; menuEl.setAttribute("role", "menu"); menuEl.dataset.plusFor = k;
  document.body.appendChild(menuEl);
  drawPlusSheet(k, "root");
  document.activeElement?.blur?.();
  const el = menuEl;
  commandsFor(k).then(() => { if (menuEl === el && el.dataset.view !== "prompts" && el.dataset.view !== "shots" && el.dataset.view !== "notes" && !el.querySelector(".ps-q")?.value) drawPlusSheet(k, el.dataset.view); });
  el.oninput = (e) => {
    if (!e.target.matches(".ps-q")) return;
    const list = el.querySelector(".ps-list");
    list.innerHTML = itemRows(plusItems(el.dataset.view, k, e.target.value));
  };
  el.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    e.stopPropagation();
    if (b.dataset.psOpen) {
      drawPlusSheet(k, b.dataset.psOpen); el.scrollTop = 0;
      if (b.dataset.psOpen === "shots") plusShotsLoad(() => { if (menuEl === el && el.dataset.view === "shots") drawPlusSheet(k, "shots"); });
      // + › Notes (picker.js): the list is read again as the level opens; a search he has started is left alone.
      if (b.dataset.psOpen === "notes") plusNotesLoad(() => { if (menuEl === el && el.dataset.view === "notes" && !el.querySelector(".ps-q")?.value) drawPlusSheet(k, "notes"); });
      return;
    }
    if (b.hasAttribute("data-ps-back")) { drawPlusSheet(k, "root"); return; }
    if (b.dataset.modelLock) { window.cr.setModelPin(k, b.dataset.modelLock === "1").then((r) => { if (!r.ok) say(k, r.error); }); closeMenu(); return; }
    if (b.dataset.modelGo) { pickModel(k, b.dataset.modelGo); drawPlusSheet(k, "root"); return; }
    if (b.dataset.pickModel && !isLinked(k) && CRUi.pickBreaksLock(b.dataset.pickModel, rec(k).pin)) { el.dataset.ask = b.dataset.pickModel; drawPlusSheet(k, "modelask"); return; }
    if (b.dataset.pickModel) { pickModel(k, b.dataset.pickModel); drawPlusSheet(k, "root"); return; } // root shows "Switching to …"
    if (b.hasAttribute("data-model-fixed")) return; // no restarter on this Mac: the row only names the model
    if (b.dataset.mode) return; // toggled by compose.js (which stops the click there); the sheet stays open so the user sees it flip
    closeMenu();
    plusPick(k, b);
  };
};

// A row's long-press (500 ms, as a link's in linkmenu.js): "Mark as unread" (ruled 2026-11-20; lib/state.js
// markUnread) on a calm read row, "Snooze 1 h" (2026-11-21; lib/state.js snooze) on an unread one — the Mac's
// right-click items. Neither (working, needs you): no menu, the tap opens.
// The tap that ends a long-press never opens the chat.
(function rowLongPress() {
  let timer = null, at = null, swallow = null;
  const stop = () => { clearTimeout(timer); at = null; };
  document.addEventListener("pointerdown", (e) => {
    clearTimeout(timer);
    const row = e.pointerType === "touch" && e.target.closest?.("[data-ag]");
    if (!row) return;
    const k = row.dataset.ag, p = at = { x: e.clientX, y: e.clientY }, linked = isLinked(k); // a linked Mac's row: the two marks only, never Restart
    timer = setTimeout(() => {
      const items = (S.canMarkUnread(rec(k), !!muted[k]) ? `<button data-m="unread">Mark as unread</button>` : "") +
        (S.canSnooze(rec(k), !!muted[k]) ? `<button data-m="snooze">Snooze 1 h</button>` : "") +
        `<button data-m="mute">${muted[k] ? "Unmute" : "Mute"}</button>` +
        (!linked && restartOffered(k) ? `<button data-m="restart">Restart agent</button>` : "");
      if (!items || (linked && typeof lkMark !== "function")) return;
      swallow = k; // by key: the list may redraw the row before the tap ends
      closeMenu();
      menuEl = document.createElement("div"); menuEl.className = "menu"; menuEl.setAttribute("role", "menu");
      menuEl.innerHTML = items;
      placeMenu(p.x, p.y);
      menuEl.onclick = (ev) => {
        const m = ev.target.closest("[data-m]")?.dataset.m; if (!m) return;
        closeMenu();
        if (m === "mute") { toggleMute(k); return; } // this Mac's row or a linked one (app.js toggleMute)
        if (linked) { if (m === "snooze" || m === "unread") lkMark(k, m); return; }
        if (m === "restart") restartGo(k); else if (m === "snooze") window.cr.snooze(k); else window.cr.markUnread(k);
      };
    }, 500);
  }, true);
  document.addEventListener("pointermove", (e) => { if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) > 10) stop(); }, true);
  document.addEventListener("pointerup", stop, true);
  document.addEventListener("pointercancel", stop, true);
  // Ahead of the document click below (it would open the chat) and app.js's (it would close the menu just opened).
  window.addEventListener("click", (e) => {
    if (!swallow) return;
    const hit = e.target.closest?.("[data-ag]")?.dataset.ag === swallow;
    swallow = null;
    if (hit) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
})();

(function swipeToClose() {
  // The direction is decided on the first ~10 px (CRUi.gestureAxis): sideways never moves the sheet (the Broadcast
  // type row scrolls on its own, touch-action: pan-x); downward moves it only from the grabber / header, or from
  // anywhere while the sheet's content is at its top.
  let drag = null;
  // A note's or a screenshot's sheet too (notes.js's #nt-sheet host; it closes through ntSheetDown, as its veil does).
  const sheetOf = (t) => t.closest?.("#bc .bc-sheet, .menu.settings-menu, .menu.confirm, .menu.plus-menu, #nt-sheet .nt-sheet-in");
  document.addEventListener("touchstart", (e) => {
    const el = sheetOf(e.target);
    if (!el || e.touches.length !== 1) { drag = null; return; }
    const fromHead = !!e.target.closest?.(".bc-head, .nt-grab") || e.target === el;
    drag = (fromHead || el.scrollTop <= 0) ? { el, x: e.touches[0].clientX, y: e.touches[0].clientY, dy: 0, axis: null } : null;
  }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (!drag) return;
    const dx = e.touches[0].clientX - drag.x, dy = e.touches[0].clientY - drag.y;
    if (!drag.axis) drag.axis = CRUi.gestureAxis(dx, dy);
    if (!drag.axis) return;
    if (drag.axis === "x") { drag.el.style.transform = ""; drag = null; return; } // a sideways swipe: not the sheet's
    drag.dy = Math.max(0, dy);
    if (drag.el.scrollTop > 0) { drag.dy = 0; }
    drag.el.style.transform = drag.dy ? `translateY(${drag.dy}px)` : "";
  }, { passive: true });
  document.addEventListener("touchend", () => {
    if (!drag) return;
    const { el, dy } = drag; drag = null;
    if (dy > 80) { if (el.matches(".bc-sheet")) closeBc(); else if (el.matches(".nt-sheet-in")) ntSheetDown(); else closeMenu(); }
    else el.style.transform = "";
  });
})();

// Pull to refresh on the Agents list (a home-screen app has no reload): pulled down past PULL px from the top, a
// spinner shows and the shim re-reads everything and reopens the stream (crResync); it ends when the state lands.
// Notes and Screenshots too (G8): the same spinner under the screen's title; each list is read again (ntLoad, shLoad).
(function pullToRefresh() {
  const PULL = 70;
  function pullOn(sc, ind, refresh) {
    if (!sc || !ind) return;
    let y0 = null, dy = 0, busy = false;
    const show = (h) => { ind.style.height = h ? h + "px" : ""; ind.style.setProperty?.("--pull", String(Math.min(1, dy / PULL).toFixed(2))); ind.classList.toggle("ready", dy >= PULL); };
    sc.addEventListener("touchstart", (e) => { dy = 0; y0 = !busy && !ind.classList.contains("busy") && sc.scrollTop <= 0 && e.touches.length === 1 ? e.touches[0].clientY : null; }, { passive: true });
    sc.addEventListener("touchmove", (e) => {
      if (y0 === null) return;
      dy = sc.scrollTop > 0 ? 0 : Math.max(0, e.touches[0].clientY - y0);
      show(Math.min(Math.round(dy * 0.5), 56));
    }, { passive: true });
    const end = async () => {
      if (y0 === null) return;
      y0 = null;
      if (dy < PULL) { dy = 0; show(0); return; }
      busy = true; ind.classList.add("busy"); show(44);
      try { await refresh(); } catch { /* the list says what failed */ } finally { busy = false; dy = 0; ind.classList.remove("busy", "ready"); show(0); }
    };
    sc.addEventListener("touchend", end);
    sc.addEventListener("touchcancel", end);
  }
  pullOn(document.querySelector(".rail .pscroll"), document.getElementById("ppull"), () => (typeof window.crResync === "function" ? window.crResync() : null));
  const both = () => Promise.all([typeof ntLoad === "function" ? ntLoad() : null, typeof shLoad === "function" ? shLoad() : null]);
  for (const id of ["nt-list", "sh-list"]) pullOn(document.getElementById(id), document.getElementById("ppull-n"), both);
})();

// The shell's size and the keyboard (body.kb): viewport.js. Refit now that fitDraft exists.
if (typeof fitViewport === "function") fitViewport();

// ---------- events ----------

document.addEventListener("click", (e) => {
  if (e.target.closest("[data-pv-back]")) { e.preventDefault(); back(); return; }
  if (e.target.closest("[data-pv-flush]")) { showFlush(false); return; }
  // A tap on a screen's top bar, off its buttons, jumps that screen's list or chat to its top (G7: iOS's status-bar
  // tap, which a home-screen app's inner scrollers do not get).
  if (e.target.closest(".ptop, .phead") && !e.target.closest("button, a, input, textarea, select, [role='button'], .usage")) {
    const sc = PV.view === "chat" ? (panes[0] && logEl(panes[0])) : PV.view === "notes"
      ? document.getElementById(document.getElementById("notes")?.dataset.side === "shots" ? "sh-list" : "nt-list")
      : PV.view === "agents" ? document.querySelector(".rail .pscroll") : null;
    if (sc) sc.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  // The bar's Lanes tab: back to the list; on the list already, to its top. Notes and Screenshots are notes.js's (ntIcon).
  if (e.target.closest('[data-ptab="lanes"]')) { if (PV.view !== "agents") back(); else document.querySelector(".rail .pscroll")?.scrollTo({ top: 0, behavior: "smooth" }); return; }
  const ag = e.target.closest("[data-ag]");
  if (ag) { openHere(ag.dataset.ag); return; }
  // The Inbox card opens the desk page full screen (desk.js).
  if (e.target.closest("[data-inbox]")) { const go = e.target.closest("[data-inbox-go]"); inboxPick(go && go.dataset.inboxGo); openHere(INBOX); }
});

// Return types a new line on the phone (there is no Shift); the Send button sends. Runs before compose.js's Enter.
window.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing && e.target.matches?.("textarea[data-ta]")) e.stopPropagation();
}, true);

// The draft grows with its text, up to a third of the screen, and shrinks back when it is cleared.
// The cap is a third of the VISIBLE height (visualViewport: the keyboard left out), a quarter while its chat also
// shows an expanded run panel or an ask card, and lower still when the composer's other rows (lock note, attachments)
// and the header need the room (CRSpace.composerFit), so Send always fits; past that
// the chat gives way to its floor (--log-min on the pane). Past the cap the box scrolls inside, the caret kept in
// view. The height includes the box's padding and border.
// A row that may shrink (the run panel, the ask card) counts at its min-height; a fixed one at its height.
function paneChrome(pane, ta) {
  let h = 0;
  for (const el of pane.children) {
    if (el.classList.contains("log-wrap") || el.classList.contains("composer")) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none") continue;
    h += cs.flexShrink === "0" ? el.offsetHeight || 0 : Math.min(el.offsetHeight || 0, parseFloat(cs.minHeight) || 0);
  }
  const comp = ta.closest(".composer");
  return h + (comp ? comp.offsetHeight - ta.offsetHeight : 0);
}
// A fit asked for while the user's finger or a fling moves that chat waits until the scroll settles (ruled 2026-11-06 2:18 PM
// CST, a flush: scrolled up, the chat slid back with its end under the lock note). The measure below collapses the box,
// iOS clamps the moving log to its taller end, and mid-gesture nothing may write it back.
const fitLater = new Set();
const deskSettle = settle;
settle = function (k) {
  deskSettle(k);
  if (!fitLater.delete(k) || scrollBusy(k)) return;
  const ta = document.querySelector(`textarea[data-ta="${CSS.escape(k)}"]`);
  if (ta) fitDraft(ta);
};
// The draft's content height (padding included, borders not) from a hidden copy with the same width and text
// styles, so the live box never changes size to be measured.
let fitMirror = null;
const FIT_COPY = ["fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "wordSpacing", "lineHeight", "textTransform",
  "textIndent", "whiteSpace", "wordBreak", "overflowWrap", "tabSize", "paddingTop", "paddingBottom", "paddingLeft", "paddingRight",
  "borderLeftWidth", "borderRightWidth", "borderLeftStyle", "borderRightStyle"];
function draftWant(ta) {
  if (!fitMirror) {
    fitMirror = document.createElement("textarea");
    fitMirror.setAttribute("aria-hidden", "true"); fitMirror.tabIndex = -1; fitMirror.rows = 1;
    Object.assign(fitMirror.style, { position: "absolute", top: "0", left: "-10000px", visibility: "hidden", pointerEvents: "none",
      height: "0", minHeight: "0", maxHeight: "none", overflow: "hidden", boxSizing: "border-box", borderTopWidth: "0", borderBottomWidth: "0" });
    document.body.appendChild(fitMirror);
  }
  const cs = getComputedStyle(ta);
  for (const p of FIT_COPY) fitMirror.style[p] = cs[p];
  fitMirror.style.width = ta.offsetWidth + "px";
  fitMirror.value = ta.value;
  return fitMirror.scrollHeight;
}
function fitDraft(ta) {
  const vh = (window.visualViewport && visualViewport.height) || innerHeight, pane = ta.closest?.(".pane");
  const busyK = pane?.querySelector("[data-log]")?.dataset.log;
  if (busyK && scrollBusy(busyK)) { fitLater.add(busyK); return; }
  const edge = ta.offsetHeight - ta.clientHeight || 0; // borders
  const chrome = pane ? paneChrome(pane, ta) : 0;
  // The box is measured through a hidden copy (draftWant), never by collapsing it: a collapse let the log above grow,
  // iOS clamped its scrollTop, and the write-back fought it on every keystroke, so the chat jumped up and down while
  // he typed (2026-11-06 7:49 AM CST, again 11-26 10:06 PM CST: phone-chat.log showed "end 3782>3816" / "3797>3816"
  // alternating dozens of times a second). The log is written only when the box's height really changed: a pinned
  // log goes back to its end, any other keeps its scrollTop.
  if (!ta.offsetWidth) return;
  const logBox = pane?.querySelector("[data-log]"), lk = logBox?.dataset.log, top = logBox ? logBox.scrollTop : 0;
  const want = draftWant(ta) + edge;
  const { draft: cap, log } = CRSpace.composerFit({ vvh: vh, chrome, want, askOpen: !!pane?.querySelector(".ask") });
  const was = ta.style.height, next = Math.min(want, cap) + "px", logMin = log + "px";
  const moved = was !== next || (pane && pane.style.getPropertyValue("--log-min") !== logMin);
  if (ta.rows !== 1) ta.rows = 1;
  ta.style.height = next;
  ta.style.overflowY = want > cap ? "auto" : "hidden";
  pane?.style.setProperty("--log-min", logMin);
  if (moved && logBox && !scrollBusy(lk)) { if (pinned[lk] !== false) toEnd(logBox, lk); else writeTop(logBox, lk, top); }
  if (want > cap && ta.selectionEnd === ta.value.length) ta.scrollTop = ta.scrollHeight;
}
document.addEventListener("input", (e) => { if (e.target.matches?.("textarea[data-ta]")) fitDraft(e.target); });
// The Inbox composer (desk add-on) has no chat log under CRSpace's rules: one line that grows with the text, as the
// chat's box, up to 40% of the screen, then scrolls (audit 2026-12-10: it sat at two lines).
function fitInboxDraft(ta) {
  if (!ta.offsetWidth) return;
  const vh = (window.visualViewport && visualViewport.height) || innerHeight;
  const want = draftWant(ta) + (ta.offsetHeight - ta.clientHeight || 0), cap = Math.round(vh * 0.4);
  if (ta.rows !== 1) ta.rows = 1;
  ta.style.height = Math.min(want, cap) + "px";
  ta.style.overflowY = want > cap ? "auto" : "hidden";
}
document.addEventListener("input", (e) => { if (e.target.matches?.("textarea[data-iv-ta]")) fitInboxDraft(e.target); });
// Send clears the box without an input event: refit after the send's frame.
document.addEventListener("click", (e) => {
  if (!e.target.closest?.("[data-iv-send]")) return;
  setTimeout(() => document.querySelectorAll("textarea[data-iv-ta]").forEach(fitInboxDraft), 0);
});
// compose.js sets the draft's value without an input event (Send clears it, a refused send restores it, a picked
// command fills it) and always calls syncComposer after: refit there.
const deskSyncComposer = syncComposer;
syncComposer = function (k) {
  deskSyncComposer(k);
  const ta = document.querySelector(`textarea[data-ta="${CSS.escape(k)}"]`);
  if (ta) fitDraft(ta);
};
// Every state push redraws the flush hold (refreshComposerLabels -> drawLock): refit only when it changed.
const deskDrawLock = drawLock;
drawLock = function (k) {
  const sel = `[data-lockbar="${CSS.escape(k)}"]`;
  const was = [...document.querySelectorAll(sel)].map((el) => el.innerHTML).join("|");
  deskDrawLock(k);
  if ([...document.querySelectorAll(sel)].map((el) => el.innerHTML).join("|") === was) return;
  const ta = document.querySelector(`textarea[data-ta="${CSS.escape(k)}"]`);
  if (ta) fitDraft(ta);
};
// The lock note is one line (phone.css); a tap shows its full text, a second tap folds it (compose.js toggles "full",
// in the capture phase, before this): refit the draft to the note's new height.
document.addEventListener("click", (e) => {
  const bar = e.target.closest?.(".lock-slot .lockbar");
  if (!bar) return;
  const ta = bar.closest(".composer")?.querySelector("textarea[data-ta]");
  if (ta) fitDraft(ta);
});
// An ask card coming or going changes the cap: refit once per frame (card.js redraws the slot, never the pane).
let draftFrame = 0;
const fitDraftsSoon = () => { if (!draftFrame) draftFrame = requestAnimationFrame(() => { draftFrame = 0; document.querySelectorAll("textarea[data-ta]").forEach(fitDraft); }); };
const slotWatch = new MutationObserver(fitDraftsSoon);
new MutationObserver(() => {
  document.querySelectorAll("textarea[data-ta]").forEach(fitDraft);
  document.querySelectorAll("textarea[data-iv-ta]").forEach(fitInboxDraft);
  document.querySelectorAll(".pane .ask-slot").forEach((el) => { if (!el.dataset.watched) { el.dataset.watched = "1"; slotWatch.observe(el, { childList: true }); } });
}).observe(document.getElementById("stage"), { childList: true });

// The keyboard going down puts a lock note opened to its full text back to one line.
function onKeyboard(kb) {
  if (!kb) document.querySelectorAll(".lock-slot.full").forEach((el) => el.classList.remove("full"));
  // The keyboard gone: a card this file scrolled to show its answer box goes back to its question's first line
  // (2026-12-15 recording: the question stayed cut off at the top after typing).
  if (!kb) document.querySelectorAll("[data-ans-moved]").forEach((el) => { el.scrollTop = 0; el.removeAttribute("data-ans-moved"); });
  showAnswerBoxSoon();
}

// The card's own answer box stays in sight while it is typed in (ruled 2026-12-13; phone.css gives the card the room).
// Only the card's scrolling part moves (the stepped card's question area, else the card), never the page.
function showAnswerBox() {
  const inp = document.activeElement;
  if (!inp || !inp.matches?.("[data-ans-other]")) return;
  const part = inp.closest(".ask-stack") || inp.closest(".ask"); if (!part) return;
  const by = CRSpace.scrollToShow(inp.getBoundingClientRect(), part.getBoundingClientRect());
  if (by) { part.scrollTop += by; part.setAttribute("data-ans-moved", ""); }
}
// Now, once the keyboard's guessed height is in the layout, and once its measured height is.
function showAnswerBoxSoon() { requestAnimationFrame(showAnswerBox); setTimeout(showAnswerBox, 350); setTimeout(showAnswerBox, 1150); }
// The pane says so while that box has focus (a class, not :focus, which a page that is not the focused window never
// matches); a redraw of the card that puts the focus back fires focusin again.
// The mark is an attribute, never a class: every state push rewrites the pane's class list (app.js refreshPanes), which
// took a class mark away about a second into typing, with nothing to set it again until the keyboard next moved
// (reported 2026-12-15 4:59 PM CST, a screen recording: the card folded to its head, the composer came back under the
// keyboard, the chat kept its no-keyboard floor).
document.addEventListener("focusin", (e) => { if (!e.target.matches?.("[data-ans-other]")) return; e.target.closest(".pane")?.setAttribute("data-ans-typing", ""); showAnswerBoxSoon(); });
document.addEventListener("focusout", (e) => { if (e.target.matches?.("[data-ans-other]")) e.target.closest(".pane")?.removeAttribute("data-ans-typing"); setTimeout(syncAnsTyping, 0); });
// The mark never rests on those two events alone (reported 2026-12-13 8:00 PM CST on a real phone: keyboard up, the
// card's box focused, the composer still drawn, so the mark was not there). Every fit of the shell (viewport.js: each
// focus change, each keyboard move) sets it again from where the focus really is, and while that box is typed in under
// the keyboard one "ans" line goes to the phone log (phone-chat.log) whenever what it measures changes: the mark, the
// keyboard, whether the composer is drawn, the scrolling part's box and the answer box's. No "ans" line at the time of
// a report = that phone's page predates this code.
var lastAns = ""; // var: viewport.js fits (and calls this) while this file is still loading, before a let would exist
function syncAnsTyping() {
  const a = document.activeElement, inp = a && a.matches?.("[data-ans-other]") ? a : null, own = inp ? inp.closest(".pane") : null;
  document.querySelectorAll(".pane[data-ans-typing]").forEach((p) => { if (p !== own) p.removeAttribute("data-ans-typing"); });
  if (!own) { lastAns = ""; return; }
  const had = own.hasAttribute("data-ans-typing");
  if (!had) { own.setAttribute("data-ans-typing", ""); showAnswerBoxSoon(); }
  const part = inp.closest(".ask-stack") || inp.closest(".ask"), comp = own.querySelector(".composer");
  const r = (el) => { const b = el ? el.getBoundingClientRect() : null; return b ? `${Math.round(b.top)}-${Math.round(b.bottom)}` : "none"; };
  const line = `ans mark=${had ? 1 : 0} kb=${document.body.classList.contains("kb") ? 1 : 0} composer=${comp && comp.offsetHeight ? 1 : 0} part=${r(part)} box=${r(inp)} card=${r(inp.closest(".ask"))}`;
  if (line !== lastAns && typeof window.crScrollNote === "function") { lastAns = line; try { window.crScrollNote(line); } catch { /* best effort */ } }
}

// The status bar's tint (SPEC "Phone layout rules", top edge): the home-screen app's opaque status bar takes
// theme-color, so both theme-color metas follow the page's own background (the theme's --bg, light or dark) whenever
// the theme, the appearance or a theme's stylesheet changes.
function syncThemeColor() {
  const bg = getComputedStyle(document.body).backgroundColor;
  if (!bg || bg === "rgba(0, 0, 0, 0)") return;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { if (m.content !== bg) m.content = bg; });
}
new MutationObserver(syncThemeColor).observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin", "data-theme", "class"] });
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", syncThemeColor);
document.addEventListener("load", (e) => { if (e.target?.tagName === "LINK") syncThemeColor(); }, true);
syncThemeColor();

setView("agents");
history.replaceState(null, "");
