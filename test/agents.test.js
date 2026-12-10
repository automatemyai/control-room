"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveAgentKey, buildSockMap, peerFromPrompt, parseRoster, createRoster, looksLikeClaude } = require("../src/lib/agents");
const { parsePaneList, keyFromLabel, keyFromAddress, keyFromPeer } = require("./fixtures/roster").roster;

const OUT = [
  "cc|%0|1546|A|✳ A: Data Ingest|claude.exe",
  "cc|%7|1667|Integrator|✳ Integrator|claude.exe",
  "cc|%12|1700|scratch|zsh|zsh",
  "cc|%13|1552|B|title | with pipe|node",
  "cr-test|%20|2000|C|other session|claude.exe", // same window name, other session: never an agent
  "",
].join("\n");

test("tmux list maps lanes and desk in session cc only, ignores other windows and sessions", () => {
  const { panes, agents } = parsePaneList(OUT);
  assert.equal(panes.get("%0"), "A");
  assert.equal(panes.get("%7"), "Integrator");
  assert.equal(panes.has("%12"), false);
  assert.equal(panes.has("%20"), false);
  assert.equal(agents.has("C"), false);
  assert.deepEqual(agents.get("B"), { paneId: "%13", panePid: 1552, title: "title | with pipe", command: "node", windowName: "B" });
  assert.equal(parsePaneList(OUT, "cr-test").agents.get("C").paneId, "%20");
});

test("events resolve by known session_id first, then by the current pane map", () => {
  const { panes } = parsePaneList(OUT);
  const records = { E: { sessionId: "sE" } };
  assert.equal(resolveAgentKey({ pane: "%0", session_id: "sE" }, panes, records), "E");
  assert.equal(resolveAgentKey({ pane: "%0", session_id: "new" }, panes, records), "A");
  assert.equal(resolveAgentKey({ pane: "%99", session_id: "new" }, panes, records), null);
  assert.equal(resolveAgentKey({ pane: null, session_id: "sE" }, panes, records), "E");
});

test("peer labels and addresses resolve to agent keys", () => {
  assert.equal(keyFromLabel("E: Accounting [5b0b94]"), "E");
  assert.equal(keyFromLabel("B: Platform & Invoicing"), "B");
  assert.equal(keyFromLabel("Integrator [9d95b3]"), "Integrator");
  assert.equal(keyFromLabel("Books"), "F");
  assert.equal(keyFromLabel("field ops"), "G");
  assert.equal(keyFromLabel("Someone else"), null);
  const { agents } = parsePaneList(OUT);
  const sock = buildSockMap("  7916  1546 claude\n 7822 1552\n 99 1\n", agents);
  assert.equal(keyFromAddress("uds:/tmp/cc-socks/7916.sock", sock), "A");
  assert.equal(keyFromAddress("uds:/tmp/cc-socks/7822.sock", sock), "B");
  assert.equal(keyFromAddress("uds:/tmp/cc-socks/1546.sock", sock), "A"); // the pane process itself
  assert.equal(keyFromAddress("uds:/tmp/cc-socks/42.sock", sock), null);
});

test("peer prompts: cross-session messages and idle notices", () => {
  const p = peerFromPrompt('<cross-session-message from="uds:/tmp/cc-socks/7941.sock" name="E: Accounting" mode="prompting">');
  assert.deepEqual(p, { idle: false, from: "uds:/tmp/cc-socks/7941.sock", name: "E: Accounting" });
  assert.equal(keyFromPeer(p, new Map()), "E");
  const i = peerFromPrompt('[Cross-session idle notice] "F: Books", which you asked');
  assert.deepEqual(i, { idle: true, from: null, name: "F: Books" });
  assert.equal(peerFromPrompt("Match October's bank lines"), null);
  assert.equal(peerFromPrompt(null), null);
  // Claude Code's newer form: a lead-in line, and the sender as from-name (2026-11-05).
  const n = peerFromPrompt('Another Claude session sent a message:\n<cross-session-message from="uds:/tmp/cc-socks/91334.sock" from-name="A: Data Ingest" from-mode="prompting">');
  assert.deepEqual(n, { idle: false, from: "uds:/tmp/cc-socks/91334.sock", name: "A: Data Ingest" });
  assert.equal(keyFromPeer(n, new Map()), "A");
});

test("parseRoster: config rows checked, bad rows dropped, never guessed", () => {
  const rows = [
    { key: "Q", letter: "Q", name: " Quarry " },
    { key: "Desk1", desk: true, muted: true },
    { key: "Q", name: "again" },               // a repeated key
    { key: "bad key", name: "space" },         // not a tmux window name we accept
    { key: "Inbox", name: "the desk pane" },   // reserved
    { key: "L", letter: "toolong", name: "x" }, // a bad letter drops the row
    { key: "M", name: "Mail", muted: "yes" },   // only true mutes
    { key: "P", dir: "~/Projects/site" },       // a folder: the Start button's
    { key: "R", dir: "relative/path" },         // a bad folder is left off, the row kept
    { key: "S", dir: "/a\nb" },
    null, "A", [1],
  ];
  assert.deepEqual(parseRoster(rows), [
    { key: "Q", letter: "Q", name: "Quarry", desk: false, muted: false },
    { key: "Desk1", letter: "", name: "Desk1", desk: true, muted: true },
    { key: "M", letter: "", name: "Mail", desk: false, muted: false },
    { key: "P", letter: "", name: "P", desk: false, muted: false, dir: "~/Projects/site" },
    { key: "R", letter: "", name: "R", desk: false, muted: false },
    { key: "S", letter: "", name: "S", desk: false, muted: false },
  ]);
  for (const none of [undefined, null, {}, "x", 3]) assert.deepEqual(parseRoster(none), []);
});

test("createRoster: an empty roster knows nobody; a lane letter must be on the roster", () => {
  const empty = createRoster([]);
  assert.deepEqual(empty.agents, []);
  assert.equal(empty.keyFromLabel("E: Accounting"), null);
  assert.equal(empty.parsePaneList("cc|%0|1|A|t|claude").panes.size, 0);
  const r = createRoster([{ key: "ops", letter: "Z", name: "Operations", muted: true }]);
  assert.equal(r.keyFromLabel("Z: Operations [ab12]"), "ops");
  assert.equal(r.keyFromLabel("E: Accounting"), null);
  assert.deepEqual(r.defaultMuted, ["ops"]);
});

test("createRoster.update: renames, letters, desk, muted and order apply in place; a key or launch change refuses", () => {
  const r = createRoster([{ key: "a", letter: "A", name: "Alpha", dir: "~/x" }, { key: "b", name: "Beta", muted: true }]);
  const rowA = r.agents[0], list = r.agents, muted = r.defaultMuted;
  assert.equal(r.update([{ key: "b", letter: "Q", name: "Bravo", desk: true }, { key: "a", letter: "A", name: "Able", dir: "~/x", muted: true }]), true);
  assert.equal(r.agents, list, "the same array");
  assert.equal(r.agents[1], rowA, "the same row object");
  assert.deepEqual(r.agents.map((a) => [a.key, a.letter, a.name, a.desk, a.muted]), [["b", "Q", "Bravo", true, false], ["a", "A", "Able", false, true]]);
  assert.equal(r.defaultMuted, muted);
  assert.deepEqual(r.defaultMuted, ["a"]);
  assert.equal(r.keyFromLabel("Q: Bravo"), "b");
  const before = JSON.stringify(r.agents);
  for (const rows of [
    [{ key: "b" }], // a key removed
    [{ key: "b" }, { key: "a", dir: "~/x" }, { key: "c" }], // a key added
    [{ key: "b" }, { key: "a", dir: "~/y" }], // a launch folder changed
    [{ key: "b", env: { M: "1" } }, { key: "a", dir: "~/x" }], // launch env changed
    [{ key: "b" }, { key: "c", dir: "~/x" }], // a key swapped
  ]) assert.equal(r.update(rows), false, JSON.stringify(rows));
  assert.equal(JSON.stringify(r.agents), before, "a refused save changes nothing");
});

test("a pane runs Claude Code: npm's claude or claude.exe, or the native installer's bare version", () => {
  for (const c of ["claude", "claude.exe", "2.1.283", " 2.1.322 "]) assert.equal(looksLikeClaude(c), true, c);
  for (const c of ["zsh", "-zsh", "node", "2.1", "v2.1.283", "", null]) assert.equal(looksLikeClaude(c), false, String(c));
});

test("sessionName: '<letter>: <name>' like the watchdog's names, else the name", () => {
  const { sessionName } = require("../src/lib/agents");
  assert.equal(sessionName({ key: "b", letter: "B", name: "Platform & Invoicing" }), "B: Platform & Invoicing");
  assert.equal(sessionName({ key: "hymnal", letter: "", name: "Hymnal" }), "Hymnal");
  assert.equal(sessionName(undefined), "");
});

test("parseRoster: a row's launch profile (settings path, env markers of plain words); a bad one is left off, the row kept", () => {
  const [a, b] = parseRoster([
    { key: "Fixer", settings: "~/.p/fixer.json", env: { SHOP_MARK: "1", "BAD NAME": "1", OK2: "two words", N: 3 } },
    { key: "B", settings: "rel/x.json", env: ["SHOP_MARK=1"] },
  ]);
  assert.equal(a.settings, "~/.p/fixer.json");
  assert.deepEqual(a.env, { SHOP_MARK: "1" });
  assert.equal(b.key, "B");
  assert.ok(!("settings" in b) && !("env" in b));
});
