"use strict";
// Self-check (SPEC "Self-check"): the rail's notice on both doors, and on the Mac the Settings row that opens the
// details and runs one. Main does the checking (src/main/selfcheck.js) and sends the snapshot only the banner's
// numbers and words (`selfcheck`); the details come from selfCheckDetails, never on the phone. The banner shows while
// the last run has a fail and the user has not dismissed that run; × hides it for that run, on both doors.

let selfCheck = null; // snapshot.selfcheck: { runId, at, version, failed, dismissed, running, notice }

// The rail's #notice (desktop sidebar foot, phone Agents screen): tmux not answering, the account switch, then the
// self-check banner. The update bar is its own element under the usage meters (update.js), redrawn here too.
// The mode marks' one-time note (the owner, 2026-12-08: "a one-time note: these lanes stop to ask, these don't"), per door:
// shown once any lane has a mode read, gone for good on its × (this browser's storage; a lost store shows it once more).
const MN_KEY = "cr.modeNote.seen";
let mnSeen = (() => { try { return localStorage.getItem(MN_KEY) === "1"; } catch { return false; } })();
function modeNoteHtml() {
  if (mnSeen || !Object.keys(agents).some((k) => CRUi.rowModeBadge({ mode: agents[k] && agents[k].mode }, MODE_LABEL))) return "";
  return `<div class="rn rn-blue mn-note" role="status"><div class="rn-row"><span class="rn-text">The mark on each lane shows how it works: ` +
    `<span class="mn-i">${ICON.auto}</span> runs without stopping to ask; <span class="mn-i">${ICON.edits}</span> edits on its own but stops to ask before commands. ` +
    `${window.CR_PHONE ? "Tap" : "Click"} a mark to switch that lane.</span><button type="button" class="rn-x" data-mn-x aria-label="Got it">×</button></div></div>`;
}

function renderNotice() {
  if (typeof renderUpdateBar === "function") renderUpdateBar();
  const el = document.getElementById("notice");
  if (!el) return;
  const tmux = tmuxOk ? "" : `<div class="rn"><div class="rn-row"><span class="rn-text">tmux is not answering, so no agent shows as running.</span></div></div>`;
  const sc = selfCheck && selfCheck.notice && !selfCheck.dismissed ? selfCheck : null;
  const text = sc ? (window.CR_PHONE ? `<span class="sc-text rn-text">${esc(sc.notice)}</span>`
    : `<button type="button" class="sc-text rn-text" data-sc-open title="Open the self-check">${esc(sc.notice)}</button>`) : "";
  const acct = typeof accountNoticeHtml === "function" ? accountNoticeHtml() : ""; // the account switch (account.js)
  const html = tmux + acct + modeNoteHtml() + (sc ? `<div class="rn rn-bad sc-banner" role="status"><div class="rn-row">${text}<button type="button" class="sc-x rn-x" data-sc-dismiss="${sc.runId}" aria-label="Dismiss this self-check notice">×</button></div></div>` : "");
  // Compared with what was last written, not the live DOM: spinners carry a phase the page adds (util.js), and a
  // rebuild while the user's pointer is down would swallow the click.
  if (el.dataset.key !== html) {
    // The sign-in card's code box (account.js) keeps what he pasted and its focus across a redraw.
    const box = el.querySelector("[data-acct-code]"), kept = box ? box.value : "", had = !!box && document.activeElement === box;
    el.dataset.key = html; el.innerHTML = html;
    const nb = kept || had ? el.querySelector("[data-acct-code]") : null;
    if (nb) { nb.value = kept; if (had) nb.focus(); }
  }
}

// The panel (ruled 2026-11-06 8:34 AM CST: "Still think this is hard to look at"): a summary sentence with a big
// status icon, problems first as cards (plain name, what it means, the action), passing checks folded into one row,
// and the raw detail only behind "Details". The words and markup are lib/selfcheckview.js (tested); this file keeps the
// open/fold state, follows a run, and asks Robots for each problem's "Have X fix it" (its robot's own button).
const scUi = { open: new Set(), passOpen: false, fixes: {}, note: {}, acting: null, words: null };
let scData = null, scEl = null;

function scDraw() {
  const body = scEl && scEl.isConnected && scEl.querySelector("[data-sc-body]");
  if (!body) return;
  const V = window.CRSelfCheckView;
  scUi.words = typeof groupNames === "undefined" ? null : groupNames;
  const html = V.bodyHtml(V.model(scData, Date.now(), typeof groupNames === "undefined" ? null : groupNames), scUi);
  if (body.dataset.key !== html) { body.dataset.key = html; body.innerHTML = html; }
}

// The Robots rows behind a problem card's fix button: its owner and whether a fix is under way (robots.js shapes).
async function scReadFixes() {
  const V = window.CRSelfCheckView;
  const want = new Set(V.model(scData, Date.now(), typeof groupNames === "undefined" ? null : groupNames).problems.map((c) => c.fixRobot).filter(Boolean));
  if (!want.size || typeof window.cr.robots !== "function") { scUi.fixes = {}; return; }
  let r = null;
  try { r = await window.cr.robots(); } catch { r = null; }
  const fixes = {};
  for (const b of (r && r.robots) || []) {
    if (!want.has(b.id) || !b.owner) continue;
    if (b.fix && b.fix.busy) fixes[b.id] = { busy: true, text: b.fix.text };
    else if (b.ask) fixes[b.id] = { busy: false, text: `Have ${shortName(b.owner)} fix it` };
  }
  scUi.fixes = fixes;
}

// The user clicked "Have X fix it": the robot's own fix (main/robots.js), the chat stays closed.
async function scFix(id) {
  const f = scUi.fixes[id];
  if (!f || f.busy) return;
  scUi.fixes[id] = { busy: true, text: "Sending…" };
  delete scUi.note[id];
  scDraw();
  let r = null;
  try { r = await window.cr.robotFix(id); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
  if (r && r.ok && r.fix) scUi.fixes[id] = { busy: !!r.fix.busy, text: r.fix.text };
  else { scUi.fixes[id] = f; scUi.note[id] = `Not sent: ${(r && r.error) || "the Mac did not answer."}`; }
  scDraw();
}

// The "Claude Code up to date" card's own button (main/claudeact.js): switch to the self-updating copy, or restart the
// idle lanes still on an older one. Its result is the card's note; main runs the self-check again after.
async function scAct(act, follow) {
  if (scUi.acting || typeof window.cr.claudeAct !== "function") return;
  scUi.acting = act; delete scUi.note["version-current"]; scDraw();
  let r = null;
  try { r = await window.cr.claudeAct(act); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
  scUi.acting = null;
  scUi.note["version-current"] = (r && (r.note || r.error)) || "The Mac did not answer.";
  scDraw();
  await new Promise((res) => setTimeout(res, 300));
  await follow();
}

// Opens the panel; `fake` (the dev snapshot only) draws those details and never asks main.
async function showSelfCheck(fake) {
  scUi.open = new Set(); scUi.passOpen = false; scUi.fixes = {}; scUi.note = {}; scUi.acting = null; scData = fake || null;
  const el = openOverlay(`<div class="run-title"><b>Self-check</b></div><div class="sk-body" data-sc-body><div class="run-quiet">Loading…</div></div>`, null, "Self-check");
  el.querySelector(".run-dlg").classList.add("sk-dlg");
  scEl = el;
  if (fake) { scDraw(); return el; }
  const load = async () => { let d = null; try { d = await window.cr.selfCheckDetails(); } catch { d = null; } scData = d; await scReadFixes(); scDraw(); return d; };
  // A run going (the weekly one, a click, a stale signals result, or the signals check's child): follow it to its end.
  const follow = async () => { let d = await load(); while (d && (d.running || d.signalsRunning) && el.isConnected) { await new Promise((r) => setTimeout(r, 2000)); d = await load(); } };
  el.onclick = async (e) => {
    if (e.target.closest("[data-run-cancel]")) { closeOverlay(); return; }
    const pass = e.target.closest("[data-sk-pass]");
    if (pass) { scUi.passOpen = !scUi.passOpen; scDraw(); return; }
    const det = e.target.closest("[data-sk-detail]");
    if (det) { const id = det.dataset.skDetail; if (scUi.open.has(id)) scUi.open.delete(id); else scUi.open.add(id); scDraw(); return; }
    const fix = e.target.closest("[data-sk-fix]");
    if (fix && !fix.disabled && e.detail >= 1) { scFix(fix.dataset.skFix); return; }
    const act = e.target.closest("[data-sk-act]");
    if (act && !act.disabled && e.detail >= 1 && !fake) { scAct(act.dataset.skAct, follow); return; }
    const go = e.target.closest("[data-sc-run]");
    if (!go || go.disabled || e.detail < 1 || fake) return; // a pointer click only
    scData = { ...(scData || {}), running: true }; scDraw();
    window.cr.selfCheckRun().catch(() => { /* the details say what is stored */ });
    await new Promise((r) => setTimeout(r, 300));
    await follow();
  };
  await follow();
  return el;
}

document.addEventListener("click", (e) => {
  if (e.target.closest?.("[data-mn-x]")) {
    e.stopPropagation(); mnSeen = true;
    try { localStorage.setItem(MN_KEY, "1"); } catch { /* shown once more next launch */ }
    renderNotice(); return;
  }
  const x = e.target.closest?.("[data-sc-dismiss]");
  if (x) {
    e.stopPropagation();
    window.cr.selfCheckDismiss(Number(x.dataset.scDismiss));
    if (selfCheck) selfCheck = { ...selfCheck, dismissed: true };
    renderNotice();
    return;
  }
  if (!window.CR_PHONE && e.target.closest?.("[data-sc-open]")) { e.stopPropagation(); closeMenu(); showSelfCheck(); }
});

// Settings → Self-check, on the Mac only (settings-menu.js); its document click handler above opens it.
// The count ("1 needs a look") includes a failing Claude Code signals check (its own run; the banner is the self-check's only).
const scChanged = () => window.CRSelfCheckView.needsWords((selfCheck ? selfCheck.failed || 0 : 0) + (selfCheck && selfCheck.signalsFailed ? 1 : 0));
settingsSection({ id: "selfcheck", label: "Self-check", go: "data-sc-open",
  value: scChanged,
  html: () => (window.CR_PHONE ? "" : smRow("data-sc-open", "Self-check…", scChanged(),
    "Whether Claude Code's signals still look as this app expects")) });
