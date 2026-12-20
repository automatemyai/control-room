"use strict";
// Agents' messages across Macs (SPEC "Agents' messages across Macs"): the pure rules, the receiving Mac's inbox, the
// sending Mac's outbox, and two Control Rooms on 127.0.0.1 with the real command (hooks/cr-send.mjs) on a scratch socket.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const { execFile } = require("child_process");
const A = require("../lib-agentsend");
const L = require("../lib");
const { createAgentInbox, createAgentOutbox } = require("../agentsend");
const { createLink } = require("../main");

const CLI = path.join(__dirname, "..", "..", "..", "..", "hooks", "cr-send.mjs");
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "cr-as-")); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
const ROSTER = [{ key: "hymnal", name: "Hymnal", letter: "H" }, { key: "web", name: "Church Website", letter: "W" }, { key: "notes", name: "Notes" }];

// ---------- the pure rules ----------

test("lib: a message is [to, from, text]; text is plain, not blank, at most 8,000 characters", () => {
  assert.deepEqual(A.agentArgs([" H ", "W", "hi"]), ["H", "W", "hi"]);
  assert.deepEqual(A.agentArgs(["H", "W", "two\nlines\tand a tab"]), ["H", "W", "two\nlines\tand a tab"]);
  for (const bad of [null, ["H", "W"], ["H", "W", "hi", "x"], ["H", "W", "  "], ["H", "W", "a\x1bb"], ["H", "W", "x".repeat(A.MAX_CHARS + 1)],
    ["", "W", "hi"], ["H\n", "W", "hi"], ["H", "W]", "hi"], ["H", "[W", "hi"], ["H", "a@b", "hi"], ["H", "", "hi"], ["H", 7, "hi"]]) assert.equal(A.agentArgs(bad), null, JSON.stringify(bad).slice(0, 60));
  assert.ok(A.agentArgs(["H", "W", "x".repeat(A.MAX_CHARS)]));
});

test("lib: an address is <agent>@<Mac>, split at the last @", () => {
  assert.deepEqual(A.splitAddress("H@Desk"), { agent: "H", mac: "Desk" });
  assert.deepEqual(A.splitAddress(" Church Website @ Desk "), { agent: "Church Website", mac: "Desk" });
  for (const bad of ["H", "@Desk", "H@", "", null, "H@De\nsk"]) assert.equal(A.splitAddress(bad), null, String(bad));
});

test("lib: the typed line opens with the tag, and only a line that opens with it is read as one", () => {
  const line = A.tagLine("W", "Laptop", "Please rebase.");
  assert.equal(line, "[Control Room · from W on Laptop: Message]\nPlease rebase.");
  assert.equal(A.tagLine("W", "Mac:2", "x"), "[From W on Mac:2] x", "a name the label cannot carry keeps the old line");
  assert.deepEqual(A.tagOf("[From W on Laptop] old"), { from: "W", mac: "Laptop" });
  assert.deepEqual(A.tagOf(line), { from: "W", mac: "Laptop" });
  for (const no of ["Please [From W on Laptop] rebase", " [From W on Laptop] x", "[From W on Laptop]x", "[From W] x", "[From W on\nLaptop] x", ""]) assert.equal(A.tagOf(no), null, no);
  assert.equal(A.lineMark(line), `${Buffer.byteLength(line)} bytes, sha256 ${sha(line)}`);
  assert.ok(!A.lineMark(line).includes("rebase"), "a log never holds the words");
});

test("lib: a word names an agent by key, else letter, else whole name; two hits are refused by key", () => {
  assert.deepEqual(A.resolveTo("hymnal", ROSTER, "Desk"), { key: "hymnal" });
  assert.deepEqual(A.resolveTo("h", ROSTER, "Desk"), { key: "hymnal" });
  assert.deepEqual(A.resolveTo("church website", ROSTER, "Desk"), { key: "web" });
  assert.equal(A.resolveTo("church", ROSTER, "Desk").error, 'No agent on Desk is called "church".');
  const two = A.resolveTo("Twin", [{ key: "a", name: "Twin" }, { key: "b", name: "twin" }], "Desk");
  assert.equal(two.error, '"Twin" names 2 agents on Desk. Use one\'s key: a, b.');
  assert.equal(A.labelOf(ROSTER[0]), "H");
  assert.equal(A.labelOf(ROSTER[2]), "Notes");
  assert.equal(A.labelOf({ key: "k1", name: "C: Mail" }), "k1", "a name the tag can't carry falls back to the key");
  assert.equal(A.labelOf(null), "");
});

test("lib: a linked Mac's row for the agent list: busy or idle while it is online, names only once it is offline", () => {
  const snap = { roster: [...ROSTER, { key: "off", name: "Off" }], muted: {}, settings: { secret: 1 },
    agents: { hymnal: { running: true, status: "working" }, web: { running: true, status: "read" }, notes: { running: true, status: "needs" }, off: { running: false, status: "read" } } };
  const on = A.macRow({ name: "Desk", host: "desk.example.ts.net", online: true, lastSeen: 5, update: false, gone: false, quiet: 1 }, snap);
  assert.deepEqual(on, { name: "Desk", online: true, lastSeen: 5, update: false, updateReady: false, gone: false, agents: [
    { key: "hymnal", letter: "H", name: "Hymnal", running: true, status: "busy" }, { key: "web", letter: "W", name: "Church Website", running: true, status: "idle" },
    { key: "notes", letter: null, name: "Notes", running: true, status: "busy" }, { key: "off", letter: null, name: "Off", running: false, status: null }] });
  assert.equal(A.macRow({ name: "Desk", online: true }, { ...snap, agents: { web: { running: true, status: "read", limit: { model: "x" } } } }).agents[1].status, "busy", "stopped at a limit takes no message");
  const off = A.macRow({ name: "Desk", online: false, lastSeen: 5, update: true, gone: false }, snap);
  assert.deepEqual(off.agents.map((a) => [a.key, a.running, a.status]), [["hymnal", null, null], ["web", null, null], ["notes", null, null], ["off", null, null]]);
  assert.equal(off.update, true);
  assert.deepEqual(A.macRow({ name: "Desk", online: true }, null), { name: "Desk", online: true, lastSeen: null, update: false, updateReady: false, gone: false, agents: [] }, "no snapshot yet");
  assert.deepEqual(A.matchTo("h", ROSTER).map((a) => a.key), ["hymnal"]);
  assert.deepEqual(A.matchTo("church", ROSTER), []);
});

test("lib: the sender is the first agent's process at or above the caller; none is nobody", () => {
  const procs = new Map([[900, { ppid: 800 }], [800, { ppid: 700 }], [700, { ppid: 1 }], [50, { ppid: 1 }], [60, { ppid: 61 }], [61, { ppid: 60 }]]);
  const owners = new Map([[700, "hymnal"], [800, "web"]]);
  assert.equal(A.senderOf(900, procs, owners), "web", "the nearest one");
  assert.equal(A.senderOf(700, procs, owners), "hymnal");
  assert.equal(A.senderOf(50, procs, owners), null);
  assert.equal(A.senderOf(60, procs, owners), null, "a loop ends");
  for (const bad of [0, 1, -4, 4.5, "900", null]) assert.equal(A.senderOf(bad, procs, owners), null, String(bad));
});

test("lib: the rate lets 20 a minute through for one pair, then refuses until the minute passes", () => {
  let t = 0;
  const rate = A.createRate({ now: () => t });
  for (let i = 0; i < A.RATE_MAX; i++) assert.equal(rate.take("a>b"), true);
  assert.equal(rate.take("a>b"), false);
  assert.equal(rate.take("a>c"), true, "another pair is its own count");
  t = A.RATE_MS;
  assert.equal(rate.take("a>b"), true);
});

// ---------- the receiving Mac ----------

function inbox(over = {}) {
  const logs = [], typed = [];
  const state = { running: true, status: "idle", blocked: "", fail: null, ...over };
  const take = createAgentInbox({ me: () => ({ name: "Desk" }), roster: () => ROSTER, isRunning: () => state.running, statusOf: () => state.status, blocked: () => state.blocked,
    type: async (key, line) => { if (state.fail) throw new Error(state.fail); typed.push([key, line]); }, sessionOf: () => "S1", paneOf: () => "%3", log: (m) => logs.push(m), ...(over.rate ? { rate: over.rate } : {}) });
  return { take, logs, typed, state };
}

test("inbox: an idle running agent gets the tagged line; the log names pane, session, size and hash, never the words", async () => {
  const b = inbox();
  assert.deepEqual(await b.take("Laptop", ["H", "W", "Please rebase."]), { ok: true });
  const line = "[Control Room · from W on Laptop: Message]\nPlease rebase.";
  assert.deepEqual(b.typed, [["hymnal", line]]);
  assert.deepEqual(b.logs, [`agent message from W on Laptop: delivered, ${Buffer.byteLength(line)} bytes, sha256 ${sha(line)}, session S1, pane %3, to hymnal`]);
});

test("inbox: no such agent, not running, held, busy, over the rate, not typed: each refused in words, nothing typed or queued", async () => {
  const none = inbox();
  assert.deepEqual(await none.take("Laptop", ["zed", "W", "hi"]), { ok: false, error: 'No agent on Desk is called "zed".' });
  assert.match(none.logs[0], /refused \(no such agent\), session unknown, pane unknown, to nobody$/);

  const off = inbox({ running: false });
  assert.deepEqual(await off.take("Laptop", ["H", "W", "hi"]), { ok: false, error: "H isn't running on Desk, so nothing was sent." });

  const held = inbox({ blocked: "it holds an open flush" });
  assert.deepEqual(await held.take("Laptop", ["H", "W", "hi"]), { ok: false, error: "H on Desk can't take a message now (it holds an open flush). Nothing was sent." });

  for (const status of ["busy", "needs", undefined]) {
    const busy = inbox({ status });
    assert.deepEqual(await busy.take("Laptop", ["H", "W", "hi"]), { ok: false, error: "H on Desk is waiting on its user's answer to a question, so nothing was sent. Try again once it is answered." }, String(status));
    assert.match(busy.logs[0], /refused \(asking\), session S1, pane %3, to hymnal$/);
    busy.state.status = "idle";
    assert.deepEqual(busy.typed, [], "going idle later types nothing");
  }

  const fast = inbox({ rate: A.createRate({ max: 1 }) });
  assert.equal((await fast.take("Laptop", ["H", "W", "one"])).ok, true);
  assert.deepEqual(await fast.take("Laptop", ["H", "W", "two"]), { ok: false, error: A.WORDS.rate });
  assert.equal((await fast.take("Laptop", ["H", "Notes", "another sender"])).ok, true);

  const stuck = inbox({ fail: "it is stopped at its Opus limit." });
  assert.deepEqual(await stuck.take("Laptop", ["H", "W", "hi"]), { ok: false, error: "H on Desk: it is stopped at its Opus limit." });
  assert.match(stuck.logs[0], /refused \(not typed\), \d+ bytes, sha256 [0-9a-f]{64}, session S1, pane %3, to hymnal$/);
  for (const b of [none, off, held, stuck]) assert.deepEqual(b.typed, []);
});

// ---------- the sending Mac ----------

function outbox(over = {}) {
  const logs = [], sent = [];
  const box = createAgentOutbox({ me: () => ({ name: "Laptop" }), peers: () => ["Desk"], roster: () => ROSTER, procs: async () => " 900 800 ttys001 node\n 800 1 ttys001 claude\n 50 1 ?? launchd\n",
    owners: () => new Map([[800, "web"]]), send: async (...a) => { sent.push(a); return over.answer || { ok: true }; }, log: (m) => logs.push(m), ...(over.rate ? { rate: over.rate } : {}) });
  return { box, logs, sent };
}

test("outbox: the sender comes from the caller's process; a command no agent ran is refused", async () => {
  const o = outbox();
  assert.deepEqual(await o.box.ask({ pid: 900, to: "h@desk", text: "Please rebase." }), { ok: true, out: "Delivered to h on Desk." });
  assert.deepEqual(o.sent, [["Desk", "h", "W", "Please rebase."]], "named W by its process, to the Mac's saved name");
  assert.deepEqual(o.logs, [`agent message from W to Desk: delivered, ${L.sendMark("Please rebase.")}, to h`]);
  for (const req of [{ pid: 50, to: "h@Desk", text: "x" }, { pid: 77777, to: "h@Desk", text: "x" }, { to: "h@Desk", text: "x", from: "W" }, null, "x"]) {
    assert.deepEqual(await o.box.ask(req), { ok: false, error: A.WORDS.notAgent });
  }
  assert.equal(o.sent.length, 1);
});

test("outbox: a bad address, this Mac, a Mac not linked, bad text and the rate are refused here; the other Mac's reason is passed on", async () => {
  const o = outbox({ rate: A.createRate({ max: 1 }) });
  assert.deepEqual(await o.box.ask({ pid: 900, to: "h", text: "x" }), { ok: false, error: A.WORDS.address });
  assert.deepEqual(await o.box.ask({ pid: 900, to: "h@laptop", text: "x" }), { ok: false, error: "h is on this Mac: use SendMessage (cr-agents resolve h names the session)." });
  assert.deepEqual(await o.box.ask({ pid: 900, to: "h@Church", text: "x" }), { ok: false, error: "No linked Mac is called Church." });
  assert.deepEqual(await o.box.ask({ pid: 900, to: "h@Desk", text: " " }), { ok: false, error: A.WORDS.text });
  assert.deepEqual(o.sent, []);
  assert.equal((await o.box.ask({ pid: 900, to: "h@Desk", text: "one" })).ok, true);
  assert.deepEqual(await o.box.ask({ pid: 900, to: "H@desk", text: "two" }), { ok: false, error: A.WORDS.rate });
  assert.equal(o.sent.length, 1);
  assert.match(o.logs.at(-1), /refused here \(rate\)/);

  const no = outbox({ answer: { ok: false, error: "H on Desk is busy." } });
  assert.deepEqual(await no.box.ask({ pid: 900, to: "h@Desk", text: "x" }), { ok: false, error: "H on Desk is busy." });
  assert.match(no.logs[0], /^agent message from W to Desk: refused, /);
  const lost = outbox({ answer: { ok: false, unsure: true, error: A.WORDS.unsure("Desk") } });
  assert.match((await lost.box.ask({ pid: 900, to: "h@Desk", text: "x" })).error, /may not have been delivered/);
  assert.match(lost.logs[0], /: no answer, /);
});

test("outbox: the list request answers this Mac's name and the linked Macs, for any caller, and sends nothing", async () => {
  const logs = [], sent = [], rows = [{ name: "Desk", online: true, lastSeen: 1, update: false, gone: false, agents: [] }];
  const box = createAgentOutbox({ me: () => ({ name: "Laptop" }), peers: () => ["Desk"], roster: () => ROSTER, procs: async () => "", owners: () => new Map(),
    send: async (...a) => { sent.push(a); return { ok: true }; }, macs: () => rows, log: (m) => logs.push(m) });
  assert.deepEqual(await box.ask({ list: true }), { ok: true, me: "Laptop", macs: rows });
  assert.deepEqual(await box.ask({ list: "yes", pid: 900, to: "h@Desk", text: "x" }), { ok: false, error: A.WORDS.notAgent }, "only list: true is the read");
  assert.deepEqual([sent, logs], [[], []]);
});

// ---------- two Control Rooms ----------

const IPS = { "desk.example.ts.net": "100.64.0.1", "laptop.example.ts.net": "100.64.0.2" };
const addressesOf = async (host) => (IPS[host] ? [IPS[host]] : null);
async function mac(t, name, host, ports, deps = {}) {
  const logs = [];
  const link = createLink({ dir: tmp(t), api: { snapshot: () => ({ roster: [], agents: {}, muted: {} }) }, macName: name, host, addressesOf, ...deps,
    fetch: (url, o = {}) => fetch(url, { ...o, headers: { ...(o.headers || {}), "X-Forwarded-For": IPS[host] } }),
    base: (p) => "http://127.0.0.1:" + ports[p.host], log: (m) => logs.push(m), beatMs: 40, retryMs: 40, refreshMs: 10, offlineMs: 200, callMs: 1000 });
  const server = http.createServer((req, res) => { if (!link.door(req, res)) { res.writeHead(404); res.end("core"); } });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  ports[host] = server.address().port;
  t.after(() => { link.stop(); server.close(); server.closeAllConnections(); });
  link.start();
  return { link, logs };
}
async function pair(t, deskDeps, laptopDeps) {
  const ports = {};
  const desk = await mac(t, "Desk", "desk.example.ts.net", ports, deskDeps);
  const laptop = await mac(t, "Laptop", "laptop.example.ts.net", ports, laptopDeps);
  assert.deepEqual(await laptop.link.pairWith("desk.example.ts.net", desk.link.openPairing().code), { ok: true, name: "Desk" });
  return { desk, laptop };
}
const agentsOf = (typed, state = { status: "idle" }) => ({ roster: () => ROSTER, isRunning: () => true, statusOf: () => state.status, paneOf: () => "%3", type: async (key, line) => { typed.push([key, line]); } });
const run = (sock, ...args) => new Promise((resolve) => execFile(process.execPath, [CLI, ...args], { env: { ...process.env, CR_SEND_SOCK: sock }, timeout: 20000 },
  (err, stdout, stderr) => resolve({ code: err ? (Number.isInteger(err.code) ? err.code : -1) : 0, out: stdout.trim(), err: stderr.trim() })));

test("a Mac that did not turn it on refuses by name and types nothing; it serves no socket either", async (t) => {
  const { desk, laptop } = await pair(t, {}, {});
  assert.deepEqual(await laptop.link.agentSend("Desk", "H", "W", "hi"), { ok: false, error: "Desk doesn't take agents' messages. Its user turns that on there (Settings › Devices)." });
  assert.equal(desk.link.serveAgentSends({ procs: async () => "", owners: () => new Map(), sockPath: path.join(tmp(t), "s.sock") }), null);
  assert.deepEqual(await laptop.link.agentSend("Church", "H", "W", "hi"), { ok: false, error: "No linked Mac is called Church." });
});

test("on both Macs: the command's message is typed on the other Mac, tagged with the sender this Mac found and this Mac's saved name", async (t) => {
  const typed = [], state = { status: "idle" };
  const { desk, laptop } = await pair(t, { agents: agentsOf(typed, state), sessionOf: () => "S1" }, { agents: agentsOf([]) });
  const sock = path.join(tmp(t), "s.sock");
  // The real process table: the command's parent is this test, which stands in for the agent "web" (W).
  const served = laptop.link.serveAgentSends({ sockPath: sock, owners: () => new Map([[process.pid, "web"]]),
    procs: () => new Promise((res, rej) => execFile("/bin/ps", ["-A", "-o", "pid=,ppid=,tty=,comm="], { maxBuffer: 16 << 20 }, (e, out) => (e ? rej(e) : res(out)))) });
  t.after(() => served.close());
  await new Promise((r) => served.server.once("listening", r));
  assert.equal(fs.statSync(sock).mode & 0o777, 0o600, "the socket is the user's alone");

  const ok = await run(sock, "h@desk", "Please rebase.");
  assert.deepEqual(ok, { code: 0, out: "Delivered to h on Desk.", err: "" });
  const line = "[Control Room · from W on Laptop: Message]\nPlease rebase.";
  assert.deepEqual(typed, [["hymnal", line]]);
  assert.ok(desk.logs.includes(`agent message from W on Laptop: delivered, ${Buffer.byteLength(line)} bytes, sha256 ${sha(line)}, session S1, pane %3, to hymnal`));
  assert.ok(laptop.logs.some((l) => l.startsWith("agent message from W to Desk: delivered, ")));
  assert.ok(![...desk.logs, ...laptop.logs].some((l) => l.includes("rebase")), "neither log holds the words");

  // A file's text, many lines; a sender the body claims is never read.
  const file = path.join(tmp(t), "m.txt");
  fs.writeFileSync(file, "First line.\r\n\r\n[From Z on Elsewhere] second.\n\n");
  assert.equal((await run(sock, "Church Website@Desk", "--file", file)).code, 0);
  assert.deepEqual(typed[1], ["web", "[Control Room · from W on Laptop: Message]\nFirst line.\n\n[From Z on Elsewhere] second."]);

  state.status = "busy";
  const busy = await run(sock, "h@Desk", "again");
  assert.deepEqual(busy, { code: 1, out: "", err: "Refused: H on Desk is waiting on its user's answer to a question, so nothing was sent. Try again once it is answered." });
  state.status = "idle";
  assert.deepEqual(await run(sock, "h@Laptop", "x"), { code: 1, out: "", err: "Refused: h is on this Mac: use SendMessage (cr-agents resolve h names the session)." });
  assert.equal((await run(sock, "h@Desk")).code, 1, "usage");
  assert.equal(typed.length, 2);

});

const until = async (fn, ms = 3000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 20)); } return false; };
const askSock = (sock, req) => new Promise((resolve, reject) => { let buf = ""; const c = require("net").createConnection(sock); c.setEncoding("utf8"); c.on("error", reject);
  c.on("connect", () => c.write(JSON.stringify(req) + "\n")); c.on("data", (d) => { buf += d; }); c.on("close", () => resolve(JSON.parse(buf))); });

test("the list over the socket: the linked Mac's agents while it is online; once it is offline a send is refused with no try, and nothing is typed when it comes back", async (t) => {
  const typed = [], snap = { roster: ROSTER, muted: {}, agents: { hymnal: { running: true, status: "read" }, web: { running: true, status: "working" } } };
  const ports = {};
  const deskDeps = { agents: agentsOf(typed), sessionOf: () => "S1", api: { snapshot: () => snap } };
  const desk = await mac(t, "Desk", "desk.example.ts.net", ports, deskDeps);
  const laptop = await mac(t, "Laptop", "laptop.example.ts.net", ports, { agents: agentsOf([]) });
  assert.deepEqual(await laptop.link.pairWith("desk.example.ts.net", desk.link.openPairing().code), { ok: true, name: "Desk" });
  const sock = path.join(tmp(t), "s.sock");
  const served = laptop.link.serveAgentSends({ sockPath: sock, owners: () => new Map([[process.pid, "web"]]),
    procs: () => new Promise((res, rej) => execFile("/bin/ps", ["-A", "-o", "pid=,ppid=,tty=,comm="], { maxBuffer: 16 << 20 }, (e, out) => (e ? rej(e) : res(out)))) });
  t.after(() => served.close());
  await new Promise((r) => served.server.once("listening", r));

  assert.ok(await until(async () => { const r = await askSock(sock, { list: true }); return r.macs[0] && r.macs[0].online && r.macs[0].agents.length === 3; }), "the linked Mac's agents are read");
  const live = await askSock(sock, { list: true });
  assert.equal(live.me, "Laptop");
  assert.deepEqual(live.macs.map((m) => [m.name, m.online, m.gone]), [["Desk", true, false]]);
  assert.deepEqual(live.macs[0].agents, [{ key: "hymnal", letter: "H", name: "Hymnal", running: true, status: "idle" }, { key: "web", letter: "W", name: "Church Website", running: true, status: "busy" },
    { key: "notes", letter: null, name: "Notes", running: false, status: null }]);
  assert.ok(!JSON.stringify(live).includes("example.ts.net") && !/[A-Za-z0-9_-]{43}/.test(JSON.stringify(live)), "never an address or a key");

  // The desk goes quiet: at its address now is a door that takes a request and never answers (a Mac asleep).
  desk.link.stop();
  const held = [];
  const stall = http.createServer((req) => { held.push(req.url); });
  await new Promise((r) => stall.listen(0, "127.0.0.1", r));
  t.after(() => { stall.close(); stall.closeAllConnections(); });
  ports["desk.example.ts.net"] = stall.address().port;
  assert.ok(await until(async () => (await askSock(sock, { list: true })).macs[0].online === false), "no beat: offline");
  const off = await askSock(sock, { list: true });
  assert.deepEqual(off.macs[0].agents.map((a) => [a.key, a.running, a.status]), [["hymnal", null, null], ["web", null, null], ["notes", null, null]], "an offline Mac's states are not claimed");
  assert.ok(Number.isFinite(off.macs[0].lastSeen));
  const r = await run(sock, "h@Desk", "Do it now.");
  assert.deepEqual(r, { code: 1, out: "", err: "Refused: Not sent: Desk is offline." });
  assert.ok(!held.some((u) => u.includes("agentSend")), "known offline: the message never left this Mac");
  assert.deepEqual(typed, [], "nothing typed");
});

test("the switch is read each time: off, the door refuses by name and the socket says off here; on again, the same message is typed", async (t) => {
  const typed = [], flag = { desk: true, laptop: true }, saved = [];
  const { desk, laptop } = await pair(t, { agents: { ...agentsOf(typed), on: () => flag.desk, setOn: (v) => { saved.push(v); flag.desk = v; return { ok: true }; } }, sessionOf: () => "S1" },
    { agents: { ...agentsOf([]), on: () => flag.laptop } });
  const sock = path.join(tmp(t), "s.sock");
  const served = laptop.link.serveAgentSends({ sockPath: sock, owners: () => new Map([[process.pid, "web"]]), procs: () => new Promise((res, rej) => execFile("/bin/ps", ["-A", "-o", "pid=,ppid=,tty=,comm="], { maxBuffer: 16 << 20 }, (e, out) => (e ? rej(e) : res(out)))) });
  t.after(() => served.close());
  await new Promise((r) => served.server.once("listening", r));
  assert.deepEqual([desk.link.snapshotView().agentSends, laptop.link.snapshotView().agentSends], [true, true]);
  // The user flips it off at the desk: saved, logged, and the very next message is refused there by name.
  assert.deepEqual(desk.link.setAgentSends(false), { ok: true });
  assert.deepEqual(saved, [false]);
  assert.equal(desk.link.snapshotView().agentSends, false);
  assert.ok(desk.logs.includes("agents' messages: turned off in Settings"));
  assert.deepEqual(await laptop.link.agentSend("Desk", "H", "W", "hi"), { ok: false, error: "Desk doesn't take agents' messages. Its user turns that on there (Settings › Devices)." });
  assert.deepEqual(typed, []);
  assert.deepEqual(desk.link.setAgentSends("yes"), { ok: false, error: "That can't be changed here." });
  // A Mac with no window: the same save from its menu bar checkbox, logged as such.
  assert.deepEqual(desk.link.setAgentSends(false, "from the menu bar"), { ok: true });
  assert.ok(desk.logs.includes("agents' messages: turned off from the menu bar"));
  assert.deepEqual(laptop.link.setAgentSends(false), { ok: false, error: "That can't be changed here." }, "no way to save: refused");
  // Off on the sending Mac: its own command is told so by the app (exit 1, not "did not answer"), and nothing leaves.
  flag.desk = true; flag.laptop = false;
  const r = await run(sock, "h@Desk", "x");
  assert.equal(r.code, 1);
  assert.equal(r.err, "Refused: Agents' messages to other Macs are off on this Mac. Its user turns that on (Settings › Devices).");
  assert.deepEqual(typed, []);
  // On again, no restart: delivered.
  flag.laptop = true;
  assert.equal((await run(sock, "h@Desk", "x")).code, 0);
  assert.equal(typed.length, 1);
  assert.equal(JSON.stringify(desk.link.snapshotView()).includes("setOn"), false);
});

test("the command says so when Control Room serves no socket", async (t) => {
  const r = await run(path.join(tmp(t), "none.sock"), "h@Desk", "x");
  assert.equal(r.code, 2);
  assert.match(r.err, /^Control Room did not answer, so nothing was sent\./);
});

// His 2026-12-20 11:34 AM CST: an agent on another Mac is messaged "just like same device agents, no block": a working
// agent takes it mid-turn. Only a question or permission card waiting on the user refuses it (typed text could answer it).
test("lib: a working or idle agent takes a message; one waiting on the user's answer does not", () => {
  const { takesMessage } = require("../lib-agentsend");
  assert.equal(takesMessage("idle", "read"), true);
  assert.equal(takesMessage("shell", "read"), true);
  assert.equal(takesMessage("shell", undefined), true);
  assert.equal(takesMessage("busy", "read"), true);
  assert.equal(takesMessage("busy", "working"), true);
  assert.equal(takesMessage(null, "read"), true);
  assert.equal(takesMessage("waiting", "needs"), false);
  assert.equal(takesMessage("idle", "needs"), false);
});
