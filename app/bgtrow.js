"use strict";
// Background-task bar (his yes 6:34 PM CST 12-04, "All of it"; boxed in mockup v3, his yes 7:26 AM CST 12-05; SPEC §
// Background tasks › Row above the composer). Both doors: while a lane runs any background task, one rounded box just
// above the composer — "3 in background  Newest: <newest task's description> · 16m  ›". A tap opens the list: each task's description
// and how long it has run. Tasks are counted as the row pill counts them (CRActivity.tasksOf). Renderer scripts share
// one global scope: every name here starts with bgt.

const bgtDrawn = {};
const bgtTasksOf = (k) => CRActivity.tasksOf(rec(k), typeof bvForChat === "function" ? bvForChat(k) : []);
const bgtTick = (since) => (since ? `<span class="tick" data-since="${since}" data-fmt="step">${esc(CRState.stepAge(Date.now() - since))}</span>` : "");

function bgtHtml(k) {
  const row = CRActivity.taskRow(bgtTasksOf(k));
  if (!row) return "";
  return `<button type="button" class="bgt-row" data-bgt-open="${esc(k)}" title="Show background tasks">` +
    `<span class="spin" aria-hidden="true"></span><b class="bgt-n">${esc(row.words)}</b>` +
    `<span class="bgt-d">Newest: ${esc(row.description)}${row.since ? ` · ${bgtTick(row.since)}` : ""}</span>` +
    `<span class="bgt-go" aria-hidden="true">›</span></button>`;
}

// The tick rewrites its own text every second; compare without it so the row is not rebuilt each push.
const bgtKey = (html) => html.replace(/(data-fmt="step">)[^<]*/g, "$1");

function drawBgt(k) {
  if (bgtSheetKey === k) bgtDrawSheet();
  const el = document.querySelector(`[data-bgt="${CSS.escape(k)}"]`);
  if (!el) return;
  const html = bgtHtml(k), key = bgtKey(html);
  if (bgtDrawn[k] === key && el.dataset.drawn) return;
  bgtDrawn[k] = key; el.dataset.drawn = "1";
  el.innerHTML = html;
}

// The list: the Connectors sheet's look (connectors.js), its own element.
let bgtSheetKey = null;

function bgtSheetHtml(k) {
  const tasks = bgtTasksOf(k);
  const body = !tasks.length ? `<div class="cs-empty">No background tasks running.</div>`
    : tasks.slice().reverse().map((t) => `<div class="cs-row"><span class="cs-mark" aria-hidden="true"><span class="spin"></span></span>
        <span class="cs-name">${esc(t.description || "Background task")}<span class="cs-detail">${t.since ? `Running ${bgtTick(t.since)}` : "Started before Control Room saw it"}</span></span></div>`).join("");
  return `<div class="cs-veil" data-bgt-close></div><div class="cs-sheet" role="dialog" aria-modal="true" aria-label="Background tasks">
    <div class="cs-head"><span class="cs-title"><b>${esc(shortName(k))}</b> Background tasks</span><button class="btn" data-bgt-close>Done</button></div>
    <div class="cs-list">${body}</div></div>`;
}

function bgtDrawSheet() {
  const el = document.getElementById("bgt-sheet");
  if (!el || !bgtSheetKey) return;
  const html = bgtSheetHtml(bgtSheetKey), key = bgtKey(html);
  if (el.dataset.key !== key) { el.dataset.key = key; el.innerHTML = html; }
}

function bgtOpen(k) {
  let el = document.getElementById("bgt-sheet");
  if (!el) { el = document.createElement("div"); el.id = "bgt-sheet"; document.body.appendChild(el); }
  bgtSheetKey = k; el.dataset.key = ""; el.hidden = false;
  bgtDrawSheet();
}

function bgtClose() {
  const el = document.getElementById("bgt-sheet");
  bgtSheetKey = null;
  if (el) { el.hidden = true; el.innerHTML = ""; el.dataset.key = ""; }
}

document.addEventListener("click", (e) => {
  const open = e.target.closest?.("[data-bgt-open]"), close = e.target.closest?.("[data-bgt-close]");
  if (!open && !close) return;
  e.preventDefault(); e.stopPropagation();
  if (close) bgtClose(); else bgtOpen(open.dataset.bgtOpen);
}, true);

document.addEventListener("keydown", (e) => {
  if (bgtSheetKey && e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); bgtClose(); }
}, true);
