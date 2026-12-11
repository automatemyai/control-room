"use strict";
// Pairing without a window (SPEC "Device-only mode"): a Mac running device-only has no Settings › Devices, so the
// user opens its pairing code with one command in that Mac's own Terminal (pair-cli.js). This is the socket that
// command talks to: ~/.control-room/link-pair.sock (0600), served only in device-only mode.
// One JSON line in: { pid }. The caller is looked up in the process list (lib-terminal.js terminalCaller): a command
// in a Terminal window on this Mac, never an agent's shell, tmux or ssh.
// 🚨 The code never crosses the socket. Main writes it straight to the caller's terminal device, so a pipe, a file
// or an agent capturing the command's output gets nothing. Never logged.
// Lines out: { ok: true, name, expiresAt } once the code is on the terminal, then one of { linked: "<Mac>" } or
// { closed: true } (2 minutes passed, or 5 wrong codes); or { ok: false, error } and the end.
// The command ending (Ctrl-C, its window closed) closes the pairing at once. One at a time: a second command ends the first.
// deps: { pairing (door.js createPairing), store (store.js), me() → { name, host }, procs() → Promise<ps text>,
//         agentPids() → Set, writeTty?(tty, text), uid?, timers?, now?, log? }

const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const T = require("./lib-terminal");

const SOCKET = path.join(os.homedir(), ".control-room", "link-pair.sock");
const MAX_LINE = 100;
const WATCH_MS = 500;
const SETTLE_MS = 3000; // a right code closes the window before the new Mac is saved: wait this long for it

// The user's own terminal device, and nothing else: /dev/ttysNNN, a character device their account owns.
function writeTerminal(tty, text, uid = process.getuid()) {
  if (!/^ttys\d{1,5}$/.test(tty)) throw new Error("not a terminal");
  const dev = "/dev/" + tty;
  const st = fs.lstatSync(dev);
  if (!st.isCharacterDevice() || st.uid !== uid) throw new Error("not the user's terminal");
  const fd = fs.openSync(dev, fs.constants.O_WRONLY | fs.constants.O_NOCTTY | fs.constants.O_NONBLOCK);
  try { fs.writeSync(fd, text); } finally { fs.closeSync(fd); }
}

function createPairDoor({ pairing, store, me, procs, agentPids, writeTty = writeTerminal, timers = globalThis, now = Date.now,
  log = (m) => console.log("link: " + m) }) {
  let cur = null; // { c, watch }

  function end(s, line) {
    if (cur === s) { cur = null; pairing.close(); }
    timers.clearInterval(s.watch);
    try { s.c.end(line ? JSON.stringify(line) + "\n" : undefined); } catch { /* gone */ }
  }

  async function open(c, pid) {
    const mine = me();
    let who;
    try { who = T.terminalCaller(pid, T.parsePs(await procs()), agentPids(), mine.name); }
    catch { who = { error: "Couldn't read this Mac's processes. Try again." }; }
    if (who.error) { log("refused a pairing command"); c.end(JSON.stringify({ ok: false, error: who.error }) + "\n"); return; }
    if (c.destroyed) return;
    if (cur) end(cur, { closed: true });
    const before = new Set(store.peers().map((p) => p.name));
    const { code, expiresAt } = pairing.open();
    try { writeTty(who.tty, T.codeLines(code, mine.host)); }
    catch { pairing.close(); c.end(JSON.stringify({ ok: false, error: "Couldn't write to this terminal." }) + "\n"); return; }
    const s = { c, watch: null };
    let shutAt = null;
    s.watch = timers.setInterval(() => {
      const added = store.peers().find((p) => !before.has(p.name));
      if (added) { end(s, { linked: added.name }); return; }
      if (pairing.isOpen()) return;
      if (shutAt === null) shutAt = now();
      else if (now() - shutAt >= SETTLE_MS) end(s, { closed: true });
    }, WATCH_MS);
    if (s.watch && s.watch.unref) s.watch.unref();
    cur = s;
    c.on("close", () => end(s, null));
    c.write(JSON.stringify({ ok: true, name: mine.name, expiresAt }) + "\n");
    log("pairing opened from a terminal");
  }

  function onConnection(c) {
    let buf = "", asked = false;
    c.setEncoding("utf8");
    c.on("error", () => {});
    const quiet = timers.setTimeout(() => { if (!asked) c.destroy(); }, 2000);
    c.on("close", () => timers.clearTimeout(quiet));
    c.on("data", (chunk) => {
      if (asked) return;
      buf += chunk;
      const nl = buf.indexOf("\n");
      if (nl < 0) { if (buf.length > MAX_LINE) c.destroy(); return; }
      asked = true;
      let msg = null;
      try { msg = JSON.parse(buf.slice(0, nl)); } catch { msg = null; }
      if (!msg || typeof msg !== "object" || !Number.isInteger(msg.pid)) { c.destroy(); return; }
      open(c, msg.pid).catch(() => c.destroy());
    });
  }

  function serve(sockPath = SOCKET) {
    fs.mkdirSync(path.dirname(sockPath), { recursive: true, mode: 0o700 });
    try { if (fs.lstatSync(sockPath).isSocket()) fs.unlinkSync(sockPath); } catch { /* none */ }
    const server = net.createServer(onConnection);
    server.on("error", (e) => log(`the pairing command's socket failed (${(e && e.code) || "error"})`));
    const old = process.umask(0o177); // born 0600
    try { server.listen(sockPath); } finally { process.umask(old); }
    server.on("listening", () => { try { fs.chmodSync(sockPath, 0o600); } catch { /* listen failed */ } });
    return { server, close: () => { if (cur) end(cur, { closed: true }); server.close(); try { fs.unlinkSync(sockPath); } catch { /* gone */ } } };
  }

  return { serve, onConnection, active: () => !!cur };
}

module.exports = { createPairDoor, writeTerminal, SOCKET, SETTLE_MS, WATCH_MS };
