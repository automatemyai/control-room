"use strict";
// The pairing panel of a Mac with no window (SPEC "Menu bar icon" › Devices › Link a Mac…): a small window of its own,
// never the full app. It shows what Settings › Macs › Link a Mac… shows: this Mac's address and a 6-digit code for
// 2 minutes. Only the menu bar's click opens it; the code goes to this panel's top frame and nowhere else (never a
// log or a file). Closing the panel closes its code, and only its own: a code opened since by the Terminal command
// (pairdoor.js) is left alone.
// The same panel pairs a phone (show("phone"), the menu's Pair a Phone…): the phone door's own 8-character code for
// 5 minutes, by the same rules. One panel, one kind at a time.
// deps: { BrowserWindow, ipcMain, app, nativeTheme (Electron's), link (main.js createLink), me() → { name, host },
//         phone? ({ open() → { code, expiresAt }, holds(code), close(code), ids() → the paired phones' ids, direct }:
//         the phone door's pairing, main.js), timers?, now? }

const path = require("path");

const WATCH_MS = 500;
const SETTLE_MS = 3000; // a right code closes the window before the new Mac is saved: wait this long for it
const SIZE = { width: 372, height: 296 };
const QR_EXTRA = 196; // a phone pairing with the neutral page on (phone.pages): the QR above the code

function createPairPanel({ BrowserWindow, ipcMain, app, nativeTheme, link, me, phone = null, timers = globalThis, now = Date.now }) {
  let win = null, cur = null, kind = "mac"; // cur: { code, watch, src }
  // What each kind opens, and how it knows a device was added since (→ its name, "" for a phone, or null).
  const SRC = {
    mac: () => { const before = new Set(link.peerNames());
      return { open: () => link.openPairing(), holds: link.pairingHolds, close: link.closePairing, added: () => { const n = link.peerNames().find((x) => !before.has(x)); return n === undefined ? null : n; } }; },
    phone: () => { const before = new Set(phone.ids());
      return { open: () => phone.open(), holds: phone.holds, close: phone.close, added: () => (phone.ids().some((x) => !before.has(x)) ? "" : null) }; },
  };

  const mine = (e) => !!win && !win.isDestroyed() && e.sender === win.webContents && (!e.senderFrame || e.senderFrame === win.webContents.mainFrame);
  const tell = (channel, payload) => { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); };

  function endCode() {
    if (!cur) return;
    timers.clearInterval(cur.watch);
    cur.src.close(cur.code);
    cur = null;
  }

  // A new code (the panel's first paint, or its "New Code"). → { ok, kind, code, expiresAt, name, host, direct? }
  function openCode() {
    endCode();
    if (kind === "phone" && !phone) return { ok: false, kind, error: "Phone access isn't set up on this Mac." };
    const src = SRC[kind]();
    const { code, expiresAt, qrImage } = src.open();
    const c = { code, watch: null, src };
    let shutAt = null;
    c.watch = timers.setInterval(() => {
      if (cur !== c) { timers.clearInterval(c.watch); return; }
      const added = src.added();
      if (added !== null) { timers.clearInterval(c.watch); cur = null; tell("pp:linked", added); return; }
      if (src.holds(code)) return;
      if (shutAt === null) shutAt = now();
      else if (now() - shutAt >= SETTLE_MS) { timers.clearInterval(c.watch); cur = null; tell("pp:ended"); }
    }, WATCH_MS);
    cur = c;
    return { ok: true, kind, code, expiresAt, ...me(), ...(kind === "phone" ? { direct: !!phone.direct } : {}),
      ...(kind === "phone" && typeof qrImage === "string" && qrImage.startsWith("data:image/svg+xml;base64,") ? { qrImage } : {}) };
  }

  ipcMain.handle("pp:open", (e) => (mine(e) ? openCode() : { ok: false, error: "Not from the pairing panel." }));
  ipcMain.on("pp:close", (e) => { if (mine(e)) win.close(); });

  const heightOf = (k) => SIZE.height + (k === "phone" && phone && phone.pages ? QR_EXTRA : 0);
  // what: "mac" (Link a Mac…) or "phone" (Pair a Phone…). An open panel asked for the other kind starts over as it.
  function show(what = "mac") {
    const next = what === "phone" ? "phone" : "mac";
    if (win && !win.isDestroyed()) {
      if (next !== kind) { endCode(); kind = next; win.setContentSize(SIZE.width, heightOf(kind)); win.loadFile(path.join(__dirname, "pairpanel.html")); }
      win.show(); app.focus({ steal: true }); return win;
    }
    kind = next;
    win = new BrowserWindow({
      ...SIZE, height: heightOf(kind), useContentSize: true, show: false, center: true,
      resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      title: kind === "phone" ? "Pair a Phone" : "Link a Mac", titleBarStyle: "hiddenInset",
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

  return { show, close() { if (win && !win.isDestroyed()) win.close(); else endCode(); }, isOpen: () => !!win && !win.isDestroyed(), openCode, endCode, kind: () => kind };
}

module.exports = { createPairPanel, SETTLE_MS, WATCH_MS, SIZE };
