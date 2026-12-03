"use strict";
// Bringing the window back (SPEC "Window"): a Dock click or a deep link always ends with the window on screen.
// 2026-11-13 6:37 AM CST: after an Update relaunch the window existed but was never shown (its ready-to-show never
// came), and the Dock click did nothing because `activate` only made a window when none existed. Now a window that
// exists but is hidden or minimized is shown, and a page that loaded but never said ready-to-show is shown anyway.

// reveal(win, create): no window (or a destroyed one) → create(); else restore, show and focus it.
function reveal(win, create) {
  if (!win || win.isDestroyed()) { create(); return "created"; }
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
  return "shown";
}

// showBackstop(win, ms): call once the page has loaded. If the window is still hidden `ms` later, show it.
const BACKSTOP_MS = 4000;
function showBackstop(win, ms = BACKSTOP_MS, later = setTimeout) {
  return later(() => { if (win && !win.isDestroyed() && !win.isVisible()) win.show(); }, ms);
}

module.exports = { reveal, showBackstop };
