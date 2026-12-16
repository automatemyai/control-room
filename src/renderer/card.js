"use strict";
// The dialog card above the composer while an agent waits on a permission prompt or a question. Its
// buttons are the only way the app answers one: each click goes to main, which re-reads the screen, checks
// it still shows the same dialog, and only then sends the keys. Nothing here answers on its own.
// From the click the card is frozen ("Sending…", lib/askfreeze.js) until the prompt leaves the screen, then it
// collapses in one short transition; in-between screens of that same prompt are never drawn.

const asks = {};     // key -> { fp, picks: [Set], other: [string], at, msg, busy, choice }
const askDrawn = {}; // key -> JSON of the card last drawn, so a state push redraws only on change
const askFrozen = {}; // key -> the freeze (CRAskFreeze.start) while an answer goes out
const askTimers = {}; // key -> the timer that looks again at the freeze's deadline

function askState(k, d) {
  const s = asks[k];
  if (s && s.fp === d.fp) return s;
  const n = d.questions ? d.questions.length : 0;
  return (asks[k] = { fp: d.fp, picks: Array.from({ length: n }, () => new Set()), other: Array(n).fill(""), at: 0, msg: s ? s.msg : "", busy: false });
}

// One single-select question answers on the click itself, as in the terminal; anything else gets a Send button.
const instant = (d) => d.questions.length === 1 && !d.questions[0].multiSelect;
// Several questions show one at a time, with step chips and a Review step (askStepsHtml).
const stepped = (d) => d.kind === "question" && d.questions.length > 1;

function complete(d, s) {
  return !askLong(d, s) && d.questions.every((q, i) => s.picks[i].size > 0 || (!q.multiSelect && s.other[i].trim()));
}

// A typed answer too long to send (lib/askfreeze.js OTHER_MAX): the words for the foot, else "".
function askLong(d, s) {
  if (!d.questions) return "";
  for (let i = 0; i < d.questions.length; i++) {
    const t = d.questions[i].multiSelect ? "" : CRAskFreeze.tooLongText(d.questions[i].header || "Question " + (i + 1), s.other[i]);
    if (t) return t;
  }
  return "";
}

function optRow(k, d, s, i, o, j) {
  const q = d.questions[i], on = s.picks[i].has(j) || (s.choice && s.choice.q === i && s.choice.j === j);
  const mark = q.multiSelect ? `<span class="num box${on ? " on" : ""}">${on ? "✓" : ""}</span>` : `<span class="num">${j + 1}</span>`;
  const attrs = d.answerable ? ` data-ans-q="${i}" data-ans-j="${j}"${s.busy ? " disabled" : ""}` : " disabled";
  return `<button class="opt${on ? " on" : ""}"${attrs}>${mark}<span class="opt-t"><b>${esc(o.label)}</b>${o.description ? `<small>${esc(o.description)}</small>` : ""}</span></button>`;
}

const otherInput = (d, s, i) => (d.answerable && !d.questions[i].multiSelect
  ? `<input class="ask-other" data-ans-other="${i}" placeholder="Or type your own answer" value="${esc(s.other[i])}"${s.busy ? " disabled" : ""}>` : "");
const sendBtn = (k, d, s, text) => `<button class="btn primary${s.choice === "send" ? " on" : ""}" data-ans-send="${esc(k)}"${complete(d, s) && !s.busy ? "" : " disabled"}>${text}</button>`;
// Dismiss (ruled 1:21 PM CST 2026-12-01): cancels the whole question, as Esc does in the terminal.
const dropBtn = (k, d, s) => (d.answerable ? `<button class="btn quiet ask-drop${s.choice === "dismiss" ? " on" : ""}" data-ans-dismiss="${esc(k)}" title="Close this question without answering. The agent is told you declined."${s.busy ? " disabled" : ""}>Dismiss</button>` : "");

// Several questions (ruled 1:35 PM CST 2026-12-01; four stacked questions scrolled the first out of sight):
// one on screen at a time, a row of step chips to jump between (a check on an answered one), then a Review step that
// lists every answer by Send answers. Dismiss sits bottom left on every step. Every step is laid in one grid cell
// (styles.css .ask-stack), so the card keeps one height and only the question area ever scrolls. A card this app
// cannot answer keeps the steps for reading and has no Review. Only how answers are collected differs: what is sent
// is answersFrom, as before.
function askStepsHtml(k, d, s) {
  const n = d.questions.length, review = !!d.answerable, at = CRAskFreeze.stepAt(n, s.at, review), dis = s.busy ? " disabled" : "";
  const done = (i) => CRAskFreeze.answeredAt(d.questions[i], s.picks[i], s.other[i]);
  const chip = (i, name) => `<button class="ask-step${i === at ? " cur" : ""}${i < n && done(i) ? " done" : ""}" data-ans-go="${i}"${i === at ? ` aria-current="step"` : ""}${dis}>${esc(name)}</button>`;
  const pane = (i, html, cls = "") => `<div class="ask-pane${cls}${i === at ? " cur" : ""}"${i === at ? "" : " inert"}>${html}</div>`;
  const panes = d.questions.map((q, i) => pane(i, `<div class="ask-q">${esc(q.question)}${q.multiSelect ? ` <span class="ask-hint">Pick any</span>` : ""}</div>
      <div class="ask-opts">${q.options.map((o, j) => optRow(k, d, s, i, o, j)).join("")}</div>
      ${otherInput(d, s, i)}`)).join("");
  const rev = review ? pane(n, `<dl class="ask-rev">${d.questions.map((q, i) => `<dt>${esc(CRAskFreeze.stepName(q, i))}</dt>` +
    (done(i) ? `<dd>${esc(CRAskFreeze.answerText(q, s.picks[i], s.other[i]))}</dd>` : `<dd class="none">Not answered yet</dd>`)).join("")}</dl>`, " ask-pane-rev") : "";
  const last = review ? n : n - 1;
  const back = at > 0 ? `<button class="btn" data-ans-go="${at - 1}"${dis}>Back</button>` : "";
  const fwd = review && at === n ? sendBtn(k, d, s, "Send answers")
    : at < last ? `<button class="btn primary" data-ans-go="${at + 1}"${dis}>${review && at === n - 1 ? "Review" : "Next"}</button>` : "";
  return `<div class="ask-head"><span class="ask-dot" aria-hidden="true"></span><span class="ask-title"><b>${esc(askWho(k))}</b> has ${n} questions</span><span class="ask-count">${at === n ? "Review" : `${at + 1} of ${n}`}</span>${sendingTag(s)}</div>
      <div class="ask-steps">${d.questions.map((q, i) => chip(i, CRAskFreeze.stepName(q, i))).join("")}${review ? chip(n, "Review") : ""}</div>
      <div class="ask-stack">${panes}${rev}</div>` + askFootHtml(d, s, back + fwd, dropBtn(k, d, s));
}

// Where the pane is too short for the tallest step (the phone), the card keeps the height it has and only the step on
// screen takes room, so a short question never scrolls over another one's empty space.
function fitSteps(el) {
  const st = el.querySelector(".ask-stack"), card = st && st.closest(".ask");
  if (!st || st.scrollHeight <= st.clientHeight + 1) return;
  card.style.height = card.getBoundingClientRect().height + "px";
  card.classList.add("ask-tight");
}

function questionHtml(k, d, s) {
  if (stepped(d)) return askStepsHtml(k, d, s);
  const blocks = d.questions.map((q, i) => `<div class="ask-block">
      <div class="ask-head"><span class="ask-dot" aria-hidden="true"></span><span class="ask-title"><b>${esc(askWho(k))}</b> has a question</span>${q.header ? `<span class="ask-count">${esc(q.header)}</span>` : ""}${i === 0 ? sendingTag(s) : ""}</div>
      <div class="ask-q">${esc(q.question)}${q.multiSelect ? ` <span class="ask-hint">Pick any</span>` : ""}</div>
      <div class="ask-opts">${q.options.map((o, j) => optRow(k, d, s, i, o, j)).join("")}</div>
      ${otherInput(d, s, i)}
    </div>`).join("");
  const send = d.answerable && (!instant(d) || s.other[0].trim()) ? sendBtn(k, d, s, instant(d) ? "Send" : "Send answers") : "";
  return blocks + askFootHtml(d, s, dropBtn(k, d, s) + send);
}

// The lane as the card names it: its letter (A), else its name (Integrator).
const askWho = (k) => (typeof byKey !== "undefined" && byKey[k] && (byKey[k].letter || byKey[k].name)) || k;

// A calm sheet (ruled 2026-11-05 3:29 PM CST): "A wants to run a command", the agent's own description, the command
// in a quiet mono box (two lines, "Show all"), then plain buttons in Claude Code's order (main's lib/dialog.js
// permissionView); "Switch to auto mode" sits in a small More menu.
function permissionHtml(k, d, s) {
  const v = d.view || { verb: "", desc: d.title, code: d.body || [], cut: !!d.cut, choices: d.options.map((o) => ({ n: o.n, role: "other", text: o.label, full: o.label, scope: "" })) };
  const btn = (c) => {
    const cls = c.role === "allow" ? "btn primary" : c.role === "deny" ? "btn quiet" : c.role === "more" ? "ask-menu-item" : "btn";
    const on = s.choice && s.choice.option === c.n ? " on" : "";
    return `<button class="${cls}${on}" data-ans-opt="${c.n}" title="${esc(c.full)}"${s.busy ? " disabled" : ""}>${esc(c.text)}</button>`;
  };
  const main = v.choices.filter((c) => c.role !== "more"), more = v.choices.filter((c) => c.role === "more");
  const scopes = v.choices.filter((c) => c.role === "always" && c.scope);
  const long = v.code.length > 2 || v.code.some((l) => l.length > 70);
  const code = v.code.length ? `<div class="ask-code${s.showAll ? " open" : ""}${v.cut ? " tail" : ""}">${v.cut ? `<div class="ask-cut">End of a long command</div>` : ""}<pre>${esc(v.code.join("\n"))}</pre>` +
    (long ? `<button class="ask-link" data-ask-all="${esc(k)}"${s.busy ? " disabled" : ""}>${s.showAll ? "Show less" : "Show all"}</button>` : "") + `</div>` : "";
  return `<div class="ask-head"><span class="ask-dot" aria-hidden="true"></span><span class="ask-title"><b>${esc(askWho(k))}</b> ${esc(v.head || (v.verb ? "wants to " + v.verb : "needs your OK"))}</span>${typeof d.blockAt === "number" && !s.busy ? `<span class="ask-timer" role="timer" title="Claude Code blocks this on its own if no one answers" data-block-at="${d.blockAt}">${esc(blockText(d.blockAt))}</span>` : ""}${sendingTag(s)}</div>
      ${v.desc ? `<div class="ask-desc">${esc(v.desc)}</div>` : ""}
      ${code}
      ${v.warn ? `<div class="ask-warn">${esc(v.warn)}</div>` : ""}
      <div class="ask-acts">${main.map(btn).join("")}${more.length ? `<details class="ask-more"><summary${s.busy ? ' aria-disabled="true"' : ""}>More</summary><div class="ask-menu">${more.map(btn).join("")}</div></details>` : ""}</div>
      ${scopes.map((c) => `<div class="ask-scope">${scopes.length > 1 ? esc(c.text.replace(/^Allow and stop asking\s*/, "")) + " " : ""}${c.text === "Allow all edits" ? "Allow all edits covers" : "Stop asking covers"} <code>${esc(c.scope)}</code></div>`).join("")}` + askFootHtml(d, s, "");
}

// A menu with no numbers (Claude Code's "Claude wants to use your browser"): its own title and words, one button per
// choice, the hint on its tooltip; the one ❯ was on is not preselected (the user picks).
function menuHtml(k, d, s) {
  const body = d.body.filter((l) => l.trim()).join(" ");
  const btn = (o, i) => `<button class="btn${s.choice && s.choice.menu === i ? " on" : ""}" data-ans-menu="${i}" title="${esc(o.hint)}"${s.busy ? " disabled" : ""}>${esc(o.label)}</button>`;
  return `<div class="ask-head"><span class="ask-dot" aria-hidden="true"></span><span class="ask-title"><b>${esc(askWho(k))}</b> asks: ${esc(d.title)}</span>${sendingTag(s)}</div>
      ${body ? `<div class="ask-desc">${esc(body)}</div>` : ""}
      <div class="ask-acts">${d.options.map(btn).join("")}</div>` + askFootHtml(d, s, "");
}

// A --remote-control lane's prompt blocks itself unanswered (Claude Code's "will automatically block this request in
// 0:29"); main reads it into blockAt (lib/dialog.js stampBlock) and this counts down to it, one tick a second for every
// timer on the page, stopping when none is left.
function blockText(at) {
  const left = Math.ceil((at - Date.now()) / 1000);
  if (left <= 0) return "Denying now";
  return `Auto-denies in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}
let blockTick = null;
function tickBlocks() {
  const els = document.querySelectorAll("[data-block-at]");
  els.forEach((el) => { const t = blockText(Number(el.dataset.blockAt)); if (el.textContent !== t) el.textContent = t; });
  if (!els.length) { clearInterval(blockTick); blockTick = null; }
}
function armBlockTick() { if (!blockTick && document.querySelector("[data-block-at]")) blockTick = setInterval(tickBlocks, 1000); }

// In the head line, not the foot: a permission card's foot is hidden while empty, and showing it would grow the card.
const sendingTag = (s) => (s.busy ? `<span class="ask-sending" role="status">Sending…</span>` : "");

// Not "footHtml": bcast.js, loaded later, declares a global footHtml of its own, which replaced this one.
// lead: the stepped card's Dismiss, held at the left edge.
function askFootHtml(d, s, send, lead) {
  const note = d.answerable ? "" : `<span class="ask-note">Answer this one in the terminal.</span>`;
  return `<div class="ask-foot${lead === undefined ? "" : " ask-foot-steps"}">${lead || ""}${note}<span class="ask-msg">${esc(s.busy ? "" : askLong(d, s) || s.msg)}</span>${send}</div>`;
}

// "Open in Terminal": the lane's own window in Terminal (run-actions.js laneOpen). The Mac window only.
const termButton = (k) => (!window.CR_PHONE && window.cr && window.cr.laneOpen && !(typeof isLinked === "function" && isLinked(k)) ? `<button class="comp-clear" data-lane-open="${esc(k)}">Open in Terminal</button>` : "");

// While frozen: the card as the user clicked it, never the screen's in-between states.
function askHtml(k) {
  const d = askFrozen[k] ? askFrozen[k].dialog : rec(k).dialog;
  if (!d) return placeholderHtml(k);
  const who = `<span class="ask-dot" aria-hidden="true"></span><span class="ask-title"><b>${esc(askWho(k))}</b>`;
  if (d.kind === "unknown" && rec(k).coming) return ""; // its start screen while coming up: the Start slot's card says so (agentstart.js)
  if (d.kind === "unknown") return `<div class="ask"><div class="ask-head">${who} is waiting on a prompt this app can't read</span></div><div class="ask-desc ask-desc-term">Answer it in the terminal.${termButton(k)}</div></div>`;
  const s = askState(k, d);
  if (d.kind === "menu") return `<div class="ask ask-perm">${menuHtml(k, d, s)}</div>`;
  return `<div class="ask${d.kind === "permission" ? " ask-perm" : stepped(d) ? " ask-stepped" : ""}">${d.kind === "permission" ? permissionHtml(k, d, s) : questionHtml(k, d, s)}</div>`;
}

// needs-you comes from the hook at once; the card from reading the pane a moment later. Until then this stands in the
// same spot, and the card replaces it in place (drawAsk eases the height). Not after the user's own answer went out
// (askAnswered: that needs-you's start), while main has not cleared it yet.
const askAnswered = {};
function placeholderHtml(k) {
  const kind = CRAskFreeze.standIn(rec(k), askAnswered[k]);
  if (!kind) return "";
  return `<div class="ask ask-wait"><div class="ask-head"><span class="ask-dot" aria-hidden="true"></span><span class="ask-title"><b>${esc(askWho(k))}</b> ${kind === "question" ? "has a question" : "needs your OK"}</span><span class="ask-sending">Reading it…</span></div></div>`;
}

function askSlot(k) { return document.querySelector(`[data-ask="${CSS.escape(k)}"]`); }

function drawAsk(k, force = false) {
  const el = askSlot(k); if (!el) return;
  const f = askFrozen[k];
  if (f) {
    if (f.closing) return;
    const v = CRAskFreeze.decide(f, rec(k).dialog || null, Date.now());
    if (v === "hold") return;
    if (v === "gone") { collapseAsk(k, el); return; }
    unfreezeAsk(k, v === "failed" ? CRAskFreeze.FAILED : null);
    force = true;
  }
  const sig = JSON.stringify(rec(k).dialog || null) + "|" + (rec(k).dialog ? "" : placeholderHtml(k) ? "wait" : "");
  if (!force && askDrawn[k] === sig) return;
  askDrawn[k] = sig;
  const focusOther = document.activeElement && document.activeElement.matches?.("[data-ans-other]") && el.contains(document.activeElement);
  const wasWait = !!el.querySelector(".ask-wait"), h0 = wasWait ? el.getBoundingClientRect().height : 0;
  el.innerHTML = askHtml(k);
  fitSteps(el);
  armBlockTick();
  // Back in the typed field: the step now on screen's own, so Return in one moves the caret to the next question's.
  if (focusOther) (el.querySelector(".ask-stepped") ? el.querySelector(".ask-pane.cur [data-ans-other]") : el.querySelector("[data-ans-other]"))?.focus({ preventScroll: true });
  if (wasWait && el.querySelector(".ask:not(.ask-wait)")) easeHeight(el, h0); // the stand-in became the card
}

// From the slot's old height to its new one in one short step (none under reduced motion).
function easeHeight(el, from) {
  const to = el.getBoundingClientRect().height;
  if (!from || !to || from === to || !el.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  el.style.overflow = "hidden";
  const a = el.animate([{ height: from + "px" }, { height: to + "px" }], { duration: 180, easing: "cubic-bezier(.2,.8,.3,1)" });
  a.onfinish = a.oncancel = () => { el.style.overflow = ""; };
}

function unfreezeAsk(k, msg) {
  delete askFrozen[k];
  clearTimeout(askTimers[k]); delete askTimers[k];
  const s = asks[k];
  if (s) { s.busy = false; s.choice = null; if (msg != null) s.msg = msg; }
}

// Look again at the freeze's deadline: a screen that stopped changing sends no state push.
function armAskTimer(k) {
  clearTimeout(askTimers[k]);
  const at = CRAskFreeze.deadline(askFrozen[k]);
  if (at !== null) askTimers[k] = setTimeout(() => drawAsk(k, true), Math.max(0, at - Date.now()) + 50);
}

// The prompt left the screen: one short height + opacity close (none under reduced motion), then the real state.
function collapseAsk(k, el) {
  const f = askFrozen[k]; f.closing = true;
  clearTimeout(askTimers[k]);
  const h = el.getBoundingClientRect().height;
  let a = null, over = false;
  const done = () => {
    if (over) return; over = true;
    if (askFrozen[k] === f) unfreezeAsk(k, null);
    el.innerHTML = "";
    if (a) a.cancel();
    el.style.minHeight = el.style.overflow = "";
    askDrawn[k] = undefined;
    drawAsk(k, true);
  };
  if (!h || !el.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) { done(); return; }
  el.style.minHeight = "0"; el.style.overflow = "hidden"; // the phone's slot has a min-height
  a = el.animate([{ height: h + "px", opacity: 1 }, { height: "0px", opacity: 0 }], { duration: 180, easing: "cubic-bezier(.2,.8,.3,1)", fill: "forwards" });
  a.onfinish = a.oncancel = done;
}

// choice: what the user clicked, marked on the frozen card ({ option: n } | { q, j } | "send").
async function sendAnswer(k, answer, choice) {
  const d = rec(k).dialog; if (!d || !d.answerable || askFrozen[k]) return;
  const s = askState(k, d);
  if (s.busy) return;
  const el = askSlot(k), h = el?.querySelector(".ask")?.getBoundingClientRect().height || 0;
  // Answered by a click on the card (not typed): the redraw drops that button, so the caret goes back to the box (ruled 2026-12-10).
  const a = document.activeElement, fromCard = !a || a === document.body || !!el?.contains(a);
  s.busy = true; s.msg = ""; s.choice = choice;
  const f = askFrozen[k] = CRAskFreeze.start(d, choice, Date.now());
  if (el) {
    const old = el.querySelector(".ask"), top = old ? old.scrollTop : 0, bodyTop = old?.querySelector(".ask-body, .ask-stack")?.scrollTop || 0;
    el.innerHTML = askHtml(k);
    fitSteps(el);
    const card = el.querySelector(".ask");
    if (card && h) { card.style.height = h + "px"; card.scrollTop = top; } // exactly its size and place at the click
    const body = card?.querySelector(".ask-body, .ask-stack"); if (body) body.scrollTop = bodyTop;
  }
  armAskTimer(k);
  if (fromCard && !window.CR_PHONE && typeof focusComposer === "function") focusComposer(k);
  let r;
  // A linked Mac's card (the link add-on): the click goes through this Mac's main to the Mac that owns the agent.
  try { r = await (typeof isLinked === "function" && isLinked(k) ? window.cr.linkAnswer(k, d.fp, answer) : window.cr.answer(k, d.fp, answer)); } catch { r = null; }
  if (askFrozen[k] !== f) return; // the in-flight limit already let it go
  if (!r || !r.ok) { unfreezeAsk(k, (r && r.error) || CRAskFreeze.FAILED); drawAsk(k, true); return; }
  // The prompt still on screen after the keys: never a card that looks answered while the agent waits (ruled 12-08).
  if (r.moved === false) { unfreezeAsk(k, CRAskFreeze.MISSED); drawAsk(k, true); return; }
  askAnswered[k] = rec(k).since;
  askFrozen[k] = CRAskFreeze.returned(f, Date.now());
  armAskTimer(k);
  drawAsk(k, true);
}

// The composer's Enter with a bare number while a prompt is open (compose.js sendDraft): the card's own click, frozen
// card and all. → "answered" (clear the box), "refused" (said under the box, text kept), or null (send as a message).
function composerAnswer(k, text) {
  const v = CRAskFreeze.digitAnswer(rec(k).dialog || null, text, { needs: rec(k).status === "needs" });
  if (!v) return null;
  if (v.error || askFrozen[k]) { say(k, v.error || "Still sending the last answer."); return "refused"; }
  sendAnswer(k, v.answer, v.choice);
  return "answered";
}

function answersFrom(d, s) {
  return d.questions.map((q, i) => (!q.multiSelect && s.other[i].trim() ? { other: s.other[i].trim() } : { pick: [...s.picks[i]] }));
}

document.addEventListener("click", (e) => {
  const pane = e.target.closest?.("[data-pane]"); if (!pane) return;
  const all = e.target.closest("[data-ask-all]");
  if (all) { const k = all.dataset.askAll, d = rec(k).dialog; if (d && !askFrozen[k]) { const s = askState(k, d); s.showAll = !s.showAll; drawAsk(k, true); } return; }
  const k = pane.dataset.pane, d = rec(k).dialog;
  if (!d) return;
  // A step chip, Back, Next or Review: only what is on screen changes, so a card answered in the terminal steps too.
  const go = e.target.closest("[data-ans-go]");
  if (go && d.kind === "question") { if (!askFrozen[k]) { const s = askState(k, d); s.at = Number(go.dataset.ansGo); drawAsk(k, true); } return; }
  if (!d.answerable) return;
  const opt = e.target.closest("[data-ans-opt]");
  if (opt && d.kind === "permission") { const n = Number(opt.dataset.ansOpt); sendAnswer(k, { option: n }, { option: n }); return; }
  const mo = e.target.closest("[data-ans-menu]");
  if (mo && d.kind === "menu") { const i = Number(mo.dataset.ansMenu); sendAnswer(k, { menu: i }, { menu: i }); return; }
  const row = e.target.closest("[data-ans-q]");
  if (row && d.kind === "question") {
    const s = askState(k, d), i = Number(row.dataset.ansQ), j = Number(row.dataset.ansJ), q = d.questions[i];
    if (instant(d)) { sendAnswer(k, { answers: [{ pick: [j] }] }, { q: i, j }); return; }
    if (q.multiSelect) { if (s.picks[i].has(j)) s.picks[i].delete(j); else s.picks[i].add(j); }
    else { s.picks[i] = new Set([j]); s.other[i] = ""; if (stepped(d)) s.at = i + 1; } // a pick moves on to the next question
    s.msg = ""; drawAsk(k, true);
    return;
  }
  const drop = e.target.closest("[data-ans-dismiss]");
  if (drop && d.kind === "question") { sendAnswer(k, { dismiss: true }, "dismiss"); return; }
  const send = e.target.closest("[data-ans-send]");
  if (send && d.kind === "question") { const s = askState(k, d); if (complete(d, s)) sendAnswer(k, { answers: answersFrom(d, s) }, "send"); }
});

document.addEventListener("input", (e) => {
  const inp = e.target.closest?.("[data-ans-other]"); if (!inp) return;
  const k = inp.closest("[data-pane]").dataset.pane, d = rec(k).dialog; if (!d || d.kind !== "question") return;
  const s = askState(k, d), i = Number(inp.dataset.ansOther);
  s.other[i] = inp.value;
  if (inp.value.trim()) s.picks[i] = new Set();
  // Redraw only the parts that change, keeping the caret in the field.
  const card = inp.closest(".ask");
  card.querySelectorAll(`[data-ans-q="${i}"]`).forEach((b) => b.classList.remove("on"));
  const tmp = document.createElement("div"); tmp.innerHTML = questionHtml(k, d, s);
  for (const sel of [".ask-foot", ".ask-steps", ".ask-rev"]) { const now = tmp.querySelector(sel); if (now) card.querySelector(sel)?.replaceWith(now); }
});

document.addEventListener("keydown", (e) => {
  const inp = e.target.closest?.("[data-ans-other]");
  if (!inp || e.key !== "Enter" || e.isComposing) return;
  e.preventDefault();
  const k = inp.closest("[data-pane]").dataset.pane, d = rec(k).dialog; if (!d || !d.answerable) return;
  const s = askState(k, d);
  if (stepped(d)) { if (!askFrozen[k]) { s.at = Number(inp.dataset.ansOther) + 1; drawAsk(k, true); } return; } // Return is Next
  if (instant(d) && complete(d, s)) sendAnswer(k, { answers: answersFrom(d, s) }, "send");
});
