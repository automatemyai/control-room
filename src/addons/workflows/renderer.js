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

// The one run-strip layout (lib/ui.js runStrip), shared with the flush tracker.
function wfStripHtml(w) {
  return CRUi.runStrip({ name: w.name, pos: w.pos, line: w.line, needs: w.needs, stale: w.stale, segs: w.segs, stepFor: w.stepFor, total: w.total, wait: w.wait, tip: wfTip(w), cls: "wf-strip" }, esc);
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
  // Another Mac in view (the link add-on): this Mac's runs step aside with its agents; that Mac's strips are the link add-on's (lkStrips).
  wfRows = typeof linkView !== "undefined" && linkView ? [] : Array.isArray(s && s.workflows) ? s.workflows.filter((w) => w && typeof w === "object") : [];
  wfDraw();
}

(window.crAddonReady = window.crAddonReady || {}).workflows = workflowsTake;
