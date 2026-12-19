"use strict";
// The phone's "Can't reach your Mac" banner (src/phone/reconnect.js) follows the connection loop's live state: a stale
// offline copy never draws the banner while the loop is online (his 7:37 AM Central 2026-12-19 report).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = path.join(__dirname, "..", "src");
const read = (p) => fs.readFileSync(path.join(SRC, p), "utf8");

function loadReconnect(liveMode) {
  const listeners = {}, notes = [], el = () => ({ hidden: false, textContent: "", dataset: {} });
  const parts = {};
  const bar = { hidden: true, dataset: {}, querySelector: (s) => (parts[s] ||= el()), getBoundingClientRect: () => ({ height: 30 }) };
  const ctx = {
    console, setTimeout, clearTimeout, setInterval: () => 0, Date, Math, JSON, Intl, Number, String, Object, Array, Set, isFinite,
    navigator: {},
    document: { documentElement: { classList: { toggle() {} }, style: { setProperty() {} } }, getElementById: (id) => (id === "poffline" ? bar : null),
      createElement: () => ({ classList: { add() {}, remove() {} }, setAttribute() {} }), body: { appendChild() {} } },
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
    crConnNote: (l) => notes.push(l),
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("lib/conn.js"), ctx);
  ctx.crConn = { state: () => ({ ...ctx.CRConn.initial(Date.now()), mode: liveMode() }), offline: () => liveMode() === "offline" };
  vm.runInContext(read("phone/reconnect.js"), ctx);
  const fire = (detail) => listeners["cr-conn"].forEach((fn) => fn({ detail }));
  return { bar, notes, fire, ctx };
}

test("a stale offline copy draws no banner while the connection is online, and says so in the trace", () => {
  const { bar, notes, fire } = loadReconnect(() => "online");
  fire({ mode: "offline", reason: "net", since: Date.now() - 20000, lastSeen: null, attempt: 0, back: false });
  assert.equal(bar.hidden, true);
  assert.ok(notes.includes("banner stale drew=offline live=online"), notes.join(" | "));
  assert.ok(!notes.some((n) => n.startsWith("banner off")), notes.join(" | "));
});

test("a real outage past the grace still draws the banner", () => {
  const since = Date.now() - 20000;
  const { bar, notes, fire, ctx } = loadReconnect(() => "offline");
  ctx.crConn.state = () => ({ mode: "offline", reason: "net", since, lastSeen: null, attempt: 0, back: false });
  fire({ mode: "offline", reason: "net", since, lastSeen: null, attempt: 0, back: false });
  assert.equal(bar.hidden, false);
  assert.ok(notes.some((n) => n.startsWith("banner off mode=offline")), notes.join(" | "));
});
