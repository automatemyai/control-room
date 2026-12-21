"use strict";
// Updates (SPEC "Updates" · Carry over): the view an update hands from this page to the next, on both doors. Loaded
// before update.js; reads app.js / chat.js / phone.js globals only when called (after every script has run).
// Captured: the open chats and the focused one, each chat's place (pinned to the bottom, or the block at the top of
// the view by its stable data-bid plus its pixel offset: chat.js rememberPlace), the phone's screen, the composer the user
// was typing in (and its selection), the veil's pulse phase and the theme scene's own snapshot. Open overlays (a menu,
// the enlarged browser view) are closed cleanly first. A reload keeps it in sessionStorage; a Mac relaunch sends it to
// main with "shown" (update.js) and the next app hands it back once (updateHandoff). Older than 2 minutes: ignored.
// The scene's part is a contract for the theme: Themer.sceneSnapshot() → any JSON, Themer.sceneRestore(state) puts
// each creature back; without them the scene simply starts fresh.
/* global CRViewCarry, panes, focusedId, rememberPlace, logPlaces, restorePlace, renderLog, render, loadItems, items, byKey,
   roster, held, flushHeld, closeMenu, menuEl, openSettingsAt, bvOverlay, bvClose, Themer, PV, openHere, showFlush */

const UPD_CARRY = "cr.updCarry";
let updPulseT0 = null; // when the veil's pulse started (carried over, so it never restarts)

// keepOpen: Settings is left up (an update run from Settings › Updates, update.js updQuiet); quiet goes in the handoff.
function updCapture(keepOpen = false) {
  let settings = null; // Settings' page, read before closeMenu: the Updates page opens again after the update
  try { const el = typeof menuEl !== "undefined" && menuEl && (menuEl.querySelector(".sm-pane") || (menuEl.matches(".menu.settings-menu") ? menuEl : null)); settings = (el && el.dataset && el.dataset.page) || null; } catch { settings = null; }
  if (!keepOpen) { try { closeMenu(); } catch { /* none open */ } }
  try { if (typeof bvOverlay !== "undefined" && bvOverlay) bvClose(true); } catch { /* none open */ }
  const places = {};
  try { panes.forEach(rememberPlace); for (const k of panes) if (logPlaces[k]) places[k] = logPlaces[k]; } catch { /* no chats */ }
  const ta = document.activeElement && document.activeElement.matches?.("textarea[data-ta]") ? document.activeElement : null;
  let scene = null;
  try { if (typeof Themer !== "undefined" && typeof Themer.sceneSnapshot === "function") scene = Themer.sceneSnapshot(); } catch { scene = null; }
  return CRViewCarry.pack({
    panes: typeof panes !== "undefined" ? panes : [], focused: typeof focusedId !== "undefined" ? focusedId : null,
    view: typeof PV !== "undefined" ? PV.view : null, places,
    composer: ta ? { key: ta.dataset.ta, start: ta.selectionStart, end: ta.selectionEnd } : null,
    pulseT0: updPulseT0, scene,
    settings, quiet: !!(keepOpen && settings),
    rings: Object.keys(held).flatMap((k) => (held[k] || []).filter((h) => h.note).map((h) => ({ key: k, ...h }))),
  });
}

// Before this page reloads itself (both doors).
function updStash(keepOpen = false) {
  let h = null;
  try { h = updCapture(keepOpen); } catch { return; }
  try { sessionStorage.setItem(UPD_CARRY, JSON.stringify(h)); } catch { /* private mode: the view starts fresh */ }
}
// On the next load: read once, then gone.
function updTakeStash() {
  let raw = null;
  try { raw = sessionStorage.getItem(UPD_CARRY); sessionStorage.removeItem(UPD_CARRY); } catch { return null; }
  return raw ? CRViewCarry.fresh(raw) : null;
}

const updUntil = async (ok, ms) => { const t0 = Date.now(); while (!ok() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 40)); return ok(); };

// Puts the view back once the app has drawn its data. carried: from sessionStorage, else main's handoff (relaunch).
// noSettings: Settings is already open again (a quiet update), so it is not opened a second time.
async function updRestore(carried, noSettings = false) {
  let h = carried;
  if (!h && window.cr && typeof window.cr.updateHandoff === "function") {
    try { h = CRViewCarry.fresh(await window.cr.updateHandoff()); } catch { h = null; }
  }
  if (!h) return;
  if (Number.isFinite(h.pulseT0)) updPulseT0 = h.pulseT0;
  if (h.scene !== null) {
    updUntil(() => typeof Themer !== "undefined" && typeof Themer.sceneRestore === "function", 2000)
      .then((ok) => { if (ok) { try { Themer.sceneRestore(h.scene); } catch { /* the scene starts fresh */ } } });
  }
  if (!(await updUntil(() => { try { return roster.length > 0; } catch { return false; } }, 4000))) return;
  // A held clear or compact still waiting for its sign-off goes on waiting here (the Stop may already have landed).
  for (const r of h.rings || []) {
    if (!byKey[r.key] || (held[r.key] || []).some((x) => x.note)) continue;
    const { key, ...entry } = r;
    (held[key] ||= []).push(entry);
    updUntil(() => !!items[key], 4000).then(() => { renderLog(key); flushHeld(key); });
  }
  const keys = h.panes.filter((k) => byKey[k]);
  if (window.CR_PHONE) {
    if (h.view === "chat" && keys[0]) openHere(keys[0]);
    else if (h.view === "flush" && typeof showFlush === "function") showFlush(true);
  } else if (keys.length && keys.join() !== panes.join()) {
    panes = keys.slice(); paneTop = null; // another list than the saved layout's: its row split no longer fits, one row
    focusedId = keys.includes(h.focused) ? h.focused : keys[0];
    render(); panes.forEach(loadItems);
  }
  for (const k of panes) {
    const place = h.places[k];
    if (!place || !(await updUntil(() => !!items[k], 4000))) continue;
    let found = false;
    if (!place.bottom) { logPlaces[k] = place; try { found = restorePlace(k); } catch { found = false; } }
    if (CRViewCarry.placeAction(place, found) === "bottom") { delete logPlaces[k]; renderLog(k, { forceBottom: true, quiet: true }); }
  }
  if (h.settings && !noSettings && typeof openSettingsAt === "function") { try { openSettingsAt(h.settings); } catch { /* not reopened */ } }
  const c = h.composer, ta = c && document.querySelector(`textarea[data-ta="${CSS.escape(c.key)}"]`);
  if (ta) { try { ta.focus({ preventScroll: true }); ta.setSelectionRange(c.start, c.end); } catch { /* left unfocused */ } }
}
