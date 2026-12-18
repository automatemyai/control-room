"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { CommandReader, BUILTINS, INTERACTIVE, parseFrontmatter, entryFrom } = require("../src/lib/commands");

test("frontmatter: plain, quoted, folded and continued descriptions; none at all", () => {
  assert.deepEqual(parseFrontmatter("---\nname: a\ndescription: Load before X — the why\n---\n# Title\n").fields, { name: "a", description: "Load before X — the why" });
  assert.equal(parseFrontmatter('---\ndescription: "Quoted: with colon"\n---\n').fields.description, "Quoted: with colon");
  assert.equal(parseFrontmatter("---\ndescription: >\n  Folded over\n  two lines\nother: x\n---\n").fields.description, "Folded over two lines");
  assert.equal(parseFrontmatter("---\ndescription: Starts here\n  and goes on\n---\n").fields.description, "Starts here and goes on");
  assert.deepEqual(parseFrontmatter("# Just a heading\nbody").fields, {});
  assert.equal(parseFrontmatter("﻿---\r\ndescription: crlf\r\n---\r\nx").fields.description, "crlf");
});

test("entries: description from frontmatter, else the first line; hidden and interactive names left out", () => {
  assert.deepEqual(entryFrom("# Owner-distribution cycle companion\n\n**Governs**", "owner-cycle", false), { name: "owner-cycle", description: "Owner-distribution cycle companion" });
  assert.deepEqual(entryFrom("---\nname: postgrest-reads\ndescription: Load before a query\n---\n# X", "dir-name", true), { name: "postgrest-reads", description: "Load before a query" });
  assert.equal(entryFrom("---\nname: background-only\nuser-invocable: false\ndescription: x\n---\n", "b", true), null);
  assert.equal(entryFrom("---\ndescription: shadows the picker\n---\n", "model", false), null);
  assert.equal(entryFrom("---\nname: config\n---\n", "fine", true), null);
  assert.equal(entryFrom("x", "bad name!", false), null);
  assert.equal(entryFrom("---\ndescription: " + "y".repeat(400) + "\n---\n", "long", false).description.length, 140);
});

test("built-ins: only commands that run without a menu", () => {
  const names = BUILTINS.map((b) => b.name);
  for (const n of ["compact", "clear", "context"]) assert.ok(names.includes(n), n);
  assert.ok(names.includes("mcp") && !INTERACTIVE.has("mcp")); // Control Room's Connectors sheet, never sent to the lane
  for (const n of ["cost", "usage", "model"]) assert.ok(!names.includes(n), n); // open a panel, or (model) save a global default
  for (const n of ["model", "config", "resume", "agents", "permissions", "login", "status", "init"]) {
    assert.ok(!names.includes(n), n);
    assert.ok(INTERACTIVE.has(n), n);
  }
  assert.ok(names.every((n) => !INTERACTIVE.has(n)));
});

test("reader: personal and project skills and commands, subfolders, dedupe, mtime cache", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cr-cmd-"));
  const home = path.join(root, "home"), proj = path.join(root, "proj");
  const w = (p, s) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
  w(path.join(home, ".claude/skills/tidy/SKILL.md"), "---\nname: tidy\ndescription: Personal tidy\n---\n");
  w(path.join(home, ".claude/skills/synced/bucket/x/SKILL.md"), "---\nname: deep\n---\n"); // not <dir>/SKILL.md: ignored
  w(path.join(home, ".claude/skills/hidden/SKILL.md"), "---\nuser-invocable: false\n---\n");
  w(path.join(proj, ".claude/skills/postgrest-reads/SKILL.md"), "---\nname: postgrest-reads\ndescription: Before a query\n---\n");
  w(path.join(proj, ".claude/skills/tidy/SKILL.md"), "---\nname: tidy\ndescription: Project tidy\n---\n");
  w(path.join(proj, ".claude/commands/owner-cycle.md"), "# Owner cycle\n");
  w(path.join(proj, ".claude/commands/frontend/component.md"), "---\ndescription: A component\n---\n");
  w(path.join(proj, ".claude/commands/compact.md"), "# my compact\n"); // a built-in wins
  w(path.join(proj, ".claude/commands/notes.txt"), "not a command");
  const r = new CommandReader({ home });
  const list = r.list(proj);
  const byName = Object.fromEntries(list.map((c) => [c.name, c]));
  assert.deepEqual(list.slice(0, BUILTINS.length).map((c) => c.name), BUILTINS.map((c) => c.name));
  assert.equal(byName.compact.kind, "built-in");
  assert.deepEqual(byName.tidy, { name: "tidy", description: "Personal tidy", kind: "skill" });
  assert.deepEqual(byName["postgrest-reads"], { name: "postgrest-reads", description: "Before a query", kind: "project skill" });
  assert.deepEqual(byName["owner-cycle"], { name: "owner-cycle", description: "Owner cycle", kind: "project command" });
  assert.equal(byName["frontend:component"].description, "A component");
  assert.ok(!byName.deep && !byName.hidden && !byName.notes);
  assert.deepEqual(Object.keys(list[0]).sort(), ["description", "kind", "name"]);
  // no project (unknown cwd, or the home folder itself): built-ins and personal only
  assert.deepEqual(r.list(null).map((c) => c.name), [...BUILTINS.map((c) => c.name), "tidy"]);
  assert.deepEqual(r.list(home).map((c) => c.name), [...BUILTINS.map((c) => c.name), "tidy"]);
  // cached until the file changes
  const f = path.join(proj, ".claude/commands/owner-cycle.md");
  fs.writeFileSync(f, "# Changed\n"); fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
  assert.equal(r.list(proj).find((c) => c.name === "owner-cycle").description, "Changed");
  fs.rmSync(f);
  assert.ok(!r.list(proj).some((c) => c.name === "owner-cycle"));
});

test("an unknown slash word is refused with the nearest real command; real commands, skills, paths and prose pass", () => {
  const { unknownCommand } = require("../src/lib/commands");
  const list = [{ name: "compact" }, { name: "clear" }, { name: "postgrest-reads" }];
  assert.match(unknownCommand("/clewar", list), /^Not sent: \/clewar isn't a command\. Did you mean \/clear\? Send it again/);
  assert.match(unknownCommand("/zzzzzz please", list), /isn't a command\. Send it again/);
  for (const ok of ["/clear", "/compact focus on X", "/postgrest-reads", "/model", "/review", "/Users/j/x.png", "hi /clewar", "/ alone"])
    assert.equal(unknownCommand(ok, list), null, ok);
});

test("the send action refuses an unknown slash word once, then sends the same text when he sends it again", async () => {
  const { registerActions } = require("../src/main/actions");
  const sent = [], data = {};
  const api = registerActions({ ipc: { handle() {}, on() {} }, composer: { sendText: async (k, t) => { sent.push(t); } }, answerer: {}, fromApp: () => true,
    validKey: (k) => k === "G", records: { G: { status: "read" } }, isRunning: () => true, transcripts: {},
    store: { get: (k) => data[k], set: (k, v) => { data[k] = v; } }, setLiveMode() {}, dialogChanged() {}, clearNeeds() {}, changed() {},
    commandsOf: () => [{ name: "clear" }] });
  const r1 = await api.send("G", "/clewar");
  assert.equal(r1.ok, false);
  assert.match(r1.error, /Did you mean \/clear\?/);
  assert.deepEqual(sent, []);
  const r2 = await api.send("G", "/clewar");
  assert.equal(r2.ok, true);
  assert.equal(r2.unknown, true, "sent anyway: no transcript row will come, so the doors drop its pending echo");
  const r3 = await api.send("G", "/clear");
  assert.equal(r3.ok, true);
  assert.equal(r3.unknown, undefined);
  assert.deepEqual(sent, ["/clewar", "/clear"]);
});

test("his answer to a feedback-draft card is handed on for the lane's note; a plain permission's is not", async () => {
  const { registerActions } = require("../src/main/actions");
  const told = [], data = {};
  let next = { moved: true, declined: false, card: "Dismiss" };
  const api = registerActions({ ipc: { handle() {}, on() {} }, composer: {}, answerer: { permission: async () => next }, fromApp: () => true,
    validKey: (k) => k === "H", records: { H: { status: "needs" } }, isRunning: () => true, transcripts: {},
    store: { get: (k) => data[k], set: (k, v) => { data[k] = v; } }, setLiveMode() {}, dialogChanged() {}, clearNeeds() {}, changed() {},
    cardAnswered: (k, label) => told.push([k, label]) });
  assert.equal((await api.answer("H", "fp", { option: 0 })).ok, true);
  next = { moved: true, declined: false };
  await api.answer("H", "fp", { option: 1 });
  next = { moved: false, declined: false, card: "Send" };
  await api.answer("H", "fp", { option: 2 });
  assert.deepEqual(told, [["H", "Dismiss"]]);
});
