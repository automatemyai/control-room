"use strict";
// Find (SPEC "Find"; ruled 11:39 PM CST 2026-11-26): ONE box for a lane, a message or an action, the same on
// both doors. ⌘K, ⌘⇧F or the magnifier opens it. Nothing typed: Actions (Broadcast, Screenshots, Settings) then Lanes
// (⌘1–9). Typed: Lanes, then the matching Actions, then Messages (every lane's loaded chat in main,
// window.cr.searchChats, lib/search.js; two characters or more). Messages come last because they arrive a moment
// later, so the row under the cursor never moves. A message opens its chat scrolled to it, briefly marked. Reading
// only: nothing here sends anything.

const fd = { el: null, q: "", sel: 0, items: [], groups: [], hits: null, hitsFor: "", n: 0, timer: 0, last: "" };

const FD_ICON = {
  bc: '<path d="m3 11 15-6v14L3 13z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/><path d="M21 9v6"/>',
  pic: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-8 8"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
};
// Find's word for an agent: config groupNames one / many (app.js's global), else agent / agents.
const fdW = () => CRUi.agentWords(typeof groupNames === "undefined" ? null : groupNames);
const FD_ACTS = [
  { id: "broadcast", get label() { return "Broadcast to several " + fdW().many; }, icon: "bc" },
  { id: "shots", label: "Screenshots", icon: "pic" },
  { id: "settings", label: "Settings", icon: "gear" },
];
const FD_FOOT = [["↵", "open"], ["⌘↵", "open in split"], ["↑↓", "move"], ["⌘1–9", "{one} by position"], ["esc", "close"]];
const FD_WHO = { user: "You", assistant: "", note: "" };

// Where q sits in a label: at a word's start always; anywhere once it is two letters or more. -1 when it does not.
function fdAt(label, q) {
  const s = label.toLowerCase();
  for (let i = 0; i < s.length; i++) if ((i === 0 || /[\s&/-]/.test(s[i - 1])) && s.startsWith(q, i)) return i;
  return q.length >= 2 ? s.indexOf(q) : -1;
}

function fdMark(label, q) {
  const i = q ? fdAt(label, q) : -1;
  if (i < 0) return esc(label);
  return `${esc(label.slice(0, i))}<mark>${esc(label.slice(i, i + q.length))}</mark>${esc(label.slice(i + q.length))}`;
}

function fdBuild() {
  const q = fd.q.trim().toLowerCase();
  const lanes = CRUi.filterAgents(roster, q).map((a) => ({ kind: "lane", a }));
  const acts = FD_ACTS.filter((x) => x.id !== "shots" || (typeof shOn === "function" && shOn())).filter((x) => !q || fdAt(x.label, q) >= 0).map((x) => ({ kind: "act", x }));
  const msgs = [];
  if (q.length >= 2 && fd.hits && fd.hitsFor === q) for (const g of fd.hits.lanes) g.hits.forEach((h) => msgs.push({ kind: "msg", k: g.key, h }));
  fd.groups = q ? [[groupNames.agents, lanes], ["Actions", acts], ["Messages", msgs]] : [["Actions", acts], [groupNames.agents, lanes]];
  fd.items = fd.groups.flatMap(([, list]) => list);
  if (fd.sel >= fd.items.length) fd.sel = Math.max(0, fd.items.length - 1);
}

function fdItemHtml(it, i, q, order) {
  const on = i === fd.sel ? " sel" : "", aria = i === fd.sel ? ' aria-selected="true"' : "";
  if (it.kind === "lane") {
    const a = it.a, n = order.indexOf(a.key) + 1, r = rec(a.key);
    return `<button type="button" class="sw-item ${lookOf(a.key)}${on}" data-fd="${i}" role="option"${aria}>
      <span class="dot"></span><span class="mono">${esc(a.letter || "")}</span><b>${esc(a.name)}</b>
      <span class="sw-sub">${esc(r.subtitle || "")}</span>${n >= 1 && n <= 9 && !window.CR_PHONE ? `<kbd>⌘${n}</kbd>` : "<span></span>"}</button>`;
  }
  if (it.kind === "act") {
    return `<button type="button" class="sw-item fd-act${on}" data-fd="${i}" role="option"${aria}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${FD_ICON[it.x.icon]}</svg>
      <span>${fdMark(it.x.label, q)}</span></button>`;
  }
  const a = byKey[it.k] || { name: it.k }, h = it.h;
  const meta = [FD_WHO[h.kind] ? `<b>${FD_WHO[h.kind]}</b>` : "", a.letter ? esc(a.name) : "", h.ts ? esc(centralTime(h.ts)) : ""].filter(Boolean).join(" · ");
  return `<button type="button" class="sw-item fd-msg${on}" data-fd="${i}" role="option"${aria}>
    <span class="mono">${esc(a.letter || String(a.name).slice(0, 1))}</span>
    <span class="fd-body"><span class="srch-meta">${meta}</span>
    <span class="srch-snip">${esc(h.before)}<mark>${esc(h.match)}</mark>${esc(h.after)}</span></span></button>`;
}

function fdDraw() {
  const list = fd.el?.querySelector("[data-fd-list]");
  if (!list) return;
  fdBuild();
  const q = fd.q.trim().toLowerCase(), order = CRUi.sidebarOrder(roster).map((a) => a.key);
  let i = 0, html = "";
  for (const [name, items] of fd.groups) {
    let body = items.map((it) => fdItemHtml(it, i++, q, order)).join("");
    if (name === "Messages" && q.length >= 2) {
      if (fd.hitsFor !== q) body = `<div class="sw-none">Searching every chat…</div>`;
      else if (!fd.hits) body = `<div class="sw-none">The Mac is not answering.</div>`;
    }
    if (body) html += `<div class="fd-g">${esc(name)}</div>${body}`;
  }
  list.innerHTML = html || `<div class="sw-none">Nothing matches “${esc(fd.q.trim())}”.</div>`;
  list.querySelector(".sel")?.scrollIntoView({ block: "nearest" });
}

async function fdSearch(q) {
  const n = ++fd.n;
  let r = null;
  try { r = await window.cr.searchChats(q); } catch (e) { r = null; }
  if (n !== fd.n || !fd.el) return; // a newer search went out
  fd.hits = r; fd.hitsFor = q.toLowerCase();
  fdDraw();
}

function fdQuery(v) {
  fd.q = v; fd.sel = 0;
  const q = v.trim();
  clearTimeout(fd.timer);
  if (q.length >= 2) fd.timer = setTimeout(() => fdSearch(q), 180);
  fdDraw();
}

// ⌘⇧F keeps the last words (a message search is often run again); ⌘K and the magnifier start empty.
function openFind(keep = false) {
  if (fd.el) { fd.el.querySelector("[data-fd-q]").focus(); return; }
  closeMenu();
  if (typeof bc !== "undefined" && bc.open) closeBc();
  const el = document.createElement("div");
  el.className = "sw-wrap fd-wrap"; el.id = "fd";
  el.innerHTML = `<div class="sw" role="dialog" aria-label="Find">
    <input class="sw-q" data-fd-q type="search" placeholder="Find ${esc(fdW().a)}, message or action…" aria-label="Find ${esc(fdW().a)}, message or action" enterkeyhint="go" autocomplete="off" spellcheck="false">
    <div class="sw-list" data-fd-list role="listbox"></div>
    ${window.CR_PHONE ? "" : `<div class="sw-foot">${FD_FOOT.map(([k, t]) => `<span><kbd>${k}</kbd>${esc(t.replace("{one}", fdW().one))}</span>`).join("")}</div>`}</div>`;
  document.body.appendChild(el);
  fd.el = el;
  const q = el.querySelector("[data-fd-q]");
  q.value = keep ? fd.last : "";
  fdQuery(q.value);
  if (keep) q.select();
  if (typeof Motion !== "undefined") Motion.play(el.querySelector(".sw"), [{ opacity: 0, transform: "translateY(-6px) scale(.985)" }, { opacity: 1, transform: "none" }], { dur: 150 });
  q.focus({ preventScroll: true });
}

function closeFind(refocus = true) {
  if (!fd.el) return;
  fd.last = fd.q;
  fd.el.remove(); fd.el = null; clearTimeout(fd.timer); fd.n++;
  if (refocus && !window.CR_PHONE && typeof focusComposer === "function" && focusedId) focusComposer(focusedId);
}

function toggleFind() { fd.el ? closeFind() : openFind(); }

function fdAct(id) {
  if (id === "broadcast") { openBc(); return; }
  if (id === "settings") { const b = document.getElementById("settings"); if (b) showSettingsMenu(b); return; }
  if (id === "shots" && typeof shOn === "function" && shOn()) {
    if (window.CR_PHONE) { if (typeof showNotes === "function") showNotes(false); }
    else if (!nt.open) ntToggle();
    shTab("shots");   // the phone: its Screenshots tab; the Mac: the sidebar's lower part, focus on its first tile
  }
}

function fdGo(i, split) {
  const it = fd.items[i];
  if (!it) return;
  closeFind(false);
  if (it.kind === "lane") {
    if (split && !window.CR_PHONE) openSplit(it.a.key); else openHere(it.a.key);
    if (!window.CR_PHONE && typeof focusComposer === "function") focusComposer(it.a.key);
  } else if (it.kind === "act") fdAct(it.x.id);
  else revealHit(it.k, it.h);
}

// Opens the chat and scrolls to the hit's message: loads older pages first on the phone (crLoadUntil), draws enough
// blocks to include it, then centers it. A hit no longer loaded says so in the chat's composer note.
const srch = { flash: null };
async function revealHit(k, hit) {
  openHere(k);
  for (let i = 0; i < 40 && !items[k]; i++) await new Promise((r) => setTimeout(r, 100)); // the chat's first load
  if (!items[k]) return;
  if (window.crLoadUntil && hit.seq !== null) await window.crLoadUntil(k, hit.seq);
  const blocks = CRFold.fold(items[k], { working: rec(k).status === "working", subagents: rec(k).subagents || [], pending: [...pendingFor(k), ...heldFor(k)] });
  const keys = CRUi.blockKeys(blocks);
  const i = hit.id ? blocks.findIndex((b) => b.id === hit.id) : -1;
  if (i < 0) { say(k, "That message is no longer in the loaded part of this chat."); return; }
  shownBlocks[k] = Math.max(shownBlocks[k] || CRUi.LOG_PAGE, blocks.length - i + 8);
  pinned[k] = false;
  renderLog(k, { quiet: true });
  const log = logEl(k), b = log && log.querySelector(`[data-bid="${CSS.escape(keys[i])}"]`);
  if (!b) return;
  b.scrollIntoView({ block: "center" });
  lastTop[k] = log.scrollTop; pinned[k] = false; syncJump(k);
  srch.flash = { k, bid: keys[i], until: Date.now() + 2200 };
  markFlash(k);
  setTimeout(() => { srch.flash = null; logEl(k)?.querySelectorAll(".srch-flash").forEach((e) => e.classList.remove("srch-flash")); }, 2200);
}

// The opened message stays marked for its 2 s even when the log is redrawn under it (a page drawn above, a new
// message below): chat.js's renderLog is wrapped by name to put the mark back.
function markFlash(k) {
  const f = srch.flash;
  if (!f || f.k !== k) return;
  if (Date.now() > f.until) { srch.flash = null; return; }
  const b = logEl(k)?.querySelector(`[data-bid="${CSS.escape(f.bid)}"]`);
  if (b && !b.classList.contains("srch-flash")) {
    b.classList.add("srch-flash");
    b.style.animationDelay = `-${2200 - (f.until - Date.now())}ms`;
  }
}
const deskRenderLog = renderLog;
renderLog = function (k, opts) { deskRenderLog(k, opts); markFlash(k); };

document.addEventListener("input", (e) => {
  if (e.target.matches?.("[data-fd-q]")) fdQuery(e.target.value);
});

document.addEventListener("click", (e) => {
  if (e.target.closest?.("[data-find]")) { e.stopPropagation(); window.CR_PHONE ? openFind() : toggleFind(); return; }
  if (!fd.el || !e.target.closest?.("#fd")) return;
  e.stopPropagation(); // the box floats over everything; its clicks are not pane or row clicks
  const item = e.target.closest("[data-fd]");
  if (item) fdGo(Number(item.dataset.fd), e.metaKey);
  else if (!e.target.closest(".sw")) closeFind();
}, true);

document.addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  if (fd.el) {
    if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); closeFind(); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (fd.items.length) { fd.sel = (fd.sel + (e.key === "ArrowDown" ? 1 : -1) + fd.items.length) % fd.items.length; fdDraw(); }
      return;
    }
    if (e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); fdGo(fd.sel, e.metaKey); return; }
  }
  // ⌘⇧F on the Mac opens Find with the last words (no plain-letter key, so typing is never interrupted).
  if (!window.CR_PHONE && e.metaKey && e.shiftKey && !e.altKey && !e.ctrlKey && String(e.key).toLowerCase() === "f") {
    e.preventDefault(); openFind(true);
  }
}, true);

// The pages' own Find and Broadcast buttons are static html: they take the team's word each time a snapshot lands (app.js takeState).
function fdWordLabels() {
  const w = fdW(), set = (sel, text, title) => document.querySelectorAll(sel).forEach((b) => { b.setAttribute("aria-label", text); if (b.hasAttribute("title")) b.setAttribute("title", title || text); });
  set(".findbox[data-find], .round[data-find]", `Find ${w.a}, message or action`, `Find ${w.a}, message or action (⌘K)`);
  set(".bcbtn[data-bc-open], .pfab[data-bc-open]", `Broadcast to several ${w.many}`);
  const tab = (typeof groupNames === "object" && groupNames && groupNames.agents) || "Agents"; // the phone bar's first tab reads the list's own heading
  document.querySelectorAll('[data-ptab="lanes"] span').forEach((x) => { x.textContent = tab; });
}
