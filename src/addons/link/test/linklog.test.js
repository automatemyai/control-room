"use strict";
// The link add-on's log file (SPEC "Linked Control Rooms" › The link log): one dated line per event, private to the
// user, restarted when large, and a refused request really lands in it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { createLinkLog, LINE_MAX } = require("../linklog");
const { createLink } = require("../main");

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "cr-linklog-")); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test("a line is dated on the Mac's clock, one per event, in a file only the user can read", (t) => {
  const file = path.join(tmp(t), "link.log"), said = [];
  const log = createLinkLog(file, { now: () => Date.UTC(2026, 11, 11, 22, 5, 0), echo: (m) => said.push(m) });
  log("a Mac was linked");
  log("refused a request for Laptop from 100.64.0.9");
  const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^12\/11\/2026, 4:05:00 PM Central {2}a Mac was linked$/);
  assert.match(lines[1], / {2}refused a request for Laptop from 100\.64\.0\.9$/);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(said, ["a Mac was linked", "refused a request for Laptop from 100.64.0.9"]);
});

test("a name with a newline cannot forge a second entry, and a long line is cut", (t) => {
  const file = path.join(tmp(t), "link.log");
  const log = createLinkLog(file, { echo: () => {} });
  log("refused a request for Lap\ntop\r\n12/11/2026 a Mac was linked from x");
  log("x".repeat(5000));
  log("");
  const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  assert.equal(lines.length, 2);
  assert.match(lines[0], / {2}refused a request for Lap top 12\/11\/2026 a Mac was linked from x$/);
  assert.equal(lines[1].split("  ")[1].length, LINE_MAX);
});

test("past its size the file starts again and the old one is kept once", (t) => {
  const file = path.join(tmp(t), "link.log");
  const log = createLinkLog(file, { max: 200, echo: () => {} });
  for (let i = 0; i < 12; i++) log("line " + i);
  assert.ok(fs.existsSync(file + ".1"));
  assert.ok(fs.statSync(file).size <= 200 + 80);
  assert.match(fs.readFileSync(file, "utf8") + fs.readFileSync(file + ".1", "utf8"), /line 11/);
  assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ["link.log", "link.log.1"]);
});

test("a log that cannot be written never throws, and no file means the console only", (t) => {
  const said = [];
  createLinkLog(path.join(tmp(t), "no", "such", "folder", "link.log"), { echo: (m) => said.push(m) })("still said");
  createLinkLog(null, { echo: (m) => said.push(m) })("console only");
  assert.deepEqual(said, ["still said", "console only"]);
});

test("the add-on writes its own events there: a request from the wrong address is on the record", async (t) => {
  const dir = tmp(t), file = path.join(dir, "link.log");
  const link = createLink({ dir, api: {}, macName: "Desk", host: "desk.example.ts.net", logFile: file,
    addressesOf: async (host) => (host === "laptop.example.ts.net" ? ["100.64.0.2"] : null) });
  const server = http.createServer((req, res) => { if (!link.door(req, res)) { res.writeHead(404); res.end(); } });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { link.stop(); server.close(); server.closeAllConnections(); });
  const { code } = link.openPairing();
  const res = await fetch(`http://127.0.0.1:${server.address().port}/link/pair`, { method: "POST",
    headers: { "Content-Type": "application/json", "X-CR-Link": "1", "X-Forwarded-For": "100.64.0.9" },
    body: JSON.stringify({ code, name: "Laptop", host: "laptop.example.ts.net" }) });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, "Not from laptop.example.ts.net's address.");
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, / {2}refused a request for laptop\.example\.ts\.net from 100\.64\.0\.9\n$/);
  assert.ok(!text.includes(code), "never the code");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});
