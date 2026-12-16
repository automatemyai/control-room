"use strict";
// The Flush screen's lane list (SPEC "Phone"): one row per lane in the flush (held and notes-only; free lanes are
// left out). The Integrator first, then lanes that need the user, then the rest furthest along first. Each row: disc and
// name on the left, that lane's own stage on the right in the desktop's words (flushview.js stageText). Pure: phone.js
// passes its helpers in; test/phone-flush.test.js renders it.

(function () {
  // How far along a stage is (lib/flush.js's lane stages; the Integrator's "Running the flush" sits with Notes round).
  const RANK = { "Getting ready": 0, "Writing notes": 1, "Waiting on commit": 2, "Committed": 2, "Running the flush": 3, "Notes round": 3,
    "Signed off": 4, "Compacting": 5, "Compacted": 6, "Cleared": 6 };
  const TONES = ["go", "lock", "spin", "done", "needs"];
  // A lib/flush.js tone becomes t-<tone>, never the bare word: a bare "spin" is the desktop's spinner class and turned
  // the whole row. Unknown tones get no class.
  const toneClass = (tone) => (TONES.includes(tone) ? "t-" + tone : "");

  // order: the roster in sidebar order. → [{ a, l }] for the rows to draw.
  function laneList(flush, order) {
    const lanes = (flush && flush.lanes) || {};
    const rows = (order || []).map((a, i) => ({ a, i, l: lanes[a.key] })).filter((x) => x.l && x.l.stage && x.l.group !== "free");
    const tier = (x) => (x.a.key === "Integrator" ? 0 : x.l.tone === "needs" ? 1 : 2);
    const rank = (x) => (x.l.stage in RANK ? RANK[x.l.stage] : -1);
    return rows.sort((x, y) => tier(x) - tier(y) || rank(y) - rank(x) || x.i - y.i).map(({ a, l }) => ({ a, l }));
  }

  // h: { esc, disc(a), stageText(l), lock (icon html), spin (spinner html), check (icon html) }.
  // The live indicator is a CHILD element (.spin), shown for a lane that is working (go) or compacting (spin).
  function rowHtml({ a, l }, h) {
    const mark = l.tone === "spin" || l.tone === "go" ? h.spin : l.tone === "lock" ? h.lock : l.tone === "done" ? h.check : "";
    const cls = ["pfr", toneClass(l.tone)].filter(Boolean).join(" ");
    return `<button type="button" class="${cls}" data-ag="${h.esc(a.key)}">${h.disc(a)}<span class="pfr-n">${h.esc(a.name)}</span>` +
      `<span class="pfr-s">${mark ? `<span class="pfr-m">${mark}</span>` : ""}<span class="pfr-t">${h.esc(h.stageText(l))}</span></span></button>`;
  }

  function lanesHtml(flush, order, h) {
    const list = laneList(flush, order);
    return list.length ? `<div class="pgroup">Lanes · ${list.length}</div><div class="pfrows">${list.map((x) => rowHtml(x, h)).join("")}</div>` : "";
  }

  const api = { RANK, TONES, laneList, rowHtml, lanesHtml };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else globalThis.CRPhoneFlush = api;
})();
