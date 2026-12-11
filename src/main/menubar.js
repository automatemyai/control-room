"use strict";
// The menu bar icon of a Mac with no window (SPEC "Menu bar icon"): the one thing on screen there. A template glyph
// (src/icons/menubar, tinted by macOS for a light or dark bar) and a menu: a status line, Show Pairing Code…, the
// update row, Restart, Quit. The rows' words are lib/menubar.js; this draws them and hands each click to main.
// The menu is set again only when its words moved (refresh rides main's state push).
// deps: { Tray, Menu, nativeImage (Electron's), iconFile, onClick(id, row) }

const M = require("../lib/menubar");

function createMenuBar({ Tray, Menu, nativeImage, iconFile, onClick = () => {} }) {
  let tray = null, sig = "", last = {};

  function refresh(state) {
    if (!tray) return;
    if (state) last = { ...last, ...state };
    const rows = M.menuModel(last), next = JSON.stringify(rows);
    if (next === sig) return;
    sig = next;
    tray.setContextMenu(Menu.buildFromTemplate(rows.map((r) => (r.sep ? { type: "separator" }
      : { label: r.label, enabled: r.enabled, click: () => { try { onClick(r.id, r); } catch (e) { console.error("menu bar:", e && e.message); } } }))));
  }

  return {
    // → true when the icon is up. A missing picture leaves the Mac without the icon and says so in the log.
    start(state) {
      if (tray) return true;
      const img = nativeImage.createFromPath(iconFile);
      if (img.isEmpty()) { console.error("menu bar: no icon at " + iconFile); return false; }
      img.setTemplateImage(true);
      tray = new Tray(img);
      tray.setToolTip("Control Room");
      refresh(state || {});
      return true;
    },
    refresh,
    stop() { if (tray) { try { tray.destroy(); } catch { /* gone */ } tray = null; sig = ""; } },
    rows: () => M.menuModel(last),
  };
}

module.exports = { createMenuBar };
