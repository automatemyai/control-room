"use strict";
// Dev check without a visible window: CR_SNAPSHOT=/dir npm start renders the app hidden (no Dock icon, no
// focus taken), opens the agents named in CR_SNAPSHOT_OPEN (comma list), saves PNGs of the chat view, the
// broadcast sheet, its replies pill and the composer menus to /dir, logs renderer errors, and quits. It clicks nothing that sends.
// CR_SNAPSHOT_THEME=dark|light forces the appearance (default: the system's). CR_SNAPSHOT_THEMES=1 shoots every theme instead.
// CR_SNAPSHOT_MENUS=1 shoots every menu, popover, sheet and dialog side by side, Mac and phone, each theme (snapshot-menus.js).
// CR_SNAPSHOT_SETTINGS=1 shoots only the Settings menu: its list and two pages, Mac and the real phone page, light and dark (snapshot-settings.js).
// CR_SNAPSHOT_ROBOTS=1 shoots the menu and the Robots panel (snapshot-robots.js).
// CR_SNAPSHOT_SELFCHECK=1 shoots the Self-check panel on made-up checks: all passing, one problem, checking (snapshot-selfcheck.js).
// CR_SNAPSHOT_ACCOUNT=1 shoots Settings' Claude account, the switch flow (fake states) and its banner (snapshot-account.js).
// CR_SNAPSHOT_AQUARIUM=1 shoots the aquarium's plan-limit states and the limit banner on a fake limit (snapshot-aquarium.js).
// Never launch one while a main file is mid-edit: `node --check` every touched main file first. main.js installs
// snapshot-guard.js before its own modules, so a crash at load is logged and quits instead of showing a dialog.
// CR_SNAPSHOT_BROWSER=1 shoots the Browser live view, faked in the page (snapshot-browser.js; needs CR_SNAPSHOT_OPEN).
// CR_SNAPSHOT_ASK=1 shoots the prompt card: sheet, cut command, More, Show all, Sending…, stand-in, Send after (snapshot-ask.js).
// CR_SNAPSHOT_FILES=1 shoots file cards (one, five pictures, a mixed reply) and the viewer on fake files, Mac and phone width (snapshot-files.js; needs CR_SNAPSHOT_OPEN).
// CR_SNAPSHOT_NOTES=1 drops comment pins on a scrolling page in the viewer by real clicks, scrolls it, catches the Send (snapshot-notes.js; needs CR_SNAPSHOT_OPEN).
// CR_SNAPSHOT_OWN=1 shoots what an agent does on its own: its notification, review findings, a plan, published pages (snapshot-own.js; needs CR_SNAPSHOT_OPEN).
// CR_SNAPSHOT_COMPOSER=1 shoots the composer's attachments, held messages and a send during a compact (snapshot-composer.js).
// CR_SNAPSHOT_DICTATE=1 shoots voice dictation's mic (idle, recording, transcribing; faked, no microphone), every theme, Mac and phone (snapshot-dictate.js; needs CR_SNAPSHOT_OPEN).
// CR_SNAPSHOT_COMPACT=1 shoots the compact confirm's "already said Ready to compact" shortcut, Mac and phone (snapshot-compact.js).
// CR_SNAPSHOT_SPACING=1 shoots the real phone page's chat and lane list at 390×844 with their spacing measured (snapshot-spacing.js).
// CR_SNAPSHOT_OFFLINE=1 shoots the phone page losing the Mac mid-use, coming back, and the offline screen (snapshot-offline.js).
// CR_SNAPSHOT_INBOX=1 shoots the Inbox entry (four states) and its pane, Mac and the real phone page, light and dark (snapshot-inbox.js).
// CR_SNAPSHOT_STRIPS=1 shoots the flush tracker and made-up workflow runs in their one layout, Mac and the real phone page, light and dark (snapshot-strips.js).
// CR_SNAPSHOT_NARROW=1 shoots the chat widgets (value boxes included) in three panes 300, 420 and 700 px wide, then phone width (snapshot-narrow.js; three lanes open).

const fs = require("fs");
const path = require("path");

function snapshotMode() { return process.env.CR_SNAPSHOT || null; }

// Sample steps that belong to a private add-on: a copy without it notes that and takes no shots.
function privateSteps(name, errors) {
  try { return require("../addons/desk/" + name); } catch { errors.push("skipped: no desk add-on in this copy (" + name + ")"); return null; }
}

function prepare(app) {
  if (app.dock) app.dock.hide();
  const theme = process.env.CR_SNAPSHOT_THEME;
  if (theme === "dark" || theme === "light") require("electron").nativeTheme.themeSource = theme;
  app.setPath("userData", path.join(snapshotMode(), "userData"));
}

async function run(win, app, { chatFiles = null } = {}) {
  const dir = snapshotMode();
  const errors = [];
  // Nothing in a snapshot may show on screen: a download (its Save dialog) is cancelled, a new window refused.
  win.webContents.session.on("will-download", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("console-message", (e) => { if (e.level === "error" || e.level === 3) errors.push(String(e.message).slice(0, 300) + (e.sourceId ? " @ " + String(e.sourceId).split("/").pop() + ":" + e.lineNumber : "")); });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // CR_SNAPSHOT_AUDIT=1: every shot also lists that state's small visual slips in audit.json (snapshot-audit.js).
  const audit = require("./snapshot-audit");
  const shot = async (name) => { fs.writeFileSync(path.join(dir, name), (await win.webContents.capturePage()).toPNG()); await audit.record(win.webContents, dir, name); };
  await wait(4000);
  const open = String(process.env.CR_SNAPSHOT_OPEN || "").split(",").map((s) => s.trim()).filter(Boolean);
  const js = open.map((k, i) => `${i ? "openSplit" : "openHere"}(${JSON.stringify(k)});`).join("");
  try { await win.webContents.executeJavaScript(js + "true"); } catch (e) { errors.push("open: " + e.message); }
  await wait(2500);
  await shot("chat.png");
  // CR_SNAPSHOT_THEMES=1: only the themes (snapshot-themes.js), then quit.
  if (process.env.CR_SNAPSHOT_THEMES) {
    await require("./snapshot-themes").runThemeSteps({ win, dir, wait, shot, errors });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_STRIPS=1: the flush tracker and made-up workflow runs in their one layout, Mac and the real phone page (snapshot-strips.js), then quit.
  if (process.env.CR_SNAPSHOT_STRIPS) {
    await require("./snapshot-strips").runStripsSteps({ win, wait, errors, dir });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_MENUS=1: every menu, popover, sheet and dialog side by side, Mac and phone, each theme and mode (snapshot-menus.js).
  if (process.env.CR_SNAPSHOT_MENUS) {
    await require("./snapshot-menus").runMenuSteps({ win, wait, shot, errors, dir });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_SETTINGS=1: the Settings menu's list and pages in each mode, Mac and phone (only the gear and the list's rows are clicked), then quit.
  if (process.env.CR_SNAPSHOT_SETTINGS) {
    await require("./snapshot-settings").runSettingsSteps({ win, wait, shot, errors, dir });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_ROBOTS=1: the Settings menu, then the Robots panel (real launchd, read only), light and dark, then the
  // panel at phone width with the phone's class (an approximation: the phone page itself is not served here), then quit.
  if (process.env.CR_SNAPSHOT_ROBOTS) {
    await require("./snapshot-robots").runRobotSteps({ win, wait, shot, errors });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_SELFCHECK=1: the Self-check panel on made-up checks, light and dark, Mac and phone width, then quit.
  if (process.env.CR_SNAPSHOT_SELFCHECK) {
    await require("./snapshot-selfcheck").runSelfCheckSteps({ win, wait, shot, errors });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_EMAIL=1: email draft cards on fake drafts (page only), light and dark, then phone width, then quit.
  if (process.env.CR_SNAPSHOT_EMAIL && open[0]) {
    const steps = privateSteps("snapshot-email", errors);
    if (steps) await steps.runEmailSteps({ win, wait, shot, errors, dir, k: open[0] });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_FILES=1: file cards and the viewer on fake files (page only), light and dark, then phone width, then quit.
  if (process.env.CR_SNAPSHOT_FILES && open[0]) {
    await require("./snapshot-files").runFilesSteps({ win, wait, shot, errors, dir, k: open[0], chatFiles });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_NOTES=1: comments on a page, real clicks and scrolls in the viewer, Send caught (snapshot-notes.js).
  if (process.env.CR_SNAPSHOT_NOTES && open[0]) {
    await require("./snapshot-notes").runNotesSteps({ win, wait, shot, errors, dir, k: open[0], chatFiles });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_OWN=1: what an agent does on its own (notification, review findings, plan, published page) on made-up items, then quit.
  if (process.env.CR_SNAPSHOT_OWN && open[0]) {
    await require("./snapshot-own").runOwnSteps({ win, wait, shot, errors, dir, k: open[0] });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_NARROW=1: chat widgets in panes forced to 300, 420 and 700 px, light and dark, then phone width (snapshot-narrow.js).
  if (process.env.CR_SNAPSHOT_NARROW && open.length >= 3) {
    await require("./snapshot-narrow").runNarrowSteps({ win, wait, errors, dir, keys: open.slice(0, 3) });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_UPDATE=1: the update veil over the live tank, then a reload carrying the view (snapshot-update.js).
  if (process.env.CR_SNAPSHOT_UPDATE && open[0]) {
    await require("./snapshot-update").runUpdateSteps({ win, wait, shot, errors, dir, k: open[0] });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_INBOX=1: the Inbox entry and pane on fake numbers, Mac and phone, light and dark, then quit.
  if (process.env.CR_SNAPSHOT_INBOX) {
    const steps = privateSteps("snapshot-inbox", errors);
    if (steps) await steps.runInboxSteps({ win, wait, shot, errors, dir });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_AQUARIUM=1: the aquarium's plan-limit states (session, week, a tap, the revival) light and dark, then
  // phone width (snapshot-aquarium.js; a fake limit in the page only).
  if (process.env.CR_SNAPSHOT_AQUARIUM) {
    await require("./snapshot-aquarium").runAquariumSteps({ win, wait, shot, errors, dir });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_ACCOUNT=1: the account switch's Settings line, flow and banner, light and dark, then phone width, then quit.
  if (process.env.CR_SNAPSHOT_ACCOUNT) {
    await require("./snapshot-account").runAccountSteps({ win, wait, shot, errors });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_BROWSER=1: the Browser live view's card, overlay, words, Robots › Watch and phone width (faked in the page).
  if (process.env.CR_SNAPSHOT_BROWSER && open[0]) {
    await require("./snapshot-browser").runBrowserSteps({ win, wait, shot, errors, dir, k: open[0] });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_ASK=1: the prompt card's states on fake dialogs (snapshot-ask.js), light and dark, 700/300 px, phone width.
  if (process.env.CR_SNAPSHOT_ASK && open[0]) {
    await require("./snapshot-ask").runAskSteps({ win, wait, shot, errors, k: open[0] });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_SPACING=1: the real phone page's chat and list, spacing measured (snapshot-spacing.js).
  if (process.env.CR_SNAPSHOT_SPACING) {
    await require("./snapshot-spacing").runSpacingSteps({ wait, errors, dir });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_OFFLINE=1: the real phone page while the Mac goes away and comes back, and the offline screen (snapshot-offline.js).
  if (process.env.CR_SNAPSHOT_OFFLINE) {
    await require("./snapshot-offline").runOfflineSteps({ wait, errors, dir });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_COMPOSER=1: the composer with 0, 1 and 5 attachments, held messages with their ×, a send during a compact.
  if (process.env.CR_SNAPSHOT_COMPOSER && open[0]) {
    await require("./snapshot-composer").runComposerSteps({ win, wait, shot, errors, dir, k: open[0] });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_COMPACT=1: the compact confirm's "already said Ready to compact" shortcut, Mac and phone, light and dark.
  if (process.env.CR_SNAPSHOT_COMPACT && open[0]) {
    await require("./snapshot-compact").runCompactSteps({ win, wait, shot, errors, dir, k: open[0] });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // CR_SNAPSHOT_DICTATE=1: voice dictation's mic, every state faked in the page, every theme, Mac and phone (snapshot-dictate.js).
  if (process.env.CR_SNAPSHOT_DICTATE && open[0]) {
    await require("./snapshot-dictate").runDictateSteps({ win, wait, errors, dir, k: open[0] });
    fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
    return app.quit();
  }
  // Dev aid: CR_SNAPSHOT_EVAL=<js expression> writes its JSON result to eval.txt.
  if (process.env.CR_SNAPSHOT_EVAL) {
    try { fs.writeFileSync(path.join(dir, "eval.txt"), JSON.stringify(await win.webContents.executeJavaScript(process.env.CR_SNAPSHOT_EVAL), null, 1)); }
    catch (e) { errors.push("eval: " + e.message); }
  }
  // Scrolled up: the jump-to-latest button shows; then Find (⌘K) with a query.
  try {
    await win.webContents.executeJavaScript("document.querySelectorAll('.log').forEach((l) => { l.scrollTop = 0; }); true");
    await wait(400);
    await shot("chat-scrolled-up.png");
    await win.webContents.executeJavaScript("openFind(); true");
    await wait(400);
    await shot("find-empty.png");
    await win.webContents.executeJavaScript("const q = document.querySelector('[data-fd-q]'); q.value = 'br'; q.dispatchEvent(new Event('input', { bubbles: true })); true");
    await wait(900);
    await shot("find-typed.png");
    await win.webContents.executeJavaScript("closeFind(); true");
  } catch (e) { errors.push("motion: " + e.message); }
  try {
    await win.webContents.executeJavaScript("document.querySelector('.step[data-x]')?.click(); true");
    await wait(400);
    await shot("chat-open-step.png");
    await win.webContents.executeJavaScript("openBc(); document.querySelector('[data-bc-pick=\"back\"]')?.click(); true");
  } catch (e) { errors.push("panel: " + e.message); }
  await wait(2500);
  await shot("broadcast.png");
  // The Hold sheet, then fake replies in the sidebar pill and its popover, and the undo toast (renderer state only;
  // bcFetch is swapped for fake data and showToast is called directly, so nothing is queued or sent).
  const bstep = async (name, js, ms) => {
    try { await win.webContents.executeJavaScript(js + "; true"); await wait(ms); await shot(name); } catch (e) { errors.push(name + ": " + e.message); }
  };
  await bstep("broadcast-hold.png", "pickCard('hold')", 700);
  await bstep("broadcast-pill.png", `closeBc(); (${fakePill})(); showToast("Wrap up sent to 8", { label: "Undo", fn() {} }, 3000, true)`, 1500);
  await bstep("broadcast-replies.png", "hideToast(); openPop(); bcr.folds.add('snap0'); renderPop()", 700);
  try { await win.webContents.executeJavaScript("closePop(); true"); } catch (e) { errors.push("pop: " + e.message); }
  // CR_SNAPSHOT_ASK=1: fake a permission card on A and a question card on E (renderer state only; main
  // and tmux never see it, and nothing is clicked).
  if (process.env.CR_SNAPSHOT_ASK) {
    try { await win.webContents.executeJavaScript(`(${fakeAsk})(); true`); } catch (e) { errors.push("ask: " + e.message); }
    await wait(800);
    await shot("ask.png");
  }
  // Composer menus and sub-agent lines (renderer state only; nothing is clicked that sends): the + menu, the
  // slash menu for "/co", the compact confirm, and two fake running sub-agents on the first open agent.
  if (open[0]) {
    const k = JSON.stringify(open[0]);
    const step = async (name, js, ms = 700) => {
      try { await win.webContents.executeJavaScript(js + "; true"); await wait(ms); await shot(name); } catch (e) { errors.push(name + ": " + e.message); }
    };
    await step("plus-menu.png", `closeBc(); openHere(${k}); showPlusMenu(document.querySelector('[data-plus="' + CSS.escape(${k}) + '"]'), ${k})`, 1200);
    await step("slash-menu.png", `closeMenu(); { const ta = taOf(${k}); ta.focus(); ta.value = "/co"; ta.dispatchEvent(new Event("input", { bubbles: true })); }`, 900);
    await step("compact-confirm.png", `closeSlash(); { const ta = taOf(${k}); ta.value = ""; ta.dispatchEvent(new Event("input", { bubbles: true })); }
      (${fakeSubs})(${k}); showCompactConfirm(document.querySelector('[data-compact="' + CSS.escape(${k}) + '"]'), ${k})`, 900);
    await step("subagents.png", "closeMenu()", 500);
    // Run and Copy (renderer state only; nothing is prepared, started or sent): code blocks with their
    // buttons shown, the Run confirm plain and risky, the output panel with fake output, the send preview.
    const cmd = JSON.stringify('cd "/Users/jane/Developer/Work/Acme Maintenance V2/web" && node scripts/query.mjs "grant select on table jobs to authenticated" && rm -f /tmp/x.txt');
    const fake = (command, risks) => `{ token: "snapshot", command: ${command}, cwd: "/Users/jane/Developer/Work/Acme Maintenance V2", lane: "E Accounting", risks: ${risks} }`;
    await step("code-blocks.png", `(${fakeCode})(${k})`, 900);
    await step("run-confirm.png", `showRunConfirm(${k}, ${fake(JSON.stringify("git status --short\nls -la web/scripts"), "[]")})`, 600);
    await step("run-confirm-risky.png", `closeOverlay(); showRunConfirm(${k}, ${fake(cmd, `CRShell.riskOf(${cmd})`)})`, 600);
    // The refused-step banner, from the fake turn's denied result (fakeCode) found by the block's text.
    await step("run-confirm-refused.png", `closeOverlay(); showRunConfirm(${k}, { ...${fake(JSON.stringify('node web/scripts/query.mjs "select count(*) from jobs"'), "[]")}, refused: CRTurns.refusalInTurn(items[${k}], 'node web/scripts/query.mjs "select count(*) from jobs"') })`, 600);
    await step("run-line.png", `closeOverlay(); (${fakeRun})(${k})`, 900);
    await step("run-send.png", `showSendPreview(${k}, runUi[${k}].outs.snapshotrun1)`, 600);
    await step("run-line-failed.png", `closeOverlay(); (${fakeRun})(${k}, true)`, 700);
    await step("compact-dropped.png", `(${fakeDrop})(${k})`, 700);
  }
  // CR_SNAPSHOT_FLUSH=1: the flush view on a fake derived state (snapshot-flush.js; renderer only).
  if (process.env.CR_SNAPSHOT_FLUSH) await require("./snapshot-flush").runFlushSteps({ win, wait, shot, errors });
  // Keys as the user presses them: ⌘2 opens B here, ⌘W closes the focused split (never the window). Result in keys.txt.
  try {
    const count = () => win.webContents.executeJavaScript("panes.length + ':' + focusedId");
    const key = (keyCode) => { for (const type of ["keyDown", "char", "keyUp"]) win.webContents.sendInputEvent({ type, keyCode, modifiers: ["meta"] }); };
    const before = await count();
    key("W"); await wait(500);
    const afterW = await count();
    key("2"); await wait(300);
    fs.writeFileSync(path.join(dir, "keys.txt"), `before ${before} · after ⌘W ${afterW} · after ⌘2 ${await count()} · window open ${!win.isDestroyed()}`);
  } catch (e) { errors.push("keys: " + e.message); }
  fs.writeFileSync(path.join(dir, "errors.txt"), errors.join("\n") || "none");
  app.quit();
}

// Runs inside the renderer (stringified): two fake broadcasts (Wrap up with clear, need-you, waiting and a failure;
// an earlier Back at the desk) served by bcFetch, so the pill, popover and row marks draw without a send.
function fakePill() {
  /* global bcFetch:writable, roster, loadRollups */
  const k = roster.map((a) => a.key), now = Date.now();
  const wrap = { id: "snap1", kind: "wrap", text: "", at: now - 120000, keys: k.slice(0, 8), rollup: { style: "needs",
    clear: k.slice(0, 3), waiting: k.slice(5, 7), failed: [{ key: k[7], error: "Prompt has text in it" }], items: [
      { key: k[3], first: "One vendor bill shows two totals.", rest: ["Which one is right: $412 or $428? Yes = $412."] },
      { key: k[4], first: "A visit merge is half-done.", rest: ["Finish it now, or leave it for the morning?"] }] } };
  const back = { id: "snap0", kind: "back", text: "", at: now - 7200000, keys: k.slice(0, 2), rollup: { style: "next", clear: [], waiting: [], failed: [],
    items: [{ key: k[0], next: "Finish the October rec (half-done)", could: ["Tidy the matcher"], blocked: [] }, { key: k[1], next: "Ship the filters", could: [], blocked: ["F owes me the export"] }] } };
  bcFetch = async () => [wrap, back];
  loadRollups();
}

// Runs inside the renderer (stringified). Wraps takeState so main's state pushes keep the fake cards.
function fakeAsk() {
  /* global takeState:writable, agents, closeBc, openHere, openSplit */
  const P = { kind: "permission", fp: "p", answerable: true, title: "Bash command", body: ["npm run build", "Build the web app"],
    prompt: "Do you want to proceed?", options: [{ n: 1, label: "Yes" }, { n: 2, label: "Yes, and don't ask again for npm run build commands in this project" }, { n: 3, label: "No" }] };
  const Q = { kind: "question", fp: "q", answerable: true, questions: [
    { question: "Which month should I match first?", header: "Month", multiSelect: false, options: [{ label: "October", description: "Most recent, 212 rows" }, { label: "September", description: "Older, 40 rows left" }] },
    { question: "Which accounts?", header: "Accounts", multiSelect: true, options: [{ label: "Operating", description: "Main checking" }, { label: "Trust", description: "Security deposits" }] }] };
  const fake = { A: { status: "needs", needsKind: "permission", running: true, dialog: P }, E: { status: "needs", needsKind: "question", running: true, dialog: Q } };
  const orig = takeState;
  takeState = (s) => { orig(s); for (const k of Object.keys(fake)) agents[k] = { ...agents[k], ...fake[k] }; };
  for (const k of Object.keys(fake)) agents[k] = { ...agents[k], ...fake[k] };
  closeBc(); openHere("A"); openSplit("E");
}

// Runs inside the renderer (stringified): a context reading and two running sub-agents on one agent, kept
// across main's state pushes.
function fakeSubs(k) {
  /* global takeState:writable, agents, renderRail, refreshPanes */
  const now = Date.now();
  const fake = { ctx: { pct: 64, size: 1000000, tokens: 640000 }, subagents: [
    { id: "a1", toolId: "t1", description: "Sweep docs for stale counts", since: now - 192000 },
    { id: "a2", toolId: "t2", description: "Check grants on the new view", since: now - 41000 }] };
  const orig = takeState;
  takeState = (s) => { orig(s); agents[k] = { ...agents[k], ...fake }; };
  agents[k] = { ...agents[k], ...fake };
  renderRail(); refreshPanes();
}

// Runs inside the renderer (stringified): one reply with a shell block, an untagged command and a SQL block
// (Copy only), and the user's own bubble with code (Copy only); buttons forced visible (they show on hover).
function fakeCode(k) {
  /* global items, renderLog */
  const t = "Run this one, my safety check refused it:\n\n```bash\nnode web/scripts/query.mjs \"select count(*) from jobs\"\n```\n\n" +
    "Untagged:\n\n```\ngit status --short\n```\n\nThe query itself:\n\n```sql\nselect count(*) from jobs;\n```";
  (items[k] ||= []).push({ kind: "user", text: "Can you check this?\n\n```sh\nls -la\n```", id: "snap-u" },
    { kind: "result", toolId: "snap-t", error: true, denied: "Modify Shared Resources" }, { kind: "assistant", text: t, id: "snap-a" });
  renderLog(k, { forceBottom: true });
  document.querySelectorAll(".cb-acts").forEach((el) => { el.style.opacity = "1"; });
}

// Runs inside the renderer (stringified): a held ring compact whose turn ended on a question, so it is
// dropped with the composer note. Checked first to be a drop, so flushHeld never sends anything here.
function fakeDrop(k) {
  /* global held, items, agents, compactGate, flushHeld, takeState:writable, COMPACT_NOTE */
  const orig = takeState;
  takeState = (s) => { orig(s); agents[k] = { ...agents[k], status: "read", since: Date.now() }; };
  agents[k] = { ...agents[k], status: "read", since: Date.now() };
  (items[k] ||= []).push({ kind: "user", text: COMPACT_NOTE, id: "snap-cn" }, { kind: "assistant", text: "Before I compact: should I keep the D draft?", id: "snap-cq" }, { kind: "stophook", blocked: false });
  const h = { text: "/compact", after: 0, note: COMPACT_NOTE };
  const why = compactGate(k, h);
  if (!why || why === "wait") throw new Error("expected a drop, got " + JSON.stringify(why));
  held[k] = [h];
  flushHeld(k);
}

// Runs inside the renderer (stringified): the log's first runnable block ran from the app (running, or failed with
// exit 3 and its note sent), with an earlier run; its Details open.
function fakeRun(k, done) {
  /* global ui, syncRunLines, CRShell, refreshRuns:writable */
  refreshRuns = async function () {}; // the 5 s re-read would swap the fakes for the lane's real runs
  const cb = [...document.querySelectorAll(`[data-log="${CSS.escape(k)}"] .cb`)].find((x) => x.querySelector("[data-cb-run]"));
  if (!cb) return;
  const pre = cb.querySelector(":scope > pre").textContent, command = CRShell.commandFromBlock(pre);
  const ts = Number(cb.closest("[data-ts]")?.dataset.ts) || 0, now = Math.max(Date.now(), ts + 80000);
  const lines = Array.from({ length: 40 }, (_, i) => `Checked row ${i + 1} of 40`);
  const run = { id: "snapshotrun1", key: k, lane: k, cwd: "/Users/jane/Developer/Work/Acme Maintenance V2", command, head: command,
    startedAt: now - 72000, ...(done ? { endedAt: now - 5000 } : {}), status: done ? "done" : "running", exit: done ? 3 : null, window: true,
    note: done ? { phase: "sent", sentAt: now - 4000 } : { phase: "waiting" } }; // the note to the lane (runnotes.js)
  const prev = { ...run, id: "snapshotrun0", startedAt: now - 79000, endedAt: now - 76000, status: "done", exit: 0, window: false, note: { phase: "sent", sentAt: now - 75000 } };
  const u = ui(k);
  Object.assign(u, { runs: [run, prev], outs: { snapshotrun1: { ...run, text: lines.join("\n") + (done ? "\nERROR: permission denied for table jobs" : "") }, snapshotrun0: { ...prev, text: "40 rows checked" } },
    seen: {}, open: { [ts + "|" + pre]: true }, pick: {}, other: {}, msg: {}, busy: { snapshotrun1: true, snapshotrun0: true } }); // busy: no poll replaces the fakes
  syncRunLines(k);
  cb.scrollIntoView({ block: "center" });
}

module.exports = { snapshotMode, prepare, run };
