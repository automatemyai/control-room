"use strict";
// A lane row's swipe tray, ONE for both doors (SPEC "Phone · Swipe actions", "Sidebar · Swipe a row"): Mute/Unmute,
// Compact and Broadcast. The phone uncovers it with a finger (phone/swipe.js); the Mac with a two-finger swipe left on
// a sidebar row, as Mail does (the driver below). Change a button here, never in a door.
// Compact opens the usual confirm (compact.js) and Broadcast the Broadcast box addressed to that lane only: nothing
// compacts or sends without the user's click there.

const ROW_TRAY_BCAST = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 11 15-6v14L3 13z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/><path d="M21 9v6"/></svg>';

function rowTrayHtml(k) {
  const m = !!muted[k], ctx = rec(k).ctx;
  return `<button type="button" data-sw="mute">${m ? ICON.bell : ICON.bellOff}<span>${m ? "Unmute" : "Mute"}</span></button>` +
    `<button type="button" data-sw="compact">${ringSvg(ctx ? ctx.pct : 0, 20)}<span>Compact</span></button>` +
    `<button type="button" data-sw="bcast" class="sw-bc">${ROW_TRAY_BCAST}<span>Broadcast</span></button>`;
}

// what: a tray button's data-sw. at: the element the compact confirm opens beside.
function rowTrayAct(what, k, at) {
  if (what === "mute") toggleMute(k);
  else if (what === "compact") showCompactConfirm(at, k);
  else if (what === "bcast") { if (bc.open) closeBc(); bc.kind = "free"; bc.picked = new Set([k]); openBc(); }
}

// ---------- The Mac's driver (gesture G1) ----------
// Chromium gives a trackpad swipe no phase, so the row does not follow the fingers: one swipe left (lib/ui.js
// wheelSwipe: once per swipe, mostly sideways, never a pinch or Cmd-scroll) slides the row open; a swipe right, a
// click anywhere else, Esc or a scroll of the list closes it. One row open at a time. The sidebar is redrawn whole
// (app.js renderRail), so the open row is remembered by its key and put back after each redraw. Hover's bell stays.
(() => {
  if (typeof window === "undefined" || window.CR_PHONE) return;
  const BTN = 56, OPEN_W = BTN * 3;
  let openK = null, tray = null, wheel = null;
  const rowsEl = () => document.getElementById("rows");
  const rowOf = (k) => [...rowsEl().querySelectorAll(".row[data-id]")].find((r) => r.dataset.id === k) || null;

  function build(row, k) {
    tray = document.createElement("div");
    tray.className = "sw-tray"; tray.dataset.k = k;
    tray.setAttribute("role", "group");
    tray.setAttribute("aria-label", "Actions for " + (byKey[k]?.name || k));
    tray.innerHTML = rowTrayHtml(k);
    const box = rowsEl();
    tray.style.top = row.offsetTop + "px";
    tray.style.height = row.offsetHeight + "px";
    tray.style.right = Math.max(0, box.clientWidth - (row.offsetLeft + row.offsetWidth)) + "px";
    box.appendChild(tray);
  }
  function slide(row, x, animate) {
    row.style.transition = animate ? "transform .2s ease-out" : "none";
    row.style.transform = x ? `translateX(${x}px)` : "";
    if (tray) { tray.style.transition = animate ? "width .2s ease-out" : "none"; tray.style.width = Math.abs(x) + "px"; }
  }
  function close(animate = true) {
    if (!openK) return;
    const row = rowOf(openK); openK = null;
    if (row) slide(row, 0, animate);
    const t = tray; tray = null;
    if (t) setTimeout(() => t.remove(), animate ? 220 : 0);
  }
  function open(k) {
    close(false);
    const row = rowOf(k); if (!row) return;
    openK = k; build(row, k);
    void tray.offsetWidth; // the tray starts at no width, then grows with the row's slide
    slide(row, -OPEN_W, true);
  }

  document.addEventListener("wheel", (e) => {
    if (e.ctrlKey || e.metaKey) return;
    const row = e.target.closest?.("#rows .row[data-id]") || (openK && e.target.closest?.(".sw-tray") ? rowOf(openK) : null);
    if (!row) { wheel = null; return; }
    const line = e.deltaMode === 1 ? 16 : 1, r = CRUi.wheelSwipe(wheel, e.deltaX * line, e.deltaY * line, e.timeStamp);
    wheel = r.st;
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return; // up and down: the list scrolls, as before
    e.preventDefault();
    if (r.step > 0 && openK !== row.dataset.id) open(row.dataset.id);
    else if (r.step < 0 && openK) close();
  }, { capture: true, passive: false });

  // A click on a tray button does it; any other click only closes the tray (on the open row itself it does not also
  // open the lane).
  document.addEventListener("click", (e) => {
    if (!openK) return;
    const b = e.target.closest?.(".sw-tray [data-sw]");
    if (b) {
      e.preventDefault(); e.stopPropagation();
      const k = openK;
      close(false);
      const row = rowOf(k);
      rowTrayAct(b.dataset.sw, k, row?.querySelector(".ctx") || row || b);
      return;
    }
    const row = e.target.closest?.("#rows .row[data-id]");
    if (row && row.dataset.id === openK) { e.preventDefault(); e.stopPropagation(); }
    close();
  }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && openK) { close(); e.stopImmediatePropagation(); } }, true);
  document.addEventListener("scroll", (e) => { if (openK && e.target === rowsEl()) close(false); }, true);

  document.addEventListener("DOMContentLoaded", () => {
    const drawRail = renderRail;
    renderRail = function () {
      drawRail();
      if (!openK || tray?.isConnected) return; // a held redraw (railHold) left the rows as they were
      const row = rowOf(openK);
      tray = null;
      if (!row) { openK = null; return; }
      build(row, openK); slide(row, -OPEN_W, false);
    };
  });
})();
