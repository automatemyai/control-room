"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { ConnectorsWatch, isoMs } = require("../src/main/connectors");

const CWD = "/Users/x/Developer/Work/Acme Maintenance V2";
const SLUG = "-Users-x-Developer-Work-Acme-Maintenance-V2";
const L = (kind, msg, ts, sid) => JSON.stringify({ [kind]: msg, timestamp: ts, sessionId: sid, cwd: CWD }) + "\n";
const OK = (ts, sid) => L("debug", "Successfully connected (transport: claudeai-proxy) in 637ms", ts, sid);
const FAIL = (ts, sid) => L("error", 'Connection failed (CONNECT_TIMEOUT): MCP server "x" connection timed out after 30000ms', ts, sid);

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cr-conn-"));
  const put = (server, iso, text) => {
    const dir = path.join(root, SLUG, `mcp-logs-${server}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${iso}.jsonl`), text);
  };
  const add = (server, iso, text) => fs.appendFileSync(path.join(root, SLUG, `mcp-logs-${server}`, `${iso}.jsonl`), text);
  return { root, put, add };
}

const ISO_OLD = "2026-11-12T14-00-00-000Z", ISO_D = "2026-11-13T14-27-04-442Z", ISO_E = "2026-11-13T14-27-04-500Z";
const START = isoMs(ISO_D) - 1500;

function watch(root, sessions) {
  let changes = 0, now = 1e12;
  const w = new ConnectorsWatch({ root, sessions: () => sessions, onChange: () => { changes++; }, now: () => (now += 31000),
    fs: { readdir: fs.promises.readdir, stat: fs.promises.stat, readFile: fs.promises.readFile } });
  return { w, changes: () => changes };
}

test("isoMs reads the log name as process start", () => {
  assert.equal(isoMs(ISO_D), Date.parse("2026-11-13T14:27:04.442Z"));
  assert.ok(Number.isNaN(isoMs("junk")));
});

test("lane D's process: the down baseline servers are missing; a never-connected one and lane E's are not", async () => {
  const { root, put, add } = setup();
  put("claude-ai-Supabase", ISO_OLD, OK("2026-11-12T14:00:01Z", "old"));
  put("claude-ai-Supabase", ISO_D, FAIL("2026-11-13T14:30:49Z", "s-d"));
  put("claude-ai-Supabase", ISO_E, OK("2026-11-13T14:27:06Z", "s-e"));
  put("claude-artifacts", ISO_D, L("error", "Connection failed (404): not found", "2026-11-13T14:27:05Z", "s-d"));
  put("claude-ai-Dropbox", ISO_D, OK("2026-11-13T14:27:06Z", "s-d"));
  const sessions = [["d", { sessionId: "s-d", cwd: CWD, startedAt: START }], ["e", { sessionId: "s-e", cwd: CWD, startedAt: START }],
    ["g", { sessionId: "s-g", cwd: CWD, startedAt: START }]];
  const { w, changes } = watch(root, sessions);
  await w.poll(true);
  const d = w.of("d");
  assert.equal(d.iso, ISO_D);
  assert.deepEqual(d.missing, ["claude-ai-Supabase"]);
  assert.deepEqual(d.servers.map((s) => [s.server, s.state]).sort(), [["claude-ai-Dropbox", "up"], ["claude-ai-Supabase", "down"], ["claude-artifacts", "down"]]);
  assert.deepEqual(w.of("e").missing, []);
  assert.equal(w.of("g"), null); // no file holds its session: no claim
  assert.equal(changes(), 1);

  // The reconnect lands in the SAME file: the next poll reads it up and the missing list empties.
  add("claude-ai-Supabase", ISO_D, OK("2026-11-13T16:40:00Z", "s-d"));
  await w.poll();
  assert.deepEqual(w.of("d").missing, []);
  assert.equal(changes(), 2);
  await w.poll(); // nothing new: no push
  assert.equal(changes(), 2);
  fs.rmSync(root, { recursive: true, force: true });
});

test("a /clear (new sessionId, same process) finds the same file once its line lands; outside the start window is ignored", async () => {
  const { root, put, add } = setup();
  put("claude-ai-Vercel", ISO_D, FAIL("2026-11-13T14:30:49Z", "s-d"));
  put("claude-ai-Vercel", ISO_OLD, OK("2026-11-12T14:00:01Z", "s-new")); // an old process naming the sid: outside the window
  const sessions = [["d", { sessionId: "s-new", cwd: CWD, startedAt: START }]];
  const { w } = watch(root, sessions);
  await w.poll(true);
  assert.equal(w.of("d"), null);
  add("claude-ai-Vercel", ISO_D, L("debug", "session start", "2026-11-13T16:00:00Z", "s-new"));
  await w.poll(true);
  assert.equal(w.of("d").iso, ISO_D);
  assert.deepEqual(w.of("d").missing, ["claude-ai-Vercel"]); // the old process connected once: baseline
  fs.rmSync(root, { recursive: true, force: true });
});

test("fake (dev snapshot) and no logs folder: nothing read, no claim", async () => {
  const { w } = watch(path.join(os.tmpdir(), "cr-conn-none-" + process.pid), [["d", { sessionId: "s", cwd: CWD, startedAt: START }]]);
  await w.poll(true);
  assert.equal(w.of("d"), null);
});
