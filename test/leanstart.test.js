"use strict";
// lib/leanstart.js + src/keeper/lean-settings.json (SPEC § Lean start): the shipped profile and the installed copy.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const L = require("../src/lib/leanstart");

const SHIPPED = fs.readFileSync(path.join(__dirname, "..", "src", "keeper", "lean-settings.json"), "utf8");

test("the shipped profile carries only user-neutral keys", () => {
  const s = JSON.parse(SHIPPED);
  assert.deepEqual(Object.keys(s).sort(), ["env", "includeGitInstructions", "skillOverrides"]);
  assert.equal(s.includeGitInstructions, false);
  for (const v of Object.values(s.skillOverrides)) assert.ok(v === "off" || v === "name-only", v);
  for (const v of Object.values(s.env)) assert.equal(v, "1");
  // user-dependent: never shipped (artifacts for mockup users, connectors, a tool deny list)
  for (const k of ["enableArtifact", "deniedMcpServers", "permissions"]) assert.ok(!(k in s), k);
  assert.ok(!SHIPPED.includes("mcp__"), "no connector tool names");
});

test("merge: objects key by key, extra wins; arrays join without repeats; scalars replaced", () => {
  const base = { a: 1, o: { x: "off", y: "off" }, arr: ["p", "q"] };
  const extra = { a: 2, o: { y: "on", z: "off" }, arr: ["q", "r"], n: true };
  assert.deepEqual(L.merge(base, extra), { a: 2, o: { x: "off", y: "on", z: "off" }, arr: ["p", "q", "r"], n: true });
  assert.deepEqual(base, { a: 1, o: { x: "off", y: "off" }, arr: ["p", "q"] }, "base untouched");
  assert.deepEqual(L.merge({ o: { x: 1 } }, { o: null }), { o: null });
});

test("parseExtra: none, broken and non-object", () => {
  assert.deepEqual(L.parseExtra(null), { extra: null, error: null });
  assert.deepEqual(L.parseExtra("  \n"), { extra: null, error: null });
  assert.match(L.parseExtra("{nope").error, /^lean-extra\.json is not JSON/);
  assert.equal(L.parseExtra("[1]").error, "lean-extra.json is not a JSON object");
  assert.deepEqual(L.parseExtra('{"enableArtifact":false}'), { extra: { enableArtifact: false }, error: null });
});

function disk(files = {}) {
  const writes = [];
  return { files, writes, read: (p) => { if (!(p in files)) throw new Error("ENOENT"); return files[p]; },
    write: (p, t) => { writes.push(p); files[p] = t; }, rename: (a, b) => { files[b] = files[a]; delete files[a]; } };
}

test("install: writes base + extra, atomically, then not again until something changes", () => {
  const d = disk({ "/c/lean-extra.json": '{"enableArtifact":false,"skillOverrides":{"run":"off"}}' });
  const r = L.install({ dir: "/c", baseText: SHIPPED, ...d });
  assert.deepEqual(r, { path: "/c/lean-settings.json", wrote: true, error: null });
  assert.deepEqual(d.writes, ["/c/lean-settings.json.tmp", "/c/lean-mockups.json.tmp"]);
  assert.ok(!("/c/lean-settings.json.tmp" in d.files));
  const out = JSON.parse(d.files["/c/lean-settings.json"]);
  assert.equal(out.enableArtifact, false);
  assert.equal(out.skillOverrides.run, "off");
  assert.equal(out.skillOverrides.dataviz, "off");
  assert.ok(d.files["/c/lean-settings.json"].endsWith("}\n"));
  assert.equal(L.install({ dir: "/c", baseText: SHIPPED, ...d }).wrote, false);
  d.files["/c/lean-extra.json"] = "{}";
  assert.equal(L.install({ dir: "/c", baseText: SHIPPED, ...d }).wrote, true);
  assert.equal(d.files["/c/lean-settings.json"], JSON.stringify(JSON.parse(SHIPPED), null, 2) + "\n");
});

test("install: a broken extra installs the base alone and says why; a broken base throws", () => {
  const d = disk({ "/c/lean-extra.json": "{oops" });
  const r = L.install({ dir: "/c", baseText: SHIPPED, ...d });
  assert.equal(r.wrote, true);
  assert.match(r.error, /not JSON/);
  assert.deepEqual(JSON.parse(d.files["/c/lean-settings.json"]), JSON.parse(SHIPPED));
  assert.throws(() => L.install({ dir: "/c", baseText: "{", ...disk() }));
});

test("settingsOf: unset or malformed = off; on → enforce unless false", () => {
  for (const c of [null, {}, { leanStart: true }, { leanStart: { on: "yes" } }, { leanStart: [] }]) assert.deepEqual(L.settingsOf(c), { on: false, enforce: false, mockups: [], agents: {} });
  assert.deepEqual(L.settingsOf({ leanStart: { on: true } }), { on: true, enforce: true, mockups: [], agents: {} });
  assert.deepEqual(L.settingsOf({ leanStart: { on: true, enforce: false } }), { on: true, enforce: false, mockups: [], agents: {} });
  assert.deepEqual(L.settingsOf({ leanStart: { on: false, enforce: true, mockups: ["W"], agents: { W: {} } } }), { on: false, enforce: false, mockups: [], agents: {} });
  assert.deepEqual(L.settingsOf({ leanStart: { on: true, mockups: ["W", 3, "", "X"] } }).mockups, ["W", "X"]);
  assert.deepEqual(L.settingsOf({ leanStart: { on: true, mockups: "W" } }).mockups, []);
});

test("install: the mockups copy is the same profile with artifacts left on; each file rewritten only when it differs", () => {
  const d = disk({ "/c/lean-extra.json": '{"enableArtifact":false,"permissions":{"deny":["mcp__x__y"]}}' });
  L.install({ dir: "/c", baseText: SHIPPED, ...d });
  const lean = JSON.parse(d.files["/c/lean-settings.json"]), mock = JSON.parse(d.files["/c/lean-mockups.json"]);
  assert.equal(lean.enableArtifact, false);
  assert.ok(!("enableArtifact" in mock));
  delete lean.enableArtifact;
  assert.deepEqual(mock, lean, "nothing else differs");
  d.writes.length = 0;
  delete d.files["/c/lean-mockups.json"];
  assert.equal(L.install({ dir: "/c", baseText: SHIPPED, ...d }).wrote, true);
  assert.deepEqual(d.writes, ["/c/lean-mockups.json.tmp"], "only the missing copy");
});

test("fileFor: off → null; a named agent → the mockups copy; the rest → the lean file", () => {
  assert.equal(L.fileFor(L.settingsOf({}), "/c", "W"), null);
  const on = L.settingsOf({ leanStart: { on: true, mockups: ["W"] } });
  assert.equal(L.fileFor(on, "/c", "W"), "/c/lean-mockups.json");
  assert.equal(L.fileFor(on, "/c", "X"), "/c/lean-settings.json");
});

test("per-agent blocks: settingsOf keeps roster-shaped keys with object blocks; fileFor prefers an agent's own file", () => {
  const on = L.settingsOf({ leanStart: { on: true, mockups: ["W", "A"], agents: { A: { enabledPlugins: { "p@m": false } }, "b/../x": {}, B: [], C: "x" } } });
  assert.deepEqual(on.agents, { A: { enabledPlugins: { "p@m": false } } });
  assert.equal(L.fileFor(on, "/c", "A"), "/c/lean-agent-A.json", "its own file wins over the mockups copy");
  assert.equal(L.fileFor(on, "/c", "W"), "/c/lean-mockups.json");
  assert.equal(L.fileFor(on, "/c", "B"), "/c/lean-settings.json");
  assert.deepEqual(L.settingsOf({ leanStart: { on: true, agents: [] } }).agents, {});
});

test("install: one file per agent block = base + extra + block; mockups kept on; a dropped block's file removed", () => {
  const d = disk({ "/c/lean-extra.json": '{"enableArtifact":false,"permissions":{"deny":["mcp__s__a"]}}' });
  const names = () => Object.keys(d.files).filter((p) => p.startsWith("/c/")).map((p) => p.slice(3));
  const io = { list: names, remove: (p) => { delete d.files[p]; } };
  const agents = { A: { permissions: { deny: ["mcp__s__b"] }, enabledPlugins: { "p@m": false } }, M: { deniedMcpServers: [{ serverName: "claude.ai X" }] } };
  L.install({ dir: "/c", baseText: SHIPPED, ...d, ...io, agents, mockups: ["M"] });
  const a = JSON.parse(d.files["/c/lean-agent-A.json"]), m = JSON.parse(d.files["/c/lean-agent-M.json"]);
  const shared = JSON.parse(d.files["/c/lean-settings.json"]);
  assert.deepEqual(a.permissions.deny, ["mcp__s__a", "mcp__s__b"], "the shared list plus its own");
  assert.deepEqual(a.enabledPlugins, { "p@m": false });
  assert.equal(a.enableArtifact, false);
  assert.ok(!("enableArtifact" in m), "a mockups agent keeps artifacts in its own file");
  assert.deepEqual(m.deniedMcpServers, [{ serverName: "claude.ai X" }]);
  assert.ok(!("enabledPlugins" in shared) && !("deniedMcpServers" in shared), "the shared file never carries a block");
  assert.equal(L.install({ dir: "/c", baseText: SHIPPED, ...d, ...io, agents, mockups: ["M"] }).wrote, false, "unchanged: nothing written");
  d.files["/c/lean-agent-Z.json.tmp"] = "x"; d.files["/c/other.json"] = "{}";
  assert.equal(L.install({ dir: "/c", baseText: SHIPPED, ...d, ...io, agents: { A: agents.A } }).wrote, true);
  assert.ok(!("/c/lean-agent-M.json" in d.files), "a block taken out of config leaves no file");
  assert.ok("/c/lean-agent-A.json" in d.files && "/c/other.json" in d.files && "/c/lean-agent-Z.json.tmp" in d.files, "only lean-agent-*.json files are removed");
  L.install({ dir: "/c", baseText: SHIPPED, ...d }); // an installer without list/remove (older callers) keeps working
});

test("unusedPlugins: skills, helper agents, slash commands and plugin tools count as use", () => {
  const now = Date.UTC(2026, 11, 11), day = 864e5;
  const enabled = ["alpha@m", "beta@m", "gamma@m", "delta@m", "eps@m"];
  const sessions = [
    { at: now - day, named: ["alpha:pdf"], called: [] },
    { at: now - 2 * day, named: ["/beta:run"], called: [] },
    { at: now - 3 * day, named: [], called: ["mcp__plugin_gamma_srv__go"] },
    { at: now - 90 * day, named: ["delta:x"], called: [] }, // outside the window
  ];
  assert.deepEqual(L.unusedPlugins(sessions, enabled, now), ["delta@m", "eps@m"]);
  assert.deepEqual(L.enabledPluginsOf({ enabledPlugins: { "a@m": true, "b@m": true, "c@m": false } }, null, { enabledPlugins: { "b@m": false } }), ["a@m"]);
});

test("agentBlock: only what the shared extra does not already turn off; nothing left = {}", () => {
  const u = { deny: ["mcp__a", "mcp__b"], servers: ["claude.ai X", "claude.ai Y"] };
  const extra = { permissions: { deny: ["mcp__a"] }, deniedMcpServers: [{ serverName: "claude.ai X" }], enabledPlugins: { "p@m": false } };
  assert.deepEqual(L.agentBlock(u, ["p@m", "q@m"], extra), { deniedMcpServers: [{ serverName: "claude.ai Y" }], permissions: { deny: ["mcp__b"] }, enabledPlugins: { "q@m": false } });
  assert.deepEqual(L.agentBlock({ deny: ["mcp__a"], servers: [] }, [], extra), {});
  assert.deepEqual(L.agentBlock({ deny: [], servers: [] }, ["p@m"], null), { enabledPlugins: { "p@m": false } });
});

test("serverOf: claude.ai connectors map back; anything else null", () => {
  assert.equal(L.serverOf("mcp__claude_ai_Planning_Center__list_people"), "claude.ai Planning Center");
  assert.equal(L.serverOf("mcp__claude_ai_Gmail__get_draft"), "claude.ai Gmail");
  assert.equal(L.serverOf("mcp__local-thing__go"), null);
  assert.equal(L.serverOf("Read"), null);
});

test("unusedTools: 60-day calls against the last week's offered connector tools; whole servers; short history", () => {
  const DAY = 24 * 60 * 60 * 1000, now = 100 * DAY;
  const sessions = [
    { at: now - 1 * DAY, offered: ["mcp__claude_ai_Gmail__a", "mcp__claude_ai_Gmail__b", "mcp__claude_ai_Pc__x", "mcp__claude_ai_Pc__y", "mcp__loc__z", "CronCreate"], called: ["Read"] },
    { at: now - 30 * DAY, offered: [], called: ["mcp__claude_ai_Gmail__a"] },
    { at: now - 59 * DAY, offered: [], called: ["mcp__claude_ai_Up__q"] }, // a server's only call, never offered deferred
    { at: now - 20 * DAY, offered: ["mcp__claude_ai_Gone__g"], called: [] }, // offered only before the last week
    { at: now - 61 * DAY, offered: [], called: ["mcp__claude_ai_Gmail__b", "mcp__claude_ai_Pc__x"] }, // outside the window
    { at: now - 1 * DAY, offered: ["mcp__claude_ai_Up__r"], called: [] },
  ];
  const u = L.unusedTools(sessions, now);
  assert.deepEqual(u.deny, ["mcp__claude_ai_Gmail__b", "mcp__claude_ai_Pc__x", "mcp__claude_ai_Pc__y", "mcp__claude_ai_Up__r", "mcp__loc__z"]);
  assert.deepEqual(u.servers, ["claude.ai Pc"], "Gmail and Up had a call: never denied whole");
  assert.equal(u.sessions, 5);
  assert.equal(u.days, 61);
  assert.equal(u.short, false);
  assert.ok(!u.deny.includes("CronCreate"), "a built-in is never denied");
  const young = L.unusedTools(sessions.slice(0, 2), now);
  assert.equal(young.short, true);
  assert.equal(young.days, 30);
  assert.deepEqual(L.unusedTools([], now), { days: 0, sessions: 0, short: true, deny: [], servers: [], offered: [] });
});

test("applyPicks: the user keeps unused connectors, turns off used ones, keeps one tool; typos are reported", () => {
  const u = { days: 90, sessions: 3, short: false, servers: ["claude.ai Canva", "claude.ai Pc"],
    deny: ["mcp__claude_ai_Canva__a", "mcp__claude_ai_Pc__x", "mcp__claude_ai_Pc__y", "mcp__claude_ai_Slack__old", "mcp__loc__z"],
    offered: ["mcp__claude_ai_Canva__a", "mcp__claude_ai_Slack__old", "mcp__claude_ai_Slack__search", "mcp__claude_ai_Pc__x", "mcp__claude_ai_Pc__y", "mcp__loc__z"] };
  const p = L.applyPicks(u, { keep: ["canva", "mcp__claude_ai_Pc__x", "mcp__loc__z"], deny: ["Slack"] });
  assert.deepEqual(p.servers, ["claude.ai Slack"], "Canva kept whole; Pc stays on for its kept tool; Slack off whole");
  assert.deepEqual(p.deny, ["mcp__claude_ai_Pc__y", "mcp__claude_ai_Slack__old", "mcp__claude_ai_Slack__search"]);
  assert.deepEqual(p.unknown, []);
  const bad = L.applyPicks(u, { keep: ["Canvaa", "Pc"], deny: ["claude.ai Pc", "mcp__claude_ai_Slack__search"] });
  assert.deepEqual(bad.unknown, ["Canvaa", "claude.ai Pc (both kept and denied)", "mcp__claude_ai_Slack__search"]);
  assert.deepEqual(L.applyPicks(u), { ...u, unknown: [] }, "no picks = the answer unchanged");
  const loc = { ...u, offered: [...u.offered, "mcp__loc__w"] };
  assert.ok(!L.applyPicks(loc, { keep: ["loc"] }).deny.includes("mcp__loc__z"), "a local connector is kept by its prefix");
  assert.deepEqual(L.applyPicks(loc, { deny: ["loc"] }).deny.filter((n) => n.startsWith("mcp__loc")), ["mcp__loc__w", "mcp__loc__z"],
    "denied tool by tool, never as a server");
  assert.deepEqual(L.applyPicks(loc, { keep: ["mcp__loc__w"], deny: ["loc"] }).unknown, ["loc (both kept and denied)"]);
});

test("groupsOf: one line per connector, whole or a count; untouched connectors left out", () => {
  const u = { servers: ["claude.ai Pc"], deny: ["mcp__claude_ai_Gmail__b", "mcp__claude_ai_Pc__x", "mcp__claude_ai_Pc__y", "mcp__loc__z"],
    offered: ["mcp__claude_ai_Gmail__a", "mcp__claude_ai_Gmail__b", "mcp__claude_ai_Pc__x", "mcp__claude_ai_Pc__y", "mcp__claude_ai_Up__r", "mcp__loc__z"] };
  assert.deepEqual(L.groupsOf(u).filter((g) => g.name !== "claude.ai Up"), [
    { name: "claude.ai Gmail", off: 1, of: 2 }, { name: "claude.ai Pc", off: "whole", of: 2 }, { name: "loc", off: 1, of: 1 }]);
  assert.equal(L.groupsOf(u).length, 3);
});

test("denyExtra: the keys merged into lean-extra.json; nothing unused = nothing added", () => {
  assert.deepEqual(L.denyExtra({ servers: ["claude.ai Pc"], deny: ["mcp__a__b"] }),
    { deniedMcpServers: [{ serverName: "claude.ai Pc" }], permissions: { deny: ["mcp__a__b"] } });
  assert.deepEqual(L.denyExtra({ servers: [], deny: [] }), {});
});

test("self-check setup-steps: a step an update added and nobody answered fails, naming its guide; a no counts as answered", () => {
  const SC = require("../src/lib/selfcheck");
  assert.equal(SC.setupStepsCheck({}), null, "no keeper: the row is left out");
  assert.equal(SC.setupStepsCheck({ keeper: "K", setupSteps: false }), null, "setupSteps false: this Mac is never asked");
  assert.ok(SC.setupStepsCheck({ keeper: "K", setupSteps: true }), "any other value still asks");
  const owed = SC.setupStepsCheck({ keeper: "K" });
  assert.equal(owed.result, "fail");
  assert.match(owed.reason, /self-clear\.md .*lean-start\.md.*hook-templates\.md/);
  assert.match(SC.setupStepsCheck({ keeper: "K", selfClear: {}, leanStart: { on: false }, startCaps: { on: false } }).reason, /^not done yet: hook-templates\.md \(ready-made hooks/, "unanswered templates are owed");
  const lean = SC.setupStepsCheck({ keeper: "K", hookTemplates: {}, selfClear: { on: true } });
  assert.equal(lean.reason, "not done yet: lean-start.md (agents start light); lean-start.md § Size caps (a size cap on each file agents read at start)");
  assert.equal(SC.setupStepsCheck({ keeper: "K", hookTemplates: {}, selfClear: {}, leanStart: { on: true } }).reason, "not done yet: lean-start.md § Size caps (a size cap on each file agents read at start)", "a Mac that ran lean start before caps shipped is asked for caps");
  assert.equal(SC.setupStepsCheck({ keeper: "K", hookTemplates: {}, selfClear: { on: false }, leanStart: { on: false }, startCaps: { on: false } }).result, "pass");
  assert.equal(SC.setupStepsCheck({ keeper: "K", hookTemplates: {}, selfClear: {}, launchSettings: ["p", "{KEY}"], startCaps: { files: [] } }).result, "pass", "a project's own profile answers lean start");
  const capped = { keeper: "K", hookTemplates: {}, selfClear: {}, leanStart: { on: true }, startCaps: { files: [{ path: "~/a.md", cap: 9 }] } };
  const STEP6 = "lean-start.md § Size caps step 6 (an agent trims a capped file it pushed past its cap before it stops)";
  assert.equal(SC.setupStepsCheck(capped).reason, `not done yet: lean-start.md § Size caps step 5 (a warning the moment a capped file grows past its cap); ${STEP6}`, "caps with files, live warning and stop check never asked");
  assert.equal(SC.setupStepsCheck({ ...capped, startCaps: { ...capped.startCaps, live: true } }).reason, `not done yet: ${STEP6}`, "a Mac that answered step 5 before step 6 shipped is asked step 6");
  assert.equal(SC.setupStepsCheck({ ...capped, startCaps: { ...capped.startCaps, live: false, stop: false } }).result, "pass", "a no to both is an answer");
  assert.equal(SC.setupStepsCheck({ ...capped, startCaps: { ...capped.startCaps, live: true, stop: true } }).result, "pass");
});

test("self-check start-caps: left out with no caps; fails naming a file over its cap or unreadable; passes within", () => {
  const SC = require("../src/lib/selfcheck");
  const len = { "~/a.md": 900, "/p/CLAUDE.md": 12001, "/gone.md": null };
  const chars = (p) => len[p];
  assert.equal(SC.startCapsCheck({}, chars), null);
  assert.equal(SC.startCapsCheck({ startCaps: { on: false } }, chars), null, "a no: no row");
  assert.equal(SC.startCapsCheck({ startCaps: { files: [{ path: "~/a.md", cap: 1000 }] } }, chars).result, "pass");
  const bad = SC.startCapsCheck({ startCaps: { files: [{ path: "~/a.md", cap: 1000 }, { path: "/p/CLAUDE.md", cap: 12000 }, { path: "/gone.md", cap: 5 }, { path: "x", cap: 0 }] } }, chars);
  assert.equal(bad.result, "fail");
  assert.equal(bad.reason, "/p/CLAUDE.md is 12,001 characters, cap 12,000; /gone.md can't be read");
  const real = require("fs").readFileSync(require("path").join(__dirname, "../src/main/selfcheck.js"), "utf8");
  assert.match(real, /SC\.startCapsCheck\(d\.setupConfig\(\), d\.fileChars \|\| fileChars\)/);
});
