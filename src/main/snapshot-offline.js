"use strict";
// Dev snapshot of the phone when the Mac goes away (CR_SNAPSHOT_OFFLINE=1 with CR_SNAPSHOT; SPEC "Phone · When the Mac
// goes away"). The REAL phone page in a hidden 390×844 window, served by a phone server on a free port (a stand-in
// sign-in, read-only calls; `send` is only counted, never reaches a pane). The server is really stopped and started
// again, so the page meets a real unreachable Mac: mid-use (the banner, dimmed rows with "as of", Send when back with a
// held message, Needs the Mac, Why?), the return (Back, the held message going out once), and a relaunch of the page
// while the server is down (the service worker's offline screen, aquarium and plain), then the Mac answering again
// (the app, or the sign-in page when the session is gone). Light and dark. Writes offline-check.json.

const fs = require("fs");
const path = require("path");

const READS = new Set(["snapshot", "transcriptItems", "transcriptPage", "commands", "robots", "dailyRecap", "broadcasts",
  "runs", "deskStatus", "searchChats", "phoneUpdateStatus"]);
const QUIET = new Set(["phoneFocus", "markRead", "broadcastSeen", "activity", "browserUnwatch", "setSetting"]);

async function runOfflineSteps({ wait, errors, dir }) {
  const { nativeTheme, BrowserWindow } = require("electron");
  const { createPhoneServer } = require("./phone/server");
  const real = global.__crSnapshotApi || {};
  const sends = [];
  let signedIn = true, port = 0, srv = null, origin = "";
  const api = new Proxy({}, { get: (_, name) => {
    if (name === "send") return (k, text) => { sends.push({ k, text, at: Date.now() }); return { ok: true }; };
    if (name === "phoneUpdateStatus") return () => ({ run: "snap", page: "snap" });
    if (READS.has(name) && typeof real[name] === "function") return real[name];
    if (QUIET.has(name)) return () => undefined;
    return () => ({ ok: false, error: "Not in the snapshot." });
  } });
  const auth = { session: () => (signedIn ? {} : null), touch() {}, onSignOut() {}, get origin() { return origin; } };
  async function up() { srv = createPhoneServer({ api, auth, port, log: () => {} }); const a = await srv.listen(); port = a.port; origin = `http://127.0.0.1:${port}`; }
  function down() { if (srv) srv.close(); srv = null; }

  const check = {};
  const step = async (name, fn) => { try { await fn(); } catch (e) { errors.push("offline " + name + ": " + e.message); } };
  await up();
  const pw = new BrowserWindow({ show: false, width: 390, height: 844, webPreferences: { contextIsolation: true, sandbox: true } });
  pw.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  pw.webContents.on("console-message", (e) => { if (e.level === "error" || e.level === 3) errors.push("phone: " + String(e.message).slice(0, 300)); });
  const js = (code) => pw.webContents.executeJavaScript(code);
  const shot = async (name) => { pw.webContents.invalidate(); await wait(450); fs.writeFileSync(path.join(dir, name), (await pw.webContents.capturePage()).toPNG()); await require("./snapshot-audit").record(pw.webContents, dir, name); };
  const load = async (url) => { const done = new Promise((r) => { pw.webContents.once("did-finish-load", r); setTimeout(r, 8000); }); pw.loadURL(url).catch(() => {}); await done; };

  await load(origin + "/");
  await wait(3500);
  let lane = null;
  await step("ready", async () => {
    lane = await js(`(roster.find((a) => byKey[a.key]) || roster[0] || {}).key || null`);
    check.lane = lane;
    check.workerReady = await js(`navigator.serviceWorker.ready.then(async (r) => { for (let i = 0; i < 40 && !(await caches.keys()).some((k) => k.startsWith("cr-shell-")); i++) await new Promise((x) => setTimeout(x, 100));
      return { active: !!r.active, caches: await caches.keys() }; })`);
    check.cached = await js(`caches.keys().then(async (ks) => { const c = await caches.open(ks.find((k) => k.startsWith("cr-shell-"))); return (await c.keys()).map((q) => new URL(q.url).pathname); })`);
  });

  for (const look of ["aquarium", "studio"]) {
    for (const mode of ["light", "dark"]) {
      const tag = `${look}-${mode}`;
      nativeTheme.themeSource = mode;
      await step("mid-use " + tag, async () => {
        if (!srv) await up();
        await js(`localStorage.setItem("cr.phone.theme", ${JSON.stringify(look)}); Themer.apply(${JSON.stringify(look)}); goAgents(); window.crConn.tryNow()`);
        await wait(1500);
        down();
        await js(`window.crConn.tryNow()`); await wait(900 + 15000); // past the grace (lib/conn.js GRACE_MS)
        await shot(`offline-agents-${tag}.png`);
        check["agents-" + tag] = await js(`({ state: window.crConn.state(), cls: document.documentElement.className, bar: !document.getElementById("poffline").hidden })`);
        if (tag === "aquarium-light") check.rowAsOf = await js(`(() => { const n = document.querySelector("#rows [data-ag] .ag-n"); return n ? getComputedStyle(n, "::after").content : null; })()`);
        if (lane) {
          // The chat was open before the Mac went away (its transcript is in memory).
          await up(); await js(`window.crConn.tryNow()`); await wait(1200);
          await js(`openHere(${JSON.stringify(lane)})`); await wait(1800);
          down(); await js(`window.crConn.tryNow()`); await wait(900 + 15000);
          await js(`(() => { const k = ${JSON.stringify(lane)}, ta = document.querySelector('[data-ta="' + k + '"]'); ta.value = "Check the deploy when you're back"; ta.dispatchEvent(new Event("input", { bubbles: true })); })()`);
          await wait(300);
          await shot(`offline-chat-typing-${tag}.png`);
          const sendLabel = await js(`document.querySelector('[data-send]').getAttribute("aria-label")`);
          await js(`document.querySelector('[data-send]').click()`); await wait(500);
          await js(`(() => { const ta = document.querySelector('[data-ta="${lane}"]'); ta.value = "Second one"; ta.dispatchEvent(new Event("input", { bubbles: true })); })()`);
          await js(`document.querySelector('[data-send]').click()`); await wait(400);
          await shot(`offline-chat-held-${tag}.png`);
          // Pull the second back with its ×: it must not go out later.
          await js(`[...document.querySelectorAll("[data-unhold]")].pop()?.click()`); await wait(300);
          // Three minutes on: the page's clock moved ahead (the outage's start stays), so "Why?" shows and stays.
          await js(`window.__realNow = Date.now; Date.now = () => window.__realNow() + 3 * 60 * 1000; window.dispatchEvent(new CustomEvent("cr-conn", { detail: window.crConn.state() }))`); await wait(300);
          await js(`document.querySelector("[data-off-why]").click()`); await wait(300);
          await shot(`offline-chat-why-${tag}.png`);
          await js(`Date.now = window.__realNow; true`);
          const blocked = await js(`(() => { const m = document.querySelector("[data-mode]"); if (!m) return null; const before = m.textContent; m.click(); return { toast: document.getElementById("poff-toast")?.textContent || null, unchanged: m.textContent === before }; })()`);
          await wait(200);
          if (tag === "aquarium-light") {
            check.midUse = await js(`(() => { const b = document.getElementById("poffline"), r = b.getBoundingClientRect();
              return { banner: b.textContent.replace(/\\s+/g, " ").trim(), bannerH: Math.round(r.height), bannerW: Math.round(r.width), screen: innerWidth,
                offlineClass: document.documentElement.classList.contains("cr-offline"), held: document.querySelectorAll("[data-unhold]").length,
                heldNote: document.querySelector(".heldnote")?.textContent || null, header: getComputedStyle(document.querySelector("[data-pstatus]"), "::after").content,
                draft: document.querySelector('[data-ta="${lane}"]').value, sendsWhileOffline: null }; })()`);
            check.midUse.sendLabel = sendLabel;
            check.midUse.blocked = blocked;
            check.midUse.sendsWhileOffline = sends.length;
          }
          // Back: the server starts again on the same port; the next try resyncs and the held message goes out once.
          const before = sends.length;
          await up();
          await js(`window.crConn.tryNow()`); await wait(600);
          await shot(`offline-back-${tag}.png`);
          await wait(2600);
          const after = await js(`({ banner: document.getElementById("poffline").hidden, mode: window.crConn.state().mode, held: document.querySelectorAll("[data-unhold]").length })`);
          if (tag === "aquarium-light") check.back = { ...after, sent: sends.slice(before).map((s) => s.text) };
          await js(`(() => { const ta = document.querySelector('[data-ta="${lane}"]'); ta.value = ""; ta.dispatchEvent(new Event("input", { bubbles: true })); goAgents(); })()`);
        }
        // Restarting (an update relaunch): no offline banner under the veil.
        if (tag === "aquarium-light") {
          down();
          await js(`window.crConn.restarting(true); window.crConn.tryNow()`); await wait(800);
          check.restarting = await js(`({ mode: window.crConn.state().mode, bannerHidden: document.getElementById("poffline").hidden })`);
          await js(`window.crConn.restarting(false)`);
          await up(); await js(`window.crConn.tryNow()`); await wait(1200);
        }
      });
      await step("launch offline " + tag, async () => {
        if (!srv) await up();
        await js(`localStorage.setItem("cr.phone.lastSeen", String(Date.now() - 7 * 60 * 1000))`);
        down();
        await load(origin + "/");
        await wait(1500);
        await shot(`offline-launch-${tag}.png`);
        if (mode === "light") {
          check["launch-" + look] = await js(`({ title: document.getElementById("title")?.textContent, last: document.getElementById("last")?.textContent,
            tip: document.getElementById("tip")?.textContent, skin: document.documentElement.dataset.skin || null, aq: document.body.classList.contains("aq"),
            sideways: document.documentElement.scrollWidth > innerWidth, url: location.pathname })`);
        }
        await up();
        await js(`document.getElementById("now").click()`);
        await wait(2500);
        await wait(3000);
        if (mode === "light") check["return-" + look] = await js(`({ app: !!document.getElementById("rows"), offlineScreen: !!document.getElementById("now") })`);
      });
    }
  }
  // No remembered look: the plain screen in the system's mode. Then the Mac back but the session gone: the sign-in page.
  nativeTheme.themeSource = "light";
  await step("plain + signed out", async () => {
    await js(`localStorage.removeItem("cr.phone.look"); localStorage.removeItem("cr.phone.theme")`);
    down();
    await load(origin + "/"); await wait(1200);
    await shot("offline-launch-plain-light.png");
    check.plain = await js(`({ skin: document.documentElement.dataset.skin || null, title: document.getElementById("title")?.textContent })`);
    signedIn = false;
    await up();
    await js(`document.getElementById("now").click()`); await wait(3500);
    check.signedOutReturn = await js(`({ signin: !!document.getElementById("go"), text: document.body.innerText.slice(0, 80) })`);
    signedIn = true;
  });
  check.totalSends = sends.map((s) => s.text);
  pw.destroy();
  down();
  fs.writeFileSync(path.join(dir, "offline-check.json"), JSON.stringify(check, null, 1));
}

module.exports = { runOfflineSteps };
