"use strict";
const { crHome } = require("../lib/home"); // the app's home folder (lib/home.js)
// Hand-run token: proof that a run is the user's own Run click (a project's runner may hold a step back unless it was —
// a host project's money-moving browser runner, 2026-12-08). A run's window exports the lane's session id, so to such a runner
// it looks like the agent's command; this token tells the two apart.
// - mint(): on the Run click only (run-actions.js start → runner `hand`), a one-time 32-hex token kept in this
//   process's memory, never in a file, the environment or the run's record.
// - offer(): the token goes to the run's window through a named pipe (mkfifo 0600 in the 0700 runs folder). This side
//   holds both ends open (non-blocking, so nothing here ever waits) with `<token>\n` in it; the wrapper (runner.js)
//   opens the pipe as fd 3 and touches `<pipe>.open`; then this side closes its ends and deletes the pipe, so the
//   reader gets the token once, then end of file. The command and everything it starts inherit fd 3; the first to read
//   it takes it. Not opened within OPEN_WAIT_MS: closed and deleted, the token dropped; the run sees no fd 3.
// - The socket ~/.control-room/hand-run.sock (0600): one JSON line each way. {"redeem":"<token>"} →
//   {"ok":true,"runId","mintedAt"} once; then, or for a stranger or a token past TTL_MS, {"ok":false,"why":
//   "unknown|used|expired"}. The runner redeems it as its first act.
// Same-user trust: a process running as this user could read the pipe or serve this socket. The token stops an
// agent's ordinary command from passing as the user's click, not a hostile program.

const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const SOCKET = path.join(crHome(os.homedir()), "hand-run.sock");
const TTL_MS = 5 * 60 * 1000;
const OPEN_WAIT_MS = 30 * 1000;
const TOKEN_RE = /^[0-9a-f]{32}$/;
const MAX_LINE = 200;

function createHandRun({ now = Date.now, timers = globalThis, mkfifo = (p) => execFileSync("/usr/bin/mkfifo", ["-m", "600", p]) } = {}) {
  const tokens = new Map(); // token -> { runId, mintedAt, used }
  const prune = () => { const t = now(); for (const [k, v] of tokens) if (t - v.mintedAt > TTL_MS * 2) tokens.delete(k); };

  function mint(runId) {
    prune();
    const token = crypto.randomBytes(16).toString("hex");
    tokens.set(token, { runId: String(runId), mintedAt: now(), used: false });
    return token;
  }
  const drop = (token) => tokens.delete(token);

  function redeem(token) {
    const t = typeof token === "string" && TOKEN_RE.test(token) ? tokens.get(token) : null;
    if (!t) return { ok: false, why: "unknown" };
    if (t.used) return { ok: false, why: "used" };
    if (now() - t.mintedAt > TTL_MS) { t.used = true; return { ok: false, why: "expired" }; }
    t.used = true;
    return { ok: true, runId: t.runId, mintedAt: t.mintedAt };
  }

  // The pipe made and filled before the window exists; cleanup when the wrapper has it open, or after OPEN_WAIT_MS.
  // Throws (nothing left behind) when the pipe can't be made: the caller starts the run without a token.
  function offer(fifo, token) {
    mkfifo(fifo);
    let r = null, w = null;
    try {
      r = fs.openSync(fifo, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
      w = fs.openSync(fifo, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
      fs.writeSync(w, token + "\n");
    } catch (e) {
      for (const fd of [w, r]) if (fd !== null) { try { fs.closeSync(fd); } catch { /* closed */ } }
      try { fs.unlinkSync(fifo); } catch { /* gone */ }
      throw e;
    }
    const flag = fifo + ".open", started = now();
    let done = false;
    const close = () => {
      if (done) return;
      done = true;
      timers.clearInterval(iv);
      for (const fd of [w, r]) { try { fs.closeSync(fd); } catch { /* closed */ } }
      for (const f of [fifo, flag]) { try { fs.unlinkSync(f); } catch { /* gone */ } }
      if (!opened) drop(token);
    };
    let opened = false;
    const iv = timers.setInterval(() => {
      if (fs.existsSync(flag)) { opened = true; close(); } else if (now() - started > OPEN_WAIT_MS) close();
    }, 50);
    return { close, get opened() { return opened; }, get done() { return done; } };
  }

  // One line in, one line out, then the connection ends. A line too long, bad JSON or 2 s of silence: closed, no answer.
  function serve(sockPath = SOCKET) {
    const dir = path.dirname(sockPath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { if (fs.lstatSync(sockPath).isSocket()) fs.unlinkSync(sockPath); } catch { /* none */ }
    const server = net.createServer((c) => {
      let buf = "";
      c.setEncoding("utf8");
      c.setTimeout(2000, () => c.destroy());
      c.on("error", () => {});
      c.on("data", (chunk) => {
        buf += chunk;
        const nl = buf.indexOf("\n");
        if (nl < 0) { if (buf.length > MAX_LINE) c.destroy(); return; }
        let msg = null;
        try { msg = JSON.parse(buf.slice(0, nl)); } catch { msg = null; }
        if (!msg || typeof msg !== "object") { c.destroy(); return; }
        c.end(JSON.stringify(redeem(msg.redeem)) + "\n");
      });
    });
    const old = process.umask(0o177); // the socket is born 0600
    try { server.listen(sockPath); } finally { process.umask(old); }
    server.on("listening", () => { try { fs.chmodSync(sockPath, 0o600); } catch { /* listen failed */ } });
    return { server, close: () => new Promise((res) => { server.close(() => res()); try { fs.unlinkSync(sockPath); } catch { /* gone */ } }) };
  }

  return { mint, drop, redeem, offer, serve, tokens };
}

module.exports = { createHandRun, SOCKET, TTL_MS, OPEN_WAIT_MS };
