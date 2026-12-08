"use strict";
// Older chat history on demand (SPEC § Chat › Past chats): paging up reads the next remembered session first.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createStateApi } = require("../src/main/state-api");
const { pageItems } = require("../src/lib/paging");

function lane(held, olderSessions) {
  let items = held.map((seq) => ({ seq })), floor = Math.min(0, ...held), loads = 0;
  const older = olderSessions.slice(); // oldest first; each a length
  const api = createStateApi({
    validKey: (k) => k === "b",
    itemsOf: () => items,
    chat: { page: (key, before, count) => pageItems(items, before ?? null, count) },
    olderMore: () => older.length > 0,
    loadOlder: async () => {
      loads++;
      const n = older.pop();
      if (n) { const seqs = Array.from({ length: n }, (_, i) => floor - n + i); floor -= n; items = [...seqs.map((seq) => ({ seq })), ...items]; }
      return { more: older.length > 0 };
    },
  });
  return { api, loads: () => loads };
}

test("the newest page says more while older sessions wait, even with nothing older held", async () => {
  const { api, loads } = lane([1, 2], [3]);
  const p = await api.transcriptPage("b", null, 80);
  assert.deepEqual(p.items.map((i) => i.seq), [1, 2]);
  assert.equal(p.more, true);
  assert.equal(p.before, 1);
  assert.equal(loads(), 0, "the newest page never reads from disk");
});

test("paging up from the oldest held reads the next session, then pages it", async () => {
  const { api, loads } = lane([1, 2], [2, 3]);
  const p = await api.transcriptPage("b", 1, 80);
  assert.ok(loads() >= 1);
  assert.deepEqual(p.items.map((i) => i.seq), [-5, -4, -3, -2, -1]);
  assert.equal(p.more, false, "every remembered session read");
});

test("a page that is full from what is held reads nothing", async () => {
  const { api, loads } = lane([1, 2, 3, 4], [5]);
  const p = await api.transcriptPage("b", 4, 2);
  assert.deepEqual(p.items.map((i) => i.seq), [2, 3]);
  assert.equal(p.more, true);
  assert.equal(loads(), 0);
});

test("the app window's door: a bad key reads nothing", async () => {
  const { api, loads } = lane([1], [2]);
  assert.deepEqual(await api.olderHistory("zz"), { more: false });
  assert.deepEqual(await api.olderHistory("b"), { more: false });
  assert.equal(loads(), 1);
});
