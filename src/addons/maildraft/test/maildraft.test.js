"use strict";
// The draft card's own folder: loaded once whoever asks first (renderer/addons.js addonWhen), in the order its page needs,
// carried by the hosted phone page, and holding nothing that runs or sends.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = path.join(__dirname, "..", "..", "..");
const read = (p) => fs.readFileSync(path.join(SRC, p), "utf8");

function page() {
  const added = [], drawn = [];
  const ctx = { console, location: { protocol: "file:" }, panes: ["a", "b"], renderLog: (k) => drawn.push(k),
    document: { querySelector: () => null, createElement: (tag) => ({ tag }), head: { appendChild: (el) => added.push(el) } } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("renderer/addons.js"), ctx);
  const loaded = (end) => { const el = added.find((x) => x.src && x.src.endsWith(end)); assert.ok(el, end); el.onload(); };
  return { ctx, added, drawn, loaded, srcs: () => added.filter((x) => x.src).map((x) => x.src.replace("../addons/", "")) };
}

test("two askers load the card once, and each runs when its last script is in", () => {
  const p = page(), ran = [];
  p.ctx.ran = ran;
  vm.runInContext('addonWhen("maildraft", () => ran.push("desk")); addonWhen("maildraft"); addonWhen("maildraft", () => ran.push("link"));', p.ctx);
  assert.deepEqual(p.srcs(), ["maildraft/renderer.js"]);
  vm.runInContext(read("addons/maildraft/renderer.js"), p.ctx);
  p.loaded("lib-draftcard.js");
  assert.deepEqual(ran, []);
  p.loaded("page-emaildraft.js");
  assert.deepEqual(p.srcs(), ["maildraft/renderer.js", "maildraft/lib-draftcard.js", "maildraft/page-emaildraft.js"]);
  assert.deepEqual(ran, ["desk", "link"]);
  assert.deepEqual(p.drawn, ["a", "b"], "a chat already open is drawn again with its card");
  vm.runInContext('addonWhen("maildraft", () => ran.push("late"));', p.ctx);
  assert.deepEqual(ran, ["desk", "link", "late"]);
});

test("a linked Mac's view asks for the card, and no add-on list can turn the folder on", () => {
  assert.match(read("addons/link/renderer.js"), /if \(mac\) lkCards\(\);/);
  assert.ok(!fs.existsSync(path.join(SRC, "addons/maildraft/manifest.json")));
});

test("the card's rules on a page: the marker is found; nothing names a script or a command", () => {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(read("addons/maildraft/lib-draftcard.js"), ctx);
  const id = "01a1ad82-0acd-7ea9-9e73-a1a78fff96b6";
  assert.equal(vm.runInContext(`CREmailDraft.parseMarker("Here it is.\\n[email-draft missive:${id}]").id`, ctx), id);
  for (const f of ["lib-draftcard.js", "page-emaildraft.js", "renderer.js"]) assert.doesNotMatch(read("addons/maildraft/" + f), /\.mts\b|execFile|child_process|--hash/, f);
});

test("the hosted phone page carries the card", async () => {
  const { fileList } = await import("../../../../scripts/build-pages-app.mjs");
  const files = fileList(SRC);
  for (const f of ["renderer.js", "lib-draftcard.js", "page-emaildraft.js", "emaildraft.css"]) assert.ok(files.includes("/addons/maildraft/" + f), f);
});
