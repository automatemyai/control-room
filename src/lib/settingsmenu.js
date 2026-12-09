"use strict";
// The Settings menu's shape and its rows' right-hand values (SPEC "Settings menu"), both doors. Pure; a plain
// script in the pages (the block keeps names out of global scope), required by the tests.

{
// Most-used first. A section that has nothing on this door is left out, and a group left empty is dropped.
const GROUPS = [
  { label: "Claude", ids: ["account", "usage"] },
  { label: "This app", ids: ["alerts", "appearance", "appicon"] },
  { label: "Your Mac", ids: ["mac", "lanepower", "folders", "devservers", "browsers", "desk", "mailsidebar", "sidetank", "phone", "laptop"] },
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
    ...(has("flush") ? [["alertStuck", "Flush delayed", `${A} in the flush has waited on you 15 minutes`],
      ["alertDone", "Flush done", `Every ${one} in the flush is through`]] : []),
    ["alertNeeds", `${A} needs you`, `${A} newly needs your answer`],
    ...(has("desk") ? [["alertProposal", "A thread agent asks you", "A thread agent's proposal waits for your Confirm"]] : []),
    ...(watchdog ? [["alertSignedOut", "Signed out", `Claude Code is signed out, or a sign-in ends within 3 days`]] : []),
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
const PHONE_UNSET = "Your phone is not set up on this Mac yet. Start claude in Control Room's source folder and say “put it on my phone”: it sets it up.";

// Settings › Alerts' whole page on that Mac: one line, never switches that send nothing.
const ALERTS_UNSET = "Alerts go to your phone, and your phone is not set up on this Mac yet. Set it up in Settings › Phone.";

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
// The page's two groups: [heading, setting, [[value, label, why]]]. w: CRUi.agentWords() (unset = agents).
function powerGroups(w) {
  const many = (w && w.many) || "agents", M = many[0].toUpperCase() + many.slice(1);
  return [
    ["When Control Room quits", "lanesWhenQuit", [["keep", `Keep ${many} running`, `${M} go on working with the window closed`], ["stop", `Stop ${many}`, `Quitting Control Room ends every ${(w && w.one) || "agent"}`]]],
    ["After this Mac restarts", "lanesAfterRestart", [["resume", `Start ${many} on their own`, `${M} come back after a restart or power cut, Control Room open or not`], ["wait", "Wait until Control Room opens", `${M} stay off until you open Control Room`]]],
  ];
}

const api = { GROUPS, layout, accountValue, alertsValue, alertRows, ALERTS_UNSET, appearanceValue, addonsOffLines, browsersHome, phoneValue, PHONE_UNSET, powerPick, powerValue, powerGroups };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRSettings = api;
}
