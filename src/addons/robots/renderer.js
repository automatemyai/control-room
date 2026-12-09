"use strict";
// Robots (SPEC "Robots"): the user's Mac automations in one read-only panel from Settings (both doors). The list is grouped
// like the Settings menu (ruled 2026-11-05 10:10 PM CST: "Robots menu list is not great"): Needs a look (Failed
// first), Running, Test run only, then the healthy ones folded under "N healthy". One row each: a state dot, the plain
// name, one short line (main's `line`: last run in Central and its result, or "Running · 2 min"), a chevron to the
// robot's own page with its actions (Watch, Have X fix it, Show log). Main reads launchd and file times
// (src/main/robots.js); the snapshot carries only counts (`robots`: total, problems, alert) for the menu row's badge
// and the gear's dot. No button here starts, stops, loads or unloads anything.
// "Have X fix it" sends main's ask to the lane WITHOUT opening its chat (ruled 10:10 PM CST); main follows it to an
// answer (lib/robotfix.js) and every row carries the words (`fix`: busy, text, tone, open), so a reload keeps them.

let robotsView = null; // snapshot.robots: { total, problems, alert, shown } | null
let robotsEl = null;
let robotsData = null; // the open panel's last read, redrawn when a browser comes or goes (browserview.js)
let robotsDrawn = "";  // the body's markup as last drawn
let robotsPage = "";   // "" the list, else the robot id whose page is open
let robotsFold = true; // the healthy ones folded (per open)
let robotsTimer = null;
const robotsNote = {}; // id → a refusal from the user's click that main did not keep (shown on that robot's page)

const RB_WORD = { ok: "OK", failed: "Failed", stale: "Stale", notloaded: "Not loaded", running: "Running", tested: "Test run only", waiting: "Fixed, waiting" };
const RB_GROUPS = [["look", "Needs a look"], ["running", "Running"], ["tested", "Waiting on next run"]];
const RB_CHEV = '<svg class="rb-chev" width="8" height="13" viewBox="0 0 8 13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1.5 1.5 5 5-5 5"/></svg>';
const RB_BACK = '<svg width="9" height="15" viewBox="0 0 10 17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 1.5 1.5 8.5l7 7"/></svg>';

// The gear's dot (both doors): a robot Failed or Not loaded. Stale counts on the menu row only.
function robotsTake(s) {
  robotsView = (s && s.robots) || null;
  document.getElementById("settings")?.classList.toggle("has-dot", !!(robotsView && robotsView.alert));
}

// The sidebar's Robots group (both doors; ruled 2026-11-06 12:00 PM CST): the robots running now or needing a look,
// under the Desk, gone when there are none. A row opens that robot's page in the Robots panel; nothing here runs a robot.
const robotsShown = () => (robotsView && robotsView.shown) || [];
// A robot whose browser is open (browserview.js: its entry carries the robot's launchd label) shows a small window mark
// before its line (ruled 2026-11-06 3:02 PM CST), so the user sees it without opening the page; its Watch is on the page.
const RB_BV = '<svg class="sr-bv" width="12" height="11" viewBox="0 0 12 11" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x=".65" y=".65" width="10.7" height="9.7" rx="2"/><path d="M.65 3.6h10.7"/></svg>';
const rbBrowser = (b) => typeof bvList !== "undefined" && bvList.some((x) => x.robot === b.id);
// The blue dot already says running, so the row keeps only how long ("16 h 25 min"), leaving the name room.
const rbRailLine = (b) => { const l = b.line || RB_WORD[b.health] || ""; return b.health === "running" && l.startsWith("Running · ") ? l.slice(10) : l; };
function robotRailInner(b) {
  return `<span class="rb-dot rb-${esc(b.health)}"></span><span class="sr-name">${esc(b.name)}</span>` +
    `<span class="sr-line">${rbBrowser(b) ? RB_BV : ""}${esc(rbRailLine(b))}</span>`;
}
// The group starts folded (ruled 2026-11-09 10:37 AM CST: "should prob default to a collapsed state"); its header
// toggles it, remembered per door. Folded, the header keeps the count and one dot in the worst state shown.
let rbRailOpen = false;
try { rbRailOpen = localStorage.getItem("cr.robotsRailOpen") === "1"; } catch { /* folded */ }
const RB_WORST = ["failed", "notloaded", "stale", "running"];
const rbWorst = (list) => RB_WORST.find((h) => list.some((b) => b.health === h)) || (list[0] && list[0].health) || "";
function robotsHeadInner(list) {
  return `${RB_CHEV}<span>Robots</span><span class="gcount">${list.length}</span>` +
    (rbRailOpen ? "" : `<span class="rb-dot rb-${esc(rbWorst(list))}" title="${esc(RB_WORD[rbWorst(list)] || "")}"></span>`);
}
const robotsHeadAttrs = () => ({ "data-rb-groupfold": "", "aria-expanded": String(rbRailOpen), title: rbRailOpen ? "Hide robots" : "Show robots" });
function robotsRailHtml() {
  const list = robotsShown();
  if (!list.length) return "";
  const head = `<button type="button" class="group rb-fold${rbRailOpen ? " open" : ""}" data-rb-groupfold aria-expanded="${rbRailOpen}">${robotsHeadInner(list)}</button>`;
  return head + (rbRailOpen ? list.map((b) =>
    `<button type="button" class="srobot" data-rb-rail="${esc(b.id)}" title="${esc([b.name, RB_WORD[b.health] || b.health, rbBrowser(b) ? "browser open" : "", b.purpose].filter(Boolean).join(" · "))}">${robotRailInner(b)}</button>`).join("") : "");
}
async function openRobot(id) { await showRobots(); if (robotsEl) robotsGo(id); }
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-rb-groupfold]")) {
    rbRailOpen = !rbRailOpen;
    try { localStorage.setItem("cr.robotsRailOpen", rbRailOpen ? "1" : "0"); } catch { /* this open only */ }
    renderRail();
    return;
  }
  const r = e.target.closest("[data-rb-rail]"); if (r) openRobot(r.dataset.rbRail);
});

function rbWhen(ms) {
  return new Date(ms).toLocaleString("en-US", { timeZone: CRCentral.TZ, weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit" });
}

const rbGroup = (b) => b.group || (b.health === "ok" ? "ok" : b.health === "running" ? "running" : "look");

// A row's short line: the fix's words while one is under way, else main's line.
function rbLine(b) {
  if (b.fix && b.fix.busy) return `<span class="rb-line rb-fixing">${esc(b.fix.text)}</span>`;
  return `<span class="rb-line">${esc(b.line || b.schedule || "")}</span>`;
}

function rbRow(b) {
  return `<button type="button" class="rb-item" data-rb-open="${esc(b.id)}"><span class="rb-dot rb-${esc(b.health)}" title="${esc(RB_WORD[b.health] || b.health)}"></span>` +
    `<span class="rb-name">${esc(b.name)}</span>${rbLine(b)}${RB_CHEV}</button>`;
}

function robotsListHtml(r) {
  if (!r) return `<p class="today-note">The Mac is not answering.</p>`;
  if (!r.robots.length) return `<p class="today-note">No robots found in ~/Library/LaunchAgents.</p>`;
  const by = (g) => r.robots.filter((b) => rbGroup(b) === g);
  let html = bvOthersHtml(r.robots); // browsers no chat or running robot shows (browserview.js)
  for (const [g, label] of RB_GROUPS) {
    const rows = by(g);
    if (rows.length) html += `<div class="rb-glabel">${esc(label)}</div><div class="rb-grp">${rows.map(rbRow).join("")}</div>`;
  }
  const ok = by("ok");
  if (ok.length) {
    html += `<div class="rb-glabel">Healthy</div><div class="rb-grp"><button type="button" class="rb-item rb-fold" data-rb-fold aria-expanded="${!robotsFold}">` +
      `<span class="rb-dot rb-ok"></span><span class="rb-name">${ok.length} healthy</span><span class="rb-line">${robotsFold ? "Show" : "Hide"}</span>` +
      `${RB_CHEV}</button>${robotsFold ? "" : ok.map(rbRow).join("")}</div>`;
  }
  return html + `<p class="today-note">Read ${esc(centralTime(r.at))}, ${esc(CRCentral.label)}. Reading only: start or stop a robot in Terminal.</p>` + rbServer(r.serverLink);
}
// The server's robots are not listed here: the user's own site already shows each one's health (the user's ruling
// 2026-11-06: "just link to the page"). Config serverRobotsUrl (https only, checked in main); none → no link. A plain
// link: the Mac opens it in the browser (main.js setWindowOpenHandler), the phone in a new tab; nothing is read from it.
function rbServer(link) {
  return typeof link === "string" && /^https:\/\//.test(link)
    ? `<a class="rb-link rb-server" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Server robots</a>` : "";
}

// One robot's page (ruled 2026-11-06 3:02 PM CST: "doesn't look amazing"): what it is for, in its lane's words; a
// status card tinted by its state (the word, how long or when, and Watch while its browser is open); the facts in a
// card; then the actions.
function rbSince(b) {
  const word = RB_WORD[b.health] || b.health, line = b.line || "";
  if (line === word) return "";
  if (line.startsWith(word + " · ")) { const rest = line.slice(word.length + 3); return b.health === "running" && /\d/.test(rest) ? "for " + rest : rest; }
  return line.endsWith(" · " + word) ? line.slice(0, -(word.length + 3)) : line;
}
function robotPageHtml(b) {
  if (!b) return `<p class="today-note">That robot is gone from the list.</p>`;
  const fact = (k, v) => (v ? `<div class="rb-fact"><span>${esc(k)}</span><span>${esc(v)}</span></div>` : "");
  const owner = b.owner ? shortName(b.owner) : "";
  const waiting = b.health === "waiting"; // fixed, its next run not yet seen: quiet, no second ask
  const result = waiting ? b.why || "" : b.note || b.why || ""; // a healthy robot's "OK" is already the status card's word
  const watch = bvWatchHtml(b), since = rbSince(b);
  let html = b.purpose ? `<p class="rb-purpose">${esc(b.purpose)}</p>` : "";
  html += `<div class="rb-state rb-st-${esc(b.health)}"><span class="rb-dot rb-${esc(b.health)}"></span>` +
    `<span class="rb-state-t"><b>${esc(RB_WORD[b.health] || b.health)}</b>${since ? `<span>${esc(since)}</span>` : ""}</span>${watch}</div>`;
  const ownerWords = b.app ? (owner ? owner + " · in this app" : "In this app") : owner || (b.unregistered ? "Owner unregistered" : "");
  html += `<div class="rb-facts">${fact("Schedule", b.schedule)}${fact("Last run", b.lastRun ? rbWhen(b.lastRun) + " " + CRCentral.label : "No run seen yet")}` +
    `${fact("Result", result)}${fact("Owner", ownerWords)}</div>`;
  const acts = [];
  const f = b.fix, note = robotsNote[b.id];
  if (f && f.busy) {
    acts.push(`<button type="button" class="rb-act" disabled>${esc(f.text)}</button>`);
  } else if (b.ask && b.owner && !waiting) {
    acts.push(`<button type="button" class="rb-act rb-primary" data-rb-fix="${esc(b.id)}" title="Sends ${esc(owner)} a message about it; the chat stays closed">Have ${esc(owner)} fix it</button>`);
  }
  if (f && (f.busy || f.open) && b.owner) acts.push(`<button type="button" class="rb-link" data-rb-chat="${esc(b.owner)}">Open chat</button>`);
  if (b.hasLogs && !window.CR_PHONE) acts.push(`<button type="button" class="rb-link" data-rb-logs="${esc(b.id)}" title="Shows its log file in Finder">Show log</button>`);
  if (acts.length) html += `<div class="rb-acts">${acts.join("")}</div>`;
  if (f && !f.busy && !waiting) html += `<p class="rb-said rb-tone-${esc(f.tone || "none")}">${esc(f.text)}</p>`;
  else if (note) html += `<p class="rb-said rb-tone-bad">${esc(note)}</p>`;
  if (b.unregistered) html += `<p class="today-note">No lane is listed for this robot in the project's owner registry, so there is no one to ask.</p>`;
  return html;
}

function robotsBodyHtml() {
  if (!robotsPage) return robotsListHtml(robotsData);
  return robotPageHtml(robotsData && robotsData.robots.find((x) => x.id === robotsPage));
}

function robotsHead() {
  const el = robotsEl;
  if (!el) return;
  const b = robotsPage && robotsData && robotsData.robots.find((x) => x.id === robotsPage);
  el.querySelector("[data-rb-title]").textContent = robotsPage ? (b ? b.name : "Robot") : "Robots";
  const back = el.querySelector("[data-rb-back]");
  back.hidden = !robotsPage && !robotsFrom;
  back.querySelector("span").textContent = robotsPage ? "Robots" : "Settings";
  back.setAttribute("aria-label", robotsPage ? "Back to Robots" : "Back to Settings");
  const sum = el.querySelector("[data-rb-sum]");
  if (robotsPage || !robotsData) { sum.textContent = ""; return; }
  const bad = robotsData.robots.filter((x) => ["failed", "notloaded", "stale"].includes(x.health)).length;
  sum.textContent = `${robotsData.robots.length} robots · ${bad ? `${bad} need${bad === 1 ? "s" : ""} a look` : "all OK"}`;
}

function robotsDraw(force) {
  const body = robotsEl && robotsEl.querySelector("[data-rb-body]");
  if (!body) return;
  const html = robotsBodyHtml();
  robotsHead();
  if (force || robotsDrawn !== html) { robotsDrawn = html; body.innerHTML = html; }
}

async function robotsRead() {
  const el = robotsEl;
  let r = null;
  try { r = await window.cr.robots(); } catch { r = null; }
  if (robotsEl !== el) return;
  if (r || !robotsData) robotsData = r;
  robotsDraw();
  // While a fix is under way, look again every 10 s; else every 30 s (main reads launchd at most every 5 s).
  clearTimeout(robotsTimer);
  const busy = !!(robotsData && robotsData.robots.some((b) => b.fix && b.fix.busy));
  robotsTimer = setTimeout(() => { if (robotsEl === el) robotsRead(); }, busy ? 10000 : 30000);
}

let robotsFrom = null; // the Settings page Robots was opened from: Back at its top returns there (settings-menu.js)
async function showRobots() {
  const from = typeof smTake === "function" ? smTake() : null;
  closeMenu();
  closeRobots();
  robotsFrom = from;
  robotsPage = ""; robotsFold = true;
  robotsEl = document.createElement("div");
  robotsEl.className = "today-wrap"; robotsEl.setAttribute("role", "dialog"); robotsEl.setAttribute("aria-label", "Robots");
  robotsEl.innerHTML = `<div class="today-veil" data-rb-close></div><div class="today-panel rb-panel"><div class="today-head rb-head">` +
    `<button type="button" class="rb-back" data-rb-back hidden aria-label="Back to Robots">${RB_BACK}<span>Robots</span></button>` +
    `<b data-rb-title>Robots</b><span class="rb-sum" data-rb-sum></span><button type="button" class="today-x" data-rb-close aria-label="Close">Done</button></div>` +
    `<div data-rb-body><p class="today-note">Loading…</p></div></div>`;
  document.body.appendChild(robotsEl);
  await robotsRead();
}
function closeRobots() { clearTimeout(robotsTimer); robotsTimer = null; robotsEl?.remove(); robotsEl = null; robotsData = null; robotsPage = ""; robotsDrawn = ""; robotsFrom = null; }
// Back at Robots' top, opened from Settings: Settings again, on the page it came from.
function robotsBack() { if (robotsPage) { robotsGo(""); return; } const from = robotsFrom; closeRobots(); if (from) smResume(from); }
function robotsGo(id) {
  robotsPage = id || "";
  robotsDraw(true);
  const body = robotsEl && robotsEl.querySelector("[data-rb-body]");
  if (body) body.scrollTop = 0;
}
// A browser came, went or turned its view on or off while the panel is open: its Watch buttons follow.
function robotsRedraw() { if (robotsEl && robotsData) robotsDraw(); }

// "Have X fix it": main sends it and keeps the state; the chat stays closed (ruled 2026-11-05 10:10 PM CST). The
// button shows "Sending to X…" at once; main's answer replaces it ("X is fixing…", "X is busy: sent when free", or
// the refusal in place). Never a fallback draft.
async function fixRobot(id) {
  const b = robotsData && robotsData.robots.find((x) => x.id === id);
  if (!b || !b.owner || !b.ask) return;
  delete robotsNote[id];
  b.fix = { busy: true, text: `Sending to ${shortName(b.owner)}…`, tone: "", open: false };
  robotsDraw();
  let r = null;
  try { r = await window.cr.robotFix(id); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
  if (r && r.ok && r.fix) b.fix = r.fix;
  else { b.fix = null; robotsNote[id] = `Not sent: ${(r && r.error) || "the Mac did not answer."}`; }
  robotsDraw();
  robotsRead();
}

async function robotLogs(id) {
  let r = null;
  try { r = await window.cr.robotLogs(id); } catch { r = null; }
  if (!r || !r.ok) { robotsNote[id] = (r && r.error) || "Could not show its log."; robotsDraw(); }
}

document.addEventListener("click", (e) => {
  if (e.target.closest?.("[data-robots]")) { showRobots(); return; }
  if (!robotsEl || !robotsEl.contains(e.target)) return;
  const t = e.target.closest?.("[data-rb-open],[data-rb-fold],[data-rb-back],[data-rb-fix],[data-rb-chat],[data-rb-logs],[data-rb-close]");
  if (!t) return;
  e.stopPropagation();
  if (t.dataset.rbOpen) robotsGo(t.dataset.rbOpen);
  else if (t.hasAttribute("data-rb-fold")) { robotsFold = !robotsFold; robotsDraw(); }
  else if (t.hasAttribute("data-rb-back")) robotsBack();
  else if (t.dataset.rbFix) fixRobot(t.dataset.rbFix);
  else if (t.dataset.rbChat) { const k = t.dataset.rbChat; closeRobots(); openHere(k); }
  else if (t.dataset.rbLogs) robotLogs(t.dataset.rbLogs);
  else closeRobots();
});
document.addEventListener("keydown", (e) => {
  if (!robotsEl || e.key !== "Escape") return;
  e.stopImmediatePropagation();
  robotsBack();
}, true);

// Settings → Robots, on both doors (settings-menu.js), with the count of robots that need a look; the row opens the panel.
const robotsBadge = () => (robotsView && robotsView.problems ? `<span class="rb-badge${robotsView.alert ? " alert" : ""}">${robotsView.problems}</span>` : "");
settingsSection({ id: "mac", label: "Robots", go: 'data-robots title="Your Mac automations: schedule, last run, health"', badge: robotsBadge,
  html: () => `<button type="button" class="sm-row" data-robots title="Your Mac automations: schedule, last run, health"><span class="sm-l">Robots…</span>` +
    `<span class="sm-s">${robotsBadge()}</span></button>` });

// Loaded after the first snapshot (renderer/addons.js): take it now and redraw the rail with the robots group.
(window.crAddonReady = window.crAddonReady || {}).robots = (s) => { robotsTake(s); if (typeof renderRail === "function") renderRail(); };
