"use strict";
// Dev snapshot of Robots (CR_SNAPSHOT_ROBOTS=1 with CR_SNAPSHOT): the Settings menu (its Mac row and the gear's dot),
// then the Robots panel, light and dark, then at phone width with the phone's class on the page. 🚨 MADE-UP robots
// only (ruled 2026-11-05 10:10 PM CST): the page's list is replaced with the fake one below after it opens, the
// poll is stopped, and nothing is clicked that sends: the "fixing" states are drawn from fake rows, never from a
// real "Have X fix it". Shots: the grouped list (healthy folded, then unfolded), a Failed robot's page with its
// button, the same page while C is fixing, held, and finished, and a test-run-only robot's page.

const MIN = 60000, HOUR = 60 * MIN;

function fakeList(now) {
  const row = (o) => ({ app: false, owner: null, ask: null, unregistered: false, runs: 3, exit: 0, why: "", fix: null, hasLogs: true, runningSince: null, ...o });
  const ask = "The Sample bills robot (launchd com.example.sample-bills) failed: …";
  return { at: now, robots: [
    row({ id: "com.example.sample-bills", name: "Sample bills", health: "failed", group: "look", why: "Last run ended with code 1", exit: 1,
      lastRun: now - 3 * HOUR, schedule: "Mon, Wed · 9:35 AM", line: "7:10 PM · ended with code 1", owner: "C", ask }),
    row({ id: "com.example.sample-sweep", name: "Sample nightly sweep", health: "stale", group: "look", why: "Hasn't run when it should have",
      lastRun: now - 30 * HOUR, schedule: "Daily 3:20 AM", line: "Yesterday 4:10 PM · overdue", owner: "A", ask,
      fix: { busy: true, text: "A is fixing…", tone: "", open: true, lane: "A" } }),
    row({ id: "com.example.sample-gone", name: "Sample uploader", health: "notloaded", group: "look", why: "Its plist is there, but launchd has not loaded it",
      lastRun: null, schedule: "Every 5 min", line: "Not loaded", unregistered: true, hasLogs: false }),
    row({ id: "com.example.sample-portal", name: "Sample portal sync", health: "running", group: "running", lastRun: now - HOUR,
      runningSince: now - 2 * MIN, schedule: "Every 15 min", line: "Running · 2 min" }),
    row({ id: "com.example.sample-tested", name: "Sample listing bills", health: "tested", group: "tested", lastRun: now - 40 * HOUR,
      schedule: "The 2nd of each month and Mondays · 9:35 AM", note: "Fixed: test run ok Tue 7:20 AM; first real run Mon Nov 9 9:35 AM",
      line: "Fixed: test run ok Tue 7:20 AM; first real run Mon Nov 9 9:35 AM", owner: "C" }),
    row({ id: "control-room.selfcheck", name: "Control Room self-check", health: "failed", group: "look", app: true, owner: "H", ask, hasLogs: false,
      purpose: "Weekly check that Claude Code output still reads.", lastRun: now - 7 * HOUR, schedule: "Mon 3:30 AM, and after a Claude Code update",
      line: "12:52 PM · not running", why: "1 check needs a look", problems: [{ name: "Start files within their caps", items: [
        { label: "handoff/b.md", value: "4,635 of 4,000" }, { label: "handoff/c.md", value: "4,152 of 4,000" }, { label: "context/e.md", value: "11,083 of 11,000" }] }] }),
    ...["Sample statements", "Sample closer", "Sample devices pull", "Sample watchdog", "Sample calendar pull", "Sample receipts"].map((name, i) =>
      row({ id: "com.example.sample-ok-" + i, name, health: "ok", group: "ok", lastRun: now - (i + 1) * 47 * MIN, schedule: "Every hour",
        line: `${i + 6}:${String(10 + i * 7).padStart(2, "0")} PM · OK` })),
  ] };
}

async function runRobotSteps({ win, wait, shot, errors }) {
  const { nativeTheme } = require("electron");
  const js = (code) => win.webContents.executeJavaScript(code + "; true");
  const fake = (extra = "") => js(`clearTimeout(robotsTimer); robotsData = ${JSON.stringify(fakeList(Date.now()))}; ${extra} robotsDraw(true)`);
  const page = (id, fix) => js(`clearTimeout(robotsTimer); { const b = robotsData.robots.find((x) => x.id === ${JSON.stringify(id)}); b.fix = ${JSON.stringify(fix)}; } robotsGo(${JSON.stringify(id)})`);
  const fixes = [
    ["fixing", { busy: true, text: "C is fixing…", tone: "", open: true, lane: "C" }],
    ["held", { busy: true, text: "C is busy: sent when free", tone: "", open: true, lane: "C" }],
    ["finished", { busy: false, text: "C finished 10:42 PM", tone: "", open: true, lane: "C" }],
    ["nowordfrom", { busy: false, text: "No word from C", tone: "bad", open: true, lane: "C" }],
  ];
  await js(`document.documentElement.style.background = "var(--side)"`); // capturePage can't see vibrancy
  for (const mode of ["light", "dark"]) {
    nativeTheme.themeSource = mode;
    await wait(500);
    try {
      await js(`closeRobots(); closeMenu(); document.getElementById("settings").click()`); await wait(600); await shot(`robots-menu-${mode}.png`);
      await js(`closeMenu(); showRobots()`); await wait(1200); await fake(); await wait(400); await shot(`robots-${mode}.png`);
      await fake(`robotsFold = false;`); await wait(300); await shot(`robots-unfolded-${mode}.png`);
      await page("com.example.sample-bills", null); await wait(300); await shot(`robots-page-${mode}.png`);
      for (const [name, f] of fixes) { await page("com.example.sample-bills", f); await wait(300); await shot(`robots-page-${name}-${mode}.png`); }
      await page("com.example.sample-tested", null); await wait(300); await shot(`robots-page-tested-${mode}.png`);
      await page("control-room.selfcheck", null); await wait(300); await shot(`robots-page-selfcheck-${mode}.png`);
    } catch (e) { errors.push("robots " + mode + ": " + e.message); }
  }
  try {
    win.setMinimumSize(320, 400); win.setSize(390, 844); await wait(400);
    await js(`closeRobots(); document.documentElement.classList.add("phone"); showRobots()`); await wait(1200);
    await fake(); win.webContents.invalidate(); await wait(600); await shot("robots-phone-width.png"); // a hidden window repaints late after a resize
    await page("com.example.sample-bills", fixes[0][1]); win.webContents.invalidate(); await wait(600); await shot("robots-page-phone-width.png");
    await page("control-room.selfcheck", null); win.webContents.invalidate(); await wait(600); await shot("robots-page-selfcheck-phone-width.png");
    // No sideways check: this is the Mac's two-pane Settings at 390 px, not the phone's one-pane sheet.
    await js(`closeRobots()`);
  } catch (e) { errors.push("robots phone: " + e.message); }
}

module.exports = { runRobotSteps };
