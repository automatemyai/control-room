"use strict";
// The row's ONE activity pill (ruled 2026-11-05 3:26 PM CST): helper agents, background tasks and browsers merge
// into one pill; a browser-hold task is not counted twice.
const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("../src/lib/activity");
const { parseLines } = require("../src/lib/transcript");
const { createBg, applyBgItem, listBg } = require("../src/lib/bgtasks");

const sub = (d) => ({ id: d, description: d });
const task = (d, browser = false) => ({ id: d, description: d, since: 1, browser });
const bw = (login, o = {}) => ({ id: "1-" + login, login, name: login === "assistant-ledgerly-acme" ? "Ledgerly" : undefined, off: false, noview: false, ...o });

test("short login names: the config's words and trims, else each part capitalized", () => {
  const names = { words: { ledgerly: "Ledgerly", hvac: "HVAC", homedepot: "Home Depot" }, trim: ["assistant", "acme", "a"] };
  assert.equal(A.shortLogin("assistant-ledgerly-acme", names), "Ledgerly");
  assert.equal(A.shortLogin("ledgerly", names), "Ledgerly");
  assert.equal(A.shortLogin("assistant-hvac-a", names), "HVAC");
  assert.equal(A.shortLogin("home-depot", names), "Home Depot");
  assert.equal(A.shortLogin("acme", names), "Acme"); // never trimmed to nothing
  assert.equal(A.shortLogin("zeta-portal", names), "Zeta Portal");
  assert.equal(A.shortLogin("constructor", names), "Constructor"); // own keys only
  assert.equal(A.shortLogin(""), "Chrome");
  // No config: nothing company-specific is built in.
  assert.equal(A.shortLogin("assistant-ledgerly-acme"), "Assistant Ledgerly Acme");
  assert.equal(A.nameOf({ login: "x-y", name: "Stamped" }), "Stamped");
  assert.equal(A.nameOf({ login: "x-y" }), "X Y");
});

test("one kind reads in words; nothing gives no pill", () => {
  assert.equal(A.activityOf({}, []), null);
  assert.equal(A.activityOf({ subagents: [sub("a"), sub("b")] }, []).words, "2 agents");
  assert.equal(A.activityOf({ bgTasks: [task("x")] }, []).words, "1 task");
  const b = A.activityOf({}, [bw("assistant-ledgerly-acme")]);
  assert.deepEqual(b.kinds, ["browsers"]); assert.equal(b.words, "Ledgerly"); assert.equal(b.spinning, false);
  assert.equal(b.viewable, "1-assistant-ledgerly-acme");
  assert.equal(A.activityOf({}, [bw("a"), bw("b")]).words, "2 browsers");
});

test("two or more kinds become one pill of icons with counts, words only in the title", () => {
  const a = A.activityOf({ subagents: [sub("Find the bug"), sub("Check tests")], bgTasks: [task("Build")] }, [bw("assistant-ledgerly-acme")]);
  assert.deepEqual(a.kinds, ["agents", "tasks", "browsers"]);
  assert.equal(a.words, ""); assert.equal(a.agents, 2); assert.equal(a.tasks, 1); assert.equal(a.spinning, true);
  assert.equal(a.title, "2 helper agents: Find the bug, Check tests · 1 background task: Build · Chrome: Ledgerly");
});

test("the browser hold task is replaced by the browser, never counted twice", () => {
  const r = { bgTasks: [task("Hold a signed-in headless Ledgerly browser", true)] };
  const a = A.activityOf(r, [bw("assistant-ledgerly-acme")]);
  assert.deepEqual(a.kinds, ["browsers"]); assert.equal(a.tasks, 0); assert.equal(a.words, "Ledgerly");
  // No registry entry (yet, or gone): the hold still shows as the task it is.
  assert.equal(A.activityOf(r, []).words, "1 task");
  // Other tasks still count beside the browser.
  assert.deepEqual(A.activityOf({ bgTasks: [task("hold", true), task("Build")] }, [bw("ledgerly")]).kinds, ["tasks", "browsers"]);
});

test("an unviewable browser is listed but the pill opens nothing enlarged", () => {
  assert.equal(A.activityOf({}, [bw("ledgerly", { noview: true })]).viewable, null);
  assert.equal(A.activityOf({}, [bw("ledgerly", { off: true }), bw("hvac")]).viewable, "1-hvac");
});

test("a background Bash running assistant-browser.mts hold is flagged browser; its command never leaves", () => {
  const line = (cmd) => JSON.stringify({ type: "assistant", timestamp: "2026-11-05T21:00:00Z", message: { role: "assistant",
    content: [{ type: "tool_use", id: "tu1", name: "Bash", input: { command: cmd, description: "Hold a signed-in headless Ledgerly browser", run_in_background: true } }] } });
  for (const [cmd, flag] of [["cd web && npx tsx scripts/assistant-browser.mts hold ledgerly-acme", true], ["npx tsx scripts/build.mts", false]]) {
    const bg = createBg();
    for (const it of parseLines([line(cmd)])) applyBgItem(bg, it);
    const [t] = listBg(bg);
    assert.equal(t.browser, flag, cmd);
    assert.ok(!JSON.stringify(t).includes("ledgerly-acme"), "no command in the snapshot's task");
  }
});

// The background-task row above the composer (his yes 6:34 PM CST 12-04): counted as the pill counts, newest task named.
test("task row: words, newest description and its start; a browser hold is not a task while the browser shows", () => {
  assert.equal(A.taskRow([]), null);
  assert.equal(A.taskRow(A.tasksOf({ bgTasks: [] }, [])), null);
  assert.deepEqual(A.taskRow([{ id: "a", description: "Watch the deploy", since: 100 }]),
    { n: 1, words: "1 in background", description: "Watch the deploy", since: 100 });
  const three = [{ id: "a", description: "Build", since: 100 }, { id: "b", description: "Lint", since: 300 }, { id: "c", description: "Tail", since: 200 }];
  assert.deepEqual(A.taskRow(three), { n: 3, words: "3 in background", description: "Lint", since: 300 });
  // a task only the Stop knows (no start, no description) still counts and reads "Background task"
  assert.deepEqual(A.taskRow([{ id: "x", since: null }]), { n: 1, words: "1 in background", description: "Background task", since: null });
  assert.equal(A.taskRow([{ id: "a", description: "Build", since: 100 }, { id: "p", description: "Background task p", since: null }]).description, "Build");
  const r = { bgTasks: [task("Hold a browser", true), task("Build")] };
  assert.equal(A.tasksOf(r, [bw("home-depot")]).length, 1);
  assert.equal(A.tasksOf(r, []).length, 2, "no browser entry: the hold is a task");
});
