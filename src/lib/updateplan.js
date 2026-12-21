"use strict";
// Updates (SPEC "Updates"): what one "Update" tap does, and the phone's wait while the Mac app relaunches. Pure; Node
// (tests) and both pages (a plain script: globalThis.CRUpdatePlan).

{ // block scope: the renderer loads several lib files as plain scripts in one global scope
// The Mac window's plan, from main's kind (lib/stamp.js updateKind): "relaunch" when any code main runs is newer
// (a page change in the same install comes along), "reload" when only page code is, else "none".
{
function macPlan(update) {
  if (!update || update.dismissed) return "none";
  return update.kind === "relaunch" || update.kind === "reload" ? update.kind : "none";
}

// The phone's plan for the snapshot's `update` and the page id this page was served with (served; null on a dev run):
//   "mac": the Mac's main code is newer than what runs: ask the Mac to relaunch, wait for it, then reload into the
//     newest page (any page change comes along, so never a second step);
//   "page": only the page code on disk differs from this page's: reload this page;
//   "none": nothing newer.
function phonePlan(update, served) {
  if (!update) return "none";
  if (update.kind === "relaunch") return "mac";
  return served && update.page && update.page !== served ? "page" : "none";
}

// After the phone asked the Mac to relaunch: probe the server every intervalMs until the new build answers, then
// onReady() (the page reloads into it); past limitMs, onLate() ("hasn't come back yet", with Retry → start()).
// probe() → { run } (the running main's stamp id), { signedOut: true } (the server is up; the reload lands on
// sign-in), or null / a throw (not answering, e.g. the Mac app is down). An answer with run === from is the old app
// still on its way out: keep waiting. One probe at a time; a probe that comes back after stop() or a restart is
// ignored. timers / now are injectable for tests.
function createRelaunchWait({ from, probe, onReady = () => {}, onLate = () => {}, intervalMs = 1000, limitMs = 90000,
  timers = globalThis, now = () => Date.now() }) {
  let timer = null, startedAt = 0, gen = 0, state = "idle";
  const arm = (g) => { timer = timers.setTimeout(() => tick(g), intervalMs); };
  async function tick(g) {
    timer = null;
    let r = null;
    try { r = await probe(); } catch { r = null; }
    if (g !== gen || state !== "waiting") return;
    if (r && (r.signedOut || (r.run && r.run !== from))) { state = "ready"; onReady(); return; }
    if (now() - startedAt >= limitMs) { state = "late"; onLate(); return; }
    arm(g);
  }
  function start() {
    gen++;
    if (timer) timers.clearTimeout(timer);
    state = "waiting"; startedAt = now();
    arm(gen);
  }
  function stop() { gen++; if (timer) timers.clearTimeout(timer); timer = null; state = "idle"; }
  return { start, retry: start, stop, state: () => state };
}

// A main started before this code (ruled 2026-11-05 6:09 PM CST: a window reload had put new page code on a main
// running since 4:07 PM, and its Update did nothing) cannot run the update; the user restarts it by hand once.
// Mac, after the user's click: "restart" when the window's door lacks the update IPC (an old preload: no onUpdating) or the
// call failed outright; "error" when main refused (its reason shows); "wait" when main took it: it must then
// acknowledge within ACK_MS (createAckWatch), else "restart" too.
const ACK_MS = 3000;
function macOutcome(r, hasIpc) {
  if (!hasIpc || !r) return "restart";
  if (!r.ok) return "error";
  return r.kind === "relaunch" ? "wait" : "restart"; // only a relaunch loads new main code
}
// Phone, after its tap: an old main has no phoneUpdateApply (the server's 404 "No such call."): "restart".
function phoneOutcome(r) {
  if (r && r.ok) return "wait";
  return r && /no such call/i.test(String(r.error || "")) ? "restart" : "error";
}
// ack() within ms (main asked for the veil, or the page is unloading) or onMissing() once.
function createAckWatch({ ms = ACK_MS, onMissing = () => {}, timers = globalThis }) {
  let t = null, done = false;
  return {
    start() { done = false; t = timers.setTimeout(() => { if (!done) { done = true; onMissing(); } }, ms); },
    ack() { done = true; if (t) timers.clearTimeout(t); t = null; },
  };
}

// The update bar (ruled 2026-11-05 10:09 PM CST: its own slim style, pinned under the usage meters on both doors).
// What it shows: { text, go, x, id? } or null. go: the build id the Update button is for, "fetch" for the shared
// copy's "Update available" (pull and rebuild: main/source.js), null: no button; x: what × does ("build": hide until
// the next build, "fetch": hide until a newer upstream commit, id; "restart": hide the restart line; null: no ×). A main
// that cannot run the update asks for a restart by hand instead of offering the button. A built update ("New version
// ready") always wins over the source's line.
// settings: how many saves changed a startup-only setting (snapshot.settingsRestart, SPEC "Settings take effect");
// settingsHidden: the count the user's × hid. Mac only: "Settings changed" with Restart, after "New version ready"
// (whose relaunch picks the settings up too) and ahead of the update source's states.
function updateBar({ update = null, plan = "none", phone = false, dismissedId = null, restart = false, settings = 0, settingsHidden = 0 } = {}) {
  if (restart) return { text: phone ? "Restart Control Room on the Mac once" : "Control Room needs a full restart once: quit (⌘Q) and open it again", go: null, x: "restart" };
  if (update && (update.relaunching || (update.follow && update.kind === "relaunch"))) return { text: "Restarting into the new version…", go: null, x: null };
  if (update && plan !== "none") {
    if (phone && dismissedId === update.id) return null;
    return { text: "New version ready", go: update.id, x: "build" };
  }
  if (!phone && settings > 0 && settings !== settingsHidden) return { text: "Settings changed", go: "settings", x: "settings", id: settings, label: "Restart" };
  const s = update && update.source;
  if (!s) return null;
  if (s.state === "working") return { text: workingWords(s), go: null, x: null };
  if (s.state === "done") return { text: "Installing the update…", go: null, x: null };
  if (s.state === "failed") return { text: "Couldn't update: " + (s.error || "unknown error"), go: "fetch", x: null };
  if (s.state !== "available" || !s.id) return null;
  if (phone ? dismissedId === s.id : s.dismissed) return null;
  return { text: "Update available", go: "fetch", x: "fetch", id: s.id };
}

// What the update is doing while it is got (his 2026-12-19 report: Update seemed to do nothing): the source's step
// (release.js / source.js view) → one line. Then the app restarts by itself (updates.js follow).
function workingWords(s) {
  const st = s && s.step;
  if (st === "download") return Number.isFinite(s.pct) ? `Downloading the update… ${s.pct}%` : "Downloading the update…";
  if (st === "check") return "Checking the download…";
  if (st === "install") return "Installing the update…";
  if (st === "build") return "Building the update…";
  return "Getting the update…";
}
// The line under it while the update is got or restarting.
const RESTART_NOTE = "Control Room restarts by itself when it's ready.";

// "New version ready" and "Settings changed" open as a centred dialog first (SPEC "Updates"): Update / Restart, or
// Later (or Esc) leaves the bar's pill. Mac only, once each: laterId is the one the user put off. Returns its id (a
// build id, or "settings:<count>"), else null.
function updateModal({ bar = null, phone = false, laterId = null } = {}) {
  if (phone || !bar) return null;
  const id = bar.x === "build" && bar.go ? bar.go : bar.x === "settings" ? "settings:" + bar.id : null;
  return id && id !== laterId ? id : null;
}

// Settings › Updates (ruled 2026-12-10: "a Check for updates button somewhere in settings"), both doors: the page's
// version, its one status line and its one button. update: the snapshot's; plan: this door's (macPlan / phonePlan);
// check: the last Check now's answer ({ ok, error? }, null before one); checking: one is running.
// → { version, line, go: "apply" (Update: load the new version) | "fetch" (Update: get it) | null, check: bool (the
// Check for updates button shows) }. An update found always wins over the check's own words.
function updatesPage({ update = null, plan = "none", check = null, checking = false, restarting = false, updated = false } = {}) {
  const version = update && typeof update.version === "string" ? update.version : "";
  if (!update) return { version, line: "This copy runs from its source folder.", go: null, check: false };
  if (restarting || update.relaunching || (update.follow && update.kind === "relaunch")) return { version, line: "Restarting into the new version…", go: null, check: false };
  if (plan !== "none") return { version, line: "New version ready", go: "apply", check: false };
  const s = update.source;
  if (s && s.state === "working") return { version, line: workingWords(s), note: RESTART_NOTE, go: null, check: false };
  if (s && s.state === "done") return { version, line: "Installing the update…", note: RESTART_NOTE, go: null, check: false };
  if (s && s.state === "failed") return { version, line: "Couldn't update: " + (s.error || "unknown error"), go: "fetch", check: false };
  if (s && s.state === "available" && s.id) return { version, line: "Update available", go: "fetch", check: false };
  if (updated && !checking && !check) return { version, line: version ? `Updated to version ${version}` : "Updated", go: null, check: true };
  if (checking) return { version, line: "Checking…", go: null, check: true };
  if (check && check.ok === false) return { version, line: "Couldn't check: " + (check.error || "no answer"), go: null, check: true };
  return { version, line: check ? "Up to date" : "", go: null, check: true };
}
// The Settings row's right-hand word.
function updatesValue(page) { return page.go ? "Update ready" : page.version; }

const api = { workingWords, RESTART_NOTE, updatesPage, updatesValue, updateModal, macPlan, phonePlan, createRelaunchWait, macOutcome, phoneOutcome, createAckWatch, updateBar, ACK_MS };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRUpdatePlan = api;
}
}
