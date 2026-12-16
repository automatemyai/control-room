"use strict";
// The phone's Agents and Flush screens (SPEC "Phone"): the Flush screen's lane rows (flushlanes.js), the phone list
// that lists each lane once and holds only what the phone drew, the view that only his tap changes, the draft box
// that shrinks after Send, and the done moment that plays once. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const F = require("../src/addons/flush/phonelanes");

const SRC = path.join(__dirname, "..", "src");
const read = (p) => fs.readFileSync(path.join(SRC, p), "utf8");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// stageText exactly as the desktop has it (flushview.js), with a fixed clock.
function deskStageText() {
  const m = /function stageText\(l\) \{[\s\S]*?\n\}/.exec(read("renderer/flushview.js"));
  assert.ok(m, "flushview.js defines stageText");
  return vm.runInNewContext(`(${m[0]})`, { centralTime: () => "5:52 PM" });
}
const H = { esc, disc: (a) => `<span class="disc xs">${esc(a.letter || a.name[0])}</span>`, stageText: deskStageText(),
  lock: '<svg class="lock"></svg>', check: "<svg></svg>", spin: '<span class="spin" aria-hidden="true"></span>' };

const order = ["Integrator", "A", "B", "C", "D", "E", "F", "G", "Researcher"].map((key) => ({ key, letter: key.length === 1 ? key : "", name: "Lane " + key }));
const L = (group, stage, tone, extra) => ({ group, stage, tone, ...extra });
const flush = { n: 9, phase: "running", lanes: {
  A: L("flush", "Waiting on commit", "lock"), B: L("flush", "Signed off", "lock"), C: L("flush", "Needs you", "needs"),
  D: L("flush", "Compacting", "spin"), E: L("flush", "Getting ready", "go"), F: L("free", null, null), G: L("flush", "Compacted", "done"),
  Researcher: L("notes", "Writing notes", "go"), Integrator: L("flush", "Running the flush", "go") } };
const classesOf = (html) => [...html.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/));

test("Flush screen: one row per lane in the flush, Integrator first, then needs-you, then furthest along first", () => {
  const keys = F.laneList(flush, order).map((x) => x.a.key);
  assert.deepEqual(keys, ["Integrator", "C", "G", "D", "B", "A", "Researcher", "E"]);
  assert.ok(!keys.includes("F"), "a free lane is not in the flush list");
});

test("Flush screen rows: the lane's own stage in the desktop's words; needs-you orange and tappable", () => {
  const html = F.lanesHtml(flush, order, H);
  assert.match(html, /<button type="button" class="pfr t-needs" data-ag="C">.*Needs you</);
  assert.match(html, /data-ag="A">.*Waiting on commit</);
  assert.match(html, /data-ag="D">.*<span class="spin"[^>]*><\/span>.*Compacting</);
  assert.equal((html.match(/data-ag=/g) || []).length, 8, "every row opens that lane's chat");
});

test("no phone row or chip ever carries a bare tone class (a bare 'spin' turns the whole row)", () => {
  for (const tone of [...F.TONES, "weird", null]) {
    const html = F.rowHtml({ a: order[1], l: L("flush", "Stage", tone) }, H);
    const row = /<button type="button" class="([^"]*)"/.exec(html)[1].split(" ");
    for (const t of F.TONES) assert.ok(!row.includes(t), `row class ${row.join(" ")} has bare ${t}`);
    if (F.TONES.includes(tone)) assert.ok(row.includes("t-" + tone));
    // The spinner is a small CHILD element, only for working or compacting lanes.
    const spins = classesOf(html).filter((c) => c === "spin").length;
    assert.equal(spins, tone === "spin" || tone === "go" ? 1 : 0, String(tone));
  }
  // Every element the full list draws: "spin" only on the spinner children themselves.
  const html = F.lanesHtml(flush, order, H);
  const bare = [...html.matchAll(/<(\w+)[^>]*class="([^"]*)"/g)].filter((m) => m[2].split(" ").includes("spin") && m[2] !== "spin");
  assert.deepEqual(bare.map((m) => m[0]), []);
});

test("phone sources never put a raw lib/flush.js tone in a class attribute", () => {
  const files = [...fs.readdirSync(path.join(SRC, "phone")).filter((f) => f.endsWith(".js")).map((f) => "phone/" + f),
    "addons/flush/phonelanes.js", "addons/flush/renderer.js"];
  for (const f of files) {
    const src = read(f);
    for (const m of src.matchAll(/class="[^"]*\$\{([^}]*)\}/g)) assert.ok(!/\btone\b/.test(m[1]), `${f}: ${m[0]}`);
  }
});

// ---------- the Agents screen: each lane once, and only his tap changes the view ----------

test("no renderer file hands a function phone.js replaces to a timer or listener by reference", () => {
  // The desktop's `setInterval(renderRail, 60000)` kept the desktop renderRail: every minute it drew the desktop rail
  // (IN THIS FLUSH and all) into the phone's list, which flashed and left a second copy of the lanes below.
  const phone = read("phone/phone.js");
  const replaced = [...phone.matchAll(/^(\w+) = (?:function|async function|\()/gm)].map((m) => m[1]);
  assert.ok(replaced.includes("renderRail") && replaced.includes("openHere"));
  const dir = path.join(SRC, "renderer");
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".js"))) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    for (const name of replaced) {
      const byRef = new RegExp(`(?:setInterval|setTimeout|requestAnimationFrame|queueMicrotask)\\(\\s*${name}\\s*[,)]|addEventListener\\([^,]+,\\s*${name}\\s*[,)]|Observer\\(\\s*${name}\\s*\\)`);
      assert.ok(!byRef.test(src), `${f} passes ${name} by reference: the phone's replacement would never run`);
    }
  }
});

// A tiny element model: enough for patchList (children, dataset, insertBefore, remove, innerHTML, className).
function fakeDom() {
  class El {
    constructor(tag) { this.tag = tag; this.tagName = tag.toUpperCase(); this.dataset = {}; this.attrs = {}; this.kids = []; this.parent = null; this.className = ""; this.innerHTML = ""; }
    get children() { return this.kids.slice(); }
    get firstChild() { return this.kids[0] || null; }
    get nextSibling() { const k = this.parent ? this.parent.kids : []; return k[k.indexOf(this) + 1] || null; }
    setAttribute(n, v) { this.attrs[n] = v; }
    getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
    remove() { if (this.parent) { this.parent.kids.splice(this.parent.kids.indexOf(this), 1); this.parent = null; } }
    insertBefore(el, ref) { el.remove(); el.parent = this; const i = ref ? this.kids.indexOf(ref) : -1; if (i < 0) this.kids.push(el); else this.kids.splice(i, 0, el); }
    appendChild(el) { this.insertBefore(el, null); }
  }
  return { El, document: { createElement: (t) => new El(t) } };
}
function loadPatchList(dom) {
  const src = read("phone/phone.js");
  const a = src.indexOf("const noPhase"), b = src.indexOf("// ---------- the Agents screen");
  assert.ok(a > 0 && b > a);
  return vm.runInNewContext(src.slice(a, b) + "\n;patchList", { document: dom.document });
}

test("the Agents list holds only what the phone drew: a stray desktop rail is removed, each lane once", () => {
  const dom = fakeDom(), patchList = loadPatchList(dom), box = new dom.El("div");
  const list = (keys) => keys.map((k) => ({ id: "a:" + k, tag: "button", cls: "ag", html: k, attrs: { "data-ag": k } }));
  patchList(box, list(["A", "B", "C"]));
  // The desktop rail drawn into the same box: a group header and rows, none with data-pid.
  for (const k of ["IN THIS FLUSH", "A", "B", "C"]) { const el = new dom.El(k.length > 1 ? "div" : "button"); el.innerHTML = k; box.appendChild(el); }
  patchList(box, list(["A", "B", "C"]));
  assert.deepEqual(box.children.map((e) => e.dataset.pid), ["a:A", "a:B", "a:C"]);
  // A duplicate id never survives either.
  const dup = new dom.El("button"); dup.dataset.pid = "a:B"; box.appendChild(dup);
  patchList(box, list(["C", "A", "B"]));
  assert.deepEqual(box.children.map((e) => e.dataset.pid), ["a:C", "a:A", "a:B"]);
});

test("the Agents headings are Needs you · n, then config groupNames' two (the desktop's labels), each agent once", () => {
  const src = read("phone/phone.js"), i = src.indexOf("function phoneGroups("), body = src.slice(i, src.indexOf("\n}\n", i) + 2);
  assert.ok(i > 0);
  const phoneGroups = vm.runInNewContext(`(${body})`, { groupNames: { agents: "Lanes", desk: "Desk" } });
  const shape = (gs) => JSON.parse(JSON.stringify(gs.map((g) => [g.label, g.list.map((a) => a.key)])));
  const order = [{ key: "A" }, { key: "B" }, { key: "Assistant", desk: true }, { key: "Fixer", desk: true }];
  const needs = (keys) => (a) => keys.includes(a.key);
  assert.deepEqual(shape(phoneGroups(order, needs([]))), [["Lanes", ["A", "B"]], ["Desk", ["Assistant", "Fixer"]]]);
  assert.deepEqual(shape(phoneGroups(order, needs(["B", "Fixer"]))),
    [["Needs you · 2", ["B", "Fixer"]], ["Lanes", ["A"]], ["Desk", ["Assistant"]]]);
  assert.deepEqual(shape(phoneGroups(order, needs(["Assistant", "Fixer"]))), [["Needs you · 2", ["Assistant", "Fixer"]], ["Lanes", ["A", "B"]]]);
  // The desktop sidebar's own labels (flushview.js railGroups).
  assert.match(read("renderer/flushview.js"), /\[\[groupNames\.agents, roster\.filter\(\(a\) => !a\.desk\)\], \[groupNames\.desk, roster\.filter\(\(a\) => a\.desk\)\]\]/);
  assert.ok(!src.includes("All agents"));
});

test("the phone view changes only on his tap or history: no state, flush or needs handler sets it", () => {
  const phone = read("phone/phone.js");
  const calls = [...phone.matchAll(/setView\("(\w+)"\)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(calls)].sort(), ["agents", "chat", "flush", "notes"]);
  // renderRail (every state push) and renderFlushView never switch screens or open a chat.
  // The flush add-on's renderer.js replaces phone.js's renderFlushView and renderFlushStrip: both are checked.
  const addon = read("addons/flush/renderer.js");
  for (const [src, fn] of [[phone, "renderRail = function"], [phone, "function renderFlushView"], [phone, "function renderFlushStrip"],
    [addon, "function renderFlushView"], [addon, "function renderFlushStrip"]]) {
    const i = src.indexOf(fn), body = src.slice(i, src.indexOf("\n}", i));
    assert.ok(i >= 0, fn);
    assert.ok(!/setView|openHere|showFlush|showNotes|goAgents|history\./.test(body), `${fn} changes the view`);
  }
  // Desktop handlers the phone loads reach openHere only from a click (bcast-replies.js, mail.js, app.js).
  for (const f of ["app.js", "chat.js", "flushview.js", "compose.js", "compact.js", "card.js", "bcast.js"]) {
    const src = read("renderer/" + f);
    const onState = /window\.cr\.onState\(([\s\S]*?)\);\n/.exec(src);
    if (onState) assert.ok(!/openHere|openSplit|setView/.test(onState[1]), f);
  }
  // The Notes screen opens from its button only: the state push (ntTake) never shows it.
  const notes = read("renderer/notes.js"), take = notes.slice(notes.indexOf("function ntTake"), notes.indexOf("function ntBadge"));
  assert.ok(take.length > 0 && !/showNotes|ntSet|ntToggle/.test(take));
  // The phone's CSS shows the chat stage only on the chat view.
  const css = read("phone/phone.css");
  assert.match(css, /\.phone \.rail, \.phone \.stage, \.phone \.pflushview, \.phone \.pnotes \{[^}]*display: none/);
  assert.match(css, /\.phone\[data-pv="chat"\] \.stage/);
});

// ---------- the draft box ----------

test("the draft box shrinks back after Send (compose.js clears it without an input event)", () => {
  const phone = read("phone/phone.js");
  const i = phone.indexOf("function fitDraft(ta) {"), src = phone.slice(i, phone.indexOf("\n}\n", i) + 2);
  assert.ok(i > 0);
  // The keyboard is open: the visible height is 55% of the screen.
  const fitDraft = vm.runInNewContext(`(${src})`, { innerHeight: 844, window: { visualViewport: { height: 464 } }, visualViewport: { height: 464 },
    CRSpace: require("../src/phone/space"), draftWant: (t) => t.scrollHeight, document: { body: { classList: { contains: () => true } } }, paneChrome: () => 0 });
  const ta = { rows: 2, style: {}, value: "one\ntwo\nthree\nfour", offsetWidth: 300, offsetHeight: 45, clientHeight: 44, selectionEnd: 0,
    get scrollHeight() { return this.value ? 21 * this.value.split("\n").length + 20 : 41; } };
  fitDraft(ta);
  assert.equal(ta.style.height, "105px", "text + padding (10 top, 10 bottom) + border");
  assert.equal(ta.style.overflowY, "hidden");
  ta.value = "x\n".repeat(30); ta.selectionEnd = ta.value.length;
  fitDraft(ta);
  assert.equal(ta.style.height, "155px", "a third of the visible height, not of the screen");
  assert.equal(ta.style.overflowY, "auto");
  assert.equal(ta.scrollTop, ta.scrollHeight, "the caret at the end stays in view");
  // An ask card (or an expanded run panel) in its chat: a quarter (src/phone/space.js).
  const props = {};
  ta.closest = () => ({ querySelector: (s) => (s === ".ask" ? {} : null), style: { setProperty: (n, v) => { props[n] = v; }, getPropertyValue: (n) => props[n] || "" } });
  fitDraft(ta);
  assert.equal(ta.style.height, "116px");
  assert.equal(props["--log-min"], "155px", "the chat keeps its third when nothing else crowds it");
  delete ta.closest;
  ta.value = "";
  fitDraft(ta);
  assert.equal(ta.style.height, "42px");
  const pcss = read("phone/phone.css");
  assert.match(pcss, /\.phone \.composer textarea \{[^}]*padding: 10px 14px/);
  assert.match(pcss, /\.phone\.kb \.composer \{ padding-bottom: calc\(8px \+ var\(--kb-bar\)\); \}/);
  assert.match(pcss, /:root \{ --kb-bar: 0px; \}/, "no band over the keyboard unless a real iPhone shows its bar over the page");
  // …and the phone refits on every syncComposer, which compose.js calls after each clear, restore and fill.
  assert.match(phone, /syncComposer = function \(k\) \{\s*deskSyncComposer\(k\);[\s\S]*?fitDraft\(ta\)/);
  const compose = read("renderer/compose.js");
  for (const m2 of compose.matchAll(/ta\.value = [^;]+;/g)) {
    const after = compose.slice(m2.index, m2.index + 400);
    assert.match(after, /syncComposer\(k\)/, `a draft change without syncComposer after it: ${m2[0]}`);
  }
});

// ---------- the done moment ----------

test("the done moment plays only while .play is on (once), and never under reduced motion", () => {
  const css = read("phone/phone.css"), phone = read("addons/flush/renderer.js");
  for (const m of css.matchAll(/([^{}\n]+)\{[^}]*animation: fl-(?:ring|draw|rise)[^}]*\}/g)) {
    assert.match(m[1], /\.play|\.pfl\.done/, `an unconditional done animation: ${m[1]}`);
  }
  assert.match(phone, /const play = done && flushMode\(\) === "done";/);
  assert.match(read("renderer/styles.css"), /prefers-reduced-motion: reduce\) \{ \*, \*::before, \*::after \{ animation: none !important/);
});
