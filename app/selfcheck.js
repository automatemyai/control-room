"use strict";
// Self-check (SPEC "Self-check"): the rail's notice and the Settings page with the details on both doors; the Mac's
// page also runs one. Main does the checking (src/main/selfcheck.js) and sends the snapshot only the banner's
// numbers and words (`selfcheck`); the details come from selfCheckDetails (the phone: selfCheckView, read only). The banner shows while
// the last run has a fail and the user has not dismissed that run; × hides it for that run, on both doors.

let selfCheck = null; // snapshot.selfcheck: { runId, at, version, failed, dismissed, running, notice }
// What this door counts: the phone leaves the folders problem out (lib/selfcheckview.js phoneView).
const scSeen = () => (selfCheck && window.CR_PHONE ? window.CRSelfCheckView.phoneView(selfCheck) : selfCheck);

// The rail's #notice (desktop sidebar foot, phone Agents screen): tmux not answering, the account switch, then the
// self-check banner. The update bar is its own element under the usage meters (update.js), redrawn here too.
// The mode marks' one-time note (the owner, 2026-12-08: "a one-time note: these lanes stop to ask, these don't"), per door:
// shown once any lane has a mode read, gone for good on its × (this browser's storage; a lost store shows it once more).
const MN_KEY = "cr.modeNote.seen";
let mnSeen = (() => { try { return localStorage.getItem(MN_KEY) === "1"; } catch { return false; } })();
function modeNoteHtml() {
  if (mnSeen || !Object.keys(agents).some((k) => CRUi.rowModeBadge({ mode: agents[k] && agents[k].mode }, MODE_LABEL))) return "";
  return `<div class="rn rn-blue mn-note" role="status"><div class="rn-row"><span class="rn-text"><b>Modes</b><span class="rn-q">` +
    `<span class="mn-i">${ICON.auto}</span> never asks · <span class="mn-i">${ICON.edits}</span> asks before commands</span></span><button type="button" class="rn-x" data-mn-x aria-label="Got it">×</button></div></div>`;
}

const SC_SHIELD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M12 3 5 6v5.5c0 4.4 3 8 7 9.5 4-1.5 7-5.1 7-9.5V6z"/><path d="M12 8.5v4"/><path d="M12 15.6h.01"/></svg>';

function renderNotice() {
  if (typeof renderUpdateBar === "function") renderUpdateBar();
  const el = document.getElementById("notice");
  if (!el) return;
  const tmux = tmuxOk ? "" : `<div class="rn rn-fail"><div class="rn-row"><span class="rn-text"><b>tmux is not answering</b><span class="rn-q">So no agent shows as running.</span></span></div></div>`;
  // The self-check banner, a card like the Inbox's (his 2026-12-08): an amber shield tile, the title and one line, a
  // chevron; a click or tap opens the details (the Mac's full panel; the phone's read-only one), × dismisses that run.
  const seen = scSeen(), b = seen ? window.CRSelfCheckView.banner(seen) : null;
  const card = b ? `<div class="sc-card" role="status"><button type="button" class="sc-open" data-sc-open aria-label="${esc(seen.notice)}">` +
    `<span class="sc-icon">${SC_SHIELD}</span><span class="sc-t"><b>${esc(b.title)}</b><span class="sc-s">${esc(b.sub)}</span></span>` +
    `<svg class="sc-chev" width="8" height="13" viewBox="0 0 8 13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1.5 1.5 5 5-5 5"/></svg></button>` +
    `<button type="button" class="sc-x" data-sc-dismiss="${selfCheck.runId}" aria-label="Dismiss this self-check notice">×</button></div>` : "";
  const acct = typeof accountNoticeHtml === "function" ? accountNoticeHtml() : ""; // the account switch (account.js)
  const html = tmux + acct + modeNoteHtml() + card;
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
const scUi = { open: new Set(), passOpen: false, fixes: {}, note: {}, noteOk: new Set(), acting: null, words: null, readOnly: false, keeper: null, keeperBusy: null, reviewing: null };
let scData = null, scEl = null;

function scDraw() {
  const body = scEl && scEl.isConnected && scEl.querySelector("[data-sc-body]");
  if (!body) return;
  const V = window.CRSelfCheckView;
  scUi.words = typeof groupNames === "undefined" ? null : groupNames;
  const html = V.bodyHtml(V.model(scData, Date.now(), typeof groupNames === "undefined" ? null : groupNames, scUi.readOnly), scUi);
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

// "Send to <keeper>" (no robot fix here): main measures the check again, then sends its ask into the keeper's lane only
// if it still fails (a fixed one clears: "Already fixed."); the chat stays closed.
async function scKeeper(id, follow) {
  if (scUi.keeperBusy || typeof window.cr.selfCheckKeeper !== "function") return;
  scUi.keeperBusy = id; delete scUi.note[id]; scUi.noteOk.delete(id); scDraw();
  let r = null;
  try { r = await window.cr.selfCheckKeeper(id); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
  scUi.keeperBusy = null;
  // A phone page newer than the Mac's running app (the server's 404 "No such call."): the Mac needs its Update first.
  const err = r && /no such call/i.test(String(r.error || "")) ? "update the Mac first (tap Update)." : (r && r.error) || "the Mac did not answer.";
  if (r && r.cleared) { scUi.note[id] = "Already fixed."; scUi.noteOk.add(id); if (follow) await follow(); return; }
  scUi.note[id] = r && r.ok !== false ? `Sent to ${scUi.keeper}.` : `Not sent: ${err}`;
  if (r && r.ok !== false) scUi.noteOk.add(id);
  scDraw();
  if (follow) await follow();
}

// The "Claude Code up to date" card's own button (main/claudeact.js): switch to the self-updating copy, or restart the
// idle lanes still on an older one. Its result is the card's note; main runs the self-check again after.
// The folder card's buttons (Allow folders, Open System Settings) go the same way; their note lands on that card.
async function scAct(act, follow) {
  if (scUi.acting || typeof window.cr.claudeAct !== "function") return;
  const card = act === "folders" || act === "fsettings" ? "folders" : "version-current";
  scUi.acting = act; delete scUi.note[card]; scUi.noteOk.delete(card); scDraw();
  let r = null;
  try { r = await window.cr.claudeAct(act); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
  scUi.acting = null;
  scUi.note[card] = (r && (r.note || r.error)) || "The Mac did not answer.";
  if (r && r.ok && r.note) scUi.noteOk.add(card); // a step that worked reads as a plain line, never in red
  scDraw();
  await new Promise((res) => setTimeout(res, 300));
  await follow();
}

// "Mark reviewed" on the held-sends / cant-read card (main selfcheck markReviewed): older log lines stop counting, then
// main runs the check again; a refusal is the card's note.
async function scReviewed(id, follow) {
  if (scUi.reviewing || typeof window.cr.selfCheckReviewed !== "function") return;
  scUi.reviewing = id; delete scUi.note[id]; scDraw();
  let r = null;
  try { r = await window.cr.selfCheckReviewed(id); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
  scUi.reviewing = null;
  if (!r || !r.ok) scUi.note[id] = (r && r.error) || "The Mac did not answer.";
  scDraw();
  await new Promise((res) => setTimeout(res, 300));
  await follow();
}

// Draws the details into el (anything holding [data-sc-body]) and follows a run; `fake` (the dev snapshot only) draws
// those details and never asks main. Settings › Self-check is this, as a page, on both doors (ruled 2026-12-09 5:02 PM
// CST; the phone 2026-12-10). The phone's is read only: what each check found, from selfCheckView (main's details(),
// which starts nothing), with Check now and Send to <keeper> but no fix or switch button.
let scCtx = null; // { el, fake, follow }: the details now shown
async function scMount(el, fake) {
  scUi.open = new Set(); scUi.passOpen = false; scUi.fixes = {}; scUi.note = {}; scUi.noteOk = new Set(); scUi.acting = null; scUi.keeper = null; scUi.keeperBusy = null; scData = fake || null;
  scUi.readOnly = !!window.CR_PHONE;
  scEl = el;
  const read = () => (scUi.readOnly ? window.cr.selfCheckView() : window.cr.selfCheckDetails());
  const load = async () => {
    let d = null; try { d = await read(); } catch { d = null; }
    if (d && d.ok === false) d = null; // a refusal is not a result
    if (scEl !== el) return null;
    scData = d; scUi.keeper = d && d.keeper ? shortName(d.keeper) : null;
    if (!scUi.readOnly) await scReadFixes(); scDraw(); return d;
  };
  // A run going (the weekly one, a click, a stale signals result, or the signals check's child): follow it to its end.
  const follow = async () => { let d = await load(); while (d && (d.running || d.signalsRunning) && el.isConnected) { await new Promise((r) => setTimeout(r, 2000)); d = await load(); } };
  scCtx = { el, fake: !!fake, follow };
  if (fake) { scDraw(); return el; }
  await follow();
  return el;
}

// A click inside the details: true = handled (the page or overlay stays).
function scClick(e) {
  const c = scCtx;
  if (!c || !c.el.contains(e.target)) return false;
  const { fake, follow } = c;
  const pass = e.target.closest("[data-sk-pass]");
  if (pass) { scUi.passOpen = !scUi.passOpen; scDraw(); return true; }
  const det = e.target.closest("[data-sk-detail]");
  if (det) { const id = det.dataset.skDetail; if (scUi.open.has(id)) scUi.open.delete(id); else scUi.open.add(id); scDraw(); return true; }
  const fix = e.target.closest("[data-sk-fix]");
  if (fix) { if (!fix.disabled && e.detail >= 1) scFix(fix.dataset.skFix); return true; }
  const kp = e.target.closest("[data-sk-keeper]");
  if (kp) { if (!kp.disabled && e.detail >= 1 && !fake) scKeeper(kp.dataset.skKeeper, follow); return true; }
  const rv = e.target.closest("[data-sk-reviewed]");
  if (rv) { if (!rv.disabled && e.detail >= 1 && !fake) scReviewed(rv.dataset.skReviewed, follow); return true; }
  const act = e.target.closest("[data-sk-act]");
  if (act) { if (!act.disabled && e.detail >= 1 && !fake) scAct(act.dataset.skAct, follow); return true; }
  const go = e.target.closest("[data-sc-run]");
  if (!go) return false;
  if (go.disabled || e.detail < 1 || fake) return true; // a pointer click only
  scData = { ...(scData || {}), running: true }; scDraw();
  window.cr.selfCheckRun().catch(() => { /* the details say what is stored */ });
  setTimeout(follow, 300);
  return true;
}

// Opens the details: Settings › Self-check on both doors; the dev snapshot's fake gets the overlay.
async function showSelfCheck(fake) {
  if (!fake) { openSettingsAt("selfcheck"); return null; }
  const el = openOverlay(`<div class="run-title"><b>Self-check</b></div><div class="sk-body" data-sc-body><div class="run-quiet">Loading…</div></div>`, null, "Self-check");
  el.querySelector(".run-dlg").classList.add("sk-dlg");
  el.onclick = (e) => { if (e.target.closest("[data-run-cancel]")) { closeOverlay(); return; } scClick(e); };
  return scMount(el, fake);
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
  // After this click has passed: app.js's click-outside (a later listener on this same document) would close the
  // Settings window this opens, the banner being outside it.
  if (e.target.closest?.("[data-sc-open]")) { e.stopPropagation(); closeMenu(); setTimeout(() => showSelfCheck(), 0); }
});

// Settings → Self-check, on both doors (settings-menu.js); the banner's click above opens it.
// The count ("1 needs a look") includes a failing Claude Code signals check (its own run; the banner is the self-check's only).
const scChanged = () => { const v = scSeen(); return window.CRSelfCheckView.needsWords((v ? v.failed || 0 : 0) + (v && v.signalsFailed ? 1 : 0)); };
settingsSection({ id: "selfcheck", label: "Self-check",
  value: scChanged,
  html: () => `<div class="sk-body sk-inpage" data-sc-body><div class="run-quiet">Loading…</div></div>`,
  fill: (el) => { const sec = el.querySelector('[data-sec="selfcheck"]'); if (sec) scMount(sec, null); },
  click: (e) => (scClick(e) ? "keep" : undefined) });

// Settings › Folder access (SPEC "Folder access"), on the Mac only: its own page (ruled 2026-12-10: every setting inside
// the one Settings window). One line saying where it stands and the one button that moves it: Allow folders (the macOS
// asks come now, while the user is looking) or, after a no, Open System Settings. The same acts as the self-check's
// folder card (claudeAct); main runs the self-check again after. The row's word is the snapshot's `folders` (names only).
let faSnap = null, faBusy = "", faNote = "";
const faValue = () => (!faSnap ? "" : faSnap.state === "allowed" ? "Allowed" : faSnap.state === "blocked" ? "Blocked" : "Not asked");
function faHtml() {
  const st = faSnap && faSnap.state, names = ((faSnap && faSnap.blocked) || []).join(", ");
  const line = st === "allowed" ? "Agents can open Desktop, Documents and Downloads."
    : st === "blocked" ? `macOS blocks ${names || "a folder"}.` : "macOS asks once per folder.";
  const act = st === "allowed" ? "" : st === "blocked" ? "fsettings" : "folders";
  const label = act === "folders" ? (faBusy ? "Click Allow on each ask…" : "Allow folders") : faBusy ? "Opening…" : "Open System Settings";
  return (act ? smAct(`data-fa-act="${act}"${faBusy ? " disabled" : ""}`, line, label) : `<div class="sm-note">${esc(line)}</div>`) +
    (faNote ? `<div class="sm-note" data-fa-note>${esc(faNote)}</div>` : "");
}
function faDraw() { for (const b of document.querySelectorAll(".settings-menu [data-fa-body]")) b.innerHTML = faHtml(); }
async function faAct(act) {
  if (faBusy || typeof window.cr.claudeAct !== "function") return;
  faBusy = act; faNote = ""; faDraw();
  let r = null;
  try { r = await window.cr.claudeAct(act); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
  faBusy = ""; faNote = (r && (r.note || r.error)) || "The Mac did not answer.";
  faDraw();
}
settingsSection({ id: "folders", label: "Folder access", value: faValue,
  html: () => (window.CR_PHONE ? "" : `<div data-fa-body>${faHtml()}</div>`),
  click(e) {
    const b = e.target.closest("[data-fa-act]");
    if (b && !b.disabled && e.detail >= 1) { e.stopPropagation(); faAct(b.dataset.faAct); } // a pointer click only; the row redraws
    return "keep";
  } });
