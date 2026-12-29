"use strict";
// Dev snapshot of Settings (CR_SNAPSHOT_SETTINGS=1 with CR_SNAPSHOT): the Mac's Settings window on its nav and three
// pages (Appearance, Alerts, Phone), light and dark; then the REAL phone page in a hidden 390×844 window (a phone server on a
// free port, a stand-in sign-in, read-only calls) with its sheet's list and the same two pages. Only the gear and the
// list's own rows (the window's nav) are clicked (they open pages; nothing in a page is clicked). Writes settings-check.json: each
// door's rows as drawn (label and value), so a missing or Mac-only row on the phone shows without opening a PNG.
// CR_SNAPSHOT_ALL_PAGES=1 shoots every page each door lists, not only the defaults.

const { moveView } = require("../lib/moveview");
const fs = require("fs");
const path = require("path");

const READS = new Set(["snapshot", "transcriptItems", "transcriptPage", "commands", "robots", "dailyRecap", "broadcasts",
  "runs", "deskStatus", "searchChats", "phoneUpdateStatus", "selfCheckView", "whatsNew"]);
const QUIET = new Set(["phoneFocus", "markRead", "broadcastSeen", "activity", "browserUnwatch"]);
// Settings › Updates has nothing to show on a dev run: light gets a checked "Up to date" and the move on offer, dark an
// update to get and a move that stopped short.
const UPD = (mode) => `update = { kind: "none", id: "snap", version: "0.1.14"${mode === "dark" ? ', source: { state: "available", id: "0.1.15" }' : ""} }; updCheck = { ok: true }; updMove = ${JSON.stringify(mode === "dark" ? moveView({ said: { state: "taken", stuck: true, why: "None of your agents has shown up here yet." } }) : moveView({ offered: true }))}; 0`;
const PAGES = ["appearance", "alerts", "usage"], MAC_PAGES = [...PAGES, "phone"]; // Phone is the Mac's only (its page has a switch)
const OPEN = `closeMenu(); document.getElementById("settings").click()`;
const PAGE = (id) => `menuEl.querySelector('[data-sm-page="${id}"]').click()`;
const ROWS = `JSON.stringify([...document.querySelectorAll(".settings-menu .sm-glabel, .settings-menu .sm-top")].map((r) =>
  r.matches(".sm-glabel") ? "# " + r.textContent : r.querySelector(".sm-l").textContent + " | " + ((r.querySelector(".sm-v, .rb-badge") || {}).textContent || "")))`;

// Dev servers: the snapshot runs none, so the page is drawn from two made-up ones (one on, one off).
const DEV = `{ const t = devsrvTake; devsrvTake = (s) => t({ ...s, devServers: [
  { id: "shop", name: "Shop app", port: 3000, phase: "running", running: true, ours: true, words: "In use" },
  { id: "docs", name: "Docs site", port: 4000, phase: "stopped", running: false, ours: false, words: "Off" }] }); devsrvTake({}); }`;

// Robots › the first robot's page, then the header's Back (the page's one header carries both).
const ROBOT = `document.querySelector(".settings-menu [data-rb-open]")?.click()`;
const BACK = `document.querySelector(".settings-menu [data-sm-back]")?.click()`;
// A row whose dialog draws inside Settings (looked at, never confirmed): Phone › Forget phones…, the account screen.
// Appearance's two Aquarium rows, shown without switching the theme.
const AQ = `document.querySelector(".settings-menu .sm-aq").hidden = false`;
const INSIDE = { phone: `[data-phone="forget"]`, account: `[data-acct-screen]`, desk: `[data-desk-link], [data-mi-key]` };
const BANNER = `{ const b = document.createElement("button"); b.setAttribute("data-sc-open", ""); document.body.appendChild(b); b.click(); b.remove(); }`;
const ROW = (sel) => `document.querySelector('.settings-menu .sm-sec ${sel.split(", ").join("', '.settings-menu .sm-sec ")}')?.click()`;

async function runSettingsSteps({ win, wait, shot, errors, dir }) {
  const { nativeTheme, BrowserWindow } = require("electron");
  const check = {};
  const js = (w, code) => w.webContents.executeJavaScript(code + "; true");
  const rows = async (w) => JSON.parse(await w.webContents.executeJavaScript(ROWS));
  await js(win, `document.documentElement.style.background = "var(--side)"`); // capturePage can't see vibrancy
  await js(win, DEV);
  for (const mode of ["light", "dark"]) {
    nativeTheme.themeSource = mode;
    await wait(500);
    try {
      await js(win, OPEN); await wait(600); await shot(`settings-${mode}.png`);
      check.mac = await rows(win);
      const ids = process.env.CR_SNAPSHOT_ALL_PAGES ? JSON.parse(await win.webContents.executeJavaScript("JSON.stringify(smPageIds())")) : MAC_PAGES;
      for (const id of ids) { if (id === "updates") await js(win, UPD(mode)); await js(win, `${OPEN}; ${PAGE(id)}`); await wait(500); await shot(`settings-${id === "phone" ? "phonepage" : id}-${mode}.png`); // "phone" would collide with the phone door's shots
        if (id === "appearance") { await js(win, AQ); await wait(200); await shot(`settings-appearance-aq-${mode}.png`); }
        if (INSIDE[id]) { await js(win, ROW(INSIDE[id])); await wait(600); await shot(`settings-${id}-inside-${mode}.png`); await js(win, BACK); await wait(300); await shot(`settings-${id}-inside-back-${mode}.png`); }
        if (id === "mac") { await js(win, ROBOT); await wait(400); await shot(`settings-mac-robot-${mode}.png`); await js(win, BACK); await wait(300); await shot(`settings-mac-robot-back-${mode}.png`); } }
      await js(win, "closeMenu()");
      // The self-check banner sits outside Settings: a real click on one (a stand-in button, the same listener) must
      // leave Settings open on Self-check once the click has passed.
      await js(win, BANNER); await wait(500);
      check.banner = await win.webContents.executeJavaScript(`(menuEl && menuEl.querySelector(".sm-pane") || {}).dataset?.page || ""`);
      await shot(`settings-banner-${mode}.png`);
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
  const pshot = async (name) => { pw.webContents.invalidate(); await wait(700); fs.writeFileSync(path.join(dir, name), (await pw.webContents.capturePage()).toPNG()); await require("./snapshot-audit").record(pw.webContents, dir, name); };
  try {
    const done = new Promise((r) => { pw.webContents.once("did-finish-load", r); setTimeout(r, 8000); });
    pw.loadURL(origin + "/").catch(() => {}); await done; await wait(3500);
    await js(pw, `goAgents()`); await js(pw, DEV);
    for (const mode of ["light", "dark"]) {
      nativeTheme.themeSource = mode;
      await wait(500);
      try {
        await js(pw, OPEN); await wait(600); await pshot(`settings-phone-${mode}.png`);
        check.phone = await rows(pw);
        const ids = process.env.CR_SNAPSHOT_ALL_PAGES ? JSON.parse(await pw.webContents.executeJavaScript("JSON.stringify(smPageIds())")) : PAGES;
        for (const id of ids) { if (id === "updates") await js(pw, UPD(mode)); await js(pw, `${OPEN}; ${PAGE(id)}`); await wait(500); await pshot(`settings-phone-${id}-${mode}.png`);
          if (id === "appearance") { await js(pw, AQ); await wait(200); await pshot(`settings-phone-appearance-aq-${mode}.png`); }
          if (INSIDE[id]) { await js(pw, ROW(INSIDE[id])); await wait(600); await pshot(`settings-phone-${id}-inside-${mode}.png`); await js(pw, BACK); await wait(300); await pshot(`settings-phone-${id}-inside-back-${mode}.png`); }
          if (id === "mac") { await js(pw, ROBOT); await wait(400); await pshot(`settings-phone-mac-robot-${mode}.png`); await js(pw, BACK); await wait(300); await pshot(`settings-phone-mac-robot-back-${mode}.png`); } }
        await js(pw, "closeMenu()");
      } catch (e) { errors.push("settings phone: " + e.message); }
    }
  } catch (e) { errors.push("settings phone: " + e.message); }
  pw.destroy(); srv.close();
  fs.writeFileSync(path.join(dir, "settings-check.json"), JSON.stringify(check, null, 1));
}

module.exports = { runSettingsSteps };
