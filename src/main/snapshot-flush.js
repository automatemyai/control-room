"use strict";
// Dev snapshot of the flush view (CR_SNAPSHOT_FLUSH=1 with CR_SNAPSHOT): a fake derived view injected into the
// renderer only (main, tmux and git never see it, nothing is clicked or sent): the grouped sidebar with A
// waiting on the commit and its composer's friction, a mid-slide frame, A signed off, the broadcast friction,
// the done tracker, and the sidebar back to normal.

async function runFlushSteps({ win, wait, shot, errors }) {
  const js = (code) => win.webContents.executeJavaScript(code + "; true");
  const step = async (name, code, ms) => {
    try { await js(code); await wait(ms); await shot(name); } catch (e) { errors.push(name + ": " + e.message); }
  };
  await step("flush-before.png", `closeBc(); closeMenu(); (${fakeFlush})(null); openHere("A")`, 600);
  await step("flush-flip.png", `(${fakeFlush})("waiting")`, 220);
  await wait(900);
  await step("flush-grouped.png", `(() => { const ta = taOf("A"); ta.value = "Can you also check the vendor directory sync?"; ta.dispatchEvent(new Event("input", { bubbles: true })); })()`, 500);
  await step("flush-signed.png", `(${fakeFlush})("signed")`, 1200);
  await step("flush-broadcast.png", `openBc(); document.querySelector('[data-bc-pick="tidy"]')?.click()`, 900);
  await step("flush-done.png", `closeBc(); (${fakeFlush})("done")`, 1700);
  await step("flush-after.png", "", 6500);
}

// Runs inside the renderer (stringified). which: null (no flush) | "waiting" | "signed" | "done".
function fakeFlush(which) {
  /* global takeState:writable, flush:writable, renderRail, refreshPanes, afterFlushState */
  const now = Date.now();
  const L = (group, stage, tone, extra) => ({ group, stage, tone, ...extra });
  const views = {
    waiting: { n: 1200, phase: "running", step: 0, label: "Getting ready", count: "4 of 4", startedAt: now - 300000, stepFor: "5m", total: "5m", lanes: {
      Integrator: L("flush", "Running the flush", "go"), A: L("flush", "Waiting on commit", "lock"), B: L("flush", "Waiting on commit", "lock"),
      C: L("flush", "Needs you", "needs"), E: L("flush", "Getting ready", "go"),
      D: L("notes", "Compacting", "spin"), G: L("notes", "Writing notes", "go"), F: L("free", null, null), Researcher: L("free", null, null) } },
    signed: { n: 1200, phase: "running", step: 6, label: "Clearing lanes", count: "2 of 4", startedAt: now - 1200000, stepFor: "3m", total: "20m", lanes: {
      Integrator: L("flush", "Running the flush", "go"), A: L("flush", "Signed off", "lock"), B: L("flush", "Cleared", "done"),
      C: L("flush", "Compacting", "spin"), E: L("flush", "Compacted", "done"), D: L("free", null, null), G: L("free", null, null) } },
  };
  views.done = { ...views.signed, stepFor: "", total: "", phase: "done", step: 8, label: "Done", count: "", doneAt: now,
    summary: { ms: 1380000, pushes: 2, compacted: 9, cleared: 8, text: "23 min · 2 pushes · 8 cleared · 1 compacted" },
    lanes: { Integrator: L("flush", "Compacted", "done"), A: L("flush", "Compacted", "done"), B: L("flush", "Cleared", "done"), C: L("flush", "Compacted", "done"), E: L("flush", "Compacted", "done") } };
  const fake = which ? views[which] : null;
  const orig = takeState.orig || takeState;
  takeState = (s) => { orig(s); flush = fake; };
  takeState.orig = orig;
  flush = fake;
  renderRail(); refreshPanes();
}

module.exports = { runFlushSteps, fakeFlush };
