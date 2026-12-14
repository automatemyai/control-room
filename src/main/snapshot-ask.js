"use strict";
// Dev snapshot of the prompt card (CR_SNAPSHOT_ASK=1 with CR_SNAPSHOT and one lane in CR_SNAPSHOT_OPEN): fake dialogs
// built from the test fixtures (main's own parser and cardFor), drawn in the page only. Nothing is clicked that answers
// or sends: window.cr.answer and window.cr.send are replaced by refusing stubs for the whole run, and the frozen
// "Sending…" state is drawn directly. Shoots light and dark at a 700 px and a 300 px pane, then phone width.

const fs = require("fs");
const path = require("path");
const { parseDialog, cardFor } = require("../lib/dialog");

const FIX = path.join(__dirname, "../../test/fixtures");
const card = (name) => cardFor(parseDialog(fs.readFileSync(path.join(FIX, name + ".txt"), "utf8")));

async function runAskSteps({ win, wait, shot, errors, k }) {
  const { nativeTheme } = require("electron");
  const js = (code) => win.webContents.executeJavaScript(code);
  const K = JSON.stringify(k);
  const D = { tip: card("permission-bash-tip"), cut: card("permission-bash-cut"), write: card("permission-write"), warn: card("permission-bash-more-lines"), unknown: { kind: "unknown", fp: "", answerable: false } };
  const Q = { kind: "question", fp: "Q", answerable: true, questions: [{ question: "Which owner statement goes out first?", header: "Order", multiSelect: false,
    options: [{ label: "KP Estates", description: "Paid today" }, { label: "Main Street LLC", description: "Waiting on one bill" }] }] };
  // Several questions: one at a time (card.js askStepsHtml). Its clicks are the page's own; none answers (Send is never clicked).
  const opts = (...l) => l.map((label) => ({ label, description: "" }));
  const Q4 = { kind: "question", fp: "Q4", answerable: true, questions: [
    { question: "Which houses should the first round of the door code text cover?", header: "Scope", multiSelect: false, options: [{ label: "All houses", description: "Every managed house at once" }, { label: "Long term only", description: "Only the long term rentals" }] },
    { question: "When should the text go out before a visit?", header: "Timing", multiSelect: false, options: [{ label: "Day before", description: "5 PM the day before" }, { label: "Morning of", description: "7 AM the same day" }, { label: "Both", description: "" }, { label: "An hour ahead", description: "" }] },
    { question: "Which extras go in the text?", header: "Extras", multiSelect: true, options: opts("Map link", "Photo of the door", "Gate code") },
    { question: "What should happen when a house has no code on file?", header: "Fallback", multiSelect: false, options: opts("Skip", "Ask office") }] };
  const heights = {};
  const tall = async (name) => { heights[name] = await js(`(() => { const a = document.querySelector(".ask"), s = a.querySelector(".ask-stack"); return [Math.round(a.getBoundingClientRect().height), s.scrollHeight > s.clientHeight + 1 ? "scrolls" : "fits", a.classList.contains("ask-tight") ? "tight" : "stacked"]; })()`); };
  const steps = async (tag, snap) => {
    await show(Q4); await wait(300); await tall(tag + " 1"); await snap(`ask-steps-1-${tag}.png`);
    await js(`document.querySelector(".ask-pane.cur .opt").click(); true`); await wait(200); await tall(tag + " 2"); await snap(`ask-steps-2-${tag}.png`);
    await js(`document.querySelector(".ask-pane.cur .opt").click(); document.querySelector(".ask-pane.cur .opt").click(); true`); await wait(200); await tall(tag + " 3"); await snap(`ask-steps-3-${tag}.png`);
    await js(`document.querySelector('[data-ans-go="4"]').click(); true`); await wait(200); await tall(tag + " review"); await snap(`ask-steps-review-${tag}.png`);
  };
  try {
    await js(`(${setup})(${K}); true`);
  } catch (e) { errors.push("ask setup: " + e.message); return; }
  const show = (d, extra = "") => js(`(${fake})(${K}, ${JSON.stringify(d)}); ${extra}; true`);
  const width = (px) => js(`(${paneWidth})(${px}); true`);
  for (const mode of ["light", "dark"]) {
    nativeTheme.themeSource = mode; await wait(500);
    for (const px of [700, 300]) {
      try {
        await width(px);
        await show(D.tip); await wait(400); await shot(`ask-perm-${px}-${mode}.png`);
        if (px === 700) {
          await show(D.tip, `document.querySelector("[data-ask-all]")?.click()`); await wait(300); await shot(`ask-perm-showall-${mode}.png`);
          await show(D.tip, `document.querySelector(".ask-more")?.setAttribute("open", "")`); await wait(300); await shot(`ask-perm-more-${mode}.png`);
          await show(D.tip, `(${frozen})(${K})`); await wait(300); await shot(`ask-perm-sending-${mode}.png`);
          await show(D.write); await wait(300); await shot(`ask-write-${mode}.png`);
          await show(Q); await wait(300); await shot(`ask-question-${mode}.png`);
          await show(D.unknown); await wait(300); await shot(`ask-unknown-${mode}.png`);
        }
        await show(D.cut); await wait(400); await shot(`ask-cut-${px}-${mode}.png`);
        await show({ ...D.warn, blockAt: Date.now() + 102000 }); await wait(400); await shot(`ask-warn-${px}-${mode}.png`);
        await steps(`${px}-${mode}`, shot);
        await show(null, `(${afterNote})(${K})`); await wait(400); await shot(`ask-standin-sendafter-${px}-${mode}.png`);
      } catch (e) { errors.push(`ask ${mode} ${px}: ` + e.message); }
    }
  }
  try {
    // Phone width without resizing (a hidden window stops repainting after a resize, snapshot-account.js): the phone's
    // stylesheets added, the pane drawn into a 390×844 box at the top left, only that box captured. An approximation:
    // the phone page itself is not served in a snapshot.
    nativeTheme.themeSource = "light";
    await width(0);
    await js(`for (const h of ["../phone/phone.css", "../phone/extras.css"]) { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = h; document.head.appendChild(l); }
      document.body.classList.add("phone"); document.body.dataset.pv = "chat"; window.CR_PHONE = true;
      Object.assign(document.querySelector(".stage").style, { position: "fixed", inset: "auto", left: "0", top: "0", width: "390px", height: "844px", zIndex: 50 }); true`);
    const box = async (name) => { fs.writeFileSync(path.join(process.env.CR_SNAPSHOT, name), (await win.webContents.capturePage({ x: 0, y: 0, width: 390, height: 844 })).toPNG()); await require("./snapshot-audit").record(win.webContents, process.env.CR_SNAPSHOT, name); };
    await show(D.tip); await wait(1200); await box("ask-phone-perm-light.png");
    await show(D.cut); await wait(600); await box("ask-phone-cut-light.png");
    await show({ ...D.warn, blockAt: Date.now() + 102000 }); await wait(600); await box("ask-phone-warn-light.png");
    nativeTheme.themeSource = "dark"; await wait(500);
    await show(D.tip); await wait(600); await box("ask-phone-perm-dark.png");
    await show(null, `(${afterNote})(${K})`); await wait(600); await box("ask-phone-standin-dark.png");
    await steps("phone-dark", box);
    nativeTheme.themeSource = "light"; await wait(500);
    await steps("phone-light", box);
  } catch (e) { errors.push("ask phone: " + e.message); }
  fs.writeFileSync(path.join(process.env.CR_SNAPSHOT, "ask-steps-heights.json"), JSON.stringify(heights, null, 1));
}

// Runs inside the renderer (stringified): the fake lane record survives state pushes; nothing can answer or send.
function setup(k) {
  /* global takeState:writable, agents, openHere, window */
  window.cr.answer = async () => ({ ok: false, error: "snapshot" });
  window.cr.send = async () => ({ ok: false, error: "snapshot" });
  window.__askFake = { k, rec: null };
  const take = takeState;
  takeState = function (s) { take(s); const f = window.__askFake; if (f.rec) agents[f.k] = { ...agents[f.k], ...f.rec }; };
  openHere(k);
}

function fake(k, d) {
  /* global agents, askFrozen, asks, askDrawn, drawAsk, refreshComposerLabels, held, draft, syncComposer, renderLog */
  delete askFrozen[k]; delete asks[k]; askDrawn[k] = undefined;
  held[k] = []; Object.assign(draft(k), { text: "", msg: "" });
  const ta = document.querySelector(`[data-ta="${CSS.escape(k)}"]`); if (ta) ta.value = "";
  window.__askFake.rec = { status: "needs", needsKind: d && d.kind === "question" ? "question" : "permission", since: Date.now(), dialog: d };
  agents[k] = { ...agents[k], ...window.__askFake.rec };
  renderLog(k); drawAsk(k, true); refreshComposerLabels(k); syncComposer(k);
}

// The frozen "Sending…" card, drawn directly (sendAnswer is never called).
function frozen(k) {
  /* global CRAskFreeze, askFrozen, askState, askHtml, askSlot, rec */
  const d = rec(k).dialog, s = askState(k, d);
  s.busy = true; s.choice = { option: 1 };
  askFrozen[k] = CRAskFreeze.start(d, { option: 1 }, Date.now());
  askSlot(k).innerHTML = askHtml(k);
}

// The stand-in card, a typed draft (Send after) and a held message with its caption.
function afterNote(k) {
  /* global draft, held, syncComposer, renderLog, refreshComposerLabels */
  held[k] = [{ id: "hsnap", text: "Also check the March statement", after: 0, afterPrompt: true, draft: { text: "Also check the March statement", files: [] } }];
  Object.assign(draft(k), { text: "And then the Main Street one", msg: "" });
  const ta = document.querySelector(`[data-ta="${CSS.escape(k)}"]`); if (ta) ta.value = draft(k).text;
  renderLog(k, { forceBottom: true }); syncComposer(k); refreshComposerLabels(k);
}

function paneWidth(px) {
  const p = document.querySelector(".pane");
  if (!p) return;
  if (!px) { p.style.flex = ""; p.style.width = ""; p.style.maxWidth = ""; return; }
  Object.assign(p.style, { flex: "none", width: px + "px", maxWidth: px + "px" });
}

module.exports = { runAskSteps };
