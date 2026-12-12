"use strict";
// Swipe actions on an Agents row (SPEC "Phone · Swipe actions"): swiping a row left uncovers Mute/Unmute, Compact
// and Broadcast (the tray's buttons and what they do: renderer/rowtray.js, shared with the Mac). Compact opens the usual compact confirm (compact.js; nothing compacts without the user's tap there) and
// Broadcast opens the Broadcast sheet addressed to that lane only (nothing sends without the user's tap there). The
// direction is decided on the first ~10 px (CRUi.gestureAxis): an up-or-down drag scrolls the list as before, and
// a sideways drag never turns into a tap on the row. One row open at a time; a tap anywhere else closes it.
// Swiping a row RIGHT uncovers one leading action, as Mail's: Unread on a calm read row, Read on an unread one (the
// long-press menu's rule, lib/state.js canMarkUnread / canSnooze); a row that is working or needs the user has none
// and does not move. A long swipe right (LEAD_GO px) does it on release.

(() => {
  const BTN = 76, ACTIONS = 3, OPEN_W = BTN * ACTIONS, SNAP = 56, LEAD_W = BTN, LEAD_GO = 160;
  let g = null, open = null, openSide = "trail", tray = null, swallow = false;
  const LEAD_ICON = {
    unread: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12.5V17a2 2 0 0 1-2 2H9l-5 3V7a2 2 0 0 1 2-2h7"/><circle cx="19" cy="5.5" r="3" fill="currentColor" stroke="none"/></svg>',
    read: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 7v10a2 2 0 0 1-2 2H9l-5 3V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2z"/><path d="m9 12 2 2 4-4"/></svg>',
  };
  const leadOf = (k) => (S.canMarkUnread(rec(k), !!muted[k]) ? "unread" : S.canSnooze(rec(k), !!muted[k]) ? "read" : null);
  function lead(k, what) { if (what === "unread") window.cr.markUnread(k); else if (what === "read") window.cr.markRead(k); }

  const scroller = () => document.querySelector(".rail .pscroll");

  function trayFor(row, side = "trail") {
    const k = row.dataset.ag;
    if (!tray) { tray = document.createElement("div"); tray.setAttribute("role", "group"); }
    tray.className = side === "lead" ? "sw-tray sw-lead" : "sw-tray";
    tray.dataset.k = k; tray.dataset.side = side;
    tray.setAttribute("aria-label", "Actions for " + (byKey[k]?.name || k));
    const what = side === "lead" ? leadOf(k) : null;
    tray.innerHTML = side === "lead" ? (what ? `<button type="button" data-sw="${what}">${LEAD_ICON[what]}<span>${what === "unread" ? "Unread" : "Read"}</span></button>` : "") : rowTrayHtml(k);
    const sc = scroller();
    if (tray.parentNode !== sc) sc.appendChild(tray);
    place(row);
    return tray;
  }
  // The tray sits under the row's right end (the leading one: its left end) and is as wide as the row has moved. Layout offsets, not the
  // on-screen box: they ignore the row's slide and the list's scroll.
  function place(row, w) {
    if (!tray) return;
    const sc = scroller();
    let x = 0, y = 0;
    for (let e = row; e && e !== sc; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; }
    tray.style.top = y + "px";
    tray.style.height = row.offsetHeight + "px";
    const leading = tray.dataset.side === "lead";
    tray.style.right = leading ? "" : Math.max(0, sc.clientWidth - (x + row.offsetWidth)) + "px";
    tray.style.left = leading ? x + "px" : "";
    if (w !== undefined) tray.style.width = Math.max(0, w) + "px";
  }

  function slide(row, x, animate) {
    row.style.transition = animate ? "transform .2s ease-out" : "none";
    row.style.transform = x ? `translateX(${x}px)` : "";
    if (tray) { tray.style.transition = animate ? "width .2s ease-out" : "none"; place(row, Math.abs(x)); }
  }

  function close(animate = true) {
    if (!open) return;
    const row = open; open = null;
    if (row.isConnected) slide(row, 0, animate);
    if (tray) { const t = tray; tray = null; setTimeout(() => t.remove(), animate ? 220 : 0); }
  }

  document.addEventListener("touchstart", (e) => {
    // A sheet is open (Settings, the ring's confirm, the + sheet): nothing behind it moves, even from the gap beside it.
    if (document.querySelector(".menu.settings-menu, .menu.confirm, .menu.psheet")) { g = null; return; }
    const row = e.target.closest?.("#rows [data-ag]");
    swallow = false;
    if (e.target.closest?.(".sw-tray")) { g = null; return; }
    if (open && open !== row) { close(); swallow = true; } // a touch elsewhere only closes the open row
    // A linked Mac's row (the link add-on) is look-only: no swipe.
    if (!row || (typeof isLinked === "function" && isLinked(row.dataset.ag)) || e.touches.length !== 1 || document.body.dataset.pv !== "agents") { g = null; return; }
    const base = open === row ? (openSide === "lead" ? LEAD_W : -OPEN_W) : 0;
    g = { row, x: e.touches[0].clientX, y: e.touches[0].clientY, axis: null, base, dx: base, lead: leadOf(row.dataset.ag) };
  }, { passive: true });

  document.addEventListener("touchmove", (e) => {
    if (!g) return;
    const mx = e.touches[0].clientX - g.x, my = e.touches[0].clientY - g.y;
    if (!g.axis) g.axis = CRUi.gestureAxis(mx, my);
    if (!g.axis) return;
    if (g.axis === "y") { g = null; return; } // the list scrolls, as before
    e.preventDefault();
    swallow = true;
    g.dx = Math.max(-OPEN_W - 24, Math.min(g.lead ? LEAD_GO + 40 : 0, g.base + mx));
    const side = g.dx > 0 ? "lead" : "trail";
    if (!tray || tray.dataset.k !== g.row.dataset.ag || tray.dataset.side !== side) trayFor(g.row, side);
    slide(g.row, g.dx, false);
    tray.classList.toggle("sw-go", g.dx >= LEAD_GO);
  }, { passive: false });

  function end() {
    if (!g) return;
    const { row, axis, dx } = g, what = g.lead; g = null;
    if (axis !== "x") return;
    if (dx < -SNAP) { open = row; openSide = "trail"; slide(row, -OPEN_W, true); }
    else if (dx >= LEAD_GO && what) { open = row; close(); lead(row.dataset.ag, what); }
    else if (dx > SNAP && what) { open = row; openSide = "lead"; slide(row, LEAD_W, true); }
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
      if (b.dataset.sw === "unread" || b.dataset.sw === "read") lead(k, b.dataset.sw);
      else rowTrayAct(b.dataset.sw, k, row?.querySelector("[data-compact]") || row || b);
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
      else if (open) place(open, openSide === "lead" ? LEAD_W : OPEN_W);
    };
  });
})();
