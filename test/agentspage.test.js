"use strict";
// Settings › Agents (SPEC "Settings menu" › Agents): names, order and the sidebar's two headings are saved to the
// settings file's own rows, from the file as it is now, and nothing else in the file moves.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const S = require("../src/lib/settingsmenu");
const A = require("../src/lib/agents");
const C = require("../src/main/config");
const { createStateApi, registerStateIpc } = require("../src/main/state-api");

const ROWS = () => [
  { key: "A", letter: "A", name: "Data Ingest", dir: "~/work", env: { LANE: "A" }, extra: { kept: 1 } },
  { key: "bad key!", name: "Dropped" },
  { key: "B", letter: "B", name: "Platform & Invoicing" },
  { key: "Fixer", name: "Fixer", desk: true, muted: true },
  { key: "A", name: "A second A" },
  { key: "Helper", name: "Helper", desk: true },
];

test("a typed name: plain words only, trimmed, 60 at most; a heading 24 at most", () => {
  assert.equal(S.agentName("  Leasing & CRM "), "Leasing & CRM");
  assert.equal(S.agentName("Mail, v2. O'Neil-x"), "Mail, v2. O'Neil-x");
  for (const bad of ["", "   ", "-lead", "a;b", "a\nb", "a`b`", "$(x)", "a/b", "x".repeat(61), null, 7]) assert.equal(S.agentName(bad), "", String(bad));
  assert.equal(S.agentName("x".repeat(60)).length, 60);
  assert.equal(S.groupName(" Lanes "), "Lanes");
  for (const bad of ["", "A & B", "x".repeat(25), "a.b", undefined]) assert.equal(S.groupName(bad), "", String(bad));
  // What the page accepts is what the settings file's reader keeps.
  assert.equal(C.groupNamesFrom({ groupNames: { agents: S.groupName("My team-2") } }).agents, "My team-2");
  assert.equal(A.parseRoster([{ key: "A", name: S.agentName("Leasing & CRM") }])[0].name, "Leasing & CRM");
});

test("rename: the kept row of that key alone, every other field and row as it was", () => {
  const rows = ROWS(), out = A.renameRow(rows, "A", "Ingest");
  assert.deepEqual(out[0], { key: "A", letter: "A", name: "Ingest", dir: "~/work", env: { LANE: "A" }, extra: { kept: 1 } });
  assert.deepEqual(out.slice(1), rows.slice(1));
  assert.deepEqual(rows, ROWS(), "the rows handed in are not changed");
  assert.equal(A.renameRow(rows, "Nobody", "X"), undefined);
  assert.equal(A.renameRow(rows, "bad key!", "X"), undefined, "a row the app drops is not an agent");
  assert.equal(A.renameRow(rows, "A", ""), undefined);
  assert.equal(A.renameRow(undefined, "A", "X"), undefined);
});

test("reorder: the kept rows trade places among themselves; a dropped row stays where it is", () => {
  const rows = ROWS();
  assert.deepEqual([...A.keptAt(rows)], [["A", 0], ["B", 2], ["Fixer", 3], ["Helper", 5]]);
  const out = A.reorderRows(rows, ["B", "A", "Helper", "Fixer"]);
  assert.deepEqual(out.map((r) => r.name), ["Platform & Invoicing", "Dropped", "Data Ingest", "Helper", "A second A", "Fixer"]);
  assert.deepEqual(A.parseRoster(out).map((r) => r.key), ["B", "A", "Helper", "Fixer"]);
  assert.equal(out[2], rows[0], "the row itself, folder and all");
  for (const bad of [["B", "A", "Helper"], ["B", "A", "Helper", "Helper"], ["B", "A", "Helper", "Nobody"], "BA", null]) assert.equal(A.reorderRows(rows, bad), undefined);
  // The page sends one group's new order as every key: the other group's rows keep their places.
  const listed = A.parseRoster(rows);
  assert.deepEqual(S.agentsOrder(listed, false, ["B", "A"]), ["B", "A", "Fixer", "Helper"]);
  assert.deepEqual(S.agentsOrder(listed, true, ["Helper", "Fixer"]), ["A", "B", "Helper", "Fixer"]);
  assert.deepEqual(S.agentsOrder([{ key: "x", desk: true }, { key: "a" }, { key: "y", desk: true }, { key: "b" }], false, ["b", "a"]), ["x", "b", "y", "a"]);
});

function door() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-agents-")), file = path.join(dir, "config.json");
  fs.writeFileSync(file, JSON.stringify({ project: "/p", roster: ROWS(), groupNames: { one: "lane", many: "lanes" }, phoneHost: "h.example" }));
  const api = createStateApi({ validKey: (k) => ["A", "B", "Fixer", "Helper"].includes(k), configEdit: (key, fn) => C.editKey(key, fn, file) });
  return { api, file, read: () => JSON.parse(fs.readFileSync(file, "utf8")) };
}

test("the door saves a name, an order and a heading to the file, and refuses what is not one", () => {
  const { api, file, read } = door();
  assert.deepEqual(api.agentRename("B", " Platform "), { ok: true });
  assert.equal(read().roster[2].name, "Platform");
  // Two saves one after the other both land: each reads the file, never a cache.
  assert.deepEqual(api.agentRename("A", "Ingest"), { ok: true });
  assert.deepEqual(api.agentsOrder(["B", "A", "Helper", "Fixer"]), { ok: true });
  assert.deepEqual(api.groupRename("agents", "Lanes"), { ok: true });
  const c = read();
  assert.deepEqual(A.parseRoster(c.roster).map((r) => [r.key, r.name]), [["B", "Platform"], ["A", "Ingest"], ["Helper", "Helper"], ["Fixer", "Fixer"]]);
  assert.deepEqual(c.roster.find((r) => r.name === "Ingest"), { key: "A", letter: "A", name: "Ingest", dir: "~/work", env: { LANE: "A" }, extra: { kept: 1 } });
  assert.deepEqual(c.groupNames, { one: "lane", many: "lanes", agents: "Lanes" });
  assert.equal(c.project, "/p"); assert.equal(c.phoneHost, "h.example");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const before = fs.readFileSync(file, "utf8");
  for (const r of [api.agentRename("B", "a;b"), api.agentRename("B", ""), api.agentRename("Nobody", "X"), api.agentRename("bad key!", "X"),
    api.agentsOrder(["B", "A"]), api.agentsOrder(["B", "A", "Helper", "Nobody"]), api.agentsOrder("BA"),
    api.groupRename("one", "bot"), api.groupRename("desk", "A & B"), api.groupRename("__proto__", "X")]) {
    assert.equal(r.ok, false); assert.equal(typeof r.error, "string"); assert.ok(r.error);
  }
  assert.equal(fs.readFileSync(file, "utf8"), before, "a refused save writes nothing");
  // A file that no longer reads as settings is left alone.
  fs.writeFileSync(file, "{ half");
  assert.equal(api.agentRename("B", "Platform").ok, false);
  assert.equal(fs.readFileSync(file, "utf8"), "{ half");
  // No door to the file (the dev snapshot's own answer is main's): nothing is saved.
  assert.equal(createStateApi({ validKey: () => true }).agentRename("B", "X").ok, false);
});

test("only the Mac's own window may save: the phone has no route and another frame is refused", async () => {
  const { api, read } = door(), handlers = {};
  registerStateIpc({ handle: (ch, fn) => { handlers[ch] = fn; }, on() {} }, api, { fromApp: (e) => e.app === true });
  for (const [ch, args] of [["cr:agent-rename", ["B", "X"]], ["cr:agents-order", [["B", "A", "Helper", "Fixer"]]], ["cr:group-rename", ["desk", "X"]]]) {
    assert.equal((await handlers[ch]({ app: false }, ...args)).ok, false, ch);
  }
  assert.equal(read().roster[2].name, "Platform & Invoicing");
  assert.deepEqual(await handlers["cr:agent-rename"]({ app: true }, "B", "X"), { ok: true });
  const routes = fs.readFileSync(path.join(__dirname, "..", "src", "main", "phone", "routes.js"), "utf8");
  for (const fn of ["agentRename", "agentsOrder", "groupRename"]) assert.ok(!routes.includes(fn), `${fn} is not a phone route`);
});

test("editKey: the value comes from the file now; saveKey is the same save", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-editkey-")), file = path.join(dir, "config.json");
  assert.deepEqual(C.editKey("n", (v) => (v || 0) + 1, file), { ok: true });
  assert.deepEqual(C.editKey("n", (v) => v + 1, file), { ok: true });
  assert.deepEqual(C.saveKey("on", true, file), { ok: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { n: 2, on: true });
  assert.deepEqual(C.editKey("n", () => undefined, file), { ok: false, error: "refused" });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { n: 2, on: true });
});
