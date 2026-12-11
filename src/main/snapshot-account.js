"use strict";
// Dev snapshot of the account switch (CR_SNAPSHOT_ACCOUNT=1 with CR_SNAPSHOT): FAKE states only (main's account module
// is off in a snapshot: no keychain is read and Prepare refuses; nothing here clicks anything that sends). Shoots, light
// and dark: the Settings menu; the account screen (one card per account with its meters, the flush offer; before and
// after a switch); the confirm
// step; the rail card while the lanes are asked (one word per lane: working with its step, a prompt open, a
// background task, replied, skipped…) and the screen with Ask again / Skip; the card after the swap (Restarting /
// Back / "Back, Remote Control off"); the stacked rail notices (update pill, result, armed line, suggestion); the
// meters with no reading yet; a chat with its "Claude account switched to" line. Then the card and the screen at phone
// width, and the account cards alone at phone width.

const LIVE = "work@example.com", JG = "me@example.com";
const now = Date.now();
// Fake readings in main's readingOf shape: the live account fresh; the other kept from before the switch, its session
// window reset since and its week at 96% (the warning color).
const sec = (ms) => Math.round(ms / 1000);
const win = (pct, resetsAt, reset = false) => ({ pct, resetsAt: reset ? null : resetsAt, reset });
const accounts = (live) => [
  { email: live, short: live.split("@")[0] + "@", live: true, reading: { session: win(28, sec(now + 2.6 * 3600000)), week: win(22, sec(now + 6 * 86400000)), ts: now - 2 * 60000 } },
  { email: live === LIVE ? JG : LIVE, short: (live === LIVE ? "me@" : "work@"), live: false,
    reading: live === LIVE ? null : { session: win(0, null, true), week: win(96, sec(now + 4.6 * 86400000)), ts: now - 86 * 60000 } },
];
const NOTE = "Account switch coming: stop at a safe point, stop any background tasks, save your notes, and reply only 'Ready to switch.' (or 'Not ready:' and why).";
const base = { live: LIVE, liveShort: "work@", others: [{ email: JG, short: "me@" }], accounts: accounts(LIVE), note: NOTE, suggest: null,
  switch: null, armed: null, armError: "", switches: [] };
const afterBase = { ...base, live: JG, liveShort: "me@", others: [{ email: LIVE, short: "work@" }], accounts: accounts(JG) };
const sw = (phase, lanes, extra = {}) => ({ token: "demo", door: "mac", phase, from: LIVE, to: JG, fromShort: "work@", toShort: "me@",
  startedAt: now - 4 * 60000, swapAt: phase === "preparing" ? null : now - 6 * 60000, endedAt: null, restores: 0,
  warnings: [], others: [], result: null, error: null, lanes, ...extra });
const L = (key, name, state, reason = "", p = {}) => ({ key, name, state, reason, skipped: false, asks: 1, restarted: false, rc: false, account: false, why: "",
  askedAt: now - 3 * 60000, ...p });
const back = { restarted: true, rc: true, account: true };

const PREPARING = sw("preparing", [
  L("A", "A Data Ingest", "ready"), L("B", "B Platform & Invoicing", "ready"), L("C", "C Mail", "waiting"),
  L("D", "D Leasing & CRM", "notready", "mid-import of 40 Ledgerly rows; 2 minutes"), L("E", "E Accounting", "waiting"),
  L("F", "F Books", "offline"), L("G", "G Field Ops", "replied", "Saved notes; the invoice export is still running"),
  L("Integrator", "Integrator", "waiting"), L("Researcher", "Researcher", "waiting", "", { skipped: true }),
  L("Assistant", "Assistant", "notsent", "a permission prompt is open"), L("Fixer", "Fixer", "interrupted", "A new message reached it first."),
]);
// What the status engine says about the waiting lanes (fake): C working, E with a background shell, the Integrator asking.
const FAKE_AGENTS = {
  C: { status: "working", running: true, live: { label: "Editing state.js", since: now - 40000 }, bgTasks: [] },
  E: { status: "read", running: true, bgTasks: [{ id: "b1", description: "Watch the deploy", since: now - 600000 }] },
  Integrator: { status: "needs", running: true, needsKind: "permission", dialog: { kind: "permission", title: "Bash command" }, bgTasks: [] },
  G: { status: "read", running: true, bgTasks: [{ id: "b2", description: "Export invoices", since: now - 300000 }, { id: "b3", description: "Tail the log", since: now - 200000 }] },
};
const WATCHING = sw("watching", [
  L("A", "A Data Ingest", "ready", "", back), L("B", "B Platform & Invoicing", "ready", "", back),
  L("C", "C Mail", "ready", "", { restarted: true, rc: false, account: true, why: "" }),
  L("D", "D Leasing & CRM", "ready", "", { why: "Still busy: the watchdog restarts a lane only once it is idle." }),
  L("E", "E Accounting", "ready", "", back), L("F", "F Books", "offline"),
  L("G", "G Field Ops", "ready", "", { why: "Background task running: the watchdog restarts it once its 2 tasks end." }),
  L("Integrator", "Integrator", "ready", "", { why: "Watchdog: due (account changed) but busy or its prompt is changing; next tick" }),
], { warnings: ["1 other Claude session outside the agents still runs on work@; close it, or the old sign-in can be written back when its token refreshes."] });
const DONE = sw("done", WATCHING.lanes.map((l) => (l.state === "offline" ? l : { ...l, ...back, why: "" })), {
  result: { ok: true, text: "Switched to me@. 7 of 7 lanes back with Remote Control on." } });
const FLUSH = { n: 1204, title: "Flush 1204", phase: "running", step: 6, label: "Clearing lanes", count: "3 of 8", startedAt: now - 30 * 60000, lanes: {} };

async function runAccountSteps({ win, wait, shot, errors }) {
  const { nativeTheme } = require("electron");
  const js = (code) => win.webContents.executeJavaScript(code + "; true");
  // The page keeps the fake state: main's pushes still land (rows, chats) but the account view, the flush offer, the
  // fake lane states and the meters are re-applied after each one.
  await js(`window.__fake = { view: null, agents: ${JSON.stringify(FAKE_AGENTS)}, flush: null, usage: undefined };
    accountTake = function () {};
    const __take = takeState;
    takeState = function (s) { __take(s); const f = window.__fake;
      for (const [k, v] of Object.entries(f.agents)) agents[k] = { ...(agents[k] || {}), ...v };
      if (f.usage !== undefined) usage = f.usage; acctView = f.view; acctFlush = f.flush; }`);
  const setView = (v, extra = "") => js(`window.__fake.view = ${JSON.stringify(v)}; acctView = window.__fake.view;
    for (const [k, v] of Object.entries(window.__fake.agents)) agents[k] = { ...(agents[k] || {}), ...v };
    ${extra}; renderRail(); if (acctEl) acctDraw()`);
  await js(`document.documentElement.style.background = "var(--side)"`); // capturePage can't see vibrancy
  for (const mode of ["light", "dark"]) {
    nativeTheme.themeSource = mode;
    await wait(500);
    try {
      await setView(base, `window.__fake.flush = ${JSON.stringify(FLUSH)}; acctFlush = window.__fake.flush`);
      await js(`closeOverlay(); closeMenu(); document.getElementById("settings").click(); menuEl?.querySelector('[data-sm-page="account"]')?.click()`); await wait(600); await shot(`account-settings-${mode}.png`);
      await js(`closeMenu(); acctOpen("")`); await wait(500); await shot(`account-screen-${mode}.png`);
      // After a switch: me@ live and fresh; work@ kept from before it (session reset since, week 96%), the flush offer.
      await setView(afterBase); await wait(400); await shot(`account-screen-after-${mode}.png`);
      // Switch's ▾ menu open (a flush runs), then the confirm toward the account near its week limit.
      await js(`acctMenu = ${JSON.stringify(LIVE)}; acctDraw()`); await wait(300); await shot(`account-screen-menu-${mode}.png`);
      await js(`acctClose(); acctOpen(${JSON.stringify(LIVE)})`); await wait(400); await shot(`account-confirm-warn-${mode}.png`);
      await js(`acctClose(); acctOpen("")`);
      await setView(base);
      await js(`acctClose(); acctOpen(${JSON.stringify(JG)})`); await wait(400); await shot(`account-confirm-${mode}.png`);
      await js(`acctClose(); acctFolded = false`);
      // Between the Switch click and Prepare's answer: the starting card alone, the suggestion waiting.
      await js(`acctStarting = { email: ${JSON.stringify(JG)}, short: "me@", at: Date.now() }; renderNotice()`); await wait(400); await shot(`account-card-starting-${mode}.png`);
      await js(`acctStarting = null`);
      await setView({ ...base, switch: PREPARING }); await wait(500); await shot(`account-card-preparing-${mode}.png`);
      await js(`acctOpen("")`); await wait(500); await shot(`account-screen-preparing-${mode}.png`);
      await js(`acctClose()`);
      await setView({ ...afterBase, switch: WATCHING, switches: [{ at: now - 6 * 60000, to: JG, toShort: "me@" }] }, `window.__fake.usage = null; usage = null`);
      await wait(500); await shot(`account-card-watching-${mode}.png`);
      await js(`acctOpen("")`); await wait(500); await shot(`account-screen-watching-${mode}.png`);
      await js(`acctClose()`);
      // Gave up waiting (still watched): the same card with ×, never a red "didn't finish".
      await setView({ ...afterBase, switch: { ...WATCHING, phase: "failed", timedOut: true, endedAt: now - 60000, result: { ok: false, text: "Switched to me@. 4 of 7 lanes back." } } });
      await wait(400); await shot(`account-card-gaveup-${mode}.png`);
      // The notices stacked: the update pill, the result, the armed line and the suggestion share one style and one × edge.
      await setView({ ...afterBase, switch: DONE, armed: { to: LIVE, toShort: "work@", n: 1204, title: "Flush 1204", door: "mac", waiting: true, wait: "Waiting for A to go idle · C has a background task running" },
        suggest: { key: "week:1", text: "Week is at 98% · Switch to work@?", target: LIVE } },
      `update = { kind: "relaunch", id: "x", dismissed: false }; window.__fake.usage = undefined`);
      await wait(500); await shot(`account-notices-${mode}.png`);
      // A chat with the switch line at its time: the open panes, with a switch 10 minutes ago.
      await setView({ ...afterBase, switches: [{ at: now - 10 * 60000, to: JG, toShort: "me@" }] }, `update = null; for (const k of panes) renderLog(k)`);
      await wait(600); await shot(`account-chat-note-${mode}.png`);
    } catch (e) { errors.push("account " + mode + ": " + e.message); }
  }
  try {
    // Phone width without resizing (a hidden window stops repainting after a resize): the rail card, then the screen,
    // each drawn into a 390×844 box at the top left and only that box captured.
    await js(`document.documentElement.classList.add("phone"); window.CR_PHONE = true`);
    await setView({ ...base, switch: { ...PREPARING, door: "phone" } });
    await js(`const n = document.getElementById("notice"); Object.assign(n.style, { position: "fixed", left: "0", top: "0", width: "390px", maxHeight: "844px", overflow: "auto", zIndex: 50, background: "var(--bg)" })`);
    await wait(600);
    let img = await win.webContents.capturePage({ x: 0, y: 0, width: 390, height: 844 });
    require("fs").writeFileSync(require("path").join(process.env.CR_SNAPSHOT, "account-phone-card.png"), img.toPNG());
    await require("./snapshot-audit").record(win.webContents, process.env.CR_SNAPSHOT, "account-phone-card.png");
    await js(`document.getElementById("notice").removeAttribute("style"); acctOpen(""); Object.assign(document.querySelector(".run-wrap").style, { right: "auto", bottom: "auto", width: "390px", height: "844px", padding: "60px 8px 8px" })`);
    await wait(800);
    const seen = await win.webContents.executeJavaScript(`JSON.stringify({ sw: !!(acctView && acctView.switch), dlg: !!document.querySelector(".acct-dlg"), lanes: document.querySelectorAll(".acct-dlg .acct-tl, .acct-dlg .acct-discs .acct-disc").length })`);
    if (!/"sw":true,"dlg":true,"lanes":11/.test(seen)) errors.push("account phone: " + seen);
    img = await win.webContents.capturePage({ x: 0, y: 0, width: 390, height: 844 });
    require("fs").writeFileSync(require("path").join(process.env.CR_SNAPSHOT, "account-phone-screen.png"), img.toPNG());
    await require("./snapshot-audit").record(win.webContents, process.env.CR_SNAPSHOT, "account-phone-screen.png");
    // The account cards at phone width (no switch; the flush offer on the other card).
    await js(`window.__fake.flush = ${JSON.stringify(FLUSH)}; acctFlush = window.__fake.flush`);
    await setView(afterBase);
    await wait(600);
    const cards = await win.webContents.executeJavaScript(`document.querySelectorAll(".acct-dlg .acct-acc").length + ":" + document.querySelectorAll(".acct-dlg .acct-ms .u").length`);
    if (cards !== "2:4") errors.push("account phone cards: " + cards);
    img = await win.webContents.capturePage({ x: 0, y: 0, width: 390, height: 844 });
    require("fs").writeFileSync(require("path").join(process.env.CR_SNAPSHOT, "account-phone-accounts.png"), img.toPNG());
    await require("./snapshot-audit").record(win.webContents, process.env.CR_SNAPSHOT, "account-phone-accounts.png");
  } catch (e) { errors.push("account phone: " + e.message); }
}

module.exports = { runAccountSteps };
