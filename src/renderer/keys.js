"use strict";
// Keyboard: ⌘1–⌘9 open the Nth agent (sidebar order) in the focused pane, ⌘K Find (search.js), ⌘[ and ⌘]
// move focus between splits, ⌘J opens and closes Notes, ⌃⌘S hides and shows the left sidebar, ⌘W closes the focused split (main catches it first); with one pane it closes the window, only where closing keeps Control Room running in the menu bar.
// Only ⌘ combos, so typing in a composer is never interrupted.

function focusComposer(k) { document.querySelector(`[data-ta="${CSS.escape(k)}"], [data-lkta="${CSS.escape(k)}"]`)?.focus({ preventScroll: true }); }

function openByKey(k, split) {
  closeFind(false);
  if (bc.open) closeBc();
  if (split) openSplit(k); else openHere(k);
  focusComposer(k);
}

function focusSplit(step) {
  if (panes.length < 2) return;
  const i = Math.max(0, panes.indexOf(focusedId)), k = panes[(i + step + panes.length) % panes.length];
  focus(k); renderRail(); refreshPanes(); focusComposer(k);
}

function closeFocusedSplit() {
  if (panes.length < 2 || !focusedId) { // one pane: the window itself, never a quit (SPEC "Menu bar icon" › "A Mac with a window")
    if (CRSettings.closePick(settings) === "menubar" && window.cr.closeWindow) window.cr.closeWindow();
    return;
  }
  closeSplit(focusedId, () => focusedId && focusComposer(focusedId));
}

// ---------- keys ----------

window.addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  if (e.metaKey && e.ctrlKey && !e.altKey && !e.shiftKey && e.code === "KeyS") { e.preventDefault(); if (typeof railToggle === "function") railToggle(); return; } // ⌃⌘S hides/shows the sidebar (app.js)
  if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
  if (/^[1-9]$/.test(e.key)) {
    const a = CRUi.sidebarOrder(roster)[Number(e.key) - 1];
    if (a) { e.preventDefault(); openByKey(a.key, false); }
    return;
  }
  if (e.key.toLowerCase() === "k") { e.preventDefault(); toggleFind(); return; }
  if (e.key.toLowerCase() === "j") { e.preventDefault(); if (typeof ntToggle === "function") ntToggle(); return; } // Notes (notes.js)
  if (e.key === "[" || e.key === "]") { e.preventDefault(); focusSplit(e.key === "[" ? -1 : 1); return; }
  if (e.key.toLowerCase() === "w") { e.preventDefault(); closeFocusedSplit(); } // main normally catches it first
}, true);

// Text size (main catches the keys: main.js before-input-event). An image open in the file viewer takes them as its
// own zoom (files.js); anywhere else the whole window steps and the step is kept on this Mac (settings.zoom).
function winZoom(act) {
  if (typeof fcViewer !== "undefined" && fcViewer && fcViewer.zoom) { fcViewer.zoom.act(act === "reset" ? "fit" : act); return; }
  const z = CRSizes.zoomStep(settings.zoom, act === "in" ? 1 : act === "out" ? -1 : 0);
  if (z === (CRSizes.validZoom(settings.zoom) ? settings.zoom : 1)) return;
  settings.zoom = z; window.cr.setSetting("zoom", z);
  if (typeof smZoomMark === "function") smZoomMark(document); // Settings › Appearance, when open, shows the new step
}

window.cr.onShortcut((name) => {
  if (name === "close-split") { if (fd.el) closeFind(); else closeFocusedSplit(); }
  else if (name.startsWith("zoom-")) winZoom(name.slice(5));
});
