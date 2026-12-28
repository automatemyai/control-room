"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { transcriptsFromSessions, projectDirName } = require("../src/lib/sessions");

test("a session file names the agent's transcript; missing or odd files are skipped", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cr-sess-"));
  const sessions = path.join(root, "sessions"), projects = path.join(root, "projects");
  const cwd = "/Users/x/Work/Acme Maintenance V2", id = "8dc181c2-c266-41ea-9115-fafbeb8fac17";
  assert.equal(projectDirName(cwd), "-Users-x-Work-Acme-Maintenance-V2");
  fs.mkdirSync(sessions); fs.mkdirSync(path.join(projects, projectDirName(cwd)), { recursive: true });
  fs.writeFileSync(path.join(projects, projectDirName(cwd), `${id}.jsonl`), "");
  fs.writeFileSync(path.join(sessions, "10.json"), JSON.stringify({ sessionId: id, cwd }));
  fs.writeFileSync(path.join(sessions, "11.json"), JSON.stringify({ sessionId: "../../etc/passwd", cwd }));
  fs.writeFileSync(path.join(sessions, "12.json"), "{oops");
  const got = transcriptsFromSessions(new Map([[10, "A"], [11, "B"], [12, "C"], [13, "D"]]), sessions, projects);
  assert.deepEqual([...got], [["A", path.join(projects, projectDirName(cwd), `${id}.jsonl`)]]);
});

test("sessionStatus reads Claude Code's busy/idle for an agent's pid; unknown is null", () => {
  const { sessionStatus } = require("../src/lib/sessions");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-st-"));
  fs.writeFileSync(path.join(dir, "20.json"), JSON.stringify({ status: "busy" }));
  const m = new Map([[19, "A"], [20, "A"], [30, "B"]]);
  assert.equal(sessionStatus(m, "A", dir), "busy");
  assert.equal(sessionStatus(m, "B", dir), null);
});

test("session files map pids to panes by their tmux field; ps fills in only agents no file names", () => {
  const { parseTmuxField, pidsFromSessionFiles, mergeSockMaps, needsPs } = require("../src/lib/sessions");
  const { buildSockMap } = require("../src/lib/agents");
  const { parsePaneList } = require("./fixtures/roster").roster;
  assert.deepEqual(parseTmuxField("cc:@7.%7"), { session: "cc", window: "@7", pane: "%7" });
  assert.equal(parseTmuxField("garbage"), null);
  assert.equal(parseTmuxField(undefined), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-tmuxf-"));
  const put = (pid, o) => fs.writeFileSync(path.join(dir, `${pid}.json`), JSON.stringify({ pid, kind: "interactive", ...o }));
  put(100, { tmux: "cc:@0.%0", startedAt: 10 });            // A
  put(101, { tmux: "cc:@0.%0", startedAt: 20 });            // a later claude in A's pane (headless child): not A
  put(102, { tmux: "cc:@0.%0", startedAt: 1, kind: "print" }); // not interactive
  put(103, { tmux: "cc:@7.%7", startedAt: 5 });             // Integrator, but its process is gone
  put(104, { tmux: "other:@1.%7", startedAt: 5 });          // another tmux session
  put(105, { startedAt: 5 });                               // no tmux field (older Claude Code): ps decides
  put(106, { tmux: "cc:@99.%99" });                         // a pane not in the tmux list
  fs.writeFileSync(path.join(dir, "107.json"), "{oops");
  fs.writeFileSync(path.join(dir, "15121.abc.key"), "x");
  const OUT = ["cc|%0|1546|A|A|claude.exe", "cc|%7|1667|Integrator|I|claude.exe", "cc|%13|1552|B|B|claude.exe", ""].join("\n");
  const { panes, agents } = parsePaneList(OUT);
  const alive = (pid) => pid !== 103;
  const files = pidsFromSessionFiles(dir, panes, "cc", alive);
  assert.deepEqual([...files], [[100, "A"]]);
  assert.equal(needsPs(files, ["A"]), false, "every running agent named: ps is not read");
  assert.equal(needsPs(files, ["A", "B"]), true);
  // Fallback: ps maps Integrator's and B's children; A keeps only its session-file pid.
  const ps = buildSockMap("  100 1546\n  101 100\n  7000 1667\n  7822 1552\n", agents);
  const merged = mergeSockMaps(files, ps);
  assert.equal(merged.get(100), "A");
  assert.equal(merged.has(1546), false, "A is named by its file, so ps adds nothing for A");
  assert.equal(merged.get(7000), "Integrator");
  assert.equal(merged.get(7822), "B");
  assert.deepEqual([...pidsFromSessionFiles(path.join(dir, "nope"), panes, "cc", alive)], []);
});

test("a lane named by its session name resolves to its key: one match only, a trailing [ref] dropped", () => {
  const { sessionsByKey, keyFromSessionName } = require("../src/lib/sessions");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cr-sess-"));
  const id = (n) => `8dc181c2-c266-41ea-9115-fafbeb8fac1${n}`;
  const write = (pid, o) => fs.writeFileSync(path.join(root, `${pid}.json`), JSON.stringify({ sessionId: id(pid % 10), cwd: "/x", ...o }));
  write(11, { name: "acme-maintenance-v2-c6" });
  write(12, { name: "C: Mail" });
  write(13, {});
  write(14, { name: "twin" });
  write(15, { name: "twin" });
  const byKey = sessionsByKey(new Map([[11, "H"], [12, "C"], [13, "D"], [14, "E"], [15, "F"]]), root);
  assert.equal(byKey.get("H").name, "acme-maintenance-v2-c6");
  assert.equal(byKey.get("D").name, null);
  assert.equal(byKey.get("D").status, null);
  assert.equal(byKey.get("D").statusAt, 0);
  write(16, { status: "idle", statusUpdatedAt: 1794604655619 });
  const g = sessionsByKey(new Map([[16, "G"]]), root).get("G");
  assert.deepEqual([g.status, g.statusAt], ["idle", 1794604655619]);
  assert.equal(keyFromSessionName("acme-maintenance-v2-c6", byKey), "H");
  assert.equal(keyFromSessionName("acme-maintenance-v2-c6 [5b0b94]", byKey), "H");
  assert.equal(keyFromSessionName("C: Mail", byKey), "C");
  assert.equal(keyFromSessionName("twin", byKey), null, "two sessions share the name: neither");
  assert.equal(keyFromSessionName("nobody", byKey), null);
  assert.equal(keyFromSessionName("", byKey), null);
  assert.equal(keyFromSessionName("x", null), null);
  fs.rmSync(root, { recursive: true, force: true });
});

test("a session file stuck at busy after a /clear reads idle until the fresh session's first prompt or turn end", () => {
  const { trustedStatus } = require("../src/lib/sessions");
  const { initialRecord, applyEvent } = require("../src/lib/state");
  let t = Date.parse("2026-11-10T16:34:00Z");
  const ev = (event, sid, extra) => ({ event, ts: new Date((t += 1000)).toISOString(), session_id: sid, transcript_path: `/p/${sid}.jsonl`, ...(extra ? { extra } : {}) });
  let r = [ev("UserPromptSubmit", "s1"), ev("Stop", "s1"), ev("SessionEnd", "s1", { reason: "clear" }), ev("SessionStart", "s2", { source: "clear" })]
    .reduce((rec, e) => applyEvent(rec, e, {}), initialRecord());
  assert.equal(trustedStatus("busy", r), "idle");
  assert.equal(trustedStatus("idle", r), "idle");
  assert.equal(trustedStatus("busy", null), "busy");
  r = applyEvent(r, ev("UserPromptSubmit", "s2"), {});
  assert.equal(trustedStatus("busy", r), "busy");
  r = applyEvent(r, ev("Stop", "s2"), {});
  assert.equal(trustedStatus("busy", r), "busy"); // past the clear: the file is trusted again
  const fresh = [ev("SessionStart", "s3", { source: "startup" })].reduce((rec, e) => applyEvent(rec, e, {}), initialRecord());
  assert.equal(trustedStatus("busy", fresh), "busy"); // not a clear
});

test("a session file with no tmux field: ps names its pid, and the registry's pane comes from the tmux list", () => {
  const { sessionsByKey, pidsFromPanePids } = require("../src/lib/sessions");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-nofield-"));
  const id = (n) => `8dc181c2-c266-41ea-9115-fafbeb8fac2${n}`;
  const put = (pid, o) => fs.writeFileSync(path.join(dir, `${pid}.json`), JSON.stringify({ pid, kind: "interactive", sessionId: id(pid % 10), cwd: "/x", ...o }));
  put(201, { startedAt: 10, name: "Keeper" });               // the agent: no tmux field
  put(202, { startedAt: 20, kind: "print" });                // a headless run it started
  put(203, { startedAt: 30 });                               // a second interactive one in the pane: later, not the agent
  put(204, { startedAt: 1, tmux: "cc:@0.%0" });              // names a pane: never taken here
  put(205, { startedAt: 1 });                                // its process is gone
  const ps = "  201 900\n  202 900\n 203 900\n 204 900\n 205 900\n 300 901\n";
  assert.deepEqual([...pidsFromPanePids(dir, new Map([[900, "keeper"], [901, "web"]]), ps, (p) => p !== 205)], [[201, "keeper"]]);
  put(900, { startedAt: 5 });                                // the pane's own process is Claude Code
  assert.deepEqual([...pidsFromPanePids(dir, new Map([[900, "keeper"]]), ps, () => true)], [[205, "keeper"]], "the first started");
  assert.deepEqual([...pidsFromPanePids(dir, new Map(), ps)], []);
  const byKey = sessionsByKey(new Map([[201, "keeper"], [202, "keeper"], [203, "keeper"], [204, "A"]]), dir, new Map([["keeper", "%3"], ["A", "%9"]]));
  assert.equal(byKey.get("keeper").pid, 201, "the interactive file that started first");
  assert.equal(byKey.get("keeper").pane, "%3", "no field: the tmux list's pane");
  assert.equal(byKey.get("A").pane, "%0", "the file's own field wins");
  assert.equal(sessionsByKey(new Map([[201, "keeper"]]), dir).get("keeper").pane, null);
});
