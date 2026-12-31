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
  // peer === false: a transcript note that is no message (a task's notice, Stop hook feedback): no arrow.
  let html = `<button class="step note${b.peer === false ? "" : " peer"}${open ? " open" : ""}" data-x="${esc(id)}" aria-expanded="${open}">${esc(b.text)}${ICON.chev}</button>`;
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

// His answer to a question asked before the lane's clear: the app's reminder as one quiet line (two at most; the whole
// question in its title), his bubble under it holding only his words.
function askTurnHtml(bubble, as) {
  const line = `Re your question at ${as.at}: “${as.question}”`;
  return `<div class="askturn"><div class="note asknote" title="${esc(line)}">${esc(line)}</div>${bubble}</div>`;
}

// His words in his bubble; a very long message (a pasted page) folds behind "Show more", with the step lines' open set.
const ME_LONG = 3000, ME_LINES = 40;
function hisWordsHtml(text, b) {
  const words = md(text, true);
  if (!b.id || (text.length <= ME_LONG && text.split("\n").length <= ME_LINES)) return words;
  const id = b.id + ":me", open = expanded.has(id);
  return `<div class="me-fold${open ? " open" : ""}">${words}</div><button class="me-more" data-x="${esc(id)}" aria-expanded="${open}">${open ? "Show less" : "Show more"}</button>`;
}

// A note the user sent from Notes, or their Done / Reply on a lane's note (CRFold b.card, CRButton.noteOf): the note as a
// small slip on their side, and only their own words in a bubble under it. A lane's shows two lines and a click opens it;
// theirs shows four, then See more. who: the chat's agent (a lane's note came from it).
const NB_SVG = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const NB_ICON = { note: NB_SVG('<path d="M5 4h14v10l-6 6H5zM13 20v-6h6"/>'), ok: NB_SVG('<path d="m5 12 5 5 9-10"/>') };
const nbLines = (t) => t.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 50)), 0); // never fewer than are drawn, so See more always has more
function noteCardHtml(b, who) {
  const c = b.card, lane = c.from === "lane", id = (b.id || "sent:" + (b.ts || 0)) + ":n";
  const long = nbLines(c.text) > (lane ? 2 : 4), open = expanded.has(id), tap = long ? ` data-x="${esc(id)}" aria-expanded="${open}"` : "";
  const top = lane ? `<span class="nt-disc" aria-hidden="true">${esc(CRUi.mark(who))}</span>Note from ${esc((who && who.name) || "this agent")}${c.word ? "" : `<span class="nb-ok">${NB_ICON.ok}Done</span>`}` : `${NB_ICON.note}Your note`;
  return `<div class="turn nb${b.queued ? " queued" : ""}"><div class="nb-card${lane ? " nb-lane" : ""}"${lane && long ? ` role="button" tabindex="0"${tap}` : ""}><div class="nb-top">${top}</div>` +
    `<div class="nb-t${long && !open ? " nb-cut" : ""}">${esc(c.text)}</div>${long && !lane ? `<button type="button" class="nb-more"${tap}>${open ? "See less" : "See more"}</button>` : ""}</div>` +
    `${c.word ? `<div class="nb-say md">${md(c.word, true)}</div>` : ""}</div>`;
}

function blockHtml(b, who) {
  if (b.card && !b.held && !b.fail && !b.hid) return noteCardHtml(b, who);
  switch (b.type) {
    case "ran": return ranHtml(b);
    case "sent": return sentHtml(b);
    case "user": { // his attachments' trailing lines: hidden, thumbnails above his words (files.js fcHisInner)
      // Switchboard's "re your question" first line is not his words: a quiet line above the bubble (CRFold.askSplit).
      const as = CRFold.askSplit(b.text); if (as) return askTurnHtml(blockHtml({ ...b, text: as.text }), as);
      const ht = CRFiles.hisTail(b.text);
      // A waiting message (caption, Send now) keeps its words in .me-text with or without files, so the caption and
      // Send now always sit under the bubble, right-aligned (his 4:45 PM CST 12-04: inside on text-only, outside with files).
      const waits = !!(b.held || b.after || b.hid || b.fail);
      return `<div class="turn me md${b.queued ? " queued" : ""}${b.held ? " held" : ""}">${ht ? (typeof pnHisInner === "function" && pnHisInner(ht)) || fcHisInner(ht.text ? hisWordsHtml(ht.text, b) : "", ht.items) : waits ? `<div class="me-text">${md(b.text, true)}</div>` : hisWordsHtml(b.text, b)}${b.images && !ht ? `<span class="imgnote">${b.images} image${b.images > 1 ? "s" : ""}</span>` : ""}${b.held || b.after ? `<span class="heldnote">${esc(b.held || b.after)}</span>` : ""}${b.fail ? `<span class="heldfail" role="alert">${esc(b.fail)}</span>` : ""}${b.hid ? heldNow(b.hid) + heldX(b.hid) : ""}</div>`;
    }
    case "text": { // a reply ending [email-draft <mail>:<id>]: that line hidden, the email card in its place (emaildraft.js)
      // A trailing block of [cr-file:<id>] / [<mail>-thread:<uuid>] lines: hidden, file cards and thread chips after (files.js).
      const fl = CRFiles.parseTail(b.text), body = fl ? fl.text : b.text;
      const ed = edParseMarker(body); // null without the desk add-on (inboxshim.js)
      // b.pages: the pages this turn published before the reply (lib/fold.js): link cards beside the file cards.
      const pg = owPagesHtml(b.pages);
      return `<div class="turn claude md"${b.ts ? ` data-ts="${Number(b.ts)}"` : ""}>${md(ed ? ed.text : body)}${ed ? edCardHtml(ed.id) : ""}${fl ? fcListHtml(fl.files, fl.threads, fl.subjects, pg) : pg ? `<div class="fc-list">${pg}</div>` : ""}</div>`;
    }
    case "notice": return owNoticeHtml(b);
    case "findings": return owFindingsHtml(b);
    case "pages": { const pg = owPagesHtml(b.pages); return pg ? `<div class="fc-list ow-alone">${pg}</div>` : ""; }
    case "note": if (b.divider) return dividerHtml(b);
      return b.body ? peerNoteHtml(b) : `<div class="note${b.peer ? " peer" : ""}">${esc(b.text)}</div>`;
    case "steps": return stepsHtml(b);
    case "live": return b.bash ? liveCardHtml(b) : `<div class="live-row"><span class="live"${phase(1800)}>${esc(b.label)}</span><span class="tick" data-since="${b.since || ""}">${b.since ? CRFold.elapsed(Date.now() - b.since) : ""}</span></div>`;
    case "sublive": return `<div class="live-row sub"><span class="spin" aria-hidden="true"${phase(900)}></span><span class="sub-l">${esc(b.label)}</span><span class="sub-dot">·</span><span class="tick" data-since="${b.since || ""}">${b.since ? CRFold.elapsed(Date.now() - b.since) : ""}</span></div>`;
    case "waited": return `<div class="live-row sub waited"><span class="sub-l">${esc(b.label)}</span>${b.ms >= 60000 ? `<span class="sub-dot">·</span><span>${CRState.ago(b.ms)}</span>` : ""}</div>`;
    case "waiting": return `<div class="live-row sub wait${b.amber ? " amber" : ""}" data-amber-at="${b.amberAt || ""}"><span class="sub-l">${esc(b.label)}</span><span class="sub-dot">·</span><span class="tick" data-since="${b.since || ""}" data-fmt="min">${b.since ? CRState.ago(Date.now() - b.since) : ""}</span></div>`;
    default: return "";
  }
}

// ---------- what an agent did on its own (SPEC "What an agent does on its own") ----------
// Read from its tool calls, never asked of it (ruled 2026-12-14): its notification, a code review's findings, a page
// it published. Each is a card of the file cards' family (files.css). Everything in them is transcript text: esc().
const owSvg = (inner, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const OW_ICON = {
  bell: owSvg('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>'),
  review: owSvg('<path d="M9 11.5 11 13.5 15 9.5"/><path d="M12 3 5 6v5c0 4.6 2.9 8.3 7 10 4.1-1.7 7-5.4 7-10V6z"/>'),
  page: owSvg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
  copy: owSvg('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>', 16),
};
const owAt = (b) => (b.ts ? ` data-ts="${Number(b.ts)}"` : "");

// The agent's own notification to the user: its words as plain text (never markdown: they were written for a banner).
function owNoticeHtml(b) {
  return `<div class="ow-card ow-notice"${owAt(b)}><span class="fc-ic">${OW_ICON.bell}</span><span class="fc-txt"><span class="ow-kicker">Notification</span>` +
    `<span class="ow-words">${esc(b.text)}</span></span></div>`;
}

// A code review's findings: one card, a row a finding (its severity as a dot, where it is, what became of it); a row
// opens in place to the finding in full and how it goes wrong, with the step lines' open set and motion.
const OW_SEV = { important: "Important", pre_existing: "Was there before", nit: "Minor" };
const OW_TAG = { fixed: "Fixed", skipped: "Skipped", no_change_needed: "No change needed", CONFIRMED: "Confirmed", PLAUSIBLE: "Plausible" };
function owFindingsHtml(b) {
  const list = Array.isArray(b.list) ? b.list : [], n = list.length + (Number(b.more) || 0);
  const rows = list.map((f, i) => {
    const id = `${b.id || "findings:" + (b.ts || 0)}:f${i}`, open = expanded.has(id);
    const body = [f.title && f.text && f.text !== f.title ? f.text : "", f.why].filter(Boolean), canOpen = body.length > 0;
    const where = f.file ? f.file.split("/").slice(-2).join("/") + (f.line ? ":" + f.line : "") : "";
    const tag = OW_TAG[f.outcome] || OW_TAG[f.verdict] || "", sev = OW_SEV[f.severity] || "";
    let h = `<button type="button" class="ow-row${open ? " open" : ""}"${canOpen ? ` data-x="${esc(id)}" aria-expanded="${open}"` : " disabled"}>` +
      `<span class="ow-dot ow-s-${sev ? esc(f.severity) : "none"}"${sev ? ` title="${sev}" role="img" aria-label="${sev}"` : ' aria-hidden="true"'}></span>` +
      `<span class="ow-rt"><span class="ow-title">${esc(f.title || f.text)}</span>${where ? `<span class="ow-where" title="${esc(f.file + (f.line ? ":" + f.line : ""))}">${esc(where)}</span>` : ""}</span>` +
      `${tag ? `<span class="ow-tag${f.outcome === "fixed" ? " ok" : ""}">${tag}</span>` : ""}${canOpen ? ICON.chev : ""}</button>`;
    if (canOpen && (open || Motion.stepClosing(id))) h += `<div class="step-more" data-more="${esc(id)}"><div class="ow-more">${body.map((t) => `<p>${esc(t)}</p>`).join("")}</div></div>`;
    return h;
  }).join("");
  return `<div class="ow-card ow-find"${owAt(b)}><div class="ow-head"><span class="fc-ic">${OW_ICON.review}</span><span class="fc-txt">` +
    `<span class="fc-name">Code review · ${n ? `${n} finding${n > 1 ? "s" : ""}` : "no findings"}</span>${b.level ? `<span class="fc-meta">${esc(b.level[0].toUpperCase() + b.level.slice(1))} effort</span>` : ""}</span></div>` +
    `${rows ? `<div class="ow-rows">${rows}</div>` : ""}${b.more ? `<div class="ow-foot">+${Number(b.more)} more not shown</div>` : ""}</div>`;
}

// Pages it published: a link card each (opens like any link of a reply; Copy copies its address). https only.
function owPagesHtml(pages) {
  return (Array.isArray(pages) ? pages : []).filter((p) => p && /^https:\/\/[^\s"'<>]+$/.test(p.url || "")).map((p) => {
    let host = ""; try { host = new URL(p.url).hostname.replace(/^www\./, ""); } catch { /* shown without */ }
    const title = String(p.title || "").trim() || "Published page";
    return `<div class="fc-card fc-one ow-page"><div class="fc-row1"><a class="fc-main" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer" title="${esc(title)}">` +
      `<span class="fc-ic">${OW_ICON.page}</span><span class="fc-txt"><span class="fc-name">${esc(title)}</span><span class="fc-meta">${esc(host)}</span></span></a>` +
      `<span class="fc-icons"><button type="button" class="fc-ib" data-ow-copy="${esc(p.url)}" title="Copy link" aria-label="Copy link">${OW_ICON.copy}</button></span></div></div>`;
  }).join("");
}

// A command running in the foreground (mockup v3, his yes 7:26 AM CST 12-05): a card with a ring spinner, "Running a
// command · 2m 10s", the command itself in mono, and the Background button. Its description is the tooltip. A card
// held across back-to-back commands (logHtml, LIVE_HOLD) draws its button disabled: nothing is running to move.
const BG_ICON = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M4.5 5.5V2.7a1.2 1.2 0 0 1 1.2-1.2h5.6a1.2 1.2 0 0 1 1.2 1.2v3.6a1.2 1.2 0 0 1-1.2 1.2H9.5" fill="none" stroke="currentColor" stroke-width="1.4" opacity=".55"/><rect x="1.5" y="5.5" width="8" height="6" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
function liveCardHtml(b) {
  const cmd = b.cmd || "", desc = b.label && b.label !== cmd ? b.label : "";
  return `<div class="live-card${b.held ? " held" : ""}"${desc ? ` title="${esc(desc)}"` : ""}><span class="spin" aria-hidden="true"${phase(900)}></span>` +
    `<span class="lc-t"><span class="lc-h">Running a command<span class="lc-time"> · <span class="tick" data-since="${b.since || ""}">${b.since ? CRFold.elapsed(Date.now() - b.since) : ""}</span></span></span>` +
    `${cmd || desc ? `<span class="lc-cmd${cmd ? "" : " words"}">${esc(cmd || desc)}</span>` : ""}</span>` +
    `<button class="live-bg" data-livebg${b.held ? " disabled" : ""} title="Run in background">${BG_ICON}<span class="lbg-l">Background</span></button></div>`;
}

// Run in background (SPEC § Run in background): his click → main presses Ctrl+B in that lane's pane. The button
// stays disabled until the next draw; a refusal shows as its tooltip and in the button for 4 s.
async function runInBackground(k, btn) {
  if (btn.disabled) return;
  const l = btn.querySelector(".lbg-l") || btn;
  btn.disabled = true; l.textContent = "Moving…";
  let r; try { r = await window.cr.background(k); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
  if (r && r.ok === false) { l.textContent = "Couldn't move it"; btn.title = r.error || ""; setTimeout(() => { btn.disabled = false; l.textContent = "Background"; }, 4000); }
}

// A command is the plain live line for its first LIVE_SHOW ms and becomes the card only once it has run that long
// (his 8:03 AM CST 12-05: short commands never flash the card). A card already up (a command before it, inside its
// hold) shows the new command as a card at once. The card stays drawn LIVE_HOLD ms after its command ends, so
// back-to-back commands do not flicker it out and in (mockup v3 step 4). Only while the turn still runs: a turn's
// end, a compact or a new command replaces it at once.
const LIVE_HOLD = 3000, LIVE_SHOW = 3000, liveSeen = {}, liveTimer = {};
function holdLiveCard(k, blocks) {
  const i = blocks.findIndex((b) => b.type === "live"), now = Date.now();
  if (i < 0) { delete liveSeen[k]; return; }
  const b = blocks[i], seen = liveSeen[k], up = seen && now - seen.at < LIVE_HOLD;
  if (b.bash) {
    const ran = b.since ? now - b.since : LIVE_SHOW;
    if (ran >= LIVE_SHOW || up) { liveSeen[k] = { b, at: now }; return; }
    blocks[i] = { ...b, bash: false };
    clearTimeout(liveTimer[k]);
    liveTimer[k] = setTimeout(() => renderLog(k, { quiet: true }), LIVE_SHOW - ran + 30);
    return;
  }
  if (b.compacting || !up) return;
  blocks[i] = { ...seen.b, held: true };
  clearTimeout(liveTimer[k]);
  liveTimer[k] = setTimeout(() => renderLog(k, { quiet: true }), LIVE_HOLD - (now - seen.at) + 30);
}

// The key of the block each log drew first: kept drawn while the user reads scrolled up (CRUi.logWindow keep).
const firstDrawn = {};
function logHtml(k, keepTop = false) {
  // Account and model switches show as note lines at their time (lib/acctview.js; never a transcript row).
  // A linked Mac's chat never carries this Mac's account switches: it carries that Mac's own (the link add-on's lkSwitches).
  const list = CRAcct.mergeNotes(items[k] || [], [...((isLinked(k) ? typeof lkSwitches === "function" && lkSwitches() : typeof acctView === "object" && acctView && acctView.switches) || []), ...(rec(k).modelSwitches || [])]);
  const working = rec(k).status === "working", subagents = rec(k).subagents || [];
  const waiting = CRState.waitingChip(rec(k), Date.now(), shortName);
  if (!list.length && !working && !subagents.length && !waiting) {
    const why = rec(k).coming && rec(k).coming.kind !== "failed" ? "This chat appears once it's up." : esc(CRUi.emptyChat({ transcript: !!rec(k).transcriptPath, running: !!rec(k).running, restarts: typeof lanesRestart === "undefined" || lanesRestart }, typeof groupNames === "undefined" ? null : groupNames));
    return `<div class="empty">${why}</div>`;
  }
  // Each block carries data-bid (a stable key) so only blocks new since the last draw animate in. Only the newest
  // page of blocks is drawn; scrolling near the top draws a page more (loadOlder).
  const blocks = CRFold.fold(list, { working, subagents, waiting, nameOf: shortName, pending: [...pendingFor(k), ...heldFor(k)] }), keys = CRUi.blockKeys(blocks);
  holdLiveCard(k, blocks);
  // The live, helper and waiting lines are not transcript rows: they never use up a page.
  const status = blocks.filter((b) => b.type === "live" || b.type === "sublive" || b.type === "waiting").length;
  const { from, more } = CRUi.logWindow(blocks.length - status, shownBlocks[k], keepTop && firstDrawn[k] != null ? keys.indexOf(firstDrawn[k]) : -1);
  if (keepTop) shownBlocks[k] = Math.max(shownBlocks[k] || CRUi.LOG_PAGE, blocks.length - status - from); // loadOlder grows from here
  moreBlocks[k] = more;
  firstDrawn[k] = keys[from] ?? null;
  msgCount[k] = blocks.filter((b) => b.type === "user" || b.type === "text").length;
  let you = -1; for (let i = blocks.length - 1; i >= 0; i--) if (blocks[i].type === "user" && !blocks[i].queued) { you = i; break; }
  youAt[k] = you < 0 ? null : { bid: keys[you], ts: blocks[you].ts || 0, drawn: you >= from };
  youWaiting[k] = blocks.some((b) => b.type === "user" && (b.queued || b.held));
  // The top of everything remembered (no older session left on the Mac): said once, quietly, above a chat with earlier sessions.
  const above = more || olderLeft(k);
  const start = !above && !rec(k).olderMore && list.some((it) => it.divider) ? `<div class="note">Start of saved history</div>` : "";
  // Older messages above: a top row whose room is always held, so its spinner comes and goes without moving a line.
  const older = above ? `<div class="older${olderWait.has(k) ? " busy" : ""}" aria-hidden="true"><span class="spin spokes"></span></div>` : "";
  const fail = ringFail[k] ? `<div class="note ringfail" role="alert" data-bid="ringfail">${esc(ringFail[k])}</div>` : "";
  return older + start + blocks.slice(from).map((b, i) => blockHtml(b, byKey[k]).replace(/^<(\w+)/, `<$1 data-bid="${esc(keys[from + i])}"`)).join("") + fail;
}

// How many of the newest blocks each log draws (CRUi.LOG_PAGE when it opens), and whether older ones are left out.
const shownBlocks = {}, moreBlocks = {};
// His last message among the blocks this log holds ({ bid, ts, drawn }), for "↑ You" (null: none here).
const youAt = {};
// Whether a message of his waits to send in this log (queued or held): the pill stays hidden meanwhile.
const youWaiting = {};
// Messages drawn in each log, and how many the user had seen at the bottom: the jump button shows the difference.
const msgCount = {}, seenMsgs = {};
function resetLogWindow(k) { delete shownBlocks[k]; }
// The user scrolled near the top: draw a page more above, keeping what the user reads where it is. Every block here
// drawn: the Mac reads the next older session first (olderHere), and the page more comes after.
function loadOlder(k) {
  const el = logEl(k); if (!el) return;
  if (!moreBlocks[k]) { if (olderHere(k)) fetchOlder(k); return; }
  if (!olderAsking.has(k)) olderWait.delete(k);
  shownBlocks[k] = (shownBlocks[k] || CRUi.LOG_PAGE) + CRUi.LOG_PAGE;
  const h = el.scrollHeight, top = el.scrollTop;
  renderLog(k, { quiet: true });
  writeTop(el, k, CRUi.anchorTop(h, top, el.scrollHeight), "older");
  lastTop[k] = el.scrollTop;
}

// Older messages load by themselves as the top comes near (ruled 2026-12-10 12:02 PM CST): two screens before it, so
// a page is usually in place before the user reaches the top. While the user's finger or a fling moves the log nothing
// is drawn (SETTLE_MS below); aheadOlder then only gets the page ready (the phone fetches it: paging.js) and turns the
// top row's spinner, and the page is drawn the moment the scroll is still.
const nearTop = (el) => el.scrollTop < Math.max(400, el.clientHeight * 2);
const olderWait = new Set(); // logs with an older page asked for or waiting to be drawn: the top row's spinner turns
function olderMark(k, on) {
  if (on) olderWait.add(k); else olderWait.delete(k);
  logEl(k)?.querySelector(":scope > .older")?.classList.toggle("busy", !!on);
}
function aheadOlder(k) { olderMark(k, true); }
// Older messages not drawn or not read yet, on either door (the Mac's own reads, the phone's pages, a linked Mac's).
const olderLeft = (k) => olderHere(k) || (!!window.crOlder && (isLinked(k) ? typeof lkHasOlder === "function" && lkHasOlder(k) : !!window.crHasOlder && window.crHasOlder(k)));

// A log too short to scroll cannot be scrolled up, so nothing would ever ask for what is above it (a lane just cleared;
// ruled 2026-12-10 11:24 AM CST): it draws or fetches a page more by itself until it fills the view or nothing is left.
// One try per count of items held, so a fetch that brings nothing (the Mac away) is not asked again in a loop.
const fillTried = {};
function fillShort(k) {
  const el = logEl(k); if (!el || !el.clientHeight || el.scrollHeight - el.clientHeight > 4) return;
  if (!(moreBlocks[k] || olderHere(k)) || scrollBusy(k) || youGoing[k]) return;
  const mark = `${(items[k] || []).length}:${shownBlocks[k] || 0}`;
  if (fillTried[k] === mark) return;
  fillTried[k] = mark;
  loadOlder(k);
}

// The app window's own door to older sessions (the phone pages them instead: paging.js). trimmed: app.js dropped this
// log's oldest items while pinned; the Mac sends them back with the next read.
const olderTrimmed = {}, olderAsking = new Set();
// A linked Mac's chat pages over the link instead (the link add-on: lkHasOlder, lkOlder).
const olderHere = (k) => (isLinked(k) ? !window.crOlder && typeof lkHasOlder === "function" && lkHasOlder(k)
  : !window.crOlder && typeof window.cr.olderHistory === "function" && (!!rec(k).olderMore || !!olderTrimmed[k]));
async function fetchOlder(k) {
  if (olderAsking.has(k)) return false;
  olderAsking.add(k); olderMark(k, true);
  let r = null;
  try { r = await (isLinked(k) ? lkOlder(k) : window.cr.olderHistory(k)); } catch { /* the next scroll asks again */ } finally { olderAsking.delete(k); }
  olderTrimmed[k] = false;
  const el = logEl(k);
  if (el && moreBlocks[k] && nearTop(el) && !pinned[k] && !scrollBusy(k)) loadOlder(k);
  else if (!scrollBusy(k)) olderMark(k, false);
  return !!(r && r.more);
}

// A failure of the ring's clear or compact (compact.js, compose.js compactGate): one quiet red line at the chat's end,
// where its Cleared bar would have come (his 12-09). Gone on the next ring click or send.
const ringFail = {};
function ringSay(k, msg) {
  if ((ringFail[k] || "") === (msg || "")) return;
  ringFail[k] = msg || "";
  renderLog(k, msg ? { forceBottom: true } : {});
}

// Messages sent from this app, shown at once until the transcript has them (10 minutes at most).
const sentPending = {}; // key -> [{ text, at }]
// button: a button's send (CRButton.of): it waits as the quiet line it becomes, not as a bubble.
function addPending(k, text, at = Date.now(), button = null) { const e = { text, at, queued: rec(k).status === "working", ...(button ? { button } : {}) }; (sentPending[k] ||= []).push(e); return e; }
function removePending(k, e) { sentPending[k] = (sentPending[k] || []).filter((p) => p !== e); }
// ⌘+Enter and the ring's compact: held here and sent when the agent's turn ends (Claude Code has no
// end-of-turn-only queue). after: a turn must also end after this time (the compact waits for the turn
// its notes message starts, not the idle state it was sent from).
const held = {}; // key -> [{ id, text, after, whenFree?, whenBack?, whenUp?, now?, afterPrompt?, note?, draft? }] (draft: the text and attachments it came from)
// Each carries its caption, so a held bubble never looks already sent, and its id (hid) for its × (compose.js unhold).
let heldSeq = 0;
// fail: the red line under it (his 12-09: a failure shows on the thing that failed): a refused send's why, or why a
// held one did not go yet.
// The Mac's own waiting clear (compact.js macClear) is drawn the same way, last, under its own id.
function heldFor(k) {
  const mine = (held[k] || []).map((h) => ({ text: h.text, at: Infinity, held: h.failed ? "" : heldCaption(k, h), fail: h.failed || h.err || "", hid: (h.id ||= "h" + (++heldSeq)) }));
  // A Compact asked from a linked Mac waits on the owning Mac the same way (its clearHold.word, 2026-12-16).
  const cmp = (rec(k).clearHold || {}).word === "compact";
  return macClear(k) === "waiting" ? [...mine, { text: cmp ? "/compact" : "/clear", at: Infinity, held: cmp ? "Waiting · compacts after 'Ready to compact.'" : "Waiting · clears after 'Ready to clear.'", fail: "", hid: MAC_CLEAR_HID + k }] : mine;
}
// Pull back a waiting message (ruled 2026-11-05): a small × always shown on the bubble's top-right corner.
function heldX(hid) {
  // A linked agent's wait is the owning Mac's: no × here (cancelling across the link is not built).
  if (String(hid).startsWith(MAC_CLEAR_HID) && isLinked(String(hid).slice(MAC_CLEAR_HID.length))) return "";
  const ring = Object.values(held).flatMap((list) => list || []).find((h) => h.id === hid && h.note);
  const tip = String(hid).startsWith(MAC_CLEAR_HID) ? ((rec(String(hid).slice(MAC_CLEAR_HID.length)).clearHold || {}).word === "compact" ? "Cancel the compact" : "Cancel the clear") : ring ? (ring.clear ? "Cancel the clear" : "Cancel the compact") : "Cancel and put back in the draft";
  return `<button class="held-x" data-unhold="${esc(hid)}" title="${tip}" aria-label="${tip}">${ICON.close}</button>`;
}
// Send now (ruled 2026-11-20): a waiting message goes at once from its own bubble, no trip through the draft.
// A refused send's button is Retry (same path); one whose send left text in the lane's box also gets "Clear its box",
// which spins while main clears it. One held on a prompt this app can't read gets Open in Terminal (Mac only).
function heldNow(hid) {
  const k = Object.keys(held).find((key) => (held[key] || []).some((x) => x.id === hid));
  const h = k ? held[k].find((x) => x.id === hid) : null;
  const busy = k && draft(k).clearing;
  const clear = h && h.clearable ? `<button class="held-now" data-clear-box="${esc(k)}"${busy ? ' aria-busy="true" disabled' : ""}>${busy ? '<span class="spin" aria-hidden="true"></span>Clearing' : "Clear its box"}</button>` : "";
  const term = h && h.afterPrompt && !promptOpen(k) && typeof termButton === "function" ? termButton(k).replace('class="comp-clear"', 'class="held-now"') : "";
  const now = CRHeld.mayPush(h) ? `<button class="held-now" data-sendnow="${esc(hid)}" title="${h.failed ? "Try sending it again" : "Send it now, without waiting"}"${clear ? " disabled" : ""}>${h.failed ? "Retry" : "Send now"}</button>` : "";
  // A failed one can be put away where his eye is (his 12-18 11:13 AM CST: the × sat at the top of a tall bubble,
  // scrolled off, and put the text back in the draft). Dismiss drops it; nothing goes back in the draft.
  const off = h && h.failed ? `<button class="held-now" data-dismiss-held="${esc(hid)}" title="Remove this message; nothing is sent">Dismiss</button>` : "";
  return clear || term || off ? `<span class="held-acts">${off}${term}${clear}${now}</span>` : now;
}
function heldCaption(k, h) {
  const name = byKey[k]?.name || k;
  if (h.note) return h.clear ? "Waiting · clears after 'Ready to clear.'" : "Waiting · sends after 'Ready to compact.'";
  if (h.whenBack) return "Waiting · sends when the Mac is back";
  if (h.whenUp) return `Waiting · sends once ${name} is back`; // its agent coming up (SPEC § Coming up)
  if (h.afterPrompt) return promptOpen(k) ? `Waiting · sends when you answer ${name}` : `Waiting · answer ${name}'s prompt in Terminal`;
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
const lateEnd = {}; // key -> the timer of toEnd's one-second check
function toEnd(el, k) {
  writeTop(el, k, el.scrollHeight, "end");
  // iOS can clamp a write made in the task that grew the content to the old end: once more on the next frame.
  requestAnimationFrame(() => { if (pinned[k] !== false && !scrollBusy(k) && el.isConnected && fromEnd(el) > 1) writeTop(el, k, el.scrollHeight, "end-again"); });
  // His 4:45 PM CST 12-04 report: a pinned chat's last lines slid under the lock note about a second after a write.
  // A second later, a pinned log that is no longer at its end goes back; a last block hanging below the log's visible
  // bottom while "at the end" is traced (gap < 0), so the phone log shows which of the two it was.
  clearTimeout(lateEnd[k]);
  lateEnd[k] = setTimeout(() => {
    if (!el.isConnected || pinned[k] === false || scrollBusy(k)) return;
    const last = el.lastElementChild, gap = last ? Math.round(el.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom) : 0;
    const off = Math.round(fromEnd(el));
    if (off > 1) writeTop(el, k, el.scrollHeight, `end-late gap=${gap}`);
    else if (gap < 0) scrollTrace(k, `hang gap=${gap} sh=${el.scrollHeight} ch=${el.clientHeight} top=${Math.round(el.scrollTop)}`);
  }, 1200);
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
  // A log too short to scroll (a lane just cleared) never leaves the bottom, so it never unpins: a drag on it still
  // asks for the older pages (his 12:21 PM CST 12-07: "Lane B won't load any prior chats").
  const short = el.scrollHeight - el.clientHeight <= 4;
  if (nearTop(el) && (moreBlocks[k] || olderHere(k)) && (!pinned[k] || short)) loadOlder(k);
  else if (!olderAsking.has(k)) olderMark(k, false);
}
document.addEventListener("touchstart", (e) => {
  const k = e.target.closest?.("[data-log]")?.dataset.log; if (!k) return;
  touching[k] = true; clearTimeout(settling[k]); settling[k] = 0;
  youLanded(k); // his finger takes over from the glide
}, { capture: true, passive: true });
const lift = () => { for (const k of Object.keys(touching)) if (touching[k]) { touching[k] = false; settleSoon(k); } };
document.addEventListener("touchend", lift, { capture: true, passive: true });
document.addEventListener("touchcancel", lift, { capture: true, passive: true });

// Rebuilds one pane's log, keeping it pinned to the bottom if it was, else keeping the scroll position
// (new messages never pull the user down while the user reads above). quiet: a load or reload, nothing animates in.
const deferred = {}; // key -> a redraw held until the user's gesture settles (CRUi.deferDraw)
// tap: { x: a step's data-x, off: its top below the log's top edge } — the row he just tapped stays exactly there.
function renderLog(k, { forceBottom = false, quiet = false, mine = false, tap = null } = {}) {
  const el = logEl(k); if (!el) return;
  const selecting = CRHold.busy(el);
  if (CRUi.deferDraw({ pinned: pinned[k] !== false, busy: scrollBusy(k), mine, forceBottom, selecting })) {
    deferred[k] = { quiet: !!(deferred[k] ? deferred[k].quiet && quiet : quiet) };
    if (selecting) CRHold.later(`log:${k}`, el, () => { if (deferred[k]) renderLog(k, deferred[k]); });
    return;
  }
  delete deferred[k];
  // pinned: a pane that is narrowing can be "not at bottom" for a frame without the user having scrolled.
  // A glide up to his message (youGoing) is never stuck back to the end: it starts at the bottom, so its first frames read
  // as "at the bottom" and a reply arriving then snapped it back down (his 1:52 PM CST 12-04: Up jittered, didn't move).
  // Field report 2026-12-20 (phone, "super weird glitchy movement" tapping action rows): a tap on a step row while pinned
  // rebuilt stuck to the end, so the row jumped with the details' height and slid again at end-late. A tap holds the row.
  const stick = !tap && (forceBottom || (!youGoing[k] && (pinned[k] === true || (!scrollBusy(k) && atBottom(el)))));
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
  if (tap) holdTap(el, k, tap);
  else if (act === "end") toEnd(el, k);
  else if (anchor && !scrollBusy(k) && !youGoing[k]) holdAnchor(el, anchor); // a glide re-aims below instead
  if (stick) seenMsgs[k] = msgCount[k];
  if (jumping.has(k) && !stick) jumpToLatest(k); // a rebuild cancels a smooth scroll in flight
  else if (youGoing[k] && !stick) glideToYou(k);
  syncJump(k);
  setTimeout(() => fillShort(k), 0); // after this draw's own scroll writes (loadOlder measures around its redraw)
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
// The tapped row back to its place (a write only when it moved); the log stays unpinned until he scrolls to the end again.
const tapOf = (el, step) => ({ x: step.dataset.x, off: step.getBoundingClientRect().top - el.getBoundingClientRect().top });
function holdTap(el, k, tap) {
  const row = [...el.querySelectorAll("[data-x]")].find((x) => x.dataset.x === tap.x);
  if (!row) return;
  clearTimeout(lateEnd[k]);
  const d = Math.round(row.getBoundingClientRect().top - el.getBoundingClientRect().top - tap.off);
  if (d) writeTop(el, k, el.scrollTop + d, "tap");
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
  syncYou(k);
}

// ---------- "↑ You": a pill beside the jump button while his last message is more than a screen above the view ----------
// The block this log holds, else what Switchboard kept (rec(k).lastAsk, lib/lastask.js): a jump target the phone pages
// to, or his words and the reply for a card when the chat no longer holds them.
function youJumpHtml(k) {
  return `<button class="you-jump" data-youjump="${esc(k)}" title="Jump to your last message" aria-label="Jump to your last message" tabindex="-1">${ICON.arrowUp}<span class="you-l">You</span></button>`;
}
function youBlock(k, el) {
  const y = youAt[k];
  return y && y.drawn ? el.querySelector(`[data-bid="${CSS.escape(y.bid)}"]`) : null;
}
function syncYou(k) {
  const el = logEl(k), b = document.querySelector(`[data-youjump="${CSS.escape(k)}"]:not(.you-in)`);
  if (!el || !b) return;
  const y = youAt[k], ask = y || rec(k).lastAsk || null, blk = youBlock(k, el);
  const bottom = blk ? blk.getBoundingClientRect().bottom - el.getBoundingClientRect().top : 0;
  const show = CRLastAsk.showYou({ ask, drawn: !!blk, bottom, view: el.clientHeight, queued: !!youWaiting[k] });
  const jb = document.querySelector(`[data-jump="${CSS.escape(k)}"]`), beside = !!jb && jb.classList.contains("show");
  const card = el.lastElementChild?.classList.contains("live-card") ? el.lastElementChild : null;
  const { room: plain, lift, raise } = CRLastAsk.youRoom({ show, card: !!card, beside });
  let inLog = el.querySelector(":scope > .you-in");
  // The floating pill and its copy in the log trade places as the ↓ button comes and goes. The one leaving used to fade
  // out while it slid to its other place, a few px from where the one arriving faded in: two pills for a few frames
  // (ruled 2026-12-11 11:04 PM CST recording: "up arrow pill skips around"). Now the one leaving goes at once and the
  // one arriving starts where it was and eases to its own place: one pill, moving.
  const toLog = raise && !inLog && b.classList.contains("show"), toFloat = !raise && !!inLog && show;
  const from = toLog ? b.getBoundingClientRect() : toFloat ? inLog.getBoundingClientRect() : null;
  if (from) b.classList.add("swap"); // no fade, no slide for this change (styles.css)
  b.classList.toggle("beside", raise ? b.classList.contains("beside") : beside); // hidden behind its copy: it stays put
  if (jb) jb.classList.toggle("joined", show && beside); // one capsule with the pill (styles.css .jump.joined)
  // At the bottom the pill would sit on the last lines (his 10:54 AM CST 12-03): the log makes room under them, and a
  // pinned log stays at its end.
  // With the live card last, the pill sits ABOVE the card (mockup v3, panel 1) as a sticky copy INSIDE the log
  // (.you-in), so the phone's own scrolling carries it with the card and parks it at the pill's usual place once the
  // card goes below. It used to float over the log with its bottom re-set on each scroll event, which trailed the card
  // by a frame (his 12:14 PM CST 12-07: "everything was smooth except for the up arrow"). A redraw drops the copy; the
  // syncJump after every renderLog puts it back.
  if (!raise && inLog) { inLog.remove(); inLog = null; }
  if (raise && !inLog) {
    inLog = b.cloneNode(true);
    inLog.classList.remove("beside"); inLog.classList.add("you-in", "show"); inLog.tabIndex = 0; inLog.removeAttribute("style");
  }
  if (inLog && inLog.nextElementSibling !== card) {
    el.insertBefore(inLog, card);
    const gap = parseFloat(getComputedStyle(el).rowGap) || 0;
    inLog.style.marginBottom = `${-(inLog.offsetHeight + gap)}px`; // no room of its own: it sits in the card's (styles.css)
  }
  b.classList.toggle("show", show && !raise);
  if (el.classList.contains("you-room") !== plain || el.classList.contains("you-lift") !== lift) {
    el.classList.toggle("you-room", plain); el.classList.toggle("you-lift", lift);
    if (pinned[k] !== false && !scrollBusy(k) && !youGoing[k]) writeTop(el, k, el.scrollHeight, "you-room");
  }
  b.tabIndex = show && !raise ? 0 : -1;
  if (from) {
    const to = toLog ? inLog : b, dy = Math.round(from.top - to.getBoundingClientRect().top); // also commits the unfaded change
    b.classList.remove("swap");
    if (dy && !Motion.reduced() && typeof to.animate === "function") to.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 160, easing: "ease-out" });
  }
  const label = CRLastAsk.youLabel((y && y.ts) || (ask && ask.ts) || 0);
  for (const p of [b, inLog]) { const l = p?.querySelector(".you-l"); if (l && l.textContent !== label) l.textContent = label; }
}
async function jumpToYou(k) {
  const el = logEl(k); if (!el) return;
  closeYouCard(k);
  const kept = rec(k).lastAsk;
  // The phone holds only the newest pages: fetch back to his message first (paging.js).
  if (!youAt[k] && kept && kept.here && typeof window.crLoadUntil === "function") {
    if (await window.crLoadUntil(k, kept.seq)) renderLog(k, { quiet: true });
  }
  // Not in what is held yet: read back older sessions until his message is here (each read redraws the log).
  for (let i = 0; i < 250 && !youAt[k] && kept && !kept.here; i++) { // every remembered session if need be (pastchats.js MAX_PAST)
    const more = window.crOlder ? (items[k] && items[k].length ? await window.crLoadUntil(k, items[k][0].seq - 1) : false)
      : olderHere(k) ? await fetchOlder(k) : false;
    renderLog(k, { quiet: true });
    if (!more && !youAt[k]) break;
  }
  if (!youAt[k]) { if (kept && !kept.here) openYouCard(k, kept); return; }
  for (let i = 0; i < 40 && !youAt[k].drawn && moreBlocks[k]; i++) { shownBlocks[k] = (shownBlocks[k] || CRUi.LOG_PAGE) + CRUi.LOG_PAGE; renderLog(k, { quiet: true }); }
  jumping.delete(k); pinned[k] = false;
  glideToYou(k);
  syncJump(k);
}
// Up glides like ↓ does (his 11:36 AM CST 12-03: "down arrow smooth scrolls and up arrow snaps"). While it glides no
// page more is drawn above (that redraw would stop it short); a rebuild mid-glide aims again (renderLog). It ends on
// scrollend, a finger on the log, or a backstop for a WebView without scrollend.
const youGoing = {};
function glideToYou(k) {
  const el = logEl(k), blk = el && youBlock(k, el); if (!blk) { delete youGoing[k]; return; }
  const top = el.scrollTop + blk.getBoundingClientRect().top - el.getBoundingClientRect().top - 8;
  clearTimeout(youGoing[k]); youGoing[k] = setTimeout(() => youLanded(k), 1500);
  scrollTrace(k, `you-glide ${Math.round(el.scrollTop)}>${Math.round(top)}`);
  el.scrollTo({ top, behavior: Motion.reduced() ? "auto" : "smooth" });
}
function youLanded(k) {
  if (!youGoing[k]) return;
  clearTimeout(youGoing[k]); delete youGoing[k];
  const el = logEl(k); if (el) lastTop[k] = el.scrollTop;
  syncJump(k);
}
document.addEventListener("scrollend", (e) => { const k = e.target.dataset?.log; if (k) youLanded(k); }, true);
// His message is older than the history kept: his words and the reply, with their times, over the log until closed.
function openYouCard(k, a) {
  const wrap = logEl(k)?.closest(".log-wrap"); if (!wrap) return;
  const when = (ts) => (ts ? esc(CRCentral.timeOrDate(ts)) : "");
  const card = document.createElement("div");
  card.className = "you-card"; card.dataset.youcard = k;
  card.innerHTML = `<button class="ghost you-x" data-youclose="${esc(k)}" title="Close" aria-label="Close">${ICON.close}</button>
    <div class="you-h">You · ${when(a.ts)}</div><div class="you-t">${esc(a.text || "")}</div>
    ${a.reply ? `<div class="you-h">Reply · ${when(a.replyTs)}</div><div class="you-r">${md(a.reply)}</div>` : `<div class="you-h">No reply yet</div>`}`;
  wrap.appendChild(card);
}
function closeYouCard(k) { document.querySelectorAll(`[data-youcard="${CSS.escape(k)}"]`).forEach((c) => c.remove()); }

function jumpToLatest(k) {
  const el = logEl(k); if (!el) return;
  jumping.add(k); pinned[k] = true;
  el.scrollTo({ top: el.scrollHeight, behavior: Motion.reduced() ? "auto" : "smooth" });
}

// Only a move UP unpins (CRUi.pinAfterScroll): a scroll event lands a frame late, after a narrowing pane has grown its
// content, so "not at bottom" alone would unpin a log that only sat still. The user's finger moving it up unpins at once.
const lastTop = {};
// A screen with touch alone: there only a finger moves a log (CRUi.pinAfterScroll handsOnly).
const HANDS_ONLY = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;
// A pinned log that moved up with no finger on it (iOS clamped one of our writes, or took the room under the last lines
// away for a frame) goes back to its end once the move has been still for STRAY_MS. More than STRAY_MAX such events
// in a row is a scroll the phone itself is animating (a tap on the status bar): that one is the user's, and unpins.
// A return that the log strays from again is a fight, not a fix (2026-12-12 11:26 PM recording: twenty returns a
// second, the chat shaking): at most STRAY_BACKS returns in STRAY_SPAN ms, then the log is left where it sits, still
// pinned, until the next line or the user's finger moves it.
const STRAY_MS = 50, STRAY_MAX = 3, STRAY_BACKS = 2, STRAY_SPAN = 5000;
const strays = {}, strayBacks = {};
// What stood around a log the moment it strayed (report 2026-12-13 7:37 AM CST: with the keyboard up the chat sat 64 px
// short of its end and every return was undone; no write of ours made the 64): the log's own numbers and marks, then
// the height of each row of its pane and of its text box's rows, so the phone log names what is 64 px tall.
function strayBox(el, k) {
  try {
    const h = (x) => Math.round(x.offsetHeight || 0), name = (x) => String(x.className || x.tagName).split(" ")[0].toLowerCase();
    const rows = (p) => (p ? [...p.children].filter((x) => h(x)).map((x) => `${name(x)}:${h(x)}`).join(",") : "");
    const last = el.lastElementChild, pane = el.closest(".pane");
    scrollTrace(k, `stray-log sh=${el.scrollHeight} ch=${el.clientHeight} room=${el.classList.contains("you-room") ? 1 : 0} lift=${el.classList.contains("you-lift") ? 1 : 0} pill=${el.querySelector(":scope > .you-in") ? 1 : 0} last=${last ? `${name(last)}:${h(last)}` : "none"}`);
    scrollTrace(k, `stray-pane ${rows(pane)}`);
    scrollTrace(k, `stray-box ${rows(pane && pane.querySelector(".composer"))}`);
  } catch { /* a trace never breaks a scroll */ }
}
function strayBack(el, k, dy) {
  const s = strays[k] || (strays[k] = { n: 0, t: 0 });
  s.n++; clearTimeout(s.t);
  scrollTrace(k, `stray top=${Math.round(el.scrollTop)} dy=${Math.round(dy)} fromEnd=${Math.round(fromEnd(el))} n=${s.n}`);
  if (s.n === 1) strayBox(el, k);
  if (s.n > STRAY_MAX) { delete strays[k]; pinned[k] = false; return; }
  s.t = setTimeout(() => {
    delete strays[k];
    if (!(el.isConnected && pinned[k] !== false && !scrollBusy(k) && !youGoing[k] && fromEnd(el) > 1)) return;
    const b = strayBacks[k] || (strayBacks[k] = { n: 0, at: 0 }), now = Date.now();
    if (now - b.at > STRAY_SPAN) { b.n = 0; b.at = now; }
    if (++b.n > STRAY_BACKS) return void scrollTrace(k, `stray left fromEnd=${Math.round(fromEnd(el))} n=${b.n}`);
    toEnd(el, k);
  }, STRAY_MS);
}
document.addEventListener("scroll", (e) => {
  const el = e.target, k = el.dataset?.log; if (!k) return;
  const top = el.scrollTop, own = ownTop[k] != null && Math.abs(top - ownTop[k]) < 1, was = pinned[k] !== false, dy = top - (lastTop[k] ?? top);
  const busy = scrollBusy(k);
  pinned[k] = youGoing[k] ? false : CRUi.pinAfterScroll({ pinned: was, fromEnd: fromEnd(el), dy, own, touching: !!touching[k], top, view: el.clientHeight, handsOnly: HANDS_ONLY, busy }); // a glide up to his message stays unpinned (renderLog stick)
  if (HANDS_ONLY && was && pinned[k] && !own && !busy && !jumping.has(k) && dy < -2 && fromEnd(el) > 1) strayBack(el, k, dy);
  if (top === 0 && !own && -dy > el.clientHeight) scrollTrace(k, `leap top=0 dy=${Math.round(dy)} kept=${pinned[k] ? "pinned" : "unpinned"}`);
  if (pinned[k] !== was) scrollTrace(k, `${pinned[k] ? "pin" : "unpin"} top=${Math.round(top)} dy=${Math.round(dy)} fromEnd=${Math.round(fromEnd(el))} own=${own ? 1 : 0} touch=${touching[k] ? 1 : 0}`);
  lastTop[k] = top;
  if (touching[k] || settling[k]) settleSoon(k); // a fling: still moving, so still the user's
  syncJump(k);
  if (!youGoing[k] && nearTop(el) && (moreBlocks[k] || olderHere(k)) && !pinned[k]) { if (scrollBusy(k)) aheadOlder(k); else loadOlder(k); }
}, true);

document.addEventListener("click", (e) => {
  const jump = e.target.closest?.("[data-jump]");
  if (jump) { jumpToLatest(jump.dataset.jump); return; }
  const you = e.target.closest?.("[data-youjump]");
  if (you) { jumpToYou(you.dataset.youjump); return; }
  const youX = e.target.closest?.("[data-youclose]");
  if (youX) { closeYouCard(youX.dataset.youclose); return; }
  const unx = e.target.closest?.("[data-unhold]"), logK = unx?.closest("[data-log]")?.dataset.log;
  if (unx && logK) { e.stopPropagation(); unhold(logK, unx.dataset.unhold); return; }
  const bgB = e.target.closest?.("[data-livebg]"), bgK = bgB?.closest("[data-log]")?.dataset.log;
  if (bgB && bgK) { e.stopPropagation(); runInBackground(bgK, bgB); return; }
  const nowB = e.target.closest?.("[data-sendnow]"), nowK = nowB?.closest("[data-log]")?.dataset.log;
  if (nowB && nowK) { e.stopPropagation(); sendHeldNow(nowK, nowB.dataset.sendnow); return; }
  const offB = e.target.closest?.("[data-dismiss-held]"), offK = offB?.closest("[data-log]")?.dataset.log;
  if (offB && offK) { e.stopPropagation(); dismissHeld(offK, offB.dataset.dismissHeld); return; }
  const all = e.target.closest?.("[data-peer-all]"), allPane = all?.closest("[data-pane]");
  if (all) { peerAll.add(all.dataset.peerAll); if (allPane) renderLog(allPane.dataset.pane, { mine: true }); return; }
  const owc = e.target.closest?.("[data-ow-copy]");
  if (owc) { e.stopPropagation(); copyText(owc.dataset.owCopy, owc); return; }
  const step = e.target.closest?.("[data-x]");
  if (!step) return;
  const id = step.dataset.x, pane = step.closest("[data-pane]");
  const open = !expanded.has(id);
  if (open) expanded.add(id); else expanded.delete(id);
  Motion.stepToggled(id, open);
  if (!pane) return;
  const k = pane.dataset.pane, log = logEl(k);
  renderLog(k, { mine: true, tap: log ? tapOf(log, step) : null });
  // Once the height settles: drop the collapsed details (the row held where it is then); at the end again → pinned again,
  // so new messages follow as before the tap.
  setTimeout(() => {
    const l = logEl(k); if (!l) return;
    const row = [...l.querySelectorAll("[data-x]")].find((x) => x.dataset.x === id);
    if (!open && !Motion.reduced()) renderLog(k, { mine: true, tap: row ? tapOf(l, row) : null });
    if (!touching[k] && atBottom(l)) { pinned[k] = true; syncJump(k); }
  }, Motion.reduced() ? 0 : Motion.DUR + 20);
});

document.addEventListener("keydown", (e) => { // a lane's note slip is a div (its words can be selected): Return and Space open it
  if ((e.key === "Enter" || e.key === " ") && e.target.classList?.contains("nb-card")) { e.preventDefault(); e.target.click(); }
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
