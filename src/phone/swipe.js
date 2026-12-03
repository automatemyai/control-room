"use strict";
// Swipe actions on an Agents row (SPEC "Phone · Swipe actions"): swiping a row left uncovers Mute/Unmute, Compact
// and Broadcast. Compact opens the usual compact confirm (compact.js; nothing compacts without the user's tap there) and
// Broadcast opens the Broadcast sheet addressed to that lane only (nothing sends without the user's tap there). The
// direction is decided on the first ~10 px (CRUi.gestureAxis): an up-or-down drag scrolls the list as before, and
// a sideways drag never turns into a tap on the row. One row open at a time; a tap anywhere else closes it.

(() => {
  const BTN = 76, ACTIONS = 3, OPEN_W = BTN * ACTIONS, SNAP = 56;
  let g = null, open = null, tray = null, swallow = false;

  const scroller = () => document.querySelector(".rail .pscroll");

  function trayFor(row) {
    const k = row.dataset.ag;
    if (!tray) { tray = document.createElement("div"); tray.className = "sw-tray"; tray.setAttribute("role", "group"); }
    tray.dataset.k = k;
    tray.setAttribute("aria-label", "Actions for " + (byKey[k]?.name || k));
    tray.innerHTML = `<button type="button" data-sw="mute">${muted[k] ? ICON.bell : ICON.bellOff}<span>${muted[k] ? "Unmute" : "Mute"}</span></button>` +
      `<button type="button" data-sw="compact">${ringSvg(rec(k).ctx ? rec(k).ctx.pct : 0, 20)}<span>Compact</span></button>` +
      `<button type="button" data-sw="bcast" class="sw-bc"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 11 15-6v14L3 13z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/><path d="M21 9v6"/></svg><span>Broadcast</span></button>`;
    const sc = scroller();
    if (tray.parentNode !== sc) sc.appendChild(tray);
    place(row);
    return tray;
  }
  // The tray sits under the row's right end and is as wide as the row has moved. Layout offsets, not the
  // on-screen box: they ignore the row's slide and the list's scroll.
  function place(row, w) {
    if (!tray) return;
    const sc = scroller();
    let x = 0, y = 0;
    for (let e = row; e && e !== sc; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; }
    tray.style.top = y + "px";
    tray.style.height = row.offsetHeight + "px";
    tray.style.right = Math.max(0, sc.clientWidth - (x + row.offsetWidth)) + "px";
    if (w !== undefined) tray.style.width = Math.max(0, w) + "px";
  }

  function slide(row, x, animate) {
    row.style.transition = animate ? "transform .2s ease-out" : "none";
    row.style.transform = x ? `translateX(${x}px)` : "";
    if (tray) { tray.style.transition = animate ? "width .2s ease-out" : "none"; place(row, -x); }
  }

  function close(animate = true) {
    if (!open) return;
    const row = open; open = null;
    if (row.isConnected) slide(row, 0, animate);
    if (tray) { const t = tray; tray = null; setTimeout(() => t.remove(), animate ? 220 : 0); }
  }

  document.addEventListener("touchstart", (e) => {
    const row = e.target.closest?.("#rows [data-ag]");
    swallow = false;
    if (e.target.closest?.(".sw-tray")) { g = null; return; }
    if (open && open !== row) { close(); swallow = true; } // a touch elsewhere only closes the open row
    if (!row || e.touches.length !== 1 || document.body.dataset.pv !== "agents") { g = null; return; }
    g = { row, x: e.touches[0].clientX, y: e.touches[0].clientY, axis: null, base: open === row ? -OPEN_W : 0, dx: open === row ? -OPEN_W : 0 };
  }, { passive: true });

  document.addEventListener("touchmove", (e) => {
    if (!g) return;
    const mx = e.touches[0].clientX - g.x, my = e.touches[0].clientY - g.y;
    if (!g.axis) g.axis = CRUi.gestureAxis(mx, my);
    if (!g.axis) return;
    if (g.axis === "y") { g = null; return; } // the list scrolls, as before
    e.preventDefault();
    swallow = true;
    g.dx = Math.max(-OPEN_W - 24, Math.min(0, g.base + mx));
    if (!tray || tray.dataset.k !== g.row.dataset.ag) trayFor(g.row);
    slide(g.row, g.dx, false);
  }, { passive: false });

  function end() {
    if (!g) return;
    const { row, axis, dx } = g; g = null;
    if (axis !== "x") return;
    if (dx < -SNAP) { open = row; slide(row, -OPEN_W, true); }
    else { open = row; close(); }
  }
  document.addEventListener("touchend", end);
  document.addEventListener("touchcancel", end);

  // A swipe never lands as a tap on the row; a tap while a row is open only closes it.
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.(".sw-tray [data-sw]");
    if (b) {
      e.stopPropagation();
      const k = tray && tray.dataset.k, row = open;
      close();
      if (!k) return;
      if (b.dataset.sw === "mute") toggleMute(k);
      else if (b.dataset.sw === "compact") showCompactConfirm(row?.querySelector("[data-compact]") || row || b, k);
      else if (b.dataset.sw === "bcast") { if (bc.open) closeBc(); bc.kind = "free"; bc.picked = new Set([k]); openBc(); }
      return;
    }
    if (swallow || open) { e.preventDefault(); e.stopPropagation(); swallow = false; close(); }
  }, true);

  document.addEventListener("DOMContentLoaded", () => {
    // A redraw can move or replace the open row: keep the tray with it, or close it.
    const deskRail = renderRail;
    renderRail = function () {
      deskRail();
      if (open && (!open.isConnected || document.body.dataset.pv !== "agents")) close(false);
      else if (open) place(open, OPEN_W);
    };
  });
})();
