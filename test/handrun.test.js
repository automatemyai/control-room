"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const net = require("net");
const path = require("path");
const { execFile } = require("child_process");
const { createHandRun, TTL_MS, OPEN_WAIT_MS } = require("../src/main/handrun");
const { WRAPPER, windowArgs, Runner } = require("../src/main/runner");

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

test("a token redeems once; a stranger, a reuse or one past its time is refused with the reason", () => {
  let t = 1000;
  const h = createHandRun({ now: () => t });
  const tok = h.mint("abcd1234ef");
  assert.match(tok, /^[0-9a-f]{32}$/);
  assert.deepEqual(h.redeem(tok), { ok: true, runId: "abcd1234ef", mintedAt: 1000 });
  assert.deepEqual(h.redeem(tok), { ok: false, why: "used" });
  assert.deepEqual(h.redeem("0".repeat(32)), { ok: false, why: "unknown" });
  assert.deepEqual(h.redeem({}), { ok: false, why: "unknown" });
  const late = h.mint("abcd1234eg");
  t += TTL_MS + 1;
  assert.deepEqual(h.redeem(late), { ok: false, why: "expired" });
  assert.deepEqual(h.redeem(late), { ok: false, why: "used" });
});

test("the socket: one JSON line each way, born 0600; bad input gets no answer", async () => {
  const dir = tmp("crhr-"), sock = path.join(dir, "h.sock");
  const h = createHandRun();
  const s = h.serve(sock);
  await new Promise((r) => s.server.once("listening", r));
  assert.equal(fs.statSync(sock).mode & 0o777, 0o600);
  const ask = (line) => new Promise((res) => {
    let buf = "";
    const c = net.createConnection(sock, () => c.write(line));
    c.setEncoding("utf8");
    c.on("data", (d) => { buf += d; });
    c.on("close", () => res(buf));
    c.on("error", () => res(buf));
  });
  const tok = h.mint("abcd1234ef");
  assert.deepEqual(JSON.parse(await ask(JSON.stringify({ redeem: tok }) + "\n")), { ok: true, runId: "abcd1234ef", mintedAt: h.tokens.get(tok).mintedAt });
  assert.deepEqual(JSON.parse(await ask(JSON.stringify({ redeem: tok }) + "\n")), { ok: false, why: "used" });
  assert.equal(await ask("not json\n"), "");
  assert.equal(await ask("x".repeat(500)), "");
  await s.close();
  assert.equal(fs.existsSync(sock), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

// The real wrapper under zsh: the command's process reads the token on fd 3 (a pipe), once; the app's ends close when
// the wrapper touches .open; no pipe given, no fd 3. Async: the offer's cleanup runs on this event loop.
function wrap(args, dir) {
  return new Promise((res, rej) => {
    const c = execFile("/bin/zsh", ["-c", WRAPPER, "crrun-t", ...args], { cwd: dir }, (err, out) => (err ? rej(err) : res(String(out).trim())));
    c.stdin.end();
  });
}
// With nothing handed down, node's own startup takes fd 3 (an internal pipe that reads as ENXIO): never a token, so a
// host runner's hand-run check refuses.
const READER = `const fs=require("fs");let o;try{o=fs.fstatSync(3).isFIFO()?"true:"+fs.readFileSync(3,"utf8").trim():"notpipe"}catch(e){o="none:"+e.code}console.log(o)`;

test("the wrapper hands the command the token on fd 3 once, then the pipe is gone; without one, no fd 3", async () => {
  const dir = tmp("crhrw-"), sh = path.join(dir, "c.sh"), exit = path.join(dir, "c.exit"), go = path.join(dir, "c.go"), fifo = path.join(dir, "c.hand");
  fs.writeFileSync(path.join(dir, "r.js"), READER);
  fs.writeFileSync(sh, `cd / && ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(dir, "r.js"))}\n${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(dir, "r.js"))}\n`);
  fs.writeFileSync(go, "");
  const h = createHandRun();
  const tok = h.mint("abcd1234ef");
  const offer = h.offer(fifo, tok);
  assert.equal(fs.statSync(fifo).mode & 0o777, 0o600);
  const out = await wrap([sh, exit, go, "", "", "", "", fifo], dir);
  assert.deepEqual(out.split("\n"), [`true:${tok}`, "true:"], "first reader takes it, the next reads end of file");
  assert.equal(offer.opened, true);
  assert.equal(fs.existsSync(fifo), false);
  assert.equal(fs.existsSync(fifo + ".open"), false);
  assert.deepEqual(h.redeem(tok).ok, true);
  assert.doesNotMatch((await wrap([sh, exit, go, "", "", "", "", ""], dir)).split("\n")[0], /^true:[0-9a-f]{32}$/);
  fs.writeFileSync(fifo, "0".repeat(32)); // a plain file in its place is never opened
  assert.doesNotMatch((await wrap([sh, exit, go, "", "", "", "", fifo], dir)).split("\n")[0], /^true:[0-9a-f]{32}$/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a pipe nobody opens is closed and deleted after the wait, and its token dropped", () => {
  let t = 0;
  const ticks = [];
  const timers = { setInterval: (fn) => { ticks.push(fn); return 1; }, clearInterval: () => { ticks.length = 0; } };
  const dir = tmp("crhro-"), fifo = path.join(dir, "x.hand");
  const h = createHandRun({ now: () => t, timers });
  const tok = h.mint("abcd1234ef");
  const offer = h.offer(fifo, tok);
  ticks[0]();
  assert.equal(offer.done, false);
  t = OPEN_WAIT_MS + 1;
  ticks[0]();
  assert.equal(offer.done, true);
  assert.equal(fs.existsSync(fifo), false);
  assert.deepEqual(h.redeem(tok), { ok: false, why: "unknown" });
  fs.rmSync(dir, { recursive: true, force: true });
});

test("windowArgs: the pipe path is $8 only for a hand run", () => {
  assert.equal(windowArgs({ id: "abcd1234ef", cwd: "/x", dir: "/d", create: false }).at(-1), "");
  assert.equal(windowArgs({ id: "abcd1234ef", cwd: "/x", dir: "/d", create: false, hand: true }).at(-1), "/d/abcd1234ef.hand");
});

test("Runner: only a start marked hand mints and offers; a failed window drops the token", async () => {
  const dir = tmp("crhrr-"), calls = [];
  const minted = [], dropped = [], offered = [];
  const handRun = { mint: (id) => { minted.push(id); return "a".repeat(32); }, drop: (t) => dropped.push(t),
    offer: (f) => { offered.push(f); return { close: () => {} }; } };
  let failNew = false;
  const run = async (args) => { calls.push(args); if (args.includes("has-session")) throw new Error("no"); if (failNew && args.includes("new-session")) throw new Error("boom"); return ""; };
  const r = new Runner({ run, dir, handRun });
  await r.start({ key: "B", cwd: os.tmpdir(), command: "echo hi" });
  assert.deepEqual(minted, []);
  assert.equal(calls.find((a) => a.includes("new-session")).at(-1), "");
  await r.start({ key: "B", cwd: os.tmpdir(), command: "echo hi", hand: true });
  assert.equal(minted.length, 1);
  assert.match(calls.filter((a) => a.includes("new-session")).at(-1).at(-1), /\.hand$/);
  failNew = true;
  await assert.rejects(r.start({ key: "B", cwd: os.tmpdir(), command: "echo hi", hand: true }), /boom/);
  assert.deepEqual(dropped, ["a".repeat(32)]);
  fs.rmSync(dir, { recursive: true, force: true });
});
