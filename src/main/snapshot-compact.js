"use strict";
// Dev snapshot of the compact shortcut (CR_SNAPSHOT_COMPACT=1 with CR_SNAPSHOT and one lane in CR_SNAPSHOT_OPEN): the
// lane's latest reply faked as "Ready to compact." five minutes ago, idle, then the ring's confirm opened, light and dark,
// on the Mac and on the REAL phone page in a hidden 390×844 window (a phone server on a free port, a stand-in sign-in,
// read-only calls; `send` is only counted). Then the usual confirm after a fake later message, for contrast.
// Nothing is clicked. Writes compact-check.json (the confirm's text and buttons per shot, and sends: must be 0).

const fs = require("fs");
const path = require("path");

const READS = new Set(["snapshot", "transcriptItems", "transcriptPage", "commands", "robots", "dailyRecap", "broadcasts",
  "runs", "deskStatus", "searchChats", "phoneUpdateStatus"]);
const QUIET = new Set(["phoneFocus", "markRead", "broadcastSeen", "activity", "browserUnwatch", "setSetting"]);

// Runs inside the page (stringified): the fake sign-off (and, with later, a message after it), then the confirm.
function fakeReady(k, later) {
  /* global agents, items, held, sentPending, showCompactConfirm, COMPACT_NOTE */
  const now = Date.now(), at = now - 5 * 60000;
  agents[k] = { ...agents[k], running: true, status: "read", dialog: null };
  delete held[k]; delete sentPending[k];
  items[k] = [...(items[k] || []), { kind: "user", text: COMPACT_NOTE, ts: at - 60000, id: "snap-cn" },
    { kind: "assistant", text: "Context doc updated: the flush notes and the open D question.\n\nReady to compact.", ts: at, id: "snap-ok" },
    { kind: "stophook", blocked: false, ts: at + 2000 }];
  if (later) items[k].push({ kind: "note", peer: true, text: "Message from B", id: "snap-peer", ts: now - 60000 });
  const btn = document.querySelector('[data-compact="' + CSS.escape(k) + '"]') || document.querySelector(".row") || document.body;
  showCompactConfirm(btn, k);
  const m = document.querySelector(".menu.confirm");
  return m ? { text: m.querySelector("p").textContent, buttons: [...m.querySelectorAll("button")].map((b) => b.textContent) } : null;
}

async function runCompactSteps({ win, wait, shot, errors, dir, k }) {
  const { nativeTheme, BrowserWindow } = require("electron");
  const check = {};
  const K = JSON.stringify(k);
  for (const mode of ["light", "dark"]) {
    nativeTheme.themeSource = mode;
    for (const later of [false, true]) {
      const name = `compact-${later ? "usual" : "ready"}-mac-${mode}`;
      try {
        await win.webContents.executeJavaScript(`closeMenu(); openHere(${K}); true`);
        await wait(1200);
        check[name] = await win.webContents.executeJavaScript(`(${fakeReady})(${K}, ${later})`);
        await wait(500); await shot(name + ".png");
        await win.webContents.executeJavaScript("closeMenu(); true");
      } catch (e) { errors.push(name + ": " + e.message); }
    }
  }

  // The phone: the real page against a phone server whose send is only counted.
  const { createPhoneServer } = require("./phone/server");
  const real = global.__crSnapshotApi || {};
  const sends = [];
  const api = new Proxy({}, { get: (_, name) => {
    if (name === "send") return (key, text) => { sends.push({ key, text }); return { ok: true }; };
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
  try {
    const done = new Promise((r) => { pw.webContents.once("did-finish-load", r); setTimeout(r, 8000); });
    pw.loadURL(origin + "/").catch(() => {}); await done; await wait(3500);
    for (const mode of ["light", "dark"]) {
      nativeTheme.themeSource = mode;
      for (const later of [false, true]) {
        const name = `compact-${later ? "usual" : "ready"}-phone-${mode}`;
        try {
          await js("closeMenu(); true"); await wait(600);
          check[name] = await js(`(${fakeReady})(${K}, ${later})`);
          await js(`document.getAnimations().forEach((a) => { try { a.finish(); } catch { a.cancel(); } }); true`);
          pw.webContents.invalidate(); await wait(700);
          fs.writeFileSync(path.join(dir, name + ".png"), (await pw.webContents.capturePage()).toPNG());
          await require("./snapshot-audit").record(pw.webContents, dir, name + ".png");
        } catch (e) { errors.push(name + ": " + e.message); }
      }
    }
  } catch (e) { errors.push("compact phone: " + e.message); }
  pw.destroy(); srv.close();
  check.sends = sends.length;
  fs.writeFileSync(path.join(dir, "compact-check.json"), JSON.stringify(check, null, 1));
}

module.exports = { runCompactSteps };
