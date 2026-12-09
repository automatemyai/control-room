"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const DS = require("../src/lib/devservers");

const DIR = "/proj/web";
const SERVER = { id: "app", name: "Proj app", dir: DIR, port: 3000, readyPath: "/login", stopLock: "/tmp/heavy.lock" };

// A fake Mac: files, dirs, processes { pid: { ppid, args, group } }, an http answer, a clock.
function world(over = {}) {
  const w = {
    files: new Map([[`${DIR}/node_modules/next/dist/bin/next`, "js"]]),
    dirs: new Set(), mtimes: new Map(), procs: new Map(), t: 1_000_000, http: 200, spawned: [], killed: [],
    nextPid: 500, onTerm: "die", readyAfter: 0,
  };
  Object.assign(w, over);
  const d = {
    servers: [SERVER], stateDir: "/home/.control-room/devservers", nodeBin: "/opt/homebrew/bin/node",
    env: { PATH: "/usr/bin", CLAUDECODE: "1", CLAUDE_X: "y", NODE_ENV: "test", RUN_MARK: "1", HOME: "/home" },
    launchMarks: ["RUN_MARK"], selfPid: 42, selfCmd: "test",
    read: (p) => (w.files.has(p) ? w.files.get(p) : null),
    write: (p, t) => { w.files.set(p, t); },
    mkdir: (p) => { if (w.dirs.has(p)) return false; w.dirs.add(p); w.mtimes.set(p, w.t); return true; },
    rmdir: (p) => { w.dirs.delete(p); w.files.delete(p); for (const k of [...w.files.keys()]) if (k.startsWith(p + "/")) w.files.delete(k); },
    mtime: (p) => (w.mtimes.has(p) ? w.mtimes.get(p) : null),
    readFrom: (p, off) => { const t = w.files.get(p) || ""; return { text: t.slice(off > t.length ? 0 : off), size: t.length }; },
    emptyFile: (p) => { w.files.set(p, ""); },
    spawn: (cmd, args, opts) => {
      const pid = w.nextPid++;
      w.spawned.push({ cmd, args, opts, pid });
      w.procs.set(pid, { ppid: 42, args: "node next dev", group: pid });
      const child = pid + 1000; // next-server, which writes Next's lock
      w.procs.set(child, { ppid: pid, args: "next-server", group: pid });
      w.files.set(`${DIR}/.next/dev/lock`, JSON.stringify({ pid: child, port: 3000 }));
      return pid;
    },
    alive: (pid) => w.procs.has(pid),
    kill: (pid, sig) => {
      w.killed.push([pid, sig]);
      const end = (p) => w.procs.delete(p);
      if (sig === "SIGKILL" || w.onTerm === "die") {
        if (pid < 0) { for (const [p, v] of [...w.procs]) if (v.group === -pid) end(p); } else end(pid);
      }
    },
    parentOf: (pid) => { const p = w.procs.get(pid); if (!p) return null; const par = w.procs.get(p.ppid); return { ppid: p.ppid, args: par ? par.args : "" }; },
    httpStatus: async () => (w.t >= w.readyAt ? w.http : 0),
    now: () => w.t,
    sleep: async (ms) => { w.t += ms; },
  };
  w.readyAt = w.t + w.readyAfter;
  return { w, d, ds: DS.createDevServers(d) };
}

test("parseDevServers keeps good rows, defaults readyPath, drops bad and duplicate ids", () => {
  const rows = DS.parseDevServers([
    { id: "app", name: "Proj app", dir: "/p/web/", port: 3000 },
    { id: "app", name: "Dup", dir: "/x", port: 3001 },
    { id: "bad id", name: "x", dir: "/x", port: 1 },
    { id: "rel", name: "x", dir: "web", port: 1 },
    { id: "noport", name: "x", dir: "/x" },
    null,
  ]);
  assert.deepEqual(rows, [{ id: "app", name: "Proj app", dir: "/p/web", port: 3000, readyPath: "/", stopLock: null }]);
  assert.deepEqual(DS.parseDevServers(undefined), []);
});

test("findNode looks in Homebrew, /usr/local, then PATH; serverEnv drops CLAUDE*, NODE_ENV and launch marks", () => {
  assert.equal(DS.findNode((p) => p === "/usr/local/bin/node", "/x"), "/usr/local/bin/node");
  assert.equal(DS.findNode((p) => p === "/x/node", "rel:/x"), "/x/node");
  assert.equal(DS.findNode(() => false, "/x"), null);
  assert.deepEqual(DS.serverEnv({ CLAUDECODE: "1", NODE_ENV: "t", M: "1", PATH: "/b" }, ["M"]), { PATH: "/b" });
});

test("up on a stopped server starts it detached with node by path, clean env, and waits for readyPath", async () => {
  const { w, ds } = world({ readyAfter: 14000 });
  const r = await ds.up("app");
  assert.equal(r.ok, true);
  assert.equal(r.line, "started: Proj app · http://localhost:3000 · ready in 14s");
  assert.equal(w.spawned.length, 1);
  const s = w.spawned[0];
  assert.equal(s.cmd, "/opt/homebrew/bin/node");
  assert.deepEqual(s.args, [`${DIR}/node_modules/next/dist/bin/next`, "dev", "-p", "3000", "-H", "0.0.0.0"]);
  assert.equal(s.opts.cwd, DIR);
  assert.deepEqual(s.opts.env, { PATH: "/usr/bin", HOME: "/home" });
  assert.equal(s.opts.logPath, "/home/.control-room/devservers/app.log");
  assert.ok(!w.dirs.has("/home/.control-room/devservers/app.starting"), "the starting lock is released");
  const st = JSON.parse(w.files.get("/home/.control-room/devservers/app.json"));
  assert.equal(st.pid, 500);
  assert.equal(ds.status("app").ours, true);
});

test("up on a running server returns at once and stamps lastUsed", async () => {
  const { w, ds } = world();
  await ds.up("app");
  w.t += 12 * 60000;
  const r = await ds.up("app");
  assert.deepEqual(r, { ok: true, already: true, line: "up: Proj app · http://localhost:3000 · running 12m" });
  assert.equal(w.spawned.length, 1);
  assert.equal(JSON.parse(w.files.get("/home/.control-room/devservers/app.json")).lastUsed, w.t);
});

test("a server started outside Control Room is running, not ours, never started again", async () => {
  const { w, ds } = world();
  w.procs.set(900, { ppid: 899, args: "next-server", group: 1 });
  w.procs.set(899, { ppid: 1, args: "node /x/.bin/next dev -p 3000", group: 1 });
  w.files.set(`${DIR}/.next/dev/lock`, JSON.stringify({ pid: 900, port: 3000 }));
  const r = await ds.up("app");
  assert.equal(r.line, "up: Proj app · http://localhost:3000 · running (an agent started it, not Control Room)");
  assert.equal(w.spawned.length, 0);
  assert.equal(ds.view()[0].words, "Started by an agent · won't turn off on its own");
  assert.equal(await ds.tick(), false);
  assert.ok(w.procs.has(900), "never idle-stopped");
});

test("a stale Next lock (dead pid) reads as stopped", () => {
  const { w, ds } = world();
  w.files.set(`${DIR}/.next/dev/lock`, JSON.stringify({ pid: 777, port: 3000 }));
  assert.equal(ds.status("app").running, false);
  assert.equal(ds.view()[0].words, "Off");
});

test("a second caller while one is starting waits for that server instead of spawning", async () => {
  const { w, ds } = world();
  w.dirs.add("/home/.control-room/devservers/app.starting");
  w.mtimes.set("/home/.control-room/devservers/app.starting", w.t);
  const r = await ds.start("app");
  assert.equal(r.ok, true);
  assert.match(r.line, /already starting elsewhere/);
  assert.equal(w.spawned.length, 0);
});

test("a starting lock older than 3 minutes is taken over", async () => {
  const { w, ds } = world();
  w.dirs.add("/home/.control-room/devservers/app.starting");
  w.mtimes.set("/home/.control-room/devservers/app.starting", w.t - 4 * 60000);
  const r = await ds.start("app");
  assert.equal(r.ok, true);
  assert.equal(w.spawned.length, 1);
});

test("a server that dies while starting fails with its log's last line", async () => {
  const { w, d } = world({ http: 0 });
  const realSpawn = d.spawn;
  d.spawn = (...a) => { const pid = realSpawn(...a); w.files.set("/home/.control-room/devservers/app.log", "boom\nPort 3000 is in use\n"); w.procs.delete(pid); w.procs.delete(pid + 1000); return pid; };
  const r = await DS.createDevServers(d).start("app");
  assert.equal(r.ok, false);
  assert.match(r.line, /stopped while starting; its log ends: "Port 3000 is in use"/);
});

test("not ready in 180 s fails", async () => {
  const { ds } = world({ http: 500 });
  const r = await ds.start("app");
  assert.equal(r.ok, false);
  assert.match(r.line, /wasn't ready after 180s/);
});

test("stop of ours takes the build lock, TERMs the group, releases the lock, clears state", async () => {
  const { w, ds } = world();
  await ds.up("app");
  const r = await ds.stop("app");
  assert.deepEqual(r, { ok: true, line: "Proj app stopped." });
  assert.deepEqual(w.killed, [[-500, "SIGTERM"]]);
  assert.ok(!w.dirs.has("/tmp/heavy.lock"), "lock released");
  assert.ok(!w.files.has("/home/.control-room/devservers/app.json"));
});

test("stop KILLs the group after 15 s when TERM is ignored", async () => {
  const { w, ds } = world();
  await ds.up("app");
  w.onTerm = "ignore";
  const r = await ds.stop("app");
  assert.equal(r.ok, true);
  assert.deepEqual(w.killed, [[-500, "SIGTERM"], [-500, "SIGKILL"]]);
});

test("stop of a server not ours TERMs the lock pid and its next dev parent", async () => {
  const { w, ds } = world();
  w.procs.set(900, { ppid: 899, args: "next-server", group: 1 });
  w.procs.set(899, { ppid: 1, args: "node /x/.bin/next dev -p 3000", group: 1 });
  w.files.set(`${DIR}/.next/dev/lock`, JSON.stringify({ pid: 900, port: 3000 }));
  const r = await ds.stop("app");
  assert.equal(r.ok, true);
  assert.deepEqual(w.killed, [[899, "SIGTERM"], [900, "SIGTERM"]]);
});

test("a held build lock: the idle stop waits for the next tick, the button retries for 60 s", async () => {
  const { w, ds } = world();
  await ds.up("app");
  w.dirs.add("/tmp/heavy.lock");
  w.files.set("/tmp/heavy.lock/pid", "4242");
  w.procs.set(4242, { ppid: 1, args: "tsc", group: 4242 });
  const once = await ds.stop("app");
  assert.deepEqual(once, { ok: false, busy: true, line: "Waiting for a build to finish." });
  assert.equal(w.killed.length, 0);
  const t0 = w.t;
  const waited = await ds.stop("app", { wait: true });
  assert.equal(waited.busy, true);
  assert.ok(w.t - t0 >= 60000);
  assert.equal(w.files.get("/tmp/heavy.lock/pid"), "4242", "never takes a live holder's lock");
});

test("a dead holder's build lock is taken over, written heavy.sh's way, and released", async () => {
  const { w, d } = world();
  const ds = DS.createDevServers(d);
  await ds.up("app");
  w.dirs.add("/tmp/heavy.lock");
  w.files.set("/tmp/heavy.lock/pid", "4242"); // 4242 is not running
  let held = null;
  const kill = d.kill;
  d.kill = (pid, sig) => { held = held || { pid: w.files.get("/tmp/heavy.lock/pid"), cmd: w.files.get("/tmp/heavy.lock/cmd"), start: w.files.get("/tmp/heavy.lock/start") }; kill(pid, sig); };
  const r = await ds.stop("app");
  assert.equal(r.ok, true);
  assert.deepEqual(held, { pid: "42", cmd: "test", start: String(Math.floor(w.t / 1000)) });
  assert.ok(!w.dirs.has("/tmp/heavy.lock"));
});

test("tick: a request line in our log moves lastUsed; 30 idle minutes stops ours", async () => {
  const { w, ds } = world();
  await ds.up("app");
  const log = "/home/.control-room/devservers/app.log";
  w.t += 20 * 60000;
  w.files.set(log, "▲ Next.js 16\n GET /login 200 in 2.8s (compile: 1s)\n");
  assert.equal(await ds.tick(), true);
  const used = JSON.parse(w.files.get("/home/.control-room/devservers/app.json")).lastUsed;
  assert.equal(used, w.t);
  w.t += 20 * 60000;
  w.files.set(log, w.files.get(log) + " ✓ Compiled in 300ms\n");
  await ds.tick();
  assert.equal(w.killed.length, 0, "a compile line is not use");
  assert.equal(JSON.parse(w.files.get("/home/.control-room/devservers/app.json")).lastUsed, used);
  w.t += 11 * 60000;
  await ds.tick();
  assert.deepEqual(w.killed, [[-500, "SIGTERM"]]);
  assert.equal(ds.view()[0].words, "Off");
});

test("view words for ours", async () => {
  const { w, ds } = world();
  await ds.up("app");
  w.t += 4 * 60000;
  assert.deepEqual(ds.view(), [{ id: "app", name: "Proj app", port: 3000, phase: "running", running: true, ours: true, words: "In use" }]);
  w.t += 8 * 60000;
  assert.equal(ds.view()[0].words, "Idle 12m");
});

test("REQ_RE matches Next's request lines only", () => {
  assert.ok(DS.REQ_RE.test(" POST /jobs 200 in 120ms"));
  assert.ok(!DS.REQ_RE.test(" ✓ Ready in 1.2s"));
  assert.equal(DS.ago(65 * 60000), "1h 5m");
});

test("remoteHost: the Tailscale name first, else a private IPv4, else nothing", () => {
  const ifaces = { lo0: [{ family: "IPv4", internal: true, address: "127.0.0.1" }],
    utun4: [{ family: "IPv4", internal: false, address: "100.64.1.2" }],
    en0: [{ family: "IPv6", internal: false, address: "fe80::1" }, { family: "IPv4", internal: false, address: "192.168.1.20" }] };
  assert.equal(DS.remoteHost("mac.example.ts.net", ifaces), "mac.example.ts.net");
  assert.equal(DS.remoteHost("", ifaces), "192.168.1.20");
  assert.equal(DS.remoteHost("", { lo0: ifaces.lo0 }), "");
});

test("up on a running server that answers 500 restarts it once; still 500 within 10 min is said, not restarted again", async () => {
  const { w, ds } = world();
  await ds.up("app");
  w.http = 500; // the restarted one too: a page a lane broke
  const r = await ds.up("app");
  assert.equal(w.spawned.length, 2, "started again");
  assert.ok(w.killed.some(([p, sig]) => p === -500 && sig === "SIGTERM"), "the old group was stopped");
  assert.equal(r.ok, false, "the new one still answers 500 here: not ready");
  const again = await ds.up("app");
  assert.equal(again.ok, false);
  assert.match(again.line, /answers 500, also after a restart/);
  assert.equal(w.spawned.length, 2, "no second restart");
  w.http = 200;
  assert.equal((await ds.up("app")).ok, true);
});

test("up restarts a 500 server and reports the new one ready", async () => {
  const { w, d, ds } = world();
  await ds.up("app");
  let n = 0;
  d.httpStatus = async () => (n++ === 0 ? 500 : 200);
  const r = await ds.up("app");
  assert.equal(r.ok, true);
  assert.match(r.line, /^restarted: it answered 500 · Proj app · http:\/\/localhost:3000 · ready in \d+s$/);
  assert.equal(w.spawned.length, 2);
});
