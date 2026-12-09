"use strict";
// Dev snapshot of Settings (CR_SNAPSHOT_SETTINGS=1 with CR_SNAPSHOT): the Mac's Settings window on its nav and three
// pages (Appearance, Alerts, Phone), light and dark; then the REAL phone page in a hidden 390×844 window (a phone server on a
// free port, a stand-in sign-in, read-only calls) with its sheet's list and the same two pages. Only the gear and the
// list's own rows (the window's nav) are clicked (they open pages; nothing in a page is clicked). Writes settings-check.json: each
// door's rows as drawn (label and value), so a missing or Mac-only row on the phone shows without opening a PNG.
// CR_SNAPSHOT_ALL_PAGES=1 shoots every page each door lists, not only the defaults.

const fs = require("fs");
const path = require("path");

const READS = new Set(["snapshot", "transcriptItems", "transcriptPage", "commands", "robots", "dailyRecap", "broadcasts",
  "runs", "deskStatus", "searchChats", "phoneUpdateStatus"]);
const QUIET = new Set(["phoneFocus", "markRead", "broadcastSeen", "activity", "browserUnwatch"]);
const PAGES = ["appearance", "alerts", "usage"], MAC_PAGES = [...PAGES, "phone"]; // Phone is the Mac's only (its page has a switch)
const OPEN = `closeMenu(); document.getElementById("settings").click()`;
const PAGE = (id) => `menuEl.querySelector('[data-sm-page="${id}"]').click()`;
const ROWS = `JSON.stringify([...document.querySelectorAll(".settings-menu .sm-glabel, .settings-menu .sm-top")].map((r) =>
  r.matches(".sm-glabel") ? "# " + r.textContent : r.querySelector(".sm-l").textContent + " | " + ((r.querySelector(".sm-v, .rb-badge") || {}).textContent || "")))`;

async function runSettingsSteps({ win, wait, shot, errors, dir }) {
  const { nativeTheme, BrowserWindow } = require("electron");
  const check = {};
  const js = (w, code) => w.webContents.executeJavaScript(code + "; true");
  const rows = async (w) => JSON.parse(await w.webContents.executeJavaScript(ROWS));
  await js(win, `document.documentElement.style.background = "var(--side)"`); // capturePage can't see vibrancy
  for (const mode of ["light", "dark"]) {
    nativeTheme.themeSource = mode;
    await wait(500);
    try {
      await js(win, OPEN); await wait(600); await shot(`settings-${mode}.png`);
      check.mac = await rows(win);
      const ids = process.env.CR_SNAPSHOT_ALL_PAGES ? JSON.parse(await win.webContents.executeJavaScript("JSON.stringify(smPageIds())")) : MAC_PAGES;
      for (const id of ids) { await js(win, `${OPEN}; ${PAGE(id)}`); await wait(500); await shot(`settings-${id === "phone" ? "phonepage" : id}-${mode}.png`); } // "phone" would collide with the phone door's shots
      await js(win, "closeMenu()");
    } catch (e) { errors.push("settings mac: " + e.message); }
  }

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
  const pshot = async (name) => { pw.webContents.invalidate(); await wait(700); fs.writeFileSync(path.join(dir, name), (await pw.webContents.capturePage()).toPNG()); };
  try {
    const done = new Promise((r) => { pw.webContents.once("did-finish-load", r); setTimeout(r, 8000); });
    pw.loadURL(origin + "/").catch(() => {}); await done; await wait(3500);
    await js(pw, `goAgents()`);
    for (const mode of ["light", "dark"]) {
      nativeTheme.themeSource = mode;
      await wait(500);
      try {
        await js(pw, OPEN); await wait(600); await pshot(`settings-phone-${mode}.png`);
        check.phone = await rows(pw);
        const ids = process.env.CR_SNAPSHOT_ALL_PAGES ? JSON.parse(await pw.webContents.executeJavaScript("JSON.stringify(smPageIds())")) : PAGES;
        for (const id of ids) { await js(pw, `${OPEN}; ${PAGE(id)}`); await wait(500); await pshot(`settings-phone-${id}-${mode}.png`); }
        await js(pw, "closeMenu()");
      } catch (e) { errors.push("settings phone: " + e.message); }
    }
  } catch (e) { errors.push("settings phone: " + e.message); }
  pw.destroy(); srv.close();
  fs.writeFileSync(path.join(dir, "settings-check.json"), JSON.stringify(check, null, 1));
}

module.exports = { runSettingsSteps };
