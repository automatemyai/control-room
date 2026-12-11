"use strict";
// Dev snapshot of the Browser live view and the row's activity pill (CR_SNAPSHOT_BROWSER=1 with CR_SNAPSHOT and
// CR_SNAPSHOT_OPEN=<a lane>). Renderer state only: the browser list, the frame asks (browserview.js bvApi) and a few
// rows' helpers/tasks/wait are faked in the page, so no registry is read, no DevTools port is touched and no real
// browser is shown. The Mac window, then the REAL phone page in a second hidden window, served by a phone server on
// 127.0.0.1 (a random port, a stand-in sign-in that only this snapshot uses, read-only calls only). Writes PNGs and
// browser-check.json (measured layout facts).

const fs = require("fs");
const path = require("path");

// Runs in either page: fakes the list, the frames, and a few rows' activity.
const FAKE = `(() => {
  const svg = (host, tint) => "data:image/svg+xml;base64," + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800">' +
    '<rect width="1280" height="800" fill="#f6f7f9"/><rect width="1280" height="64" fill="' + tint + '"/>' +
    '<text x="32" y="42" font-family="Helvetica" font-size="26" fill="#fff">' + host + '</text>' +
    '<rect x="32" y="104" width="300" height="660" rx="10" fill="#e3e6eb"/>' +
    [0, 1, 2, 3, 4, 5].map((i) => '<rect x="372" y="' + (104 + i * 110) + '" width="876" height="88" rx="10" fill="#fff" stroke="#dde1e6"/>').join("") + '</svg>');
  const now = Date.now();
  window.__bvFake = {
    list: [
      { id: "40002-assistant-ledgerly-acme", chat: "A", robot: null, owner: "Lane A", login: "assistant-ledgerly-acme", name: "Ledgerly", startedAt: now - 600000, off: false, noview: false, host: "acme.ledgerly.example", tabs: 2 },
      { id: "5151-assistant-power-acme", chat: "C", robot: null, owner: "Lane C", login: "assistant-power-acme", name: "Power", startedAt: now - 600000, off: false, noview: false, host: "power.example.com", tabs: 1 },
      { id: "6161-tourly", chat: "D", robot: null, owner: "Lane D", login: "tourly", name: "TourLy", startedAt: now - 600000, off: false, noview: true, host: "", tabs: 0 },
      { id: "7171-hvac", chat: null, robot: "com.example.hvac-nightly", owner: "com.example.hvac-nightly", login: "hvac", name: "HVAC", startedAt: now - 300000, off: false, noview: false, host: "power.example.com", tabs: 1 },
      { id: "8181-tourly", chat: null, robot: null, owner: "Your terminal", login: "tourly", name: "TourLy", startedAt: now - 30000, off: true, noview: false, host: "", tabs: 0 },
    ],
    tabs: [{ id: "T1", host: "acme.ledgerly.example" }, { id: "T2", host: "maps.google.com" }],
  };
  const sub = (d) => ({ id: d, description: d, since: now - 60000 });
  const task = (d, browser) => ({ id: d, description: d, since: now - 60000, browser: !!browser });
  const PATCH = {
    A: { bgTasks: [task("Hold a signed-in headless Ledgerly browser", true)], subagents: [] },
    B: { subagents: [sub("Find the invoice bug"), sub("Check the tests")], bgTasks: [] },
    C: { subagents: [sub("Read the bills report")], bgTasks: [] },
    D: { subagents: [sub("Sort leads"), sub("Draft replies")], bgTasks: [task("Watch the sync")], status: "working", waitingOn: { E: now - 120000 } },
    E: { bgTasks: [task("Build"), task("Lint")], subagents: [] },
  };
  bvApi.unwatch = () => {};
  bvApi.frame = async (id, viewer, size, target) => {
    const b = window.__bvFake.list.find((x) => x.id === id);
    if (!b) return { ok: true, state: "closed" };
    if (b.noview) return { ok: true, state: "noview" };
    if (b.off) return { ok: true, state: "off" };
    const tabs = id === "40002-assistant-ledgerly-acme" ? window.__bvFake.tabs : [{ id: "M1", host: b.host }];
    const t = tabs.find((x) => x.id === target) || tabs[0];
    return { ok: true, state: "live", tabs, target: t.id, host: t.host, seq: 1, frame: svg(t.host, t.id === "T2" ? "#2f7d4f" : "#1f5fbf") };
  };
  const realTake = takeState;
  takeState = (s) => {
    const agents = { ...s.agents };
    for (const [k, p] of Object.entries(PATCH)) if (agents[k]) agents[k] = { ...agents[k], ...p, running: true };
    return realTake({ ...s, agents, browsers: window.__bvFake.list });
  };
  window.__bvSet = (patch) => { Object.assign(window.__bvFake.list[0], patch); window.__bvRedraw(); };
  window.__bvRedraw = () => window.cr.snapshot().then((s) => { takeState(s); renderRail(); refreshPanes(); });
  return window.__bvRedraw();
})()`;

// Facts about the rows' pills: present, inside the row, one line.
const ROWS = `(() => Object.fromEntries(["A", "B", "C", "D", "E"].map((k) => {
  const row = document.querySelector('[data-id="' + k + '"], [data-ag="' + k + '"]');
  const p = row && row.querySelector(".act");
  if (!p) return [k, null];
  const a = p.getBoundingClientRect(), r = row.getBoundingClientRect();
  const line = row.querySelector(".l2, .ag-p").getBoundingClientRect(), edge = Math.min(r.right, line.right) + 0.5;
  const chips = [...row.querySelectorAll(".waitchip, .act, .mail")].map((c) => ({ c: c.className.split(" ")[0], right: c.getBoundingClientRect().right, h: Math.round(c.getBoundingClientRect().height) }));
  return [k, { text: p.textContent.trim(), icons: p.classList.contains("act-icons"), inside: a.right <= r.right + 0.5 && a.left >= r.left,
    allFit: chips.every((c) => c.right <= edge), heights: chips.map((c) => c.c + ":" + c.h).join(" "), clipped: p.scrollWidth > p.clientWidth + 1 }];
})))()`;

// Facts about each open chat header's pill (app.js headActHtml): the visible form, its words and title against the row's,
// inside the header and the pane, the status words still beside it.
const HEAD = `(() => [...document.querySelectorAll(".pane[data-pane]")].map((p) => {
  const k = p.dataset.pane, h = p.querySelector("[data-pact]"), head = p.querySelector(".pane-head, .phead"), st = p.querySelector("[data-pstatus]");
  if (!h) return { k, none: true };
  const vis = [...h.querySelectorAll(".act")].filter((e) => e.offsetParent && e.getBoundingClientRect().width);
  const row = document.querySelector('[data-id="' + k + '"] .act, [data-ag="' + k + '"] .act');
  const pr = p.getBoundingClientRect(), hr = head.getBoundingClientRect();
  return { k, w: Math.round(pr.width), shown: vis.length, text: vis.map((e) => e.textContent.trim()).join("|"), icons: vis.some((e) => e.classList.contains("act-icons")),
    sameTitleAsRow: row ? (vis[0] && vis[0].title) === row.title : null, rowText: row ? row.textContent.trim() : null,
    inside: vis.every((e) => { const r = e.getBoundingClientRect(); return r.left >= pr.left && r.right <= pr.right + 0.5 && r.top >= hr.top - 0.5 && r.bottom <= hr.bottom + 0.5; }),
    clipped: vis.some((e) => e.scrollWidth > e.clientWidth + 1), headH: Math.round(hr.height),
    status: st ? st.textContent : null, statusW: st ? Math.round(st.getBoundingClientRect().width) : null };
}))()`;

// The phone page, served the way the phone door serves it, with a stand-in sign-in and read-only calls only.
const READS = new Set(["snapshot", "transcriptItems", "transcriptPage", "commands", "robots", "dailyRecap", "broadcasts",
  "runs", "deskStatus", "searchChats"]);
const QUIET = new Set(["phoneFocus", "markRead", "broadcastSeen", "activity", "browserUnwatch"]);
async function phoneHarness() {
  const { createPhoneServer } = require("./phone/server");
  const real = global.__crSnapshotApi || {};
  const api = new Proxy({}, { get: (_, name) => {
    if (READS.has(name) && typeof real[name] === "function") return real[name];
    if (QUIET.has(name)) return () => undefined;
    return () => ({ ok: false, error: "Not in the snapshot." });
  } });
  let origin = "";
  const auth = { session: () => ({}), touch() {}, onSignOut() {}, get origin() { return origin; } };
  const srv = createPhoneServer({ api, auth, port: 0, log: () => {} });
  const a = await srv.listen();
  origin = `http://127.0.0.1:${a.port}`;
  return { srv, url: origin + "/" };
}

async function runBrowserSteps({ win, wait, shot, errors, dir }) {
  const { nativeTheme, BrowserWindow } = require("electron");
  const js = (w, code) => w.webContents.executeJavaScript(code + "; true");
  const val = (w, code) => w.webContents.executeJavaScript(code);
  const check = { mac: {}, phone: {} };
  const step = async (name, fn) => { try { await fn(); } catch (e) { errors.push(name + ": " + e.message); } };
  await js(win, `document.documentElement.style.background = "var(--side)"`);
  await step("fake", async () => { await js(win, FAKE); await wait(1500); });

  // ---------- Mac ----------
  await step("mac open", async () => { await js(win, `openHere("A")`); await wait(1500); });
  for (const mode of ["light", "dark"]) {
    nativeTheme.themeSource = mode; await wait(700);
    await step("mac " + mode, async () => {
      await shot(`mac-rows-card-${mode}.png`);
      if (mode === "light") {
        check.mac.rows = await val(win, ROWS);
        check.mac.card = await val(win, `(() => { const c = document.querySelector('[data-bv-kind="card"]'), comp = c.closest(".pane").querySelector(".composer");
          const a = c.getBoundingClientRect(), b = comp.getBoundingClientRect(), img = c.querySelector("[data-bv-img]");
          return { above: a.bottom <= b.top + 0.5, picture: !img.hidden && img.naturalWidth > 0, words: c.querySelector(".bv-t").textContent }; })()`);
        // Picture-in-picture: drag the tile to the chat's upper left, then back (synthetic pointer events, this page only).
        const drag = (fx, fy) => `(() => { const c = document.querySelector('[data-bv-kind="card"]'), w = c.closest(".log-wrap").getBoundingClientRect(), r = c.getBoundingClientRect();
          const x0 = r.left + r.width / 2, y0 = r.top + r.height / 2, x1 = w.left + w.width * ${fx}, y1 = w.top + w.height * ${fy};
          const ev = (t, x, y) => new PointerEvent(t, { pointerId: 7, isPrimary: true, button: 0, clientX: x, clientY: y, bubbles: true });
          c.dispatchEvent(ev("pointerdown", x0, y0)); c.dispatchEvent(ev("pointermove", (x0 + x1) / 2, (y0 + y1) / 2));
          c.dispatchEvent(ev("pointermove", x1, y1)); c.dispatchEvent(ev("pointerup", x1, y1)); c.click(); })()`;
        await js(win, drag(0.2, 0.3)); await wait(500); await shot("mac-pip-left-light.png");
        check.mac.pip = await val(win, `(() => { const c = document.querySelector('[data-bv-kind="card"]'), wr = c.closest(".log-wrap"), w = wr.getBoundingClientRect(), r = c.getBoundingClientRect();
          return { side: wr.dataset.bvSide, f: Number(wr.style.getPropertyValue("--bv-f")), leftGap: Math.round(r.left - w.left), noOverlay: !document.querySelector(".bv-wrap"),
            stored: JSON.parse(localStorage.getItem("cr.bvPip") || "{}")[c.closest("[data-bv-slot]").dataset.bvSlot] }; })()`);
        await js(win, drag(0.9, 1)); await wait(500);
        check.mac.pipBack = await val(win, `(() => { const wr = document.querySelector('[data-bv-kind="card"]').closest(".log-wrap"); return { side: wr.dataset.bvSide, f: Number(wr.style.getPropertyValue("--bv-f")) }; })()`);
      }
      await js(win, `document.querySelector('[data-bv-kind="card"]').click()`); await wait(1300); await shot(`mac-enlarged-${mode}.png`);
      if (mode === "light") {
        await js(win, `document.querySelectorAll("[data-bv-tab]")[1].click()`); await wait(1200); await shot("mac-enlarged-tab2-light.png");
        check.mac.overlay = await val(win, `({ img: document.querySelector("[data-bv-big]").naturalWidth, tabs: document.querySelectorAll("[data-bv-tab]").length,
          close: !!document.querySelector(".bv-x").offsetParent, back: !!document.querySelector(".bv-back").offsetParent })`);
      }
      await js(win, `document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`); await wait(300);
      if (mode === "light") check.mac.escCloses = await val(win, `!document.querySelector(".bv-wrap")`);
      await js(win, `openHere("D")`); await wait(1200); await shot(`mac-line-${mode}.png`);
      if (mode === "light") check.mac.line = await val(win, `(() => { const c = document.querySelector("[data-bv-card]"); return { kind: c.dataset.bvKind, text: c.textContent.trim(), h: Math.round(c.getBoundingClientRect().height) }; })()`);
      await js(win, `openHere("A")`); await wait(800);
      for (const w of [220, 260]) {
        await js(win, `window.__setRail(${w})`); await wait(800); await shot(`mac-rows-${w}-${mode}.png`);
        if (mode === "light") check.mac["rows" + w] = await val(win, ROWS);
      }
      await js(win, `window.__setRail(272)`); await wait(400);
    });
  }
  nativeTheme.themeSource = "light"; await wait(500);
  await step("mac states", async () => {
    const words = [];
    for (const [name, patch] of [["signing", { off: true, startedAt: Date.now() - 30000 }], ["off", { off: true, startedAt: Date.now() - 600000 }]]) {
      await js(win, `window.__bvSet(${JSON.stringify({ noview: false, ...patch })})`); await wait(900);
      await shot(`mac-state-${name}.png`);
      words.push(await val(win, `(() => { const c = document.querySelector("[data-bv-card]"); return [c.dataset.bvKind, c.textContent.trim()]; })()`));
    }
    await js(win, `window.__bvSet({ off: false, noview: false, startedAt: Date.now() - 600000 })`); await wait(900);
    check.mac.states = words;
  });
  await step("mac robots", async () => {
    await js(win, `(async () => { showRobots(); await new Promise((r) => setTimeout(r, 1200));
      const r = robotsData || { at: Date.now(), robots: [] }; let row = r.robots.find((b) => b.id === "com.example.hvac-nightly");
      if (!row) { row = { id: "com.example.hvac-nightly", name: "HVAC nightly", schedule: "Daily 2:00 AM", lastRun: Date.now(), app: false }; r.robots.unshift(row); }
      Object.assign(row, { health: "running", group: "running", why: "", line: "Running · 2 min" }); r.robots.unshift(r.robots.splice(r.robots.indexOf(row), 1)[0]);
      clearTimeout(robotsTimer); robotsData = r; robotsRedraw(); })()`);
    await wait(1800); await shot("mac-robots.png");
    const other = await val(win, `!!document.querySelector(".rb-group")`);
    // Watch lives on the robot's own page (the grouped list, 2026-11-05 10:10 PM CST).
    await js(win, `robotsGo("com.example.hvac-nightly")`); await wait(1200); await shot("mac-robots-page.png");
    check.mac.robots = { watch: await val(win, `document.querySelectorAll(".bv-watch").length`), other };
    await js(win, `closeRobots(); closeMenu()`); // Robots is a Settings page: closing the panel alone left Settings over the next shots
  });
  // Narrow panes: three, then four splits (A and C have live cards, D the slim line).
  for (const n of [3, 4]) {
    await step(`mac splits ${n}`, async () => {
      await js(win, `openHere("A"); openSplit("C"); openSplit("D")${n === 4 ? `; openSplit("B")` : ""}`); await wait(1800);
      await shot(`mac-splits-${n}.png`);
      check.mac["splits" + n] = await val(win, `[...document.querySelectorAll(".bv-slot")].filter((s) => s.children.length).map((s) => ({ lane: s.dataset.bvSlot,
        w: Math.round(s.getBoundingClientRect().width), sideways: s.scrollWidth > s.clientWidth + 1,
        thumb: s.querySelector(".bv-shot") ? Math.round(s.querySelector(".bv-shot").getBoundingClientRect().width) : null,
        textClipped: [...s.querySelectorAll(".bv-t, .bv-line span")].some((t) => t.scrollWidth > t.clientWidth + 1) }))`);
    });
  }
  // The chat header's pill (app.js headActHtml): A's browser in words; the pane at 300 px (icons with counts); live: A's
  // browser entry gone, so its hold task counts and the header follows the row ("1 task"); the globe in A's header opens
  // the live view; E "2 tasks" beside A. The phone part below shoots E (words) and D (icons) in its header.
  await step("mac head", async () => {
    await js(win, `openHere("E"); for (const k of panes.slice()) if (k !== "E") closeSplit(k); document.getAnimations().forEach((a) => { try { a.finish(); } catch { a.cancel(); } }); true`); await wait(900); // a close ends after its animation: opening A in the same breath lost it
    await js(win, `openSplit("A"); openSplit("D"); true`); await wait(1800);
    for (const mode of ["light", "dark"]) { nativeTheme.themeSource = mode; await wait(700); await shot(`mac-head-${mode}.png`); }
    nativeTheme.themeSource = "light"; await wait(500);
    check.mac.head = await val(win, HEAD);
    await js(win, `{ const st = document.createElement("style"); st.id = "snap-head300"; st.textContent = ".pane { flex: 0 0 300px !important; }"; document.head.appendChild(st); }`); await wait(900);
    for (const mode of ["light", "dark"]) { nativeTheme.themeSource = mode; await wait(700); await shot(`mac-head-300-${mode}.png`); }
    nativeTheme.themeSource = "light"; await wait(500);
    check.mac.head300 = await val(win, HEAD);
    await js(win, `document.getElementById("snap-head300").remove()`);
    await js(win, `window.__bvHeld = window.__bvFake.list.shift(); window.__bvRedraw()`); await wait(1200);
    await shot("mac-head-live-light.png");
    check.mac.headLive = await val(win, HEAD);
    await js(win, `window.__bvFake.list.unshift(window.__bvHeld); window.__bvRedraw()`); await wait(1200);
    check.mac.headBack = await val(win, HEAD);
    await js(win, `[...document.querySelectorAll('[data-pane="A"] [data-pact] [data-bv-lane]')].find((e) => e.offsetParent).click()`); await wait(1300);
    check.mac.headGlobeOpens = await val(win, `!!document.querySelector(".bv-wrap")`);
    await shot("mac-head-globe-light.png");
    await js(win, `document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`); await wait(300);
    await js(win, `openHere("E"); for (const k of panes.slice()) if (k !== "E") closeSplit(k); openSplit("A")`); await wait(1500);
    for (const mode of ["light", "dark"]) { nativeTheme.themeSource = mode; await wait(700); await shot(`mac-head-wide-${mode}.png`); }
    nativeTheme.themeSource = "light"; await wait(500);
    check.mac.headWide = await val(win, HEAD);
  });

  // ---------- the real phone page ----------
  let harness = null, pw = null;
  await step("phone harness", async () => {
    harness = await phoneHarness();
    pw = new BrowserWindow({ show: false, width: 390, height: 844, webPreferences: { contextIsolation: true, sandbox: true } });
    pw.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    pw.webContents.on("console-message", (e) => { if (e.level === "error" || e.level === 3) errors.push("phone: " + String(e.message).slice(0, 300)); });
    await pw.loadURL(harness.url);
    await wait(3500);
    await js(pw, FAKE); await wait(1500);
  });
  const pshot = async (name) => { pw.webContents.invalidate(); await wait(400); fs.writeFileSync(path.join(dir, name), (await pw.webContents.capturePage()).toPNG()); await require("./snapshot-audit").record(pw.webContents, dir, name); };
  if (pw) {
    for (const mode of ["light", "dark"]) {
      nativeTheme.themeSource = mode; await wait(700);
      await step("phone " + mode, async () => {
        await js(pw, `goAgents()`); await wait(900); await pshot(`phone-rows-${mode}.png`);
        if (mode === "light") check.phone.rows = await val(pw, ROWS);
        await js(pw, `openHere("A")`); await wait(1800); await pshot(`phone-card-${mode}.png`);
        if (mode === "light") check.phone.card = await val(pw, `(() => { const c = document.querySelector('[data-bv-kind="card"]'), comp = c.closest(".pane").querySelector(".composer");
          const a = c.getBoundingClientRect(), b = comp.getBoundingClientRect(); return { above: a.bottom <= b.top + 0.5, w: Math.round(a.width), screen: innerWidth,
          picture: !c.querySelector("[data-bv-img]").hidden }; })()`);
        await js(pw, `document.querySelector('[data-bv-kind="card"]').click()`); await wait(1500); await pshot(`phone-enlarged-${mode}.png`);
        // Double-tap's 2× at a point a third of the way down the picture, then back to fit.
        await js(pw, `{ const r = document.querySelector("[data-bv-big]").getBoundingClientRect(); bvZoomTo(2, r.left + r.width * 0.3, r.top + r.height * 0.3); }`);
        await wait(500); await pshot(`phone-enlarged-2x-${mode}.png`);
        if (mode === "light") check.phone.zoom2 = await val(pw, `(() => { const i = document.querySelector("[data-bv-big]").getBoundingClientRect(), s = document.querySelector("[data-bv-stage]").getBoundingClientRect();
          return { z: bvPinch.z, w: Math.round(i.width), stageW: Math.round(s.width), coversX: i.left <= s.left + 0.5 && i.right >= s.right - 0.5 }; })()`);
        await js(pw, `bvZoomReset()`); await wait(300);
        if (mode === "light") {
          check.phone.enlarged = await val(pw, `(() => { const i = document.querySelector("[data-bv-big]").getBoundingClientRect(), b = document.querySelector(".bv-back");
            return { imgW: Math.round(i.width), screen: innerWidth, back: !!b.offsetParent, backH: Math.round(b.getBoundingClientRect().height), backLeft: Math.round(b.getBoundingClientRect().left),
              closeHidden: !document.querySelector(".bv-x").offsetParent }; })()`);
          pw.setSize(844, 390); await wait(900); await pshot("phone-enlarged-landscape.png");
          check.phone.landscape = await val(pw, `(() => { const i = document.querySelector("[data-bv-big]").getBoundingClientRect(); return { w: Math.round(i.width), h: Math.round(i.height), sw: innerWidth, sh: innerHeight }; })()`);
          pw.setSize(390, 844); await wait(900);
        }
        await js(pw, `back()`); await wait(700);
        if (mode === "light") check.phone.backClosesOverlayOnly = await val(pw, `({ overlay: !!document.querySelector(".bv-wrap"), view: document.body.dataset.pv })`);
        await js(pw, `openHere("E")`); await wait(1500); await pshot(`phone-head-${mode}.png`);
        if (mode === "light") check.phone.headE = await val(pw, HEAD);
        await js(pw, `openHere("D")`); await wait(1500); await pshot(`phone-line-${mode}.png`);
        if (mode === "light") check.phone.headD = await val(pw, HEAD);
        if (mode === "light") check.phone.line = await val(pw, `(() => { const c = document.querySelector("[data-bv-card]"); return { kind: c.dataset.bvKind, text: c.textContent.trim(), h: Math.round(c.getBoundingClientRect().height) }; })()`);
      });
    }
    pw.destroy();
  }
  if (harness) harness.srv.close();
  fs.writeFileSync(path.join(dir, "browser-check.json"), JSON.stringify(check, null, 1));
}

module.exports = { runBrowserSteps };
