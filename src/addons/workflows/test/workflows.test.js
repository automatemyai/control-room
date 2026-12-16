"use strict";
// The workflows add-on (SPEC "Workflows"): the config list, a run file's shape, the strip's words, main's reader
// against real files in a scratch folder, and the page half run in a vm with a fake document.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const W = require("../lib");
const { createWorkflows } = require("../main");
const A = require("../../../main/addons");

const DIR = path.join(__dirname, "..");
const ENTRY = { id: "release", name: "Release", dir: "/runs" };
const T0 = Date.parse("2026-01-10T12:00:00Z");
const run = (over = {}) => ({ workflow: "release", run_id: "4-2", title: "4.2", status: "open", lead: "Lead",
  helpers: [{ name: "One", state: "ready" }, { name: "Two" }], current_step: "8b",
  steps: [{ id: "1", title: "Gather", status: "done" }, { id: "1a", title: "Sort", status: "skipped" },
    { id: "8b", title: "Gates", status: "current", applies_to: 7, done: 5, retry: 2 }, { id: "9", title: "Ship", status: "todo" }],
  waiting_on: [], updated_at: "2026-01-10T11:00:00Z", ...over });
const strip = (over, o = {}) => W.stripOf(W.parseRun(JSON.stringify(run(over)), ENTRY, "file"), ENTRY, { now: T0, ...o });

test("parseWorkflows: id, name and an absolute folder; the first of each id; at most 12", () => {
  assert.deepEqual(W.parseWorkflows([{ id: "release", name: " Release\n", dir: "/a/runs/" }, { id: "release", name: "Twice", dir: "/b" }]),
    [{ id: "release", name: "Release", dir: "/a/runs" }]);
  for (const bad of [{ id: "Release", name: "x", dir: "/a" }, { id: "a", name: "", dir: "/a" }, { id: "a", name: "x", dir: "a/b" },
    { id: "a", name: "x", dir: "/a/../b" }, { id: "a", name: "x" }, null, "a", ["a"]]) assert.deepEqual(W.parseWorkflows([bad]), []);
  for (const bad of [null, undefined, {}, "x", 3]) assert.deepEqual(W.parseWorkflows(bad), []);
  assert.equal(W.parseWorkflows(Array.from({ length: 20 }, (_, i) => ({ id: "w" + i, name: "W", dir: "/w" }))).length, 12);
  assert.equal(W.parseWorkflows([{ id: "a", name: "x".repeat(80), dir: "/a" }])[0].name.length, 40);
});

test("parseRun: tolerant of bad JSON, unknown fields ignored, another workflow's file refused", () => {
  for (const bad of ["", "nope", "[]", "null", '{"status":"running"}', '{"workflow":"other","status":"open"}']) assert.equal(W.parseRun(bad, ENTRY, "f"), null, bad);
  const r = W.parseRun(JSON.stringify(run({ owners: ["a", "b"], extra: { deep: 1 } })), ENTRY, "f");
  assert.equal(r.runId, "4-2");
  assert.equal(r.owners, undefined);
  assert.equal(r.steps.length, 4);
  assert.deepEqual(r.steps[2], { id: "8b", title: "Gates", status: "current", appliesTo: 7, done: 5, retry: 2, startedAt: null });
  assert.deepEqual(r.helpers, [{ name: "One", state: "ready", for: "" }, { name: "Two", state: "", for: "" }]);
  // The barest file: only a status. The run id is the file's name; every list is empty.
  const bare = W.parseRun('{"status":"open"}', ENTRY, "2026-01");
  assert.deepEqual([bare.runId, bare.steps, bare.helpers, bare.waiting, bare.updatedAt], ["2026-01", [], [], [], null]);
  // Wrong types never throw: a bad step status reads as to do, bad rows are dropped.
  const odd = W.parseRun(JSON.stringify({ status: "open", steps: [3, null, { id: 7, title: ["x"], status: "nope" }], helpers: "x", waiting_on: [{ what: "no who" }, "x"], updated_at: {} }), ENTRY, "f");
  assert.deepEqual(odd.steps, [{ id: "7", title: "", status: "todo", appliesTo: null, done: null, retry: 0, startedAt: null }]);
  assert.deepEqual([odd.helpers, odd.waiting], [[], []]);
});

test("the strip's words: name and run, the step's place and title, its count, needs you", () => {
  const s = strip();
  assert.equal(s.name, "Release · 4.2");
  assert.deepEqual([s.pos, s.line], ["Step 3 of 4", "Gates · 5 of 7 · retry 2"]);
  assert.equal(s.count, "5 of 7");
  assert.equal(s.segs, "dsct");
  assert.deepEqual([s.needs, s.stale, s.key, s.lead], [false, false, "release/4-2", "Lead"]);
  assert.deepEqual(s.helpers, ["One (ready)", "Two"]);
  assert.equal(strip({ title: undefined }).name, "Release · 4-2", "no title: the run id");
  // The count is THAT step's own; lists count as their length; none without applies_to; never more than it.
  const steps = (o) => ({ steps: [{ id: "8b", title: "Gates", status: "current", ...o }] });
  assert.equal(strip(steps({ applies_to: ["a", "b", "c"], done: ["a"] })).count, "1 of 3");
  assert.equal(strip(steps({ done: 2 })).count, "");
  assert.equal(strip(steps({ applies_to: 3 })).count, "0 of 3");
  assert.equal(strip(steps({ applies_to: 3, done: 9 })).count, "3 of 3");
  assert.deepEqual([strip(steps({})).pos, strip(steps({})).line], ["Step 1 of 1", "Gates"], "no retry word at zero");
  assert.equal(strip(steps({ status: "blocked" })).line, "Gates · blocked");
  assert.equal(strip(steps({ status: "blocked" })).segs, "b");
  // current_step that names no step: the first step marked current; neither: no place line.
  assert.equal(strip({ current_step: "zz" }).pos, "Step 3 of 4");
  { const n = strip({ current_step: undefined, steps: [{ id: "1", title: "A", status: "done" }] }); assert.deepEqual([n.pos, n.line], ["", ""]); }
});

test("needs you only while waiting_on names the user; a ruling can be owed at any step", () => {
  assert.equal(strip({ waiting_on: [{ who: "Two", what: "its sign-off", since: "2026-01-10T10:00:00Z" }] }).needs, false);
  const s = strip({ waiting_on: [{ who: "Two", what: "its sign-off" }, { who: "user", step: "1", what: "Approve the list", since: "2026-01-10T10:00:00Z" }] });
  assert.deepEqual([s.needs, s.what], [true, "Approve the list"]);
});

test("stale: a file older than its lead's last turn by a day; an unknown lead counts from now", () => {
  const old = { updated_at: "2026-01-07T11:00:00Z" };
  assert.equal(strip(old, { leadTurnAt: Date.parse("2026-01-07T20:00:00Z") }).stale, false, "the lead has been quiet since: still the truth");
  const s = strip(old, { leadTurnAt: Date.parse("2026-01-09T20:00:00Z") });
  assert.deepEqual([s.stale, s.pos, s.line, s.count], [true, "", "No update in 3 days", ""]);
  assert.equal(strip(old).stale, true, "no known lead: from now");
  assert.equal(strip({ updated_at: undefined }, { mtime: T0 - 2 * W.DAY }).line, "No update in 2 days", "no updated_at: the file's own time");
  assert.equal(strip({ updated_at: undefined }).stale, false, "no time at all: never stale");
});

test("stripsOf: only open runs, config order then run id, at most 8; each lead's turn asked by name", () => {
  const mk = (id, status = "open", lead = "Lead") => ({ run: W.parseRun(JSON.stringify(run({ run_id: id, title: undefined, status, lead })), ENTRY, id), mtime: T0 });
  const other = { id: "close", name: "Month end", dir: "/c" };
  const asked = [];
  const out = W.stripsOf([{ entry: ENTRY, runs: [mk("15th"), mk("9", "closed"), mk("10th"), mk("8", "cancelled")] },
    { entry: other, runs: [{ run: W.parseRun('{"status":"open","lead":"B"}', other, "jan"), mtime: T0 }] }],
  { now: T0, leadTurnAt: (l) => { asked.push(l); return null; } });
  assert.deepEqual(out.map((s) => s.name), ["Release · 10th", "Release · 15th", "Month end · jan"]);
  assert.deepEqual(asked, ["Lead", "Lead", "B"]);
  assert.equal(W.stripsOf([{ entry: ENTRY, runs: Array.from({ length: 12 }, (_, i) => mk("r" + i)) }], { now: T0 }).length, W.MAX_STRIPS);
});

test("main's reader: real files in a scratch folder; reads only what changed; never writes", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-wf-"));
  const put = (name, body) => fs.writeFileSync(path.join(dir, name), typeof body === "string" ? body : JSON.stringify(body));
  put("4-2.json", run());
  put("4-1.json", run({ run_id: "4-1", status: "closed" }));
  put("bad.json", "{ not json");
  put(".4-3.json.tmp", run({ run_id: "half" }));
  put(".hidden.json", run({ run_id: "hidden" }));
  put("notes.txt", "x");
  put("big.json", JSON.stringify(run({ run_id: "big", pad: "x".repeat(300 * 1024) })));
  fs.mkdirSync(path.join(dir, "folder.json"));
  fs.symlinkSync(path.join(dir, "4-2.json"), path.join(dir, "link.json"));
  let now = T0, reads = 0;
  const fsp = { ...fs.promises, readFile: (...a) => { reads++; return fs.promises.readFile(...a); } };
  const before = fs.readdirSync(dir).sort();
  const w = createWorkflows({ entries: [{ ...ENTRY, dir }, { id: "gone", name: "Gone", dir: path.join(dir, "missing") }], now: () => now, fsp, leadTurnAt: () => T0 });
  assert.deepEqual(w.view(), []);
  assert.equal(await w.poll(), true);
  assert.deepEqual(w.view().map((s) => s.name), ["Release · 4.2"]);
  assert.equal(reads, 3, "the two run files and the bad one; never the big one, the link, the folder or a dot file");
  now += 1000;
  assert.equal(await w.poll(), false, "inside 5 s: no look");
  now += 5000;
  assert.equal(await w.poll(), false);
  assert.equal(reads, 3, "unchanged files are not read again");
  // The lead moves a step (temp file + rename) and opens a second run.
  fs.writeFileSync(path.join(dir, ".4-2.json.tmp"), JSON.stringify(run({ current_step: "9", updated_at: "2026-01-10T11:30:00Z" })));
  fs.renameSync(path.join(dir, ".4-2.json.tmp"), path.join(dir, "4-2.json"));
  put("4-3.json", run({ run_id: "4-3", title: "4.3" }));
  now += 5000;
  assert.equal(await w.poll(), true);
  assert.deepEqual(w.view().map((s) => [s.name, s.line]), [["Release · 4.2", "Ship"], ["Release · 4.3", "Gates · 5 of 7 · retry 2"]]);
  // Closed: its strip goes. Removed: gone too.
  put("4-2.json", run({ status: "closed" }));
  fs.rmSync(path.join(dir, "4-3.json"));
  assert.equal(await w.poll(true), true);
  assert.deepEqual(w.view(), []);
  assert.deepEqual(fs.readdirSync(dir).sort(), before, "nothing written or removed by the reader");
});

test("the shipped template: its config entry parses and its run draws", () => {
  const t = JSON.parse(fs.readFileSync(path.join(DIR, "template.json"), "utf8"));
  const [entry] = W.parseWorkflows([t.config]);
  assert.ok(entry);
  const s = W.stripOf(W.parseRun(JSON.stringify(t.run), entry, "x"), entry, { now: Date.parse(t.run.updated_at) });
  assert.deepEqual([s.name, s.line, s.count, s.segs], ["Release · 4.2", "Check it · 1 of 2", "1 of 2", "dctt"]);
  const m = A.parseManifest(fs.readFileSync(path.join(DIR, "manifest.json"), "utf8"), "workflows");
  assert.deepEqual(m.needs, ["workflows"]);
  assert.deepEqual(A.resolve(["workflows"], {}).off, [{ name: "workflows", why: "config unset: workflows" }]);
  assert.equal(A.resolve(["workflows"], { workflows: [t.config] }).on.length, 1);
});

// ---------- the page half, run for real in a vm with a fake document ----------

function page({ phone = false } = {}) {
  const made = [];
  const el = (id) => ({ id, className: "", hidden: false, innerHTML: "", parentNode: null, nextSibling: null });
  const parent = { inserted: [], insertBefore(node, ref) { this.inserted.push([node, ref]); node.parentNode = this; } };
  const anchors = { flush: { ...el("flush"), parentNode: parent, nextSibling: "after-flush" }, pflush: { ...el("pflush"), parentNode: parent, nextSibling: "after-pflush" } };
  const document = {
    head: { appendChild: (n) => made.push(n) },
    createElement: (tag) => { const n = el(""); n.tag = tag; return n; },
    getElementById: (id) => (id === "wf" ? (parent.inserted[0] || [null])[0] : anchors[id] || null),
  };
  const window = { CR_PHONE: phone };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ctx = vm.createContext({ CRUi: require("../../../lib/ui.js"), document, window, location: { protocol: phone ? "https:" : "file:" }, esc });
  vm.runInContext(fs.readFileSync(path.join(DIR, "renderer.js"), "utf8"), ctx);
  return { ctx, made, parent, box: () => document.getElementById("wf") };
}

test("the page: one strip per run under the flush tracker, drawn only when it changes, gone with the last run", () => {
  const p = page();
  assert.equal(p.made[0].href, "../addons/workflows/workflows.css");
  const rows = [strip(), strip({ run_id: "4-3", title: "<4.3>", waiting_on: [{ who: "user", what: 'Say "go"' }] })];
  p.ctx.window.crAddonReady.workflows({ workflows: rows });
  const box = p.box();
  assert.equal(p.parent.inserted[0][1], "after-flush");
  assert.equal(box.hidden, false);
  assert.equal(box.innerHTML.split('class="rstrip wf-strip').length - 1, 2);
  assert.match(box.innerHTML, /<span class="rs-name">Release · 4\.2<\/span><span class="rs-pos">Step 3 of 4<\/span>/);
  assert.match(box.innerHTML, /<span class="rs-line">Gates · 5 of 7 · retry 2<\/span>/);
  assert.match(box.innerHTML, /rs-seg rs-d" style="flex-grow:1"><\/i><i class="rs-seg rs-s" style="flex-grow:1"><\/i><i class="rs-seg rs-c" style="flex-grow:1"><b><\/b><\/i><i class="rs-seg rs-t"/);
  assert.match(box.innerHTML, /<span class="rs-line">Step 3 of 4 · Gates · 5 of 7 · retry 2<\/span>/, "needs you: the place moves to line two");
  assert.match(box.innerHTML, /class="rstrip wf-strip needs" title="Lead: Lead\nHelpers: One \(ready\), Two\nNeeds you: Say &quot;go&quot;"/);
  assert.match(box.innerHTML, /Release · &lt;4\.3&gt;<\/span><span class="rs-needs">Needs you<\/span>/);
  assert.equal(p.parent.inserted.length, 1);
  box.innerHTML = "kept";
  p.ctx.workflowsTake({ workflows: rows });
  assert.equal(box.innerHTML, "kept", "the same strips: not redrawn");
  p.ctx.workflowsTake({ workflows: [{ ...strip({ updated_at: "2026-01-01T00:00:00Z" }), segs: "dc<script>" }] });
  assert.match(box.innerHTML, /class="rstrip wf-strip stale"/);
  assert.doesNotMatch(box.innerHTML, /rs-bar|script/);
  for (const none of [{ workflows: [] }, {}, null, { workflows: "x" }]) { p.ctx.workflowsTake(none); assert.deepEqual([box.hidden, box.innerHTML], [true, ""]); }
});

test("the phone page: the same strips under the Flush strip, styles from the phone's address", () => {
  const p = page({ phone: true });
  assert.equal(p.made[0].href, "/addons/workflows/workflows.css");
  p.ctx.workflowsTake({ workflows: [strip()] });
  assert.equal(p.parent.inserted[0][1], "after-pflush");
  assert.match(p.box().innerHTML, /Release · 4\.2/);
});

test("core's seams: the page takes every push, main carries the strips, the config and the keeper name the key", () => {
  const read = (rel) => fs.readFileSync(path.join(DIR, "..", "..", rel), "utf8");
  assert.match(read("renderer/app.js"), /if \(typeof workflowsTake === "function"\) workflowsTake\(s\);/);
  assert.match(read("main/main.js"), /workflows: workflows \? workflows\.view\(\) : null/);
  assert.match(read("main/main.js"), /if \(workflows && await workflows\.poll\(\)\) dirty = true;/);
  assert.equal(typeof require("../../../main/config").workflows, "function");
  assert.match(read("keeper/README.md"), /`workflows\.md`/);
  assert.match(read("keeper/workflows.md"), /template\.json/);
});

// Ruled 2026-12-15 (option E of mockups/strip-times-*.html): a caption under the bar and how long it has waited.
test("times: the step's and the run's from optional started_at, the wait from the earliest since; none on a stale strip", () => {
  const at = (min) => new Date(T0 - min * 60000).toISOString();
  const steps = run().steps.map((s) => (s.id === "8b" ? { ...s, started_at: at(12) } : s));
  const s = strip({ steps, started_at: at(108), waiting_on: [{ who: "user", what: "a", since: at(20) }, { who: "Two", what: "b", since: at(300) }, { who: "user", what: "c", since: at(47) }] });
  assert.deepEqual([s.stepFor, s.total, s.wait], ["12m", "1h 48m", "47m"]);
  // A lead that writes no times (every run file before this): the strip is as it was.
  assert.deepEqual([strip().stepFor, strip().total, strip().wait], ["", "", ""]);
  assert.equal(strip({ waiting_on: [{ who: "user", what: "a" }] }).wait, "");
  // A time ahead of now, or not a time: no words, never a negative or NaN.
  assert.deepEqual([strip({ started_at: new Date(T0 + 60000).toISOString() }).total, strip({ started_at: "soon" }).total, strip({ started_at: {} }).total], ["", "", ""]);
  // Only the CURRENT step's start counts.
  assert.equal(strip({ steps: run().steps.map((x) => (x.id === "1" ? { ...x, started_at: at(500) } : x)) }).stepFor, "");
  const stale = strip({ steps, started_at: at(108), updated_at: "2026-01-07T00:00:00Z", waiting_on: [{ who: "user", what: "a", since: at(20) }] });
  assert.deepEqual([stale.stale, stale.stepFor, stale.total, stale.wait], [true, "", "", ""]);
  assert.match(fs.readFileSync(path.join(DIR, "renderer.js"), "utf8"), /stepFor: w\.stepFor, total: w\.total, wait: w\.wait/);
});
