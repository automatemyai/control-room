"use strict";
// The Dev servers area (renderer/devsrv.js; SPEC "Dev servers"): loaded into a bare context with stand-ins for the
// page, so a click runs the page's own handler and main's answers come from fakes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = path.join(__dirname, "../src/renderer/devsrv.js");
const ROW = (o) => ({ id: "app", name: "Shop app", port: 3000, phase: "stopped", running: false, ours: false, words: "Off", ...o });

function page({ phone = false, answers = {} } = {}) {
  const on = {}, slot = { innerHTML: "", hidden: true }, calls = [], sections = {};
  const ctx = {
    document: { addEventListener: (t, f) => { on[t] = f; }, getElementById: (id) => (id === "devsrv" ? slot : null) },
    location: { hostname: "mac.example.ts.net" },
    window: { CR_PHONE: phone, cr: {
      devStart: async (id) => { calls.push(["start", id]); return answers.start || { ok: true }; },
      devStop: async (id) => { calls.push(["stop", id]); return answers.stop || { ok: true }; },
      devOpen: async (id) => { calls.push(["open", id]); return answers.open || { ok: true }; },
    } },
    settingsSection: (s) => { sections[s.id] = s; },
    esc: (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(SRC, "utf8"), ctx);
  const take = (rows) => { ctx.__s = { devServers: rows }; vm.runInContext("devsrvTake(__s)", ctx); };
  const click = async (attr, id) => {
    const ds = { [attr]: id };
    const t = { dataset: ds, disabled: false, closest: () => t };
    on.click({ target: t, preventDefault() {}, stopPropagation() {} });
    await new Promise((r) => setImmediate(r));
  };
  return { slot, take, click, calls, sections, on };
}

test("no servers configured: the area stays hidden and empty", () => {
  const p = page();
  p.take(null);
  assert.equal(p.slot.innerHTML, "");
  assert.equal(p.slot.hidden, true);
});

test("stopped: nothing on the rail (ruled 12-10); Settings has the row with Start, and the click asks main", async () => {
  const p = page();
  p.take([ROW()]);
  assert.equal(p.slot.hidden, true);
  assert.equal(p.slot.innerHTML, "");
  const h = p.sections.devservers.html();
  assert.match(h, /data-tone="grey"/);
  assert.match(h, /<span class="sm-l">Shop app<\/span><small class="dsv-w">Off</);
  assert.match(h, /data-dsv-start="app">Start</);
  assert.doesNotMatch(h, /data-dsv-open/);
  assert.equal(p.sections.devservers.value(), "Off");
  assert.equal(p.sections.devservers.click(), "keep");
  await p.click("dsvStart", "app");
  assert.deepEqual(p.calls, [["start", "app"]]);
});

test("running: green dot, Stop and Open; started outside says so", async () => {
  const p = page();
  p.take([ROW({ phase: "running", running: true, words: "Started by an agent · won't turn off on its own" })]);
  assert.match(p.slot.innerHTML, /data-tone="green"/);
  assert.match(p.slot.innerHTML, /Started by an agent/);
  assert.match(p.slot.innerHTML, /data-dsv-stop="app">Stop</);
  assert.match(p.slot.innerHTML, /data-dsv-open="app"/);
  await p.click("dsvOpen", "app");
  await p.click("dsvStop", "app");
  assert.deepEqual(p.calls, [["open", "app"], ["stop", "app"]]);
});

test("starting, stopping, waiting: amber, the button off, no Open", () => {
  for (const phase of ["starting", "stopping", "waiting"]) {
    const p = page();
    p.take([ROW({ phase, running: phase !== "starting", words: phase })]);
    for (const h of [p.slot.innerHTML, p.sections.devservers.html()]) {
      assert.match(h, /data-tone="amber"/, phase);
      assert.match(h, /" disabled>(Start|Stop)</, phase);
      assert.doesNotMatch(h, /data-dsv-open/, phase);
    }
  }
});

test("main's refusal shows under the row until the phase changes", async () => {
  const p = page({ answers: { stop: { ok: false, line: "Waiting for a build to finish" } } });
  p.take([ROW({ phase: "running", running: true, words: "Used 1m ago" })]);
  await p.click("dsvStop", "app");
  assert.match(p.slot.innerHTML, /class="dsv-err" role="alert">Waiting for a build to finish</);
  p.take([ROW()]);
  assert.doesNotMatch(p.slot.innerHTML, /dsv-err/);
});

test("a refused Start shows on the Settings page, the rail stays empty", async () => {
  const p = page({ answers: { start: { ok: false, line: "Port 3000 is taken" } } });
  p.take([ROW()]);
  await p.click("dsvStart", "app");
  assert.equal(p.slot.innerHTML, "");
  assert.match(p.sections.devservers.html(), /class="dsv-err" role="alert">Port 3000 is taken</);
});

test("names are escaped", () => {
  const p = page();
  p.take([ROW({ name: "<x>", phase: "running", running: true })]);
  assert.match(p.slot.innerHTML, /&lt;x&gt;/);
  assert.match(p.sections.devservers.html(), /&lt;x&gt;/);
  assert.doesNotMatch(p.sections.devservers.html(), /<x>/);
});

test("the phone: no rail and no click handler; Settings page has Open to this Mac's address, never Start or Stop", () => {
  const p = page({ phone: true });
  p.take([ROW({ phase: "running", running: true, words: "Used 2m ago" }), ROW({ id: "b", name: "Other", port: 4000 })]);
  assert.equal(p.slot.innerHTML, "");
  assert.equal(p.on.click, undefined);
  const s = p.sections.devservers;
  assert.equal(s.value(), "1 running");
  const h = s.html();
  assert.match(h, /href="http:\/\/mac\.example\.ts\.net:3000" target="_blank"/);
  assert.doesNotMatch(h, /:4000/, "a stopped server has no Open");
  assert.doesNotMatch(h, /data-dsv-(start|stop)/);
});

test("the Mac's Settings page: every project, running with Stop and Open, off with Start; none configured: no page", () => {
  const p = page();
  p.take([ROW({ phase: "running", running: true, words: "In use" }), ROW({ id: "b", name: "Other", port: 4000 })]);
  const h = p.sections.devservers.html();
  assert.match(h, /data-dsv-open="app"[^>]*>Open<\/button><button[^>]*data-dsv-stop="app">Stop</);
  assert.match(h, /data-dsv-start="b">Start</);
  assert.equal((p.slot.innerHTML.match(/dsv-row/g) || []).length, 1, "the rail: the running one only");
  p.take(null);
  assert.equal(p.sections.devservers.html(), "");
});

test("one Open button, never a Laptop button (his 12-07: Open goes to the laptop on its own)", async () => {
  const p = page();
  p.take([ROW({ phase: "running", running: true, words: "In use" })]);
  assert.equal((p.slot.innerHTML.match(/<button/g) || []).length, 2, "Stop and Open only");
  assert.doesNotMatch(p.slot.innerHTML, /data-dsv-laptop|>Laptop</);
  await p.click("dsvOpen", "app");
  assert.deepEqual(p.calls, [["open", "app"]]);
});
