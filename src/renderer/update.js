"use strict";
// Updates (SPEC "Updates"): one "Update" bar pinned under the rail's usage meters on both doors, never an automatic reload.
// Which kind of update it is never shows (lib/updateplan.js decides). Mac: main reloads this window (page code only)
// or relaunches the app (main changed). Phone: a page-only change reloads this page; when the Mac's main is newer the
// tap asks the Mac to relaunch (the same function as the Mac's button), the page stays loaded while the Mac is down,
// polls every 1 s for up to 90 s and reloads itself into the new build once it answers. Either way a calm full-screen
// "Updating Switchboard…" shows meanwhile, and the new page fades in. × hides the bar until the next build (Mac:
// kept in main; phone: kept on the phone). Drafts survive (phone/drafts.js saves every keystroke).
/* global CRUpdatePlan, CRViewCarry, esc, renderNotice, updCapture, updStash, updTakeStash, updRestore, updPulseT0 */

let updMove = null; // snapshot.move (lib/moveview.js): the move to the new identity, null when this Mac has none to show
let update = null; // snapshot.update: { kind, id, dismissed, page, run, relaunching }, null with no stamp
const UPD_SERVED = (document.querySelector('meta[name="cr-build"]') || {}).content || null; // the phone page's code
const UPD_KEY = "cr.phone.updateDismissed";
const UPD_FADE = "cr.updFade"; // sessionStorage: the next load of this tab fades in
const UPD_CALM_MS = 350;       // the veil is seen before anything reloads

const updGet = () => { try { return localStorage.getItem(UPD_KEY); } catch { return null; } };
const updPut = (v) => { try { localStorage.setItem(UPD_KEY, v); } catch { /* not kept: it shows again on the next load */ } };
const updPlan = () => (window.CR_PHONE ? CRUpdatePlan.phonePlan(update, UPD_SERVED) : CRUpdatePlan.macPlan(update));

// Set when the running main is older than this code and cannot run the update (lib/updateplan.js macOutcome /
// phoneOutcome): the bar gives way to one line asking for a restart by hand.
let updRestart = false;

// "Settings changed" (SPEC "Settings take effect"): snapshot.settingsRestart counts saves of config.json that changed
// a startup-only key; × hides that count until the next such save. updLater: the build whose "New version ready"
// dialog the user put off (Later / Esc): it stays a pill.
let updSettings = 0, updSettingsHidden = 0, updLater = null;
let updWord = "Updating"; // the veil's verb: "Restarting" for a settings restart

// An update run while Settings is open on Updates (the user, 2026-12-21: "I don't want settings modal to disappear"):
// no full-screen veil; Settings stays up with "Restarting into the new version…" in its page, and the new window opens
// Settings › Updates again at once, saying "Updated to version N", so the other Macs' Update buttons are right there.
// Both doors (the phone: his 2026-12-22 5:13 PM report, its sheet closed on Update): the phone's reload carries the
// sheet back open on Updates. updQuiet: such a restart is under way; updJustAt: this page was loaded by one.
let updQuiet = false, updJustAt = 0;
const UPD_JUST_MS = 60 * 1000;
const updOnPage = () => {
  if (typeof menuEl === "undefined" || !menuEl) return false;
  const pane = menuEl.dataset.page ? menuEl : menuEl.querySelector(".sm-pane");
  return !!(pane && pane.dataset.page === "updates");
};
const updQuietRedraw = () => { if (typeof menuEl !== "undefined" && menuEl) updPageDraw(menuEl.dataset.page === "updates" ? menuEl : menuEl.querySelector('.sm-pane[data-page="updates"]')); };

// The update bar (#updbar, pinned under the usage meters on both doors, its own slim style; never in #notice):
// "New version ready" left, the filled Update button right, then ×. CRUpdatePlan.updateBar decides what shows.
function updateBarHtml() {
  const b = updBarNow();
  if (!b) return "";
  const go = b.go === "settings" ? `<button type="button" class="ub-go" data-upd-go="settings" title="Restart Switchboard to use the new settings">Restart</button>`
    : b.go === "fetch" ? `<button type="button" class="ub-go" data-upd-go="fetch" title="Get the new version; Switchboard restarts into it when it is ready">Update</button>`
    : b.go ? `<button type="button" class="ub-go" data-upd-go title="Load the new version">Update</button>` : "";
  const x = b.x === "settings" ? `<button type="button" class="ub-x" data-upd-settings-x aria-label="Hide until settings change again">×</button>`
    : b.x === "restart" ? `<button type="button" class="ub-x" data-upd-restart-x aria-label="Hide">×</button>`
    : b.x ? `<button type="button" class="ub-x" data-upd-x="${esc(b.x === "fetch" ? b.id : b.go)}" aria-label="Hide until the next version">×</button>` : "";
  return `<div class="ub" role="status"><span class="ub-text">${esc(b.text)}</span>${go}${x}</div>`;
}
const updBarNow = () => CRUpdatePlan.updateBar({ update, plan: updPlan(), phone: !!window.CR_PHONE, dismissedId: window.CR_PHONE ? updGet() : null,
  restart: updRestart, settings: updSettings, settingsHidden: updSettingsHidden });

// "New version ready" and "Settings changed" first open as a centred dialog (Mac, once each; CRUpdatePlan.updateModal):
// Update / Restart, or Later / Esc, which leaves the bar's pill.
function renderUpdateModal() {
  const id = updBusy ? null : CRUpdatePlan.updateModal({ bar: updBarNow(), phone: !!window.CR_PHONE, laterId: updLater });
  let m = document.getElementById("upd-modal");
  if (!id) { if (m) m.remove(); return; }
  if (m && m.dataset.id === id) return;
  if (!m) { m = document.createElement("div"); m.id = "upd-modal"; document.body.appendChild(m); }
  m.dataset.id = id;
  const set = id.startsWith("settings:");
  const title = set ? "Settings changed" : "New version ready";
  const sub = set ? "Restart Switchboard to use them." : "Switchboard restarts in a moment.";
  const go = set ? `<button type="button" class="ub-go um-go" data-upd-go="settings" title="Restart Switchboard to use the new settings">Restart</button>`
    : `<button type="button" class="ub-go um-go" data-upd-go title="Load the new version">Update</button>`;
  m.innerHTML = `<div class="um-veil" data-upd-later></div><div class="um-card" role="dialog" aria-modal="true" aria-labelledby="um-t">` +
    `<div class="um-t" id="um-t">${title}</div><div class="um-sub">${sub}</div>` +
    `<div class="um-acts"><button type="button" class="um-later" data-upd-later>Later</button>${go}</div></div>`;
  const btn = m.querySelector(".um-go"); if (btn) btn.focus();
}
document.addEventListener("keydown", (e) => {
  const m = document.getElementById("upd-modal");
  if (e.key !== "Escape" || !m) return;
  e.preventDefault(); e.stopPropagation(); updLater = m.dataset.id; renderUpdateModal();
}, true);

function renderUpdateBar() {
  renderUpdateModal();
  const el = document.getElementById("updbar");
  if (!el) return;
  const html = updateBarHtml();
  el.hidden = !html;
  // Compared with what was last written (a rebuild while the user's pointer is down would swallow the click).
  if (el.dataset.key !== html) { el.dataset.key = html; el.innerHTML = html; }
}

// ---------- the "Updating…" veil ----------

const updWait = (ms) => new Promise((r) => setTimeout(r, ms));
const updMarkFade = (quiet = false) => { try { sessionStorage.setItem(UPD_FADE, quiet ? "settings" : "1"); } catch { /* no fade: nothing else changes */ } };

// Aquarium: the veil is the tank itself, a soft dim over the live scene (its fish keep swimming; their state crosses
// the update, updcarry.js). Other themes: a soft pulse, its phase carried over too (updPulseT0).
const UPD_PULSE_MS = 1600; // updating.css .upd-pulse
const updAquarium = () => document.documentElement.getAttribute("data-skin") === "aquarium";
function updSceneHtml() {
  if (updAquarium()) return "";
  if (updPulseT0 === null) updPulseT0 = Date.now();
  const delay = CRViewCarry.resumeDelay(updPulseT0, Date.now(), UPD_PULSE_MS);
  return `<div class="upd-pulse" aria-hidden="true" style="animation-delay:${Math.round(delay)}ms"></div>`;
}

// state: "updating" | "late" (the Mac has not come back: Retry) | "error" (the Mac refused: Close).
// instant: fully shown from its first frame (a page loaded by an update opens under it).
function updVeil(state = "updating", message = "", instant = false) {
  let v = document.getElementById("upd-veil");
  if (!v) {
    v = document.createElement("div");
    v.id = "upd-veil";
    v.className = instant ? "upd-veil on" : "upd-veil";
    v.setAttribute("role", "status");
    v.setAttribute("aria-live", "polite");
    document.body.appendChild(v);
    if (!instant) requestAnimationFrame(() => v.classList.add("on"));
  }
  v.classList.remove("out");
  v.classList.toggle("upd-tankveil", updAquarium());
  document.documentElement.classList.toggle("upd-tank", updAquarium() && state === "updating"); // the app steps back
  const body = state === "late"
    ? `<div class="upd-title">The Mac app hasn't come back yet</div>` +
      `<button type="button" class="upd-act" data-upd-retry>Retry</button>`
    : state === "error"
      ? `<div class="upd-title">Couldn't update</div><div class="upd-sub">${esc(message || "The Mac didn't answer.")}</div>` +
        `<button type="button" class="upd-act" data-upd-close>Close</button>`
      : `<div class="upd-title">${updWord} Switchboard…</div>`;
  v.dataset.state = state;
  const html = `<div class="upd-card">${state === "updating" ? updSceneHtml() : ""}${body}</div>`;
  if (v.dataset.html !== state) { v.dataset.html = state; v.innerHTML = html; } // a redraw would restart the pulse
}
function updVeilOff() { const v = document.getElementById("upd-veil"); if (v) v.remove(); document.documentElement.classList.remove("upd-tank"); }

const updFrames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
// The veil is up AND on screen: its fade-in done (or skipped), then two frames so the compositor has drawn it.
async function updShown() {
  updVeil("updating");
  const v = document.getElementById("upd-veil");
  if (v && !v.dataset.shown) {
    await new Promise((r) => { let t = null; const end = () => { clearTimeout(t); v.removeEventListener("transitionend", end); r(); };
      v.addEventListener("transitionend", end); t = setTimeout(end, 400); });
    v.dataset.shown = "1";
  }
  await updFrames();
}

// A load that follows an update (Mac relaunch: main's ?updated=1; a reload on either door: sessionStorage) opens
// under the same veil, painted in its first frame. The view is put back (updcarry.js updRestore: chats, scroll
// places, composer, the scene), then the veil fades out; then the Mac's window turns transparent again for the
// sidebar's vibrancy (updateSettled).
(() => {
  let fade = false, quiet = false;
  try { const f = sessionStorage.getItem(UPD_FADE); fade = f === "1" || f === "settings"; quiet = f === "settings"; sessionStorage.removeItem(UPD_FADE); } catch { /* none */ }
  const q = new URLSearchParams(location.search);
  if (q.get("updated") === "1" || q.get("updated") === "settings") {
    fade = true; quiet = q.get("updated") === "settings";
    q.delete("updated");
    try { history.replaceState(null, "", location.pathname + (q.toString() ? "?" + q : "") + location.hash); } catch { /* kept */ }
  }
  if (!fade) return;
  const carried = updTakeStash(); // sessionStorage (a reload); a Mac relaunch asks main in updRestore
  if (quiet) { // Settings › Updates again at once, no veil (updQuiet)
    updJustAt = Date.now(); updAutoAt = Date.now(); // its own line stays: no check runs over it
    setTimeout(() => {
      try { openSettingsAt("updates"); } catch { /* not reopened: the app is still back */ }
      Promise.race([updRestore(carried, true), updWait(4500)]).catch(() => {}).then(() => {
        if (window.cr && typeof window.cr.updateSettled === "function") window.cr.updateSettled();
      });
    }, 0);
    return;
  }
  if (carried && Number.isFinite(carried.pulseT0)) updPulseT0 = carried.pulseT0;
  updVeil("updating", "", true);
  const v = document.getElementById("upd-veil");
  v.dataset.shown = "1";
  const settle = async () => {
    await updFrames(); // the app's first real frame is drawn under the veil
    const root = document.documentElement;
    root.classList.add("upd-tank-in"); root.classList.remove("upd-tank"); // the app comes back over the same tank
    v.classList.add("out");
    setTimeout(() => {
      root.classList.remove("upd-tank-in");
      if (v.classList.contains("out")) v.remove();
      if (window.cr && typeof window.cr.updateSettled === "function") window.cr.updateSettled();
    }, 500);
  };
  setTimeout(() => { Promise.race([updRestore(carried), updWait(4500)]).catch(() => {}).then(settle); }, 0);
})();

// The Mac window: the app is about to relaunch (the user's click here, or the user's tap on the phone). Main saves and exits only
// after this window says the veil is on screen (updateShown, carrying the view to hand over), then keeps it up 1.2 s.
if (window.cr && typeof window.cr.onUpdating === "function") {
  window.cr.onUpdating(async () => {
    if (updAck) updAck.ack(); // main took the update
    const quiet = updQuiet || updOnPage();
    if (quiet) { updQuiet = true; updBusy = true; updQuietRedraw(); await updFrames(); } else await updShown();
    let h = null;
    try { h = updCapture(quiet); } catch { h = null; }
    if (typeof window.cr.updateShown === "function") window.cr.updateShown(h);
  });
}

// ---------- The user's tap ----------

let updBusy = false, updWaiter = null, updAck = null;

// The running main cannot do it: drop the veil, ask for one restart by hand (in the update bar).
function updNeedsRestart() {
  updBusy = false; updQuiet = false; updRestart = true; updVeilOff(); updQuietRedraw();
  const n = document.getElementById("updbar"); if (n) n.dataset.key = "";
  renderNotice();
}

async function updGo() {
  const plan = updPlan();
  if (plan === "none" || updBusy) return;
  updBusy = true;
  updQuiet = updOnPage();
  if (updQuiet) { updQuietRedraw(); await updFrames(); }
  else { await updShown(); await updWait(UPD_CALM_MS); } // painted before anything reloads, relaunches or saves
  if (window.CR_PHONE && plan === "page") { updStash(updQuiet); updMarkFade(updQuiet); location.reload(); return; }
  if (window.CR_PHONE) { await updAskMac(); return; }
  // An old main: its snapshot has no update.run, or its door no onUpdating. Its apply could only reload this window
  // again (the loop of 6:09 PM), so it is never called.
  const hasIpc = !!window.cr && typeof window.cr.updateApply === "function" && typeof window.cr.onUpdating === "function"
    && !!update && typeof update.run === "string";
  if (!hasIpc) { updNeedsRestart(); return; }
  updStash(updQuiet); updMarkFade(updQuiet); // a relaunch passes ?updated=1 (and main keeps the view); a reload keeps sessionStorage
  updAck = CRUpdatePlan.createAckWatch({ onMissing: updNeedsRestart });
  updAck.start();
  let r = null;
  try { r = await window.cr.updateApply(); } catch { r = null; }
  const out = CRUpdatePlan.macOutcome(r, hasIpc);
  if (out === "wait") return; // main asks for the veil (cr:updating) within 3 s, else updNeedsRestart
  updAck.ack();
  if (out === "restart") { updNeedsRestart(); return; }
  updBusy = false; updQuiet = false; updVeilOff(); updQuietRedraw(); const n = document.getElementById("updbar"); if (n) n.dataset.key = ""; renderNotice();
}

// Phone: ask the Mac to relaunch, then wait (the page is in memory, so nothing here needs the Mac until the reload).
// The connection loop stands aside meanwhile ("restarting": no offline banner under the veil, no probes of its own).
async function updAskMac() {
  const from = update && update.run;
  let r = null;
  try { r = await window.cr.updateApply(); } catch { r = null; }
  const out = CRUpdatePlan.phoneOutcome(r);
  if (out === "restart") { updNeedsRestart(); return; } // the Mac's main predates this route
  if (out === "error") { updBusy = false; updQuiet = false; updQuietRedraw(); updVeil("error", r && r.error); return; }
  if (window.crConn) window.crConn.restarting(true);
  updWaiter = CRUpdatePlan.createRelaunchWait({ from: r.run || from, probe: () => window.crUpdateStatus(),
    onReady: () => { updStash(updQuiet); updMarkFade(updQuiet); location.reload(); }, onLate: () => updVeil("late") });
  updWaiter.start();
}

document.addEventListener("click", (e) => {
  if (e.target.closest?.("[data-upd-retry]")) { updVeil("updating"); if (updWaiter) updWaiter.retry(); return; }
  if (e.target.closest?.("[data-upd-close]")) { updVeilOff(); if (updWaiter) updWaiter.stop(); if (window.crConn && window.crConn.state().mode === "restarting") window.crConn.restarting(false); return; }
  if (e.target.closest?.("[data-upd-later]")) { e.stopPropagation(); const m = document.getElementById("upd-modal"); if (m) updLater = m.dataset.id; renderUpdateModal(); return; }
  if (e.target.closest?.("[data-upd-settings-x]")) { e.stopPropagation(); updSettingsHidden = updSettings; renderNotice(); return; }
  if (e.target.closest?.("[data-upd-restart-x]")) { e.stopPropagation(); updRestart = false; renderNotice(); return; }
  const x = e.target.closest?.("[data-upd-x]");
  if (x) {
    e.stopPropagation();
    if (window.CR_PHONE) updPut(x.dataset.updX);
    else {
      window.cr.updateDismiss(x.dataset.updX);
      if (update && update.source && update.source.id === x.dataset.updX) update = { ...update, source: { ...update.source, dismissed: true } };
      else if (update) update = { ...update, dismissed: true };
    }
    renderNotice();
    return;
  }
  const go = e.target.closest?.("[data-upd-go]");
  if (!go || go.disabled || e.detail < 1) return; // The user's click or tap only
  e.stopPropagation();
  if (go.dataset.updGo === "fetch") { updFetch(); return; }
  if (go.dataset.updGo === "settings") { updSettingsGo(); renderUpdateModal(); return; }
  updGo();
  renderUpdateModal(); // updGo is busy now: the dialog gives way to the veil
});

// Phone: its Update tap gets the update on the Mac, which then restarts by itself (main updates.js follow). Once the
// Mac says it is restarting, this page waits under the veil and reloads into the new build, as after "New version ready".
let updFollowRun = null;
function updFollowMac() {
  if (!window.CR_PHONE || !updFollowRun || updBusy || !update || !update.relaunching) return;
  const from = updFollowRun;
  updFollowRun = null; updBusy = true;
  updQuiet = updOnPage(); // Settings › Updates stays up and opens again after the reload
  (updQuiet ? (updQuietRedraw(), updFrames()) : updShown()).then(() => {
    if (window.crConn) window.crConn.restarting(true);
    updWaiter = CRUpdatePlan.createRelaunchWait({ from, probe: () => window.crUpdateStatus(),
      onReady: () => { updStash(updQuiet); updMarkFade(updQuiet); location.reload(); }, onLate: () => updVeil("late") });
    updWaiter.start();
  });
}

// "Update available" (the shared copy): main pulls and rebuilds in the background; the bar follows its state
// ("Getting the update…", then "New version ready" or "Couldn't update: …"). No veil: the app keeps running.
async function updFetch() {
  if (!window.cr || typeof window.cr.updateFetch !== "function") { updNeedsRestart(); return; }
  if (update && update.source) { update = { ...update, source: { ...update.source, state: "working" } }; renderNotice(); updAfterState(); }
  let r = null;
  try { r = await window.cr.updateFetch(); } catch { r = null; }
  if (r && /no such call/i.test(String(r.error || ""))) { updNeedsRestart(); return; }
  if (r && r.ok && window.CR_PHONE) updFollowRun = (update && update.run) || null; // the Mac restarts by itself: follow it
  if (!r || !r.ok) { if (update && update.source) update = { ...update, source: { ...update.source, state: "failed", error: (r && r.error) || "The Mac didn't answer." } }; renderNotice(); updAfterState(); }
}

// "Settings changed" → Restart: the same relaunch as an update (main updates.js restart), under "Restarting Control
// Room…". A main without the call (it predates this code) → the restart-by-hand line.
async function updSettingsGo() {
  if (updBusy) return;
  if (!window.cr || typeof window.cr.settingsRestart !== "function" || typeof window.cr.onUpdating !== "function") { updNeedsRestart(); return; }
  updBusy = true; updWord = "Restarting";
  renderUpdateModal();
  await updShown();
  await updWait(UPD_CALM_MS);
  updStash(); updMarkFade();
  updAck = CRUpdatePlan.createAckWatch({ onMissing: () => { updWord = "Updating"; updNeedsRestart(); } });
  updAck.start();
  let r = null;
  try { r = await window.cr.settingsRestart(); } catch { r = null; }
  if (!r || !r.ok) { updAck.ack(); updWord = "Updating"; updNeedsRestart(); }
}

// ---------- Settings › Updates (SPEC "Updates"; both doors) ----------
// The version, one status line, and one button: "Check for updates" (asks the Mac now; starts nothing), or Update once
// there is one (the bar's own button, so its click is the bar's). CRUpdatePlan.updatesPage decides the words.
let updCheck = null, updChecking = false;
// Opening the page checks by itself (his 2026-12-19 report: the Laptop's page showed nothing new until he tapped Check;
// the hourly check had not come round yet). At most once every UPD_AUTO_MS per page load; only when the page would
// offer the Check button (nothing found yet), so it never replaces an update's own words.
let updAutoAt = 0;
const UPD_AUTO_MS = 5 * 60 * 1000;
const updPageNow = () => CRUpdatePlan.updatesPage({ update, plan: updPlan(), check: updCheck, checking: updChecking,
  restarting: updQuiet, updated: !!updJustAt && Date.now() - updJustAt < UPD_JUST_MS });
function updPageHtml() {
  const p = updPageNow();
  const btn = p.go ? `<button type="button" class="ub-go up-go" data-upd-go${p.go === "fetch" ? '="fetch"' : ""}>Update</button>`
    : p.check ? `<button type="button" class="btn up-check" data-upd-check${updChecking ? " disabled" : ""}>Check for updates</button>` : "";
  return `<div class="up-page"><div class="up-id"><b>Switchboard</b>${p.version ? `<span>Version ${esc(p.version)}</span>` : ""}</div>` +
    `<div class="up-line" role="status" data-upd-line>${esc(p.line)}</div>${p.note ? `<div class="up-note">${esc(p.note)}</div>` : ""}${btn}</div>` +
    updMoveHtml() +
    (typeof lkUpdPageHtml === "function" ? lkUpdPageHtml() : ""); // Your other Macs (the link add-on)
}
// The move to the new identity (SPEC "The move: the rows"): the Mac's own window only, since it is a click at that Mac.
// Main says every word and asks before it starts.
function updMoveHtml() {
  const m = updMove;
  if (!m || window.CR_PHONE || typeof (window.cr || {}).moveAct !== "function") return "";
  const btns = (m.buttons || []).map((b) => `<button type="button" class="btn up-check" data-upd-move="${esc(b.act)}">${esc(b.label)}</button>`).join("");
  return `<div class="up-page up-move"><div class="up-id"><b>Move to Switchboard</b></div><div class="up-line" role="status">${esc(m.line)}</div>` +
    `${m.note ? `<div class="up-note">${esc(m.note)}</div>` : ""}${btns ? `<div class="up-btns">${btns}</div>` : ""}</div>`;
}
const updDrawn = new WeakMap(); // section → the html last drawn in it (a push with no change leaves the page alone)
function updPageDraw(el) {
  const sec = el && el.isConnected && el.dataset.page === "updates" ? el.querySelector('[data-sec="updates"]') : null;
  if (!sec) return;
  const html = updPageHtml();
  if (updDrawn.get(sec) !== html) { sec.innerHTML = html; updDrawn.set(sec, html); }
}
// The Mac's update moved on (a state push: getting it, ready, failed): an open Updates page follows (his 2026-12-19
// report: on the Laptop his Update tap seemed to do nothing until he went home and back; the page never redrew).
function updAfterState() {
  updFollowMac();
  if (typeof menuEl === "undefined" || !menuEl) return;
  updPageDraw(menuEl.dataset.page === "updates" ? menuEl : menuEl.querySelector('.sm-pane[data-page="updates"]'));
}
async function updCheckNow(el) {
  if (updChecking) return;
  if (!window.cr || typeof window.cr.updateCheck !== "function") { updCheck = { ok: false, error: "restart Switchboard once." }; updPageDraw(el); return; }
  updChecking = true; updCheck = null; updPageDraw(el);
  let r = null;
  try { r = await window.cr.updateCheck(); } catch { r = null; }
  updChecking = false;
  // A phone page newer than the Mac's running app (the server's 404 "No such call."): the Mac needs its Update first.
  updCheck = !r ? { ok: false, error: "the Mac didn't answer." } : /no such call/i.test(String(r.error || "")) ? { ok: false, error: "update the Mac app first." }
    : r.ok === false ? { ok: false, error: String(r.error || "no answer") } : { ok: true };
  if (r && r.update && typeof r.update === "object") update = r.update;
  renderNotice(); updPageDraw(el);
}
if (typeof settingsSection === "function") settingsSection({ id: "updates", label: "Updates",
  value: () => CRUpdatePlan.updatesValue(updPageNow()),
  html: () => updPageHtml(),
  fill(el) {
    if (updChecking || !updPageNow().check || Date.now() - updAutoAt < UPD_AUTO_MS) return;
    updAutoAt = Date.now();
    updCheckNow(el);
  },
  click(e, el) {
    // The bar's own handler takes it. Getting the update in the background (fetch): Settings stays, so the user can go
    // on to the other Macs' rows (2026-12-18 8:48 AM CST); a relaunch closes it and opens it again after (updcarry.js).
    const go = e.target.closest("[data-upd-go]");
    // A restart keeps it too, both doors (updQuiet): it opens again on this page after.
    if (go) return "keep";
    const mv = e.target.closest("[data-upd-move]");
    if (mv) { window.cr.moveAct(mv.dataset.updMove).catch(() => {}); return "keep"; } // what came of it is the next state push
    if (e.target.closest("[data-upd-check]") && e.detail >= 1) updCheckNow(el);
    return "keep";
  } });
