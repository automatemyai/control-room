"use strict";
// Workflows (SPEC "Workflows"), the add-on's page half, both doors: one thin strip per open run, atop the agents (under
// the flush tracker on the Mac, under the Flush strip on the phone). Main derives every word (lib.js stripOf) and the
// snapshot carries them as `workflows`; this file only draws. A strip is not a button: Control Room drives no step.

let wfCss = document.createElement("link");
wfCss.rel = "stylesheet";
wfCss.href = (location.protocol === "file:" ? "../addons/" : "/addons/") + "workflows/workflows.css";
document.head.appendChild(wfCss);

let wfRows = [];   // snapshot.workflows
let wfDrawn = "";  // the markup as last drawn

// The strips' own box, made once: after the flush tracker (the Mac) or the Flush strip (the phone).
function wfBox() {
  let el = document.getElementById("wf");
  if (el) return el;
  const after = document.getElementById(window.CR_PHONE ? "pflush" : "flush");
  if (!after || !after.parentNode) return null;
  el = document.createElement("div");
  el.id = "wf"; el.className = "wf"; el.hidden = true;
  after.parentNode.insertBefore(el, after.nextSibling);
  return el;
}

// The Mac's tooltip: who leads, who helps, and what it waits on the user for.
function wfTip(w) {
  return [w.lead ? `Lead: ${w.lead}` : "", w.helpers && w.helpers.length ? `Helpers: ${w.helpers.join(", ")}` : "",
    w.needs && w.what ? `Needs you: ${w.what}` : ""].filter(Boolean).join("\n");
}

function wfStripHtml(w) {
  const segs = String(w.segs || "").replace(/[^dsctb]/g, "").split("").map((c) => `<span class="wf-seg wf-${c}"></span>`).join("");
  const side = w.needs ? `<span class="wf-needs">Needs you</span>` : w.count ? `<span class="wf-count">${esc(w.count)}</span>` : "";
  return `<div class="wf-strip${w.stale ? " stale" : ""}${w.needs ? " needs" : ""}" title="${esc(wfTip(w))}">` +
    `<div class="wf-head"><span class="wf-name">${esc(w.name)}</span>${side}</div>` +
    (w.line || (w.needs && w.count) ? `<div class="wf-line"><span class="wf-step">${esc(w.line)}</span>${w.needs && w.count ? `<span class="wf-count">${esc(w.count)}</span>` : ""}</div>` : "") +
    (segs && !w.stale ? `<div class="wf-bar" aria-hidden="true">${segs}</div>` : "") + `</div>`;
}

function wfDraw() {
  const el = wfBox();
  if (!el) return;
  const html = wfRows.map(wfStripHtml).join("");
  if (html === wfDrawn) return;
  wfDrawn = html; el.innerHTML = html; el.hidden = !html;
}

// app.js takeState, every push.
function workflowsTake(s) {
  wfRows = Array.isArray(s && s.workflows) ? s.workflows.filter((w) => w && typeof w === "object") : [];
  wfDraw();
}

(window.crAddonReady = window.crAddonReady || {}).workflows = workflowsTake;
