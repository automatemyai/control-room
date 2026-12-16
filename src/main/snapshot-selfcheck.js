"use strict";
// Dev snapshot of the Self-check panel (CR_SNAPSHOT_SELFCHECK=1 with CR_SNAPSHOT): MADE-UP checks only, drawn through
// showSelfCheck(fake), which never asks main and never runs a check. Nothing is clicked but the panel's own folds and
// Details. Shots, light and dark: all passing (folded, then unfolded), one problem (with its Details open), checking;
// then the same at phone width with the phone's class on the page (an approximation of the phone). First the rail banner
// and the panel read only, as the phone opens it.

const MIN = 60000;

function fakeDetails(now, { problem = false, running = false, three = false } = {}) {
  const c = (id, name, reason, result = "pass") => ({ id, name, result, reason });
  const checks = [
    c("version", "Claude Code version", "2.1.285"),
    c("hooks", "Hook wiring", "cr-hook.mjs on all 5 events"),
    c("hooks-listen", "Listening hook wiring", "cr-hook.mjs on all 9 listening events"),
    c("hook-activity", "Hook events from each agent", "11 active agents logged events in 24 h"),
    c("events", "Event shapes", "6915 events OK; 1909 from sub-agents (agent_id)"),
    c("compact", "Compact boundaries", "19 compact_boundary rows parse"),
    c("stophook", "Stop-hook summaries", "314 stop_hook_summary rows parse"),
    c("mode", "Permission-mode rows", "706 rows, all known modes"),
    c("agent-launch", "Sub-agent launches", "11 Agent results parse"),
    c("task-notification", "Sub-agent task notifications", "33 task-notification rows parse"),
    c("peer", "Peer messages", "379 cross-session messages parse (133 in transcripts, 246 at the hook)"),
    c("idle-notice", "Idle notices", "76 idle notices parse"),
    c("session-status", "Session status files", "no running agent has a session file", "unknown"),
  ];
  const signals = problem
    ? c("signals", "Claude Code signals (version 2.1.285)", "Version 2.1.285: plan: no SessionStart; no StopFailure; no SessionEnd · r429: no SessionStart · not seen yet: StopFailure", "fail")
    : c("signals", "Claude Code signals (version 2.1.285)", "4 of 4 mock scenarios, live fields, Integrator self-tests and PermissionDenied wiring OK · not seen yet: StopFailure");
  // Three cards at once, each with its own line (`say`), and the Claude Code card's button under a note.
  if (three) checks.push({ ...c("version-current", "Claude Code up to date", "installed 2.1.350 · newest 2.1.350; 3 agents on an older version: restart when idle", "fail"), act: "restart", say: "3 agents still run a version older than 2.1.350." },
    { ...c("start-caps", "Start files within their caps", "~/project/CLAUDE.md is 41,200 characters, cap 40,000", "fail"), say: "CLAUDE.md is 41,200 characters, cap 40,000." },
    { ...c("tools", "Tools up to date", "git 2.51.0 → 2.52.0; tmux 3.5a → 3.6 (Homebrew's list is from today). To update: brew update, then brew upgrade git tmux", "fail"), say: "Behind: git 2.51.0 → 2.52.0, tmux 3.5a → 3.6." });
  return { running: false, signalsRunning: running, due: now + 3 * 24 * 60 * MIN, signalsAt: now - 6 * MIN,
    result: { runId: now - 6 * MIN, at: now - 6 * MIN, version: "2.1.285", trigger: "launch", checks }, signals };
}

async function runSelfCheckSteps({ win, wait, shot: rawShot, errors }) {
  const shot = async (name) => { win.webContents.invalidate(); await wait(300); await rawShot(name); }; // a hidden window repaints late
  const { nativeTheme } = require("electron");
  const js = (code) => win.webContents.executeJavaScript(code + "; true");
  const open = (opts, ui = "") => js(`closeOverlay(); closeMenu(); showSelfCheck(${JSON.stringify(fakeDetails(Date.now(), opts))}); ${ui} scDraw()`);
  const fixUi = `scUi.fixes = { "control-room.signals": { busy: false, text: "Have Researcher fix it" } };`;
  // The rail's banner card (made-up numbers), then the panel read only, as the phone opens it.
  const banner = `selfCheck = { runId: 1, at: Date.now(), version: "2.1.337", failed: 1, setup: 0, dismissed: false, running: false,
    notice: "Self-check: 1 needs a look." }; renderNotice()`;
  const steps = async (suffix) => {
    // A state push redraws the rail from the real snapshot, so the made-up banner is put back just before the shot.
    await js(`closeOverlay(); ${banner}`); await wait(300); await js(banner); await rawShot(`selfcheck-banner${suffix}.png`);
    await open({ problem: true }, "scUi.readOnly = true;"); await wait(600); await shot(`selfcheck-readonly${suffix}.png`);
    await open({}); await wait(700); await shot(`selfcheck-allpass${suffix}.png`);
    await open({}, "scUi.passOpen = true;"); await wait(600); await shot(`selfcheck-allpass-open${suffix}.png`);
    await open({ problem: true }, fixUi); await wait(600); await shot(`selfcheck-problem${suffix}.png`);
    await open({ problem: true }, fixUi + ` scUi.open.add("signals");`); await wait(600); await shot(`selfcheck-problem-details${suffix}.png`);
    await open({ problem: true, running: true }); await wait(600); await shot(`selfcheck-checking${suffix}.png`);
    const threeUi = `scUi.keeper = "Keeper"; scUi.note = { "version-current": "Updated to 2.1.350." }; scUi.noteOk = new Set(["version-current"]);`;
    await open({ three: true }, threeUi); await wait(600); await shot(`selfcheck-three${suffix}.png`);
    await open({ three: true }, threeUi + " scUi.readOnly = true;"); await wait(600); await shot(`selfcheck-three-readonly${suffix}.png`);
  };
  await js(`document.documentElement.style.background = "var(--side)"`); // capturePage can't see vibrancy
  for (const mode of ["light", "dark"]) {
    nativeTheme.themeSource = mode;
    await wait(500);
    try { await steps(`-${mode}`); } catch (e) { errors.push("selfcheck " + mode + ": " + e.message); }
  }
  try {
    win.setMinimumSize(320, 400); win.setSize(390, 844); await wait(400);
    await js(`document.documentElement.classList.add("phone")`);
    for (const mode of ["light", "dark"]) {
      nativeTheme.themeSource = mode;
      await wait(500);
      win.webContents.invalidate(); // a hidden window repaints late after a resize
      await steps(`-phone-${mode}`);
    }
    const sideways = await win.webContents.executeJavaScript(`(() => { const d = document.querySelector(".sk-dlg"); return !!d && d.scrollWidth > d.clientWidth; })()`);
    if (sideways) errors.push("selfcheck phone: the panel scrolls sideways");
    await js(`closeOverlay()`);
  } catch (e) { errors.push("selfcheck phone: " + e.message); }
}

module.exports = { runSelfCheckSteps };
