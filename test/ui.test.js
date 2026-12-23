"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { AGENTS } = require("./fixtures/roster");
const U = require("../src/lib/ui");
const { clampBounds } = require("../src/lib/bounds");

test("Dock badge counts only running agents in needs-you", () => {
  const agents = {
    A: { status: "needs", running: true }, B: { status: "working", running: true }, C: { status: "unread", running: true },
    D: { status: "needs", running: true }, E: { status: "needs", running: false }, F: { status: "peer" }, G: null,
  };
  assert.equal(U.badgeCount(agents), 2);
  assert.equal(U.badgeText(U.badgeCount(agents)), "2");
  assert.equal(U.badgeText(U.badgeCount({ A: { status: "read", running: true } })), "");
  assert.equal(U.badgeCount(undefined), 0);
});

test("sidebar order is lanes then desk, so ⌘1 is A and ⌘9 the Integrator", () => {
  const k = (key) => AGENTS.find((a) => a.key === key);
  const shuffled = [k("Researcher"), k("A"), k("Integrator"), k("B")];
  assert.deepEqual(U.sidebarOrder(shuffled).map((a) => a.key), ["A", "B", "Researcher", "Integrator"]);
  assert.equal(U.sidebarOrder(AGENTS)[8].key, "Integrator");
});

test("switcher filter: letter first, then name prefix, word prefix, substring; empty shows all", () => {
  const keys = (q) => U.filterAgents(AGENTS, q).map((a) => a.key);
  assert.equal(keys("").length, AGENTS.length);
  assert.deepEqual(keys("a"), ["A", "E", "Assistant"]);         // letter A, then Accounting, Assistant
  assert.deepEqual(keys("B").slice(0, 2), ["B", "F"]);          // letter B, then Books
  assert.deepEqual(keys("inv"), ["B"]);                          // word "Invoicing"
  assert.deepEqual(keys("crm"), ["D"]);
  assert.deepEqual(keys("tegr"), ["Integrator"]);                // substring
  assert.deepEqual(keys("d leas"), ["D"]);                       // "letter name"
  assert.deepEqual(keys("research"), ["Researcher"]);
  assert.deepEqual(keys("zzz"), []);
});

test("block keys: stable ids, his messages keyed by text so the early copy and the transcript's match", () => {
  const pending = U.blockKeys([{ type: "text", id: "r1:0" }, { type: "user", text: "go on", queued: true }]);
  const arrived = U.blockKeys([{ type: "text", id: "r1:0" }, { type: "user", text: "go on ", id: "u9:0" }]);
  assert.deepEqual(pending, arrived);
  assert.deepEqual(U.blockKeys([{ type: "user", text: "ok" }, { type: "user", text: "ok" }, { type: "live" }]), ["u:ok", "u:ok#1", "live"]);
});

test("only blocks not drawn last time are new; a first draw animates nothing", () => {
  const first = U.freshKeys(null, ["a", "b"]);
  assert.deepEqual(first.fresh, []);
  const next = U.freshKeys(first.seen, ["a", "b", "c", "live"]);
  assert.deepEqual(next.fresh, ["c", "live"]);
  const again = U.freshKeys(next.seen, ["a", "b", "c", "live"]);
  assert.deepEqual(again.fresh, []);
  // The live line leaves and comes back on the next turn: new again.
  assert.deepEqual(U.freshKeys(U.freshKeys(again.seen, ["a", "b", "c"]).seen, ["a", "b", "c", "live"]).fresh, ["live"]);
});

const MAIN = { x: 0, y: 25, width: 1512, height: 920 };
const SIDE = { x: 1512, y: 0, width: 1920, height: 1055 };

test("window bounds: kept when visible, moved inside a display, centered when its display is gone", () => {
  const opts = { minWidth: 720, minHeight: 480 };
  assert.deepEqual(clampBounds({ x: 100, y: 100, width: 1200, height: 800 }, [MAIN], opts), { x: 100, y: 100, width: 1200, height: 800 });
  // Hanging off the right edge: pulled back in.
  assert.deepEqual(clampBounds({ x: 1000, y: 100, width: 1200, height: 800 }, [MAIN], opts), { x: 312, y: 100, width: 1200, height: 800 });
  // Saved on the external monitor that is still attached: stays there.
  assert.deepEqual(clampBounds({ x: 2000, y: 50, width: 1300, height: 900 }, [MAIN, SIDE], opts), { x: 2000, y: 50, width: 1300, height: 900 });
  // External monitor unplugged: centered on the primary, shrunk to fit.
  assert.deepEqual(clampBounds({ x: 2000, y: 50, width: 1800, height: 1000 }, [MAIN], opts), { x: 0, y: 25, width: 1512, height: 920 });
  // Above the menu bar: pushed down into the work area.
  assert.equal(clampBounds({ x: 10, y: -300, width: 900, height: 600 }, [MAIN], opts).y, 25);
  // Smaller than the window's minimum: grown to it.
  assert.equal(clampBounds({ x: 10, y: 40, width: 300, height: 200 }, [MAIN], opts).width, 720);
});

test("window bounds: nothing usable saved returns null", () => {
  assert.equal(clampBounds(null, [MAIN]), null);
  assert.equal(clampBounds({ x: 1, y: 1, width: "big", height: 2 }, [MAIN]), null);
  assert.equal(clampBounds({ x: 1, y: 1, width: 0, height: 2 }, [MAIN]), null);
  assert.equal(clampBounds({ x: 1, y: 1, width: 900, height: 600 }, []), null);
});

test("phone + sheet: the Mode row names the mode, the Model row is read-only text", () => {
  const L = { auto: "Auto mode", acceptEdits: "Accept edits" };
  assert.deepEqual(U.plusModeRows("auto", "Opus 5.5", L), { mode: "Auto mode", model: "Model: Opus 5.5" });
  assert.equal(U.plusModeRows("acceptEdits", "Opus 5.5", L).mode, "Accept edits");
  assert.equal(U.plusModeRows(undefined, "Opus 5.5", L).mode, "Mode", "no mode row read yet");
  assert.equal(U.plusModeRows("auto", "Model", L).model, "Model: not known yet", "modelLabel's fallback is not shown as a name");
  assert.equal(U.plusModeRows("auto", "", L).model, "Model: not known yet");
});

test("composer button: Stop only while the lane works with an empty box; any draft or an idle lane is Send", () => {
  assert.equal(U.sendOrStop({ working: true, hasDraft: false }), "stop");
  assert.equal(U.sendOrStop({ working: true, hasDraft: true }), "send", "a draft while working sends (next step), never stops");
  assert.equal(U.sendOrStop({ working: false, hasDraft: false }), "send", "idle and empty: Send, disabled-looking");
  assert.equal(U.sendOrStop({ working: false, hasDraft: true }), "send");
  assert.equal(U.sendOrStop({}), "send", "nothing known: never Stop");
  assert.equal(U.sendOrStop(), "send");
});

test("mode switch: Switching… until main reads the footer, then the new mode at once, kept until the lane's state agrees", () => {
  const S = (sw, ev) => U.modeSwitch(sw, ev);
  // accept edits → auto (ruled 2026-11-05 8:48 PM CST)
  let sw = S(null, { type: "pick", from: "acceptEdits" });
  assert.deepEqual(sw, { want: "auto" });
  assert.deepEqual(U.modeShown(sw, "acceptEdits"), { mode: "acceptEdits", switching: true });
  assert.equal(S(sw, { type: "pick", from: "acceptEdits" }), sw, "a second pick while switching changes nothing");
  assert.equal(S(sw, { type: "state", mode: "acceptEdits", now: 99999 }), sw, "a state push mid-switch keeps Switching…");
  sw = S(sw, { type: "done", r: { ok: true, mode: "auto" }, now: 1000 });
  assert.deepEqual(U.modeShown(sw, "acceptEdits"), { mode: "auto", switching: false }, "shown as current before the state push catches up");
  assert.equal(S(sw, { type: "state", mode: "acceptEdits", now: 2000 }), sw, "a push still carrying the old mode does not flip it back");
  assert.equal(S(sw, { type: "state", mode: "auto", now: 2100 }), null, "the lane's state agrees: back to following it");
  assert.equal(S(sw, { type: "state", mode: "acceptEdits", now: 1000 + U.MODE_HOLD_MS + 1 }), null, "never held past 5 s");
  // the other way, and a refusal: what the footer showed when main could not switch, or nothing known
  assert.deepEqual(S(null, { type: "pick", from: "auto" }), { want: "acceptEdits" });
  assert.deepEqual(S(null, { type: "pick", from: null }), { want: "auto" }, "mode not read yet: auto, as before");
  assert.deepEqual(U.modeShown(S({ want: "auto" }, { type: "done", r: { ok: false, mode: "plan" }, now: 5 }), "acceptEdits"), { mode: "plan", switching: false });
  assert.equal(S({ want: "auto" }, { type: "done", r: { ok: false, error: "A prompt or menu is open." } }), null);
  assert.deepEqual(U.modeShown(null, "acceptEdits"), { mode: "acceptEdits", switching: false });
});

test("mode switch on the phone: a tap on the sheet's Mode row stops at the composer's handler, so the sheet stays open", () => {
  const fs = require("fs"), path = require("path");
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "compose.js"), "utf8");
  // The redraw detaches the tapped node; app.js's outside-click check (target.closest(".menu") === null) would close the
  // sheet if the click went on. Outside taps and Esc are app.js's and unchanged.
  assert.match(src, /const mode = e\.target\.closest\?\.\("\[data-mode\]"\); if \(mode\) \{ if \(mode\.closest\("\.menu"\)\) e\.stopPropagation\(\); toggleMode\(mode\); return; \}/);
  assert.match(src, /\}, true\);\n\ndocument\.addEventListener\("paste"/, "the composer's click handler is a capture listener (runs before app.js's)");
  const app = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  assert.match(app, /if \(menuEl && e\.target\.isConnected && !e\.target\.closest\("\.menu"\)\) closeMenu\(\);/);
  assert.match(app, /if \(e\.key === "Escape" && menuEl\) \{ closeMenu\(\);/);
});

test("a scrolled-up log never redraws mid-gesture; his own tap and pinned logs draw at once", () => {
  assert.equal(U.deferDraw({ pinned: false, busy: true }), true);
  assert.equal(U.deferDraw({ pinned: false, busy: false }), false);
  assert.equal(U.deferDraw({ pinned: true, busy: true }), false);
  assert.equal(U.deferDraw({ pinned: false, busy: true, mine: true }), false);
  assert.equal(U.deferDraw({ pinned: false, busy: true, forceBottom: true }), false);
  // His selection (ruled 2026-11-21 7:18 AM CST): any log waits while he selects, pinned or not; his own tap still draws.
  assert.equal(U.deferDraw({ pinned: true, busy: false, selecting: true }), true);
  assert.equal(U.deferDraw({ pinned: false, busy: false, selecting: true }), true);
  assert.equal(U.deferDraw({ pinned: true, selecting: true, mine: true }), false);
  assert.equal(U.deferDraw({ pinned: true, selecting: true, forceBottom: true }), false);
});

test("a selection or a field he is in survives a redraw: chat, rail, notes and Inbox", () => {
  const fs = require("fs"), path = require("path");
  const rd = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");
  const util = rd("renderer/util.js");
  assert.match(util, /const HOLD_MAX_MS = 2 \* 60 \* 1000;/, "a selection left behind cannot freeze a pane");
  assert.match(util, /const busy = \(el\) => !forcing &&/, "an overdue redraw is not held again");
  assert.match(util, /document\.addEventListener\("selectionchange", \(\) => \{ if \(!pressIn\) release\(false\); \}\);/);
  const chat = rd("renderer/chat.js");
  assert.match(chat, /if \(selecting\) CRHold\.later\(`log:\$\{k\}`, el, \(\) => \{ if \(deferred\[k\]\) renderLog\(k, deferred\[k\]\); \}\);/);
  assert.match(rd("renderer/app.js"), /CRHold\.keepFocus\(rowsEl, \(\) => \{ rowsEl\.innerHTML = \(linkView \? "" : inboxEntryHtml\(\)\)/);
  const notes = rd("renderer/notes.js");
  assert.match(notes, /if \(CRHold\.busy\(list\)\) CRHold\.later\("notes", list, ntDraw\);\n    else \{[^}]*?CRHold\.keepFocus\(list,/);
});

test("a reset while scrolled up keeps the older items he is reading", () => {
  const it = (seq) => ({ seq, kind: "assistant", text: "t" + seq });
  const old = [it(1), it(2), it(3), it(4), it(5)];
  // a resync that carries only the newest page: 1–3 stay in front, nothing doubled
  assert.deepEqual(U.keepOnReset(old, [it(4), it(5), it(6)]).map((x) => x.seq), [1, 2, 3, 4, 5, 6]);
  // a new session's reset carrying everything: unchanged
  assert.deepEqual(U.keepOnReset(old, [it(1), it(2), it(3), it(4), it(5), it(6)]).map((x) => x.seq), [1, 2, 3, 4, 5, 6]);
  // the Mac app restarted (numbering began again): the new list wins
  assert.deepEqual(U.keepOnReset(old, [it(1), it(2)]).map((x) => x.seq), [1, 2]);
  // an empty reset keeps what is drawn; nothing held takes the list
  assert.deepEqual(U.keepOnReset(old, []).map((x) => x.seq), [1, 2, 3, 4, 5]);
  assert.deepEqual(U.keepOnReset(undefined, [it(7)]).map((x) => x.seq), [7]);
});

test("chat.js defers a scrolled-up redraw and settle() draws it; app.js keeps items on a scrolled-up reset", () => {
  const fs = require("fs"), path = require("path");
  const chat = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "chat.js"), "utf8");
  assert.match(chat, /if \(CRUi\.deferDraw\(\{ pinned: pinned\[k\] !== false, busy: scrollBusy\(k\), mine, forceBottom, selecting \}\)\)/);
  assert.match(chat, /if \(deferred\[k\]\) renderLog\(k, deferred\[k\]\);/);
  const app = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  assert.match(app, /pinned\[key\] === false \? CRUi\.keepOnReset\(items\[key\], list\)/);
  assert.match(app, /items\[key\]\.length > 1000 && pinned\[key\] !== false/);
});

test("the + menu's Screenshots and Prompts rows: one definition for every door", () => {
  assert.equal(U.PLUS_SHOTS.attr, 'data-ps-open="shots"');
  assert.equal(U.PLUS_PROMPTS.attr, 'data-ps-open="prompts"');
  for (const r of [U.PLUS_SHOTS, U.PLUS_PROMPTS]) { assert.ok(r.label && r.hint && r.more === true); assert.match(r.icon, /^<svg [^>]*aria-hidden="true">/); }
  const fs = require("fs"), path = require("path");
  const picker = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "picker.js"), "utf8");
  assert.match(picker, /CRUi\.PLUS_SHOTS/);
  assert.match(picker, /CRUi\.PLUS_PROMPTS/);
});

test("Row mode mark: which lanes stop to ask, a switch in flight, no mark before a mode is read", () => {
  const L = { auto: "Auto mode", acceptEdits: "Accept edits", plan: "Plan mode", default: "Manual", bypassPermissions: "Bypass" };
  const auto = U.rowModeBadge({ mode: "auto", switching: false }, L);
  assert.equal(auto.asks, false); assert.equal(auto.icon, "auto"); assert.equal(auto.cls, "free");
  assert.match(auto.tip, /^Auto mode: works without stopping to ask\. Click to switch to Accept edits\.$/);
  const edits = U.rowModeBadge({ mode: "acceptEdits" }, L);
  assert.equal(edits.asks, true); assert.equal(edits.icon, "edits"); assert.match(edits.tip, /stops to ask before commands.*switch to Auto mode/);
  for (const m of ["default", "plan"]) assert.equal(U.rowModeBadge({ mode: m }, L).asks, true, m);
  assert.equal(U.rowModeBadge({ mode: "bypassPermissions" }, L).asks, false);
  assert.equal(U.rowModeBadge({ mode: "acceptEdits", switching: true }, L).cls, "switching");
  assert.equal(U.rowModeBadge({ mode: null }, L), null);
  // The phone's mark only shows (reported 2026-12-15): its words never say "Click", and its markup takes no tap.
  assert.equal(auto.label, "Auto mode: works without stopping to ask.");
  const fs = require("node:fs"), path = require("node:path");
  const app = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  const phoneMark = app.match(/if \(window\.CR_PHONE\) return `([^`]*)`/);
  assert.ok(phoneMark && /class="rmode /.test(phoneMark[1]) && !/data-rowmode|role="button"|tabindex/.test(phoneMark[1]), "the phone's mark is not a button");
  assert.match(fs.readFileSync(path.join(__dirname, "..", "src", "phone", "phone.css"), "utf8"), /\.ag-n \.rmode \{[^}]*pointer-events: none/);
  assert.equal(U.rowModeBadge({ mode: "somethingNew" }, L), null, "an unknown mode shows no mark rather than a guess");
  assert.equal(U.rowModeBadge(null, L), null);
});

test("attPlan: a chip that only finished uploading keeps its picture; the row is never rebuilt whole", () => {
  const { attPlan } = require("../src/lib/ui.js");
  const a = { html: "<a up>", src: "data:a" }, aDone = { html: "<a>", src: "data:a" }, b = { html: "<b>", src: "" };
  assert.deepEqual(attPlan([a], [a]), ["keep"], "typing: nothing changes");
  assert.deepEqual(attPlan([a], [aDone]), ["state"], "the same picture, uploaded: its <img> stays");
  assert.deepEqual(attPlan([b], [{ html: "<b pic>", src: "data:b" }]), ["swap"], "a name chip that got its picture late");
  assert.deepEqual(attPlan([b], [{ html: "<b done>", src: "" }]), ["swap"], "a file chip has no picture to keep");
  assert.deepEqual(attPlan([a], [a, b]), ["keep", "add"], "a second file leaves the first alone");
  assert.deepEqual(attPlan([a, b], [b]), ["swap"], "one removed: the caller drops the extra chips");
  assert.deepEqual(attPlan([], []), []);
});

test("the attachment row: changed chip by chip, and a picture's chip is first drawn with its picture", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../src/renderer/compose.js"), "utf8");
  const sync = src.slice(src.indexOf("function syncComposer"), src.indexOf("function drawChips"));
  assert.match(sync, /drawChips\(t, /); assert.doesNotMatch(sync, /t\.innerHTML/, "syncComposer never rebuilds the row itself");
  const att = src.slice(src.indexOf("async function attachFiles"));
  assert.ok(att.indexOf("Promise.race([Promise.all(reads)") < att.indexOf("syncComposer(k)", att.indexOf("Promise.race")), "the first draw waits for the pictures");
  assert.match(att, /if \(drawn\) syncComposer\(k\)/, "a picture read after the wait still shows");
});

test("attChip: a file on its way shows at once, dimmed under a spinner; done, its name or picture (Mac chat and mail sidebar alike)", () => {
  const { attChip } = require("../src/lib/ui.js");
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const pic = attChip({ name: "a.png", src: "data:image/png;base64,x", uploading: true }, "<X>", "<D>", esc);
  assert.match(pic, /^<span class="att uploading"><img src="data:image\/png;base64,x" alt="a.png" title="Adding…"><span class="att-up" role="status" aria-label="Adding a.png"><span class="spin"><\/span><\/span><X><\/span>$/);
  assert.equal(attChip({ name: "b.pdf", uploading: true }, "<X>", "<D>", esc), '<span class="att file uploading" title="Adding…"><span class="spin"></span><span class="att-name">Adding b.pdf…</span><X></span>');
  assert.equal(attChip({ name: "b.pdf", path: "/u/b.pdf" }, "<X>", "<D>", esc), '<span class="att file" title="/u/b.pdf"><D><span class="att-name">b.pdf</span><X></span>');
  assert.equal(attChip({ name: "b.pdf" }, "<X>", "<D>", esc), '<span class="att file" title="b.pdf"><D><span class="att-name">b.pdf</span><X></span>');
});

test("wheelSwipe: one step per two-finger swipe, its coasting tail ignored, a fresh push steps again (G2)", () => {
  const U = require("../src/lib/ui");
  let st = null, steps = [];
  const feed = (dx, dy, t) => { const r = U.wheelSwipe(st, dx, dy, t); st = r.st; if (r.step) steps.push(r.step); };
  [12, 20, 25].forEach((dx, n) => feed(dx, 1, n * 16));
  assert.deepEqual(steps, [], "under the mark: nothing yet");
  feed(30, 2, 48);
  assert.deepEqual(steps, [1], "fingers moving left (deltaX > 0) is next");
  [28, 22, 15, 9, 4, 1].forEach((dx, n) => feed(dx, 0, 64 + n * 16));
  assert.deepEqual(steps, [1], "the tail never steps a second time");
  [3, 6, 10, 14, 18].forEach((dx, n) => feed(-dx, 0, 180 + n * 16));
  assert.deepEqual(steps, [1], "a slow drift in the tail is not a swipe");
  st = null; steps = [];
  [30, 40].forEach((dx, n) => feed(dx, 0, n * 16)); [10, 5, 2].forEach((dx, n) => feed(dx, 0, 40 + n * 16));
  [-25, -45].forEach((dx, n) => feed(dx, 0, 100 + n * 16));
  assert.deepEqual(steps, [1, -1], "a fresh push during the tail is the next swipe, back this time");
  st = null; steps = [];
  for (let n = 0; n < 12; n++) feed(8, 40, n * 16);
  assert.deepEqual(steps, [], "a mostly up-and-down scroll never steps");
  [40, 40].forEach((dx, n) => feed(dx, 0, 2000 + n * 16)); [40, 40].forEach((dx, n) => feed(dx, 0, 3000 + n * 16));
  assert.deepEqual(steps, [1, 1], "after a quiet gap each swipe steps once");
  const files = require("fs").readFileSync(require("path").join(__dirname, "..", "src", "renderer", "files.js"), "utf8");
  const part = files.slice(files.indexOf("let fvWheel = null;"));
  assert.match(part, /if \(v\.zoom && !v\.zoom\.atFit\(\)\) \{ fvWheel = null; return; \}/, "zoomed: the swipe pans, as before");
  assert.match(part, /window\.CR_PHONE \|\| v\.ids\.length < 2 \|\| e\.ctrlKey \|\| e\.metaKey/);
  assert.match(part, /if \(r\.step && v\.ids\[v\.idx \+ r\.step\]\) fvStep\(r\.step\);/);
});

test("runStrip: one layout for the flush tracker and every workflow run; the bar is solid and spans whatever the step count", () => {
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const UI = require("../src/lib/ui.js");
  const h = UI.runStrip({ name: "Flush <9>", pos: "Step 1 of 8", line: "Getting ready · 5 of 8", segs: "cttttttt", nowAttr: ' style="animation-delay:-5ms"' }, esc);
  assert.match(h, /^<div class="rstrip"><span class="rs-head"><span class="rs-name">Flush &lt;9&gt;<\/span><span class="rs-pos">Step 1 of 8<\/span><\/span><span class="rs-line">Getting ready · 5 of 8<\/span>/);
  // Equal steps in a row are one slice as wide as their count, so 8 steps and 23 draw the same bar.
  assert.match(h, /<span class="rs-bar" aria-hidden="true"><i class="rs-seg rs-c" style="flex-grow:1"><b style="animation-delay:-5ms"><\/b><\/i><i class="rs-seg rs-t" style="flex-grow:7"><\/i><\/span><\/div>$/);
  assert.equal(UI.runBar("d".repeat(10) + "c" + "t".repeat(12)).match(/flex-grow:\d+/g).join(), "flex-grow:10,flex-grow:1,flex-grow:12");
  assert.equal(UI.runBar("x<>"), "", "only the five step letters are drawn");
  // Needs you takes the place's slot; the place leads line two. A stale strip has no bar. A button for the phone's Flush strip.
  const n = UI.runStrip({ name: "A", pos: "Step 2 of 3", line: "Gates", needs: true, segs: "dct", tip: 'Say "go"', tag: "button", cls: "pfl", attrs: " data-pv-flush", tail: "<svg></svg>" }, esc);
  assert.match(n, /^<button type="button" class="rstrip pfl needs" title="Say &quot;go&quot;" data-pv-flush>/);
  assert.match(n, /<span class="rs-needs">Needs you<\/span><svg><\/svg><\/span><span class="rs-line">Step 2 of 3 · Gates<\/span>/);
  assert.doesNotMatch(UI.runStrip({ name: "A", line: "No update in 3 days", stale: true, segs: "dct" }, esc), /rs-bar|rs-pos/);
  // Both doors draw through it, and neither add-on keeps a layout of its own.
  const read = (rel) => require("fs").readFileSync(require("path").join(__dirname, "..", "src", rel), "utf8");
  // Times (ruled 2026-12-15): a caption under the bar, each side alone keeps its side; the wait beside Needs you.
  const t = UI.runStrip({ name: "A", pos: "Step 2 of 3", line: "Gates", segs: "dct", stepFor: "12m", total: "1h 48m" }, esc);
  assert.match(t, /<\/span><span class="rs-foot"><span>12m on this step<\/span><span>1h 48m total<\/span><\/span><\/div>$/);
  assert.match(UI.runStrip({ name: "A", segs: "dct", total: "3m" }, esc), /<span class="rs-foot"><span><\/span><span>3m total<\/span><\/span>/);
  assert.match(UI.runStrip({ name: "A", segs: "dct", needs: true, wait: "<1m" }, esc), /<span class="rs-needs">Needs you · &lt;1m<\/span>/);
  assert.doesNotMatch(h + n, /rs-foot|Needs you ·/);
  assert.doesNotMatch(UI.runStrip({ name: "A", line: "No update in 3 days", stale: true, segs: "dct", stepFor: "1m", total: "2m" }, esc), /rs-foot/);
  assert.deepEqual([0, 59e3, 12 * 6e4, 108 * 6e4, 120 * 6e4, 27 * 36e5, 96 * 36e5, -1, NaN, "5"].map(UI.runAgo), ["<1m", "<1m", "12m", "1h 48m", "2h", "1d 3h", "4d", "", "", ""]);
  assert.match(read("renderer/styles.css"), /^\.rs-foot \{ display: flex; justify-content: space-between; margin-top: 5px; font-family: var\(--mono\); font-size: 10\.5px; line-height: 14px; color: var\(--faint-text\);/m);
  assert.match(read("phone/phone.css"), /^\.phone \.rs-foot \{ font-family: inherit; font-size: 12px; line-height: 16px; color: var\(--muted\); margin-top: 8px; \}/m);
  assert.match(read("addons/flush/renderer.js"), /CRUi\.runStrip\(/);
  assert.match(read("addons/workflows/renderer.js"), /CRUi\.runStrip\(/);
  assert.doesNotMatch(read("addons/flush/flush.css") + read("addons/workflows/workflows.css"), /\.fl-head|\.fl-bar|\.wf-bar|\.wf-head/);
  assert.match(read("renderer/styles.css"), /\.rs-bar \{[^}]*display: flex/);
});
