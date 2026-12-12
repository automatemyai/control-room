"use strict";
// Move a split (SPEC "Layout › Moving a split" and "› A grid of splits"; the user 2026-12-10 11:03 AM CST and
// 2026-12-11 9:57 PM CST; the Mac only, the phone shows one chat). Press a pane's title and drag: the whole pane
// follows the pointer and the others in its row slide aside as it passes their middles, like tabs in a tab bar;
// letting go drops it where the gap is, the last place included. Carried over the other row, its own row closes up and
// a thin bar marks where it will land (no bar: that row is full); with one row, carried into the stage's bottom third,
// a band marks a new row below. Esc puts everything back. Nothing is rebuilt until the drop, so no chat loses its place
// mid-drag. Every name here is `pd…`; the grip is the title's `[data-drag]`, the grabbed pane carries `data-pd-grab`
// (a class would be wiped by refreshPanes, which rewrites className on every state push).

const PD_START = 5;    // px the pointer travels before a press becomes a drag (a click still focuses the pane)
const PD_SETTLE = 200; // ms the grabbed pane takes to slide into its place after the drop (styles.css, same figure)
let pd = null;         // { key, id, x0, y0, el, grip, live, rects, box, row, order, to, done }
let pdMarkEl = null;   // the landing bar / new-row band (body, position: fixed)

// rects: [{ k, left, width }] as drawn, left to right, one row; the grabbed pane has moved x px. It passes a neighbour
// once its LEADING edge crosses that neighbour's middle (its right edge going right, its left edge going left), so a
// wide pane held at the stage's end still reaches the last place. → the keys in their new order.
function pdOrder(rects, key, x) {
  const me = rects.find((r) => r.k === key);
  const others = rects.filter((r) => r.k !== key);
  const at = others.filter((r) => r.left + r.width / 2 < (r.left < me.left ? me.left + x : me.left + me.width + x)).length;
  const keys = others.map((r) => r.k);
  keys.splice(at, 0, key);
  return keys;
}
// How far each pane slides to stand in `order`, every pane keeping its own width. → { key: px }
function pdShifts(rects, order) {
  const by = Object.fromEntries(rects.map((r) => [r.k, r]));
  let x = Math.min(...rects.map((r) => r.left));
  const out = {};
  for (const k of order) { out[k] = x - by[k].left; x += by[k].width; }
  return out;
}
// The row under the pointer's height py: 0 top, 1 bottom, 2 a new row (one row, the stage's bottom third). No height
// known: the grabbed pane's own row.
function pdTarget(rects, box, py, own) {
  if (!Number.isFinite(py)) return own;
  const low = rects.filter((r) => r.row === 1);
  if (low.length) return py >= Math.min(...low.map((r) => r.top)) ? 1 : 0;
  return rects.length >= 2 && py > box.top + ((box.bottom - box.top) * 2) / 3 ? 2 : 0;
}
// Where in a row a pane lands with the pointer at px: before the first pane whose middle is right of it.
const pdSlot = (row, px) => row.filter((r) => r.left + r.width / 2 < px).length;

const pdPanes = () => [...document.querySelectorAll("#stage > .pane[data-pane]")];
const pdStill = () => typeof Motion === "undefined" || Motion.reduced();
const pdClamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const pdRow = (row) => pd.rects.filter((r) => r.row === row);

function pdMark(m) {
  if (!m) { if (pdMarkEl) pdMarkEl.hidden = true; return; }
  if (!pdMarkEl) { pdMarkEl = document.createElement("div"); document.body.appendChild(pdMarkEl); }
  pdMarkEl.className = m.band ? "pd-mark band" : "pd-mark";
  pdMarkEl.hidden = false;
  Object.assign(pdMarkEl.style, { left: m.left + "px", top: m.top + "px", width: m.width + "px", height: m.height + "px" });
}

function pdBegin() {
  pd.rects = pdPanes().map((p) => {
    const r = p.getBoundingClientRect();
    return { k: p.dataset.pane, left: r.left, width: r.width, top: r.top || 0, height: r.height || 0, row: p.dataset.row === "1" ? 1 : 0 };
  });
  const me = pd.rects.find((r) => r.k === pd.key);
  if (pd.rects.length < 2 || !me) return false;
  pd.box = { left: Math.min(...pd.rects.map((r) => r.left)), right: Math.max(...pd.rects.map((r) => r.left + r.width)),
    top: Math.min(...pd.rects.map((r) => r.top)), bottom: Math.max(...pd.rects.map((r) => r.top + r.height)) };
  pd.row = me.row;
  pd.order = pdRow(me.row).map((r) => r.k);
  pd.to = { row: me.row, i: pd.order.indexOf(pd.key) };
  pd.live = true;
  document.getElementById("stage").classList.add("pd-moving");
  document.body.classList.add("pd-on");
  pd.el.dataset.pdGrab = "1";
  return true;
}
function pdDraw(dx, dy, px, py) {
  const me = pd.rects.find((r) => r.k === pd.key), mine = pdRow(pd.row), box = pd.box;
  const to = pdTarget(pd.rects, box, py, pd.row);
  const y = pdClamp(dy, box.top - me.top, box.bottom - (me.top + me.height)) || 0; // stays on the stage
  let x, shifts;
  if (to === pd.row) {
    const first = mine[0], last = mine[mine.length - 1];
    x = pdClamp(dx, first.left - me.left, last.left + last.width - (me.left + me.width));
    pd.order = pdOrder(mine, pd.key, x);
    shifts = pdShifts(mine, pd.order);
    pd.to = { row: to, i: pd.order.indexOf(pd.key) };
    pdMark(null);
  } else {
    x = pdClamp(dx, box.left - me.left, box.right - (me.left + me.width));
    pd.order = mine.map((r) => r.k);
    shifts = pdShifts(mine, pd.order.filter((k) => k !== pd.key)); // the row it leaves closes up
    if (to === 2) {
      const h = box.bottom - box.top;
      pd.to = { row: 2, i: 0 };
      pdMark({ band: true, left: box.left + 8, top: box.top + (h * 2) / 3, width: box.right - box.left - 16, height: h / 3 - 8 });
    } else {
      const row = pdRow(to);
      if (row.length >= CRSizes.GRID.row) { pd.to = null; pdMark(null); } // that row is full: nowhere to land
      else {
        const i = pdSlot(row, px), end = row[row.length - 1], at = i < row.length ? row[i].left : end.left + end.width;
        pd.to = { row: to, i };
        pdMark({ left: pdClamp(at, box.left + 2, box.right - 2) - 1.5, top: row[0].top + 8, width: 3, height: row[0].height - 16 });
      }
    }
  }
  pdPanes().forEach((p) => {
    const k = p.dataset.pane;
    p.style.transform = k !== pd.key ? `translateX(${shifts[k] || 0}px)` : y ? `translate(${x}px, ${y}px)` : `translateX(${x}px)`;
  });
}
function pdClear() {
  pdPanes().forEach((p) => { p.style.transform = ""; delete p.dataset.pdGrab; delete p.dataset.pdDrop; });
  pdMark(null);
  document.getElementById("stage").classList.remove("pd-moving");
  document.body.classList.remove("pd-on");
}
// The drop as a new grid; null when nothing changes or the panes changed under the drag (the rows it saw are gone).
function pdCommit(d, to) {
  if (!to) return null;
  const rows = new Set(d.rects.map((r) => r.row)).size;
  if (d.rects.length !== panes.length || d.rects.some((r) => !panes.includes(r.k)) || CRSizes.gridRows(panes, paneTop).length !== rows) return null;
  const g = CRSizes.gridMove(panes, paneTop, d.key, to.row, to.i);
  return g && (g.panes.join("\n") !== panes.join("\n") || g.top !== CRSizes.gridFit(panes.length, paneTop)) ? g : null;
}
// Let go (keep = false: Esc or a cancelled pointer, everything slides back). Within its row the grabbed pane slides
// into its place, then the grid is committed and the stage rebuilt once; to the other row (or a new one) it is rebuilt
// at once, the rows' widths being new.
function pdEnd(keep) {
  const d = pd;
  if (!d || d.done) return;
  if (!d.live) { pd = null; return; }
  d.done = true;
  const to = keep ? d.to : null;
  const g = pdCommit(d, to);
  const finish = () => {
    pd = null;
    pdClear();
    if (!g) return;
    panes.splice(0, panes.length, ...g.panes); paneTop = g.top;
    renderStage(); saveLayout();
  };
  if (g && to.row !== d.row) { finish(); return; }
  pdMark(null);
  const mine = d.rects.filter((r) => r.row === d.row);
  const shifts = pdShifts(mine, g ? d.order : mine.map((r) => r.k));
  delete d.el.dataset.pdGrab; d.el.dataset.pdDrop = "1"; // now it glides like the others
  pdPanes().forEach((p) => { p.style.transform = `translateX(${shifts[p.dataset.pane] || 0}px)`; });
  if (pdStill()) finish(); else setTimeout(finish, PD_SETTLE);
}

document.addEventListener("pointerdown", (e) => {
  if (pd || e.button !== 0) return;
  const h = e.target.closest?.("[data-drag]"), el = h && h.closest(".pane");
  if (!el || panes.length < 2) return;
  pd = { key: h.dataset.drag, id: e.pointerId, x0: e.clientX, y0: e.clientY, el, grip: h, live: false };
});
document.addEventListener("pointermove", (e) => {
  if (!pd || pd.done || e.pointerId !== pd.id) return;
  if (!pd.el.isConnected) { const live = pd.live; pd = null; if (live) pdClear(); return; } // the stage was rebuilt under the drag
  const dx = e.clientX - pd.x0, dy = Number.isFinite(e.clientY - pd.y0) ? e.clientY - pd.y0 : 0;
  if (!pd.live) {
    if (Math.hypot(dx, dy) < PD_START) return;
    if (!pdBegin()) { pd = null; return; }
    try { pd.grip.setPointerCapture(pd.id); } catch {}
  }
  e.preventDefault();
  pdDraw(dx, dy, e.clientX, e.clientY);
});
document.addEventListener("pointerup", (e) => { if (pd && e.pointerId === pd.id) pdEnd(true); });
document.addEventListener("pointercancel", (e) => { if (pd && e.pointerId === pd.id) pdEnd(false); });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !pd || !pd.live || pd.done) return;
  e.preventDefault(); e.stopImmediatePropagation();
  pdEnd(false);
}, true);
