"use strict";
// Notes (SPEC "Notes"): the Mac's right sidebar and the phone's Notes screen (the same list, one script). The user's jot box
// (on top on the Mac, at the bottom on the phone), the user's open notes oldest first, the lanes' slow items in one fold,
// History in another. On the phone the screen is phone.js's (showNotes, body[data-pv="notes"]): nothing here hides the
// panel there, and the open/closed setting is the Mac window's alone. The list lives in main (window.cr.notes()); the state push carries only the
// open counts, which tell an open panel to read the list again. Every name here is nt…, every class nt-….
// Everything from the store is text someone typed: esc() on every piece.

const nt = { ready: false, open: false, key: "", total: 0, due: 0, today: "", whenFor: null, forFor: null, view: null, showOld: false, showLanes: false, more: {}, sheet: null, pop: null, edit: null, gone: [], saving: Promise.resolve(true), saveT: 0, redraw: false, busy: null, err: {}, capErr: "", wordOpen: {}, msg: {}, word: {} };

const ntEl = (id) => document.getElementById(id);
const ntPhone = () => !!window.CR_PHONE;

// app.js takeState, on the first snapshot and on every push.
function ntTake(s) {
  const c = (s && s.notes) || { mine: 0, lanes: 0 }, key = c.mine + "/" + c.lanes + "/" + (c.due || 0) + "/" + (c.rev || 0);   // rev: a lane's reword changes no count
  nt.total = (c.mine || 0) + (c.lanes || 0); nt.due = c.due || 0;
  if (!nt.ready) { nt.ready = true; nt.open = !ntPhone() && !!(s && s.settings && s.settings.notesOpen); nt.key = key; ntApply(); if (nt.open) ntLoad(); return; }
  ntBadge();
  if (key !== nt.key) { nt.key = key; if (nt.open) ntLoad(); }
}

function ntBadge() {
  const n = ntEl("nt-count");
  // Only notes DUE today or earlier put a number on the icon: an open note with no day can sit for weeks and must not
  // read as "look now" (ruled 3:52 PM CST 2026-11-30). How many are open stays in the label.
  if (n) { n.textContent = nt.due ? String(nt.due) : ""; n.hidden = !nt.due; }
  const b = ntEl("nt-toggle");   // the Mac: the right sidebar's ONE button; the phone: the bottom bar's Notes tab
  if (b) {
    const due = nt.due ? `, ${nt.due} due` : "";
    const say = ntPhone() ? "Notes" + (nt.total ? ` · ${nt.total} open` + due : "") : "Sidebar" + (nt.total ? ` · ${nt.total} notes open` + due : "");
    b.title = say + (ntPhone() ? "" : " (⌘J)"); b.ariaLabel = say;
  }
}

function ntApply() {
  const app = ntEl("app"), panel = ntEl("notes"), btn = ntEl("nt-toggle");
  if (!app || !panel || !btn) return;
  if (!ntPhone()) {
    // Shut, the sidebar is a slim strip of its own holding only its one button, at the app's top right: never over a
    // pane's header (a split's × sits there). The button reads pressed while the sidebar is open. SPEC § Notes › The opener.
    app.classList.toggle("nt-open", nt.open); app.classList.toggle("nt-shut", !nt.open);
    panel.hidden = false;
    if (nt.open) delete panel.dataset.shut; else panel.dataset.shut = "";
    btn.ariaPressed = String(nt.open);
  }
  ntBadge();
}

// Open or closed, and the list read when it opens. The phone's screen calls this as it shows and leaves.
function ntSet(on) {
  nt.open = !!on;
  ntApply();
  if (nt.open) ntLoad(); else { ntEditEnd(); ntSheetDown(); }
  if (typeof shOpened === "function") shOpened(nt.open);   // Screenshots (shots.js): the Mac sidebar's lower part, the phone's Screenshots tab
}

// ⌘J, the toggle and the panel's × (the Mac shows Notes over Screenshots, shots.js; the jot box takes focus). On the phone the button opens the Notes screen (phone.js); the keyboard stays
// down until the user taps the box.
function ntToggle() {
  if (ntPhone()) { if (typeof showNotes === "function") showNotes(false); return; }
  ntSet(!nt.open);
  settings.notesOpen = nt.open; window.cr.setSetting("notesOpen", nt.open);
  if (nt.open) { if (typeof shSide !== "function" || shSide() === "notes") ntEl("nt-box")?.focus({ preventScroll: true }); }
  else if (typeof focusComposer === "function" && focusedId) focusComposer(focusedId);
}

// The Mac: the right sidebar's ONE button opens and shuts it, as ⌘J does (ruled 3:28 PM CST 2026-12-01; the two
// icons, Notes and Screenshots, were one thing to him: the sidebar). Notes and Screenshots are its two folds, each
// with its own bar. The phone: the bottom bar's Notes / Screenshots tab.
function ntIcon(part) {
  if (ntPhone()) { ntToggle(); if (typeof shTab === "function") shTab(part); return; }   // the bottom bar's Notes / Screenshots tab: the screen, then its side
  ntToggle();
}

async function ntLoad() {
  let v = null;
  try { v = await window.cr.notes(); } catch { v = null; }
  if (v && Array.isArray(v.mine)) nt.view = v;
  ntDraw();
}

function ntFind(id) {
  const v = nt.view;
  if (!v) return null;
  return v.mine.find((i) => i.id === id) || v.history.find((i) => i.id === id) || null;
}

function ntTextHtml(i) {
  const long = CRNotes.isLong(i.text);
  let h = `<div class="nt-txt${long && !nt.more[i.id] ? " nt-clamp" : ""}">${esc(i.text)}</div>`;
  if (long) h += `<div class="nt-acts"><button type="button" data-nt="more" data-id="${esc(i.id)}">${nt.more[i.id] ? "Show less" : "Show more"}</button></div>`;
  return h;
}

// The facts, then "When" (a day, never a clock time): bold once the day has come, by weight only.
function ntFactsHtml(i) {
  let h = CRNotes.factRows(i).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
  if (i.kind === "mine" && i.for) h += `<dt>For</dt><dd>${esc(i.for)}</dd>`;
  if (i.when) h += `<dt>When</dt><dd${CRNotes.isDue(i, nt.today) ? ' class="nt-due"' : ""}>${esc(i.closed ? CRNotes.whenLong(i.when) : CRNotes.whenLabel(i.when, nt.today))}</dd>`;
  return h ? `<dl class="nt-facts">${h}</dl>` : "";
}

// "When" on an open slip, the user's or a lane's: its row of days (today and the six after, any other day,
// "No day" when one is set). The second click sets the day.
function ntDaysHtml(i) {
  if (nt.whenFor !== i.id) return "";
  const id = esc(i.id), off = nt.busy === i.id ? " disabled" : "";
  return `<div class="nt-pick nt-days">${CRNotes.whenChoices(nt.today).map((c) => `<button type="button" data-nt="day" data-id="${id}" data-day="${esc(c.day)}"${c.day === i.when ? ' aria-pressed="true"' : ""}${off}>${esc(c.label)}</button>`).join("")}` +
    `<input type="date" class="nt-date" data-nt-date="${id}" min="${esc(nt.today)}" value="${esc(i.when || "")}" aria-label="Another day"${off}>` +
    (i.when ? `<button type="button" data-nt="day" data-id="${id}" data-day=""${off}>No due date</button>` : "") + "</div>";
}

// Notes' own word for one agent and for several: config groupNames one / many (app.js's global), else agent / agents.
const ntWords = () => { const g = typeof groupNames !== "undefined" && groupNames; return { one: (g && g.one) || "agent", many: (g && g.many) || "agents" }; };
// The agents to pick from: the lettered ones as a row of circles, the rest as a circle and the name (two letters alone say
// too little). attrs(a) → the button's own attributes; lit: the label that reads pressed. The screenshot's sheet uses it too.
function ntLanesHtml(cls, attrs, lit, off, more) {
  const all = typeof roster !== "undefined" ? CRUi.sidebarOrder(roster) : [], own = all.filter((a) => a.letter), rest = all.filter((a) => !a.letter);
  const b = (a) => `<button type="button" ${attrs(a)}${lit && (a.letter || a.name) === lit ? ' aria-pressed="true"' : ""}${off}><span class="nt-ag">${esc(CRUi.mark(a))}</span>${a.letter ? "" : `<span class="nt-ag-n">${esc(a.name)}</span>`}</button>`;
  return `<div class="nt-to ${cls}">${own.length ? `<div class="nt-to-l">${own.map(b).join("")}</div>` : ""}${rest.length ? `<div class="nt-to-n">${rest.map(b).join("")}</div>` : ""}${more || ""}</div>`;
}

// "For" on one of the user's open notes: the lane it is for (a lane's jot starts out for that lane). The button opens the
// roster's letters, the one set reading pressed, and "No lane" when one is set. The second click sets it; only the user's click does.
function ntForHtml(i) {
  if (nt.forFor !== i.id) return "";
  const id = esc(i.id), off = nt.busy === i.id ? " disabled" : "";
  return ntLanesHtml("nt-for", (a) => `data-nt="for-to" data-id="${id}" data-key="${esc(a.key)}" title="${esc(a.name)}"`, i.for, off,
    i.for ? `<button type="button" class="nt-none" data-nt="for-to" data-id="${id}" data-key=""${off}>No ${esc(ntWords().one)}</button>` : "");
}

// The mail app on that conversation on the Mac; on the phone a plain link (the mail app's own app or site takes it).
function ntMail(id) {
  const i = ntFind(id);
  if (!i || !i.thread) return;
  if (ntPhone()) { const u = CRFiles.mailWebUrl(i.thread.id); if (u) window.open(u, "_blank", "noopener"); return; }
  Promise.resolve(window.cr.mailThreadOpen(i.thread.id)).then((r) => { if (!r || !r.ok) { nt.err[id] = ntWhy(r); ntDraw(); } }, () => {});
}

const ntWhen = (at) => (at ? CRState.rowTime(at, Date.now()) : "");

// Who a lane's note is from: its letter and its name on the roster; one no longer there keeps what the note says.
function ntFrom(lane) {
  const a = (typeof roster !== "undefined" ? roster : []).find((r) => (r.letter || r.name) === lane);
  if (a) return { letter: CRUi.mark(a), name: a.name };
  return lane.length === 1 ? { letter: lane, name: `${ntWords().one[0].toUpperCase()}${ntWords().one.slice(1)} ${lane}` } : { letter: CRUi.mark({ name: lane }), name: lane };
}

function ntSlipHtml(i) {
  const id = esc(i.id);
  if (i.closed) {
    // A finished note (History) is a card too: the tick, the words, one line "Sent to E · 3:10 PM", one ⋯. Put back,
    // Copy, Open the email and Remove wait in its sheet (ntOldSheetHtml).
    const said = [CRNotes.closedLabel(i), ntWhen(i.closed.at)].filter(Boolean).join(" · ");
    return `<div class="nt-slip nt-mine nt-old" data-nt-slip="${id}"><span class="nt-tick" aria-hidden="true">✓</span>` +
      `<div class="nt-body"${ntPhone() ? ` data-nt="sheet" data-id="${id}"` : ""}><div class="nt-txt nt-clamp">${esc(i.text)}</div>` +
      `<div class="nt-when">${esc(said)}</div>${ntErrHtml(i.id)}</div>` +
      `<button type="button" class="nt-more" data-nt="sheet" data-id="${id}" aria-label="More" title="Put back, copy, remove"${nt.sheet === i.id ? ' aria-expanded="true"' : ""}>${NT_ICON.more}</button></div>`;
  }
  if (i.kind === "lane") {
    // Done reaches the lane as the user's message, with the word back when its box is open and filled. The box's words live in
    // nt.word (never in this html, so typing rebuilds nothing); ntDraw puts them back after a rebuild.
    // The card leads with who it is from (letter, name, when); Reply opens the box, and Send there finishes the note.
    const off = nt.busy === i.id ? " disabled" : "", word = !!nt.wordOpen[i.id], due = CRNotes.isDue(i, nt.today);
    const who = ntFrom(i.lane), facts = CRNotes.factRows(i).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
    const day = `<button type="button" class="nt-dayb${due ? " nt-due" : ""}" data-nt="when" data-id="${id}" title="${i.when ? "Change due date" : "Add due date"}">${NT_ICON.day}<span>${esc(i.when ? CRNotes.dueLabel(i.when, nt.today) : "Add due date")}</span></button>`;
    return `<div class="nt-slip nt-lane"><div class="nt-from">${who.letter ? `<span class="nt-disc" aria-hidden="true">${esc(who.letter)}</span>` : ""}<b>${esc(who.name)}</b><span class="nt-ago">${esc(ntWhen(i.at))}</span></div>` +
      ntTextHtml(i) + (i.why ? `<div class="nt-meta">${esc(i.why)}</div>` : "") + (facts ? `<dl class="nt-facts">${facts}</dl>` : "") +
      (word ? `<input type="text" class="nt-word" data-nt-word="${id}" maxlength="2000" placeholder="Reply to ${esc(i.lane)}" aria-label="Reply to ${esc(i.lane)}"${off}>` : "") +
      `<div class="nt-foot">${word ? `<button type="button" class="nt-b nt-go" data-nt="done" data-id="${id}" title="Send to ${esc(i.lane)} and finish this note"${off}>Send</button><button type="button" class="nt-b" data-nt="word" data-id="${id}"${off}>Cancel</button>`
        : `<button type="button" class="nt-b" data-nt="word" data-id="${id}"${off}>Reply</button><button type="button" class="nt-b" data-nt="done" data-id="${id}"${off}>Done</button>`}${day}</div>` +
      ntDaysHtml(i) + ntErrHtml(i.id) + "</div>";
  }
  // One of the user's open notes (SPEC "Notes" › The card): the circle, the words, the due day when set, one ⋯. The words
  // are a box he types in, on the Mac and the phone (SPEC "Notes" › Type in place). 🚨 They are NEVER in this html:
  // ntFill puts them in after a draw, so a click, an autosave and a lane's jot rebuild nothing under his caret.
  // data-nt-txt stays the box's FIRST data attribute: CRHold.keepFocus finds the rebuilt copy by it.
  const due = CRNotes.isDue(i, nt.today);
  return `<div class="nt-slip nt-mine" data-nt-slip="${id}"><button type="button" class="nt-tick${due ? " nt-due" : ""}" data-nt="tick" data-id="${id}" aria-label="Finished with this" title="Finished with this"></button>` +
    `<div class="nt-body"><div class="nt-txt nt-clamp" data-nt-txt="${id}" contenteditable="plaintext-only" role="textbox" aria-multiline="true" aria-label="Note" spellcheck="true" tabindex="0"></div>` +
    (i.when ? `<div class="nt-when${due ? " nt-due" : ""}">${esc(CRNotes.dueLabel(i.when, nt.today))}</div>` : "") + ntErrHtml(i.id) + "</div>" +
    `<button type="button" class="nt-more" data-nt="sheet" data-id="${id}" aria-label="More" title="Send, due date, copy, delete"${nt.sheet === i.id ? ' aria-expanded="true"' : ""}>${NT_ICON.more}</button></div>`;
}

// The line a note leaves where it was for 8 seconds (deleted, or ticked): its word and Undo.
const NT_GONE_MS = 8000;
const ntGoneHtml = (g) => `<div class="nt-gone"><span>${esc(g.word)}</span><button type="button" data-nt="undo" data-id="${esc(g.id)}">Undo</button></div>`;

// ---------- the sheet: one place for a card's tools (notes here; shots.js draws a screenshot's into the same host) ----------

const ntSvg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const NT_ICON = {
  more: ntSvg('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
  day: ntSvg('<rect x="4" y="6" width="16" height="14" rx="2"/><path d="M4 10h16M9 4v4M15 4v4"/>'),
  copy: ntSvg('<rect x="8" y="8" width="11" height="12" rx="2"/><path d="M5 16V6a2 2 0 0 1 2-2h8"/>'),
  lane: ntSvg('<path d="M4 5h8l8 8-7 7-9-9zM8.5 9.5h.01"/>'),
  mail: ntSvg('<rect x="3" y="6" width="18" height="13" rx="2"/><path d="m4 8 8 6 8-6"/>'),
  send: ntSvg('<path d="M5 12h13M13 6l6 6-6 6"/>'),
  photos: ntSvg('<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>'),
  keep: ntSvg('<path d="M7 4h10v16l-5-4-5 4z"/>'),
  finder: ntSvg('<path d="M4 7h6l2 2h8v10H4z"/>'),
  del: ntSvg('<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>'),
  back: ntSvg('<path d="M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10h-2"/>'),
};
// A sheet row: an icon and its words. The words sit in their own span so "Copied" can replace them and keep the icon.
const ntRowHtml = (attrs, icon, words, cls) => `<button type="button"${cls ? ` class="${cls}"` : ""} ${attrs}>${icon}<span class="nt-row-t">${esc(words)}</span></button>`;

// The host (#nt-sheet: inside the Mac's panel, over the whole screen on the phone). One sheet at a time, whoever owns it.
function ntSheetPut(owner, html) {
  const el = ntEl("nt-sheet");
  if (!el) return;
  const fresh = el.dataset.key !== owner + html;
  if (fresh) { el.dataset.key = owner + html; el.innerHTML = html; }
  el.dataset.owner = owner; el.hidden = false;
  return fresh;
}
function ntSheetOff(owner) {
  const el = ntEl("nt-sheet");
  if (!el || (owner && el.dataset.owner && el.dataset.owner !== owner)) return;
  el.hidden = true; el.innerHTML = ""; el.dataset.key = ""; delete el.dataset.owner;
}
// phone.js's Back and Escape: is any sheet up, and take it down (a note's or a screenshot's).
function ntSheetUp() { const el = ntEl("nt-sheet"); return !!(el && el.dataset.owner && !el.hidden); }
function ntSheetDown() {
  const was = nt.sheet;
  nt.sheet = null; nt.pop = null;
  if (was && nt.whenFor === was) nt.whenFor = null;
  if (was && nt.forFor === was) nt.forFor = null;
  if (typeof shSheetShut === "function") shSheetShut();
  ntSheetOff();
  if (was) ntDraw();
}
function ntSheetOpen(id, at) {
  if (typeof shSheetShut === "function") shSheetShut();
  nt.sheet = id; nt.pop = at || null; nt.whenFor = null; nt.forFor = null;
  nt.sheetOld = !!(ntFind(id) || {}).closed;
}

// The Mac: the sheet is a small menu BESIDE its card (the user's 1:38 PM CST 2026-12-01 ask: the bottom sheet covered
// the screenshots, far from where he was). Same host, same rows; class nt-pop on the host. at: the pointer of a
// right-click ({ x, y }), else the card's ⋯ (found by `more`, a selector). Flipped up when there is no room below;
// placed again on every draw. shots.js places a screenshot's the same way.
function ntPopPlace(at, more) {
  const host = ntEl("nt-sheet");
  if (!host || !host.classList) return;
  host.classList.toggle("nt-pop", !ntPhone());
  if (ntPhone() || !host.querySelector) return;
  const box = host.querySelector(".nt-sheet-in"), btn = at ? null : document.querySelector(more);
  if (!box || (!at && !btn)) return;
  const p = host.getBoundingClientRect(), r = at ? { top: at.y, bottom: at.y, right: at.x + box.offsetWidth } : btn.getBoundingClientRect();
  const h = box.offsetHeight, w = box.offsetWidth;
  let top = r.bottom - p.top + 4;
  if (top + h > p.height - 8) top = Math.max(8, r.top - p.top - h - 4);
  box.style.top = top + "px";
  box.style.left = Math.max(8, Math.min(p.width - w - 8, r.right - p.left - w)) + "px";
}

// A note's tools: who wrote it down and when, "Send to" with the lane letters (ONE tap sends; the lane it is set for is
// lit), then Change due date, Set lane only (the tag without a send), Copy and Open the email. Delete sits alone, in
// red. The phone's sheet leads with the note's words; the Mac's menu sits beside them, so it leaves them out.
function ntSheetHtml(i) {
  const id = esc(i.id), off = nt.busy === i.id ? " disabled" : "", due = CRNotes.isDue(i, nt.today);
  const facts = CRNotes.factRows(i).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
  return `<div class="nt-veil" data-nt="sheet-x"></div><div class="nt-sheet-in" role="dialog" aria-modal="true" aria-label="Note">` +
    `<button type="button" class="nt-grab" data-nt="sheet-x" aria-label="Close"></button>` +
    (ntPhone() || facts ? `<div class="nt-sheet-head">${ntPhone() ? `<div class="nt-txt">${esc(i.text)}</div>` : ""}${facts ? `<dl class="nt-facts">${facts}</dl>` : ""}</div>` : "") +
    `<input type="text" class="nt-msg" data-nt-msg="${id}" maxlength="2000" placeholder="Add a message (optional)" aria-label="Add a message"${off}>` +
    `<div class="nt-sheet-lab">Send to</div>` +
    ntLanesHtml("nt-send", (a) => `data-nt="to" data-id="${id}" data-key="${esc(a.key)}" title="${esc(a.name)}"`, i.for, off) +
    ntErrHtml(i.id) +
    `<div class="nt-rows">` +
    ntRowHtml(`data-nt="when" data-id="${id}"${nt.whenFor === i.id ? ' aria-expanded="true"' : ""}`, NT_ICON.day, i.when ? "Change due date" : "Add due date") +
    ntRowHtml(`data-nt="for" data-id="${id}"${nt.forFor === i.id ? ' aria-expanded="true"' : ""}`, NT_ICON.lane, `Set ${ntWords().one} only`) +
    ntRowHtml(`data-nt="copy" data-id="${id}"`, NT_ICON.copy, "Copy") +
    (i.thread ? ntRowHtml(`data-nt="mail" data-id="${id}"`, NT_ICON.mail, "Open the email") : "") +
    "</div>" + ntDaysHtml(i) + ntForHtml(i) +
    `<div class="nt-rows">${ntRowHtml(`data-nt="gone" data-id="${id}"${off}`, NT_ICON.del, "Delete", "nt-red")}</div>` +
    `<div class="nt-meta nt-added">${esc(CRNotes.addedLine(i, nt.today))}${i.when ? ` · <span${due ? ' class="nt-due"' : ""}>${esc(CRNotes.dueLabel(i.when, nt.today))}</span>` : ""}</div></div>`;
}

// A finished note's sheet (History): its words and facts, who wrote it down, what became of it ("Sent to E · 3:10 PM",
// and his word back), then Put back, Copy and Open the email. Remove sits alone, in red.
function ntOldSheetHtml(i) {
  const id = esc(i.id);
  const said = [CRNotes.closedLabel(i), ntWhen(i.closed.at)].filter(Boolean).join(" · ");
  return `<div class="nt-veil" data-nt="sheet-x"></div><div class="nt-sheet-in" role="dialog" aria-modal="true" aria-label="Finished note">` +
    `<button type="button" class="nt-grab" data-nt="sheet-x" aria-label="Close"></button>` +
    `<div class="nt-sheet-head">${ntPhone() ? `<div class="nt-txt">${esc(i.text)}</div>` : ""}${ntFactsHtml(i)}` +
    `<div class="nt-meta">${esc(CRNotes.addedLine(i, nt.today))}</div><div class="nt-meta">${esc(said)}</div>` +
    (i.closed.word ? `<div class="nt-meta">You said: ${esc(i.closed.word)}</div>` : "") + "</div>" +
    ntErrHtml(i.id) +
    `<div class="nt-rows">` +
    ntRowHtml(`data-nt="back" data-id="${id}"`, NT_ICON.back, "Put back") +
    ntRowHtml(`data-nt="copy" data-id="${id}"`, NT_ICON.copy, "Copy") +
    (i.thread ? ntRowHtml(`data-nt="mail" data-id="${id}"`, NT_ICON.mail, "Open the email") : "") +
    "</div>" +
    `<div class="nt-rows">${ntRowHtml(`data-nt="del" data-id="${id}"`, NT_ICON.del, "Remove", "nt-red")}</div></div>`;
}

// After every list draw: the sheet follows its note, and goes when the note left the part of the list it was opened
// in (an open note ticked or sent; a finished one put back or removed; History folded).
function ntSheetDraw() {
  if (!nt.sheet) return;
  const from = nt.view && (nt.sheetOld ? (nt.showOld ? nt.view.history : []) : nt.view.mine);
  const i = from && from.find((x) => x.id === nt.sheet);
  if (!i) { nt.sheet = null; nt.pop = null; ntSheetOff("nt"); return; }
  const host = ntEl("nt-sheet"), at = document.activeElement, typing = !!(at && at.dataset && at.dataset.ntMsg === i.id);
  if (ntSheetPut("nt", nt.sheetOld ? ntOldSheetHtml(i) : ntSheetHtml(i))) {   // his message lives in nt.msg, never in the html
    const box = host && host.querySelector && host.querySelector("[data-nt-msg]");
    if (box) { box.value = nt.msg[i.id] || ""; if (typing) box.focus({ preventScroll: true }); }
  }
  ntPopPlace(nt.pop, `#nt-list [data-nt="sheet"][data-id="${i.id}"]`);
}

// ---------- type in place (SPEC "Notes" › Type in place; the user's 1:38 PM and 1:49 PM CST 2026-12-01) ----------
// nt.edit = { id, text, saved }: the note he is in, its words as typed, and the words the store last kept. Set when a
// box takes focus; kept after he leaves only while a save is in flight or was refused (his words stay in the box).

// A box's words: innerText, minus the one line break a contenteditable keeps at its end.
const ntBoxText = (box) => String(box.innerText ?? box.textContent ?? "").replace(/ /g, " ").replace(/\n$/, "");

// After every draw: each box gets its note's words (the one he is in keeps what he typed). rebuilt: the html was just
// replaced, so even his own box is empty and must be filled.
function ntFill(list, rebuilt) {
  if (!list.querySelectorAll) return;
  const a = document.activeElement;
  for (const box of list.querySelectorAll("[data-nt-txt]")) {
    const id = box.dataset.ntTxt, mine = nt.edit && nt.edit.id === id, i = ntFind(id);
    box.classList.toggle("nt-blank", !!mine && !nt.edit.text.trim());
    if (mine && !rebuilt) continue;
    const want = mine ? nt.edit.text : i ? i.text : "";
    if (box.textContent !== want && (rebuilt || box !== a)) box.textContent = want;   // a rebuilt box is empty: always filled
  }
}

// His caret, as character offsets into the box he is in: a rebuild (a lane's jot landed, a refusal showed) replaces
// the box, and CRHold.keepFocus puts back focus only. null when he is in no note.
function ntCaretSave(list) {
  const a = document.activeElement, s = typeof window.getSelection === "function" ? window.getSelection() : null;
  if (!a || !a.dataset || !a.dataset.ntTxt || !list.contains || !list.contains(a) || !s || !s.rangeCount) return null;
  const at = (node, off) => { try { const r = document.createRange(); r.selectNodeContents(a); r.setEnd(node, off); return r.toString().length; } catch { return 0; } };
  return { id: a.dataset.ntTxt, from: at(s.anchorNode, s.anchorOffset), to: at(s.focusNode, s.focusOffset) };
}
function ntCaretPut(list, c) {
  const box = [...list.querySelectorAll("[data-nt-txt]")].find((b) => b.dataset.ntTxt === c.id);
  if (!box) return;
  try {
    if (document.activeElement !== box) box.focus({ preventScroll: true });
    const node = box.firstChild || box, len = node === box ? 0 : node.textContent.length;
    window.getSelection().setBaseAndExtent(node, Math.min(c.from, len), node, Math.min(c.to, len));
  } catch { /* best effort */ }
}

// One save at a time, in order: a slow save never lands after a newer one. → true when the store holds his words.
function ntEditSave(e) {
  clearTimeout(nt.saveT); nt.saveT = 0;
  nt.saving = nt.saving.then(async () => {
    const text = e.text.trim();
    if (!text || text === e.saved) return true;
    let r = null;
    try { r = await window.cr.noteEdit(e.id, text); } catch { r = null; }
    if (r && r.ok) { e.saved = text; if (nt.err[e.id]) { delete nt.err[e.id]; ntDraw(); } return true; }
    nt.err[e.id] = ntWhy(r); ntDraw();
    return false;
  });
  return nt.saving;
}

// He clicked or tabbed into a note's words.
function ntEditStart(box) {
  const id = box.dataset.ntTxt, i = ntFind(id);
  if (!i || (nt.edit && nt.edit.id === id)) return;
  if (nt.edit) delete nt.err[nt.edit.id];
  nt.edit = { id, text: i.text, saved: i.text };
}

// Each key: the words are read, a blank note says what the next Delete does, and the save waits 600 ms for a pause.
function ntEditInput(box) {
  const e = nt.edit;
  if (!e || e.id !== box.dataset.ntTxt) return;
  e.text = ntBoxText(box);
  const blank = !e.text.trim();
  if (blank && box.textContent) box.textContent = "";   // a leftover line break would hide the hint
  box.classList.toggle("nt-blank", blank);
  clearTimeout(nt.saveT); nt.saveT = 0;
  if (!blank) nt.saveT = setTimeout(() => ntEditSave(e), 600);
}

// He left the note. Blank: it is deleted (an Undo line takes its place). Changed: saved; a refusal keeps his words in
// the box with the reason under it. The window losing focus is not leaving: the box is still the active element.
function ntEditLeave(box) {
  const e = nt.edit, id = box.dataset.ntTxt;
  if (nt.redraw || !e || e.id !== id) return;
  const still = document.activeElement === box;
  if (!e.text.trim()) { if (!still) { nt.edit = null; ntGo(id, "Note deleted"); } return; }
  const i = ntFind(id);
  if (i && !still) i.text = e.text.trim();   // the list shows his words while the save is on its way
  ntEditSave(e).then((ok) => { if (ok && !still && nt.edit === e && document.activeElement !== box) { nt.edit = null; ntDraw(); } });
}

// The panel is going: what he typed is saved first.
function ntEditEnd() {
  const e = nt.edit;
  if (!e) return;
  nt.edit = null;
  if (e.text.trim()) ntEditSave(e);
}

// A note leaves the list by his hand: deleted (gone, never in History) or ticked (History). Either way an Undo line
// sits where it was for 8 seconds; Undo is Put back.
async function ntGo(id, word) {
  const mine = (nt.view && nt.view.mine) || [], at = mine.findIndex((x) => x.id === id);
  const before = at >= 0 && mine[at + 1] ? mine[at + 1].id : "";
  if (nt.edit && nt.edit.id === id) { clearTimeout(nt.saveT); nt.saveT = 0; nt.edit = null; }
  delete nt.err[id];
  let r = null;
  try { r = await (word === "Finished" ? window.cr.noteTick(id) : window.cr.noteDelete(id)); } catch { r = null; }
  if (r && r.ok) { nt.gone.push({ id, word, before, until: Date.now() + NT_GONE_MS }); setTimeout(ntDraw, NT_GONE_MS + 50); }
  else nt.err[id] = ntWhy(r);
  await ntLoad();
}
function ntUndo(id) {
  const g = id ? nt.gone.find((x) => x.id === id) : nt.gone[nt.gone.length - 1];
  if (!g) return;
  nt.gone = nt.gone.filter((x) => x !== g);
  ntDo(g.id, () => window.cr.notePutBack(g.id));
}

const ntErrHtml = (id) => (nt.err[id] ? `<div class="nt-err" role="alert">${esc(nt.err[id])}</div>` : "");

function ntListHtml() {
  const v = nt.view;
  if (!v) return "";
  const laneCount = v.lanes.reduce((n, g) => n + g.items.length, 0);
  const laneDue = v.lanes.reduce((n, g) => n + g.items.filter((i) => CRNotes.isDue(i, nt.today)).length, 0);   // the fold may be shut
  let h = "";
  if (laneCount) {
    h += `<button type="button" class="nt-fold" data-nt="lanes" aria-expanded="${nt.showLanes}">${nt.showLanes ? "▾" : "▸"} From ${esc(ntWords().many)} <span class="nt-n">${laneCount}${laneDue ? ` · ${laneDue} due` : ""}</span></button>`;
    if (nt.showLanes) for (const g of v.lanes) h += g.items.map(ntSlipHtml).join("");
  }
  const now = Date.now(), ids = new Set(v.mine.map((i) => i.id));
  nt.gone = nt.gone.filter((g) => g.until > now && !ids.has(g.id));
  const goneAt = (id) => nt.gone.filter((g) => (ids.has(g.before) ? g.before : "") === id).map(ntGoneHtml).join("");
  // "Yours" only when lane notes sit above it: alone, the Notes header already says whose they are (his 12-08).
  h += (laneCount ? `<div class="nt-lab">Yours</div>` : "") + v.mine.map((i) => goneAt(i.id) + ntSlipHtml(i)).join("") + goneAt("") +
    (v.mine.length || nt.gone.length ? "" : `<div class="nt-empty">Nothing jotted.</div>`);
  if (v.history.length) {
    h += `<div class="nt-lab"><button type="button" data-nt="old" aria-expanded="${nt.showOld}">${nt.showOld ? "▾" : "▸"} Done · ${v.history.length}</button>${nt.showOld ? '<span class="nt-keep">kept 30 days</span>' : ""}</div>`;
    if (nt.showOld) h += v.history.map(ntSlipHtml).join("");
  }
  return h;
}

function ntDraw() {
  const list = ntEl("nt-list"), err = ntEl("nt-cap-err");
  if (!list) return;
  nt.today = CRNotes.dayOf(Date.now());
  const html = ntListHtml();
  if (list.dataset.key !== html) {   // a rebuild under the user's pointer would eat the click
    // Text the user is selecting in a slip stays selected: the rebuild waits until it clears (CRHold, util.js).
    if (CRHold.busy(list)) CRHold.later("notes", list, ntDraw);
    else {
      const caret = ntCaretSave(list);
      nt.redraw = true;   // the box he is in is replaced: that is not him leaving it
      try {
        CRHold.keepFocus(list, () => {
          list.dataset.key = html; list.innerHTML = html;
          if (list.querySelectorAll) for (const el of list.querySelectorAll("[data-nt-word]")) el.value = nt.word[el.dataset.ntWord] || "";
        });
        ntFill(list, true);
        if (caret) ntCaretPut(list, caret);
      } finally { nt.redraw = false; }
    }
  }
  ntFill(list, false);
  if (err) { err.textContent = nt.capErr; err.hidden = !nt.capErr; }
  ntSheetDraw();
}

const ntWhy = (r) => (r && r.error) || "That did not go.";

// One change, then the list again. A refusal shows under its slip.
async function ntDo(id, call) {
  delete nt.err[id];
  let r = null;
  try { r = await call(); } catch { r = null; }
  if (!r || !r.ok) nt.err[id] = ntWhy(r);
  await ntLoad();
  return !!(r && r.ok);
}

async function ntAdd(box) {
  const text = box.value;
  if (!text.trim()) return;
  let r = null;
  try { r = await window.cr.noteAdd(text); } catch { r = null; }
  if (r && r.ok) { nt.capErr = ""; if (box.value === text) { box.value = ""; box.style.height = ""; } }
  else nt.capErr = ntWhy(r);
  await ntLoad();
}

// Send to SENDS: a tap on a letter in the sheet is the send. The note leaves the list only when it went; a refusal
// stays in the sheet and under the note.
async function ntSend(id, key) {
  if (nt.busy) return;
  nt.busy = id; ntDraw();
  const ok = await ntDo(id, () => window.cr.noteSend(id, key, nt.sheet === id ? nt.msg[id] || "" : ""));
  nt.busy = null;
  if (ok) delete nt.msg[id];
  if (ok && nt.sheet === id) { nt.sheet = null; ntSheetOff("nt"); }
  ntDraw();
}

// The user's day on a note ("" = no day). The row closes only when the day was kept.
async function ntDay(id, day) {
  if (nt.busy) return;
  nt.busy = id; ntDraw();
  const ok = await ntDo(id, () => window.cr.noteWhen(id, day));
  nt.busy = null;
  if (ok && nt.whenFor === id) nt.whenFor = null;
  ntDraw();
}

// The user's lane on a note (key "" = no lane). The row closes only when it was kept.
async function ntFor(id, key) {
  if (nt.busy) return;
  nt.busy = id; ntDraw();
  const ok = await ntDo(id, () => window.cr.noteFor(id, key));
  nt.busy = null;
  if (ok && nt.forFor === id) nt.forFor = null;
  ntDraw();
}

// The user's Done on a lane's item: it leaves the list only when the lane got it.
async function ntDone(id) {
  if (nt.busy) return;
  if (nt.wordOpen[id] && !(nt.word[id] || "").trim()) { ntEl("nt-list")?.querySelector?.(`[data-nt-word="${id}"]`)?.focus({ preventScroll: true }); return; }   // Send with nothing typed sends nothing
  nt.busy = id; ntDraw();
  const ok = await ntDo(id, () => window.cr.noteDone(id, nt.wordOpen[id] ? nt.word[id] || "" : ""));
  nt.busy = null;
  if (ok) { delete nt.word[id]; delete nt.wordOpen[id]; }
  ntDraw();
}

document.addEventListener("click", (e) => {
  if (e.target.closest?.("#nt-toggle")) { e.stopPropagation(); ntIcon("notes"); return; }
  if (e.target.closest?.("#sh-toggle")) { e.stopPropagation(); ntIcon("shots"); return; }
  const b = e.target.closest?.("#notes [data-nt], #nt-sheet [data-nt]");
  if (!b) return;
  e.stopPropagation();
  const a = b.dataset.nt, id = b.dataset.id || "";
  if (a === "old") nt.showOld = !nt.showOld;
  else if (a === "lanes") nt.showLanes = !nt.showLanes;
  else if (a === "more") nt.more[id] = !nt.more[id];
  else if (a === "sheet-x") { ntSheetDown(); return; }
  else if (a === "sheet") {
    if (nt.sheet === id) { ntSheetDown(); return; }
    ntSheetOpen(id);
  }
  else if (a === "gone") { ntGo(id, "Note deleted"); return; }
  else if (a === "undo") { ntUndo(id); return; }
  else if (a === "when") { nt.whenFor = nt.whenFor === id ? null : id; delete nt.err[id]; }
  else if (a === "for") { nt.forFor = nt.forFor === id ? null : id; delete nt.err[id]; }
  else if (a === "for-to") { ntFor(id, b.dataset.key || ""); return; }
  else if (a === "day") { ntDay(id, b.dataset.day || ""); return; }
  else if (a === "tick") { ntGo(id, "Finished"); return; }
  else if (a === "back") { ntDo(id, () => window.cr.notePutBack(id)); return; }
  else if (a === "del") { ntDo(id, () => window.cr.noteRemove(id)); return; }
  else if (a === "to") { ntSend(id, b.dataset.key || ""); return; }
  else if (a === "mail") { ntMail(id); return; }
  else if (a === "done") { ntDone(id); return; }
  else if (a === "word") {
    nt.wordOpen[id] = !nt.wordOpen[id]; delete nt.err[id]; ntDraw();
    if (nt.wordOpen[id] && !ntPhone() && /^n\d+$/.test(id)) ntEl("nt-list")?.querySelector?.(`[data-nt-word="${id}"]`)?.focus({ preventScroll: true });
    return;
  }
  else if (a === "copy") {
    const i = ntFind(id);
    const t = (b.querySelector && b.querySelector(".nt-row-t")) || b;   // a sheet row keeps its icon
    if (i) { window.cr.copy(CRNotes.plain(i)); t.textContent = "Copied"; setTimeout(() => { if (t.isConnected) t.textContent = "Copy"; }, 1200); }
    return;
  }
  ntDraw();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && ntSheetUp()) { e.preventDefault(); e.stopPropagation(); ntSheetDown(); return; }
  const wid = e.target.dataset && e.target.dataset.ntWord;
  if (wid && e.key === "Enter" && !e.isComposing) { e.preventDefault(); ntDone(wid); return; }
  // Return in the menu's message box only moves to who gets it (the lit agent, else the first): a tap or Return there sends.
  if (e.target.dataset && e.target.dataset.ntMsg && e.key === "Enter" && !e.isComposing) {
    e.preventDefault();
    if (ntPhone()) e.target.blur(); else { const h = ntEl("nt-sheet"); (h.querySelector('.nt-send [aria-pressed="true"]') || h.querySelector(".nt-send button"))?.focus({ preventScroll: true }); }
    return;
  }
  // In a note's words (SPEC "Notes" › Type in place): on the Mac Return and Escape leave it (the words are kept) and
  // Shift+Return is a new line; on the phone Return is a new line. Tab and Shift+Tab go to the next and previous note.
  // Backspace or Delete in a note already emptied deletes it at once.
  const tid = e.target.dataset && e.target.dataset.ntTxt;
  if (tid) {
    if (e.isComposing) return;
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    if (!ntPhone() && plain && (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey))) { e.preventDefault(); e.stopPropagation(); e.target.blur(); }
    else if (e.key === "Tab" && plain) {
      const all = [...(ntEl("nt-list")?.querySelectorAll?.("[data-nt-txt]") || [])], to = all[all.indexOf(e.target) + (e.shiftKey ? -1 : 1)];
      if (to) { e.preventDefault(); to.focus(); }
    }
    else if ((e.key === "Backspace" || e.key === "Delete") && nt.edit && nt.edit.id === tid && !nt.edit.text.trim()) { e.preventDefault(); ntGo(tid, "Note deleted"); }
    return;
  }
  // ⌘Z outside any field, the panel open: the newest Undo line. Inside a note or a box it stays the typing undo.
  if (e.key && e.key.toLowerCase() === "z" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && nt.open && nt.gone.some((g) => g.until > Date.now()) &&
    !e.target.closest?.("input, textarea, [contenteditable]")) { e.preventDefault(); e.stopPropagation(); ntUndo(); return; }
  if (e.target.id !== "nt-box" || e.isComposing) return;
  if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); ntAdd(e.target); }
});

document.addEventListener("input", (e) => {
  const wid = e.target.dataset && e.target.dataset.ntWord;
  if (wid) { nt.word[wid] = e.target.value; return; }
  if (e.target.dataset && e.target.dataset.ntMsg) { nt.msg[e.target.dataset.ntMsg] = e.target.value; return; }
  if (e.target.dataset && e.target.dataset.ntTxt) { ntEditInput(e.target); return; }
  if (e.target.id !== "nt-box") return;
  const el = e.target;
  el.style.height = ""; el.style.height = Math.min(el.scrollHeight + 2, 140) + "px";
  if (nt.capErr) { nt.capErr = ""; ntDraw(); }
});

document.addEventListener("focusin", (e) => { if (e.target.dataset && e.target.dataset.ntTxt) ntEditStart(e.target); });
document.addEventListener("focusout", (e) => { if (e.target.dataset && e.target.dataset.ntTxt) ntEditLeave(e.target); });

// The Mac's menu beside a card: a press anywhere else shuts it (the ⋯ buttons toggle their own), a right-click on a
// card opens it at the pointer (never inside the words he is typing in), and it shuts when the list scrolls under it.
document.addEventListener("mousedown", (e) => {
  if (ntPhone() || !ntSheetUp() || e.target.closest?.("#nt-sheet .nt-sheet-in, .nt-more, .sh-more")) return;
  ntSheetDown();
}, true);
document.addEventListener("contextmenu", (e) => {
  const slip = ntPhone() ? null : e.target.closest?.("#nt-list [data-nt-slip]");
  if (!slip) return;
  const box = e.target.closest("[data-nt-txt]");
  if (box && box === document.activeElement) return;
  e.preventDefault();
  ntSheetOpen(slip.dataset.ntSlip, { x: e.clientX, y: e.clientY });
  ntDraw();
});
document.addEventListener("scroll", (e) => { if (!ntPhone() && nt.sheet && e.target === ntEl("nt-list")) ntSheetDown(); }, true);

// "Another day": the date box. An emptied box changes nothing ("No day" is its own button).
document.addEventListener("change", (e) => {
  const id = e.target.dataset && e.target.dataset.ntDate;
  if (id && e.target.value) ntDay(id, e.target.value);
});

// History's times ("2:41 PM", "Yesterday") and the days ("Tomorrow" → "Today") stay right without an event. A new day
// reads the list again: the notes whose day has come move to the top.
setInterval(() => {
  if (!nt.open) return;
  if (nt.today && CRNotes.dayOf(Date.now()) !== nt.today) ntLoad(); else ntDraw();
}, 60000);
