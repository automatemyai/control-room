"use strict";
// Private settings (src/main/config.js): parsing and the absolute-path rule. Never reads the real file's values.
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../src/main/config");

test("parseConfig: an object, else {}", () => {
  assert.deepEqual(C.parseConfig('{"project":"/p"}'), { project: "/p" });
  for (const bad of ["", "not json", "[1]", "null", "3"]) assert.deepEqual(C.parseConfig(bad), {});
});

test("absPath: only an absolute string path counts", () => {
  assert.equal(C.absPath({ project: "/Users/t/repo" }, "project"), "/Users/t/repo");
  for (const v of ["repo", "", 3, null, undefined]) assert.equal(C.absPath({ project: v }, "project"), "");
  assert.equal(C.absPath(null, "project"), "");
});

test("the settings file lives in ~/.control-room", () => {
  assert.match(C.FILE, /\/\.control-room\/config\.json$/);
});

test("httpsOrigin: only a bare https origin counts", () => {
  assert.equal(C.httpsOrigin({ appOrigin: "https://app.example.test" }, "appOrigin"), "https://app.example.test");
  assert.equal(C.httpsOrigin({ appOrigin: "https://app.example.test/" }, "appOrigin"), "https://app.example.test");
  assert.equal(C.httpsOrigin({ appOrigin: "https://app.example.test:8443" }, "appOrigin"), "https://app.example.test:8443");
  for (const v of ["http://app.example.test", "https://app.example.test/x", "https://app.example.test?a=1", "https://u:p@app.example.test",
    "https://APP.example.test", "app.example.test", "", 3, null, undefined]) assert.equal(C.httpsOrigin({ appOrigin: v }, "appOrigin"), "", String(v));
  assert.equal(C.httpsOrigin(null, "appOrigin"), "");
});

test("httpsUrl: an https link, else empty", () => {
  assert.equal(C.httpsUrl({ u: "https://app.example.test/settings/robots" }, "u"), "https://app.example.test/settings/robots");
  for (const v of ["http://app.example.test/x", "javascript:alert(1)", "https://u:p@x.test/", "nope", "", 3, null]) assert.equal(C.httpsUrl({ u: v }, "u"), "", String(v));
});

test("tmuxName: a tmux session name, else empty (tmuxSession)", () => {
  for (const v of ["cc", "agents", "my_team-2", "Studio Graphics Mac", "x".repeat(40)]) assert.equal(C.tmuxName({ s: v }, "s"), v);
  for (const v of ["", " a", "a ", "a\tb", "a'b", "a.b", "a:b", "-x", "=cc", "a;b", "x".repeat(41), 3, null, undefined]) assert.equal(C.tmuxName({ s: v }, "s"), "", String(v));
  assert.equal(C.tmuxName(null, "s"), "");
});

test("launchdLabel: a launchd job label, else empty", () => {
  assert.equal(C.launchdLabel({ j: "com.example.agent-watchdog" }, "j"), "com.example.agent-watchdog");
  for (const v of ["", "com example", "gui/501/com.x", "-x", "a;b", "x".repeat(129), 3, null, undefined]) assert.equal(C.launchdLabel({ j: v }, "j"), "", String(v));
});

test("absPaths: absolute folders, each once; anything else dropped", () => {
  assert.deepEqual(C.absPaths({ d: ["/Users/t/.control-room/park-a", "/Users/t/.control-room/park-a/", "rel/x", "", 3, null, "/x/../y"] }, "d"),
    ["/Users/t/.control-room/park-a", "/y"]);
  for (const v of ["/Users/t/a", {}, null, undefined, 3]) assert.deepEqual(C.absPaths({ d: v }, "d"), [], String(v));
  assert.deepEqual(C.absPaths(null, "d"), []);
});

test("hostName: a bare DNS host, lower-cased; a scheme, port, path or single label is refused", () => {
  assert.equal(C.hostName({ h: "Mac.Example.ts.net" }, "h"), "mac.example.ts.net");
  for (const v of ["https://mac.example.ts.net", "mac.example.ts.net:443", "mac.example.ts.net/", "localhost", "-a.b", "a-.b",
    "a..b", "a b.c", "a.b" + ".c".repeat(130), "", 3, null, undefined]) assert.equal(C.hostName({ h: v }, "h"), "", String(v));
  assert.equal(C.hostName(null, "h"), "");
});
test("loginNames: lower-case parts to short words, trim parts; anything else dropped", () => {
  assert.deepEqual(C.loginNames({ loginWords: { ledgerly: "Ledgerly", homedepot: "Home Depot", Bad: "X", x: "<b>", y: 3, z: "" }, loginTrim: ["acme", "acme", "A", "", 7] }),
    { words: { ledgerly: "Ledgerly", homedepot: "Home Depot" }, trim: ["acme"] });
  for (const c of [null, {}, { loginWords: [], loginTrim: "acme" }]) assert.deepEqual(C.loginNames(c), { words: {}, trim: [] });
});
test("displayName: a short name of letters, trimmed, else empty", () => {
  assert.equal(C.displayName({ n: "  Sam " }, "n"), "Sam");
  assert.equal(C.displayName({ n: "Anne-Marie O'Neil" }, "n"), "Anne-Marie O'Neil");
  assert.equal(C.displayName({ n: "José" }, "n"), "José");
  for (const v of ["", " ", "1Sam", "Sam`rm`", "Sam\nBob", "<b>", "x".repeat(41), 3, null, undefined]) assert.equal(C.displayName({ n: v }, "n"), "", String(v));
  assert.equal(C.displayName(null, "n"), "");
});

test("stationId: 4 letters or digits, upper-cased, else empty (weatherStation)", () => {
  assert.equal(C.stationId({ w: "kord" }, "w"), "KORD"); assert.equal(C.stationId({ w: "KORD" }, "w"), "KORD");
  for (const v of ["", "KME", "KORDX", "KM/M", " KORD", "../x", 3, null, undefined]) assert.equal(C.stationId({ w: v }, "w"), "", String(v));
  assert.equal(C.stationId(null, "w"), "");
});

test("plainLine: one short plain line, trimmed, else empty (holdSends)", () => {
  assert.equal(C.plainLine({ s: " email, chat, texts, payments, pushes " }, "s"), "email, chat, texts, payments, pushes");
  for (const v of ["", " ", ", email", "email`rm`", "email\ntexts", "email (and more)", "<b>", "x".repeat(121), 3, null, undefined]) assert.equal(C.plainLine({ s: v }, "s"), "", String(v));
  assert.equal(C.plainLine(null, "s"), "");
});

test("groupNamesFrom: two short plain names, each falling back alone (Agents, Desk)", () => {
  assert.deepEqual(C.groupNamesFrom({ groupNames: { agents: " Lanes ", desk: "Helpers" } }), { agents: "Lanes", desk: "Helpers" });
  assert.deepEqual(C.groupNamesFrom({ groupNames: { agents: "Sam's crew" } }), { agents: "Sam's crew", desk: "Desk" });
  for (const v of ["", " ", "<b>", "a&b", "x".repeat(25), "-x", "a\nb", 3, null, undefined, ["Lanes"]]) assert.deepEqual(C.groupNamesFrom({ groupNames: { agents: v, desk: v } }), { agents: "Agents", desk: "Desk" }, String(v));
  for (const c of [null, {}, { groupNames: "Lanes" }, { groupNames: ["Lanes", "Desk"] }]) assert.deepEqual(C.groupNamesFrom(c), { agents: "Agents", desk: "Desk" });
});

test("the Compact message: config compactPrep fills the step before the sign-off; unset = a plain default", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "src", "renderer", "compact.js"), "utf8");
  const f = require("../src/lib/ringnotes").compactNote; // the words, shared with a Compact asked over the link
  assert.match(src, /\nconst compactNoteFor = \(prep\) => CRRing\.compactNote\(prep\);/);
  const his = "re-read your context doc in full and update it for everything you changed this session, so nothing is lost";
  assert.equal(C.plainLine({ compactPrep: his }, "compactPrep"), his, "the plain-line check keeps a sentence this long");
  assert.equal(f(his), "Before you compact: " + his + ". Then reply only 'Ready to compact.' If you truly can't stop yet (risky half-done work, or a decision only I can make), reply 'Not ready:' and the reason in one line instead.");
  assert.match(f(""), /^Before you compact: save anything from this session that must not be lost, wherever this project keeps its notes\. Then reply only 'Ready to compact\.'/);
  assert.doesNotMatch(f(undefined), /context doc|undefined/);
  assert.match(src, /\nlet COMPACT_NOTE = compactNoteFor\(""\);/);
});

test("dbWriteWordsFrom: script names only, no repeats, at most 20, else none", () => {
  assert.deepEqual(C.dbWriteWordsFrom({ dbWriteWords: ["db-push", "_sql.mjs", "db-push"] }), ["db-push", "_sql.mjs"]);
  for (const v of ["", "ab", "a b", "x;rm", "-x-", ".*", "a/b.mjs", "x".repeat(61), 3, null]) assert.deepEqual(C.dbWriteWordsFrom({ dbWriteWords: [v] }), [], String(v));
  assert.equal(C.dbWriteWordsFrom({ dbWriteWords: Array.from({ length: 30 }, (_, i) => "name" + i) }).length, 20);
  for (const c of [null, {}, { dbWriteWords: "db-push" }]) assert.deepEqual(C.dbWriteWordsFrom(c), []);
});

test("selfTestsFrom: project-relative .js/.mjs paths only, at most 8, else none", () => {
  assert.deepEqual(C.selfTestsFrom({ selfTests: ["web/scripts/agent-watchdog.mjs", "scripts/x.js"] }), ["web/scripts/agent-watchdog.mjs", "scripts/x.js"]);
  for (const v of ["/abs/x.mjs", "../x.mjs", "a/../../x.mjs", "x.sh", "x.mjs; rm", "-x.mjs", " x.mjs", 3, null]) assert.deepEqual(C.selfTestsFrom({ selfTests: [v] }), [], String(v));
  assert.equal(C.selfTestsFrom({ selfTests: Array(12).fill("a.mjs") }).length, 8);
  assert.deepEqual(C.selfTestsFrom({}), []);
  assert.deepEqual(C.selfTestsFrom(null), []);
});

test("config macName: what the user calls this Mac, a short plain name; unset or bad = none", () => {
  assert.equal(C.macNameFrom({ macName: " Work Mac Mini " }), "Work Mac Mini");
  assert.equal(C.macNameFrom({ macName: "Sam's Mac 2" }), "Sam's Mac 2");
  for (const v of ["", " ", "<b>", "a&b", "x".repeat(41), "-x", "a\nb", 3, null, undefined, ["Mac"]]) assert.equal(C.macNameFrom({ macName: v }), "", String(v));
  for (const c of [null, {}]) assert.equal(C.macNameFrom(c), "");
});

test("agentWordsFrom: groupNames one / many, both or neither (agent, agents)", () => {
  assert.deepEqual(C.agentWordsFrom({ groupNames: { one: " lane ", many: "lanes" } }), { one: "lane", many: "lanes" });
  for (const g of [null, {}, { one: "lane" }, { many: "lanes" }, { one: "<b>", many: "lanes" }, { one: "lane", many: "x".repeat(25) }, { one: 3, many: "lanes" }])
    assert.deepEqual(C.agentWordsFrom({ groupNames: g }), { one: "agent", many: "agents" });
  assert.deepEqual(C.groupNamesFrom({ groupNames: { agents: "Lanes", one: "lane", many: "lanes" } }), { agents: "Lanes", desk: "Desk" }, "the headings read alone");
});

test("launchSettingsFrom: 1–8 one-line strings, else none", () => {
  assert.deepEqual(C.launchSettingsFrom({ launchSettings: ["node", "/p.mjs", "--path", "{KEY}"] }), ["node", "/p.mjs", "--path", "{KEY}"]);
  for (const v of [undefined, [], "node x", ["a\nb"], [""], [1], Array(9).fill("a")]) assert.equal(C.launchSettingsFrom({ launchSettings: v }), null);
});

test("agents' messages across Macs: on unless the user turned them off (unset is on; only false is off)", () => {
  assert.deepEqual([{}, { linkAgentMessages: true }, { linkAgentMessages: false }, { linkAgentMessages: "false" }, { linkAgentSends: false }, null].map(C.agentSendsOn), [true, true, false, true, true, true]);
});
