"use strict";
// Click the composer's context ring to clear or compact that agent (Clear is the default since 2026-11-10; runClear). Only on the user's click and confirm: the notes message
// goes out through the normal send path, and "/compact" is held (chat.js `held`) until the turn that
// message starts has ended, and goes out only if the agent's last reply is "Ready to compact." (lib/turns.js).
// When it already signed off and nothing happened since, the confirm offers "/compact" now, or Ask again.

// The Integrator's text (2026-11-10 9:00 AM CST: a peer's reply reaches a cleared session, its idle subscription does not); <lane> is the lane's letter, lowercase, or "integrator".
// Control Room's own runner (rec.clearNotePath set): its note path and its sign-off, nothing of a project's own rules.
const crClearNote = (p) => `Before you clear: if you're mid-task, finish the step in flight. Rewrite ${p} now, even if nothing changed, with line 1 'CURRENT TASK: …' ('CURRENT TASK: none' when no task is in progress: then you are not woken after the clear), then NEXT STEP, IN FLIGHT (each background job and sub-agent with its output file), OPEN QUESTIONS and UNSAVED WORK. Then reply only 'Ready to clear.' If you truly can't stop yet, reply 'Not ready:' and the reason in one line.`;
const clearNote = (k) => { if (rec(k).clearNotePath) return crClearNote(rec(k).clearNotePath); const a = byKey[k] || {}; return `Before you clear: if you're mid-task, finish the step in flight. Update your context doc for anything you changed this session. Rewrite tmp/handoff/${String(a.letter || a.name || k).toLowerCase()}.md now, even if nothing changed (the clear refuses a note older than 10 minutes), with line 1 'CURRENT TASK: …' ('CURRENT TASK: none' when no task is in progress, backlog items aside: then it is not woken after the clear), then NEXT STEP, IN FLIGHT (each background job, sub-agent and browser with its output file, and each lane you're waiting on with the reply you expect; if you subscribed to a lane's idle notice, say to re-subscribe, because the clear drops it), CRONS (your scheduled jobs: they survive the clear and wake you themselves, so never list them under IN FLIGHT), OPEN ASKS, and UNCOMMITTED FILES. Then reply only 'Ready to clear.' If you truly can't stop yet, reply 'Not ready:' and the reason in one line.`; };

// prep: config compactPrep, what the agent does before signing off (unset = save what must not be lost).
const compactNoteFor = (prep) => `Before you compact: ${prep || "save anything from this session that must not be lost, wherever this project keeps its notes"}. Then reply only 'Ready to compact.' If you truly can't stop yet (risky half-done work, or a decision only I can make), reply 'Not ready:' and the reason in one line instead.`;
let COMPACT_NOTE = compactNoteFor("");

// The composer's ring as a button; "" until there is a context reading.
function ctxButton(k) {
  const ctx = rec(k).ctx;
  if (!ctx || typeof ctx.pct !== "number") return "";
  const b = CRUsage.ctxBar(ctx);
  // While main clears it, the ring is a plain spinner on the button that started it (his 12-09: progress on the button).
  if (clearingLane[k] || macClear(k) === "running") return `<button class="ctx-btn is-busy" data-compact="${esc(k)}" title="Clearing…" aria-label="Clearing" aria-busy="true" disabled><span class="spin" aria-hidden="true"></span></button>`;
  const tip = `${b ? b.text : Math.round(ctx.pct) + "% of context used"} · click to ${rec(k).canClear ? "clear or compact" : "compact"}`;
  return `<button class="ctx-btn" data-compact="${esc(k)}" title="${esc(tip)}" aria-haspopup="dialog">${ctxHtml(ctx, false, null)}</button>`;
}

// The Clear the Mac itself is holding for this agent (main/actions.js clearHoldTick): "waiting" | "running" | "".
const macClear = (k) => (rec(k).clearHold && rec(k).clearHold.state) || "";
const MAC_CLEAR_HID = "mc:"; // its waiting bubble's id is "mc:<key>" (chat.js heldFor)
// Why the last one did not clear, said once per page in that chat (the Mac sends it to every door).
const clearSaidSeen = {}, macClearSeen = {};
function clearSaidTake() {
  for (const k of Object.keys(agents || {})) {
    // The waiting bubble and the spinner follow the Mac's word: redraw that chat when it changes.
    const st = macClear(k);
    if ((macClearSeen[k] || "") !== st) { macClearSeen[k] = st; if (items[k]) renderLog(k, st ? { forceBottom: true } : {}); refreshComposerLabels(k); }
    const s = agents[k] && agents[k].clearSaid;
    if (!s || !s.text || clearSaidSeen[k] === s.at) continue;
    clearSaidSeen[k] = s.at; ringSay(k, s.text);
  }
}

// Why Compact is unavailable right now, or "".
function compactBlocked(k) {
  const r = rec(k);
  if (!r.running) return "It is not running.";
  if (r.dialog || r.status === "needs") return "A permission prompt or question is open. Answer it first.";
  if (macClear(k) || (held[k] || []).some((h) => /^\/(compact|clear)\b/.test(h.text))) return "A compact or clear is already waiting for this turn to end.";
  return "";
}

// The shortcut (ruled 2026-11-05 6:35 PM CST): its latest reply already said "Ready to compact." and nothing
// happened since (lib/turns.js readySignOff; the record's lastStop first), nothing sent from here is still waiting → { at }, else null.
function readyNow(k, word = "compact") {
  if (compactBlocked(k) || (held[k] || []).length || CRFold.unarrived(items[k], pendingFor(k)).length) return null;
  return CRTurns.readySignOff(items[k], rec(k), word);
}

// The confirm's context bar: "72k of 1M tokens" and the %, a thin bar with faint marks at the project's hook's lines; "" without a size.
function ctxBarHtml(k) {
  const b = CRUsage.ctxBar(rec(k).ctx);
  if (!b) return "";
  const lvl = CRUsage.ctxLevel(b.pct);
  const marks = b.marks.map((m) => `<i class="cc-mark" style="left:${m.at}%" title="${esc(m.label)}"></i>`).join("");
  return `<div class="cc-ctx${lvl ? " " + lvl : ""}"><div class="cc-bar"><span class="cc-fill" style="width:${b.pct.toFixed(1)}%"></span>${marks}</div>` +
    `<div class="cc-nums"><span>${esc(b.text)}</span><span>${Math.round(b.pct)}%</span></div></div>`;
}

// Next to what was clicked: just above it, or just below when there is no room above.
function placeAt(el, anchor) {
  document.body.appendChild(el);
  const a = anchor.getBoundingClientRect(), r = el.getBoundingClientRect();
  el.style.left = Math.max(8, Math.min(a.left - 6, innerWidth - r.width - 8)) + "px";
  el.style.top = (a.top - r.height - 6 >= 8 ? a.top - r.height - 6 : Math.min(a.bottom + 6, innerHeight - r.height - 8)) + "px";
}

// The ring's popup (ruled 2026-11-10 8:46 AM CST: "clear is the new default"): the name and the context bar, no
// explaining sentence; Cancel · Compact · Clear (primary). Compact uses the shortcut when the lane already signed off.
// During a flush Clear is greyed with "flush running" (the self-clear script refuses one anyway).
// An agent whose project has no self-clear script (rec.canClear false) gets Cancel · Compact (primary), no Clear.
const flushRunning = () => typeof flush === "object" && !!flush && flush.phase === "running";
function showCompactConfirm(btn, k, loaded = false) {
  closeMenu();
  // From a phone row the chat may not be open: read its transcript first, so the shortcut can be seen.
  if (!items[k] && !loaded && typeof loadItems === "function") { loadItems(k).then(() => showCompactConfirm(btn, k, true)); return; }
  const why = compactBlocked(k), name = byKey[k]?.name || k, ready = why ? null : readyNow(k), canClear = !!rec(k).canClear, flushing = !why && canClear && flushRunning();
  menuEl = document.createElement("div");
  menuEl.className = "menu confirm"; menuEl.setAttribute("role", "dialog"); menuEl.dataset.returnTa = k; menuEl.setAttribute("aria-label", (canClear ? "Clear or compact " : "Compact ") + name);
  const bar = ctxBarHtml(k);
  const pct = !bar && rec(k).ctx && typeof rec(k).ctx.pct === "number" ? ` · ${Math.round(rec(k).ctx.pct)}% of context` : "";
  const off = why ? " disabled" : "";
  menuEl.innerHTML = `<p><b>${esc(name)}</b>${esc(pct)}</p>${bar}` +
    (why ? `<p class="confirm-why">${esc(why)}</p>` : flushing ? `<p class="cc-sub">Clear waits: flush running</p>` : "") +
    `<div class="confirm-actions"><button class="btn" data-cc-cancel>Cancel</button>` +
    `<button class="btn${canClear ? "" : " primary"}" ${ready ? "data-cc-now" : "data-cc-go"}${off}${ready ? ` title="It already said Ready to compact${ready.at ? " at " + esc(centralTime(ready.at)) : ""}"` : ""}>Compact</button>` +
    (canClear ? `<button class="btn primary" data-cc-clear${why || flushing ? " disabled" : ""}${flushing ? ' title="flush running"' : ""}>Clear</button>` : "") + `</div>`;
  placeAt(menuEl, btn);
  menuEl.querySelector(why ? "[data-cc-cancel]" : flushing || !canClear ? "[data-cc-now],[data-cc-go]" : "[data-cc-clear]").focus({ preventScroll: true });
  menuEl.onclick = (e) => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    e.stopPropagation();
    closeMenu(); // returns the caret to the box (app.js)
    if (b.hasAttribute("data-cc-go")) runCompact(k);
    else if (b.hasAttribute("data-cc-now")) compactNow(k);
    else if (b.hasAttribute("data-cc-clear")) runClear(k);
  };
  menuEl.onkeydown = (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(); taOf(k)?.focus({ preventScroll: true }); }
  };
}

// "/compact" now, on the user's click, through the normal send path. Checked again first: something that happened while
// the confirm was open sends nothing.
async function compactNow(k) {
  const why = compactBlocked(k);
  if (why) { ringSay(k, why); return; }
  if (!readyNow(k)) { ringSay(k, `Not compacted: ${shortName(k)} did something after its sign-off. Click the ring again.`); return; }
  const r = await window.cr.send(k, "/compact");
  if (!r.ok) { ringSay(k, "Not compacted: " + r.error); return; }
  addPending(k, "/compact");
  ringSay(k, "");
  renderLog(k, { forceBottom: true });
}

async function runCompact(k) {
  const why = compactBlocked(k);
  if (why) { ringSay(k, why); return; }
  const after = Date.now();
  const button = CRButton.of("compact");
  const r = await window.cr.send(k, COMPACT_NOTE, { button });
  if (!r.ok) { ringSay(k, "Not compacted: " + r.error); return; }
  addPending(k, COMPACT_NOTE, Date.now(), button);
  (held[k] ||= []).push({ text: "/compact", after, note: COMPACT_NOTE, sinceAt: rec(k).since || 0 });
  ringSay(k, "");
  renderLog(k, { forceBottom: true });
}

const CLEAR_NOTE_FRESH_MS = 8 * 60 * 1000;

// The Clear button: the notes message now, then the clear itself waits for "Ready to clear.". The Mac keeps that wait
// (send's holdClear → main/actions.js clearHoldTick), so it clears whether or not this page stays awake; the row's
// clearHold draws the waiting bubble and the spinner. A Mac that did not take the hold (r.held unset): this page holds
// it as before (compactGate, then compose.js flushHeld calls clearGo).
async function runClear(k) {
  if (!rec(k).canClear) { ringSay(k, "Clear is not set up for this agent's project."); return; } // no script there: send nothing (clearlane.js canClear)
  const why = compactBlocked(k) || (flushRunning() ? "A flush is running. Clear after it ends." : "");
  if (why) { ringSay(k, why); return; }
  // Already signed off "Ready to clear." with nothing since: no second notes round, clear now, while the note is young
  // enough for the script (it refuses one older than 10 min); an older sign-off gets the notes round again.
  const ready = readyNow(k, "clear");
  if (ready && ready.at && Date.now() - ready.at < CLEAR_NOTE_FRESH_MS) { clearGo(k); return; }
  const after = Date.now(), note = clearNote(k);
  const button = CRButton.of("clear");
  const r = await window.cr.send(k, note, { button, holdClear: true });
  if (!r.ok) { ringSay(k, "Not cleared: " + r.error); return; }
  addPending(k, note, Date.now(), button);
  if (!r.held) (held[k] ||= []).push({ text: "/clear", after, note, clear: true, sinceAt: rec(k).since || 0 });
  ringSay(k, "");
  renderLog(k, { forceBottom: true });
}

// Main runs the project's self-clear script from outside the pane (clearlane.js). His 12-09 ruling: success shows
// nothing (the chat's Cleared bar is the proof); while it runs the ring spins; a failure is a quiet line in the chat.
const clearingLane = {};
async function clearGo(k) {
  ringSay(k, ""); clearingLane[k] = true; refreshComposerLabels(k);
  let r = null;
  try { r = await window.cr.clearLane(k); } finally { clearingLane[k] = false; refreshComposerLabels(k); }
  if (r && r.ok) ringSay(k, r.note || "");
  else if (r && r.offline) ringSay(k, "Clear started. The Mac lost the connection before it answered; look at the chat.");
  else ringSay(k, "Not cleared: " + ((r && r.error) || "no answer."));
}

// "Restart agent", the last item of a row's menu on both doors (SPEC "Restart agent"): only for a running agent of
// this Mac that is not working and not waiting on the user; never the Inbox row.
const restartOffered = (k) => !!byKey[k] && !byKey[k].remote && S.canRestart(rec(k), rec(k).running);
// Main does it (main.js restartAgent). A restart that worked says nothing (the chat shows it resumed); one that did
// not is a quiet line in its chat, opened so the line is seen.
async function restartGo(k) {
  ringSay(k, "");
  const r = await window.cr.restartAgent(k).catch(() => null);
  const msg = r && r.ok ? r.note || "" : `Didn't restart it: ${(r && r.error) || "no answer."}`;
  if (!msg) return;
  if (!panes.includes(k) && typeof openHere === "function") openHere(k);
  ringSay(k, msg);
}

// A held compact whose turn ended without the sign-off is dropped with a quiet note ("Not ready: <why>" shows the
// why); "" when it may go.
// Returns "wait" while the turn is still going.
function compactGate(k, h) {
  const r = rec(k), quietMs = r.since ? Date.now() - r.since : 0;
  // The lane's own Stop after the note decides at once (lib/turns.js stopSignoff); the transcript and quiet timer otherwise.
  const word = h.clear ? "clear" : "compact";
  // The rows and the Stop carry the Mac's clock; h.after is this screen's (a phone ahead of the Mac never matched). sinceAt
  // is the Mac's own since when it was held, no later than the ask by the Mac's clock.
  const after = h.sinceAt > 0 ? Math.min(h.after || h.sinceAt, h.sinceAt) : h.after;
  const v = CRTurns.compactVerdict(items[k], { note: h.note, after, quietMs, stop: r.lastStop || null,
    ...(h.clear ? { isReady: CRTurns.isReadyToClear, word } : {}) });
  if (v.state === "wait") {
    clearTimeout(compactGate.t?.[k]);
    (compactGate.t ||= {})[k] = setTimeout(() => flushHeld(k), CRTurns.QUIET_FALLBACK + 500);
    return "wait";
  }
  if (v.state === "send") return "";
  return CRTurns.compactDropNote(byKey[k]?.name || k, v, word);
}
