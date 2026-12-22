"use strict";
// The Settings menu's shape and its rows' right-hand values (SPEC "Settings menu"), both doors. Pure; a plain
// script in the pages (the block keeps names out of global scope), required by the tests.

{
// Most-used first, by what the user is looking for, never by which add-on draws it. An id is a PAGE: a section's own
// id, or a PAGES key that draws several sections as one page. A page with nothing on this door is left out, and a
// group left empty is dropped.
const GROUPS = [
  { label: "Claude", ids: ["account", "agents", "claudeapp", "claudeupdates", "usage"] },
  { label: "General", ids: ["appearance", "alerts", "shortcuts", "lanepower", "updates", "about"] },
  { label: "Your Mac", ids: ["mac", "devservers", "browsers", "folders", "selfcheck"] },
  { label: "Devices", ids: ["devices", "macs", "laptop"] },
  { label: "Integrations", ids: ["mail"] },
];

// Pages made of several sections, drawn one under another: everything about one thing in one place. parts: the
// sections in order; heads: the small heading over a part (none = no heading); label: the page's name (unset = its
// first part's own). A page whose key is also its first part keeps that section's name, value and icon. named: "sections" =
// an add-on's page, which core never words: its name is its first section's `page` and each heading that section's `head`.
const PAGES = {
  appearance: { parts: ["appearance", "appicon"], heads: { appicon: "App icon" } },
  // Devices (ruled 2026-12-13): this Mac's linked Macs and its paired phones on one page, the Mac's window only (the
  // phone keeps its own Macs page). With the link add-on off the page is the phones alone.
  devices: { label: "Devices", parts: ["devices", "phone"], heads: { devices: "Macs", phone: "Phones" } },
  mail: { named: "sections", parts: ["desk", "mailsidebar", "sidetank"], heads: {} },
};
const PART_OF = {};
for (const k of Object.keys(PAGES)) for (const id of PAGES[k].parts) PART_OF[id] = k;
// The page a section is drawn on (its own id when it is a page of its own).
const pageOf = (id) => PART_OF[id] || id;
// A page's sections on this door, in order. present: the section ids with something here.
function partsOf(page, present) {
  const has = new Set(present || []);
  return (PAGES[page] ? PAGES[page].parts : [page]).filter((id) => has.has(id));
}

// present: the section ids that have something on this door → [{ label, ids }] of pages in order, no empty group.
function layout(present) {
  const has = new Set((present || []).map(pageOf));
  return GROUPS.map((g) => ({ label: g.label, ids: g.ids.filter((id) => has.has(id)) })).filter((g) => g.ids.length);
}

// "ab@ · 42%": whose plan, then the session meter (the week's when the session has none). meters: CRUsage.meters().
function accountValue(liveShort, meters) {
  const who = String(liveShort || "");
  const m = (meters || []).find((x) => x && typeof x.pct === "number");
  const pct = m ? `${Math.round(m.pct)}%` : "";
  return who && pct ? `${who} · ${pct}` : who || pct;
}

// The alert kinds (absent = on): "On" when all are, "Off" when none, else "2 of 3". set: snapshot.phoneSet; false =
// this Mac names no phone address. mac: this Mac's own notifications are on (setting macNotify). Neither door to send
// to = "Off", never "On".
function alertsValue(settings, keys, set, mac) {
  if (set === false && !mac) return "Off";
  const s = settings || {}, n = (keys || []).length, on = (keys || []).filter((k) => s[k] !== false).length;
  if (!n) return "";
  return on === n ? "On" : on === 0 ? "Off" : `${on} of ${n}`;
}

// Settings › Alerts' rows on this Mac, in order: [setting, label, why]. The two flush kinds only while the flush add-on
// is on, the thread-agent kind only while the desk add-on is (nothing else can raise them); the one core kind always.
// addons: snapshot.addons (not yet known = the core kind alone). w: CRUi.agentWords() (unset = "an agent").
// watchdog: something on this Mac reports Claude Code signed out (the lanes watchdog, config watchdogDir, or the background
// restarter while on: snapshot restarts); without it no such alert can come.
function alertRows(addons, w, watchdog = false) {
  const has = (n) => Array.isArray(addons) && addons.includes(n);
  const one = (w && w.one) || "agent", a = (w && w.a) || "an agent", A = a[0].toUpperCase() + a.slice(1);
  return [
    ...(has("flush") ? [["alertStuck", "Flush delayed", ""],
      ["alertDone", "Flush done", ""]] : []),
    ["alertNeeds", `${A} needs you`, ""],
    ["alertWaiting", `${A} waits an hour`, ""],
    ["alertNotify", `${A} notifies you`, ""],
    ...(has("desk") ? [["alertProposal", "A thread agent asks you", ""]] : []),
    ...(watchdog ? [["alertSignedOut", "Signed out", ""]] : []),
  ];
}

// The theme's name, with Light or Dark when the user picked one the theme has a choice of ("Sand · Dark"); "System" is unsaid.
function appearanceValue(theme, appearance) {
  if (!theme) return "";
  const both = !theme.modes || theme.modes.length > 1;
  return both && (appearance === "light" || appearance === "dark") ? `${theme.name} · ${appearance[0].toUpperCase()}${appearance.slice(1)}` : theme.name;
}

// One plain line per configured add-on that could not turn on (main/addons.js resolve's `off` rows, { name, why }).
function addonsOffLines(off) {
  return (Array.isArray(off) ? off : []).filter((a) => a && typeof a.name === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(a.name)).map((a) => {
    const why = String(a.why || "");
    const unset = /^config unset: ([A-Za-z0-9, ]+)$/.exec(why), clash = /^conflicts with ([a-z][a-z0-9-]*)$/.exec(why);
    return `The ${a.name} add-on is off: ` + (unset ? `the settings file does not set ${unset[1]}.`
      : clash ? `it cannot run beside ${clash[1]}, which is listed first.` : "its folder or manifest is missing or broken.");
  });
}

// Core's own "Other browsers" row (renderer/browserview.js): only while no turned-on add-on's page lists those browsers
// (the robots add-on's does) and there is one. addons: snapshot.addons (not yet known = no row); n: how many to list.
function browsersHome(addons, n) { return Array.isArray(addons) && !addons.includes("robots") && n > 0; }

// Settings › Phone on a Mac whose settings file names no phone address (config phoneHost): the row says so and its
// page is one line telling the user how it gets set up, never switches that cannot work. set: snapshot.phoneSet.
function phoneValue(set, on) { return set === false ? "Not set up" : on ? "On" : "Off"; }
const PHONE_UNSET = "Phone not set up. Ask your keeper to set it up.";

// Settings › Alerts: the kinds and quiet hours show only while an alert has somewhere to go (a phone address, or this
// Mac's own notifications on): never switches that send nothing.
const alertsLive = (set, mac) => set !== false || !!mac;
const ALERT_WORDS = { mac: "Notifications on this Mac", kinds: "Alert me when", quiet: "Quiet hours", from: "From", to: "To" };

// Settings › Quit and restart (SPEC "Quit and restart"): this Mac's two choices, which the lanes watchdog (the only
// thing that starts or stops lanes) reads from ~/.control-room/lane-power.json. Unset or unknown = keep + resume.
// s: the app's settings (lanesWhenQuit, lanesAfterRestart) → { whenQuit: "keep"|"stop", afterRestart: "resume"|"wait" }.
function powerPick(s) {
  return { whenQuit: s && s.lanesWhenQuit === "stop" ? "stop" : "keep", afterRestart: s && s.lanesAfterRestart === "wait" ? "wait" : "resume" };
}
function powerValue(s) {
  const p = powerPick(s);
  return p.whenQuit === "keep" ? (p.afterRestart === "resume" ? "Always on" : "Wait after restart") : (p.afterRestart === "resume" ? "Stop on quit" : "Only while open");
}
// Closing the window (SPEC "Menu bar icon" › "A Mac with a window"): the app setting whenClosed. Unset or unknown =
// keep running in the menu bar. Mac only; nothing to do with the agents' two choices below.
const closePick = (s) => (s && s.whenClosed === "quit" ? "quit" : "menubar");
const closeGroup = () => ["When I close the window", "whenClosed", [["menubar", "Keep running in the menu bar", ""], ["quit", "Quit Control Room", ""]]];
// The page's two groups: [heading, setting, [[value, label, why]]]. w: CRUi.agentWords() (unset = agents).
function powerGroups(w) {
  const many = (w && w.many) || "agents", M = many[0].toUpperCase() + many.slice(1);
  return [
    ["When Control Room quits", "lanesWhenQuit", [["keep", `Keep ${many} running`, ""], ["stop", `Stop ${many}`, ""]]],
    ["After this Mac restarts", "lanesAfterRestart", [["resume", `Start ${many} on their own`, ""], ["wait", "Wait until Control Room opens", ""]]],
  ];
}

// Remote Control as the user's choice (SPEC "Remote Control"): one app-wide answer (setting remoteControl "on" | "off";
// never chosen = null: every door keeps doing what it did before the setting existed) and a per-agent exception
// (setting remoteControlAgents { key: "on" | "off" }). s: the app's settings, or lane-power.json's object (same names).
function rcPick(s) {
  const app = s && (s.remoteControl === "on" || s.remoteControl === "off") ? s.remoteControl : null;
  const by = {}, raw = s && s.remoteControlAgents && typeof s.remoteControlAgents === "object" && !Array.isArray(s.remoteControlAgents) ? s.remoteControlAgents : {};
  for (const k of Object.keys(raw)) if (raw[k] === "on" || raw[k] === "off") by[k] = raw[k];
  return { app, by };
}
// What one agent is started and restarted with: true (always linked) | false (never) | null (never chosen: as before).
function rcWant(pick, key) {
  const v = (pick && pick.by && pick.by[key]) || (pick && pick.app) || null;
  return v === "on" ? true : v === "off" ? false : null;
}
// The flag for one start or restart. linked: the running session has a link now (what a door carried before the setting).
const rcFlag = (want, linked) => (want === null || want === undefined ? !!linked : !!want);
// The switch as drawn: on unless turned off (never chosen draws on). key: one agent's row; none: the app's.
const rcOn = (pick, key) => ((key !== undefined && pick.by[key]) || pick.app) !== "off";
// One agent's switch flipped → the new remoteControlAgents (an agent that matches the app's answer keeps no entry).
function rcSet(pick, key, on) {
  const by = { ...pick.by };
  if (on === (pick.app !== "off")) delete by[key]; else by[key] = on ? "on" : "off";
  return by;
}
// The Agents row's right-hand words. keys: the agents listed.
function rcAgentsValue(pick, keys) {
  const on = keys.filter((k) => rcOn(pick, k)).length;
  return !keys.length ? "" : on === keys.length ? "All on" : on === 0 ? "All off" : pick.app !== "off" ? `${keys.length - on} off` : `${on} on`;
}
// The section row's words for it (the phone, where the page holds nothing else).
const rcValue = (pick) => (pick.app !== "off" ? "Claude app on" : "Claude app off");
// w: CRUi.agentWords(). quitKeep: Quit and restart keeps agents running once Control Room is closed.
function rcWords(w, quitKeep) {
  const many = (w && w.many) || "agents", M = many[0].toUpperCase() + many.slice(1);
  return {
    head: "Claude app", label: "Reachable from the Claude app",
    why: `Open any of your ${many} at claude.ai or in the Claude phone app, even when Control Room is closed.`,
    alone: quitKeep ? `Your ${many} keep running while Control Room is closed, but you can't reach them until it reopens.` : "",
    agents: M, agentsHead: `Reachable from the Claude app`, next: "Each one changes the next time it starts or restarts.",
  };
}

// Settings › Keyboard shortcuts (Mac only; SPEC "Polish" › Keys): [heading, [[what it does, its key caps]]]. Every
// key here is one keys.js, search.js or main's before-input-event acts on (test/settingsmenu.test.js reads them).
// w: CRUi.agentWords() (unset = "an agent").
function shortcutGroups(w) {
  const a = (w && w.a) || "an agent";
  return [
    ["Go to", [[`Open ${a}`, ["⌘", "1–9"]], ["Find", ["⌘", "K"]], ["Find, last words kept", ["⌘", "⇧", "F"]], ["Notes", ["⌘", "J"]]]],
    ["Window", [["Previous split", ["⌘", "["]], ["Next split", ["⌘", "]"]], ["Close split", ["⌘", "W"]], ["Hide or show the sidebar", ["⌃", "⌘", "S"]]]],
    ["Text size", [["Larger", ["⌘", "+"]], ["Smaller", ["⌘", "−"]], ["Actual size", ["⌘", "0"]]]],
    ["Message", [["Send", ["↵"]], ["New line", ["⇧", "↵"]]]],
  ];
}

// Settings › Agents (Mac only; SPEC "Settings menu" › Agents): a name typed on the page. An agent's name is typed into
// its own terminal as its session's name, so it is plain words: letters, digits, spaces and , . & ' -, at most 60.
// A heading is config groupNames' own rule (main/config.js groupNamesFrom), at most 24. → the trimmed name, or "".
const agentName = (v) => { const t = typeof v === "string" ? v.trim() : ""; return /^[\p{L}\p{N}][\p{L}\p{N} ,.&'-]{0,59}$/u.test(t) ? t : ""; };
const groupName = (v) => { const t = typeof v === "string" ? v.trim() : ""; return /^[\p{L}\p{N}][\p{L}\p{N} '-]{0,23}$/u.test(t) ? t : ""; };
// One group dragged into a new order → every key in the file's order, that group's rows taking that group's places.
// roster: the rows as listed ({ key, desk }); desk: which group; keys: its keys in the new order.
function agentsOrder(roster, desk, keys) {
  const next = keys.slice();
  return (roster || []).map((a) => (!!a.desk === !!desk ? next.shift() : a.key));
}

const api = { agentName, groupName, agentsOrder, shortcutGroups, PAGES, pageOf, partsOf, rcPick, rcWant, rcFlag, rcOn, rcSet, rcAgentsValue, rcValue, rcWords, GROUPS, layout, accountValue, alertsValue, alertRows, alertsLive, ALERT_WORDS, appearanceValue, addonsOffLines, browsersHome, phoneValue, PHONE_UNSET, powerPick, powerValue, powerGroups, closePick, closeGroup };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRSettings = api;
}
