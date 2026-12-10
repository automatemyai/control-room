"use strict";
// Move a split (SPEC "Layout › Moving a split"; the user 2026-12-10 11:03 AM CST; the Mac only, the phone shows one
// chat). Press a pane's title and drag: the whole pane follows the pointer and the others slide aside as it passes
// their middles, like tabs in a tab bar; letting go drops it where the gap is, the last place included. Esc puts
// everything back. Nothing is rebuilt until the drop, so no chat loses its place mid-drag. Every name here is `pd…`;
// the grip is the title's `[data-drag]`, the grabbed pane carries `data-pd-grab` (a class would be wiped by
// refreshPanes, which rewrites className on every state push).

const PD_START = 5;    // px the pointer travels before a press becomes a drag (a click still focuses the pane)
const PD_SETTLE = 200; // ms the grabbed pane takes to slide into its place after the drop (styles.css, same figure)
let pd = null;         // { key, id, x0, el, live, rects, order, done }

// rects: [{ k, left, width }] as drawn, left to right; the grabbed pane has moved x px. It passes a neighbour once its
// LEADING edge crosses that neighbour's middle (its right edge going right, its left edge going left), so a wide pane
// held at the stage's end still reaches the last place. → the keys in their new order.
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

const pdPanes = () => [...document.querySelectorAll("#stage > .pane[data-pane]")];
const pdStill = () => typeof Motion === "undefined" || Motion.reduced();

function pdBegin() {
  pd.rects = pdPanes().map((p) => { const r = p.getBoundingClientRect(); return { k: p.dataset.pane, left: r.left, width: r.width }; });
  if (pd.rects.length < 2 || !pd.rects.some((r) => r.k === pd.key)) return false;
  pd.order = pd.rects.map((r) => r.k);
  pd.live = true;
  document.getElementById("stage").classList.add("pd-moving");
  document.body.classList.add("pd-on");
  pd.el.dataset.pdGrab = "1";
  return true;
}
function pdDraw(dx) {
  const me = pd.rects.find((r) => r.k === pd.key), first = pd.rects[0], last = pd.rects[pd.rects.length - 1];
  const x = Math.max(first.left - me.left, Math.min(last.left + last.width - (me.left + me.width), dx)); // stays on the stage
  pd.order = pdOrder(pd.rects, pd.key, x);
  const shifts = pdShifts(pd.rects, pd.order);
  pdPanes().forEach((p) => { const k = p.dataset.pane; p.style.transform = `translateX(${k === pd.key ? x : shifts[k] || 0}px)`; });
}
function pdClear() {
  pdPanes().forEach((p) => { p.style.transform = ""; delete p.dataset.pdGrab; delete p.dataset.pdDrop; });
  document.getElementById("stage").classList.remove("pd-moving");
  document.body.classList.remove("pd-on");
}
// Let go (keep = false: Esc or a cancelled pointer, everything slides back). The grabbed pane slides into its place,
// then the order is committed and the stage rebuilt once.
function pdEnd(keep) {
  const d = pd;
  if (!d || d.done) return;
  if (!d.live) { pd = null; return; }
  d.done = true;
  const order = keep ? d.order : d.rects.map((r) => r.k);
  const shifts = pdShifts(d.rects, order);
  delete d.el.dataset.pdGrab; d.el.dataset.pdDrop = "1"; // now it glides like the others
  pdPanes().forEach((p) => { p.style.transform = `translateX(${shifts[p.dataset.pane] || 0}px)`; });
  const finish = () => {
    pd = null;
    pdClear();
    if (order.join("\n") === panes.join("\n") || order.length !== panes.length || order.some((k) => !panes.includes(k))) return;
    panes.splice(0, panes.length, ...order);
    renderStage(); saveLayout();
  };
  if (pdStill()) finish(); else setTimeout(finish, PD_SETTLE);
}

document.addEventListener("pointerdown", (e) => {
  if (pd || e.button !== 0) return;
  const h = e.target.closest?.("[data-drag]"), el = h && h.closest(".pane");
  if (!el || panes.length < 2) return;
  pd = { key: h.dataset.drag, id: e.pointerId, x0: e.clientX, el, grip: h, live: false };
});
document.addEventListener("pointermove", (e) => {
  if (!pd || pd.done || e.pointerId !== pd.id) return;
  if (!pd.el.isConnected) { const live = pd.live; pd = null; if (live) pdClear(); return; } // the stage was rebuilt under the drag
  const dx = e.clientX - pd.x0;
  if (!pd.live) {
    if (Math.abs(dx) < PD_START) return;
    if (!pdBegin()) { pd = null; return; }
    try { pd.grip.setPointerCapture(pd.id); } catch {}
  }
  e.preventDefault();
  pdDraw(dx);
});
document.addEventListener("pointerup", (e) => { if (pd && e.pointerId === pd.id) pdEnd(true); });
document.addEventListener("pointercancel", (e) => { if (pd && e.pointerId === pd.id) pdEnd(false); });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !pd || !pd.live || pd.done) return;
  e.preventDefault(); e.stopImmediatePropagation();
  pdEnd(false);
}, true);
