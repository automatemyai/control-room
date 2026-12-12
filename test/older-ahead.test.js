"use strict";
// Older chat messages load ahead on the phone (SPEC § Phone › Chats, "Older messages load by themselves"): the page
// is fetched under a moving finger, drawn only once the scroll is still, and a read that brings nothing is not
// asked again in a loop.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const src = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");

function page({ pages = [[{ seq: 1 }, { seq: 2 }]], near = true } = {}) {
  const did = [];
  const c = {
    did, busy: false, marks: [], items: { a: [{ seq: 3 }] }, moreBlocks: {}, setTimeout, Date,
    logHtml: () => "", loadOlder: (k) => did.push(`draw ${k}`), aheadOlder: (k) => did.push(`mark ${k}`),
    isLinked: () => false, scrollBusy: () => c.busy, olderMark: (k, on) => c.marks.push(on),
    logEl: () => ({}), nearTop: () => near,
  };
  c.window = { crHasOlder: () => pages.length > 0, crOlder: async () => { did.push("fetch"); return { items: pages.shift() || [] }; } };
  vm.createContext(c);
  vm.runInContext(src("phone/paging.js"), c);
  return c;
}
const tick = () => new Promise((r) => setTimeout(r, 5));

test("under a moving finger the page is fetched and held, never drawn", async () => {
  const c = page(); c.busy = true;
  c.logHtml("a");
  c.aheadOlder("a"); c.aheadOlder("a");
  await tick();
  assert.deepEqual(c.did, ["fetch"], "one fetch, no draw");
  assert.equal(c.items.a.map((i) => i.seq).join(), "1,2,3");
  assert.equal(c.moreBlocks.a, true);
  assert.equal(c.marks.at(-1), true, "the spinner stays until it is drawn");
  c.busy = false;
  c.loadOlder("a"); // chat.js settle, the scroll now still
  assert.deepEqual(c.did, ["fetch", "draw a"], "drawn from what is held, no second fetch");
});

test("still and near the top: fetched and drawn at once", async () => {
  const c = page();
  c.logHtml("a");
  c.loadOlder("a");
  await tick();
  assert.deepEqual(c.did, ["fetch", "draw a"]);
});

test("still but no longer near the top: held for the next scroll up, the spinner off", async () => {
  const c = page({ near: false });
  c.logHtml("a");
  c.loadOlder("a");
  await tick();
  assert.deepEqual(c.did, ["fetch"]);
  assert.equal(c.marks.at(-1), false);
});

test("a read that brings nothing turns the spinner off and is not asked again at once", async () => {
  const c = page({ pages: [[]] });
  c.window.crHasOlder = () => true;
  c.logHtml("a");
  c.busy = true;
  c.aheadOlder("a");
  await tick();
  c.aheadOlder("a"); c.aheadOlder("a");
  await tick();
  assert.deepEqual(c.did, ["fetch"]);
  assert.equal(c.marks.at(-1), false);
});

test("the shared chat asks two screens before the top, and only draws when the scroll is still", () => {
  const chat = src("renderer/chat.js");
  assert.match(chat, /const nearTop = \(el\) => el\.scrollTop < Math\.max\(400, el\.clientHeight \* 2\);/);
  assert.match(chat, /\{ if \(scrollBusy\(k\)\) aheadOlder\(k\); else loadOlder\(k\); \}/);
  assert.match(chat, /<div class="older\$\{olderWait\.has\(k\) \? " busy" : ""\}" aria-hidden="true"><span class="spin spokes"><\/span><\/div>/);
  assert.doesNotMatch(chat, /scrollTop < 400|top < 400/);
});
