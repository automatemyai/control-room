"use strict";
// Dev snapshot of the aquarium's plan-limit states (CR_SNAPSHOT_AQUARIUM=1 with CR_SNAPSHOT): FAKE limit only, set in
// the page (window.__fakeLimit over snapshot.limit, so the real path runs: account.js → themer.js extras → the scene),
// plus one lane faked as cut off ("Paused · resets 5:00 PM"). Per mode: the session limit, the weekly limit, a tapped
// fish, the revival mid-play and the tank after it; then the same at phone width (the .app drawn into a 390×844 box:
// the rail over the tank at phone size; the phone page itself is not served here). Nothing is clicked that sends.

const fs = require("fs");
const path = require("path");

const CENTRAL = require("../lib/central.js");
const TZ_NOTE = `Times are ${CENTRAL.label}: the session resets later today (no weekday), the week next Wed 7:00 PM.`;

async function runAquariumSteps({ win, wait, shot, errors, dir }) {
  const { nativeTheme } = require("electron");
  const js = (code) => win.webContents.executeJavaScript(code);
  const now = Date.now();
  // Today 5:00 PM Central, or the next one; the week's reset the next Wednesday 7:00 PM Central.
  const at = await js(`(() => { const p = (ms) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: ${JSON.stringify(CENTRAL.TZ)}, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    const central = (y, m, d, h) => { let t = Date.UTC(y, m - 1, d, h) + 6 * 3600000; for (let i = 0; i < 2; i++) { const q = p(t); t += Date.UTC(y, m - 1, d, h) - Date.UTC(+q.year, +q.month - 1, +q.day, +q.hour, +q.minute); } return t; };
    const q = p(${now}); let five = Math.ceil((${now} + 30 * 60000) / 1800000) * 1800000; // a same-day reset (no weekday), like a real 5-hour window
    let wk = central(+q.year, +q.month, +q.day, 19); while (wk <= ${now} || p(wk).weekday !== "Wed") wk += 86400000;
    return { five, wk }; })()`);
  const SESSION = { scope: "session", resetsAt: at.five, since: now - 600000 };
  const WEEK = { scope: "week", resetsAt: at.wk, since: now - 600000 };
  // The page keeps the fake limit through main's pushes; lane A reads as cut off by it.
  await js(`window.__fakeLimit = null; window.__aquariumForce = true;
    { const __take = accountTake; accountTake = function (s) { __take(s); acctLimit = window.__fakeLimit; };
      const __ts = takeState; takeState = function (s) { __ts(s); if (window.__fakeLimit && agents.A) agents.A = { ...agents.A, status: "read",
        limit: { ...window.__fakeLimit, at: Date.now() - 300000 } }; }; }
    document.documentElement.style.background = "var(--side)"; closeMenu(); Themer.apply("aquarium"); true`);
  const setLimit = (l) => js(`window.__fakeLimit = ${JSON.stringify(l)}; acctLimit = window.__fakeLimit;
    if (window.__fakeLimit && agents.A) agents.A = { ...agents.A, status: "read", limit: { ...window.__fakeLimit, at: Date.now() - 300000 } };
    else if (agents.A) agents.A = { ...agents.A, limit: null };
    renderRail(); if (window.__aquarium) __aquarium.restart(); true`);
  const state = () => js(`JSON.stringify(window.__aquarium ? __aquarium.limitState(true) : null)`);
  await wait(2500);
  const report = [];
  // Carry over: the scene's state taken, the scene torn down and mounted fresh (as a reload does), the state put back;
  // the fish must stand where they were (Themer.sceneSnapshot / sceneRestore; SPEC "Updates").
  try {
    await wait(2500);
    const pos = () => js(`JSON.stringify(__aquarium.stats().fish.map((f) => [f.key, f.x, f.y]))`);
    await js(`window.__carry = Themer.sceneSnapshot(); window.__carryPos = __aquarium.stats().fish.map((f) => [f.key, f.x, f.y]); true`);
    await shot("aquarium-carry-before.png");
    const before = await js(`JSON.stringify(window.__carryPos)`);
    await js(`Themer.apply("studio"); Themer.apply("aquarium"); window.__carryOk = Themer.sceneRestore(JSON.parse(JSON.stringify(window.__carry))); true`);
    await wait(160);
    const after = await pos();
    await shot("aquarium-carry-after.png");
    const b = Object.fromEntries(JSON.parse(before).map(([k, x, y]) => [k, [x, y]])), d = JSON.parse(after).map(([k, x, y]) => (b[k] ? Math.hypot(x - b[k][0], y - b[k][1]) : 999));
    report.push(`carry: restored ${await js("window.__carryOk")}, ${d.length} fish, largest move ${Math.round(Math.max(...d))} px in ~0.2 s`);
  } catch (e) { errors.push("aquarium carry: " + e.message); }
  // The tank alone (every surface hidden for one frame): to judge the fish themselves.
  const tank = async (name) => { await js(`document.querySelectorAll(".app > :not(.theme-scene)").forEach((e) => { e.style.visibility = "hidden"; }); true`); await wait(120);
    await shot(name); await js(`document.querySelectorAll(".app > :not(.theme-scene)").forEach((e) => { e.style.visibility = ""; }); true`); };
  const play = async (tag) => {
    await setLimit(SESSION); await wait(11000); await shot(`aquarium-session-${tag}.png`); await tank(`aquarium-session-tank-${tag}.png`); report.push(`session ${tag}: ${await state()}`);
    await setLimit(WEEK); await wait(13000); await shot(`aquarium-week-${tag}.png`); await tank(`aquarium-week-tank-${tag}.png`); report.push(`week ${tag}: ${await state()}`);
    // A tap on a fish: it twitches (the window-level listener, as a real tap).
    const tapped = await js(`(() => { const f = __aquarium.stats().fish.find((x) => x.sp !== "crab"); return f ? __aquarium.tap(f.x, f.y) : false; })()`);
    await wait(180); await shot(`aquarium-week-tap-${tag}.png`); report.push(`tap ${tag}: ${tapped}`);
    await setLimit(null); await wait(650); await tank(`aquarium-revive-${tag}.png`); report.push(`revive ${tag}: ${await state()}`);
    await wait(1400); await tank(`aquarium-revive-flips-${tag}.png`);
    await wait(4500); await shot(`aquarium-after-${tag}.png`); report.push(`after ${tag}: ${await state()}`);
  };
  for (const mode of ["light", "dark"]) {
    nativeTheme.themeSource = mode;
    await wait(800);
    try { await play(mode); } catch (e) { errors.push(`aquarium ${mode}: ${e.message}`); }
  }
  // Phone width: the whole .app in a 390×844 box (fixed at the top left), the rail notice on top of it.
  for (const mode of ["light", "dark"]) {
    nativeTheme.themeSource = mode;
    try {
      await js(`Object.assign(document.querySelector(".app").style, { position: "fixed", left: "0", top: "0", width: "390px", height: "844px" });
        { const st = document.querySelector(".stage"); if (st) st.style.display = "none"; const r = document.querySelector(".rail"); if (r) r.style.width = "390px"; } true`);
      await wait(900);
      const cap = async (name) => { fs.writeFileSync(path.join(dir, name), (await win.webContents.capturePage({ x: 0, y: 0, width: 390, height: 844 })).toPNG()); await require("./snapshot-audit").record(win.webContents, dir, name); };
      await setLimit(SESSION); await wait(11000); await cap(`aquarium-phone-session-${mode}.png`);
      await setLimit(WEEK); await wait(13000); await cap(`aquarium-phone-week-${mode}.png`);
      await setLimit(null); await wait(1300); await cap(`aquarium-phone-revive-${mode}.png`);
      await wait(5500);
      await js(`document.querySelector(".app").removeAttribute("style"); { const st = document.querySelector(".stage"); if (st) st.style.display = ""; const r = document.querySelector(".rail"); if (r) r.style.width = ""; } true`);
    } catch (e) { errors.push(`aquarium phone ${mode}: ${e.message}`); }
  }
  const stats = await js(`JSON.stringify(window.__aquarium ? __aquarium.stats() : null)`);
  fs.writeFileSync(path.join(dir, "aquarium.txt"), [TZ_NOTE, ...report, "stats: " + stats].join("\n"));
  nativeTheme.themeSource = "system";
}

module.exports = { runAquariumSteps };
