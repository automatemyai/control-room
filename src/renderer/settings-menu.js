"use strict";
// The Settings menu (SPEC "Settings menu"), one menu for both doors. Each area registers its section here
// (settingsSection); the top level is a short grouped list (lib/settingsmenu.js decides the groups and their order),
// one row per section: a colored icon tile, its name, its value in muted text, a chevron. A row opens the section's
// own page inside the same sheet / popover (a Back control in its header; on the phone a swipe right too), or, for a
// section with `go`, opens its screen directly.
// A section: { id, label, html() → "" when it has nothing on this door (the row is then left out), click(e, menu) →
// "keep" to stay open (a toggle redraws its own row), fill(menu)? for what needs an await, value()? → the row's
// right-hand text, badge()? → html for a count pill, go? → the attributes of a row that opens a screen directly }.
// The phone's sheet gets a Done row; the desktop's popover stays inside the window and scrolls when it is taller.

const settingsSections = {};
function settingsSection(sec) { settingsSections[sec.id] = sec; }

// One row shape inside a page: label left, its state right in a fixed column (✓, On/Off, a count).
function smRow(attrs, label, state = "", title = "") {
  return `<button type="button" class="sm-row" ${attrs}${title ? ` title="${esc(title)}"` : ""}><span class="sm-l">${esc(label)}</span>` +
    `<span class="sm-s">${esc(state)}</span></button>`;
}
const smCheck = (on) => (on ? "✓" : "");

// The top level's icon tiles: one tone (a color token pair, themer.css) and a 24-unit line glyph per section.
const SM_SVG = (d) => `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const SM_TILE = {
  account: ["orange", '<circle cx="12" cy="8" r="4"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/>'],
  usage: ["blue", '<path d="M5 20V11M12 20V5M19 20v-6"/>'],
  alerts: ["red", '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>'],
  appearance: ["mint", '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor"/>'],
  appicon: ["blue", '<rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="M8.5 9.5h.01M11.5 9.5h4M8.5 14.5h.01M11.5 14.5h3"/>'],
  mac: ["grey", '<rect x="5" y="8" width="14" height="11" rx="2.5"/><path d="M12 4v4M9 13h.01M15 13h.01M9.5 16.5h5"/>'],
  devservers: ["mint", '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>'],
  browsers: ["blue", '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 9h18M6.5 6.8h.01M9.5 6.8h.01"/>'],
  desk: ["blue", '<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5.5 5h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z"/>'],
  mailsidebar: ["orange", '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M15 4v16"/>'],
  sidetank: ["blue", '<path d="M3 12c3-4 6-4 9 0s6 4 9 0"/><path d="M3 17c3-4 6-4 9 0s6 4 9 0"/><circle cx="7" cy="7" r="2"/>'],
  phone: ["mint", '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18h2"/>'],
  lanepower: ["orange", '<path d="M12 3v8"/><path d="M6.3 7.3a8 8 0 1 0 11.4 0"/>'],
  laptop: ["grey", '<rect x="4" y="5" width="16" height="11" rx="2"/><path d="M2 19h20"/>'],
  folders: ["blue", '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'],
  selfcheck: ["grey", '<path d="M12 3 5 6v5.5c0 4.4 3 8 7 9.5 4-1.5 7-5.1 7-9.5V6z"/><path d="m9 12 2 2 4-4"/>'],
};
const SM_CHEV = '<svg class="sm-chev" width="8" height="13" viewBox="0 0 8 13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1.5 1.5 5 5-5 5"/></svg>';
const SM_BACK = '<svg width="10" height="17" viewBox="0 0 10 17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 1.5 1.5 8.5l7 7"/></svg>';

// The ids of the sections with something on this door (each html() asked once).
const smPresent = () => Object.keys(settingsSections).filter((id) => settingsSections[id].html());

function smTop(s) {
  const [tone, glyph] = SM_TILE[s.id] || ["grey", ""];
  const badge = s.badge ? s.badge() : "", value = badge ? "" : (s.value ? s.value() : "");
  const attrs = s.go ? s.go : `data-sm-page="${s.id}"`;
  return `<button type="button" class="sm-top" data-sec="${s.id}" ${attrs}><span class="sm-tile" data-tone="${tone}">${SM_SVG(glyph)}</span>` +
    `<span class="sm-l">${esc(s.label)}</span>${value ? `<span class="sm-v">${esc(value)}</span>` : ""}${badge}${SM_CHEV}</button>`;
}

const smFoot = () => (window.CR_PHONE ? `<div class="sm-foot"><button type="button" class="menu-done">Done</button></div>` : "");

// A configured add-on that could not turn on says so under the list, the Mac only (snapshot.addonsOff, kept by
// addons.js; lib/settingsmenu.js words it). None off: nothing drawn.
const smOff = () => (window.CR_PHONE || typeof crAddonSnap === "undefined" ? [] : CRSettings.addonsOffLines(crAddonSnap && crAddonSnap.addonsOff))
  .map((t) => `<div class="sm-note" data-sm-off>${esc(t)}</div>`).join("");

function smDrawTop(el) {
  el.dataset.page = "";
  el.innerHTML = `<div class="sm-head"><b>Settings</b></div>` +
    CRSettings.layout(smPresent()).map((g) => `<div class="sm-glabel">${esc(g.label)}</div>` +
      `<div class="sm-grp">${g.ids.map((id) => smTop(settingsSections[id])).join("")}</div>`).join("") + smOff() + smFoot();
}

function smDrawPage(el, id) {
  const s = settingsSections[id], html = s && s.html();
  if (!html) { smDrawTop(el); return; }
  el.dataset.page = id;
  el.innerHTML = `<div class="sm-head"><button type="button" class="sm-back" data-sm-back aria-label="Back to Settings">${SM_BACK}<span>Settings</span></button>` +
    `<b>${esc(s.label)}</b></div><section class="sm-sec sm-grp" data-sec="${s.id}">${html}</section>` + smFoot();
  if (s.fill) s.fill(el);
}

// The desktop popover hangs off the gear: above it when the gear is in the window's lower half (the rail's foot), its
// foot staying 6px over the gear whatever the page's height; else under it, where a page taller than the list moves
// it up. Never past the window.
function smPlace(el) {
  if (window.CR_PHONE || !el.isConnected) return;
  const r = el.getBoundingClientRect(), y = Number(el.dataset.y) || 8, up = Number(el.dataset.up) || 0;
  if (up) { el.style.top = Math.max(8, up - r.height) + "px"; return; }
  el.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + "px";
}

// id: a section's page, "" the list.
function smGo(el, id) {
  if (id) smDrawPage(el, id); else smDrawTop(el);
  el.scrollTop = 0; el.style.transform = "";
  smPlace(el);
  if (!window.CR_PHONE) el.querySelector(id ? "[data-sm-back]" : ".sm-top")?.focus({ preventScroll: true });
}

function showSettingsMenu(btn) {
  closeMenu();
  menuEl = document.createElement("div"); menuEl.className = "menu settings-menu"; menuEl.setAttribute("role", "menu");
  const el = menuEl;
  smDrawTop(el);
  const b = btn.getBoundingClientRect();
  if (!window.CR_PHONE && b.top > innerHeight / 2) el.dataset.up = String(b.top - 6); else el.dataset.y = String(b.bottom + 6);
  placeMenu(b.left, b.bottom + 6);
  smPlace(el);
  el.onclick = (e) => {
    if (e.target.closest(".menu-done")) { closeMenu(); return; }
    // Going to a page or back redraws the menu, so the clicked row leaves the DOM: the document's click-outside check
    // (app.js) would read it as outside the menu and close it. The event stops here.
    if (e.target.closest("[data-sm-back]")) { e.stopPropagation(); smGo(el, ""); return; }
    const page = e.target.closest("[data-sm-page]")?.dataset.smPage;
    if (page) { e.stopPropagation(); smGo(el, page); return; }
    const sec = settingsSections[e.target.closest("[data-sec]")?.dataset.sec];
    if (!sec || !e.target.closest("button:not(:disabled)")) return; // a label or a gap: stay open
    if (sec.click && sec.click(e, el) === "keep") return;
    closeMenu(); // a row that opens a screen: its own handler (a document click listener) opens it
  };
  // The Mac: ← goes back from a page to the list (Escape still closes the menu, app.js).
  el.onkeydown = (e) => { if (el.dataset.page && e.key === "ArrowLeft") { e.preventDefault(); smGo(el, ""); } };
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
    if (dx > 70 && Math.abs(dx) > 2 * Math.abs(dy) && el.isConnected && el.dataset.page) smGo(el, "");
  });
})();

// ---------- Appearance (theme cards and light/dark; picking keeps the menu open so the user can compare) ----------

settingsSection({
  id: "appearance", label: "Appearance",
  value: () => CRSettings.appearanceValue(CRThemes.byId(settings.theme), window.CR_PHONE ? "" : settings.appearance),
  // With the Aquarium on: "Just the tank" (scene.js tankOn: the app steps back) and a row that opens the feeding
  // leaderboard's card (themes/aquarium/board.js), the phone's only door to it.
  html: () => Themer.pickerHtml() + `<div class="sm-aq"${settings.theme === "aquarium" ? "" : " hidden"}><hr>${smRow("data-aq-tank", "Just the tank", "", "Hide the app and play with the fish. Esc or Back returns.")}${smRow("data-aq-board", "Feeding leaderboard")}</div>`,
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
    `<div class="sm-note">This Mac only. The phone shows it once you remove Control Room from its Home Screen and add it again.</div>`),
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
    smAlertRows().map(([k, label, why]) => smRow(`data-alert-kind="${k}"`, label, smCheck(settings[k] !== false), why)).join("") +
    `<div class="sm-note">Sent to your phone only while you're away from the Mac.</div>`,
  fill: (el) => { if (window.crPushRow) window.crPushRow.fill(el); },
  click(e, el) {
    if (window.crPushRow && window.crPushRow.click(e, el)) return "keep";
    const b = e.target.closest("[data-alert-kind]");
    if (!b) return;
    const k = b.dataset.alertKind, on = settings[k] === false;
    settings[k] = on; window.cr.setSetting(k, on);
    b.querySelector(".sm-s").textContent = smCheck(on);
    return "keep";
  },
});

// ---------- Quit and restart (SPEC "Quit and restart") ----------
// This Mac's two choices for its lanes: whether they keep running once Control Room quits, and whether they come back
// on their own after the Mac restarts. Stored with the app's settings and mirrored by main to lane-power.json, which
// the lanes watchdog obeys (it alone starts and stops lanes). The Mac only, and only where a watchdog restarts lanes
// (snapshot restarts): elsewhere nothing would act on it.
settingsSection({
  id: "lanepower", label: "Quit and restart",
  value: () => (restarterOffer && settings.restarter !== true ? "Off" : CRSettings.powerValue(settings)),
  html() {
    if (window.CR_PHONE || typeof lanesRestart === "undefined") return "";
    // No lanes watchdog here: the background restarter (SPEC "Background restarter") is the user's to turn on first.
    const on = settings.restarter === true;
    const head = restarterOffer ? `<div class="sm-note">Restart agents in the background</div>` +
      smRow('data-restarter="on"', "On", smCheck(on), "Agents come back after a restart, a power cut or an account switch") +
      smRow('data-restarter="off"', "Off", smCheck(!on), "Nothing restarts an agent unless you do") +
      (restarterError ? `<div class="sm-note">${esc(restarterError)}</div>` : "") : "";
    if (!lanesRestart && !(restarterOffer && on)) return head;
    const p = CRSettings.powerPick(settings), now = { lanesWhenQuit: p.whenQuit, lanesAfterRestart: p.afterRestart };
    return head + CRSettings.powerGroups(CRUi.agentWords(typeof groupNames === "undefined" ? null : groupNames)).map(([head, k, opts]) =>
      `<div class="sm-note">${esc(head)}</div>` + opts.map(([v, label, why]) => smRow(`data-power="${k}" data-power-v="${v}"`, label, smCheck(now[k] === v), why)).join("")).join("");
  },
  click(e, el) {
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
    return "keep";
  },
});
