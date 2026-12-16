"use strict";
// Dev snapshot of the phone's spacing (CR_SNAPSHOT_SPACING=1 with CR_SNAPSHOT; ruled 2026-11-05 10:24 PM CST "Spacing
// busted"): the REAL phone page in a hidden 390×844 window (a phone server on a free port, a stand-in sign-in, read-only
// calls), aquarium and studio, dark. A chat faked in the page (replies, steps lines, a short bubble) and the lane list
// scrolled to its end with the meters and the update bar showing. Writes spacing-check.json: each chat block's height,
// the gap to the next, and the list's last row against the top of the meters.

const fs = require("fs");
const path = require("path");

const READS = new Set(["snapshot", "transcriptItems", "transcriptPage", "commands", "robots", "dailyRecap", "broadcasts",
  "runs", "deskStatus", "searchChats", "phoneUpdateStatus"]);
const QUIET = new Set(["phoneFocus", "markRead", "broadcastSeen", "activity", "browserUnwatch", "setSetting"]);

async function runSpacingSteps({ wait, errors, dir }) {
  const { nativeTheme, BrowserWindow } = require("electron");
  const { createPhoneServer } = require("./phone/server");
  const real = global.__crSnapshotApi || {};
  const api = new Proxy({}, { get: (_, name) => {
    if (name === "phoneUpdateStatus") return () => ({ run: "snap", page: "snap" });
    if (READS.has(name) && typeof real[name] === "function") return real[name];
    if (QUIET.has(name)) return () => undefined;
    return () => ({ ok: false, error: "Not in the snapshot." });
  } });
  let origin = "";
  const auth = { session: () => ({}), touch() {}, onSignOut() {}, get origin() { return origin; } };
  const srv = createPhoneServer({ api, auth, port: 0, log: () => {} });
  const a = await srv.listen(); origin = `http://127.0.0.1:${a.port}`;
  const pw = new BrowserWindow({ show: false, width: 390, height: 844, webPreferences: { contextIsolation: true, sandbox: true } });
  pw.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  pw.webContents.on("console-message", (e) => { if (e.level === "error" || e.level === 3) errors.push("phone: " + String(e.message).slice(0, 300)); });
  const js = (code) => pw.webContents.executeJavaScript(code);
  const shot = async (name) => { pw.webContents.invalidate(); await wait(600); fs.writeFileSync(path.join(dir, name), (await pw.webContents.capturePage()).toPNG()); await require("./snapshot-audit").record(pw.webContents, dir, name); };
  const check = {}, inbox = (() => { try { return require("../addons/desk/snapshot-inbox").states(Date.now()).ready; } catch { return null; } })(); // the desk add-on's sample Inbox; none without it
  try {
    const done = new Promise((r) => { pw.webContents.once("did-finish-load", r); setTimeout(r, 8000); });
    pw.loadURL(origin + "/").catch(() => {}); await done; await wait(3500);
    await js(`{ const take = deskTake; deskTake = (s) => take({ ...s, inbox: inboxView }); } true`);
    nativeTheme.themeSource = "dark";
    const lane = await js(`(roster.find((a) => byKey[a.key]) || roster[0] || {}).key || null`);
    check.lane = lane;
    // His home-screen app (status bar style "default"): the page is the screen minus the ~62px status bar, but iOS
    // answers 100lvh with the whole screen. Faked here: navigator.standalone, and the viewport.js probe 62px taller.
    if (process.env.CR_SNAPSHOT_SPACING_STANDALONE) {
      await js(`Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
        for (const d of document.querySelectorAll("body > div[aria-hidden]")) if (d.style.position === "fixed" && d.style.width === "0px") d.style.height = (innerHeight + 62) + "px";
        window.fitViewport(); true`);
      check.standalone = true;
    }
    // The chat's end and the pinned-to-bottom rule (ruled 2026-11-06 6:42-6:48 AM CST, his iPhone: the newest bubble
    // stayed under the composer, scrolling down to it snapped back, the jump button sat over text). Two composer states,
    // one row and tall (the flush's lock note), on a working lane with a helper (the "1 agent" pill), replies streaming.
    if (lane) {
      const L = JSON.stringify(lane);
      await js(`window.logGeom = ${logGeom}; window.chatSetup = ${chatSetup}; window.gesture = ${gesture}; localStorage.setItem("cr.phone.theme", "aquarium"); Themer.apply("aquarium"); openHere(${L}); true`); await wait(1200);
      check.scroll = {};
      for (const state of ["one", "tall"]) {
        check.scroll[state] = await js(`(${scrollProbe})(${L}, ${JSON.stringify(state)})`);
        await shot(`spacing-scroll-${state}-end.png`);
        check.scroll[state].gesture = await js(`gesture(${L})`);
        await shot(`spacing-scroll-${state}-gesture.png`);
      }
      check.scroll.up = await js(`(${scrollUpProbe})(${L})`);
      await shot("spacing-scroll-up.png");
      check.scroll.back = await js(`(${scrollBackProbe})(${L})`);
      await shot("spacing-scroll-back.png");
      check.scroll.pop = await js(`(${sendPopProbe})(${L})`);
      await shot("spacing-send-pop.png");
      check.scroll.popClosed = await js(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        ({ open: !!document.querySelector(".send-pop"), draft: draft(${L}).text })`);
      await js(`draft(${L}).text = ""; flush = window.snapFlush; goAgents(); true`); await wait(600);
    }
    for (const look of (process.env.CR_SNAPSHOT_SPACING_SCROLL_ONLY ? [] : ["aquarium", "studio"])) {
      try {
        await js(`localStorage.setItem("cr.phone.theme", ${JSON.stringify(look)}); Themer.apply(${JSON.stringify(look)}); true`);
        if (lane) {
          await js(`openHere(${JSON.stringify(lane)}); true`); await wait(1200);
          await js(`(${fakeChat})(${JSON.stringify(lane)}); true`); await wait(900);
          await js(`document.getAnimations().forEach((x) => { try { x.finish(); } catch { x.cancel(); } }); true`);
          await shot(`spacing-chat-${look}.png`);
          check[`chat-${look}`] = await js(`(${measureChat})(${JSON.stringify(lane)})`);
          // The same chat muted (page only: nothing is saved), as in his 10:43 PM screenshot.
          await js(`muted[${JSON.stringify(lane)}] = true; refreshPanes(); true`); await wait(600);
          await shot(`spacing-chat-muted-${look}.png`);
          check[`chat-muted-${look}`] = (await js(`(${measureChat})(${JSON.stringify(lane)})`) || {}).title;
          await js(`delete muted[${JSON.stringify(lane)}]; refreshPanes(); true`);
        }
        await js(`goAgents(); (${fakeFoot})(); inboxView = ${JSON.stringify(inbox)}; deskState = { set: true }; renderRail(); true`); await wait(900);
        await js(`document.querySelector(".rail .pscroll").scrollTop = 0; true`); await wait(300);
        await shot(`spacing-list-top-${look}.png`);
        await js(`{ const s = document.querySelector(".rail .pscroll"); s.scrollTop = s.scrollHeight; } true`); await wait(300);
        await shot(`spacing-list-${look}.png`);
        check[`list-${look}`] = await js(`(${measureList})()`);
      } catch (e) { errors.push(`spacing ${look}: ` + e.message); }
    }
  } catch (e) { errors.push("spacing: " + e.message); }
  pw.destroy(); srv.close();
  fs.writeFileSync(path.join(dir, "spacing-check.json"), JSON.stringify(check, null, 1));
}

// Runs inside the page (stringified): the shape of his 10:24 PM screenshot, a reply, a steps line, a reply, ... and
// one long reply with a list; a short bubble of his own.
function fakeChat(k) {
  /* global items, renderLog */
  const now = Date.now();
  const tool = (n, name, i) => ({ kind: "tool", name, summary: "x", toolId: `snapt${n}-${i}`, id: `snapt${n}-${i}`, ts: now - 50000 });
  const run = (n, think, kinds) => [{ kind: "thinking", ms: think, id: "snapth" + n, ts: now - 50000 },
    ...kinds.map((name, i) => tool(n, name, i)), ...kinds.map((_, i) => ({ kind: "result", toolId: `snapt${n}-${i}` }))];
  items[k] = [
    { kind: "user", text: "Ok go", id: "snapu1", ts: now - 60000 },
    { kind: "assistant", text: "My half now, which writes each robot's result to a small file on the Mac that the app can read.", id: "snapa1", ts: now - 55000 },
    ...run(1, 7000, ["Edit", "Edit", "Edit", "Bash", "Bash"]),
    { kind: "assistant", text: "Tests and type-check pass, and Example.com's status file is written. Now I'm adding the doc note and the release entry.", id: "snapa2", ts: now - 40000 },
    ...run(2, 0, ["Read", "Read", "Edit", "Bash"]),
    { kind: "assistant", text: "A doc check flagged my release entry's wording, so I'm fixing it.", id: "snapa3", ts: now - 30000 },
    ...run(3, 2000, ["Edit", "Bash", "SendMessage"]),
    { kind: "assistant", text: "We agreed on a fix and my part is built.\n\n- **How it works:** every robot run now records its result on your Mac.\n- **Other robots:** they don't record results yet.", id: "snapa4", ts: now - 20000 },
    { kind: "user", text: "Thanks", id: "snapu2", ts: now - 10000 },
  ];
  renderLog(k, { forceBottom: true });
}

// Runs inside the page (stringified): where the log's end sits against the composer. lastGap: the last block's bottom
// to the log's visible bottom (>= 0: fully above the composer); fromEnd: px left to scroll (0 = at the end).
function logGeom(k) {
  const el = document.querySelector(`[data-log="${CSS.escape(k)}"]`), comp = el.closest(".pane").querySelector(".composer");
  const kids = [...el.children].filter((c) => c.getBoundingClientRect().height > 0), last = kids[kids.length - 1];
  const lr = el.getBoundingClientRect(), cr = comp.getBoundingClientRect(), br = last.getBoundingClientRect();
  const jump = document.querySelector(`[data-jump="${CSS.escape(k)}"]`), jr = jump.getBoundingClientRect();
  return { scrollTop: Math.round(el.scrollTop), fromEnd: Math.round(el.scrollHeight - el.scrollTop - el.clientHeight),
    logBottom: Math.round(lr.bottom), composerTop: Math.round(cr.top), composerH: Math.round(cr.height),
    lastBottom: Math.round(br.bottom), lastGap: Math.round(lr.bottom - br.bottom), lastText: (last.textContent || "").trim().slice(0, 40),
    jumpShown: jump.classList.contains("show"), jumpBottom: Math.round(jr.bottom), pinned: pinned[k] };
}

// Runs inside the page (stringified): a chat of 28 bubbles; the lane working with one helper (the "1 agent" pill); the
// draft empty; tall: the flush holds the lane (its lock note above the draft).
function chatSetup(k, tall) {
  /* global items, renderLog, agents, flush, refreshPanes, syncComposer, draft */
  const now = Date.now();
  items[k] = [];
  for (let i = 0; i < 14; i++) {
    items[k].push({ kind: "user", text: `Question ${i}: is the newest message visible above the box?`, id: `snapq${i}`, ts: now - 90000 + i * 5000 });
    items[k].push({ kind: "assistant", text: `Answer ${i}. ` + "The message box grew taller and the chat must make room for it. ".repeat(1 + (i % 3)), id: `snapr${i}`, ts: now - 88000 + i * 5000 });
  }
  agents[k] = { ...agents[k], status: "working", since: now - 3000, subagents: [{ id: "snapsub1", label: "Explore", since: now - 2000 }] };
  // The real flush state with this lane's entry replaced (a bare object would miss the fields the flush view reads).
  if (!("snapFlush" in window)) window.snapFlush = flush;
  const real = window.snapFlush || {}, lane = tall ? { group: "flush", stage: "Waiting on commit", tone: "lock" } : { group: "free", stage: null, tone: null };
  flush = tall || window.snapFlush ? { ...real, phase: tall ? "running" : real.phase, lanes: { ...(real.lanes || {}), [k]: lane } } : null;
  draft(k).text = "";
  const ta = document.querySelector("textarea[data-ta]"); if (ta) ta.value = "";
  refreshPanes(); syncComposer(k);
  renderLog(k, { forceBottom: true });
}

// Runs inside the page (stringified): the chat set up, three replies streamed in (one every 300 ms), then his newest
// bubble. Where the log's end sits once settled, and again after scrolling as far down as it goes.
async function scrollProbe(k, state) {
  const el = document.querySelector(`[data-log="${CSS.escape(k)}"]`);
  const frames = (n) => new Promise((r) => { const f = () => (n-- > 0 ? requestAnimationFrame(f) : r()); f(); });
  window.chatSetup(k, state === "tall");
  for (let i = 0; i < 3; i++) {
    await new Promise((r) => setTimeout(r, 300));
    items[k].push({ kind: "assistant", text: `Streaming reply ${i}: this came in while he watched the bottom.`, id: `snaps${state}${i}`, ts: Date.now() });
    renderLog(k); refreshPanes();
  }
  items[k].push({ kind: "user", text: "No it is snapping down even when message box is one line", id: `snapnewest${state}`, ts: Date.now() });
  renderLog(k, { forceBottom: true });
  await frames(3);
  document.getAnimations().forEach((x) => { try { x.finish(); } catch { x.cancel(); } });
  await new Promise((r) => setTimeout(r, 400));
  const settled = window.logGeom(k);
  el.scrollTop = el.scrollHeight + 1000; el.dispatchEvent(new Event("scroll")); await frames(2);
  const lock = document.querySelector(".lock-slot .lockbar");
  return { settled, atMax: window.logGeom(k), lockNote: lock ? { h: Math.round(lock.getBoundingClientRect().height), text: lock.textContent.trim() } : null,
    holdRow: !!document.querySelector(".lock-acts"), pill: (document.querySelector(".pane .hd-act")?.textContent || "").trim() };
}

// Runs inside the page (stringified): his finger on the log. It drags down past the end, back up 150 px, and down again
// (scrollTop moved the way iOS does, through the prototype, so it is not counted), while the lane streams three
// replies, a state push lands, the shell refits and the presence beat goes. Every write the page makes to the log's
// scrollTop meanwhile is counted: on iPhone each one throws the view back to a stale place (the snap). Then he lifts.
async function gesture(k) {
  const el = document.querySelector(`[data-log="${CSS.escape(k)}"]`);
  const tick = () => new Promise((r) => requestAnimationFrame(() => r()));
  const proto = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
  const writes = [];
  Object.defineProperty(el, "scrollTop", { configurable: true, get() { return proto.get.call(this); }, set(v) { writes.push(Math.round(v)); proto.set.call(this, v); } });
  const user = (v) => { proto.set.call(el, v); el.dispatchEvent(new Event("scroll")); };
  const t = (type) => { // a finger in the middle of the chat (touches as the swipe-back handler reads them)
    const e = new Event(type, { bubbles: true }), f = [{ clientX: 200, clientY: 400 }];
    Object.defineProperty(e, "touches", { value: type === "touchend" ? [] : f }); Object.defineProperty(e, "changedTouches", { value: f });
    el.firstElementChild.dispatchEvent(e);
  };
  t("touchstart");
  const max = () => el.scrollHeight - el.clientHeight;
  for (let i = 0; i < 8; i++) { user(proto.get.call(el) - 20); await tick(); }
  items[k].push({ kind: "assistant", text: "Streamed while his finger is down (1).", id: "snapg1" + Date.now(), ts: Date.now() }); renderLog(k);
  // The lock note changing mid-gesture (a flush stage moving on) refits the draft: that fit must wait for the lift.
  const ta = document.querySelector(`textarea[data-ta="${CSS.escape(k)}"]`), taH = ta && ta.style.height;
  if (ta) fitDraft(ta);
  const fitWaited = !!ta && fitLater.has(k) && ta.style.height === taH;
  for (let i = 0; i < 8; i++) { user(proto.get.call(el) + 30); await tick(); }
  items[k].push({ kind: "assistant", text: "Streamed while his finger is down (2).", id: "snapg2" + Date.now(), ts: Date.now() }); renderLog(k); refreshPanes();
  window.fitViewport(); try { await window.crPresence(true, 0); } catch { /* the stand-in answers no */ }
  user(max());
  items[k].push({ kind: "assistant", text: "Streamed while his finger is down (3).", id: "snapg3" + Date.now(), ts: Date.now() }); renderLog(k);
  const during = writes.length;
  t("touchend");
  await new Promise((r) => setTimeout(r, 500));
  document.getAnimations().forEach((x) => { try { x.finish(); } catch { x.cancel(); } });
  await tick();
  delete el.scrollTop;
  return { writesDuringTouch: during, writesAfterLift: writes.length - during, fitWaited, fitDoneAfterLift: !fitLater.has(k), afterLift: window.logGeom(k) };
}

// Runs inside the page (stringified): he scrolls up (small steps, a scroll event each), then while he reads: three
// streamed replies, state pushes, the helper finishing, a shell refit (viewport.js's 100/400/1000 ms settle), the
// presence beat, the draft growing to two lines and back. The block he reads must not move.
async function scrollUpProbe(k) {
  const el = document.querySelector(`[data-log="${CSS.escape(k)}"]`);
  const tick = () => new Promise((r) => requestAnimationFrame(() => r()));
  for (let i = 0; i < 20; i++) { el.scrollTop -= 20; el.dispatchEvent(new Event("scroll")); await tick(); }
  await new Promise((r) => setTimeout(r, 300));
  const before = window.logGeom(k), firstSeen = (() => { const t = el.getBoundingClientRect().top; const b = [...el.children].find((c) => c.getBoundingClientRect().bottom > t); return b && b.dataset.bid; })();
  const offOf = (bid) => { const b = el.querySelector(`[data-bid="${CSS.escape(bid)}"]`); return b ? Math.round(b.getBoundingClientRect().top) : null; };
  const at0 = offOf(firstSeen), moves = [];
  const step = async (name, fn) => { await fn(); await tick(); await tick(); document.getAnimations().forEach((x) => { try { x.finish(); } catch { x.cancel(); } }); await tick(); moves.push([name, offOf(firstSeen) - at0]); };
  for (let i = 0; i < 3; i++) await step("stream" + i, async () => { items[k].push({ kind: "assistant", text: `Streamed while he reads ${i}.`, id: `snapread${i}`, ts: Date.now() }); renderLog(k); });
  await step("state push", () => refreshPanes());
  await step("helper done", () => { agents[k] = { ...agents[k], subagents: [] }; refreshPanes(); });
  await step("refit", async () => { window.fitViewport(); for (const ms of [100, 400, 1000]) await new Promise((r) => setTimeout(() => { window.fitViewport(); r(); }, ms / 4)); });
  await step("presence beat", async () => { try { await window.crPresence(true, 0); } catch { /* the stand-in answers no */ } });
  await step("draft two lines", () => { const ta = document.querySelector("textarea[data-ta]"); ta.value = "a draft\nof two lines"; ta.dispatchEvent(new Event("input", { bubbles: true })); });
  await step("draft cleared", () => { const ta = document.querySelector("textarea[data-ta]"); ta.value = ""; ta.dispatchEvent(new Event("input", { bubbles: true })); });
  await new Promise((r) => setTimeout(r, 400));
  const jump = document.querySelector(`[data-jump="${CSS.escape(k)}"]`), kids = [...el.children], lr = el.getBoundingClientRect(), jr = jump.getBoundingClientRect();
  // The jump pill floats over the log's last 46px (no strip since 2026-11-13); overText is expected true.
  const under = kids.some((c) => { const r = c.getBoundingClientRect(); return r.bottom > jr.top && r.top < jr.bottom && r.top < lr.bottom; });
  return { before, after: window.logGeom(k), firstSeen, moves, jump: { shown: jump.classList.contains("show"), label: jump.textContent.trim(), top: Math.round(jr.top), logBottom: Math.round(lr.bottom), overText: under && jr.top < lr.bottom } };
}

// Runs inside the page (stringified): the "New messages" pill takes him back down, and the next reply is followed.
async function scrollBackProbe(k) {
  const el = document.querySelector(`[data-log="${CSS.escape(k)}"]`);
  const tick = () => new Promise((r) => requestAnimationFrame(() => r()));
  document.querySelector(`[data-jump="${CSS.escape(k)}"]`).click();
  await new Promise((r) => setTimeout(r, 800)); el.dispatchEvent(new Event("scroll")); await tick();
  items[k].push({ kind: "assistant", text: "A reply after he came back down: followed.", id: "snapafter", ts: Date.now() }); renderLog(k);
  await tick(); await tick();
  document.getAnimations().forEach((x) => { try { x.finish(); } catch { x.cancel(); } });
  await new Promise((r) => setTimeout(r, 300));
  return window.logGeom(k);
}

// Runs inside the page (stringified): a held, working lane with text in the box; Send asks (sendpop.js).
async function sendPopProbe(k) {
  window.chatSetup(k, true);
  const ta = document.querySelector("textarea[data-ta]"); ta.value = "Check this before the push"; ta.dispatchEvent(new Event("input", { bubbles: true }));
  const send = document.querySelector(`[data-send="${CSS.escape(k)}"]`);
  send.click();
  await new Promise((r) => setTimeout(r, 200));
  const pop = document.querySelector(".send-pop"), pr = pop && pop.getBoundingClientRect(), sr = send.getBoundingClientRect();
  return { sendAct: send.dataset.act, sendHidden: send.hidden, open: !!pop, items: pop ? [...pop.querySelectorAll("button")].map((b) => b.textContent) : [],
    aboveButton: pop ? Math.round(sr.top - pr.bottom) : null, rightEdges: pop ? [Math.round(pr.right), Math.round(sr.right)] : null };
}

// Runs inside the page (stringified): the meters and the update bar under the list, as on his phone.
function fakeFoot() {
  const u = document.getElementById("usage");
  if (u && u.hidden) {
    u.innerHTML = `<div class="u"><span>Session · 5 hr</span><b>10%</b><i style="--p:10%"></i><em>resets Fri 3:00 AM</em></div>` +
      `<div class="u"><span>Week</span><b>49%</b><i style="--p:49%"></i><em>resets Wed 7:00 PM</em></div>`;
    u.hidden = false;
  }
  const b = document.getElementById("updbar");
  if (b && b.hidden) { b.textContent = "Update ready"; b.hidden = false; }
}

// Runs inside the page (stringified): each chat block's box and the gap to the next one.
function measureChat(k) {
  const log = document.querySelector(`[data-log="${CSS.escape(k)}"]`) || document.querySelector(".log");
  if (!log) return null;
  const comp = document.querySelector(".pane .composer"), cr = comp && comp.getBoundingClientRect();
  const out = { composerBottom: cr && Math.round(cr.bottom), appH: Math.round(document.getElementById("app").getBoundingClientRect().height), winH: innerHeight, blocks: [] };
  const kids = [...log.children].filter((el) => el.getBoundingClientRect().height > 0);
  // The chat header's title (ruled 2026-11-05 10:43 PM CST, a muted lane's name blurred on his iPhone): every
  // filter, opacity and text-shadow on it and its ancestors, and where it sits under the status bar.
  const b = document.querySelector(".pane .phead-t > b"), head = document.querySelector(".pane .phead");
  if (b) {
    const effects = [];
    for (let e = b; e && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.filter !== "none" || cs.opacity !== "1" || cs.textShadow !== "none" || cs.backdropFilter !== "none")
        effects.push({ el: e.tagName + "." + String(e.className).slice(0, 40), filter: cs.filter, opacity: cs.opacity, textShadow: cs.textShadow });
    }
    out.title = { text: b.textContent, top: Math.round(b.getBoundingClientRect().top), color: getComputedStyle(b).color,
      headPadTop: head && getComputedStyle(head).paddingTop, headBg: head && getComputedStyle(head).backgroundColor, effects };
  }
  out.blocks = kids.map((el, i) => {
    const r = el.getBoundingClientRect(), n = kids[i + 1] && kids[i + 1].getBoundingClientRect();
    const step = el.querySelector(".step");
    return { cls: (el.className || el.tagName).slice(0, 30), h: Math.round(r.height), gap: n ? Math.round(n.top - r.bottom) : null,
      stepH: step ? Math.round(step.getBoundingClientRect().height) : undefined };
  });
  return out;
}

// Runs inside the page (stringified): the list scrolled to its end, its last row against the top of the meters.
function measureList() {
  const s = document.querySelector(".rail .pscroll"), rows = [...document.querySelectorAll("#rows [data-ag]")];
  const last = rows[rows.length - 1], foot = document.querySelector(".rail > .usage:not([hidden])") || document.querySelector(".rail > .updbar:not([hidden])");
  const gaps = rows.slice(1).map((r, i) => Math.round(r.getBoundingClientRect().top - rows[i].getBoundingClientRect().bottom));
  const lr = last && last.getBoundingClientRect(), fr = foot && foot.getBoundingClientRect(), sr = s.getBoundingClientRect();
  const app = document.getElementById("app").getBoundingClientRect();
  return { scrollTop: Math.round(s.scrollTop), max: s.scrollHeight - s.clientHeight, lastRowBottom: lr && Math.round(lr.bottom),
    scrollBottom: Math.round(sr.bottom), footTop: fr && Math.round(fr.top), rowGaps: [...new Set(gaps)], appH: Math.round(app.height), winH: innerHeight,
    padBottom: getComputedStyle(s).paddingBottom };
}

module.exports = { runSpacingSteps };
