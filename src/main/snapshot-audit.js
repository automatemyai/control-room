"use strict";
// Dev aid (CR_SNAPSHOT_AUDIT=1 with CR_SNAPSHOT): small visual slips, measured instead of looked for. auditPage runs
// inside a page (stringified) and returns one line per slip among the controls drawn right now:
//   off-centre  an icon-only control whose icon box is not centred in it (the class of the Settings close button,
//               2026-12-11: a shared button rule spreading a lone icon to one side)
//   art         an icon whose drawn shape sits off the centre of its own box by more than 1px
//   glyph       a one-character control ("×", "+") whose character sits off centre sideways
//   not-round   a fully rounded control with one icon or character that is not as wide as it is tall
//   uneven      a pill or chip holding only text whose left and right insides differ
//   clipped     a control whose text is cut off with no ellipsis
//   wrapped     a short label (24 characters or fewer) broken onto two lines
// record() appends a state's slips to audit.json in the snapshot folder. A slip is a place to look, not a verdict:
// an optically centred play triangle is right and still listed.

const fs = require("fs");
const path = require("path");

function auditPage() {
  const out = [], seen = new Set(), looked = { icon: 0, iconText: 0, glyph: 0, pill: 0, text: 0 };
  const vis = (el) => {
    if (!el.getClientRects().length) return false;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) < 0.05) return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  };
  const name = (el) => {
    const one = (e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (typeof e.className === "string" && e.className.trim() ? "." + e.className.trim().split(/\s+/).slice(0, 3).join(".") : "") +
      [...e.attributes].filter((a) => a.name.startsWith("data-")).slice(0, 2).map((a) => `[${a.name}]`).join("");
    const p = el.parentElement, g = p && p.parentElement;
    return (g ? one(g) + " > " : "") + (p ? one(p) + " > " : "") + one(el);
  };
  const r1 = (n) => Math.round(n * 10) / 10;
  const add = (kind, el, o) => {
    const key = kind + "|" + name(el) + "|" + JSON.stringify(o);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, el: name(el), ...o });
  };
  const textBox = (el) => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let box = null;
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (!n.nodeValue.trim()) continue;
      const rg = document.createRange(); rg.selectNodeContents(n);
      for (const r of rg.getClientRects()) {
        if (!r.width) continue;
        box = box ? { left: Math.min(box.left, r.left), right: Math.max(box.right, r.right), top: Math.min(box.top, r.top), bottom: Math.max(box.bottom, r.bottom) } : { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      }
    }
    return box;
  };
  const inkBox = (svg) => { // the drawn shape, on screen
    try {
      const b = svg.getBBox(), m = svg.getScreenCTM();
      if (!m || !b.width || !b.height) return null;
      const pt = (x, y) => new DOMPoint(x, y).matrixTransform(m), a = pt(b.x, b.y), c = pt(b.x + b.width, b.y + b.height);
      return { left: Math.min(a.x, c.x), right: Math.max(a.x, c.x), top: Math.min(a.y, c.y), bottom: Math.max(a.y, c.y) };
    } catch { return null; }
  };
  const controls = [...document.querySelectorAll("button, [role=button], a[class], summary, [class*=pill], [class*=chip], [class*=badge], [class*=tag]")].filter(vis);
  for (const el of controls) {
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    const text = (el.textContent || "").trim();
    const pics = [...el.querySelectorAll("svg, img, canvas")].filter(vis);
    const isCtl = el.matches("button, [role=button], a, summary");
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const rad = parseFloat(cs.borderTopLeftRadius) || 0, pct = /%/.test(cs.borderTopLeftRadius);
    const round = (pct && rad >= 50) || (!pct && rad >= Math.min(r.width, r.height) / 2 - 0.5 && rad > 0);
    const painted = cs.backgroundColor !== "rgba(0, 0, 0, 0)" || parseFloat(cs.borderTopWidth) > 0 || cs.backgroundImage !== "none" || cs.boxShadow !== "none";
    if (isCtl && !text && pics.length === 1) {
      looked.icon++;
      const p = pics[0].getBoundingClientRect();
      const dx = r1(p.left + p.width / 2 - cx), dy = r1(p.top + p.height / 2 - cy);
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) add("off-centre", el, { dx, dy, w: r1(r.width), h: r1(r.height) });
      else if (pics[0].tagName.toLowerCase() === "svg") {
        const k = inkBox(pics[0]);
        if (k) {
          const ax = r1((k.left + k.right) / 2 - cx), ay = r1((k.top + k.bottom) / 2 - cy);
          if (Math.abs(ax) > 1 || Math.abs(ay) > 1) add("art", el, { dx: ax, dy: ay, w: r1(r.width), h: r1(r.height) });
        }
      }
      if (round && Math.abs(r.width - r.height) > 0.5) add("not-round", el, { w: r1(r.width), h: r1(r.height) });
      continue;
    }
    const lines = () => { // the most lines any one run of words takes (a label over its sub-label is two runs, each one line)
      let most = 0;
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        if (!n.nodeValue.trim()) continue;
        const rg = document.createRange(); rg.selectNodeContents(n);
        const tops = [];
        for (const q of rg.getClientRects()) if (q.width && !tops.some((t) => Math.abs(t - q.top) < q.height / 2)) tops.push(q.top);
        most = Math.max(most, tops.length);
      }
      return most;
    };
    const wrap = () => { if (isCtl && [...text].length <= 24 && !el.querySelector("br") && lines() > 1) add("wrapped", el, { text, w: r1(r.width), h: r1(r.height) }); };
    const cut = () => (cs.overflowX === "hidden" || cs.overflowX === "clip") && cs.textOverflow !== "ellipsis" && cs.whiteSpace.includes("nowrap") && el.scrollWidth > el.clientWidth + 1;
    if (text && pics.length) { // an icon with words: only the cut is measured (a chip that loses the end of its words)
      looked.iconText++;
      wrap();
      if (cut()) add("clipped", el, { text: text.slice(0, 24), by: el.scrollWidth - el.clientWidth });
      continue;
    }
    if (!text) continue;
    const t = textBox(el);
    if (!t) continue;
    const kids = [...el.children].filter(vis);
    if (isCtl && [...text].length === 1 && !kids.length) {
      looked.glyph++;
      const dx = r1((t.left + t.right) / 2 - cx);
      if (Math.abs(dx) > 0.75) add("glyph", el, { text, dx, w: r1(r.width), h: r1(r.height) });
      if (round && Math.abs(r.width - r.height) > 0.5) add("not-round", el, { text, w: r1(r.width), h: r1(r.height) });
      continue;
    }
    looked.text++;
    wrap();
    if (round && painted && !kids.length && r.height <= 44 && cs.textAlign !== "left" && cs.textAlign !== "start") {
      looked.pill++;
      const l = r1(t.left - r.left), rt = r1(r.right - t.right);
      if (Math.abs(l - rt) > 1 && el.scrollWidth <= el.clientWidth + 1) add("uneven", el, { text: text.slice(0, 24), left: l, right: rt });
    }
    if (!kids.length && cut())
      add("clipped", el, { text: text.slice(0, 24), by: el.scrollWidth - el.clientWidth });
  }
  out.unshift({ kind: "looked", ...looked }); // how many controls each check examined: zero slips among zero controls proves nothing
  return out;
}

const on = () => !!process.env.CR_SNAPSHOT_AUDIT;

// One state's slips, appended to <dir>/audit.json under its name. Never throws: an audit must not stop a snapshot.
async function record(webContents, dir, state) {
  if (!on()) return;
  const file = path.join(dir, "audit.json");
  let all = {};
  try { all = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* first state */ }
  try { all[state] = await webContents.executeJavaScript(`(${auditPage})()`); } catch (e) { all[state] = [{ kind: "error", el: e.message }]; }
  fs.writeFileSync(file, JSON.stringify(all, null, 1));
}

module.exports = { auditPage, record, on };
