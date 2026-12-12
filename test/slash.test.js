"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { slashQuery, filterCommands, insertCommand, sendsAsTyped, groupHeads } = require("../src/lib/slash");

const LIST = [
  { name: "compact", description: "Free up context by summarizing" },
  { name: "clear", description: "Start a new conversation" },
  { name: "context", description: "Show context usage" },
  { name: "cost", description: "Session cost" },
  { name: "postgrest-reads", description: "Load before writing any Supabase query" },
  { name: "access-control-checks", description: "RLS and grants" },
  { name: "frontend:component", description: "Make a component" },
];
const names = (l) => l.map((c) => c.name);

test("the menu opens on a lone slash word at the start of the draft", () => {
  assert.equal(slashQuery("/"), "");
  assert.equal(slashQuery("/comp"), "comp");
  assert.equal(slashQuery("/compact "), null);
  assert.equal(slashQuery(" /compact"), null);
  assert.equal(slashQuery("hi /x"), null);
  assert.equal(slashQuery("/a\nb"), null);
  assert.equal(slashQuery("/usr/bin"), null);
  assert.equal(slashQuery(""), null);
});

test("filter: exact, prefix, word-part prefix, then contains and description (two characters or more)", () => {
  assert.deepEqual(names(filterCommands(LIST, "")), names(LIST));
  assert.deepEqual(names(filterCommands(LIST, "c")), ["compact", "clear", "context", "cost", "access-control-checks", "frontend:component"]);
  assert.deepEqual(names(filterCommands(LIST, "co")), ["compact", "context", "cost", "access-control-checks", "frontend:component", "clear"]); // clear: "conversation"
  assert.deepEqual(names(filterCommands(LIST, "context")), ["context", "compact"]); // compact by its description
  assert.deepEqual(names(filterCommands(LIST, "reads")), ["postgrest-reads"]);
  assert.deepEqual(names(filterCommands(LIST, "supabase")), ["postgrest-reads"]);
  assert.deepEqual(names(filterCommands(LIST, "/CLE")), ["clear"]);
  assert.deepEqual(names(filterCommands(LIST, "zzz")), []);
  assert.deepEqual(names(filterCommands(LIST, "s")), []); // one letter: name and word starts only
});

test("a pick puts /name first and keeps the rest as arguments", () => {
  assert.equal(insertCommand("/", "compact"), "/compact ");
  assert.equal(insertCommand("/comp", "compact"), "/compact ");
  assert.equal(insertCommand("", "clear"), "/clear ");
  assert.equal(insertCommand("focus on the invoices", "compact"), "/compact focus on the invoices");
  assert.equal(insertCommand("/clear old args", "compact"), "/compact old args");
});

test("Enter sends a draft that already is the highlighted command; anything else fills the draft", () => {
  assert.equal(sendsAsTyped("clear", filterCommands(LIST, "clear")[0]), true);
  assert.equal(sendsAsTyped("Clear", { name: "clear" }), true);
  assert.equal(sendsAsTyped("cl", filterCommands(LIST, "cl")[0]), false);
  assert.equal(sendsAsTyped("clear", { name: "compact" }), false); // arrowed to another row
  assert.equal(sendsAsTyped("", LIST[0]), false);
  assert.equal(sendsAsTyped("clear", undefined), false);
});

test("headings: one where each kind starts, none for a list of one kind or an unknown kind", () => {
  const k = (...kinds) => kinds.map((kind, i) => ({ name: "c" + i, kind }));
  assert.deepEqual(groupHeads(k("built-in", "built-in", "skill", "project skill", "project skill", "project command")),
    ["Built-in", "", "Skills", "Project skills", "", "Project commands"]);
  assert.deepEqual(groupHeads(k("built-in", "built-in")), ["", ""]);
  assert.deepEqual(groupHeads(k("built-in", undefined, "command")), ["Built-in", "", "Commands"]);
  assert.deepEqual(groupHeads(LIST), LIST.map(() => ""));
  assert.deepEqual(groupHeads(null), []);
});
