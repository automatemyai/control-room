"use strict";
// The Settings menu (SPEC "Settings menu"), one list of sections for both doors. Each area registers its section here
// (settingsSection); lib/settingsmenu.js decides the groups and their order. The Mac: a centered Settings window over a
// dimmed app (System Settings style): a left nav (who is signed in, a search box, the grouped sections with plain line
// icons and a count pill) and the picked section's page on the right. The phone: a bottom sheet listing one row per
// section (line icon, name, value, chevron), each opening its page inside the same sheet (a Back control in its header;
// a swipe right too). Every section is a page; a row that opens a dialog (Pair phone…, an account screen) draws it
// inside Settings as a screen of that page (smScreen), never as a second window.
// A section: { id, label, html() → "" when it has nothing on this door (the row is then left out), click(e, el) →
// "keep" to stay open (a toggle redraws its own row; el is the page's element), fill(el)? for what needs an await,
// value()? → the row's right-hand text, badge()? → html for a count pill, back()? → true when the header's Back went up a screen inside the page (Robots › one robot) }.

const settingsSections = {};
function settingsSection(sec) { settingsSections[sec.id] = sec; }

// One row shape inside a page: label left (its why as a small line under it on the Mac), its state right in a fixed
// column (✓ for a pick, a count, a value).
function smRow(attrs, label, state = "", why = "") {
  return `<button type="button" class="sm-row" ${attrs}>${smLabel(label, why)}<span class="sm-s">${esc(state)}</span></button>`;
}
const smLabel = (label, why) => (why ? `<span class="sm-t"><span class="sm-l">${esc(label)}</span><small class="sm-why">${esc(why)}</small></span>`
  : `<span class="sm-l">${esc(label)}</span>`);
const smCheck = (on) => (on ? "✓" : "");
// A row that DOES something (opens the tank, asks macOS): its words left, a real button right, as System Settings draws
// one (ruled 2026-12-10: "Not obviously buttons yet"). attrs go on the button.
function smAct(attrs, label, btn, why = "") {
  return `<div class="sm-row sm-act">${smLabel(label, why)}<button type="button" class="btn" ${attrs}>${esc(btn)}</button></div>`;
}
// An on/off setting: a switch (role switch, aria-checked) in the state column. Its .sm-s stays for a line saying why
// it cannot be flipped (the phone's Lock-screen alerts). smSetToggle flips the drawn state in place.
function smToggle(attrs, label, on, why = "") {
  return `<button type="button" class="sm-row sm-tog" role="switch" aria-checked="${on ? "true" : "false"}" ${attrs}>${smLabel(label, why)}` +
    `<span class="sm-s"></span><span class="sm-sw" aria-hidden="true"></span></button>`;
}
function smSetToggle(b, on) { if (b) b.setAttribute("aria-checked", on ? "true" : "false"); }

// Each section's plain line icon (24-unit, stroked in currentColor).
const SM_SVG = (d) => `<svg class="sm-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const SM_ICON = {
  account: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  usage: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  alerts: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 21a2 2 0 0 0 4 0"/>',
  appearance: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  appicon: '<rect x="4" y="4" width="16" height="16" rx="4"/>',
  mac: '<rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01"/>',
  devservers: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  browsers: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 9h18M6.5 6.8h.01M9.5 6.8h.01"/>',
  desk: '<path d="M3 13l3-8h12l3 8v6H3z"/><path d="M3 13h5l1 3h6l1-3h5"/>',
  mailsidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
  sidetank: '<path d="M2 9c3-3 5 3 8 0s5 3 8 0 3 0 4 0M2 15c3-3 5 3 8 0s5 3 8 0 3 0 4 0"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  devices: '<rect x="2" y="5" width="13" height="9" rx="1.5"/><path d="M5 18h7M8.5 14v4"/><rect x="17" y="9" width="5" height="10" rx="1.2"/>',
  macs: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  lanepower: '<path d="M12 3v9"/><path d="M6.3 7a8 8 0 1 0 11.4 0"/>',
  laptop: '<rect x="4" y="5" width="16" height="11" rx="1"/><path d="M2 19h20"/>',
  folders: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  selfcheck: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  updates: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/>',
};
const SM_SEARCH = '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>';
const SM_CHEV = '<svg class="sm-chev" width="8" height="13" viewBox="0 0 8 13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1.5 1.5 5 5-5 5"/></svg>';
const SM_BACK = '<svg width="10" height="17" viewBox="0 0 10 17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 1.5 1.5 8.5l7 7"/></svg>';

// The header's Back control, and the one header a page with screens of its own writes to (smSetHead: Robots › one
// robot shows that robot's name and "‹ Robots"; title "" = the page's own name, back "" = the page's own top). The
// Mac's pane has no Back at its top, so one is added only while inside.
const smBackBtn = (to) => `<button type="button" class="sm-back" data-sm-back aria-label="Back to ${esc(to)}">${SM_BACK}<span>${esc(to)}</span></button>`;
function smSetHead(host, title = "", back = "") {
  const el = host && host.closest(".sm-pane, .menu.settings-menu"), s = el && settingsSections[el.dataset.page];
  const head = s && el.querySelector(":scope > .sm-head, :scope > .sm-phead");
  if (!head) return;
  head.querySelector("b").textContent = title || s.label;
  const b = head.querySelector("[data-sm-back]"), to = back || "Settings";
  if (head.classList.contains("sm-phead")) { if (b) b.remove(); if (back) head.insertAdjacentHTML("afterbegin", smBackBtn(back)); return; }
  if (b) { b.querySelector("span").textContent = to; b.setAttribute("aria-label", `Back to ${to}`); }
}
// Back on a page: up a screen inside it when its section says so, else (the phone) the list.
function smBack(el) {
  const s = settingsSections[el.dataset.page];
  if (typeof ovl !== "undefined" && ovl && ovl.embed) { cancelOverlay(); return; } // a screen inside the page: back to the page
  if (s && s.back && s.back()) return;
  if (!el.classList.contains("sm-pane")) smGo(el, "");
}

// The ids of the sections with something on this door (each html() asked once).
const smPresent = () => Object.keys(settingsSections).filter((id) => settingsSections[id].html());

// A list row (phone) or a nav item (Mac): the icon, the name; the phone adds the value (or a count pill) and a chevron,
// the Mac's nav only the pill.
function smTop(s, nav = false) {
  const badge = s.badge ? s.badge() : "", value = badge || nav ? "" : (s.value ? s.value() : "");
  return `<button type="button" class="sm-top" data-sec="${s.id}" data-sm-page="${s.id}"><span class="sm-tile">${SM_SVG(SM_ICON[s.id] || "")}</span>` +
    `<span class="sm-l">${esc(s.label)}</span>${value ? `<span class="sm-v">${esc(value)}</span>` : ""}${badge}${nav ? "" : SM_CHEV}</button>`;
}

// The phone's way out sits in the sheet's header, top right, on the list and on every page (as an iOS sheet's does).
const smDone = () => (window.CR_PHONE ? `<button type="button" class="menu-done sm-done">Done</button>` : "");

// A configured add-on that could not turn on says so under the list, the Mac only (snapshot.addonsOff, kept by
// addons.js; lib/settingsmenu.js words it). None off: nothing drawn.
const smOff = () => (window.CR_PHONE || typeof crAddonSnap === "undefined" ? [] : CRSettings.addonsOffLines(crAddonSnap && crAddonSnap.addonsOff))
  .map((t) => `<div class="sm-note" data-sm-off>${esc(t)}</div>`).join("");

// The phone's list.
function smDrawTop(el) {
  el.dataset.page = "";
  el.innerHTML = `<div class="sm-head"><b>Settings</b>${smDone()}</div>` +
    CRSettings.layout(smPresent()).map((g) => `<div class="sm-glabel">${esc(g.label)}</div>` +
      `<div class="sm-grp">${g.ids.map((id) => smTop(settingsSections[id])).join("")}</div>`).join("") + smOff();
}

// A page: on the phone the whole sheet (Back + name); on the Mac the window's right pane (.sm-pane: name, value).
function smDrawPage(el, id) {
  const s = settingsSections[id], html = s && s.html();
  const pane = el.classList.contains("sm-pane");
  if (!html) { if (pane) { el.dataset.page = ""; el.innerHTML = ""; } else smDrawTop(el); return; }
  el.dataset.page = id;
  const value = pane && !s.badge && s.value ? s.value() : "";
  el.innerHTML = (pane ? `<div class="sm-phead"><b>${esc(s.label)}</b>${value ? `<span class="sm-v">${esc(value)}</span>` : ""}</div>`
    : `<div class="sm-head">${smBackBtn("Settings")}<b>${esc(s.label)}</b>${smDone()}</div>`) +
    `<section class="sm-sec sm-grp" data-sec="${s.id}">${html}</section>`;
  if (pane) for (const b of el.closest(".sm-win")?.querySelectorAll(".sm-nav .sm-top") || []) {
    const on = b.dataset.smPage === id; b.classList.toggle("on", on); if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  }
  if (s.fill) s.fill(el);
}

// id: a section's page, "" the list (the phone) or the first page (the Mac's pane). The phone slides like a pushed
// iOS screen: a page comes in from the right, Back brings the list in from the left; the Mac's pane only fades.
function smGo(el, id) {
  if (typeof dropInsideOverlay === "function") dropInsideOverlay();
  const pane = el.classList.contains("sm-pane"), from = el.dataset.page || "";
  if (pane && !id) id = smFirstPage();
  if (id) smDrawPage(el, id); else smDrawTop(el);
  el.scrollTop = 0; el.style.transform = "";
  if (typeof Motion === "undefined" || from === (el.dataset.page || "")) return;
  const kids = [...el.children];
  const frames = pane ? [{ opacity: 0 }, { opacity: 1 }]
    : [{ opacity: 0, transform: `translateX(${el.dataset.page ? 28 : -28}px)` }, { opacity: 1, transform: "none" }];
  for (const c of kids) Motion.play(c, frames, { dur: pane ? 140 : 220 });
}

// A row that opens a dialog (an account screen, Pair phone…, a setup dialog) stays in Settings: the click marks the
// page (smMark), the dialog takes the mark as it opens (run.js openOverlay → smTake: only within a second of the click,
// so a dialog opened any other way is its own window) and is drawn in the page's place (smScreen). Its close, the
// header's Back or Esc draws the page again (smScreenEnd). Settings already gone by then (a slow answer after the user
// closed it): the dialog opens as its own window and its close brings Settings back on that page (smResume).
let smMarked = null;
function smMark(page) { smMarked = { page: page || "", at: Date.now() }; }
function smTake() { const m = smMarked; smMarked = null; return m && Date.now() - m.at < 1000 ? { page: m.page } : null; }
function smResume(from) {
  if (!from) return;
  setTimeout(() => {
    if (menuEl || (typeof ovl !== "undefined" && ovl)) return; // something else opened meanwhile: leave it
    const btn = document.getElementById("settings");
    if (window.CR_PHONE) { if (!btn) return; showSettingsMenu(btn); if (from.page && menuEl) smGo(menuEl, from.page); return; }
    if (from.page) smLast = from.page;
    showSettingsWindow();
  }, 0);
}

// The dialog's place inside Settings: the pane (Mac) or the sheet (phone) while it shows the page the click came from.
// → the screen's element (its first child is the dialog's body), or null when Settings is not there.
function smScreen(from, html, label) {
  const host = menuEl && (menuEl.querySelector(".sm-pane") || (menuEl.matches(".menu.settings-menu") ? menuEl : null));
  const s = host && from.page && host.dataset.page === from.page ? settingsSections[from.page] : null;
  const sec = s && host.querySelector(":scope > .sm-sec");
  if (!sec) return null;
  host.querySelector(":scope > .sm-screen")?.remove();
  sec.hidden = true;
  const el = document.createElement("div"); el.className = "sm-screen"; el.innerHTML = html;
  host.appendChild(el);
  const t = el.querySelector(".run-dlg > .run-title");
  if (t && t.textContent.trim() === label) t.remove(); // the header says it
  smSetHead(sec, label, host.classList.contains("sm-pane") ? s.label : "Back"); // the phone's header has no room for both names
  host.scrollTop = 0;
  if (typeof Motion !== "undefined") Motion.play(el, [{ opacity: 0 }, { opacity: 1 }], { dur: 140 });
  return el;
}
// restore false: another dialog takes its place next. resume false: the close leads out of Settings.
let smScreenEnded = 0;
function smScreenEnd(el, restore, resume) {
  const host = el.parentElement;
  el.remove(); smScreenEnded = Date.now();
  if (!host || !restore) return;
  if (!resume) { closeMenu(); return; }
  if (host.dataset.page) smDrawPage(host, host.dataset.page);
}

// Opens Settings on one section's page (the rail's robot rows, the self-check banner): the Mac's window or the phone's
// sheet. A section that is not on this door opens the list (the first page on the Mac).
function openSettingsAt(id) {
  if (!window.CR_PHONE) { if (id) smLast = id; showSettingsWindow(); return; }
  const btn = document.getElementById("settings");
  if (!btn) return;
  showSettingsMenu(btn);
  if (id && menuEl && settingsSections[id] && settingsSections[id].html()) smGo(menuEl, id);
}

// ---------- The Mac's Settings window ----------

let smLast = ""; // the page the window last showed, opened again next time (this run only)
const smPageIds = () => CRSettings.layout(smPresent()).flatMap((g) => g.ids);
const smFirstPage = () => { const ids = smPageIds(); return ids.includes(smLast) ? smLast : ids[0] || ""; };

// Who is signed in, at the top of the nav: the plan's short name and the two meters (account.js acctView, usage).
function smWho() {
  const v = typeof acctView !== "undefined" && acctView, who = v && v.liveShort;
  if (!who || !settingsSections.account) return "";
  const m = typeof CRUsage === "undefined" ? [] : CRUsage.meters(typeof usage === "undefined" ? null : usage);
  const line = m.map((x) => `${x.label.split(" ")[0]} ${Math.round(x.pct)}%`).join(" · ");
  return `<button type="button" class="sm-who" data-sm-page="account" title="${esc(v.live || who)}"><span class="sm-av">${esc(who[0].toUpperCase())}</span>` +
    `<span class="sm-t"><b>${esc(who)}</b>${line ? `<small>${esc(line)}</small>` : ""}</span></button>`;
}

function smDrawWin(win) {
  win.innerHTML = `<nav class="sm-nav" aria-label="Settings">${smWho()}` +
    `<label class="sm-search">${SM_SVG(SM_SEARCH)}<input type="search" data-sm-search placeholder="Search settings" aria-label="Search settings" spellcheck="false"></label>` +
    CRSettings.layout(smPresent()).map((g) => `<div class="sm-glabel" data-sm-g>${esc(g.label)}</div>` +
      g.ids.map((id) => smTop(settingsSections[id], true)).join("")).join("") + `<div class="sm-nomatch" hidden>No match</div>` + smOff() + `</nav>` +
    `<div class="sm-pane"></div>` +
    // A close button anyone can see (a report, 2026-12-11: "don't see X button to close settings"); Esc and a click outside still close.
    `<button type="button" class="sm-x" data-sm-close aria-label="Close Settings" title="Close">${SM_SVG('<path d="M6 6l12 12M18 6L6 18"/>')}</button>`;
  smGo(win.querySelector(".sm-pane"), smFirstPage());
}

// The search box keeps the nav items whose name, or whose page's words, hold what was typed; a group with none left
// hides its header. Enter opens the first one left.
function smFilter(win, q) {
  const t = q.trim().toLowerCase();
  const text = (s) => (s.label + " " + String(s.html() || "").replace(/<[^>]*>/g, " ")).toLowerCase();
  let head = null, any = false;
  for (const n of win.querySelectorAll(".sm-nav [data-sm-g], .sm-nav .sm-top")) {
    if (n.matches("[data-sm-g]")) { head = n; n.hidden = true; continue; }
    const show = !t || text(settingsSections[n.dataset.sec]).includes(t);
    n.hidden = !show;
    if (show && head) { head.hidden = false; any = true; }
  }
  win.querySelector(".sm-nomatch").hidden = any;
}

function showSettingsWindow() {
  closeMenu();
  // The veil is menuEl: a click on it is outside every .menu, so app.js's click-outside closes the window, Esc too.
  menuEl = document.createElement("div"); menuEl.className = "sm-veil";
  const win = document.createElement("div");
  win.className = "menu settings-menu sm-win"; win.setAttribute("role", "dialog"); win.setAttribute("aria-label", "Settings");
  menuEl.appendChild(win); document.body.appendChild(menuEl);
  smDrawWin(win);
  const pane = win.querySelector(".sm-pane");
  win.querySelector("[data-sm-search]").focus({ preventScroll: true });
  win.oninput = (e) => { if (e.target.matches("[data-sm-search]")) smFilter(win, e.target.value); };
  win.onkeydown = (e) => {
    if (e.key !== "Enter" || !e.target.matches("[data-sm-search]")) return;
    e.preventDefault(); win.querySelector(".sm-nav .sm-top:not([hidden])")?.click();
  };
  win.onclick = (e) => {
    if (e.target.closest("[data-sm-close]")) { e.stopPropagation(); closeMenu(); return; }
    if (smInScreen(e)) return;
    if (e.target.closest(".sm-pane [data-sm-back]")) { e.stopPropagation(); smBack(pane); return; } // the button leaves the DOM
    const page = e.target.closest(".sm-nav [data-sm-page]")?.dataset.smPage;
    if (page) { smLast = page; smGo(pane, page); return; }
    const sec = settingsSections[e.target.closest("[data-sec]")?.dataset.sec];
    if (!sec || !e.target.closest("button:not(:disabled)")) return; // a label, a gap, the search box: stay open
    smMark(pane.dataset.page);
    // A row that redrew its page (Quit and restart's switch) left the DOM: stop here, or app.js reads it as outside.
    if (sec.click && sec.click(e, pane) === "keep") { if (!e.target.isConnected) e.stopPropagation(); return; }
    if (smStays(e)) return;
    closeMenu(); // a row that leaves Settings (Just the tank): its own handler does the rest
  };
}
// A click inside a dialog drawn in Settings is that dialog's own (its handler ran first, deeper); a control it redrew
// has left the DOM, which the document's click-outside check (app.js) would read as outside and close Settings.
function smInScreen(e) {
  const up = (typeof ovl !== "undefined" && ovl && ovl.embed) || Date.now() - smScreenEnded < 100; // its Close ran in this same click
  if (!e.target.closest(".sm-screen") && (e.target.isConnected || !up)) return false;
  e.stopPropagation(); return true;
}
// The row's click opened a dialog inside Settings: stay.
function smStays(e) {
  if (typeof ovl === "undefined" || !ovl || !ovl.embed) return false;
  e.stopPropagation(); return true;
}

// ---------- The phone's sheet ----------

function showSettingsMenu(btn) {
  if (!window.CR_PHONE) { showSettingsWindow(); return; }
  closeMenu();
  menuEl = document.createElement("div"); menuEl.className = "menu settings-menu"; menuEl.setAttribute("role", "menu");
  const el = menuEl;
  smDrawTop(el);
  const b = btn.getBoundingClientRect();
  placeMenu(b.left, b.bottom + 6);
  el.onclick = (e) => {
    if (e.target.closest(".menu-done")) { closeMenu(); return; }
    if (smInScreen(e)) return;
    // Going to a page or back redraws the menu, so the clicked row leaves the DOM: the document's click-outside check
    // (app.js) would read it as outside the menu and close it. The event stops here.
    if (e.target.closest("[data-sm-back]")) { e.stopPropagation(); smBack(el); return; }
    const page = e.target.closest("[data-sm-page]")?.dataset.smPage;
    if (page) { e.stopPropagation(); smGo(el, page); return; }
    const sec = settingsSections[e.target.closest("[data-sec]")?.dataset.sec];
    if (!sec || !e.target.closest("button:not(:disabled)")) return; // a label or a gap: stay open
    smMark(el.dataset.page);
    if (sec.click && sec.click(e, el) === "keep") { if (!e.target.isConnected) e.stopPropagation(); return; }
    if (smStays(e)) return;
    closeMenu(); // a row that leaves Settings: its own handler does the rest
  };
}

// The phone: a swipe right on a page goes back to the list (a downward one still closes the sheet, phone.js).
(function smSwipeBack() {
  if (!window.CR_PHONE) return;
  let g = null;
  document.addEventListener("touchstart", (e) => {
    const el = e.target.closest?.(".menu.settings-menu");
    g = el && el.dataset.page && e.touches.length === 1 ? { el, x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
  }, { passive: true });
  document.addEventListener("touchend", (e) => {
    if (!g) return;
    const t = e.changedTouches[0], dx = t.clientX - g.x, dy = t.clientY - g.y, el = g.el; g = null;
    if (dx > 70 && Math.abs(dx) > 2 * Math.abs(dy) && el.isConnected && el.dataset.page) smBack(el);
  });
})();

// ---------- Appearance (theme cards and light/dark; picking keeps the menu open so the user can compare) ----------

settingsSection({
  id: "appearance", label: "Appearance",
  value: () => CRSettings.appearanceValue(CRThemes.byId(settings.theme), window.CR_PHONE ? "" : settings.appearance),
  // With the Aquarium on: "Just the tank" (scene.js tankOn: the app steps back) and a row that opens the feeding
  // leaderboard's card (themes/aquarium/board.js), the phone's only door to it.
  html: () => Themer.pickerHtml() + `<div class="sm-aq"${settings.theme === "aquarium" ? "" : " hidden"}><hr>${smAct("data-aq-tank", "Just the tank", "Show", "Esc returns")}${smAct("data-aq-board", "Feeding leaderboard", "Open")}</div>`,
  fill: (el) => { Themer.syncPicker(el, settings.theme, settings.appearance); const r = el.querySelector(".sm-aq"); if (r) r.hidden = settings.theme !== "aquarium"; },
  click(e, el) {
    if (e.target.closest("[data-aq-tank]")) { setTimeout(() => globalThis.AquaTank?.on?.(), 0); return; }
    if (e.target.closest("[data-aq-board]")) { setTimeout(() => globalThis.AquaBoard?.show?.(), 0); return; }
    const t = e.target.closest("[data-theme-pick]")?.dataset.themePick, ap = e.target.closest("[data-appearance]")?.dataset.appearance;
    if (!t && !ap) return;
    if (t) { settings.theme = t; applyTheme(); window.cr.setSetting("theme", t); }
    if (ap) { settings.appearance = ap; window.cr.setSetting("appearance", ap); }
    Themer.syncPicker(el, settings.theme, settings.appearance);
    const r = el.querySelector(".sm-aq"); if (r) r.hidden = settings.theme !== "aquarium";
    return "keep";
  },
});

// ---------- App icon (SPEC "App icon"; the Mac only) ----------
// This Mac's icon in the Dock, in Finder and on the phone it serves: one tile per variant (lib/appicons.js), ✓ = on.
// Picking keeps the menu open; main sets the Dock and Finder at once, the phone's icon changes on its next add.
settingsSection({
  id: "appicon", label: "App icon",
  value: () => CRAppIcons.nameOf(settings.appIcon),
  html: () => (window.CR_PHONE || typeof CRAppIcons === "undefined" ? "" :
    `<div class="th-grid ai-grid">${CRAppIcons.VARIANTS.map((v) => `<button class="th-card ai-card" data-app-icon="${v.id}" role="menuitemradio">` +
      `<img class="ai-img" src="../icons/${v.id}/tile.png" alt="" draggable="false"><span class="th-name">${esc(v.name)}</span></button>`).join("")}</div>` +
    `<div class="sm-note">Phone: re-add to Home Screen.</div>`),
  fill: (el) => smIconMark(el),
  click(e, el) {
    const id = e.target.closest("[data-app-icon]")?.dataset.appIcon;
    if (!id) return;
    settings.appIcon = id; window.cr.setSetting("appIcon", id);
    smIconMark(el);
    return "keep";
  },
});
function smIconMark(el) {
  const now = CRAppIcons.pick(settings.appIcon);
  el.querySelectorAll("[data-app-icon]").forEach((b) => { const on = b.dataset.appIcon === now; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); });
}

// Just the tank's key guard (the scene itself takes no event). While only the tank shows, Escape brings the app back
// (or first closes the leaderboard card, which hears it itself) and every other key stops here: no shortcut or
// keystroke may reach a chat the user cannot see. Registered before every other window listener (this script loads first).
window.addEventListener("keydown", (e) => {
  const T = globalThis.AquaTank;
  if (!T || !T.showing() || !globalThis.CRAquarium) return;
  const what = CRAquarium.tankKey(e.key, !!document.querySelector(".menu.aq-board"));
  if (what === "pass") return;
  e.stopImmediatePropagation();
  if (what === "exit") { e.preventDefault(); T.off(); }
}, true);
// A finger held on bare water (or on a fish) belongs to the tank: iOS's long press would start a text selection or the
// callout on the nearest words and fight the hold (ruled 7:33 PM CST 2026-11-14). Only while such a press is down
// (AquaTank.pressing); a press that began on a chat's text still selects it.
for (const type of ["selectstart", "contextmenu"]) document.addEventListener(type, (e) => {
  if (globalThis.AquaTank?.pressing?.()) e.preventDefault();
}, true);

// ---------- Alerts (SPEC "Phone · Lock-screen alerts") ----------
// One switch per kind, stored on the Mac (absent = on), so the phone and the Mac flip the same one; main drops an
// off kind before sending (lib/alerts.js allowed). The phone puts its own "Lock-screen alerts" row (this phone's
// subscription, the master switch) first: window.crPushRow, from phone/alerts.js.
const ALERT_KEYS = ["alertStuck", "alertDone", "alertNeeds", "alertProposal", "alertSignedOut"];
// The rows this Mac shows (lib/settingsmenu.js alertRows): a kind whose add-on is off has no row, and the words for
// an agent are the settings file's (groupNames one / many).
const smAlertRows = () => CRSettings.alertRows(typeof crAddonSnap === "undefined" || !crAddonSnap ? null : crAddonSnap.addons,
  CRUi.agentWords(typeof groupNames === "undefined" ? null : groupNames), typeof lanesRestart === "undefined" || !!lanesRestart); // lanesRestart: a lanes watchdog or the background restarter runs, either of which reports signed out
// The state pushes carry the Mac's settings: a switch flipped on the other door shows here at the next open.
function takeAlertSettings(s) { if (s && s.settings) for (const k of ALERT_KEYS) settings[k] = s.settings[k]; }

settingsSection({
  id: "alerts", label: "Alerts",
  value: () => CRSettings.alertsValue(settings, smAlertRows().map(([k]) => k), typeof phoneSet === "undefined" || phoneSet),
  html: () => typeof phoneSet !== "undefined" && !phoneSet ? `<div class="sm-note" data-alerts-unset>${esc(CRSettings.ALERTS_UNSET)}</div>` : // no phoneHost: no alert can go
    (window.crPushRow ? window.crPushRow.html() : "") +
    smAlertRows().map(([k, label, why]) => smToggle(`data-alert-kind="${k}"`, label, settings[k] !== false, why)).join(""),
  fill: (el) => { if (window.crPushRow) window.crPushRow.fill(el); },
  click(e, el) {
    if (window.crPushRow && window.crPushRow.click(e, el)) return "keep";
    const b = e.target.closest("[data-alert-kind]");
    if (!b) return;
    const k = b.dataset.alertKind, on = settings[k] === false;
    settings[k] = on; window.cr.setSetting(k, on);
    smSetToggle(b, on);
    return "keep";
  },
});

// ---------- Quit and restart (SPEC "Quit and restart") ----------
// This Mac's two choices for its lanes: whether they keep running once Control Room quits, and whether they come back
// on their own after the Mac restarts. Stored with the app's settings and mirrored by main to lane-power.json, which
// the lanes watchdog obeys (it alone starts and stops lanes). The Mac only, and only where a watchdog restarts lanes
// (snapshot restarts): elsewhere nothing would act on it.
// Remote Control (SPEC "Remote Control"), on both doors: one switch for every agent, and an Agents row that opens the
// list where one agent can differ. The Mac draws it under the two choices above; the phone's page holds only this.
let rcAgentsOpen = false, rcHost = null;
const rcWordsNow = () => CRSettings.rcWords(CRUi.agentWords(typeof groupNames === "undefined" ? null : groupNames),
  !window.CR_PHONE && typeof lanesRestart !== "undefined" && (lanesRestart || (restarterOffer && settings.restarter === true)) && CRSettings.powerPick(settings).whenQuit === "keep");
// The agents this Mac starts: the roster without another Mac's rows.
const rcRows = () => (typeof roster === "undefined" ? [] : roster.filter((a) => a && a.key && !a.remote));
const rcName = (a) => (a.letter && a.letter !== a.name ? `${a.letter} · ${a.name}` : a.name || a.key);
function rcHtml() {
  const p = CRSettings.rcPick(settings), w = rcWordsNow(), rows = rcRows();
  if (rcAgentsOpen) return `<div class="sm-note">${esc(w.agentsHead)}</div>` +
    rows.map((a) => smToggle(`data-rc-agent="${esc(a.key)}"`, rcName(a), CRSettings.rcOn(p, a.key))).join("") +
    `<div class="sm-note">${esc(w.next)}</div>`;
  return `<div class="sm-note">${esc(w.head)}</div>` + smToggle("data-rc-app", w.label, CRSettings.rcOn(p), w.why) +
    `<div class="sm-note" data-rc-alone${!CRSettings.rcOn(p) && w.alone ? "" : " hidden"}>${esc(w.alone)}</div>` +
    (rows.length > 1 ? `<button type="button" class="sm-row" data-rc-agents><span class="sm-l">${esc(w.agents)}</span><span class="sm-s">${esc(CRSettings.rcAgentsValue(p, rows.map((a) => a.key)))}</span>${SM_CHEV}</button>` : "");
}
function rcClick(e, el) {
  const p = CRSettings.rcPick(settings);
  if (e.target.closest("[data-rc-agents]")) { rcAgentsOpen = true; e.stopPropagation(); smDrawPage(el, "lanepower"); el.scrollTop = 0; return "keep"; }
  const app = e.target.closest("[data-rc-app]");
  if (app) {
    const on = !CRSettings.rcOn(p), v = on ? "on" : "off";
    settings.remoteControl = v; window.cr.setSetting("remoteControl", v);
    smSetToggle(app, on);
    const p2 = CRSettings.rcPick(settings), alone = el.querySelector("[data-rc-alone]"), val = el.querySelector("[data-rc-agents] .sm-s");
    if (alone) alone.hidden = on || !alone.textContent;
    if (val) val.textContent = CRSettings.rcAgentsValue(p2, rcRows().map((a) => a.key));
    return "keep";
  }
  const one = e.target.closest("[data-rc-agent]");
  if (one) {
    const k = one.dataset.rcAgent, on = !CRSettings.rcOn(p, k), by = CRSettings.rcSet(p, k, on);
    settings.remoteControlAgents = by; window.cr.setSetting("remoteControlAgents", by);
    smSetToggle(one, on);
    return "keep";
  }
  return null;
}

settingsSection({
  id: "lanepower", label: "Quit and restart",
  value: () => (window.CR_PHONE || typeof lanesRestart === "undefined" ? CRSettings.rcValue(CRSettings.rcPick(settings))
    : restarterOffer && settings.restarter !== true ? "Off" : lanesRestart || restarterOffer ? CRSettings.powerValue(settings) : CRSettings.rcValue(CRSettings.rcPick(settings))),
  html() {
    if (rcAgentsOpen) return rcHtml();
    if (window.CR_PHONE || typeof lanesRestart === "undefined") return rcHtml();
    // The Mac's own first group: what closing the window does (the app setting whenClosed), apart from the agents' choices.
    const group = ([h, k, opts], cur) => `<div class="sm-note">${esc(h)}</div>` + opts.map(([v, label, why]) => smRow(`data-power="${k}" data-power-v="${v}"`, label, smCheck(cur === v), why)).join("");
    const closed = group(CRSettings.closeGroup(), CRSettings.closePick(settings));
    // No lanes watchdog here: the background restarter (SPEC "Background restarter") is the user's to turn on first.
    const on = settings.restarter === true;
    const head = restarterOffer ? `<div class="sm-note">Restart agents in the background</div>` +
      smRow('data-restarter="on"', "On", smCheck(on)) +
      smRow('data-restarter="off"', "Off", smCheck(!on)) +
      (restarterError ? `<div class="sm-note">${esc(restarterError)}</div>` : "") : "";
    if (!lanesRestart && !(restarterOffer && on)) return closed + head + rcHtml();
    const p = CRSettings.powerPick(settings), now = { lanesWhenQuit: p.whenQuit, lanesAfterRestart: p.afterRestart };
    return closed + head + CRSettings.powerGroups(CRUi.agentWords(typeof groupNames === "undefined" ? null : groupNames)).map((g) => group(g, now[g[1]])).join("") + rcHtml();
  },
  // The Agents screen inside the page: the header names it and its Back leads to the page.
  fill(el) { rcHost = el; if (rcAgentsOpen) smSetHead(el.querySelector(".sm-sec"), rcWordsNow().agents, el.classList.contains("sm-pane") ? "Quit and restart" : "Back"); },
  back() {
    if (!rcAgentsOpen) return false;
    rcAgentsOpen = false;
    if (rcHost && rcHost.isConnected) { smDrawPage(rcHost, "lanepower"); rcHost.scrollTop = 0; }
    return true;
  },
  click(e, el) {
    const rc = rcClick(e, el);
    if (rc) return rc;
    const r = e.target.closest("[data-restarter]");
    if (r) {
      const v = r.dataset.restarter === "on";
      settings.restarter = v; restarterError = ""; window.cr.setSetting("restarter", v);
      e.stopPropagation(); smGo(el, "lanepower"); // its two choices show or hide with it
      return "keep";
    }
    const b = e.target.closest("[data-power]");
    if (!b) return;
    const k = b.dataset.power, v = b.dataset.powerV;
    settings[k] = v; window.cr.setSetting(k, v);
    for (const r of el.querySelectorAll(`[data-power="${k}"]`)) r.querySelector(".sm-s").textContent = smCheck(r.dataset.powerV === v);
    const alone = el.querySelector("[data-rc-alone]"); // "keep running" decides whether the line under the switch has anything to say
    if (alone) { alone.textContent = rcWordsNow().alone; alone.hidden = CRSettings.rcOn(CRSettings.rcPick(settings)) || !alone.textContent; }
    return "keep";
  },
});
