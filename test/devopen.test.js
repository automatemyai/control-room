"use strict";
// Dev server Open (state-api.js devOpen, SPEC "Dev servers"): the laptop when the link router finds it here, at this
// Mac's address (never the laptop's own localhost); this Mac's localhost when the laptop is away, unset, or refuses.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createStateApi } = require("../src/main/state-api");

function make({ here = true, host = "192.168.1.20", laptopAnswer = { ok: true }, laptop = true, running = true } = {}) {
  const opened = [], sent = [];
  const devServers = { ids: () => ["app"], view: () => [{ id: "app", port: 3000, running }] };
  const api = createStateApi({
    validKey: () => true, schedulePush() {}, devServers,
    openExternal: async (u) => { opened.push(u); },
    laptop: laptop ? { open: async (u) => { sent.push(u); if (laptopAnswer instanceof Error) throw laptopAnswer; return laptopAnswer; } } : null,
    devLaptopHere: () => here, devRemoteHost: () => host,
  });
  return { api, opened, sent };
}

test("laptop here: the laptop opens this Mac's address; nothing opens here", async () => {
  const m = make();
  assert.deepEqual(await m.api.devOpen("app"), { ok: true });
  assert.deepEqual(m.sent, ["http://192.168.1.20:3000"]);
  assert.deepEqual(m.opened, []);
});

test("laptop away, unset, no address, refused or throwing: this Mac's localhost", async () => {
  for (const o of [{ here: false }, { laptop: false }, { host: "" }, { laptopAnswer: { ok: false, error: "no" } }, { laptopAnswer: new Error("ssh") }]) {
    const m = make(o);
    assert.deepEqual(await m.api.devOpen("app"), { ok: true }, JSON.stringify(o));
    assert.deepEqual(m.opened, ["http://localhost:3000"], JSON.stringify(o));
  }
});

test("not running: nothing opens anywhere", async () => {
  const m = make({ running: false });
  assert.equal((await m.api.devOpen("app")).ok, false);
  assert.deepEqual([m.sent, m.opened], [[], []]);
});
