"use strict";
// Chat log of one pane, folded like the Claude desktop app (lib/fold.js): the user's messages as right bubbles,
// replies as plain text, every run of thinking and tool calls as quiet lines that open on click.
// Everything from a transcript is untrusted text: esc(), or md() (markdown, sanitized) for message bodies.

const expanded = new Set(); // ids of open step lines

function stepButton(id, label, open, canOpen) {
  return `<button class="step${open ? " open" : ""}"${canOpen ? ` data-x="${esc(id)}"` : " disabled"}><span class="step-t">${esc(label)}</span>${canOpen ? ICON.chev : ""}</button>`;
}

function stepsHtml(b) {
  // One quiet summary line per run ("Ran 5 commands, read 2 files (1 failed) ›"); details on click.
  // While closing, the details stay drawn until their collapse ends (motion.js).
  const id = b.id + ":s", open = expanded.has(id);
  let html = stepButton(id, b.summary, open, true);
  if (open || Motion.stepClosing(id)) {
    html += `<div class="step-more" data-more="${esc(id)}">`;
    if (b.thoughts.length) html += `<div class="step-body">${b.thoughts.map((t) => `<p>${esc(t)}</p>`).join("")}</div>`;
    html += `<div class="step-body mono-list">${b.lines.map((l) => l.details.map((d) =>
      `<div${d.failed ? ' class="failed"' : ""}><b>${esc(d.name)}</b>${esc(d.summary)}${d.failed ? ' <span class="fail">failed</span>' : ""}</div>`).join("")).join("")}</div></div>`;
  }
  return `<div class="steps">${html}</div>`;
}

// A peer message's line ("Message from C") opens in place to show what it sent, through md() (sanitized) like any
// message; long ones are cut (CRFold.peerText) with "Show all". Closed by default; a <button>, so Enter, Space and a
// tap all work. Uses the step lines' open set and motion.
const peerAll = new Set(); // ids of opened peer messages showing their whole text
function peerNoteHtml(b) {
  const id = (b.id || "peer:" + (b.ts || 0) + ":" + b.text) + ":p", open = expanded.has(id);
  let html = `<button class="step note peer${open ? " open" : ""}" data-x="${esc(id)}" aria-expanded="${open}">${esc(b.text)}${ICON.chev}</button>`;
  if (open || Motion.stepClosing(id)) {
    const p = CRFold.peerText(b.body, peerAll.has(id));
    html += `<div class="step-more" data-more="${esc(id)}"><div class="step-body peer-body md">${md(p.text)}</div>${p.more ? `<button class="peer-all" data-peer-all="${esc(id)}">Show all</button>` : ""}</div>`;
  }
  return `<div class="steps">${html}</div>`;
}

// Where a new session began in this lane (a /clear, a restart): a rule with "Cleared · 8:29 AM" in the middle
// (lib/pastchats.js). The earlier sessions stay above it.
// "Cleared · Tue, Nov 10 · 9:05 AM · 148k tokens cleared", always with the date (ruled 2026-11-10 9:15 AM CST).
function dividerHtml(b) {
  const d = b.ts ? new Date(b.ts) : null;
  const at = d ? d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }) + " · " + d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  const tok = Number.isFinite(b.tokens) && b.tokens > 0 ? `${Math.round(b.tokens / 1000)}k tokens cleared` : "";
  return `<div class="note divider" role="separator"><span>${[b.text, at, tok].filter(Boolean).map(esc).join(" · ")}</span></div>`;
}

// The user's Run note (CRFold "ran" block): "the user ran a command ✓" on the user's side; it opens to the note itself (the command,
// OK or failed, and the masked output tail), through md() like any message. One that worked is not drawn: the block's
// own chip already says "Ran · Done" (ruled 2026-11-10 10:59 AM CST); the lane still got the note.
function ranHtml(b) {
  if (b.ok) return "";
  const id = (b.id || "ran:" + (b.ts || 0)) + ":r", open = expanded.has(id);
  let html = `<button class="step note${b.ok ? "" : " bad"}${open ? " open" : ""}" data-x="${esc(id)}" aria-expanded="${open}">${esc(b.label)}${ICON.chev}</button>`;
  if (open || Motion.stepClosing(id)) html += `<div class="step-more" data-more="${esc(id)}"><div class="step-body peer-body md">${md(b.text)}</div></div>`;
  return `<div class="steps ran">${html}</div>`;
}

// A button's send (CRFold "sent" block): "Clear requested" on the user's side; it opens to the text the lane got.
function sentHtml(b) {
  const id = (b.id || "sent:" + (b.ts || 0) + ":" + b.label) + ":b", open = expanded.has(id);
  let html = `<button class="step note${open ? " open" : ""}" data-x="${esc(id)}" aria-expanded="${open}">${esc(b.label)}${ICON.chev}</button>`;
  if (open || Motion.stepClosing(id)) html += `<div class="step-more" data-more="${esc(id)}"><div class="step-body peer-body md">${md(b.text)}</div></div>`;
  return `<div class="steps ran${b.queued ? " queued" : ""}">${html}</div>`;
}

function blockHtml(b) {
  switch (b.type) {
    case "ran": return ranHtml(b);
    case "sent": return sentHtml(b);
    case "user": { // his attachments' trailing lines: hidden, thumbnails above his words (files.js fcHisInner)
      const ht = CRFiles.hisTail(b.text);
      return `<div class="turn me md${b.queued ? " queued" : ""}${b.held ? " held" : ""}">${ht ? fcHisInner(ht.text ? md(ht.text, true) : "", ht.items) : md(b.text, true)}${b.images && !ht ? `<span class="imgnote">${b.images} image${b.images > 1 ? "s" : ""}</span>` : ""}${b.held || b.after ? `<span class="heldnote">${esc(b.held || b.after)}</span>` : ""}${b.hid ? heldNow(b.hid) + heldX(b.hid) : ""}</div>`;
    }
    case "text": { // a reply ending [email-draft <mail>:<id>]: that line hidden, the email card in its place (emaildraft.js)
      // A trailing block of [cr-file:<id>] / [<mail>-thread:<uuid>] lines: hidden, file cards and thread chips after (files.js).
      const fl = CRFiles.parseTail(b.text), body = fl ? fl.text : b.text;
      const ed = edParseMarker(body); // null without the desk add-on (inboxshim.js)
      return `<div class="turn claude md"${b.ts ? ` data-ts="${Number(b.ts)}"` : ""}>${md(ed ? ed.text : body)}${ed ? edCardHtml(ed.id) : ""}${fl ? fcListHtml(fl.files, fl.threads, fl.subjects) : ""}</div>`;
    }
    case "note": if (b.divider) return dividerHtml(b);
      return b.body ? peerNoteHtml(b) : `<div class="note${b.peer ? " peer" : ""}">${esc(b.text)}</div>`;
    case "steps": return stepsHtml(b);
    case "live": return `<div class="live-row"><span class="live"${phase(1800)}>${esc(b.label)}</span><span class="tick" data-since="${b.since || ""}">${b.since ? CRFold.elapsed(Date.now() - b.since) : ""}</span>${b.bash ? `<button class="live-bg" data-livebg title="Ctrl+B in Claude Code: the command keeps running and the agent reads your messages">Run in background</button>` : ""}</div>`;
    case "sublive": return `<div class="live-row sub"><span class="spin" aria-hidden="true"${phase(900)}></span><span class="sub-l">${esc(b.label)}</span><span class="sub-dot">·</span><span class="tick" data-since="${b.since || ""}">${b.since ? CRFold.elapsed(Date.now() - b.since) : ""}</span></div>`;
    case "waited": return `<div class="live-row sub waited"><span class="sub-l">${esc(b.label)}</span>${b.ms >= 60000 ? `<span class="sub-dot">·</span><span>${CRState.ago(b.ms)}</span>` : ""}</div>`;
    case "waiting": return `<div class="live-row sub wait${b.amber ? " amber" : ""}" data-amber-at="${b.amberAt || ""}"><span class="sub-l">${esc(b.label)}</span><span class="sub-dot">·</span><span class="tick" data-since="${b.since || ""}" data-fmt="min">${b.since ? CRState.ago(Date.now() - b.since) : ""}</span></div>`;
    default: return "";
  }
}

// Run in background (SPEC § Run in background): his click → main presses Ctrl+B in that lane's pane. The button
// stays disabled until the next draw; a refusal shows as its tooltip and in the button for 4 s.
async function runInBackground(k, btn) {
  if (btn.disabled) return;
  btn.disabled = true; btn.textContent = "Moving…";
  let r; try { r = await window.cr.background(k); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
  if (r && r.ok === false) { btn.textContent = "Couldn't move it"; btn.title = r.error || ""; setTimeout(() => { btn.disabled = false; btn.textContent = "Run in background"; }, 4000); }
}

// The key of the block each log drew first: kept drawn while the user reads scrolled up (CRUi.logWindow keep).
const firstDrawn = {};
function logHtml(k, keepTop = false) {
  // Account switches show as note lines at their time (lib/acctview.js; never a transcript row).
  const list = CRAcct.mergeNotes(items[k] || [], (typeof acctView === "object" && acctView && acctView.switches) || []);
  const working = rec(k).status === "working", subagents = rec(k).subagents || [];
  const waiting = CRState.waitingChip(rec(k), Date.now(), shortName);
  if (!list.length && !working && !subagents.length && !waiting) {
    const why = esc(CRUi.emptyChat({ transcript: !!rec(k).transcriptPath, running: !!rec(k).running, restarts: typeof modelSwitch === "undefined" || modelSwitch }, typeof groupNames === "undefined" ? null : groupNames));
    return `<div class="empty">${why}</div>`;
  }
  // Each block carries data-bid (a stable key) so only blocks new since the last draw animate in. Only the newest
  // page of blocks is drawn; scrolling near the top draws a page more (loadOlder).
  const blocks = CRFold.fold(list, { working, subagents, waiting, nameOf: shortName, pending: [...pendingFor(k), ...heldFor(k)] }), keys = CRUi.blockKeys(blocks);
  // The live, helper and waiting lines are not transcript rows: they never use up a page.
  const status = blocks.filter((b) => b.type === "live" || b.type === "sublive" || b.type === "waiting").length;
  const { from, more } = CRUi.logWindow(blocks.length - status, shownBlocks[k], keepTop && firstDrawn[k] != null ? keys.indexOf(firstDrawn[k]) : -1);
  if (keepTop) shownBlocks[k] = Math.max(shownBlocks[k] || CRUi.LOG_PAGE, blocks.length - status - from); // loadOlder grows from here
  moreBlocks[k] = more;
  firstDrawn[k] = keys[from] ?? null;
  msgCount[k] = blocks.filter((b) => b.type === "user" || b.type === "text").length;
  return blocks.slice(from).map((b, i) => blockHtml(b).replace(/^<(\w+)/, `<$1 data-bid="${esc(keys[from + i])}"`)).join("");
}

// How many of the newest blocks each log draws (CRUi.LOG_PAGE when it opens), and whether older ones are left out.
const shownBlocks = {}, moreBlocks = {};
// Messages drawn in each log, and how many the user had seen at the bottom: the jump button shows the difference.
const msgCount = {}, seenMsgs = {};
function resetLogWindow(k) { delete shownBlocks[k]; }
// The user scrolled near the top: draw a page more above, keeping what the user reads where it is.
function loadOlder(k) {
  const el = logEl(k); if (!el || !moreBlocks[k]) return;
  shownBlocks[k] = (shownBlocks[k] || CRUi.LOG_PAGE) + CRUi.LOG_PAGE;
  const h = el.scrollHeight, top = el.scrollTop;
  renderLog(k, { quiet: true });
  writeTop(el, k, CRUi.anchorTop(h, top, el.scrollHeight), "older");
  lastTop[k] = el.scrollTop;
}

// Messages sent from this app, shown at once until the transcript has them (10 minutes at most).
const sentPending = {}; // key -> [{ text, at }]
// button: a button's send (CRButton.of): it waits as the quiet line it becomes, not as a bubble.
function addPending(k, text, at = Date.now(), button = null) { const e = { text, at, queued: rec(k).status === "working", ...(button ? { button } : {}) }; (sentPending[k] ||= []).push(e); return e; }
function removePending(k, e) { sentPending[k] = (sentPending[k] || []).filter((p) => p !== e); }
// ⌘+Enter and the ring's compact: held here and sent when the agent's turn ends (Claude Code has no
// end-of-turn-only queue). after: a turn must also end after this time (the compact waits for the turn
// its notes message starts, not the idle state it was sent from).
const held = {}; // key -> [{ id, text, after, whenFree?, whenBack?, now?, afterPrompt?, note?, draft? }] (draft: the text and attachments it came from)
// Each carries its caption, so a held bubble never looks already sent, and its id (hid) for its × (compose.js unhold).
let heldSeq = 0;
function heldFor(k) { return (held[k] || []).map((h) => ({ text: h.text, at: Infinity, held: heldCaption(k, h), hid: (h.id ||= "h" + (++heldSeq)) })); }
// Pull back a waiting message (ruled 2026-11-05): a small × always shown on the bubble's top-right corner.
function heldX(hid) {
  const ring = Object.values(held).flatMap((list) => list || []).find((h) => h.id === hid && h.note);
  const tip = ring ? (ring.clear ? "Cancel the clear" : "Cancel the compact") : "Cancel and put back in the draft";
  return `<button class="held-x" data-unhold="${esc(hid)}" title="${tip}" aria-label="${tip}">${ICON.close}</button>`;
}
// Send now (ruled 2026-11-20): a waiting message goes at once from its own bubble, no trip through the draft.
function heldNow(hid) {
  const h = Object.values(held).flatMap((list) => list || []).find((x) => x.id === hid);
  return CRHeld.mayPush(h) ? `<button class="held-now" data-sendnow="${esc(hid)}" title="Send it now, without waiting">Send now</button>` : "";
}
function heldCaption(k, h) {
  const name = byKey[k]?.name || k;
  if (h.note) return h.clear ? "Waiting · clears after 'Ready to clear.'" : "Waiting · sends after 'Ready to compact.'";
  if (h.whenBack) return "Waiting · sends when the Mac is back";
  if (h.afterPrompt) return `Waiting · sends when you answer ${name}`;
  if (h.now) return `Sending to ${name}…`;
  return h.whenFree ? `Waiting · sends when ${name} is free` : `Waiting · sends when ${name} finishes`;
}
function pendingFor(k) {
  const now = Date.now();
  return (sentPending[k] = (sentPending[k] || []).filter((p) => now - p.at < 10 * 60 * 1000));
}

function logEl(k) { return document.querySelector(`[data-log="${CSS.escape(k)}"]`); }
function atBottom(el) { return fromEnd(el) < CRUi.PIN_NEAR; }
const fromEnd = (el) => el.scrollHeight - el.scrollTop - el.clientHeight;

// Never move the log under the user's finger (ruled 2026-11-06 6:42-6:48 AM CST, the user's iPhone: scrolling, the view snapped
// back and the newest bubble stayed out of reach). iOS scrolls on its own thread: while the user's finger or a fling moves the
// log, the page's scrollTop lags the screen, so any write (even "where it already is") throws the view back to a stale
// place. So from the user's touch until the scroll has been still for SETTLE_MS, nothing writes scrollTop; a pinned log is
// taken to its end once it settles (CRUi.followNew "later"). touching: the user's finger is on that log; settling: a timer
// that runs out SETTLE_MS after the last scroll event of the user's gesture.
const SETTLE_MS = 160;
const touching = {}, settling = {};
const scrollBusy = (k) => !!touching[k] || !!settling[k];
// Our own writes, so their scroll events never count as the user's (CRUi.pinAfterScroll own).
const ownTop = {};
function writeTop(el, k, v, why = "write") {
  const from = el.scrollTop; el.scrollTop = v; ownTop[k] = el.scrollTop;
  scrollTrace(k, `${why} ${Math.round(from)}>${Math.round(el.scrollTop)} end=${Math.round(el.scrollHeight - el.clientHeight)}`);
}
// The phone's scroll trace (ruled 2026-11-21 7:18 AM CST: at the bottom of a chat, left and came back, it landed
// way up): every scrollTop write, pin change, open, leave and reset goes to ~/.control-room/phone-chat.log as
// "scroll <lane> <what> <numbers>" (shim.js crScrollNote; never message text). The Mac window has no crScrollNote.
const traceKey = (k) => String(k).replace(/[^\w-]/g, "_").slice(0, 40);
function scrollTrace(k, what) {
  if (typeof window.crScrollNote !== "function") return;
  try { window.crScrollNote(`${traceKey(k)} ${String(what).replace(/[^\w .:=+\-,|>()]/g, "_").slice(0, 150)}`); } catch { /* best effort */ }
}
function toEnd(el, k) {
  writeTop(el, k, el.scrollHeight, "end");
  // iOS can clamp a write made in the task that grew the content to the old end: once more on the next frame.
  requestAnimationFrame(() => { if (pinned[k] !== false && !scrollBusy(k) && el.isConnected && fromEnd(el) > 1) writeTop(el, k, el.scrollHeight, "end-again"); });
}
function settleSoon(k) {
  clearTimeout(settling[k]);
  settling[k] = setTimeout(() => { settling[k] = 0; settle(k); }, SETTLE_MS);
}
// The user's gesture is over: within PIN_NEAR of the end pins (and goes the last few px), anywhere else stays put.
function settle(k) {
  const el = logEl(k); if (!el || touching[k]) return;
  pinned[k] = CRUi.pinAfterScroll({ pinned: pinned[k] !== false, fromEnd: fromEnd(el), own: true });
  if (deferred[k]) renderLog(k, deferred[k]); // what came in while the user scrolled, drawn with the user's place held
  if (pinned[k] && fromEnd(el) > 1) toEnd(el, k);
  lastTop[k] = el.scrollTop;
  syncJump(k);
  if (el.scrollTop < 400 && moreBlocks[k] && !pinned[k]) loadOlder(k);
}
document.addEventListener("touchstart", (e) => {
  const k = e.target.closest?.("[data-log]")?.dataset.log; if (!k) return;
  touching[k] = true; clearTimeout(settling[k]); settling[k] = 0;
}, { capture: true, passive: true });
const lift = () => { for (const k of Object.keys(touching)) if (touching[k]) { touching[k] = false; settleSoon(k); } };
document.addEventListener("touchend", lift, { capture: true, passive: true });
document.addEventListener("touchcancel", lift, { capture: true, passive: true });

// Rebuilds one pane's log, keeping it pinned to the bottom if it was, else keeping the scroll position
// (new messages never pull the user down while the user reads above). quiet: a load or reload, nothing animates in.
const deferred = {}; // key -> a redraw held until the user's gesture settles (CRUi.deferDraw)
function renderLog(k, { forceBottom = false, quiet = false, mine = false } = {}) {
  const el = logEl(k); if (!el) return;
  const selecting = CRHold.busy(el);
  if (CRUi.deferDraw({ pinned: pinned[k] !== false, busy: scrollBusy(k), mine, forceBottom, selecting })) {
    deferred[k] = { quiet: !!(deferred[k] ? deferred[k].quiet && quiet : quiet) };
    if (selecting) CRHold.later(`log:${k}`, el, () => { if (deferred[k]) renderLog(k, deferred[k]); });
    return;
  }
  delete deferred[k];
  // pinned: a pane that is narrowing can be "not at bottom" for a frame without the user having scrolled.
  const stick = forceBottom || pinned[k] === true || (!scrollBusy(k) && atBottom(el));
  // Scrolled up: the block at the top of the view stays exactly where it is, whatever was added above or below.
  const anchor = stick ? null : topBlock(el);
  el.innerHTML = logHtml(k, !stick);
  syncRunLines(k); // runpanel.js: each code block's run line
  Motion.enterLog(k, el, quiet);
  Motion.resumeSteps(el);
  // Pinned: to the end now, or once the user's gesture settles. Scrolled up: no write at all unless the block the user reads moved
  // (blocks added above it), and never mid-gesture (see SETTLE_MS).
  const act = forceBottom ? "end" : CRUi.followNew({ pinned: stick, busy: scrollBusy(k) });
  pinned[k] = stick;
  if (act === "end") toEnd(el, k);
  else if (anchor && !scrollBusy(k)) holdAnchor(el, anchor);
  if (stick) seenMsgs[k] = msgCount[k];
  if (jumping.has(k) && !stick) jumpToLatest(k); // a rebuild cancels a smooth scroll in flight
  syncJump(k);
}

// The first block in view and how far below the log's top edge it sits; holdAnchor puts it back there. next: the
// blocks below it still in view, tried in turn when a rebuild gave the first one a new key (a fold regrouped).
function topBlock(el) {
  const box = el.getBoundingClientRect(), found = [];
  for (const b of el.children) {
    const r = b.getBoundingClientRect();
    if (r.top >= box.bottom) break;
    if (b.dataset.bid && r.bottom > box.top) found.push({ bid: b.dataset.bid, off: r.top - box.top });
    if (found.length > 6) break;
  }
  return found.length ? { ...found[0], next: found.slice(1) } : null;
}
function holdAnchor(el, a) {
  for (const c of [a, ...(a.next || [])]) {
    const b = el.querySelector(`[data-bid="${CSS.escape(c.bid)}"]`);
    if (!b) continue;
    const d = Math.round(b.getBoundingClientRect().top - el.getBoundingClientRect().top - c.off);
    if (d) writeTop(el, el.dataset.log, el.scrollTop + d, "hold"); // a write only when it moved: a same-place write still stops a fling
    return true;
  }
  return false;
}

// Where the user left each chat, for this session: at the bottom (land on the newest), or the block the user was reading.
// renderStage (app.js) remembers every drawn log before it rebuilds and puts each one back after.
const logPlaces = {};
function rememberPlace(k) {
  const el = logEl(k); if (!el || !el.clientHeight) return; // a hidden log measures nothing: keep what was taken
  const bottom = pinned[k] !== false || atBottom(el);
  logPlaces[k] = bottom ? { bottom: true } : { bottom: false, anchor: topBlock(el), shown: shownBlocks[k] || CRUi.LOG_PAGE, seen: seenMsgs[k] || 0 };
  scrollTrace(k, `leave bottom=${bottom ? "yes" : "no"} pinned=${pinned[k] !== false ? "yes" : "no"} fromEnd=${Math.round(fromEnd(el))}`);
}
// After the log is drawn: true when the user had scrolled up and the user's place is back (the newest page grows until the
// block the user was reading is drawn). The jump button then counts the messages that came in since.
function restorePlace(k) {
  const p = logPlaces[k], el = logEl(k);
  if (!p || p.bottom || !p.anchor || !el) return false;
  shownBlocks[k] = p.shown;
  renderLog(k, { quiet: true });
  for (let i = 0; i < 20 && !el.querySelector(`[data-bid="${CSS.escape(p.anchor.bid)}"]`) && moreBlocks[k]; i++) {
    shownBlocks[k] += CRUi.LOG_PAGE; renderLog(k, { quiet: true });
  }
  if (!holdAnchor(el, p.anchor)) { scrollTrace(k, "restore lost"); return false; }
  scrollTrace(k, `restore top=${Math.round(el.scrollTop)}`);
  pinned[k] = false; lastTop[k] = el.scrollTop; seenMsgs[k] = p.seen;
  syncJump(k);
  return true;
}

// ---------- Jump to latest: a round button above the composer while the log is scrolled up ----------

const jumping = new Set(); // panes smooth-scrolling to the bottom
const pinned = {};         // key -> the log sits at the bottom (false once the user scrolls up)

// A log at the bottom stays there when its pane changes size (a split sliding in, the window resizing).
const sizeWatch = new ResizeObserver((entries) => {
  for (const { target: el } of entries) {
    const k = el.dataset.log, act = CRUi.followNew({ pinned: pinned[k] !== false, busy: scrollBusy(k) });
    if (act === "end") toEnd(el, k); else if (act === "later") settleSoon(k);
    syncJump(k);
  }
});
// A freshly drawn log forgets the torn-down one's scroll numbers: its first scroll event was measured against the old
// log's lastTop, so a log reopened shorter than it was left (the keyboard was up, older pages were drawn) read as a
// move up of hundreds of px and unpinned at once; every later reply then stayed below (ruled 2026-11-21 7:18 AM
// CST: left at the bottom, came back way up).
function watchLogs() {
  sizeWatch.disconnect();
  document.querySelectorAll("[data-log]").forEach((el) => {
    const k = el.dataset.log;
    pinned[k] = true; delete lastTop[k]; ownTop[k] = el.scrollTop; sizeWatch.observe(el);
    scrollTrace(k, `open top=${Math.round(el.scrollTop)} end=${Math.round(el.scrollHeight - el.clientHeight)} h=${el.clientHeight}`);
  });
}

function syncJump(k) {
  const el = logEl(k), b = document.querySelector(`[data-jump="${CSS.escape(k)}"]`);
  if (!el || !b) return;
  const show = CRUi.showJump({ pinned: pinned[k] !== false, fromEnd: fromEnd(el) });
  if (!show) { jumping.delete(k); seenMsgs[k] = msgCount[k]; }
  b.classList.toggle("show", show);
  b.tabIndex = show ? 0 : -1;
  // How many messages came in below since the user was last at the bottom.
  const n = show ? Math.max(0, (msgCount[k] || 0) - (seenMsgs[k] ?? msgCount[k] ?? 0)) : 0;
  if (n) b.dataset.n = n > 99 ? "99+" : String(n); else delete b.dataset.n;
  const l = b.querySelector(".jump-l"); if (l && n) l.textContent = CRUi.jumpLabel(n);
  b.setAttribute("aria-label", n ? `Jump to latest, ${n} new` : "Jump to latest");
}

function jumpToLatest(k) {
  const el = logEl(k); if (!el) return;
  jumping.add(k); pinned[k] = true;
  el.scrollTo({ top: el.scrollHeight, behavior: Motion.reduced() ? "auto" : "smooth" });
}

// Only a move UP unpins (CRUi.pinAfterScroll): a scroll event lands a frame late, after a narrowing pane has grown its
// content, so "not at bottom" alone would unpin a log that only sat still. The user's finger moving it up unpins at once.
const lastTop = {};
document.addEventListener("scroll", (e) => {
  const el = e.target, k = el.dataset?.log; if (!k) return;
  const top = el.scrollTop, own = ownTop[k] != null && Math.abs(top - ownTop[k]) < 1, was = pinned[k] !== false, dy = top - (lastTop[k] ?? top);
  pinned[k] = CRUi.pinAfterScroll({ pinned: was, fromEnd: fromEnd(el), dy, own, touching: !!touching[k], top, view: el.clientHeight });
  if (top === 0 && !own && -dy > el.clientHeight) scrollTrace(k, `leap top=0 dy=${Math.round(dy)} kept=${pinned[k] ? "pinned" : "unpinned"}`);
  if (pinned[k] !== was) scrollTrace(k, `${pinned[k] ? "pin" : "unpin"} top=${Math.round(top)} dy=${Math.round(dy)} fromEnd=${Math.round(fromEnd(el))} own=${own ? 1 : 0} touch=${touching[k] ? 1 : 0}`);
  lastTop[k] = top;
  if (touching[k] || settling[k]) settleSoon(k); // a fling: still moving, so still the user's
  syncJump(k);
  if (!scrollBusy(k) && top < 400 && moreBlocks[k] && !pinned[k]) loadOlder(k);
}, true);

document.addEventListener("click", (e) => {
  const jump = e.target.closest?.("[data-jump]");
  if (jump) { jumpToLatest(jump.dataset.jump); return; }
  const unx = e.target.closest?.("[data-unhold]"), logK = unx?.closest("[data-log]")?.dataset.log;
  if (unx && logK) { e.stopPropagation(); unhold(logK, unx.dataset.unhold); return; }
  const bgB = e.target.closest?.("[data-livebg]"), bgK = bgB?.closest("[data-log]")?.dataset.log;
  if (bgB && bgK) { e.stopPropagation(); runInBackground(bgK, bgB); return; }
  const nowB = e.target.closest?.("[data-sendnow]"), nowK = nowB?.closest("[data-log]")?.dataset.log;
  if (nowB && nowK) { e.stopPropagation(); sendHeldNow(nowK, nowB.dataset.sendnow); return; }
  const all = e.target.closest?.("[data-peer-all]"), allPane = all?.closest("[data-pane]");
  if (all) { peerAll.add(all.dataset.peerAll); if (allPane) renderLog(allPane.dataset.pane, { mine: true }); return; }
  const step = e.target.closest?.("[data-x]");
  if (!step) return;
  const id = step.dataset.x, pane = step.closest("[data-pane]");
  const open = !expanded.has(id);
  if (open) expanded.add(id); else expanded.delete(id);
  Motion.stepToggled(id, open);
  if (!pane) return;
  const k = pane.dataset.pane;
  renderLog(k, { mine: true });
  if (!open && !Motion.reduced()) setTimeout(() => renderLog(k, { mine: true }), Motion.DUR + 20); // drop the collapsed details
});

// Live timers (chat live lines, rows and chat headers) tick every second without re-rendering. data-fmt="min": a
// wait's "12m", which turns amber at its data-amber-at; "step": a working row's "12s", then "2m" (CRState.stepAge).
const TICK_FMT = { min: CRState.ago, step: CRState.stepAge };
setInterval(() => {
  const now = Date.now();
  document.querySelectorAll(".tick[data-since]").forEach((el) => {
    const since = Number(el.dataset.since);
    if (since) el.textContent = (TICK_FMT[el.dataset.fmt] || CRFold.elapsed)(now - since);
  });
  document.querySelectorAll("[data-amber-at]").forEach((el) => {
    const at = Number(el.dataset.amberAt);
    if (at && now >= at) el.classList.add("amber");
  });
}, 1000);
