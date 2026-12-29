"use strict";
// Switchboard renderer: the sidebar of agents and 1–8 chat panes (two rows at most, CRSizes grid). The chat log is chat.js, the composer
// compose.js, the permission/question card card.js, the broadcast sheet bcast.js and its replies bcast-replies.js; shared helpers are util.js. Markup and interactions follow the
// approved mockup (lane-deck.html). Everything shown from a transcript is untrusted text and goes through esc().

const S = globalThis.CRState;
const MAX_SPLITS = 8; // CRSizes.GRID.max: four a row, two rows

let roster = [];
let byKey = {};
let agents = {};          // key -> record + { running, subtitle }
let muted = {};
let leadKey = null;        // the lead agent's key (the integrator add-on), else null
let holdSends = "";       // config holdSends: the live sends Hold names ("" = the default list)
let promptOver = {};      // config prompts: a team's own saved-message texts and card hints, by id ({} = the built-in wording)
let groupNames = { agents: "Agents", desk: "Desk" }; let phoneSet = true; let modelSwitch = true; let lanesRestart = true; let restarterOffer = false; let restarterError = ""; let loginError = ""; let notifyError = ""; // lanesRestart: a lanes watchdog restarts stopped agents (snapshot restarts); modelSwitch: config watchdogDir is set, so a model pick can be carried out (snapshot); config groupNames: the sidebar's two headings; phoneSet: config phoneHost is set (snapshot)
let tmuxOk = true;
let usage = null;          // plan usage (5-hour, 7-day), null when the plan reports none
let settings = { theme: "studio", railWidth: 272 };
const items = {};         // key -> chat items
let panes = [];           // keys shown, the top row left to right, then the bottom row
let paneTop = null;       // how many of them stand in the top row (CRSizes.gridFit; null or panes.length: one row)
let focusedId = null;
let lastWorking = {};      // key -> working flag last drawn in its pane
let lastSubs = {};         // key -> running sub-agent ids (and peers waited on) last drawn in its pane

// A linked Mac's view (the link add-on, SPEC "Linked Switchboards" › Stage 2 piece C): null = This Mac. While set, the
// sidebar and panes show that Mac's agents (reads and the user's message, nothing else), under keys "<key>@<Mac>" (addons/link/renderer.js lkApply).
let linkView = null;
const isLinked = (k) => !!linkView && typeof k === "string" && k.length > linkView.length + 1 && k.endsWith("@" + linkView);

const rec = (k) => agents[k] || S.initialRecord();
const lookOf = (k) => S.look(rec(k), !!muted[k]);

// ---------- Sidebar ----------

// During a flush the rows regroup (flushview.js): headers, order and each row's stage come from there.
// One row on every surface (ruled 2026-11-05 8:01 AM CST; S.rowModel): line 1 the name and ONE time on the right;
// line 2 the status label in its color, the newest message, and the chips at its right.
// While the user's button is down on the rail, a rebuild waits for the release: a row replaced between press and release
// never gets the click (2026-11-09, "some clicks on sidebar lanes don't work"). Capped so a lost release cannot freeze it.
const railHold = { down: false, pending: false, timer: null };
function railRelease() {
  if (!railHold.down) return;
  railHold.down = false; clearTimeout(railHold.timer);
  if (railHold.pending) { railHold.pending = false; setTimeout(() => renderRail(), 0); } // after the click has fired
}
document.getElementById("rows").addEventListener("pointerdown", () => {
  railHold.down = true; clearTimeout(railHold.timer); railHold.timer = setTimeout(railRelease, 1500);
});
window.addEventListener("pointerup", railRelease);
window.addEventListener("pointercancel", railRelease);
window.addEventListener("blur", railRelease);

// The mode mark on every row, both doors (CRUi.rowModeBadge; SPEC "Mode on every row"): the bolt runs without stopping
// to ask, the pencil or hand stops for his OK; a click flips it as the composer's Mode button does (compose.js).
// On the phone it only shows (reported 2026-12-15 7:51 PM CST: a thumb aiming for the row flipped the mode): no
// data-rowmode, so the tap opens the agent like the rest of its row; the mode changes in the chat's + sheet.
function rowModeHtml(k) {
  const b = CRUi.rowModeBadge(shownMode(k), MODE_LABEL);
  if (!b) return "";
  const inner = b.cls === "switching" ? '<span class="spin"></span>' : ICON[b.icon];
  if (window.CR_PHONE) return `<span class="rmode ${b.cls}" role="img" aria-label="${esc(b.label || b.tip)}">${inner}</span>`;
  return `<span class="rmode ${b.cls}" role="button" tabindex="0" data-rowmode="${esc(k)}" title="${esc(b.tip)}" aria-label="${esc(b.tip)}">${inner}</span>`;
}

function renderRail() {
  if (railHold.down) { railHold.pending = true; return; }
  const order = CRUi.sidebarOrder(roster).map((a) => a.key), before = Motion.railColors(), places = flipMeasure();
  renderTracker();
  // The Inbox entry (desk.js) is pinned above the groups while a desk link is saved.
  const rowsEl = document.getElementById("rows");
  CRHold.keepFocus(rowsEl, () => { rowsEl.innerHTML = (linkView ? "" : inboxEntryHtml()) + railGroups().map(({ label, list, gid }) =>
    `<div class="group"${gid ? ` data-gid="${gid}"` : ""}>${esc(label)}${gid ? `<span class="gcount">${list.length}</span>` : ""}</div>` + list.map((a) => {
      const r = rec(a.key), m = !!muted[a.key], model = modelOf(a.key);
      const cls = ["row", lookOf(a.key), a.letter ? "has-letter" : "", focusedId === a.key ? "focused" : "",
        panes.includes(a.key) ? "split" : "", m ? "muted" : "", r.running ? "" : "offline"].filter(Boolean).join(" ") + stageClass(a.key);
      const n = order.indexOf(a.key) + 1;
      return `<button class="${cls}" data-id="${esc(a.key)}" aria-label="${esc(a.name)}"${n <= 9 ? ` title="${esc(a.name)} · ⌘${n}"` : ""}>
        <span class="lead">${a.letter ? `<span class="mono">${esc(a.letter)}</span>` : ""}<span class="dot"${phase(2600)}></span></span>
        <span class="l1"><span class="name">${esc(a.name)}</span>${timeHtml(model.time)}</span>
        <span class="side">${isLinked(a.key) ? (typeof lkBcMark === "function" ? lkBcMark(a.key) : "") : bcMarkHtml(a.key)}${rowModeHtml(a.key)}${ctxHtml(r.ctx, true)}<span class="mute" role="button" tabindex="0" data-mute="${esc(a.key)}" aria-label="${m ? "Muted" : "Mute"}" title="${m ? "Muted: shows only working and needs you. Click to unmute" : "Mute: show only working and needs you"}">${m ? ICON.bellOff : ICON.bell}</span></span>
        <span class="l2${fitCls(lineFit(a.key, r, model))}">${line2Html(a.key, model)}${waitPillHtml(model.chip)}${activityChipHtml(a.key, r, !!(model.chip || mailChipHtml(a.key) || outsideChipHtml(a.key) || connChipHtml(a.key)))}${mailChipHtml(a.key)}${outsideChipHtml(a.key)}${connChipHtml(a.key)}</span>
      </button>`;
    }).join("")).join("") + (linkView ? (typeof lkRobotsHtml === "function" ? lkRobotsHtml() : "") : typeof robotsRailHtml === "function" ? robotsRailHtml() : ""); }); // robots running or needing a look (robots.js); focus kept (CRHold)
  flipPlay(places);
  Motion.railSettle(before, lookOf);
  bcAfterRail();
  renderNotice(); // tmux not answering, and the self-check banner (selfcheck.js)
  renderUsage();
  if (typeof lkRailDraw === "function") lkRailDraw(); // the Mac picker atop the sidebar (the link add-on)
}

const TANK_DOOR = '<button type="button" class="u-tank" data-aq-tank-door aria-label="Just the tank" title="Just the tank"><svg width="18" height="12" viewBox="0 0 18 12" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 6c2.2-3.3 5-4.5 7.8-4.5 3 0 5.6 1.8 6.9 4.5-1.3 2.7-3.9 4.5-6.9 4.5-2.8 0-5.6-1.2-7.8-4.5z"/><path d="M5.2 3.6 3 1.5v9l2.2-2.1"/><circle cx="12.6" cy="5.4" r=".7" fill="currentColor" stroke="none"/></svg></button>';
// Plan usage as one small chip (tidy-up 3+4, his yes 11:39 PM CST 2026-11-26): the account's mark, then Session % and
// Week % each over a thin bar. Mac: one line at the sidebar's foot; the phone: the header's left, where the big title was.
// Its box (.upop) holds what the old foot meters said: whose plan (a click opens the account screen), each meter with its
// reset time, "as of" when old. Mac: hover shows it, a click pins it; the phone: a tap opens it, a tap outside shuts it.
// Hidden entirely when the status line reports no limits and no account is known.
function renderUsage() {
  const el = document.getElementById("usage"), list = CRUsage.meters(usage);
  // Whose plan heads the box ("Claude · margaret@"; account.js), clickable: it opens the account screen. The meters
  // are only ever the live account's (main, account.js usageFor): none yet after a switch says so.
  const head = typeof accountUsageHtml === "function" ? accountUsageHtml() : "";
  el.hidden = !list.length && !head;
  if (el.hidden) el.classList.remove("pin");
  const age = CRUsage.asOf(usage); // the newest status file is old: say when it was read
  const none = !list.length && head ? `<div class="u-none">No reading yet for ${esc(acctView.liveShort)}</div>` : "";
  // With the Aquarium on, a faint fish under the last meter opens Just the tank (ruled 7:33 PM CST 2026-11-14: press
  // and hold on the iPhone fought its text selection; "a small nondescript sort of transparent fish icon under the weekly
  // usage bar"). Both doors; the mail views have no tank. It now sits in the chip's box, under the week meter.
  const aq = settings.theme === "aquarium" && !!globalThis.AquaTank;
  const ageTxt = `<span${age ? "" : ' aria-hidden="true"'}>${age ? esc(age) : "&nbsp;"}</span>`;
  const box = head + none + list.map((m) => `<div class="u${m.pct >= CRUsage.CTX_RED ? " red" : ""}"><span>${esc(m.label)}</span><b>${Math.round(m.pct)}%</b>` +
    `<i style="--p:${m.pct}%"></i><em>${esc(m.reset)}</em></div>`).join("") + (list.length && (age || aq) ? `<div class="u-age">${ageTxt}${aq ? TANK_DOOR : ""}</div>` : "");
  const mark = acctView && acctView.live ? CRUsage.initials(acctView.live) : "";
  const short = list.map((m) => ({ k: m.label.startsWith("Week") ? "W" : "S", m }));
  const say = list.map((m) => `${m.label.replace(" · 5 hr", "")} ${Math.round(m.pct)}%`).join(", ");
  const pin = el.classList.contains("pin");
  const chip = `<button type="button" class="uchip" data-u-chip aria-expanded="${pin}" aria-label="Plan usage${say ? ": " + esc(say) : ""}">` +
    (mark ? `<span class="u-mark" aria-hidden="true">${esc(mark)}</span>` : "") +
    (short.length ? short.map(({ k, m }) => `<span class="u-g${m.pct >= CRUsage.CTX_RED ? " red" : ""}" aria-hidden="true"><span>${k} ${Math.round(m.pct)}%</span><i style="--p:${m.pct}%"></i></span>`).join("")
      : '<span class="u-g" aria-hidden="true"><span>No reading</span></span>') + "</button>";
  const html = chip + `<div class="upop" role="group" aria-label="Plan usage">${box}</div>`;
  if (el.dataset.key !== html) { el.dataset.key = html; el.innerHTML = html; } // a rebuild under the user's pointer would eat the click
}
// Pin or shut the chip's box; a click anywhere else shuts it (the click listener below).
function usagePin(on) {
  const el = document.getElementById("usage");
  if (!el || el.classList.contains("pin") === on) return;
  el.classList.toggle("pin", on);
  renderUsage();
}

// The row's ONE activity pill (CRActivity, ruled 2026-11-05 3:26 PM CST), both doors: helper agents, background tasks
// and the lane's browsers. One kind reads in words ("2 agents", "1 task", "Home Depot"); two or more, or a crowded line
// (a wait or mail chip beside it), as icons with counts. One spinner while an agent or task runs. The title (and a
// long-press on the phone) lists each item in words. The browser part opens the lane's chat with the live view
// enlarged when it is viewable (browserview.js); the rest is the row's own click.
const ACT_ICON = {
  agents: '<svg class="act-i" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M5 21a7 7 0 0 1 14 0"/></svg>',
  tasks: '<svg class="act-i" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 7 5 5-5 5"/><path d="M13 17h6"/></svg>',
  browsers: '<svg class="act-i" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
};
const WAIT_CLOCK = '<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
// Line 2 must always fit (ruled 3:26 PM CST): with two or more of the wait chip, the activity pill and the mail chip,
// the line is "packed": the wait chip shows a clock and the letter, the pill icons with counts, the mail chip its icon
// and count. Their words stay in each title.
// wshort: the wait pill alone in its short form (CRActivity.waitShort: a long label beside it).
function lineFit(k, r, m) {
  const others = (CRActivity.activityOf(r, bvForChat(k)) ? 1 : 0) + (mailChipHtml(k) ? 1 : 0) + (outsideChipHtml(k) ? 1 : 0) + (connChipHtml(k) ? 1 : 0), n = (m.chip ? 1 : 0) + others;
  return { crowd: !!(m.chip || CRActivity.activityOf(r, bvForChat(k))), pack: n >= 2,
    wshort: !!m.chip && CRActivity.waitShort({ label: m.label || "", wait: m.chip.text, others }) };
}
const fitCls = (f) => (f.crowd ? " crowd" : "") + (f.pack ? " pack" : "") + (f.wshort ? " wshort" : "");
function activityChipHtml(k, r, crowded) {
  const a = CRActivity.activityOf(r, typeof bvForChat === "function" ? bvForChat(k) : []);
  if (!a) return "";
  const spin = a.spinning ? `<span class="spin" aria-hidden="true"${phase(900)}></span>` : "";
  const bAttrs = `data-bv-lane="${esc(k)}" role="button" tabindex="0"`;
  if (a.kinds.length === 1 && !crowded) {
    const solo = a.kinds[0] === "browsers";
    return `<span class="subchip act${solo ? " act-b" : ""}" title="${esc(a.title)}" data-act-title="${esc(a.title)}"${solo ? " " + bAttrs : ""}>` +
      `${spin}${solo ? ACT_ICON.browsers : ""}<span class="act-w">${esc(a.words)}</span></span>`;
  }
  const part = (kind, n) => `<span class="act-k">${ACT_ICON[kind]}${n > 1 || kind !== "browsers" ? `<b>${n}</b>` : ""}</span>`;
  const parts = [a.agents ? part("agents", a.agents) : "", a.tasks ? part("tasks", a.tasks) : "",
    a.browsers.length ? `<span class="act-k act-b" ${bAttrs}>${ACT_ICON.browsers}${a.browsers.length > 1 ? `<b>${a.browsers.length}</b>` : ""}</span>` : ""].filter(Boolean);
  return `<span class="subchip act act-icons" title="${esc(a.title)}" data-act-title="${esc(a.title)}">${spin}${parts.join("")}</span>`;
}

// The same pill in the open chat's header, beside the status words (ruled 2026-11-05 8:14 PM CST: "1 task going in
// list but not on chat"), both doors: the row's words form, and its icons-with-counts form shown instead in a pane
// 300px or narrower (browserview.css). Redrawn with the header line on every state push (refreshPanes), so it
// follows the row; same title, long-press and globe click as the row's.
// The wait pill comes first here too (the row's order), its short form in a narrow pane (browserview.css).
function headActHtml(k) {
  const r = rec(k), a = CRActivity.activityOf(r, typeof bvForChat === "function" ? bvForChat(k) : []), wait = waitPillHtml(modelOf(k).chip);
  if (!a) return wait;
  if (a.kinds.length > 1) return wait + activityChipHtml(k, r, true);
  return wait + `<span class="hd-long">${activityChipHtml(k, r, false)}</span><span class="hd-short">${activityChipHtml(k, r, true)}</span>`;
}
const actKey = (html) => html.replace(/ style="animation-delay:-\d+ms"/g, ""); // the spinner's phase is not a change

// This lane's row model (S.rowModel): its flush stage words while the view is grouped (flushview.js), the open
// dialog's words from r.dialog. The rows and the chat headers on both surfaces read only this.
function modelOf(k) {
  const l = flushLane(k);
  return S.rowModel(rec(k), { running: rec(k).running, labelOf: shortName, stage: l && l.stage ? stageText(l) : null, peerOf: (p) => agents[p] || null,
    tasks: CRActivity.tasksOf(rec(k), typeof bvForChat === "function" ? bvForChat(k) : []).length });
}

// The row's one time (tabular): a working step's or a wait's ticks every second (chat.js), a wait turns amber at its
// data-amber-at; anything else is when its newest event happened ("7:44", "Yesterday", "Tue", "Nov 2").
function timeHtml(t, cls = "rt") {
  if (!t) return "";
  const tick = t.since && t.fmt ? ` data-since="${t.since}" data-fmt="${t.fmt}"` : "", amber = t.amberAt && t.tone !== "amber" ? ` data-amber-at="${t.amberAt}"` : "";
  return `<span class="${cls} t-${t.tone}${t.stalled ? " amber" : ""}${tick ? " tick" : ""}"${tick}${amber}>${esc(t.text)}</span>`;
}

// Line two: the label in its tone (the flush stage keeps its lock or spinner, flushview.js stageHtml), then the newest
// message (bold while unread, like Messages). The label never ellipsizes before the preview does; alone it takes the
// whole line. The pills follow it, the wait pill first (waitPillHtml).
function line2Html(k, m) {
  const pv = m.preview ? `<span class="pv${m.strong ? " strong" : ""}${m.empty ? " pv-none" : ""}">${esc(m.preview)}</span>` : "";
  const label = m.kind === "stage" ? stageHtml(k)
    : m.label ? `<span class="lbl t-${m.tone}${stallCls(m)}${pv ? "" : " solo"}"${stallAt(m)}${m.title ? ` title="${esc(m.title)}"` : ""}>${esc(m.label)}${pv ? ":" : ""}</span>` : "";
  return label + pv;
}

// A working lane on one step for 10 min (S.STALL_MS): its label, time and header turn amber; amberAt turns them on
// the minute without a redraw (chat.js tick).
const stallCls = (m) => (m.stalled ? " amber" : "");
const stallAt = (m) => (m.amberAt ? ` data-amber-at="${m.amberAt}"` : "");

// The wait pill (S.waitPill; ruled 2026-11-05 10:16 PM CST): "Waiting on E +1" at line 2's right, first of the
// pills, on every state; the chat header shows the same pill. A packed line or a narrow row (container queries,
// browserview.css) shows the short form first ("⏱ E +1"). It turns amber from 15 min; a muted warning tint when a target is
// offline, paused or compacting (warn), the why in the title. Its title shows on hover, and on a long-press on the phone
// (data-act-title, browserview.js). A tap opens the lane it waits on (both doors); the rest of the row opens this one.
function waitPillHtml(c) {
  if (!c) return "";
  const open = byKey[c.target] ? ` role="button" tabindex="0" data-wait-lane="${esc(c.target)}"` : "";
  const amberAt = c.amber ? "" : ` data-amber-at="${c.amberAt}"`; // turns amber at 15 min without a redraw (chat.js tick)
  return `<span class="waitchip${c.amber ? " amber" : ""}${c.warn ? " warn" : ""}" title="${esc(c.title)}" data-act-title="${esc(c.title)}"${open}${amberAt}>` +
    `<span class="wc-long">${esc(c.text)}</span><span class="wc-short" aria-hidden="true">${WAIT_CLOCK}${esc(c.who + (c.more ? " +" + c.more : ""))}</span></span>`;
}

// The chat header's line under the name (desktop pane title and phone header alike): the row's label words and its
// time, never the preview ("Working · 2m", "Idle · 7:44", "Waiting on E · 12m", "Offline").
function headHtml(k) {
  const m = modelOf(k);
  return `<span class="hd t-${m.headTone}${stallCls(m)}"${stallAt(m)}${m.title ? ` title="${esc(m.title)}"` : ""}>${esc(m.head)}</span>${m.headTime && m.time ? " · " + timeHtml(m.time) : ""}`;
}

// ---------- Panes ----------

// A muted agent's chat says so beside its name (ruled 2026-12-15: muted is marked on every list and chat): a crossed
// bell, clicked to unmute. Nothing at all when not muted (the row's bell and menu mute it).
const paneMuteHtml = (k) => `<span class="pane-mute" data-pmute>${muted[k] ? `<span class="mute" role="button" tabindex="0" data-mute="${esc(k)}" aria-label="Muted" title="Muted: shows only working and needs you. Click to unmute">${ICON.bellOff}</span>` : ""}</span>`;

function paneHtml(k) {
  if (isInbox(k)) return inboxPaneHtml(); // the desk page, no chat (desk.js)
  const a = byKey[k];
  return `<section class="pane ${lookOf(k)}${focusedId === k ? " focused" : ""}" data-pane="${esc(k)}">
    <div class="pane-head window-drag">
      <div class="pane-title${panes.length > 1 ? " reorder" : ""}"${panes.length > 1 ? ` data-drag="${esc(k)}" title="Drag to move"` : ""}>${a.letter ? `<span class="mono">${esc(a.letter)}</span>` : ""}<b>${esc(a.name)}</b>${paneMuteHtml(k)}<span class="pane-st" data-pstatus>${headHtml(k)}</span><span class="hd-act" data-pact>${headActHtml(k)}</span></div>
      ${panes.length > 1 ? `<button class="ghost" data-close="${esc(k)}" title="Close split (⌘W)">${ICON.close}</button>` : ""}
    </div>
    <div class="log-wrap"${bvWrapAttrs(k)}><div class="log" data-log="${esc(k)}">${logHtml(k)}</div>
      <button class="jump" data-jump="${esc(k)}" title="Jump to latest" aria-label="Jump to latest" tabindex="-1">${ICON.arrowDown}<span class="jump-l">New messages</span></button>
      ${youJumpHtml(k)}
      <div class="bv-slot" data-bv-slot="${esc(k)}">${bvSlotHtml(k)}</div></div>
    ${isLinked(k) ? `<div class="runp-slot" data-runp="${esc(k)}">${runPanelHtml(k)}</div>${typeof lkFoot === "function" ? lkFoot(k) : ""}` : `<div class="runp-slot" data-runp="${esc(k)}">${runPanelHtml(k)}</div>
    <div class="ask-slot" data-ask="${esc(k)}">${askHtml(k)}</div>
    <div class="conn-slot" data-conn="${esc(k)}">${connHtml(k)}</div>
    <div class="start-slot" data-start="${esc(k)}">${startCardHtml(k)}</div>
    <div class="bgt-slot" data-bgt="${esc(k)}">${bgtHtml(k)}</div>
    ${composerHtml(k)}`}
  </section>`;
}

// Full rebuild: only when the set or order of panes changes.
function renderStage() {
  const stage = document.getElementById("stage");
  stage.querySelectorAll("[data-log]").forEach((el) => rememberPlace(el.dataset.log)); // chat.js: put back after
  if (!panes.length && !linkView && typeof obShown === "function" && obShown()) { deskSetStage(stage, obStageHtml()); obAfterDraw(); return; } // onboard.js: the first-open page
  if (!panes.length && linkView && typeof lkEmpty === "function") { deskSetStage(stage, `<div class="empty">${esc(lkEmpty())}</div>`); return; } // a linked Mac in view (the link add-on)
  if (!panes.length) { deskSetStage(stage, `<div class="empty">${esc(CRUi.emptyStage(roster.length, groupNames))}</div>`); return; }
  const chats = panes.filter((k) => !isInbox(k)); // the Inbox pane is the native Inbox view, no chat
  chats.forEach(resetLogWindow); // a chat opens on its newest page (chat.js)
  const top = CRSizes.gridFit(panes.length, paneTop); // two rows: a row line between them (sizePanes wires it)
  deskSetStage(stage, panes.map((k, i) => (i === top && i > 0 ? `<div class="rgrip" data-rgrip></div>` : "") + paneHtml(k)).join(""));
  chats.forEach((k) => {
    askDrawn[k] = JSON.stringify(rec(k).dialog || null); lastWorking[k] = rec(k).status === "working"; lastSubs[k] = subIds(k);
    const el = logEl(k); if (el) { writeTop(el, k, el.scrollHeight, "open-end"); Motion.baseline(k, el); }
  });
  watchLogs();
  panes.forEach(restorePlace); // scrolled up when the user left: the user's place, and the jump button counts what is new
  chats.forEach(loadRuns); // a linked Mac's chat too: its runs are read from the Mac that owns it (run.js runDoor)
  panes.forEach(deskMount); // the native Inbox view in the Inbox pane (desk.js)
  sizePanes(); // chat widths and the drag lines between them
}

// Light update after a state push: classes, header line, composer labels, dialog card; the log only when working flips.
function refreshPanes() {
  for (const k of panes) {
    const p = document.querySelector(`[data-pane="${CSS.escape(k)}"]`);
    if (!p) continue;
    if (isInbox(k)) { p.classList.toggle("focused", focusedId === k); inboxRefreshHead(); continue; }
    p.className = `pane ${lookOf(k)}${focusedId === k ? " focused" : ""}`;
    const st = p.querySelector("[data-pstatus]"), head = headHtml(k); if (st && st.dataset.key !== head) { st.dataset.key = head; st.innerHTML = head; }
    const pm = p.querySelector("[data-pmute]"); if (pm && !!pm.firstChild !== !!muted[k]) pm.outerHTML = paneMuteHtml(k);
    const pa = p.querySelector("[data-pact]"), act = headActHtml(k); if (pa && pa.dataset.key !== actKey(act)) { pa.dataset.key = actKey(act); pa.innerHTML = act; }
    if (isLinked(k)) { if (typeof lkDrawFoot === "function") lkDrawFoot(k); } // a linked Mac's chat: its own text box (the link add-on), no cards
    else {
      refreshComposerLabels(k);
      drawAsk(k);
      drawConn(k); // Connectors card (connectors.js)
      drawStart(k); // Start card of an agent that is not running (agentstart.js)
      drawBgt(k); // background-task row (bgtrow.js)
    }
    const working = rec(k).status === "working", subs = subIds(k);
    if (lastWorking[k] !== working || lastSubs[k] !== subs) { lastWorking[k] = working; lastSubs[k] = subs; renderLog(k); }
  }
}

function render() { renderRail(); renderStage(); saveLayout(); }
const subIds = (k) => (rec(k).subagents || []).map((a) => a.id).join(",") + "|" + Object.keys(rec(k).waitingOn || {}).join(",") +
  "|" + ((acctView && acctView.switches) || []).length + // a new account switch adds its note line to every chat
  "|" + (rec(k).modelSwitches || []).length; // a model switch adds one to its lane's

// A saved layout's top-row count for the chats kept from it (some may be gone): each kept chat stays in its row.
function layoutTop(L, kept) {
  if (!L || !Array.isArray(L.panes)) return null;
  const top = CRSizes.gridRows(L.panes, L.top)[0];
  const t = kept.filter((k) => top.includes(k)).length;
  return t > 0 && t < kept.length && kept.slice(0, t).every((k) => top.includes(k)) ? t : null;
}

// Which chats were open, in what order, and which had focus: restored on the next launch.
let savedLayout = "";
function saveLayout() {
  if (linkView) return; // only This Mac's open chats are remembered
  const top = CRSizes.gridFit(panes.length, paneTop);
  const v = JSON.stringify({ panes, focused: focusedId, top });
  if (v === savedLayout) return;
  savedLayout = v;
  window.cr.setSetting("layout", { panes: panes.slice(), focused: focusedId, top });
}

// ---------- Focus, open, split ----------

function focus(k) {
  focusedId = k;
  if (isLinked(k)) { window.cr.focus(null); if (typeof lkMark === "function") lkMark(k, "read"); return; } // no chat of this Mac's is in view; the look is marked read on the Mac that owns it (the link add-on)
  saveLayout();
  // The Inbox is no agent: main takes it as no chat in view and marks nothing read (validKey).
  window.cr.focus(k);
  window.cr.markRead(k);
  bcSawThread(k);
}

async function loadItems(k) {
  if (isLinked(k)) { if (typeof lkNewest === "function") lkNewest(k); return; } // over the link, by pages
  if (items[k] || isInbox(k)) return;
  items[k] = await window.cr.transcriptItems(k);
  renderLog(k, { forceBottom: true, quiet: true });
}

// A chat of This Mac asked for while a linked Mac shows (a find result, a notification): back to This Mac first.
const notInView = (k) => !!linkView && !isLinked(k) && typeof lkPick === "function";

function openHere(k) {               // click: show it in the focused pane
  if (notInView(k)) { lkPick(null, k); return; }
  if (!panes.includes(k)) { const i = panes.indexOf(focusedId); if (i >= 0) panes[i] = k; else panes.push(k); }
  focus(k); render(); loadItems(k);
}

// right-click menu or ⌘-click: add beside the focused pane (its row full: in the other row, CRSizes.gridBeside);
// other = true: in the other row ("Open below" / "Open above", CRSizes.gridOther).
function openSplit(k, other = false) {
  if (notInView(k)) { lkPick(null, k); return; }
  let added = false;
  if (!panes.includes(k)) {
    const g = other ? CRSizes.gridOther(panes, paneTop, k, focusedId) : CRSizes.gridBeside(panes, paneTop, k, focusedId);
    if (!g) { openHere(k); return; }
    panes = g.panes; paneTop = g.top; added = panes.length > 1;
  }
  focus(k); render(); loadItems(k);
  if (added) Motion.paneIn(document.querySelector(`[data-pane="${CSS.escape(k)}"]`));
}

// The pane fades and narrows out first; the layout changes when that ends.
const closing = new Set();
function closeSplit(k, then) {
  if (closing.has(k) || !panes.includes(k)) return;
  closing.add(k);
  const el = document.querySelector(`[data-pane="${CSS.escape(k)}"]`);
  if (el) el.style.pointerEvents = "none";
  const done = () => {
    closing.delete(k);
    if (!panes.includes(k)) return;
    const i = panes.indexOf(k);
    const g = CRSizes.gridRemove(panes, paneTop, k); panes = g.panes; paneTop = g.top;
    if (focusedId === k) { focusedId = panes[Math.min(i, panes.length - 1)] || null; window.cr.focus(focusedId); }
    render();
    if (then) then();
  };
  if (el && panes.length > 1) Motion.paneOut(el, done); else done();
}

function toggleMute(k) { if (isLinked(k)) { if (typeof lkMute === "function") lkMute(k); return; } muted[k] = !muted[k]; window.cr.setMuted(k, muted[k]); renderRail(); refreshPanes(); }

// ---------- Menus ----------

let menuEl = null;
// A composer's menu (+, model, the ring's popup) sets dataset.returnTa: closing it with focus inside puts the caret back
// in that box, as chat apps do after an attach or a pick (ruled 2026-12-10). A click outside already moved focus: left alone.
function closeMenu() {
  if (typeof dropInsideOverlay === "function") dropInsideOverlay();
  const back = menuEl?.dataset.returnTa, had = !!menuEl && menuEl.contains(document.activeElement);
  menuEl?.remove(); menuEl = null;
  if (back && had && !window.CR_PHONE && typeof focusComposer === "function") focusComposer(back);
}
function placeMenu(x, y) {
  document.body.appendChild(menuEl);
  menuEl.style.maxHeight = (innerHeight - 16) + "px"; // never taller than the window: a long menu scrolls inside
  const r = menuEl.getBoundingClientRect();
  menuEl.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + "px";
  menuEl.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + "px";
}

function showRowMenu(x, y, k) {
  closeMenu();
  const otherWord = !SIZE_MAC || panes.includes(k) ? "" : CRSizes.gridOtherWord(panes, paneTop, focusedId); // a second row (Mac only)
  menuEl = document.createElement("div"); menuEl.className = "menu"; menuEl.setAttribute("role", "menu");
  menuEl.innerHTML = `<button data-m="open">Open<kbd>Click</kbd></button>
    <button data-m="split">Open in split<kbd>⌘ Click</kbd></button>
    ${otherWord ? `<button data-m="other">Open ${otherWord}</button>` : ""}
    ${panes.includes(k) && panes.length > 1 ? `<button data-m="close">Close split</button>` : ""}${isLinked(k) ? (typeof lkMark === "function" ? lkMarkItems(k) : "") : `<hr>
    ${S.canMarkUnread(rec(k), !!muted[k]) ? `<button data-m="unread">Mark as unread</button>` : ""}
    ${S.canSnooze(rec(k), !!muted[k]) ? `<button data-m="snooze">Snooze 1 h</button>` : ""}
    <button data-m="mute">${muted[k] ? "Unmute" : "Mute"}</button>
    ${restartOffered(k) ? `<hr><button data-m="restart">Restart agent</button>` : ""}`}`;
  placeMenu(x, y);
  menuEl.onclick = (e) => {
    const m = e.target.closest("[data-m]")?.dataset.m; closeMenu();
    if (m === "open") openHere(k); if (m === "split") openSplit(k); if (m === "other") openSplit(k, true);
    if (m === "close") closeSplit(k); if (m === "mute") toggleMute(k);
    if (isLinked(k)) { if (m === "unread" || m === "snooze") lkMark(k, m); return; } // a linked row: the two marks only, on the Mac that owns it
    if (m === "unread") window.cr.markUnread(k); // stays until the user next opens it (lib/state.js markUnread)
    if (m === "snooze") window.cr.snooze(k); // read now, unread again in an hour (lib/state.js snooze)
    if (m === "restart") restartGo(k); // an idle agent exits and resumes its own chat (compact.js)
  };
}

// The Settings menu: settings-menu.js (one ordered list of sections, both doors).

function applyTheme() { Themer.apply(settings.theme); renderUsage(); }   // the tank door shows only with the Aquarium

// ---------- Events ----------

document.addEventListener("contextmenu", (e) => {
  const row = e.target.closest(".row");
  if (row) { e.preventDefault(); showRowMenu(e.clientX, e.clientY, row.dataset.id); }
});

document.addEventListener("click", (e) => {
  // A click whose target an earlier listener already redrew away (Settings › Updates' Update button: update.js redraws
  // the page before this runs; his 2026-12-23 10:58 AM report, Settings closed on Update) is not a click outside.
  if (menuEl && e.target.isConnected && !e.target.closest(".menu")) closeMenu();
  const settingsBtn = e.target.closest("#settings");
  if (settingsBtn) { e.stopPropagation(); showSettingsMenu(settingsBtn); return; }
  if (e.target.closest("[data-aq-tank-door]")) { e.stopPropagation(); usagePin(false); setTimeout(() => globalThis.AquaTank?.on?.(), 0); return; }
  // The chip: the Mac's click opens the full account screen (hover is the quick peek; his 12-07); the phone has no
  // hover, so its tap opens the box (whose account line opens the screen).
  if (e.target.closest("[data-u-chip]")) {
    e.stopPropagation();
    if (!window.CR_PHONE && typeof acctOpen === "function" && acctView) { usagePin(false); acctOpen(""); return; }
    usagePin(!document.getElementById("usage").classList.contains("pin"));
    return;
  }
  if (!e.target.closest(".upop") || e.target.closest("[data-acct-screen]")) usagePin(false);
  const mute = e.target.closest("[data-mute]");
  if (mute) { e.stopPropagation(); toggleMute(mute.dataset.mute); return; }
  // The Inbox entry opens the desk page in a pane, as a row opens a chat (⌘-click beside).
  // A part of its status line opens the pane on that part's tab (desk.js inboxPick: drafts → Drafts, agents → the desk).
  if (e.target.closest("[data-inbox]")) { const go = e.target.closest("[data-inbox-go]"); inboxPick(go && go.dataset.inboxGo); (e.metaKey || e.ctrlKey) ? openSplit(INBOX) : openHere(INBOX); return; }
  // The wait pill opens the lane it waits on (row or chat header), both doors (the phone's openHere is phone.js's, and
  // this listener runs before its row handler); the rest of the row opens this one.
  const waitOn = e.target.closest("[data-wait-lane]");
  // Opening a chat from the sidebar puts the cursor in its entry box on the Mac, as ⌘1–⌘9 do (his 12-09); never on the
  // phone, where the keyboard would cover the chat he opened to read.
  const typeHere = (k) => { if (!window.CR_PHONE && typeof focusComposer === "function") focusComposer(k); };
  if (waitOn) { e.stopImmediatePropagation(); const k = waitOn.dataset.waitLane; (e.metaKey || e.ctrlKey) ? openSplit(k) : openHere(k); typeHere(k); return; }
  const row = e.target.closest(".row");
  if (row) { const k = row.dataset.id; (e.metaKey || e.ctrlKey) ? openSplit(k) : openHere(k); typeHere(k); return; }
  const close = e.target.closest("[data-close]");
  if (close) { closeSplit(close.dataset.close); return; }
  const pane = e.target.closest("[data-pane]");
  if (pane) {
    const k = pane.dataset.pane, changed = focusedId !== k;
    focus(k);
    if (changed) { renderRail(); refreshPanes(); }
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && menuEl) { closeMenu(); e.stopImmediatePropagation(); return; }
  if (e.target.matches?.("[data-mute], [data-wait-lane], [data-rowmode]") && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); e.target.click(); }
});

// Moving a split by its title: panedrag.js (the Mac). A file dropped on the window must never navigate it.
document.addEventListener("drop", (e) => { e.preventDefault(); });

// Column sizes (SPEC "Layout › Resizing"; rules lib/sizes.js CRSizes). Three kinds of drag line, one look and one
// behaviour: a separator that shows a thin blue line on hover or drag, double-click puts the default back, arrow keys
// move it 16px, every size remembered. The left sidebar's edge (#grip), the right sidebar's edge (#nt-grip, notes.css)
// and the line between two chats side by side (.pgrip, drawn by sizePanes after every stage rebuild). Mac only.
const SIZE_MAC = !document.getElementById("grip")?.hidden;
function sizeLine(el, { now, set, save, reset, dir = 1, axis = "x" }) { // axis "y": the line between two rows, ↑/↓
  const Y = axis === "y", at = (e) => (Y ? e.clientY : e.clientX), [less, more] = Y ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
  el.setAttribute("role", "separator"); el.setAttribute("aria-orientation", Y ? "horizontal" : "vertical"); el.tabIndex = 0;
  let x0 = 0, v0 = 0, last = null;
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add("drag"); document.body.classList.add("sizing");
    x0 = at(e); v0 = now(); last = null;
  });
  el.addEventListener("pointermove", (e) => { if (el.classList.contains("drag")) last = set(v0 + dir * (at(e) - x0)); });
  const end = () => { if (!el.classList.contains("drag")) return; el.classList.remove("drag"); document.body.classList.remove("sizing"); if (last !== null) save(last); };
  el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end); el.addEventListener("lostpointercapture", end);
  el.addEventListener("dblclick", () => save(reset()));
  el.addEventListener("keydown", (e) => {
    if (e.key !== less && e.key !== more) return;
    e.preventDefault(); save(set(now() + dir * (e.key === more ? 1 : -1) * CRSizes.STEP));
  });
}
const sideOpenW = () => (document.getElementById("app").classList.contains("nt-open") ? settings.notesWidth || CRSizes.SIDE.def : 0);
const railNowW = () => (document.getElementById("app").classList.contains("rail-shut") ? 0 : settings.railWidth || CRSizes.RAIL.def);

// The left sidebar.
(function () {
  const grip = document.getElementById("grip"), appEl = document.getElementById("app");
  // Dragged under CRSizes.railSnaps: the sidebar snaps shut (the drag ends there; its saved width comes back on reopen).
  const set = (w) => {
    if (SIZE_MAC && grip.classList.contains("drag") && CRSizes.railSnaps(w)) {
      grip.classList.remove("drag"); document.body.classList.remove("sizing");
      railSetShut(true); return null;
    }
    w = CRSizes.railFit(w, window.innerWidth, sideOpenW()); appEl.style.setProperty("--rail-w", w + "px"); return w;
  };
  const save = (w) => { if (w == null) return; settings.railWidth = w; window.cr.setSetting("railWidth", w); };
  if (SIZE_MAC) sizeLine(grip, { now: () => grip.parentElement.getBoundingClientRect().width, set, save, reset: () => set(CRSizes.RAIL.def) });
  window.__setRail = set;
})();

// Hide the left sidebar (his Go 12-08; SPEC "Layout › Hide the sidebar"): the toggle right of the window buttons, ⌃⌘S
// (keys.js), or a drag under the snap width. Saved as railShut. Mac only.
function railSetShut(on, save = true) {
  if (!SIZE_MAC) return;
  const appEl = document.getElementById("app");
  appEl.classList.toggle("rail-shut", !!on);
  if (!on) window.__setRail(railNowW());
  window.__setSide(settings.notesWidth || CRSizes.SIDE.def);
  if (save) { settings.railShut = !!on; window.cr.setSetting("railShut", !!on); }
}
function railToggle() { railSetShut(!document.getElementById("app").classList.contains("rail-shut")); }
document.addEventListener("click", (e) => { if (e.target.closest?.("[data-rail-toggle]")) { e.stopPropagation(); railToggle(); } });

// The right sidebar (Notes and Screenshots): its left edge, so a drag to the left widens it.
(function () {
  const grip = document.getElementById("nt-grip"), appEl = document.getElementById("app");
  const set = (w) => { w = CRSizes.sideFit(w, window.innerWidth, railNowW()); appEl.style.setProperty("--nt-w", w + "px"); return w; };
  const save = (w) => { settings.notesWidth = w; window.cr.setSetting("notesWidth", w); };
  if (grip && SIZE_MAC) sizeLine(grip, { now: () => grip.parentElement.getBoundingClientRect().width, set, save, reset: () => set(CRSizes.SIDE.def), dir: -1 });
  window.__setSide = set;
})();

// A smaller window keeps the chats their room: both sidebars give way (not saved; the saved width comes back).
window.addEventListener("resize", () => { if (!SIZE_MAC) return; window.__setRail(railNowW()); window.__setSide(settings.notesWidth || CRSizes.SIDE.def); if (document.getElementById("stage")) sizePanes(); }); // the rows' fit too

// Chats side by side: each pane's share (flex-grow) by its key, and a drag line on every pane's left edge but the
// first of its row. A drag moves the line between two neighbours only; the others keep their widths. Two rows
// (SPEC "Layout › A grid of splits"): each pane is marked data-row 0 / 1, the top row's height is --row-top
// (rowShare), and the .rgrip between them drags it.
const paneW = (k) => { const w = (settings.paneWeights || {})[k]; return Number.isFinite(w) ? w : 1; };
function sizePanes() {
  const stage = document.getElementById("stage");
  const els = [...stage.querySelectorAll(":scope > .pane")];
  const rgrip = stage.querySelector(":scope > .rgrip");
  const top = rgrip ? els.filter((p) => p.compareDocumentPosition(rgrip) & Node.DOCUMENT_POSITION_FOLLOWING).length : els.length;
  els.forEach((p, i) => { p.style.flexGrow = els.length > 1 ? String(paneW(p.dataset.pane)) : ""; p.dataset.row = i < top ? "0" : "1"; });
  stage.dataset.rows = rgrip ? "2" : "1";
  stage.style.setProperty("--row-top", CRSizes.rowShareFit(settings.rowShare, stage.clientHeight) * 100 + "%");
  if (!SIZE_MAC || els.length < 2) return;
  if (rgrip) sizeRows(stage, rgrip);
  els.slice(1).forEach((right, i) => {
    const left = els[i];
    if (i + 1 === top || right.querySelector(":scope > .pgrip")) return; // the first of the bottom row: the row line is above it
    const g = document.createElement("div");
    g.className = "pgrip"; g.title = "Drag to resize · double-click to make equal"; g.setAttribute("aria-label", "Resize chats");
    right.appendChild(g);
    let pair = null;
    const set = (lw) => {
      if (!pair) pair = { lw: left.getBoundingClientRect().width, rw: right.getBoundingClientRect().width };
      const nl = CRSizes.pairAt(pair.lw, pair.rw, lw - pair.lw);
      const [wl, wr] = CRSizes.pairWeights(paneW(left.dataset.pane), paneW(right.dataset.pane), nl, pair.lw + pair.rw);
      left.style.flexGrow = String(wl); right.style.flexGrow = String(wr);
      return { [left.dataset.pane]: wl, [right.dataset.pane]: wr };
    };
    const save = (w) => { pair = null; settings.paneWeights = { ...(settings.paneWeights || {}), ...w }; window.cr.setSetting("paneWeights", settings.paneWeights); };
    sizeLine(g, {
      now: () => { pair = null; return left.getBoundingClientRect().width; }, set, save,
      // Equal: every chat in the split back to one share.
      reset: () => { const w = {}; els.forEach((p) => { w[p.dataset.pane] = 1; p.style.flexGrow = "1"; }); return w; },
    });
  });
}
// The line between the two rows: the top row's share of the stage's height (rowShare), double-click back to halves.
function sizeRows(stage, g) {
  g.title = "Drag to resize · double-click to make equal"; g.setAttribute("aria-label", "Resize rows");
  const set = (px) => { const v = CRSizes.rowShareFit(px / Math.max(1, stage.clientHeight), stage.clientHeight); stage.style.setProperty("--row-top", v * 100 + "%"); return v; };
  const save = (v) => { settings.rowShare = v; window.cr.setSetting("rowShare", v); };
  sizeLine(g, { axis: "y", set, save,
    now: () => CRSizes.rowShareFit(settings.rowShare, stage.clientHeight) * stage.clientHeight,
    reset: () => set(CRSizes.ROW.def * stage.clientHeight) });
}

// ---------- Data from main ----------

function takeState(s) {
  roster = s.roster; byKey = Object.fromEntries(roster.map((a) => [a.key, a]));
  agents = s.agents; muted = s.muted || {}; leadKey = s.lead || null; holdSends = s.holdSends || ""; promptOver = s.prompts || {}; groupNames = s.groups || groupNames; phoneSet = s.phoneSet !== false; modelSwitch = s.modelSwitch !== false; lanesRestart = s.restarts !== false; restarterOffer = s.restarterOffer === true; restarterError = s.restarterError || ""; if (typeof fdWordLabels === "function") fdWordLabels(); if (typeof compactNoteFor === "function") COMPACT_NOTE = compactNoteFor(s.compactPrep); tmuxOk = s.tmuxOk; usage = s.usage || null; flush = s.flush || null; mailCounts = s.mail || null;
  faSnap = s.folders || null; // Settings › Folder access (selfcheck.js)
  selfCheck = s.selfcheck || null; update = s.update || null; updMove = s.move || null; updSettings = Number(s.settingsRestart) || 0;
  aquaTake(s); smNotifyTake(s); smLoginTake(s); smAgentsTake(s); addonsTake(s); if (typeof robotsTake === "function") robotsTake(s); bvTake(s); if (typeof accountTake === "function") accountTake(s); if (typeof devsrvTake === "function") devsrvTake(s); if (typeof workflowsTake === "function") workflowsTake(s); if (typeof linkTake === "function") linkTake(s);
  if (typeof ntTake === "function") ntTake(s); // notes.js: the Mac window only
  if (typeof obTake === "function") obTake(s); // onboard.js: the Mac window only
  if (typeof dictTake === "function") dictTake(s); // dictate.js: whether this Mac reads a recording (the mic beside Send)
  if (typeof shTake === "function") shTake(s); // shots.js: the sidebar's Screenshots tab, after ntTake (it reads nt.open)
  if (typeof lkApply === "function") lkApply(); // a linked Mac in view: its rows stand in for this Mac's (the link add-on)
}

window.cr.onState((s) => {
  const deskChanged = deskTake(s);
  takeState(s); renderRail(); refreshPanes(); afterFlushState(); if (bc.open) syncBcLocks();
  if (typeof clearSaidTake === "function") clearSaidTake(); // why a clear the Mac held did not go (compact.js)
  if (deskChanged && panes.includes(INBOX)) renderStage(); // a link saved or removed: the Inbox pane's page comes or goes
  if (typeof lkAfterState === "function") lkAfterState(); // a linked Mac in view is read again
  if (typeof updAfterState === "function") updAfterState(); // an open Settings › Updates follows the update's state
});

window.cr.onTranscript(({ key, items: list, reset }) => {
  // A reset (a resync after the phone slept, a new transcript): at the bottom stays at the bottom, scrolled up keeps
  // The user's place (renderLog's anchor).
  // Scrolled up, a reset never drops what the user is reading (CRUi.keepOnReset).
  if (reset) scrollTrace(key, `reset pinned=${pinned[key] !== false ? "yes" : "no"} items=${list.length}`);
  if (reset) { items[key] = pinned[key] === false ? CRUi.keepOnReset(items[key], list) : list.slice(); renderLog(key, { forceBottom: pinned[key] !== false, quiet: true }); return; }
  if (!items[key]) return; // not loaded yet; loadItems fetches the full buffer
  items[key].push(...list);
  if (items[key].length > 1000 && pinned[key] !== false) { items[key].splice(0, items[key].length - 1000); olderTrimmed[key] = true; } // never under the user while the user reads above; the Mac still holds them (chat.js fetchOlder)
  if (panes.includes(key)) renderLog(key);
  flushHeld(key); // a held compact waits for the Stop-hook summary in the transcript
});

// Clock-only text (a row's "7:44", "Yesterday") needs no event to stay right, but redraw each minute anyway. Called by name, so
// the phone's renderRail (phone.js replaces it) runs, never this one into the phone's list.
setInterval(() => renderRail(), 60000);

let crStartLayout = null; // start()'s saved layout and the panes it opened, for an add-on's pane that loads later

(async function start() {
  const s = await window.cr.snapshot();
  deskTake(s);
  takeState(s);
  settings = { ...settings, ...(s.settings || {}) };
  applyTheme();
  window.__setRail(settings.railWidth || CRSizes.RAIL.def);
  if (settings.railShut === true) railSetShut(true, false);
  window.__setSide(settings.notesWidth || CRSizes.SIDE.def);
  const L = settings.layout;
  if (L && Array.isArray(L.panes)) {
    // A saved Inbox pane: the desk add-on loads after this, so it puts the pane back itself (crStartLayout).
    panes = L.panes.filter((k) => byKey[k] || (isInbox(k) && inboxRestorable())).slice(0, MAX_SPLITS);
    paneTop = layoutTop(L, panes);
    crStartLayout = { saved: L, panes: panes.slice() };
    focusedId = panes.includes(L.focused) ? L.focused : panes[0] || null;
    if (focusedId) window.cr.focus(focusedId);
  }
  render();
  panes.forEach(loadItems);
})();

// The window itself never scrolls: only logs and lists do. A focus or scrollIntoView that nudges a
// container with overflow hidden (the whole app sliding up under its headers) is undone at once.
document.addEventListener("scroll", (e) => {
  const t = e.target === document ? document.scrollingElement : e.target;
  if (t && t.matches?.("html, body, .app, .stage, .pane, .rail") && t.scrollTop) t.scrollTop = 0;
}, true);
