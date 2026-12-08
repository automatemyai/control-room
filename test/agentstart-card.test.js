"use strict";
// The Start card (renderer/agentstart.js; SPEC § Start button): loaded into a bare context with stand-ins for the page,
// so a click here runs the page's own handler and main's answers come from fakes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = path.join(__dirname, "../src");

function page({ phone = false, agent = {}, answers = {} } = {}) {
  const on = {}, slot = { innerHTML: "" }, calls = [];
  const a = { running: false, start: { phase: "", error: "", folder: "~/Developer/Shop" }, ...agent };
  const ctx = {
    document: { addEventListener: (t, f) => { on[t] = f; }, querySelector: (sel) => (sel.startsWith("[data-start=") ? slot : null) },
    CSS: { escape: (s) => s },
    window: { CR_PHONE: phone, cr: {
      agentStart: async (k) => { calls.push(["start", k]); if (answers.throws) throw new Error(answers.throws); return answers.start || { ok: true }; },
      agentTrust: async (k) => { calls.push(["trust", k]); return answers.trust || { ok: true }; },
    } },
    esc: (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
    rec: () => a, shortName: () => "Shop",
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(SRC, "renderer/agentstart.js"), "utf8"), ctx);
  const run = (code) => vm.runInContext(code, ctx);
  const target = (attr, val) => ({ dataset: { [attr]: val }, closest: (sel) => (sel === `[data-${attr === "startGo" ? "start-go" : "start-trust"}]` ? target(attr, val) : null) });
  const click = async (attr) => { let stopped = false; on.click({ target: target(attr, "s"), preventDefault() {}, stopPropagation() { stopped = true; } }); await new Promise((r) => setImmediate(r)); return stopped; };
  const html = () => { run(`drawStart("s")`); return slot.innerHTML; };
  return { a, html, click, calls };
}

test("no card for a running agent or one without a folder", () => {
  assert.equal(page({ agent: { running: true } }).html(), "");
  assert.equal(page({ agent: { start: null } }).html(), "");
});

test("an offline agent with a folder: its name, its folder and Start; the click asks main", async () => {
  const p = page();
  const h = p.html();
  assert.match(h, /<b>Shop<\/b> isn't running/);
  assert.match(h, /~\/Developer\/Shop/);
  assert.match(h, /data-start-go="s">Start</);
  assert.equal(await p.click("startGo"), true);
  assert.deepEqual(p.calls, [["start", "s"]]);
});

test("starting: the button reads Starting… and is off", () => {
  assert.match(page({ agent: { start: { phase: "starting", error: "", folder: "~/x" } } }).html(), /disabled>Starting…</);
});

test("main's refusal shows under the folder line", () => {
  const h = page({ agent: { start: { phase: "", error: "Its folder isn't there: ~/x", folder: "~/x" } } }).html();
  assert.match(h, /class="start-err">Its folder isn&#39;t there: ~\/x</);
  assert.match(h, /data-start-go="s">Start</, "Start stays to try again");
});

test("a thrown call shows its own line", async () => {
  const p = page({ answers: { throws: "IPC gone" } });
  await p.click("startGo");
  assert.match(p.html(), /class="start-err">IPC gone</);
});

test("the trust question: the folder and Yes, trust it; only the click answers it", async () => {
  const p = page({ agent: { start: { phase: "trust", error: "", folder: "~/Developer/Shop" } } });
  const h = p.html();
  assert.match(h, /trust <b>~\/Developer\/Shop<\/b>/);
  assert.match(h, /data-start-trust="s">Yes, trust it</);
  assert.deepEqual(p.calls, [], "drawing the card presses nothing");
  await p.click("startTrust");
  assert.deepEqual(p.calls, [["trust", "s"]]);
  assert.match(page({ agent: { start: { phase: "trusting", error: "", folder: "~/x" } } }).html(), /disabled>Trusting…</);
});

test("the phone: the card says to start it from the Mac, no button, and a click starts nothing", async () => {
  const p = page({ phone: true });
  const h = p.html();
  assert.match(h, /Start it from the Mac\./);
  assert.doesNotMatch(h, /<button/);
  await p.click("startGo");
  assert.deepEqual(p.calls, []);
});

test("wired on both pages: the slot beside the Connectors card, drawn on each refresh, script on both doors", () => {
  const app = fs.readFileSync(path.join(SRC, "renderer/app.js"), "utf8");
  assert.match(app, /<div class="start-slot" data-start="\$\{esc\(k\)\}">\$\{startCardHtml\(k\)\}<\/div>/);
  assert.match(app, /drawStart\(k\);/);
  assert.match(fs.readFileSync(path.join(SRC, "renderer/index.html"), "utf8"), /<script src="agentstart\.js"><\/script>/);
  assert.match(fs.readFileSync(path.join(SRC, "phone/index.html"), "utf8"), /<script src="\/agentstart\.js"><\/script>/);
});
