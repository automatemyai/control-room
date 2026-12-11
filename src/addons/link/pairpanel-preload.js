"use strict";
// The pairing panel's door to main (pairpanel.js): one ask, two things heard, one close. Nothing else of the app.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("pp", {
  open: () => ipcRenderer.invoke("pp:open"),            // → { ok, code, expiresAt, name, host } | { ok: false, error }
  close: () => ipcRenderer.send("pp:close"),
  onLinked: (fn) => ipcRenderer.on("pp:linked", (_e, name) => fn(String(name || ""))),
  onEnded: (fn) => ipcRenderer.on("pp:ended", () => fn()),
});
