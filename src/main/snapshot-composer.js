"use strict";
// Dev snapshot of the desktop composer and held messages (CR_SNAPSHOT_COMPOSER=1 with CR_SNAPSHOT and one lane in
// CR_SNAPSHOT_OPEN): fake attachments (0, 1, 5) with a multi-line draft, then a held "Send when free" message and a
// held /compact with their ×, then a message sent during a compact. Renderer state only: nothing is clicked or sent.
// Also measures overlap: composer-check.json lists, per shot, whether the draft box overlaps a thumbnail and whether
// Send sits inside the composer.

async function runComposerSteps({ win, wait, shot, errors, dir, k }) {
  const fs = require("fs"), path = require("path");
  const key = JSON.stringify(k), checks = {};
  const js = (code) => win.webContents.executeJavaScript(code);
  const step = async (name, code, ms = 500) => {
    try { await js(code + "; true"); await wait(ms); await shot(name); checks[name] = await js(`(${measure})(${key})`); }
    catch (e) { errors.push(name + ": " + e.message); }
  };
  // The fake holds below must never go out: flushHeld (called by name on every state push) does nothing in this run.
  try { await js("flushHeld = async function () {}; true"); } catch (e) { errors.push("stub: " + e.message); return; }
  const draftText = JSON.stringify("Here is the vendor list.\nLine two of the draft.\nLine three, still typing.\nLine four.");
  await step("composer-0.png", `closeMenu(); openHere(${key}); (${fakeFiles})(${key}, 0, ${draftText})`, 900);
  await step("composer-1.png", `(${fakeFiles})(${key}, 1, ${draftText})`);
  await step("composer-5.png", `(${fakeFiles})(${key}, 5, ${draftText})`);
  await step("composer-narrow.png", `openSplit(Object.keys(byKey).find((x) => x !== ${key}) || ${key}); (${fakeFiles})(${key}, 5, ${draftText})`, 900);
  await step("held-x.png", `{ const o = Object.keys(byKey).find((x) => x !== ${key}); if (o) closeSplit(o); } openHere(${key}); (${fakeFiles})(${key}, 0, ""); (${fakeHeld})(${key})`, 900);
  await step("held-x-hover.png", `document.querySelector(".held-x")?.focus()`, 300);
  // The × on fake holds (renderer state only; flushHeld never runs): a message comes back into a draft that has
  // text, the compact is only cancelled, and one "being typed" answers Already sent.
  const pulled = {};
  try {
    await js(`(${fakeHeld})(${key}); (${fakeFiles})(${key}, 0, "Mine"); document.querySelector(".held-x").click(); true`);
    await wait(400); await shot("held-pulled.png");
    pulled.message = await js(`({ draft: draft(${key}).text, files: draft(${key}).files.length, held: held[${key}].length })`);
    await js(`document.querySelector(".held-x").click(); true`); await wait(300);
    pulled.compact = await js(`({ msg: draft(${key}).msg, held: held[${key}].length })`);
    await js(`(${fakeHeld})(${key}); (flushHeld.sending ||= {})[${key}] = new Set([held[${key}][0].id]); document.querySelector(".held-x").click(); true`); await wait(300);
    pulled.race = await js(`({ msg: draft(${key}).msg, held: held[${key}].length })`);
    await js(`flushHeld.sending[${key}] = null; held[${key}] = []; draft(${key}).text = ""; draft(${key}).files = []; draft(${key}).msg = ""; taOf(${key}).value = ""; syncComposer(${key}); true`);
  } catch (e) { errors.push("pull back: " + e.message); }
  checks.pulled = pulled;
  await step("compacting-go.png", `(${fakeCompacting})(${key})`, 900);
  fs.writeFileSync(path.join(dir, "composer-check.json"), JSON.stringify(checks, null, 1));
}

// Runs inside the renderer (stringified): n fake images on the draft and a draft text.
function fakeFiles(k, n, text) {
  /* global draft, syncComposer, taOf */
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d");
  const files = [];
  for (let i = 0; i < n; i++) {
    g.fillStyle = `hsl(${i * 70}, 60%, 55%)`; g.fillRect(0, 0, 64, 64);
    files.push({ name: `photo-${i + 1}.png`, path: `/tmp/photo-${i + 1}.png`, src: c.toDataURL() });
  }
  if (n === 5) files[4] = { name: "vendor-list.pdf", path: "/tmp/vendor-list.pdf" };
  Object.assign(draft(k), { text, files, msg: "" });
  const ta = taOf(k); if (ta) { ta.value = text; ta.dispatchEvent(new Event("input", { bubbles: true })); }
  syncComposer(k);
}

// A held "Send when free" message with an image, and a held /compact (fake; flushHeld is never called).
function fakeHeld(k) {
  /* global held, renderLog, COMPACT_NOTE */
  held[k] = [
    { text: "Also check the vendor sync\n\n/tmp/photo-1.png", after: 0, whenFree: true, draft: { text: "Also check the vendor sync", files: [{ name: "photo-1.png", path: "/tmp/photo-1.png" }] } },
    { text: "/compact", after: Date.now(), note: COMPACT_NOTE },
  ];
  renderLog(k, { forceBottom: true });
}

// A /compact running with "Go" sent from this app during it (pending, not in the transcript yet).
function fakeCompacting(k) {
  /* global held, items, sentPending, renderLog */
  held[k] = [];
  const now = Date.now();
  (items[k] ||= []).push({ kind: "assistant", text: "Ready to compact.", id: "snap-rc", ts: now - 60000 }, { kind: "note", text: "/compact", id: "snap-c", ts: now - 30000 });
  sentPending[k] = [{ text: "Go", at: now - 5000, queued: false }];
  renderLog(k, { forceBottom: true });
}

// Draft box vs thumbnails and Send: overlap means a shared area of more than 1px.
function measure(k) {
  const ta = document.querySelector(`[data-ta="${CSS.escape(k)}"]`), comp = ta?.closest(".composer");
  if (!ta || !comp) return { error: "no composer" };
  const r = (el) => el.getBoundingClientRect();
  const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  const t = r(ta), c = r(comp), send = comp.querySelector("[data-send]"), s = send && r(send);
  const atts = [...comp.querySelectorAll(".att")].map(r);
  const xs = [...comp.querySelectorAll(".att-x")].map((x) => ({ shown: getComputedStyle(x).display !== "none", inside: (() => { const q = r(x); return q.top >= c.top && q.right <= c.right; })() }));
  return { atts: atts.length, overlap: atts.some((a) => hit(a, t)), sendInside: !!s && s.top >= c.top && s.bottom <= c.bottom && s.right <= c.right,
    attsAboveDraft: atts.every((a) => a.bottom <= t.top + 1), xs, taH: Math.round(t.height), compH: Math.round(c.height) };
}

module.exports = { runComposerSteps };
