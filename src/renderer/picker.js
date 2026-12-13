"use strict";
// The composer's + menu (attach files, a recent screenshot, one of the user's notes, saved prompts, commands) and the slash menu that opens when the
// draft starts with "/". Both only put text in the draft; nothing here sends, except a note's row (Notes' Send to lane).

// Saved prompts from the Broadcast feature, in the order the user named them.
const prompts = () => CRBroadcast.promptsFor(leadKey, holdSends, promptOver);

// Command lists come from main (names and descriptions only); refreshed when a menu opens and older than 10 s.
const cmdCache = {}; // key -> { at, list }
async function commandsFor(k) {
  const c = cmdCache[k];
  if (c && Date.now() - c.at < 10000) return c.list;
  // A linked Mac's chat: the list of the Mac that owns it (main linkCommands; [] while it is away or not yet updated).
  const list = await Promise.resolve().then(() => (typeof isLinked === "function" && isLinked(k) ? window.cr.linkCommands(k) : window.cr.commands(k))).catch(() => []);
  cmdCache[k] = { at: Date.now(), list: Array.isArray(list) ? list : [] };
  return cmdCache[k].list;
}

const taOf = (k) => document.querySelector(`[data-ta="${CSS.escape(k)}"]`);

// ---------- + menu ----------

// A command's name as every list draws it (the slash menu, + › Commands, both doors): the name is the row's primary
// text, its slash a quiet mark in front (ruled 2026-12-12 10:42 AM CST: "the command itself should be more clearly primary").
const cmdName = (name) => `<span class="cmd-s">/</span>${esc(name)}`;
const cmdGroup = (label) => (label ? `<div class="cmd-g" role="presentation">${esc(label)}</div>` : "");

// Above the composer holding the anchor (never over the draft), lined up with the anchor, clamped into the window.
function placeAbove(el, anchor) {
  document.body.appendChild(el);
  const a = anchor.getBoundingClientRect(), top = (anchor.closest(".composer") || anchor).getBoundingClientRect().top;
  const r = el.getBoundingClientRect();
  el.style.left = Math.max(8, Math.min(a.left - 6, innerWidth - r.width - 8)) + "px";
  el.style.top = Math.max(8, top - r.height - 6) + "px";
}

// ---------- what the + menu holds: ONE list for both doors (ruled 2026-11-11 11:02 AM CST) ----------
// The Mac draws it as a popover by the + (showPlusMenu below), the phone as a bottom sheet (phone.js); only the shells
// differ. Rows, words, icons, hints, search and what a pick does live here.
const PLUS_ICON = {
  clip: CRUi.PLUS_ATTACH.icon,
  prompts: CRUi.PLUS_PROMPTS.icon,
  commands: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M14.5 7.5l-5 9"/></svg>',
  shots: CRUi.PLUS_SHOTS.icon,
  notes: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="3.5" width="15" height="17" rx="3"/><path d="M8.5 8.5h7M8.5 12h7M8.5 15.5h4"/></svg>',
};
const PLUS_TITLE = { prompts: "Prompts", commands: "Commands", shots: "Screenshots", notes: "Notes" };
// The lane this composer writes to, when it is one of the roster's: only those can be sent a note. Never a linked
// Mac's (a note's send is this Mac's own: state-api.js noteSend).
const plusLane = (k) => (typeof isLinked === "function" && isLinked(k) ? null : typeof roster !== "undefined" && Array.isArray(roster) ? roster.find((a) => a.key === k) || null : null);
// The first level: [{ attr, icon, label, hint, more }].
function plusRoot(k) {
  const cmds = cmdCache[k] ? cmdCache[k].list.length : null;
  return [
    CRUi.PLUS_ATTACH,
    ...(typeof shOn === "function" && shOn() ? [CRUi.PLUS_SHOTS] : []),   // only while Screenshots is on (shots.js)
    ...(plusLane(k) ? [{ attr: 'data-ps-open="notes"', icon: PLUS_ICON.notes, label: "Notes", hint: "Send one to this " + ((typeof groupNames !== "undefined" && groupNames.one) || "agent"), more: true }] : []),
    { ...CRUi.PLUS_PROMPTS, hint: `${prompts().length} saved messages` },
    { attr: 'data-ps-open="commands"', icon: PLUS_ICON.commands, label: "Commands", hint: cmds === null ? "Loading…" : `${cmds} available`, more: true },
  ];
}
// A second-level list, filtered by q: [{ attr, val, name, desc }], or null while the commands are still loading. A command
// also carries cmd (its bare name, drawn by cmdName) and, unfiltered, group (the heading that starts above it).
function plusItems(view, k, q = "") {
  q = String(q || "").trim();
  if (view === "prompts") {
    const has = (s) => !q || String(s || "").toLowerCase().includes(q.toLowerCase());
    return prompts().filter((m) => has(m.label) || has(m.hint)).map((m) => ({ attr: "data-pm-prompt", val: m.id, name: m.label, desc: m.hint }));
  }
  if (view === "notes") {
    if (!plusNotes.list) return null;
    const a = plusLane(k);
    const items = CRNotes.forComposer(plusNotes.list, a ? a.letter || a.name : "", q, CRNotes.dayOf(Date.now()))
      .map((n) => ({ attr: "data-pm-note", val: n.id, name: n.name, desc: n.desc }));
    if (!q && !items.length) items.none = "No open notes.";
    return items;
  }
  if (!cmdCache[k]) return null;
  const list = q ? CRSlash.filterCommands(cmdCache[k].list, q.replace(/^\//, "")) : cmdCache[k].list;
  const heads = q ? [] : CRSlash.groupHeads(list);
  return list.map((c, i) => ({ attr: "data-pm-cmd", val: c.name, name: "/" + c.name, cmd: c.name, desc: c.description || "", group: heads[i] || "" }));
}
const plusEmpty = (items) => (items === null ? "Loading…" : items.none || "Nothing found.");
// The Notes level (layout rethink, his "Build it all" 5:24 PM CST 2026-11-30): the user's open notes, this lane's own jots
// first (CRNotes.forComposer). A tap SENDS that note to THIS lane exactly as Notes' Send to lane does (state-api.js
// noteSend: the same refusals, History's "Sent to D", and the note leaves only when it went). A lane's own item
// (From lanes) is never listed: it has Done, not Send. Opening the level reads the list again.
const plusNotes = { list: null };
function plusNotesLoad(redraw) {
  Promise.resolve().then(() => window.cr.notes()).then((v) => { plusNotes.list = v && Array.isArray(v.mine) ? v.mine : plusNotes.list || []; }, () => { plusNotes.list = plusNotes.list || []; }).then(redraw);
}
function plusNoteSend(id, k) {
  Promise.resolve().then(() => window.cr.noteSend(id, k)).then((r) => r, () => null).then((r) => {
    if (r && r.ok) { if (plusNotes.list) plusNotes.list = plusNotes.list.filter((i) => i.id !== id); return; }
    if (typeof say === "function") say(k, (r && r.error) || "That note did not go. Try again.");
  });
}
// The Screenshots level (his yes 11:07 PM CST 2026-11-26): the newest few on the folder's top level as thumbnails
// (shots.js shRecent, the Screenshots tab's own list); a tap attaches a copy to THIS composer, never sends.
const PLUS_SHOTS = 8;
function plusShotsHtml() {
  const list = typeof shRecent === "function" ? shRecent(PLUS_SHOTS) : [];
  if (!list.length) return `<div class="pm-none">${typeof sh === "undefined" ? "Not here." : sh.items ? "No screenshots." : esc(sh.failed || "Loading…")}</div>`;
  return `<div class="pm-shots">${list.map((i) => {
    const src = shThumbSrc(i), name = esc(i.name);
    return `<button type="button" class="pm-shot" data-pm-shot="${esc(shId(i))}" role="menuitem" title="Attach ${name}" aria-label="Attach ${name}">` +
      `<span class="pm-pic">${src ? `<img src="${esc(src)}" alt="" draggable="false">` : `<span>${name}</span>`}${i.kind === "video" ? '<span class="sh-play" aria-hidden="true">▶</span>' : ""}</span>` +
      `<span class="pm-when">${esc(CRShots.timeLabel(i.at, Date.now()))}</span></button>`;
  }).join("")}</div>`;
}
// Opening the level reads the folder again (the tab's list may be old); redraw runs when that read is done.
function plusShotsLoad(redraw) { if (typeof shLoad === "function") shLoad().then(redraw, redraw); }
// A pick: attach, a prompt into the draft, a command at its start, a screenshot attached, or a note sent. true when b was one of them.
function plusPick(k, b) {
  if (b.hasAttribute("data-pm-attach")) { pickFiles(k); return true; }
  const p = b.dataset.pmPrompt;
  if (p) { const m = prompts().find((x) => x.id === p); if (m) fillDraft(k, m.text, m.id); return true; }
  const c = b.dataset.pmCmd;
  if (c) { setDraftText(k, CRSlash.insertCommand(draft(k).text, c)); return true; }
  const n = b.dataset.pmNote;
  if (n) { plusNoteSend(n, k); return true; }
  const s = b.dataset.pmShot;
  if (s) {
    shAttach(s, k).then((ok) => {
      if (ok) { syncComposer(k); if (!window.CR_PHONE && typeof focusComposer === "function") focusComposer(k); }
      else if (typeof say === "function") say(k, sh.err[s] || "Couldn't attach that screenshot. Try again.");
    });
    return true;
  }
  return false;
}

function menuButtons() { return menuEl ? [...menuEl.querySelectorAll("button:not(:disabled)")] : []; }

// The Mac's popover (ruled 2026-11-11 10:52 AM CST: "prompts and commands BEHIND a button", "premium"): the three
// rows, and Prompts › / Commands › slide in their own short list with a back row and a filter field. → ← Enter move
// between levels; Esc steps back, then closes.
const PM_NEXT = '<svg class="pm-next" viewBox="0 0 8 13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1.5 1.5 5 5-5 5"/></svg>';
const PM_BACK = '<svg viewBox="0 0 8 13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6.5 1.5-5 5 5 5"/></svg>';

function showPlusMenu(btn, k) {
  closeMenu();
  menuEl = document.createElement("div");
  menuEl.className = "menu plus-menu"; menuEl.setAttribute("role", "menu"); menuEl.dataset.plusFor = k; menuEl.dataset.returnTa = k;
  const el = menuEl;
  let level = "root";
  commandsFor(k).then(() => { if (menuEl !== el) return; if (level === "root") draw("root"); else if (level === "commands") fill(); });
  const fillShots = () => { const box = el.querySelector(".pm-list"); if (box) box.innerHTML = plusShotsHtml(); };
  function draw(to, dir = 0) {
    level = to;
    if (to === "root") {
      el.innerHTML = `<div class="pm-pane">${plusRoot(k).map((r) => `<button class="pm-row" ${r.attr} role="menuitem"><span class="pm-tile">${r.icon}</span>` +
        `<span class="pm-t"><b>${esc(r.label)}</b><span>${esc(r.hint)}</span></span>${r.more ? PM_NEXT : ""}</button>`).join("")}</div>`;
    } else if (to === "shots") {
      el.innerHTML = `<div class="pm-pane"><button class="pm-back" data-pm-back role="menuitem">${PM_BACK}${PLUS_TITLE.shots}</button>` +
        `<div class="pm-list pm-shotlist">${plusShotsHtml()}</div></div>`;
      plusShotsLoad(() => {
        if (menuEl !== el || level !== "shots") return;
        const was = document.activeElement?.dataset?.pmShot;
        fillShots();
        (was && el.querySelector(`[data-pm-shot="${CSS.escape(was)}"]`) || (was ? el.querySelector(".pm-shot") : null))?.focus({ preventScroll: true });
        placeAbove(el, btn);
      });
    } else {
      const t = PLUS_TITLE[to];
      el.innerHTML = `<div class="pm-pane"><button class="pm-back" data-pm-back role="menuitem">${PM_BACK}${t}</button>` +
        `<input class="pm-find" type="text" placeholder="Filter ${t.toLowerCase()}" spellcheck="false" autocomplete="off" aria-label="Filter ${t.toLowerCase()}">` +
        `<div class="pm-list"></div></div>`;
      fill();
      el.querySelector(".pm-find").oninput = fill;
      if (to === "notes") plusNotesLoad(() => { if (menuEl !== el || level !== "notes") return; fill(); placeAbove(el, btn); });
    }
    if (dir) el.firstElementChild.classList.add(dir > 0 ? "pm-in" : "pm-out");
    placeAbove(el, btn);
    if (to === "root") menuButtons()[0]?.focus({ preventScroll: true });
    else (el.querySelector(".pm-find") || el.querySelector(".pm-shot") || el.querySelector(".pm-back"))?.focus({ preventScroll: true });
  }
  function fill() {
    const box = el.querySelector(".pm-list"); if (!box) return;
    const items = plusItems(level, k, el.querySelector(".pm-find")?.value);
    box.innerHTML = (items || []).map((it) => cmdGroup(it.group) + `<button class="pm-item" ${it.attr}="${esc(it.val)}" role="menuitem">${it.cmd ? `<b class="cmd-n">${cmdName(it.cmd)}</b>` : `<b>${esc(it.name)}</b>`}` +
      (it.desc ? `<span>${esc(it.desc)}</span>` : "") + `</button>`).join("") || `<div class="pm-none">${plusEmpty(items)}</div>`;
  }
  draw("root");
  el.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    e.stopPropagation();
    if (b.dataset.psOpen) { draw(b.dataset.psOpen, 1); return; }
    if (b.hasAttribute("data-pm-back")) { draw("root", -1); return; }
    closeMenu();
    plusPick(k, b);
  };
  el.onkeydown = (e) => {
    const inFind = e.target.matches?.(".pm-find");
    if (e.key === "Escape" || (level !== "root" && (e.key === "ArrowLeft" && !inFind || e.key === "Backspace" && inFind && !e.target.value))) {
      e.preventDefault(); e.stopPropagation();
      if (level !== "root") { const from = level; draw("root", -1); el.querySelector(`[data-ps-open="${from}"]`)?.focus({ preventScroll: true }); return; }
      closeMenu(); taOf(k)?.focus({ preventScroll: true }); return;
    }
    if (e.key === "ArrowRight" && document.activeElement?.dataset.psOpen) { e.preventDefault(); draw(document.activeElement.dataset.psOpen, 1); return; }
    // Enter in the filter picks the first row, except a note's: that would SEND it, so Enter only moves to the row.
    if (e.key === "Enter" && inFind) { e.preventDefault(); const first = el.querySelector(".pm-item"); if (level === "notes") first?.focus({ preventScroll: true }); else first?.click(); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    if (inFind && (e.key === "Home" || e.key === "End")) return;
    e.preventDefault();
    const list = menuButtons(), i = list.indexOf(document.activeElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : i < 0 ? (e.key === "ArrowDown" ? 0 : list.length - 1) : (i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length;
    list[next]?.focus({ preventScroll: true });
  };
}

// ---------- slash menu ----------

const slash = { k: null, list: [], sel: 0, q: "" };

function slashEl(k) { return document.querySelector(`[data-slash="${CSS.escape(k)}"]`); }

function drawSlash() {
  const k = slash.k, comp = taOf(k)?.closest(".composer");
  if (!comp) { slash.k = null; return; }
  let el = slashEl(k);
  if (!el) { el = document.createElement("div"); el.className = "slash"; el.dataset.slash = k; el.setAttribute("role", "listbox"); comp.appendChild(el); }
  // Unfiltered, each kind gets its heading; a filtered list is ranked across kinds, so it has none.
  const heads = slash.q ? [] : CRSlash.groupHeads(slash.list);
  el.innerHTML = slash.list.length
    ? slash.list.map((c, i) => cmdGroup(heads[i]) + `<button class="slash-item${i === slash.sel ? " sel" : ""}" data-slash-pick="${esc(c.name)}" role="option" tabindex="-1"${i === slash.sel ? ' aria-selected="true"' : ""}>` +
      `<span class="cmd-n">${cmdName(c.name)}</span>${c.description ? `<span class="cmd-d">${esc(c.description)}</span>` : ""}<kbd class="cmd-k" aria-hidden="true">↵</kbd></button>`).join("")
    : `<div class="pm-none">No command matches.</div>`;
  if (slash.sel === 0) el.scrollTop = 0; // the first row's heading comes back into view
  else el.querySelector(".sel")?.scrollIntoView({ block: "nearest" });
}

async function openSlash(k, q) {
  if (slash.k && slash.k !== k) closeSlash();
  const first = slash.k !== k;
  slash.k = k; slash.q = q;
  const list = await commandsFor(k);
  if (slash.k !== k || slash.q !== q) return; // typed on, or closed, while loading
  slash.list = CRSlash.filterCommands(list, q);
  if (first || slash.sel >= slash.list.length) slash.sel = 0;
  drawSlash();
}

function closeSlash() {
  if (slash.k) slashEl(slash.k)?.remove();
  slash.k = null; slash.list = []; slash.sel = 0; slash.q = "";
}

function pickSlash(name) {
  const k = slash.k;
  closeSlash();
  setDraftText(k, CRSlash.insertCommand(draft(k).text, name));
}

document.addEventListener("input", (e) => {
  const ta = e.target.closest?.("textarea[data-ta]"); if (!ta) return;
  const q = CRSlash.slashQuery(ta.value);
  if (q === null) { if (slash.k === ta.dataset.ta) closeSlash(); return; }
  slash.sel = slash.q === q ? slash.sel : 0;
  openSlash(ta.dataset.ta, q);
});

// Capture phase: runs before the composer's Enter-to-send.
document.addEventListener("keydown", (e) => {
  const ta = e.target.closest?.("textarea[data-ta]");
  if (!ta || ta.dataset.ta !== slash.k || e.isComposing || !slashEl(slash.k)) return;
  if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); closeSlash(); return; }
  if (!slash.list.length) return; // nothing to pick: Enter sends what the user typed
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    slash.sel = (slash.sel + (e.key === "ArrowDown" ? 1 : -1) + slash.list.length) % slash.list.length;
    drawSlash();
    return;
  }
  // The Mac only: the phone's Enter is a new line, so a pick there always fills the draft.
  if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !window.CR_PHONE && CRSlash.sendsAsTyped(slash.q, slash.list[slash.sel])) {
    closeSlash(); return; // the composer's own Enter sends the draft
  }
  if ((e.key === "Enter" && !e.shiftKey && !e.metaKey) || (e.key === "Tab" && !e.shiftKey)) {
    e.preventDefault(); e.stopImmediatePropagation();
    pickSlash(slash.list[slash.sel].name);
  }
}, true);

// mousedown keeps the textarea focused; the click picks.
document.addEventListener("mousedown", (e) => { if (e.target.closest?.("[data-slash-pick]")) e.preventDefault(); }, true);
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-slash-pick]");
  if (b) { e.stopPropagation(); pickSlash(b.dataset.slashPick); return; }
  if (slash.k && !e.target.closest?.(".slash") && e.target !== taOf(slash.k)) closeSlash();
}, true);
document.addEventListener("focusout", (e) => {
  if (e.target.matches?.("textarea[data-ta]") && e.target.dataset.ta === slash.k && !e.relatedTarget?.closest?.(".slash")) closeSlash();
});
