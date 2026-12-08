"use strict";
// Shared dev servers (SPEC "Dev servers"), both doors. The Mac: one "Dev servers" area at the rail's bottom (#devsrv,
// above the footer), one line per project: dot · name · words · Start or Stop · Open (running only). The phone: a
// "Dev servers" page in Settings › Your Mac, Open only, to this Mac's address (the page's own host: the phone reaches
// the Mac there). snapshot.devServers: [{ id, name, port, phase, running, ours, words }] | null (none configured).
// Renderer scripts share one global scope: every name here starts with dsv.

let dsvRows = null;     // snapshot.devServers
const dsvErr = {};      // id → the last refused click's line, until the next push that changes its phase
const dsvBusy = {};     // id → true while a click waits on main
let dsvDrawn = "";

const dsvTone = (r) => (r.phase === "starting" || r.phase === "stopping" || r.phase === "waiting" ? "amber"
  : r.running ? "green" : "grey");
const dsvPhoneUrl = (port) => `http://${location.hostname}:${port}`;

function dsvRowHtml(r) {
  const busy = !!dsvBusy[r.id] || r.phase === "starting" || r.phase === "stopping" || r.phase === "waiting";
  const act = r.running
    ? `<button type="button" class="btn dsv-b" data-dsv-stop="${esc(r.id)}"${busy ? " disabled" : ""}>Stop</button>`
    : `<button type="button" class="btn dsv-b" data-dsv-start="${esc(r.id)}"${busy ? " disabled" : ""}>Start</button>`;
  const open = r.running && r.phase === "running" ? `<button type="button" class="btn dsv-b" data-dsv-open="${esc(r.id)}" title="Opens on the laptop when it is here, else on this Mac">Open</button>` : "";
  const err = dsvErr[r.id] ? `<div class="dsv-err" role="alert">${esc(dsvErr[r.id])}</div>` : "";
  return `<div class="dsv-row" data-dsv="${esc(r.id)}"><span class="dsv-dot" data-tone="${dsvTone(r)}" aria-hidden="true"></span>` +
    `<span class="dsv-t"><b>${esc(r.name)}</b><span class="dsv-w">${esc(r.words)}</span></span>${act}${open}${err}</div>`;
}

function dsvHtml(rows) {
  if (!Array.isArray(rows) || !rows.length) return "";
  return rows.map(dsvRowHtml).join(""); // no heading: the row speaks for itself (12-07)
}

function dsvDraw() {
  const el = document.getElementById("devsrv");
  if (!el) return;
  const html = dsvHtml(dsvRows);
  if (html === dsvDrawn) return;
  dsvDrawn = html;
  el.innerHTML = html;
  el.hidden = !html;
}

// app.js takeState.
function devsrvTake(s) {
  const next = (s && s.devServers) || null;
  if (Array.isArray(next) && Array.isArray(dsvRows)) for (const r of next) {
    const was = dsvRows.find((x) => x.id === r.id);
    if (was && was.phase !== r.phase && !dsvBusy[r.id]) delete dsvErr[r.id];
  }
  dsvRows = next;
  if (!window.CR_PHONE) dsvDraw();
}

async function dsvCall(id, fn) {
  dsvBusy[id] = true; delete dsvErr[id]; dsvDrawn = ""; dsvDraw();
  try {
    const r = await fn(id);
    if (r && r.ok === false) dsvErr[id] = r.line || r.error || "It didn't work.";
  } catch (e) { dsvErr[id] = String((e && e.message) || e); }
  delete dsvBusy[id]; dsvDrawn = ""; dsvDraw();
}

if (!window.CR_PHONE) document.addEventListener("click", (e) => {
  const t = e.target.closest && e.target.closest("[data-dsv-start],[data-dsv-stop],[data-dsv-open]");
  if (!t || t.disabled) return;
  e.preventDefault(); e.stopPropagation();
  if (t.dataset.dsvStart) dsvCall(t.dataset.dsvStart, (id) => window.cr.devStart(id));
  else if (t.dataset.dsvStop) dsvCall(t.dataset.dsvStop, (id) => window.cr.devStop(id));
  else dsvCall(t.dataset.dsvOpen, (id) => window.cr.devOpen(id));
});

// The phone's page: Open only (no Start or Stop away from the Mac), a plain link the phone's browser opens.
function dsvPhoneHtml(rows) {
  if (!Array.isArray(rows) || !rows.length) return "";
  return rows.map((r) => `<div class="sm-row dsv-prow"><span class="sm-l"><span class="dsv-dot" data-tone="${dsvTone(r)}" aria-hidden="true"></span>` +
    `${esc(r.name)}<span class="dsv-w">${esc(r.words)}</span></span>` +
    (r.running && r.phase === "running" ? `<a class="btn dsv-b" href="${esc(dsvPhoneUrl(r.port))}" target="_blank" rel="noopener">Open</a>` : "") +
    `</div>`).join("") + `<div class="sm-note">Start and Stop are on the Mac.</div>`;
}

if (typeof settingsSection === "function") settingsSection({
  id: "devservers", label: "Dev servers",
  value: () => { const n = Array.isArray(dsvRows) ? dsvRows.filter((r) => r.running).length : 0; return n ? `${n} running` : "Stopped"; },
  html: () => (window.CR_PHONE ? dsvPhoneHtml(dsvRows) : ""),
});

if (typeof module === "object" && module.exports) module.exports = { dsvHtml, dsvPhoneHtml, dsvTone };
