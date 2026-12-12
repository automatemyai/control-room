"use strict";
// The Settings menu's shape and its rows' right-hand values (SPEC "Settings menu"), both doors. Pure; a plain
// script in the pages (the block keeps names out of global scope), required by the tests.

{
// Most-used first. A section that has nothing on this door is left out, and a group left empty is dropped.
const GROUPS = [
  { label: "Claude", ids: ["account", "usage"] },
  { label: "This app", ids: ["alerts", "appearance", "appicon", "updates"] },
  { label: "Your Mac", ids: ["mac", "lanepower", "folders", "devservers", "browsers", "desk", "mailsidebar", "sidetank", "phone", "devices", "macs", "laptop"] },
  { label: "Troubleshooting", ids: ["selfcheck"] },
];

// present: the ids that have something on this door → [{ label, ids }] in order, no empty group.
function layout(present) {
  const has = new Set(present || []);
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
// this Mac names no phone address, so no alert can go anywhere: the row says that, never "On".
function alertsValue(settings, keys, set) {
  if (set === false) return "Phone not set up";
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

// Settings › Alerts' whole page on that Mac: one line, never switches that send nothing.
const ALERTS_UNSET = "Set up Phone first.";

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

const api = { rcPick, rcWant, rcFlag, rcOn, rcSet, rcAgentsValue, rcValue, rcWords, GROUPS, layout, accountValue, alertsValue, alertRows, ALERTS_UNSET, appearanceValue, addonsOffLines, browsersHome, phoneValue, PHONE_UNSET, powerPick, powerValue, powerGroups, closePick, closeGroup };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRSettings = api;
}
