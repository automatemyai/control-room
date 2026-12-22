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
function openRobot(id) { showRobots(id); }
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
  return html + `<p class="today-note">Read ${esc(centralTime(r.at))}.</p>` + rbServer(r.serverLink);
}
// The server's robots are not listed here: the user's own site already shows each one's health (the user's ruling
// 2026-11-06: "just link to the page"). Config serverRobotsUrl (https only, checked in main); none → no link. A plain
// link: the Mac opens it in the browser (main.js setWindowOpenHandler), the phone in a new tab; nothing is read from it.
function rbServer(link) {
  return typeof link === "string" && /^https:\/\//.test(link)
    ? `<a class="rb-link rb-server" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Server robots</a>` : "";
}

// One robot's page, an iOS Settings detail page (ruled 2026-12-10 8:01 PM CST: no box in a box, no raw paths): the
// status as a large word with its icon (and Watch while its browser is open), what it is for under it; what needs a look
// as plain rows (label left, value right); the facts as rows; Open chat and Show log as rows; the one full-width
// primary button last.
const RB_ICON = {
  ok: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor"/><path d="m7 12.5 3.2 3.2L17 9" fill="none" stroke="var(--bg)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  look: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor"/><path d="M12 6.5v7" stroke="var(--bg)" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="17.3" r="1.4" fill="var(--bg)"/></svg>',
  wait: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor"/><path d="M12 6.8V12l3.4 2.2" fill="none" stroke="var(--bg)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  running: '<span class="sk-spin" aria-hidden="true"></span>',
};
const RB_ICON_OF = { ok: "ok", failed: "look", notloaded: "look", stale: "look", running: "running", tested: "wait", waiting: "wait" };
function rbSince(b) {
  const word = RB_WORD[b.health] || b.health, line = b.line || "";
  if (line === word) return "";
  if (line.startsWith(word + " · ")) { const rest = line.slice(word.length + 3); return b.health === "running" && /\d/.test(rest) ? "for " + rest : rest; }
  return line.endsWith(" · " + word) ? line.slice(0, -(word.length + 3)) : line;
}
function robotPageHtml(b) {
  if (!b) return `<p class="today-note">That robot is gone from the list.</p>`;
  const row = (k, v) => (v ? `<div class="rb-ir"><span class="rb-ir-k">${esc(k)}</span><span class="rb-ir-v">${esc(v)}</span></div>` : "");
  const textRow = (t) => `<div class="rb-ir rb-ir-text">${esc(t)}</div>`;
  const group = (label, rows) => (rows ? `${label ? `<div class="rb-glabel">${esc(label)}</div>` : ""}<div class="rb-ig">${rows}</div>` : "");
  const owner = b.owner ? shortName(b.owner) : "";
  const waiting = b.health === "waiting"; // fixed, its next run not yet seen: quiet, no second ask
  const result = waiting ? b.why || "" : b.note || b.why || ""; // a healthy robot's "OK" is already the status word
  const watch = bvWatchHtml(b), since = rbSince(b);
  let html = `<div class="rb-page"><div class="rb-hero rb-st-${esc(b.health)}"><span class="rb-hero-i">${RB_ICON[RB_ICON_OF[b.health]] || RB_ICON.look}</span>` +
    `<span class="rb-hero-t"><b>${esc(RB_WORD[b.health] || b.health)}</b>${since ? `<span>${esc(since)}</span>` : ""}</span>${watch}</div>`;
  if (b.purpose) html += `<p class="rb-purpose">${esc(b.purpose)}</p>`;
  // What needs a look: the self-check's failing checks as one group each (items as rows), else the result's words.
  const probs = !waiting && Array.isArray(b.problems) ? b.problems : [];
  if (probs.length) {
    for (const p of probs) {
      const items = Array.isArray(p.items) ? p.items : [];
      html += group(p.name, items.map((it) => (it.value ? row(it.label, it.value) : textRow(it.label))).join("") || textRow("Needs a look"));
    }
  } else if (result) html += group("Result", textRow(result));
  const ownerWords = b.app ? (owner ? owner + " · in this app" : "In this app") : owner || (b.unregistered ? "No owner lane" : "");
  html += group(probs.length || result ? "Details" : "", row("Schedule", b.schedule) +
    row("Last run", b.lastRun ? rbWhen(b.lastRun) : "No run yet") + row("Owner", ownerWords));
  const f = b.fix, note = robotsNote[b.id];
  const links = [];
  if (f && (f.busy || f.open) && b.owner) links.push(`<button type="button" class="rb-ir rb-ir-go" data-rb-chat="${esc(b.owner)}"><span class="rb-ir-k">Open chat</span>${RB_CHEV}</button>`);
  if (b.hasLogs && !window.CR_PHONE) links.push(`<button type="button" class="rb-ir rb-ir-go" data-rb-logs="${esc(b.id)}" title="Shows its log file in Finder"><span class="rb-ir-k">Show log</span>${RB_CHEV}</button>`);
  html += group("", links.join(""));
  if (f && f.busy) html += `<button type="button" class="rb-cta" disabled>${esc(f.text)}</button>`;
  else if (b.ask && b.owner && !waiting) html += `<button type="button" class="rb-cta" data-rb-fix="${esc(b.id)}">Have ${esc(owner)} fix it</button>`;
  if (f && !f.busy && !waiting) html += `<p class="rb-said rb-tone-${esc(f.tone || "none")}">${esc(f.text)}</p>`;
  else if (note) html += `<p class="rb-said rb-tone-bad">${esc(note)}</p>`;
  return html + `</div>`;
}

function robotsBodyHtml() {
  if (!robotsPage) return robotsListHtml(robotsData);
  return robotPageHtml(robotsData && robotsData.robots.find((x) => x.id === robotsPage));
}

// The page's one header is Settings' own (smSetHead): on a robot's page it reads that robot's name and "‹ Robots".
function robotsHead() {
  if (!robotsEl || typeof smSetHead !== "function") return;
  const b = robotsPage && robotsData && robotsData.robots.find((x) => x.id === robotsPage);
  smSetHead(robotsEl, robotsPage ? (b ? b.name : "Robot") : "", robotsPage ? "Robots" : "");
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
  robotsTimer = setTimeout(() => { if (robotsEl === el && el.isConnected) robotsRead(); else if (robotsEl === el) closeRobots(); }, busy ? 10000 : 30000);
}

// Robots is a Settings page on both doors (ruled 2026-12-09 5:02 PM CST): its own overlay is gone. showRobots opens
// Settings on it; robotsMount (the section's fill) draws into the page; id opens that robot's page within it.
let robotsWant = "";
function showRobots(id = "") { robotsWant = id || ""; openSettingsAt("mac"); }
function robotsMount(host) {
  clearTimeout(robotsTimer); robotsTimer = null;
  robotsEl = host; robotsData = null; robotsDrawn = "";
  robotsPage = robotsWant; robotsWant = ""; robotsFold = true;
  robotsRead();
}
const robotsShellHtml = () => `<div class="rb-inpage" data-rb-host><div data-rb-body><p class="today-note">Loading…</p></div></div>`;
function closeRobots() { clearTimeout(robotsTimer); robotsTimer = null; robotsEl = null; robotsData = null; robotsPage = ""; robotsDrawn = ""; }
// Settings' Back while on a robot's page: the list. At the list it is Settings' own (false).
function robotsBack() { if (!robotsPage) return false; robotsGo(""); return true; }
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

// A click inside the Robots page (the section's click, before Settings' own handling): true = handled, Settings stays.
function robotsClick(e) {
  const t = robotsEl && robotsEl.contains(e.target) && e.target.closest("[data-rb-open],[data-rb-fold],[data-rb-fix],[data-rb-chat],[data-rb-logs]");
  if (!t) return false;
  if (t.dataset.rbOpen) robotsGo(t.dataset.rbOpen);
  else if (t.hasAttribute("data-rb-fold")) { robotsFold = !robotsFold; robotsDraw(); }
  else if (t.dataset.rbFix) fixRobot(t.dataset.rbFix);
  else if (t.dataset.rbLogs) robotLogs(t.dataset.rbLogs);
  else if (t.dataset.rbChat) { const k = t.dataset.rbChat; closeRobots(); closeMenu(); openHere(k); }
  return true;
}
// Esc on a robot's own page goes back to the list; on the list it closes Settings as anywhere else.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !robotsEl || !robotsEl.isConnected || !robotsPage) return;
  e.stopImmediatePropagation();
  robotsBack();
}, true);

// Settings → Robots, on both doors (settings-menu.js), with the count of robots that need a look; the row opens the panel.
const robotsBadge = () => (robotsView && robotsView.problems ? `<span class="rb-badge${robotsView.alert ? " alert" : ""}">${robotsView.problems}</span>` : "");
settingsSection({ id: "mac", label: "Robots", badge: robotsBadge,
  html: robotsShellHtml,
  fill: (el) => { const host = el.querySelector("[data-rb-host]"); if (host) robotsMount(host); },
  back: () => !!robotsEl && robotsEl.isConnected && robotsBack(),
  click: (e) => (robotsClick(e) ? "keep" : undefined) });

// Loaded after the first snapshot (renderer/addons.js): take it now and redraw the rail with the robots group.
(window.crAddonReady = window.crAddonReady || {}).robots = (s) => { robotsTake(s); if (typeof renderRail === "function") renderRail(); };
