"use strict";
// Connectors (SPEC § Connectors, ruled 2026-11-13 10:02 AM CST): a lane that came up missing its tools. Both doors.
// The row gets an amber "Tools missing" chip; the chat gets one card ("D came up without Supabase, Vercel.") with
// Reconnect, gone the moment every server reads up. States come from main (connectors.js, Claude Code's own logs);
// Reconnect is the user's click only and main drives /mcp by keys (mcpdrive.js). "Reconnected" shows only when the log says up.

const connRun = {}; // key -> { busy, note, at } for the user's last Reconnect click
const connDrawn = {};
const CONN_DONE_MS = 8000; // how long "Reconnected" stays after the last missing server reads up

const connOf = (k) => (rec(k).connectors || null);
const connMissing = (k) => { const c = connOf(k); return c && Array.isArray(c.missing) ? c.missing : []; };

function connChipHtml(k) {
  const miss = connMissing(k);
  if (!miss.length) return "";
  return `<span class="waitchip amber connchip" title="${esc(CRConnectors.missingText(shortName(k), connOf(k)))}"><span class="wc-long">Tools missing</span><span class="wc-short" aria-hidden="true">⚠ Tools</span></span>`;
}

function connHtml(k) {
  const miss = connMissing(k), run = connRun[k] || {};
  if (!miss.length) {
    if (run.done && Date.now() - run.at < CONN_DONE_MS) {
      return `<div class="ask conn"><div class="ask-head"><span class="ask-title"><b>${esc(shortName(k))}</b> Reconnected</span></div></div>`;
    }
    return "";
  }
  const text = CRConnectors.missingText(shortName(k), connOf(k));
  const note = run.busy ? "Reconnecting…" : run.note || "";
  return `<div class="ask conn"><div class="ask-head"><span class="ask-dot" aria-hidden="true"></span><span class="ask-title">${esc(text)}</span></div>
    ${note ? `<div class="ask-desc">${esc(note)}</div>` : ""}
    <div class="ask-acts"><button class="btn primary" data-conn-go="${esc(k)}"${run.busy ? " disabled" : ""}>Reconnect</button></div></div>`;
}

function drawConn(k) {
  if (connSheetKey === k) drawConnSheet();
  const el = document.querySelector(`[data-conn="${CSS.escape(k)}"]`);
  if (!el) return;
  const html = connHtml(k);
  if (connDrawn[k] === html) return;
  connDrawn[k] = html;
  el.innerHTML = html;
}

// What main said back → the card's line. A server still down after the click says so with its code.
function connNote(r) {
  if (!r || r.ok === false) return (r && r.error) || "Reconnect failed.";
  const bad = (r.failed || []).map((f) => `${f.name}: ${f.note}`);
  return bad.length ? bad.join(" · ") : "";
}

async function reconnectTools(k, only) {
  if ((connRun[k] || {}).busy) return;
  connRun[k] = { busy: true, at: Date.now(), only: only || null };
  drawConn(k);
  let r;
  try { r = await window.cr.reconnectTools(k, only); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
  connRun[k] = { busy: false, note: connNote(r), done: !!(r && r.ok !== false && !(r.failed || []).length), at: Date.now() };
  drawConn(k);
  if (connRun[k].done) setTimeout(() => drawConn(k), CONN_DONE_MS + 50);
}

// The Connectors sheet (SPEC § "/mcp in Control Room"; both doors): /mcp sent from the composer opens it for that lane.
// One row per server of the lane's process — ✔ up · ⏳ trying · ⚠ down (code, Central time) — and Reconnect on a down
// or up row. Servers that need sign-in write no log, so they are not here; sign-in stays in the terminal.
let connSheetKey = null;
const CONN_MARK = { up: ["✔", "Connected"], trying: ["⏳", "Trying"], down: ["⚠", "Down"] };

function connSheetHtml(k) {
  const c = connOf(k), run = connRun[k] || {};
  const rows = c && Array.isArray(c.servers) ? c.servers : [];
  const body = !rows.length
    ? `<div class="cs-empty">No connector log for ${esc(shortName(k))} yet — it is new, or logs nothing.</div>`
    : rows.map((s) => {
      const [mark, word] = CONN_MARK[s.state] || ["·", "No answer yet"];
      const detail = [word, s.state === "down" && s.code ? s.code : "", s.at ? centralTime(s.at) : ""].filter(Boolean).join(" · ");
      const can = s.state === "up" || s.state === "down";
      const mine = run.busy && (!run.only || run.only.includes(s.server));
      return `<div class="cs-row ${esc(s.state || "none")}"><span class="cs-mark" aria-hidden="true">${mark}</span>
        <span class="cs-name">${esc(s.name || CRConnectors.displayName(s.server))}<span class="cs-detail">${esc(detail)}</span></span>
        ${can ? `<button class="btn" data-conn-one="${esc(s.server)}"${run.busy ? " disabled" : ""}>${mine ? "Reconnecting…" : "Reconnect"}</button>` : ""}</div>`;
    }).join("");
  const note = !run.busy && run.note && Date.now() - run.at < 60000 ? `<div class="cs-note">${esc(run.note)}</div>` : "";
  return `<div class="cs-veil" data-conn-close></div><div class="cs-sheet" role="dialog" aria-modal="true" aria-label="Connectors">
    <div class="cs-head"><span class="cs-title"><b>${esc(shortName(k))}</b> Connectors</span><button class="btn" data-conn-close>Done</button></div>
    <div class="cs-list">${body}</div>${note}</div>`;
}

function drawConnSheet() {
  const el = document.getElementById("conn-sheet");
  if (!el || !connSheetKey) return;
  const html = connSheetHtml(connSheetKey);
  if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; }
}

function openConnSheet(k) {
  let el = document.getElementById("conn-sheet");
  if (!el) { el = document.createElement("div"); el.id = "conn-sheet"; document.body.appendChild(el); }
  connSheetKey = k; el.dataset.html = ""; el.hidden = false;
  drawConnSheet();
}

function closeConnSheet() {
  const el = document.getElementById("conn-sheet");
  connSheetKey = null;
  if (el) { el.hidden = true; el.innerHTML = ""; el.dataset.html = ""; }
}

document.addEventListener("click", (e) => {
  const one = e.target.closest?.("[data-conn-one]"), go = e.target.closest?.("[data-conn-go]"), close = e.target.closest?.("[data-conn-close]");
  if (!one && !go && !close) return;
  e.preventDefault(); e.stopPropagation();
  if (close) closeConnSheet();
  else if (one && connSheetKey) reconnectTools(connSheetKey, [one.dataset.connOne]);
  else if (go) reconnectTools(go.dataset.connGo);
}, true);

document.addEventListener("keydown", (e) => {
  if (connSheetKey && e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); closeConnSheet(); }
}, true);
