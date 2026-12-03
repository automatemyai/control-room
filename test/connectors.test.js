"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../src/lib/connectors");

// Lines in the measured shape (lane D's process 2026-11-13T14-27-04-442Z, 2.1.322).
const CWD = "/Users/jane/Developer/Work/Acme Maintenance V2";
const L = (kind, msg, ts, sid = "s-d") => JSON.stringify({ [kind]: msg, timestamp: ts, sessionId: sid, cwd: CWD });
const OK = (ts, sid) => L("debug", "Successfully connected (transport: claudeai-proxy) in 637ms", ts, sid);
const FAIL = (ts, sid) => [
  L("debug", 'Connection failed after 30009ms, 30009ms of it awake (CONNECT_TIMEOUT): MCP server "claude.ai Supabase" connection timed out after 30000ms', ts, sid),
  L("error", 'Connection failed (CONNECT_TIMEOUT): MCP server "claude.ai Supabase" connection timed out after 30000ms', ts, sid),
].join("\n");
const RETRY = (n, ts, sid) => L("debug", `Transient CONNECT_TIMEOUT on initial connect — retry ${n}/3 in 1000ms`, ts, sid);
const START = (ts, sid) => L("debug", "Starting connection with timeout of 30000ms", ts, sid);
const join = (...xs) => xs.join("\n") + "\n";

test("slugs: cwd and server names compare with non-alphanumerics as '-'", () => {
  assert.equal(C.cwdSlug(CWD), "-Users-jane-Developer-Work-Acme-Maintenance-V2");
  assert.equal(C.nameKey("claude.ai Claude Data"), "claude-ai-Claude-Data");
  assert.equal(C.displayName("claude-ai-Claude-Data"), "Claude Data");
  assert.equal(C.displayName("claude-artifacts"), "claude-artifacts");
});

test("serverState: the last connect line decides", () => {
  assert.deepEqual(C.serverState(join(START("2026-11-13T14:28:42.509Z"))), { state: null, code: null, at: null });
  assert.equal(C.serverState(join(OK("2026-11-13T14:28:42Z"))).state, "up");
  const tryingNow = C.serverState(join(FAIL("2026-11-13T14:29:12.432Z"), RETRY(1, "2026-11-13T14:29:12.433Z")));
  assert.equal(tryingNow.state, "trying"); assert.equal(tryingNow.code, "CONNECT_TIMEOUT");
  const down = C.serverState(join(FAIL("2026-11-13T14:29:12Z"), RETRY(3, "2026-11-13T14:30:18Z"), FAIL("2026-11-13T14:30:49.476Z")));
  assert.deepEqual(down, { state: "down", code: "CONNECT_TIMEOUT", at: Date.parse("2026-11-13T14:30:49.476Z") });
  // A reconnect later in the SAME file flips it back up.
  assert.equal(C.serverState(join(FAIL("2026-11-13T14:30:49Z"), OK("2026-11-13T16:40:00Z"))).state, "up");
  // The debug "Connection failed after …" line alone is not the decider; a half-written last line is skipped.
  assert.deepEqual(C.serverState(join(OK("2026-11-13T14:00:00Z")) + '{"debug":"Conn'), C.serverState(join(OK("2026-11-13T14:00:00Z"))));
});

test("serverState: the 404 shape (claude-artifacts) reads down with its code", () => {
  const t = join(L("error", "Connection failed (404): Error POSTing to endpoint: not found\n", "2026-11-13T14:27:05.078Z"));
  assert.equal(C.serverState(t).code, "404");
});

test("laneConnectors: newest process holding the session; down + once-connected = missing; never-connected is not", () => {
  const old = "2026-11-12T10-00-00-000Z", cur = "2026-11-13T14-27-04-442Z", other = "2026-11-13T15-00-00-000Z";
  const files = [
    { server: "claude-ai-Supabase", iso: old, text: join(OK("2026-11-12T10:00:01Z", "s-d")) },
    { server: "claude-ai-Supabase", iso: cur, text: join(FAIL("2026-11-13T14:30:49Z", "s-d")) },
    { server: "claude-ai-Dropbox", iso: old, text: join(OK("2026-11-12T10:00:01Z", "s-x")) },
    { server: "claude-ai-Dropbox", iso: cur, text: join(FAIL("2026-11-13T14:30:50Z", "s-d")) },
    { server: "claude-artifacts", iso: cur, text: join(L("error", "Connection failed (404): not found", "2026-11-13T14:27:05Z", "s-d")) },
    { server: "claude-ai-Vercel", iso: cur, text: join(START("2026-11-13T14:28:00Z", "s-d"), FAIL("2026-11-13T14:29:00Z", "s-d"), RETRY(2, "2026-11-13T14:29:01Z", "s-d")) },
    // Another lane's newer process in the same cwd is not D's.
    { server: "claude-ai-Supabase", iso: other, text: join(OK("2026-11-13T15:00:01Z", "s-e")) },
  ];
  const r = C.laneConnectors(files, "s-d");
  assert.equal(r.iso, cur);
  assert.deepEqual(r.servers.map((s) => [s.name, s.state, s.baseline]),
    [["claude-artifacts", "down", false], ["Dropbox", "down", true], ["Supabase", "down", true], ["Vercel", "trying", false]]);
  assert.deepEqual(r.missing, ["claude-ai-Dropbox", "claude-ai-Supabase"]);
  assert.equal(C.missingText("D", r), "D came up without Dropbox, Supabase.");
  // Main's cached baseline wins over the files given.
  assert.deepEqual(C.laneConnectors(files, "s-d", new Set(["claude-ai-Supabase"])).missing, ["claude-ai-Supabase"]);
  // After a reconnect the card's reason is gone.
  files[1].text += join(OK("2026-11-13T16:40:00Z", "s-d")); files[3].text += join(OK("2026-11-13T16:40:30Z", "s-d"));
  assert.equal(C.missingText("D", C.laneConnectors(files, "s-d")), "");
});

test("laneConnectors: a /clear keeps the file — the new sessionId still finds the process", () => {
  const cur = "2026-11-13T14-27-04-442Z";
  const files = [{ server: "claude-ai-Supabase", iso: cur, text: join(OK("2026-11-13T14:28:00Z", "s-old"), START("2026-11-13T16:00:00Z", "s-new")) }];
  assert.equal(C.laneConnectors(files, "s-new").iso, cur);
});

test("laneConnectors: no file holds the session → no claim", () => {
  assert.equal(C.laneConnectors([{ server: "claude-ai-Supabase", iso: "x", text: join(OK("2026-11-13T14:00:00Z", "s-a")) }], "s-z"), null);
  assert.equal(C.laneConnectors([], "s-z"), null);
  assert.equal(C.laneConnectors([{ server: "a", iso: "x", text: "" }], ""), null);
});
