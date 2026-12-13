"use strict";
// Device-only mode (SPEC "Device-only mode"): the pairing code asked for from the Mac's own Terminal. The caller's
// place in the process list decides (lib-terminal.js), the code goes to its terminal device and never over the
// socket (pairdoor.js), and the command prints only words (pair-cli.js). No Electron; a real socket in a scratch folder.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");
const T = require("../lib-terminal");
const { createPairDoor, writeTerminal } = require("../pairdoor");
const { createPairing } = require("../door");
const { createLink } = require("../main");
const CLI = require("../pair-cli");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(10); } return false; }
// A short folder: a unix socket's path may hold about 100 characters.
const tmp = (t) => { const d = fs.mkdtempSync("/tmp/crp-"); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

// A Mac's process list as ps prints it: a Terminal window (500), an agent in tmux (700s), an ssh session (800s).
const PS = `
    1     0 ??       /sbin/launchd
  400     1 ??       /System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal
  500   400 ttys001  login
  501   500 ttys001  -zsh
  510   501 ttys001  /Applications/Control Room.app/Contents/MacOS/Electron
  600     1 ??       tmux
  700   600 ttys005  -zsh
  701   700 ttys005  claude
  702   701 ttys005  /bin/zsh
  710   702 ttys005  /Applications/Control Room.app/Contents/MacOS/Electron
  720   701 ??       /bin/zsh
  721   720 ??       node
  750   600 ttys006  -zsh
  751   750 ttys006  node
  800     1 ??       /usr/sbin/sshd
  801   800 ??       sshd-session
  802   801 ttys007  -zsh
  810   802 ttys007  node
  900     1 ttys008  node
  950   400 ttys009  login
  951   950 ttys009  -zsh
  952   951 ttys009  2.1.44
  953   952 ttys009  node
`;
const procs = T.parsePs(PS);
const NONE = new Set();

test("the caller: a command in a Terminal window on this Mac is let in, with its own terminal", () => {
  assert.deepEqual(T.terminalCaller(510, procs, NONE, "Church Mac"), { tty: "ttys001" });
  assert.equal(procs.get(510).comm, "/Applications/Control Room.app/Contents/MacOS/Electron"); // a path with a space
  assert.equal(T.base("-zsh"), "zsh");
});

test("the caller: an agent's shell, tmux, ssh, a command with no terminal or no parents are each refused in words", () => {
  const no = (pid, agents = NONE) => T.terminalCaller(pid, procs, agents, "Church Mac").error;
  const here = "Run this in a Terminal window on Church Mac itself.";
  assert.equal(no(710), `An agent can't link a Mac. ${here}`);            // under claude, in a tmux pane
  assert.equal(no(721), here);                                             // an agent's command with no terminal
  assert.equal(no(751), `Not from tmux. ${here}`);                         // the user's own tmux window
  assert.equal(no(751, new Set([750])), `An agent can't link a Mac. ${here}`); // a pane main knows as an agent's
  assert.equal(no(810), `Not over ssh. ${here}`);
  assert.equal(no(900), here);                                             // cut loose from its parents: no login above it
  assert.equal(no(953), `An agent can't link a Mac. ${here}`);            // Claude Code named by its version, outside tmux
  assert.equal(no(510, new Set([510])), `An agent can't link a Mac. ${here}`);
  for (const pid of [0, 1, -5, 99999, 1.5, "510", null]) assert.equal(no(pid), here);
  const loop = T.parsePs("  5  6 ttys001 a\n  6  5 ttys001 b\n");
  assert.equal(T.terminalCaller(5, loop, NONE, "M").error, "Run this in a Terminal window on M itself."); // never spins
});

test("what the terminal is shown: the code in two groups and this Mac's address", () => {
  assert.equal(T.codeLines("123456", "church.example.ts.net"), "\r\n    Code      123 456\r\n    Address   church.example.ts.net\r\n\r\n");
});

test("the terminal device: only /dev/ttysNNN, a character device the user owns", () => {
  for (const bad of ["../etc/passwd", "ttys001/../x", "console", "", "ttysabc", "/dev/ttys001"]) assert.throws(() => writeTerminal(bad, "x"), /not a terminal/);
  assert.throws(() => writeTerminal("ttys99999", "x")); // none such
});

// A pair door on a real socket; `shown` is what reached the terminal, `lines` what crossed the socket.
function stand(t, { peers = [], pid = 510, agentPids = () => NONE, writeTty } = {}) {
  const dir = tmp(t), sock = path.join(dir, "p.sock"), shown = [];
  const pairing = createPairing();
  const store = { list: [...peers], peers() { return this.list; } };
  const pd = createPairDoor({ pairing, store, me: () => ({ name: "Church Mac", host: "church.example.ts.net" }), procs: async () => PS, agentPids,
    writeTty: writeTty || ((tty, text) => shown.push({ tty, text })), log: () => {} });
  const srv = pd.serve(sock);
  t.after(() => srv.close());
  const ask = (asPid = pid) => new Promise((resolve) => {
    const lines = [], c = net.createConnection(sock);
    c.setEncoding("utf8");
    let buf = "";
    c.on("connect", () => { c.write(JSON.stringify({ pid: asPid }) + "\n"); });
    c.on("data", (d) => { buf += d; let nl; while ((nl = buf.indexOf("\n")) >= 0) { lines.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } });
    c.on("error", () => {});
    resolve({ c, lines, closed: new Promise((r) => c.on("close", r)) });
  });
  return { sock, shown, pairing, store, pd, ask };
}

test("the pairing command from Terminal: the code goes to that terminal only, never over the socket; a linked Mac ends it", async (t) => {
  const s = stand(t);
  assert.equal(fs.statSync(s.sock).mode & 0o777, 0o600);
  const a = await s.ask();
  assert.ok(await until(() => a.lines.length === 1));
  assert.equal(s.shown.length, 1);
  assert.equal(s.shown[0].tty, "ttys001");
  const code = /Code {6}(\d{3}) (\d{3})/.exec(s.shown[0].text).slice(1).join("");
  assert.match(s.shown[0].text, /Address {3}church\.example\.ts\.net/);
  assert.deepEqual(Object.keys(a.lines[0]).sort(), ["expiresAt", "name", "ok"]);
  assert.ok(!JSON.stringify(a.lines).includes(code));
  assert.equal(s.pairing.isOpen(), true);
  // The other Mac types it: the door takes the code (the window closes), then the new Mac is saved.
  assert.equal(s.pairing.take(code), true);
  s.store.list = [{ name: "Laptop", host: "laptop.example.ts.net", key: "k" }];
  await a.closed;
  assert.deepEqual(a.lines[1], { linked: "Laptop" });
  assert.equal(s.pd.active(), false);
});

test("the pairing command: an agent's shell, tmux and ssh get words and no code; nothing opens", async (t) => {
  const s = stand(t);
  for (const [pid, re] of [[710, /^An agent can't link a Mac\./], [751, /^Not from tmux\./], [810, /^Not over ssh\./], [721, /^Run this in a Terminal window on Church Mac itself\.$/]]) {
    const a = await s.ask(pid);
    await a.closed;
    assert.equal(a.lines.length, 1);
    assert.equal(a.lines[0].ok, false);
    assert.match(a.lines[0].error, re);
  }
  assert.equal(s.shown.length, 0);
  assert.equal(s.pairing.isOpen(), false);
});

test("the pairing command: Ctrl-C closes the pairing at once; a second command ends the first; a terminal that can't be written opens nothing", async (t) => {
  const s = stand(t);
  const a = await s.ask();
  assert.ok(await until(() => a.lines.length === 1));
  a.c.destroy();
  assert.ok(await until(() => !s.pairing.isOpen()));
  const b = await s.ask();
  assert.ok(await until(() => b.lines.length === 1));
  const c = await s.ask();
  await b.closed;
  assert.deepEqual(b.lines[1], { closed: true });
  assert.ok(await until(() => c.lines.length === 1));
  assert.equal(s.pairing.isOpen(), true); // the second command's own code
  assert.equal(s.shown.length, 3);
  assert.notEqual(s.shown[1].text, s.shown[2].text);

  const bad = stand(t, { writeTty: () => { throw new Error("EACCES"); } });
  const d = await bad.ask();
  await d.closed;
  assert.deepEqual(d.lines, [{ ok: false, error: "Couldn't write to this terminal." }]);
  assert.equal(bad.pairing.isOpen(), false);
});

test("the pairing command: a line that is not { pid }, or no line, gets no answer", async (t) => {
  const s = stand(t);
  for (const raw of ['{"pid":"510"}\n', "nope\n", "x".repeat(300)]) {
    const c = net.createConnection(s.sock);
    const got = [];
    c.on("data", (d) => got.push(d));
    c.on("error", () => {});
    c.on("connect", () => c.write(raw));
    await new Promise((r) => c.on("close", r));
    assert.equal(got.length, 0);
  }
  assert.equal(s.shown.length, 0);
});

test("a phone's code from Terminal: the phone door's own code on that terminal only; a paired phone ends it; Ctrl-C closes its own code", async (t) => {
  const dir = tmp(t), shown = [], sock = path.join(dir, "p.sock");
  let open = null, ids = ["old"];
  const closed = [];
  const phone = { open: () => { open = "ABCDEFGH"; return { code: open, expiresAt: 9 }; }, holds: (c) => open === c, close: (c) => { closed.push(c); if (open === c) open = null; }, ids: () => ids };
  const pairing = createPairing({});
  const pd = createPairDoor({ pairing, store: { peers: () => [] }, me: () => ({ name: "Church Mac", host: "church.example.ts.net" }), phone,
    procs: async () => PS, agentPids: () => NONE, writeTty: (tty, text) => shown.push({ tty, text }), log: () => {} });
  const srv = pd.serve(sock);
  t.after(() => srv.close());
  const run = (pid, argv) => { const out = []; let code = null;
    const c = CLI.main({ sock, out: (x) => out.push(x), exit: (n) => { code = n; }, tty: true, pid, what: argv });
    return { out, c, code: () => code }; };
  const a = run(510, "phone");
  assert.ok(await until(() => a.out.length === 1));
  assert.match(shown[0].text, /Code {6}ABCD EFGH/);
  assert.match(shown[0].text, /Address {3}church\.example\.ts\.net/);
  assert.match(a.out[0], /Settings › Macs › Add a Mac…/);
  assert.ok(!a.out.join("").includes("ABCD"), "the code never crosses the socket");
  assert.equal(pairing.isOpen(), false, "a phone's code opens no Mac linking");
  ids = ["old", "new"]; open = null; // the phone used it
  assert.ok(await until(() => a.code() !== null));
  assert.deepEqual([a.out.at(-1), a.code()], ["Phone paired.", 0]);
  // Ctrl-C: the command's own code is closed.
  const b = run(510, "phone");
  assert.ok(await until(() => b.out.length === 1));
  b.c.destroy();
  assert.ok(await until(() => open === null));
  assert.equal(closed.at(-1), "ABCDEFGH");
  // An agent's shell is refused in the phone's words, and nothing opens.
  const n = shown.length, c = run(710, "phone");
  assert.ok(await until(() => c.code() !== null));
  assert.match(c.out[0], /An agent can't pair a phone\. Run this in a Terminal window on Church Mac itself\./);
  assert.equal(shown.length, n);
});

test("a phone's code from Terminal on a Mac with no phone door is refused in words", async (t) => {
  const dir = tmp(t), sock = path.join(dir, "p.sock");
  const pd = createPairDoor({ pairing: createPairing({}), store: { peers: () => [] }, me: () => ({ name: "Church Mac", host: "h" }), procs: async () => PS, agentPids: () => NONE, writeTty: () => { throw new Error("never"); }, log: () => {} });
  const srv = pd.serve(sock);
  t.after(() => srv.close());
  const out = []; let code = null;
  CLI.main({ sock, out: (x) => out.push(x), exit: (n) => { code = n; }, tty: true, pid: 510, what: "phone" });
  assert.ok(await until(() => code !== null));
  assert.deepEqual([out[0], code], ["Phone access isn't set up on this Mac.", 1]);
});

test("the link add-on serves it over its own pairing window and saved Macs", async (t) => {
  const dir = tmp(t), shown = [];
  const link = createLink({ dir, api: {}, macName: "Church Mac", host: "church.example.ts.net", log: () => {}, addressesOf: async () => [] });
  const srv = link.servePairing({ procs: async () => PS, agentPids: () => NONE, sockPath: path.join(dir, "p.sock"), writeTty: (tty, text) => shown.push(text) });
  t.after(() => { srv.close(); link.stop(); });
  const out = [];
  let code = null;
  const c = CLI.main({ sock: path.join(dir, "p.sock"), out: (s) => out.push(s), exit: (n) => { code = n; }, tty: true, pid: 510 });
  assert.ok(await until(() => out.length === 1));
  assert.match(out[0], /Settings › Devices › Enter a code…/);
  assert.equal(link.pairingOpen(), true);
  assert.equal(shown.length, 1);
  c.destroy();
  assert.ok(await until(() => !link.pairingOpen()));
});

test("the command itself: refuses without a terminal before asking; each answer is one plain line", async (t) => {
  const out = [];
  let code = null;
  assert.equal(CLI.main({ sock: "/nonexistent/p.sock", out: (s) => out.push(s), exit: (n) => { code = n; }, tty: false }), null);
  assert.deepEqual([out, code], [["Run this yourself in a Terminal window on this Mac."], 1]);
  assert.deepEqual(CLI.onLine({ linked: "Laptop" }), { say: "Linked to Laptop.", exit: 0 });
  assert.deepEqual(CLI.onLine({ closed: true }), { say: "The code ran out. Run this again for a new one.", exit: 1 });
  assert.deepEqual(CLI.onLine({ ok: false, error: "Not over ssh." }), { say: "Not over ssh.", exit: 1 });
  assert.equal(CLI.onLine(null).exit, 1);
  assert.equal(CLI.onLine({ ok: true }).exit, undefined);
  // No Control Room in device-only mode on this Mac.
  const dir = tmp(t), o2 = [];
  let c2 = null;
  CLI.main({ sock: path.join(dir, "none.sock"), out: (s) => o2.push(s), exit: (n) => { c2 = n; }, tty: true });
  assert.ok(await until(() => c2 !== null));
  assert.deepEqual([o2.length, c2], [1, 1]);
  assert.match(o2[0], /isn't running with no window/);
});

test("device-only in main: one switch, only with the link add-on, and every window door is behind it", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "..", "main", "main.js"), "utf8");
  assert.match(src, /const DEVICE_ONLY = require\("\.\/config"\)\.deviceOnly\(\) && ADDON_ON\.has\("link"\) && !devSnapshot\.snapshotMode\(\);/);
  assert.match(src, /if \(DEVICE_ONLY && app\.dock\) app\.dock\.hide\(\);/);
  assert.match(src, /if \(!DEVICE_ONLY\) createWindow\(\);/);
  assert.match(src, /app\.on\("activate", \(\) => \{ if \(!DEVICE_ONLY\) reveal\(win, createWindow\); \}\);/);
  assert.match(src, /if \(!started \|\| DEVICE_ONLY\) return;/);
  // The window is made in exactly those two guarded places, by a deep link's show (guarded above), and by Open Control
  // Room in the menu of a Mac WITH a window, which is built only inside its own not-device-only block, and by a click
  // on this Mac's own notification (openAlert, which a device-only Mac leaves at once and never has a notifier for).
  assert.equal(src.split("createWindow").length - 1, 7);
  assert.match(src, /function openAlert\(target\) \{\s*if \(DEVICE_ONLY\) return;\s*reveal\(win, createWindow\);/);
  assert.match(src, /if \(!DEVICE_ONLY && !devSnapshot\.snapshotMode\(\)\) \{\s*const \{ Tray, Menu, nativeImage \} = require\("electron"\);[\s\S]{0,600}?if \(id === "open"\) reveal\(win, createWindow\);/);
  assert.match(src, /if \(DEVICE_ONLY \|\| leaving\) return;/); // the last window closing never quits a device-only Mac
  assert.match(src, /if \(link && DEVICE_ONLY\) \{\s*try \{\s*const pd = link\.servePairing\(/); // the Terminal command's socket: device-only only
  const C = require("../../../main/config");
  assert.equal(typeof C.deviceOnly, "function");
});
