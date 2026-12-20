"use strict";
// Find (src/renderer/search.js, SPEC "Find"): one box on both doors for a lane, a message or an action. Checks the page
// wiring (one Find opener a page; the Mac's Broadcast button beside it) and the box's order and matching in a sandbox.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = path.join(__dirname, "..", "src");
const read = (f) => fs.readFileSync(path.join(SRC, f), "utf8");

test("the page: one magnifier opens Find on both doors; Broadcast is its own button beside the Mac's Find box", () => {
  for (const page of ["renderer/index.html", "phone/index.html"]) {
    const html = read(page);
    assert.equal((html.match(/data-find\b/g) || []).length, 1, `${page}: one Find button`);
    assert.doesNotMatch(html, /data-bc-toggle|data-psearch|data-sw-toggle/, `${page}: the old buttons are gone`);
  }
  const ph = read("phone/index.html"), tabs = ph.slice(ph.indexOf('<nav class="ptabs"'), ph.indexOf('</nav>'));
  assert.ok(tabs.includes("data-find") && tabs.indexOf("data-find") > tabs.indexOf('data-ptab="shots"'), "the phone's magnifier sits in the bottom bar, after the tabs");
  assert.match(ph, /class="pfab" data-bc-open/, "the phone's Broadcast is the floating button");
  const mac = read("renderer/index.html"), bar = mac.slice(mac.indexOf('<div class="titlebar">'), mac.indexOf('<div class="bcpill"'));
  assert.match(bar, /class="findbox" data-find[\s\S]*data-bc-open/, "the Mac rail's top row: the Find box, then Broadcast");
  assert.match(read("renderer/bcast.js"), /closest\?\.\("\[data-bc-open\]"\)\) \{ e\.stopPropagation\(\);[^\n]*openBc\(\)/, "the Broadcast button opens the sheet");
  const keys = read("renderer/keys.js");
  assert.match(keys, /=== "k"\) \{ e\.preventDefault\(\); toggleFind\(\); return; \}/, "⌘K toggles Find");
  assert.doesNotMatch(keys, /openSw|closeSw|sw\.open/, "the old switcher is gone");
  assert.match(read("renderer/bcast.js"), /typeof fd !== "undefined" && fd\.el/, "Broadcast's keys stand aside while Find is open");
  assert.match(read("renderer/rowtray.js"), /data-sw="bcast"/, "the phone's swipe-row Broadcast stays");
});

function sandbox(lanes, hits, shotsOn = true) {
  const roster = lanes.map(([key, letter, name]) => ({ key, letter, name }));
  const ui = require(path.join(SRC, "lib", "ui.js"));
  const listEl = { innerHTML: "", querySelector: () => null };
  const ctx = {
    window: { CR_PHONE: false, cr: { searchChats: async () => hits } }, CRUi: ui, roster, groupNames: { agents: "Lanes", desk: "Desk" },
    byKey: Object.fromEntries(roster.map((a) => [a.key, a])), rec: () => ({}), lookOf: () => "", centralTime: () => "9:00 AM",
    esc: (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
    renderLog: () => {}, document: { addEventListener: () => {} }, setTimeout, clearTimeout, shOn: () => shotsOn,
  };
  vm.createContext(ctx);
  vm.runInContext(read("renderer/search.js") + "\n;globalThis.fd = fd; globalThis.fdQuery = fdQuery; globalThis.fdSearch = fdSearch; globalThis.fdAt = fdAt;", ctx);
  ctx.fd.el = { querySelector: () => listEl };
  return { ctx, listEl };
}

const LANES = [["A", "A", "Data Ingest"], ["B", "B", "Platform & Invoicing"], ["E", "E", "Accounting"]];

test("nothing typed: Actions first (Broadcast at the top), then every lane", () => {
  const { ctx, listEl } = sandbox(LANES, null);
  ctx.fdQuery("");
  assert.deepEqual([...ctx.fd.groups.map(([g]) => g)], ["Actions", "Lanes"]);
  assert.equal(ctx.fd.items[0].x.id, "broadcast");
  assert.equal(ctx.fd.items.filter((i) => i.kind === "lane").length, 3);
  assert.ok(listEl.innerHTML.indexOf("Actions") < listEl.innerHTML.indexOf("Lanes"));
});

test("typing \"br\" narrows Actions to Broadcast, marks it, and waits on Messages", () => {
  const { ctx, listEl } = sandbox(LANES, null);
  ctx.fdQuery("br");
  assert.deepEqual([...ctx.fd.items.filter((i) => i.kind === "act").map((i) => i.x.id)], ["broadcast"]);
  assert.match(listEl.innerHTML, /<mark>Br<\/mark>oadcast/);
  assert.match(listEl.innerHTML, /Searching every chat/);
});

test("typed: Lanes, then Actions, then Messages once the search answers; one letter matches word starts only", async () => {
  const hits = { query: "ac", lanes: [{ key: "E", hits: [{ kind: "user", ts: 1, before: "the ", match: "ac", after: "count", id: "x", seq: 1 }] }] };
  const { ctx, listEl } = sandbox(LANES, hits);
  ctx.fdQuery("ac");
  await ctx.fdSearch("ac");
  assert.deepEqual([...ctx.fd.items.map((i) => i.kind)], ["lane", "msg"]);
  assert.equal(ctx.fd.items[0].a.key, "E");
  assert.match(listEl.innerHTML, /<mark>ac<\/mark>count/);
  assert.equal(ctx.fdAt("Screenshots", "s"), 0);
  assert.equal(ctx.fdAt("Broadcast to several lanes", "l"), 21);
  assert.equal(ctx.fdAt("Settings", "t"), -1, "one letter: not mid-word");
});

test("a search answer for older words never draws under newer ones", async () => {
  const hits = { query: "ac", lanes: [{ key: "E", hits: [{ kind: "user", ts: 1, before: "", match: "ac", after: "", id: "x", seq: 1 }] }] };
  const { ctx } = sandbox(LANES, hits);
  ctx.fdQuery("ac");
  const late = ctx.fdSearch("ac");
  ctx.fdQuery("acc");
  ctx.fd.n++;   // the newer search went out
  await late;
  assert.ok(!ctx.fd.items.some((i) => i.kind === "msg"));
});

test("the Screenshots action shows only while Screenshots is on", () => {
  const ids = (on) => { const { ctx } = sandbox(LANES, null, on); ctx.fdQuery(""); return Array.from(ctx.fd.items.filter((i) => i.kind === "act"), (i) => i.x.id); };
  assert.deepEqual(ids(true), ["broadcast", "shots", "settings"]);
  assert.deepEqual(ids(false), ["broadcast", "settings"]);
});

test("the empty stage: with no agents it says how they arrive, with some it says click one", () => {
  const ui = require(path.join(SRC, "lib", "ui.js"));
  assert.equal(ui.emptyStage(3, null), "⌘-click to open side by side.");
  assert.equal(ui.emptyStage(0, null), "No agents yet. Ask your keeper to add them.");
  assert.match(ui.emptyStage(0, { one: "bot", many: "bots" }), /^No bots yet\. Ask your keeper/);
  assert.match(read("renderer/app.js"), /esc\(CRUi\.emptyStage\(roster\.length, groupNames\)\)/);
  // A sidebar heading with nothing under it is not drawn.
  assert.match(read("renderer/flushview.js"), /\.map\(\(\[label, list\]\) => \(\{ label, list \}\)\)\.filter\(\(g\) => g\.list\.length\);/);
});

test("Find's words for an agent follow config groupNames one / many; unset = agent / agents", () => {
  const ui = require(path.join(SRC, "lib", "ui.js"));
  assert.deepEqual(ui.agentWords(null), { one: "agent", many: "agents", a: "an agent" });
  assert.deepEqual(ui.agentWords({ agents: "Lanes", one: "lane", many: "lanes" }), { one: "lane", many: "lanes", a: "a lane" });
  const src = read("renderer/search.js");
  assert.match(src, /get label\(\) \{ return "Broadcast to several " \+ fdW\(\)\.many; \}/);
  assert.doesNotMatch(src.replace(/^\s*\/\/.*$/gm, ""), /["`>][^"`\n]*\blanes? (by position|, message)/, "no fixed lane wording left in Find");
  for (const page of ["renderer/index.html", "phone/index.html"]) assert.doesNotMatch(read(page), /(Find a|several) lanes?\b/, `${page}: the static labels are the neutral ones`);
  assert.match(read("renderer/app.js"), /typeof fdWordLabels === "function"\) fdWordLabels\(\)/, "each snapshot re-labels the pages' own buttons");
});

test("a send to an agent that is not running: the composer names it and says the draft was kept", () => {
  const ui = require(path.join(SRC, "lib", "ui.js"));
  assert.equal(ui.sendRefusal("That agent is not running.", "Main"), "Not sent: Main isn't running.");
  assert.equal(ui.sendRefusal("That agent is not running.", ""), "Not sent: this agent isn't running.");
  assert.equal(ui.sendRefusal("A prompt or menu is open.", "Main"), "Not sent: A prompt or menu is open.", "any other refusal keeps main's words");
  assert.equal(ui.sendRefusal("Not sent: the Mac is busy.", "Main"), "Not sent: the Mac is busy.", "never doubled");
  assert.ok(read("main/actions.js").includes(`throw new Error("${ui.NOT_RUNNING}")`), "main still refuses in the words the page translates");
  assert.match(read("renderer/compose.js"), /failed: CRUi\.sendRefusal\(r\.error, shortName\(k\)\)/);
});

test("an empty chat: an agent that is not running says so, and how it starts where nothing restarts it", () => {
  const ui = require(path.join(SRC, "lib", "ui.js"));
  assert.equal(ui.emptyChat({ transcript: true, running: false }, null), "No messages in the recent part of this chat yet.");
  assert.equal(ui.emptyChat({ transcript: false, running: true }, null), "This chat appears after the agent's next turn.");
  assert.equal(ui.emptyChat({ transcript: false, running: false, restarts: true }, { one: "lane", many: "lanes" }), "This lane isn't running. Its chat appears once it starts.");
  assert.equal(ui.emptyChat({ transcript: false, running: false, restarts: false }, null), "This agent isn't running. Ask your keeper to start it.");
  assert.match(read("renderer/chat.js"), /esc\(CRUi\.emptyChat\(\{ transcript: !!rec\(k\)\.transcriptPath, running: !!rec\(k\)\.running, restarts: typeof lanesRestart === "undefined" \|\| lanesRestart \}/);
});

test("a held message that meets an agent that is not running: the line names it and says it still waits", () => {
  const ui = require(path.join(SRC, "lib", "ui.js"));
  assert.equal(ui.heldRefusal("That agent is not running.", "Main"), "Not sent yet: Main isn't running. Still waiting.");
  assert.equal(ui.heldRefusal("That agent is not running.", ""), "Not sent yet: this agent isn't running. Still waiting.");
  assert.equal(ui.heldRefusal("Something else.", "Main"), "Not sent yet: Something else.", "any other refusal keeps main's words");
  assert.match(read("renderer/compose.js"), /err: CRUi\.heldRefusal\(r\.error, shortName\(k\)\), clearable: !!r\.clearable/);
});

test("a held send that stopped partway fails with Retry and Dismiss, never 'Not sent yet: Not sent:'", () => {
  const ui = require(path.join(SRC, "lib", "ui.js"));
  const stop = "Not sent: its input box changed while typing. Part of it may still be in its input box in the terminal.";
  assert.equal(ui.heldRefusal(stop, "Home Control"), stop, "no doubled prefix");
  assert.equal(ui.heldStops(stop, false), true);
  assert.equal(ui.heldStops("Its input box already has text in it. Nothing was sent.", true), true);
  assert.equal(ui.heldStops("Still sending the last message.", false), false, "a busy lock still goes by itself");
  assert.equal(ui.heldStops("That agent is not running.", false), false);
  assert.match(read("renderer/compose.js"), /CRUi\.heldStops\(r\.error, r\.clearable\)\) \{[^]*?failed: CRUi\.sendRefusal\(r\.error, shortName\(k\)\), clearable: !!r\.clearable/);
});

test("the phone bar's first tab reads the agents heading, never a built-in team word", () => {
  assert.match(read("phone/index.html"), /data-ptab="lanes"[^\n]*<span>Agents<\/span><\/button>/, "the page ships the neutral word");
  assert.ok(!/<span>Lanes<\/span>/.test(read("phone/index.html")));
  assert.match(read("renderer/search.js"), /querySelectorAll\('\[data-ptab="lanes"\] span'\)\.forEach\(\(x\) => \{ x\.textContent = tab; \}\)/, "each snapshot sets it from groupNames.agents");
});
