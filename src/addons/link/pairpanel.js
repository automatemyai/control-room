"use strict";
// The pairing panel of a Mac with no window (SPEC "Menu bar icon" › Show Pairing Code…): a small window of its own,
// never the full app. It shows what Settings › Devices › Link a Mac… shows: this Mac's address and a 6-digit code for
// 2 minutes. Only the menu bar's click opens it; the code goes to this panel's top frame and nowhere else (never a
// log or a file). Closing the panel closes its code, and only its own: a code opened since by the Terminal command
// (pairdoor.js) is left alone.
// deps: { BrowserWindow, ipcMain, app, nativeTheme (Electron's), link (main.js createLink), me() → { name, host },
//         timers?, now? }

const path = require("path");

const WATCH_MS = 500;
const SETTLE_MS = 3000; // a right code closes the window before the new Mac is saved: wait this long for it
const SIZE = { width: 372, height: 296 };

function createPairPanel({ BrowserWindow, ipcMain, app, nativeTheme, link, me, timers = globalThis, now = Date.now }) {
  let win = null, cur = null; // cur: { code, watch }

  const mine = (e) => !!win && !win.isDestroyed() && e.sender === win.webContents && (!e.senderFrame || e.senderFrame === win.webContents.mainFrame);
  const tell = (channel, payload) => { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); };

  function endCode() {
    if (!cur) return;
    timers.clearInterval(cur.watch);
    link.closePairing(cur.code);
    cur = null;
  }

  // A new code (the panel's first paint, or its "New Code"). → { ok, code, expiresAt, name, host }
  function openCode() {
    endCode();
    const before = new Set(link.peerNames());
    const { code, expiresAt } = link.openPairing();
    const c = { code, watch: null };
    let shutAt = null;
    c.watch = timers.setInterval(() => {
      if (cur !== c) { timers.clearInterval(c.watch); return; }
      const added = link.peerNames().find((n) => !before.has(n));
      if (added) { timers.clearInterval(c.watch); cur = null; tell("pp:linked", added); return; }
      if (link.pairingHolds(code)) return;
      if (shutAt === null) shutAt = now();
      else if (now() - shutAt >= SETTLE_MS) { timers.clearInterval(c.watch); cur = null; tell("pp:ended"); }
    }, WATCH_MS);
    cur = c;
    return { ok: true, code, expiresAt, ...me() };
  }

  ipcMain.handle("pp:open", (e) => (mine(e) ? openCode() : { ok: false, error: "Not from the pairing panel." }));
  ipcMain.on("pp:close", (e) => { if (mine(e)) win.close(); });

  function show() {
    if (win && !win.isDestroyed()) { win.show(); app.focus({ steal: true }); return win; }
    win = new BrowserWindow({
      ...SIZE, useContentSize: true, show: false, center: true,
      resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      title: "Link a Mac", titleBarStyle: "hiddenInset",
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#1b1d1c" : "#ffffff", // the page's --panel: no flash before it paints
      webPreferences: { preload: path.join(__dirname, "pairpanel-preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.once("ready-to-show", () => { if (win && !win.isDestroyed()) { win.show(); app.focus({ steal: true }); } });
    win.on("closed", () => { endCode(); win = null; });
    win.loadFile(path.join(__dirname, "pairpanel.html"));
    return win;
  }

  return { show, close() { if (win && !win.isDestroyed()) win.close(); else endCode(); }, isOpen: () => !!win && !win.isDestroyed(), openCode, endCode };
}

module.exports = { createPairPanel, SETTLE_MS, WATCH_MS, SIZE };
