"use strict";
// The Self-check panel's look (SPEC "Self-check", ruled 2026-11-06 8:34 AM CST: "Still think this is hard to look
// at"), pure: each check's plain name and what a problem means for the user (one table), the summary at the top, problems
// first, passing checks folded, and the raw detail only behind a "Details" disclosure. A plain script in the pages (the
// block keeps names out of global scope), required by the tests. The checks' own logic lives in lib/selfcheck.js and
// lib/signalcheck.js; nothing here judges a check.

{
const TZ = ((typeof module !== "undefined" && module.exports ? require("./central.js") : globalThis.CRCentral) || {}).TZ; // the Mac's zone

// id → plain name, and what a problem with it means for the user. `fixRobot`: the Robots row whose "Have X fix it" covers it;
// every other check's is the self-check's own row (ruled 2026-11-12 11:27 AM CST: a "Have H fix" button).
const PLAIN = {
  signals: { name: "Claude Code's warning signals", bad: "After a Claude Code update, the app may miss when {a} hits a limit, errors out, or starts and stops.",
    fixRobot: "control-room.signals" },
  version: { name: "Claude Code is installed", bad: "The app couldn't tell which Claude Code version is installed." },
  "version-current": { name: "Claude Code is up to date", bad: "Claude Code is older than the newest release, so {s} can stop with a \"version too old\" error. Update it, then restart each {one} when it is idle." },
  "held-sends": { name: "Your messages go out", bad: "A message you sent waited on a question the app couldn't see. The app saved what the screen showed so it can be fixed." },
  "cant-read": { name: "Questions show as cards", bad: "{S} asked several questions today that the app couldn't read, so they had to be answered in Terminal." },
  hooks: { name: "{S} report what they're doing", bad: "{S} aren't reporting to the app, so their status may lag or be wrong.",
    setup: "Setup isn't finished. Until this app's hooks are added to Claude Code, {s} can't report to it, so their status may lag or be wrong. Ask the agent setting up this app to add them." },
  "hooks-listen": { name: "Quick status updates", bad: "Some quick updates are switched off. Status still shows, just more slowly." },
  "hook-activity": { name: "Every busy {one} is reporting", bad: "{A} that has been working isn't reporting, so its status may be out of date." },
  events: { name: "Status messages read correctly", bad: "Claude Code changed how its status messages look, so some {one} states may show wrong." },
  compact: { name: "Compacting shows in chats", bad: "The app may not notice when {a} compacts." },
  stophook: { name: "End-of-turn checks", bad: "The app may not notice when {a}'s stop was held back, which the Compact button relies on." },
  mode: { name: "Permission mode shows correctly", bad: "The composer may show the wrong mode (Auto, Plan and so on)." },
  "agent-launch": { name: "Helpers {a} starts", bad: "The app may not show when {a} starts a helper." },
  "task-notification": { name: "Helpers finishing", bad: "The app may not show when {a}'s helper finishes." },
  peer: { name: "Messages between {s}", bad: "A message one {one} sends another may show without who sent it." },
  "idle-notice": { name: "{One}-idle notices", bad: "Notices that {a} went quiet may not say which {one}." },
  folders: { name: "{S} can open your folders", bad: "macOS asks before {a} reads Desktop, Documents or Downloads, and {a} waits on that ask until someone answers it on this Mac's screen. Allow them once here.",
    fixRobot: null }, // only the user can answer macOS: no "Have X fix it"
  "session-status": { name: "Busy or idle status", bad: "{A} may show as busy when it is idle, or the other way round." },
  "setup-steps": { name: "Setup steps from updates", bad: "An update added a setup step this Mac hasn't done yet. Send it to the agent that set up this app; it walks you through it." },
  "start-caps": { name: "Start files within their caps", bad: "A file your agents read at every start has grown past the size you agreed. Send it to the agent that set up this app; it offers a trim." },
  "start-read": { name: "Fresh starts stay light", bad: "{A} now starts noticeably bigger than it did this week, so every start and clear costs more. Usually a file it reads at start has grown." },
};
const UNKNOWN_WORDS = "Nothing to check yet";
// A card's own button (scvModel rows' `act`); the first-open page's switch says the same words.
const ACT_SWITCH = "Switch to the self-updating version", ACT_RESTART = "Restart idle {s}";
const ACT_LABEL = { folders: "Allow folders", fsettings: "Open System Settings" };
const ACT_BUSY = { switch: "Installing…", restart: "Restarting…", folders: "Click Allow on each ask…", fsettings: "Opening…" };
const ACT_OK = new Set(["switch", "restart", "folders", "fsettings", "reviewed"]);
// The chip's word and tone, in the app's status colours (Robots: mint OK, red Failed, blue Running).
const WORD = { pass: "Working", fail: "Needs a look", setup: "Not set up", unknown: "Not checked", running: "Checking…" };
const SCHEDULE = "Runs Mondays 3:30 AM and after Claude Code updates";
const PRIVACY = "Reads shapes and counts only, never message text.";
const MAC_ONLY = "To run it again or fix a problem, open Settings › Self-check on the Mac.";

// The table's words for an agent ({a} {A} {s} {S} {one} {One}) filled from config groupNames' one / many (w; unset = agent / agents).
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function worded(text, w) {
  const one = (w && w.one) || "agent", many = (w && w.many) || "agents", a = (/^[aeiou]/i.test(one) ? "an " : "a ") + one;
  const t = { a, A: cap(a), s: many, S: cap(many), one, One: cap(one) };
  return String(text).replace(/\{(a|A|s|S|one|One)\}/g, (_, k) => t[k]);
}
const plainOf = (c, w) => {
  const p = PLAIN[c && c.id] || {};
  return { name: p.name ? worded(p.name, w) : (c && c.name) || "Check", bad: c && c.setup && p.setup ? worded(p.setup, w) : p.bad ? worded(p.bad, w) : "This no longer looks the way the app expects.", fixRobot: "fixRobot" in p ? p.fixRobot : "control-room.selfcheck" };
};

// "Send to <keeper>" (his 2026-12-08 4:09 PM CST): what the keeper reads about one failing check. Plain name and meaning,
// the check's raw line, the Claude Code version. Never message text: a check's reason holds names and counts only.
function scvKeeperAsk(c, version, w) {
  const p = plainOf(c, w);
  return `Control Room's self-check found a problem: ${p.name}${version ? ` (Claude Code ${version})` : ""}. ${p.bad}\n` +
    `Details: ${String((c && c.reason) || "none")}\nPlease find the cause, fix it, and tell me what happened.`;
}

// Problems first (in their own order), then the rest in theirs.
function scvOrder(checks) {
  const list = (checks || []).filter(Boolean);
  return [...list.filter((c) => c.result === "fail"), ...list.filter((c) => c.result !== "fail")];
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// The one sentence at the top. running: a run is going; checks: every check (null: never run).
function scvSummary(checks, running) {
  if (running) return { tone: "running", title: "Checking…" };
  if (!checks || !checks.length) return { tone: "none", title: "Not checked yet" };
  const n = checks.filter((c) => c.result === "fail").length;
  if (!n) return { tone: "ok", title: "Everything's working" };
  if (checks.every((c) => c.result !== "fail" || c.setup)) return { tone: "look", title: "Setup isn't finished" };
  return { tone: "look", title: n === 1 ? "1 thing needs a look" : `${n} things need a look` };
}

const parts = (t) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "numeric", day: "numeric" })
  .formatToParts(new Date(t)).filter((x) => x.type !== "literal").map((x) => [x.type, Number(x.value)]));
const dayNo = (t) => { const p = parts(t); return Date.UTC(p.year, p.month - 1, p.day) / 864e5; };

// "Checked 8:40 AM" today, "Checked yesterday 8:40 AM", "Checked Thu 8:40 AM" this past week, else "Checked Oct 28".
// Central, always.
function scvCheckedWords(at, now) {
  if (!Number.isFinite(at)) return "";
  const time = new Date(at).toLocaleString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
  const ago = dayNo(now) - dayNo(at);
  if (ago <= 0) return `Checked ${time}`;
  if (ago === 1) return `Checked yesterday ${time}`;
  if (ago < 7) return `Checked ${new Date(at).toLocaleString("en-US", { timeZone: TZ, weekday: "short" })} ${time}`;
  return `Checked ${new Date(at).toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric" })}`;
}

// selfCheckDetails() → what the panel shows. The signals check (its own run) leads the list, as before.
function scvModel(d, now, w) {
  const r = d && d.result;
  const sig = d && d.signals;
  const checks = [...(sig ? [sig] : []), ...(r && Array.isArray(r.checks) ? r.checks : [])];
  const running = !!(d && (d.running || d.signalsRunning));
  const ran = r || (d && d.signalsAt);
  const at = Math.max(r && Number.isFinite(r.at) ? r.at : 0, d && Number.isFinite(d.signalsAt) ? d.signalsAt : 0) || null;
  const s = scvSummary(ran ? checks : null, running);
  // Never run: only a row that says why (the signals row held for sign-in carries a note). Its bare placeholder drew
  // "No checks passing yet · 1 with nothing to check yet" under "Not checked yet", which told a first-time user nothing.
  const rows = scvOrder(ran ? checks : checks.filter((c) => c.note)).map((c) => ({ id: c.id, result: c.result, detail: String(c.reason || ""), ...(c.setup ? { setup: true } : {}), ...(c.note ? { note: String(c.note) } : {}), ...(ACT_OK.has(c.act) ? { act: c.act } : {}), ...plainOf(c, w) }));
  return { ...s, checked: at ? scvCheckedWords(at, now) : "", version: (r && r.version) || null, running,
    problems: rows.filter((c) => c.result === "fail"), rest: rows.filter((c) => c.result !== "fail"),
    passing: rows.filter((c) => c.result === "pass").length, unchecked: rows.filter((c) => c.result === "unknown").length };
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const ICON = {
  ok: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor"/><path d="m7 12.5 3.2 3.2L17 9" fill="none" stroke="var(--on-mint)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  look: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor"/><path d="M12 6.5v7" stroke="var(--on-red)" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="17.3" r="1.4" fill="var(--on-red)"/></svg>',
  none: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  running: '<span class="sk-spin" aria-hidden="true"></span>',
};
const TICK = '<svg class="sk-tick" viewBox="0 0 12 12" aria-hidden="true"><path d="m2.5 6.3 2.3 2.3L9.5 3.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const DASH = '<svg class="sk-tick" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 6h6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
const CHEV = '<svg class="sk-chev" width="7" height="11" viewBox="0 0 8 13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1.5 1.5 5 5-5 5"/></svg>';

// The raw detail: shown only when its own disclosure is open (never the default).
const detailHtml = (c, open) => `<button type="button" class="sk-more" data-sk-detail="${esc(c.id)}" aria-expanded="${open}">${CHEV}Details</button>` +
  (open ? `<pre class="sk-detail">${esc(c.detail)}</pre>` : "");

// ui: { open: Set of ids whose Details are open, passOpen (the passing list unfolded), fixes: { robotId: { text, busy } | null }
//       (the Robots row's "Have X fix it", from window.cr.robots(); absent: no button), note: { id: words },
//       acting: the card button under way ("switch" | "restart"), reviewing: the check id being marked reviewed, words: groupNames for its label,
//       keeper: the keeper's short name ("Send to <it>" when no robot fix shows), keeperBusy: the check id being sent }
function scvBodyHtml(m, ui = {}) {
  const open = ui.open || new Set(), fixes = ui.fixes || {}, notes = ui.note || {};
  let html = `<div class="sk-sum sk-${m.tone}" role="status"><span class="sk-icon">${ICON[m.tone] || ICON.none}</span><div class="sk-sum-t">` +
    `<div class="sk-title">${esc(m.title)}</div>` +
    (m.checked || m.version ? `<div class="sk-when">${esc(m.checked)}${m.checked && m.version ? " · " : ""}${m.version ? `<span class="sk-ver">Claude Code ${esc(m.version)}</span>` : ""}</div>` : "") +
    `</div></div><div class="sk-scroll">`;
  for (const c of m.problems) {
    const fix = c.fixRobot ? fixes[c.fixRobot] : null;
    const acts = [];
    // Its own fix (version-current): switch to the self-updating copy, or restart the idle lanes on an older one.
    // A log check's "Mark reviewed" (held-sends, cant-read): the cause is found; older lines stop counting.
    if (c.act === "reviewed") {
      const busy = ui.reviewing === c.id;
      acts.push(`<button type="button" class="rb-act" data-sk-reviewed="${esc(c.id)}"${busy || ui.reviewing ? " disabled" : ""}>${busy ? "Marking…" : "Mark reviewed"}</button>`);
    } else if (c.act) {
      const busy = ui.acting === c.act, label = busy ? ACT_BUSY[c.act] : c.act === "switch" ? ACT_SWITCH : ACT_LABEL[c.act] || worded(ACT_RESTART, ui.words);
      acts.push(`<button type="button" class="rb-act rb-primary" data-sk-act="${esc(c.act)}"${busy || ui.acting ? " disabled" : ""}>${esc(label)}</button>`);
    }
    if (fix && fix.busy) acts.push(`<button type="button" class="rb-act" disabled>${esc(fix.text)}</button>`);
    else if (fix) acts.push(`<button type="button" class="rb-act rb-primary" data-sk-fix="${esc(c.fixRobot)}">${esc(fix.text)}</button>`);
    // No robot covers it here (the Robots add-on off): the core's own "Send to <keeper>". Not where only the user can act.
    else if (ui.keeper && c.fixRobot && (!c.act || c.act === "reviewed")) acts.push(`<button type="button" class="rb-act rb-primary" data-sk-keeper="${esc(c.id)}"${ui.keeperBusy === c.id ? " disabled" : ""}>${esc(ui.keeperBusy === c.id ? "Sending…" : `Send to ${ui.keeper}`)}</button>`);
    acts.push(`<button type="button" class="rb-act" data-sc-run${m.running ? " disabled" : ""}>${m.running ? "Checking…" : "Run again"}</button>`);
    if (ui.readOnly) acts.length = 0; // the phone: what each check found, no button (running and fixing stay the Mac's)
    // While a run goes, last run's problem reads "Checking…", not a fail the user must act on (it may already be fixed).
    const chip = m.running ? `<span class="sk-chip sk-running">${WORD.running}</span>` : `<span class="sk-chip sk-fail">${c.setup ? WORD.setup : WORD.fail}</span>`;
    html += `<div class="sk-card${m.running ? " sk-card-running" : ""}"><div class="sk-card-h">${chip}<b class="sk-name">${esc(c.name)}</b></div>` +
      `<p class="sk-means">${esc(c.bad)}</p>${acts.length ? `<div class="sk-acts">${acts.join("")}</div>` : ""}` +
      (notes[c.id] || notes[c.fixRobot] ? `<p class="sk-note">${esc(notes[c.id] || notes[c.fixRobot])}</p>` : "") + detailHtml(c, open.has(c.id)) + `</div>`;
  }
  if (m.rest.length) {
    const count = m.passing ? `${plural(m.passing, "check", "checks")} passing` : "No checks passing yet";
    const extra = m.unchecked ? ` · ${m.unchecked} with nothing to check yet` : "";
    html += `<div class="sk-grp"><button type="button" class="sk-fold" data-sk-pass aria-expanded="${!!ui.passOpen}">` +
      `<span class="sk-ok-dot">${TICK}</span><span class="sk-fold-l">${esc(count + extra)}</span>${CHEV}</button>`;
    if (ui.passOpen) {
      html += `<ul class="sk-list">` + m.rest.map((c) => {
        const o = open.has(c.id);
        return `<li class="sk-row sk-${esc(c.result)}"><button type="button" class="sk-row-b" data-sk-detail="${esc(c.id)}" aria-expanded="${o}">` +
          `${c.result === "pass" ? TICK : DASH}<span class="sk-row-n">${esc(c.name)}</span>` +
          (c.result === "unknown" ? `<span class="sk-row-w">${esc(c.note || UNKNOWN_WORDS)}</span>` : "") + `</button>` +
          (o ? `<pre class="sk-detail">${esc(c.detail)}</pre>` : "") + `</li>`;
      }).join("") + `</ul>`;
    }
    html += `</div>`;
  }
  html += `</div><div class="sk-foot"><div>${SCHEDULE}</div><div>${PRIVACY}</div>${ui.readOnly ? `<div>${MAC_ONLY}</div>` : ""}</div>`;
  html += `<div class="confirm-actions"><button class="btn${ui.readOnly ? " primary" : ""}" data-run-cancel>Close</button>` +
    (ui.readOnly ? "" : `<button class="btn primary" data-sc-run${m.running ? " disabled" : ""}>${m.running ? "Checking…" : "Check now"}</button>`) + `</div>`;
  return html;
}

// The Settings row's value and the rail banner's count word: "1 needs a look" / "2 need a look".
const needsWords = (n) => (n ? `${n} need${n === 1 ? "s" : ""} a look` : "");

// The rail banner as a card (both doors, his 2026-12-08: the plain amber text box "looks unfinished" and could not be
// tapped): a title and one line under it, from the snapshot's numbers (main's selfcheck view()); null when no banner.
function scvBanner(v) {
  if (!v || !v.notice || v.dismissed || !v.failed) return null;
  if (v.setup && v.setup === v.failed) return { title: "Setup isn't finished", sub: "Claude Code isn't reporting to this app yet" };
  if (v.folders && v.failed === 1) return { title: "Let your agents open your folders", sub: "So macOS never stops them mid-work" };
  return { title: `Self-check: ${v.failed === 1 ? "1 thing needs" : `${v.failed} things need`} a look`, sub: `After Claude Code ${v.version || "(version unknown)"}` };
}

const api = { PLAIN, worded, SCHEDULE, order: scvOrder, summary: scvSummary, checkedWords: scvCheckedWords,
  model: scvModel, bodyHtml: scvBodyHtml, keeperAsk: scvKeeperAsk, needsWords, banner: scvBanner };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRSelfCheckView = api;
}
