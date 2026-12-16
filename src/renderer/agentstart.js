"use strict";
// The Start card (SPEC § Start button): an agent that is not running and has a folder in the roster gets one card in
// its chat. Start is the user's click only; main starts claude in its tmux window (main/agentstart.js) and says back
// the phase. Claude Code's "trust this folder?" shows here as a question; only the user's "Yes, trust it" answers it.
// The phone shows the card without buttons: starting is the Mac's (the app window only).

const startRun = {}; // key -> { busy, error } for the user's last click
const startDrawn = {};

function startCardHtml(k) {
  const r = rec(k), s = r && r.start;
  const name = esc(shortName(k)), run = startRun[k] || {};
  const card = (title, desc, acts) => `<div class="ask start-card"><div class="ask-head"><span class="ask-dot" aria-hidden="true"></span><span class="ask-title">${title}</span></div>
    ${desc ? `<div class="ask-desc">${desc}</div>` : ""}${acts ? `<div class="ask-acts">${acts}</div>` : ""}</div>`;
  // Coming up (SPEC § Background restarter › Coming up): the restarter is starting it, or it is picking up after a
  // restart: its words and a spinner, no Start (both doors). One that took too long: its words, and Retry (the Mac's
  // Start) where it has a folder. Shown while running too, until it is up.
  const c = r && r.coming;
  if (c && c.kind === "failed") {
    const busy = (s && s.phase === "starting") || run.busy;
    const err = (s && s.error) || run.error || "";
    return card(esc(c.words), err ? `<div class="start-err">${esc(err)}</div>` : "",
      s && !window.CR_PHONE ? `<button class="btn primary" data-start-go="${esc(k)}"${busy ? " disabled" : ""}>${busy ? "Starting…" : "Retry"}</button>` : "");
  }
  if (c) return `<div class="ask start-card start-coming" role="status"><div class="ask-head"><span class="spin" aria-hidden="true"></span><span class="ask-title"><b>${name}</b> · ${esc(c.words)}</span></div></div>`;
  if (!s || r.running) return "";
  if (window.CR_PHONE) return card(`<b>${name}</b> isn't running`, "Start it from the Mac.", "");
  const err = s.error || run.error || "";
  const errLine = err ? `<div class="start-err">${esc(err)}</div>` : "";
  if (s.phase === "trust" || s.phase === "trusting") {
    const busy = s.phase === "trusting" || run.busy;
    return card(`Claude Code asks whether to trust <b>${esc(s.folder)}</b>`, errLine,
      `<button class="btn primary" data-start-trust="${esc(k)}"${busy ? " disabled" : ""}>${busy ? "Trusting…" : "Yes, trust it"}</button>`);
  }
  const busy = s.phase === "starting" || run.busy;
  return card(`<b>${name}</b> isn't running`, `Its folder: <span class="mono">${esc(s.folder)}</span>${errLine}`,
    `<button class="btn primary" data-start-go="${esc(k)}"${busy ? " disabled" : ""}>${busy ? "Starting…" : "Start"}</button>`);
}

function drawStart(k) {
  const el = document.querySelector(`[data-start="${CSS.escape(k)}"]`);
  if (!el) return;
  const html = startCardHtml(k);
  if (startDrawn[k] === html) return;
  startDrawn[k] = html;
  el.innerHTML = html;
}

async function startClick(k, trust) {
  if ((startRun[k] || {}).busy) return;
  startRun[k] = { busy: true };
  drawStart(k);
  let r;
  try { r = await (trust ? window.cr.agentTrust(k) : window.cr.agentStart(k)); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
  // main's own refusals land in its state (rec(k).start.error); a thrown call has only this line.
  startRun[k] = { busy: false, error: r && r.ok === false && !(rec(k).start || {}).error ? r.error || "It didn't start." : "" };
  drawStart(k);
}

document.addEventListener("click", (e) => {
  const go = e.target.closest?.("[data-start-go]"), yes = e.target.closest?.("[data-start-trust]");
  if (!go && !yes) return;
  e.preventDefault(); e.stopPropagation();
  if (window.CR_PHONE) return;
  if (go) startClick(go.dataset.startGo, false);
  else startClick(yes.dataset.startTrust, true);
}, true);
