"use strict";
const test = require("node:test");
const assert = require("node:assert");
const CF = require("../src/lib/chatfiles");

const opts = { cwd: "/u/agent/proj", home: "/u/agent" };
const swap = (p) => (p.includes("nope") ? null : `ID[${p}]`);

test("a relative picture resolves against the agent's folder and becomes a file id", () => {
  const out = CF.swapImages("Here's a mock:\n![rest mock](build/s342/mockA.png)\n- next", swap, opts);
  assert.equal(out, "Here's a mock:\n![rest mock](cr-file:ID[/u/agent/proj/build/s342/mockA.png])\n- next");
});

test("absolute, ~/, ./ and .. paths fold like a shell; climbing past / is refused", () => {
  assert.equal(CF.localImagePath("/a/b.png", opts), "/a/b.png");
  assert.equal(CF.localImagePath("~/x/b.png", opts), "/u/agent/x/b.png");
  assert.equal(CF.localImagePath("./b.png", opts), "/u/agent/proj/b.png");
  assert.equal(CF.localImagePath("../b.png", opts), "/u/agent/b.png");
  assert.equal(CF.localImagePath("/../../b.png", opts), null);
  assert.equal(CF.localImagePath("file:///u/agent/a%20b.png", opts), "/u/agent/a b.png");
  assert.equal(CF.localImagePath("b.png", { home: "/u" }), null, "no folder: a relative path stays as written");
});

test("web addresses, code spans and fenced code stay as written", () => {
  const t = "![x](https://example.com/a.png) `![y](a.png)`\n```\n![z](a.png)\n```";
  assert.equal(CF.swapImages(t, swap, opts), t);
});

test("a path the swap refuses stays as written (the page shows it as text)", () => {
  const t = "![x](nope.png)";
  assert.equal(CF.swapImages(t, swap, opts), t);
});

test("a title is kept; several pictures on one line each swap", () => {
  assert.equal(CF.swapImages('![a](a.png "A") and ![b](</u/b c.png>)', swap, opts),
    '![a](cr-file:ID[/u/agent/proj/a.png] "A") and ![b](cr-file:ID[/u/b c.png])');
});

test("the transcript carries the row's folder on a reply, never as a field a page would receive", () => {
  const { parseLines } = require("../src/lib/transcript");
  const row = JSON.stringify({ type: "assistant", cwd: "/u/agent/proj", message: { content: [{ type: "text", text: "![m](a.png)" }] } });
  const item = parseLines([row], {}).find((i) => i.kind === "assistant");
  assert.equal(item.cwd, "/u/agent/proj");
  assert.ok(!Object.keys(item).includes("cwd"));
  assert.ok(!JSON.stringify(item).includes("/u/agent"));
  assert.ok(!("cwd" in structuredClone(item)));
});
