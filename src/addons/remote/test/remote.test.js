"use strict";
// Remote agents (SPEC § Remote agents): a `remote: { host }` roster row, read over ssh. The pure half (lib-remote) and
// the link with faked ssh processes: nothing here opens a real connection.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");
const R = require("../lib-remote");
const { createRemote, whyOf } = require("../link");
const { parseRoster, createRoster, PANE_FORMAT } = require("../../../lib/agents");
const A = require("../../../main/addons");

const SID = "26ea10bd-1c02-4ad9-acaf-e8ec47951cf1";
const HOME = "/Users/jane";
const RT = `${HOME}/.claude/projects/-Users-jane-site/${SID}.jsonl`;

test("the add-on's manifest loads with no config keys", () => {
  const r = A.resolve(["remote"], {});
  assert.deepEqual(r.off, []);
  assert.equal(r.on[0].name, "remote");
});

test("roster: a remote row keeps host, window (default its key) and session (default cc), and drops dir/settings/env", () => {
  const [a] = parseRoster([{ key: "W", name: "Web", remote: { host: "church-imac" }, dir: "~/x", settings: "~/s.json", env: { A: "b" } }]);
  assert.deepEqual(a, { key: "W", letter: "", name: "Web", desk: false, muted: false, remote: { host: "church-imac", window: "W", session: "cc" } });
  const [b] = parseRoster([{ key: "W", remote: { host: "pat@imac.local", window: "site", session: "work" } }]);
  assert.deepEqual(b.remote, { host: "pat@imac.local", window: "site", session: "work" });
});

test("roster: a bad remote drops the row, never guessed at", () => {
  for (const remote of ["imac", { host: "-oProxyCommand=x" }, { host: "a b" }, { host: "imac", window: "a:b" }, { host: "imac", session: "x;y" }, []])
    assert.deepEqual(parseRoster([{ key: "W", remote }]), [], JSON.stringify(remote));
  assert.equal(parseRoster([{ key: "W", remote: null }]).length, 1); // null: a plain local row
});

test("roster: a changed remote needs a restart (update refuses it)", () => {
  const r = createRoster([{ key: "W", remote: { host: "imac" } }]);
  assert.equal(r.update([{ key: "W", remote: { host: "other" } }]), false);
  assert.equal(r.update([{ key: "W", name: "Web", remote: { host: "imac" } }]), true);
});

test("a remote row's LOCAL window (an ssh terminal view) is never read as the agent", () => {
  const r = createRoster([{ key: "W", remote: { host: "imac" } }, { key: "A" }]);
  const out = r.parsePaneList("cc|%1|100|W||ssh\ncc|%2|200|A||claude\n");
  assert.deepEqual([...out.agents.keys()], ["A"]);
  assert.equal(out.panes.has("%1"), false);
});

test("ssh args: batch mode (never a password prompt), one shared connection, the host after --", () => {
  const a = R.sshArgs("imac", "/tmp/cm");
  assert.ok(a.includes("BatchMode=yes"));
  assert.ok(a.includes("ControlPath=/tmp/cm/%C"));
  assert.deepEqual(a.slice(-2), ["--", "imac"]);
});

const pollOut = [
  "Last login: banner line",
  `@@CR-HOME@@${HOME}`,
  "cc|%3|501|W|✳ Site work|claude",
  "cc|%4|502|W|split|zsh",
  "work|%9|600|W||claude",
  "cc|%5|503|other||claude",
  "@@CR-SESSIONS@@",
  JSON.stringify({ pid: 777, sessionId: SID, cwd: "/Users/jane/site", startedAt: 5, kind: "interactive", tmux: "cc:@2.%3", name: "Web", status: "busy", statusUpdatedAt: 9 }),
  JSON.stringify({ pid: 778, sessionId: "11111111-1111-1111-1111-111111111111", cwd: "/Users/jane/site", startedAt: 6, kind: "interactive", tmux: "cc:@2.%3" }),
  JSON.stringify({ pid: 779, sessionId: "22222222-2222-2222-2222-222222222222", cwd: "/x", kind: "print", tmux: "cc:@2.%3" }),
  "{not json",
].join("\n");

test("poll: home, the row's window panes (first pane is the agent's), the oldest live session on them", () => {
  const p = R.parsePoll(pollOut);
  assert.equal(p.home, HOME);
  assert.equal(p.panes.length, 4);
  const rows = parseRoster([{ key: "W", remote: { host: "imac" } }]);
  const r = R.readPoll(rows, p);
  assert.deepEqual(r.agents.get("W"), { paneId: null, remotePane: "%3", panePid: null, title: "✳ Site work", command: "claude", windowName: "W", host: "imac" });
  assert.deepEqual([...r.panes], [["r:imac:%3", "W"], ["r:imac:%4", "W"]]);
  const s = r.sessions.get("W");
  assert.equal(s.sessionId, SID);
  assert.equal(s.status, "busy");
  assert.equal(s.remoteTranscript, RT);
});

test("poll command: reads only (panes, session files), the pane format quoted", () => {
  const c = R.pollCommand(PANE_FORMAT);
  assert.match(c, /tmux -u list-panes -a -F '#\{session_name\}\|/);
  assert.doesNotMatch(c, /send-keys|\brm\b|[^2]>\s*[~/"$]/);
});

test("remote transcript paths: only <home>/.claude/projects/<dir>/<uuid>.jsonl", () => {
  assert.deepEqual(R.remoteTranscript(RT, HOME), { dir: "-Users-jane-site", file: `${SID}.jsonl` });
  for (const bad of [`${HOME}/.claude/projects/../x/${SID}.jsonl`, `${HOME}/.claude/projects/a/b/${SID}.jsonl`, `/etc/${SID}.jsonl`,
    `${HOME}/.claude/projects/a/notes.jsonl`, `${HOME}/.claude/projects/a'b/${SID}.jsonl`, `${HOME}/.claude/projects/../${SID}.jsonl`])
    assert.equal(R.remoteTranscript(bad, HOME), null, bad);
  assert.equal(R.remoteTranscript(RT, null), null);
});

test("transcript command: from a byte offset, or the tail; the path single-quoted", () => {
  assert.match(R.transcriptCommand(RT, { from: 120 }), /o=120;/);
  assert.match(R.transcriptCommand(RT), /o=\$\(\( s > 4194304/);
  assert.match(R.transcriptCommand(RT), new RegExp(`tail -c \\+\\$\\(\\(o \\+ 1\\)\\) -F '${RT}'`));
});

test("events: pane renamed (no local tmux call can reach it), transcript to the local mirror; a foreign path dropped", () => {
  const line = JSON.stringify({ pane: "%3", session_id: SID, transcript_path: RT, event: "Stop", ts: "2026-12-10T12:00:00.000Z" });
  const ev = R.rewriteEvent(line, { host: "imac", home: HOME, root: "/r" });
  assert.equal(ev.pane, "r:imac:%3");
  assert.equal(ev.transcript_path, `/r/imac/projects/-Users-jane-site/${SID}.jsonl`);
  assert.equal(ev.remoteTranscript, RT);
  assert.equal(ev.remoteHost, "imac");
  const bad = R.rewriteEvent(JSON.stringify({ pane: "W", transcript_path: "/etc/passwd", event: "Stop" }), { host: "imac", home: HOME, root: "/r" });
  assert.equal(bad.pane, undefined);
  assert.equal(bad.transcript_path, undefined);
  assert.equal(R.rewriteEvent("[1]", { host: "imac", home: HOME, root: "/r" }), null);
});

test("seen: a replayed tail is not applied twice; same-millisecond lines kept once each", () => {
  const s = R.createSeen(Date.parse("2026-12-10T12:00:00.000Z"));
  assert.equal(s.fresh("a", "2026-12-10T11:59:59.000Z"), false);
  assert.equal(s.fresh("b", "2026-12-10T12:00:01.000Z"), true);
  assert.equal(s.fresh("c", "2026-12-10T12:00:01.000Z"), true);
  assert.equal(s.fresh("b", "2026-12-10T12:00:01.000Z"), false);
  assert.equal(s.fresh("d", "nope"), false);
  assert.equal(s.last, Date.parse("2026-12-10T12:00:01.000Z"));
});

test("blocked: keys, pastes and kills aimed at a remote agent's window are refused; reads and local agents pass", () => {
  const keys = new Set(["W"]);
  assert.equal(R.blockedCall(["send-keys", "-t", "=cc:=W", "Enter"], keys), R.OFF_LINE);
  assert.equal(R.blockedCall(["paste-buffer", "-t", "=cc:=W.0"], keys), R.OFF_LINE);
  assert.equal(R.blockedCall(["kill-window", "-t", "cc:W"], keys), R.OFF_LINE);
  assert.equal(R.blockedCall(["capture-pane", "-p", "-t", "=cc:=W"], keys), null);
  assert.equal(R.blockedCall(["send-keys", "-t", "=cc:=A", "Enter"], keys), null);
  assert.equal(R.blockedCall(["send-keys", "-t", "=cc:=W", "x"], new Set()), null);
});

test("backoff: 2 s doubling to a minute", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(R.backoff), [2000, 4000, 8000, 16000, 32000, 60000, 60000]);
});

test("why: plain words, never ssh's raw text", () => {
  assert.equal(whyOf({}, "pat@imac: Permission denied (publickey)."), "its ssh key was not accepted");
  assert.equal(whyOf({}, "ssh: connect to host imac port 22: Operation timed out"), "not reachable (awake, same network, Remote Login on?)");
  assert.equal(whyOf({ killed: true }, ""), "the other Mac did not answer in time");
  assert.equal(whyOf({}, "Host key verification failed."), "its host key is not known yet: connect once in Terminal");
  assert.equal(whyOf({}, "weird"), "the connection failed");
});

// ---- the link, with faked ssh ----
function fakeChild() {
  const c = new EventEmitter();
  c.stdout = new EventEmitter(); c.stdout.setEncoding = () => {};
  c.stderr = new EventEmitter(); c.stderr.resume = () => {};
  c.killed = false; c.kill = () => { c.killed = true; c.emit("exit", null); };
  return c;
}
function harness(rows, { pollErr = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cr-remote-"));
  const spawned = [], timers = [], saved = {};
  let clock = Date.parse("2026-12-10T12:00:00.000Z");
  const d = {
    root, cmDir: path.join(root, "cm"), now: () => clock,
    later: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }, cancel: (t) => { t.fn = () => {}; },
    execFile: (bin, args, opts, cb) => (pollErr ? cb(pollErr, "", "Permission denied (publickey).") : cb(null, pollOut, "")),
    spawn: (bin, args) => { const c = fakeChild(); c.args = args; spawned.push(c); return c; },
    store: { get: (k) => saved[k], set: (k, v) => { saved[k] = v; } },
  };
  const r = createRemote(parseRoster(rows), d);
  return { r, root, spawned, timers, saved, tick: (ms) => { clock += ms; } };
}

test("link: a poll comes up, then one events stream; events come out renamed and start the transcript mirror", () => {
  const h = harness([{ key: "W", remote: { host: "imac" } }]);
  h.r.start();
  assert.equal(h.r.links()[0].state, "up");
  assert.equal(h.spawned.length, 1);
  assert.match(h.spawned[0].args.at(-1), /^tail -n 200 -F "\$HOME"\/.control-room\/events\/events.jsonl/);
  const line = JSON.stringify({ pane: "%3", session_id: SID, transcript_path: RT, event: "UserPromptSubmit", ts: "2026-12-10T12:00:01.000Z" });
  h.spawned[0].stdout.emit("data", line + "\n" + line + "\n"); // a repeat (a reconnect's replay) is dropped
  const evs = h.r.takeEvents();
  assert.equal(evs.length, 1);
  assert.equal(evs[0].pane, "r:imac:%3");
  assert.equal(h.saved.remoteEventTs.imac, Date.parse("2026-12-10T12:00:01.000Z"));
  assert.equal(h.spawned.length, 2); // the transcript mirror
  assert.match(h.spawned[1].args.at(-1), /tail -c/);
  assert.ok(fs.existsSync(evs[0].transcript_path));
});

test("link: the transcript mirror drops a partial first line, appends the rest, and resumes from its byte offset", () => {
  const h = harness([{ key: "W", remote: { host: "imac" } }]);
  h.r.start();
  const local = h.r.mirror("imac", RT);
  const m = h.spawned.at(-1);
  m.stdout.emit("data", Buffer.from("100\nalf line}\n{\"a\":1}\n"));
  m.stdout.emit("data", Buffer.from("{\"b\":2}\n"));
  assert.equal(fs.readFileSync(local, "utf8"), "{\"a\":1}\n{\"b\":2}\n");
  m.emit("exit", 255);
  assert.equal(h.timers.at(-1).ms, 2000);
  h.timers.at(-1).fn();
  assert.match(h.spawned.at(-1).args.at(-1), /o=126;/); // 100 + "alf line}\n" (10) + 16 bytes appended
  assert.equal(h.r.mirror("imac", "/etc/passwd"), null);
});

test("link: merged() gives the remote agent and its session with the local mirror as its transcript", () => {
  const h = harness([{ key: "W", remote: { host: "imac" } }]);
  h.r.start();
  const m = h.r.merged();
  assert.equal(m.agents.get("W").command, "claude");
  assert.equal(m.panes.get("r:imac:%3"), "W");
  assert.equal(m.sessions.get("W").transcript, path.join(h.root, "imac", "projects", "-Users-jane-site", `${SID}.jsonl`));
});

test("link: a refused key reads down with its reason and retries with backoff; no events stream starts", () => {
  const h = harness([{ key: "W", remote: { host: "imac" } }], { pollErr: new Error("x") });
  h.r.start();
  assert.deepEqual([h.r.linkOf("W").state, h.r.linkOf("W").why], ["down", "its ssh key was not accepted"]);
  assert.equal(h.spawned.length, 0);
  assert.equal(h.timers.at(-1).ms, 2000);
  assert.equal(h.r.merged().agents.size, 0);
});

test("link: a dropped events stream reconnects on its own", () => {
  const h = harness([{ key: "W", remote: { host: "imac" } }]);
  h.r.start();
  h.spawned[0].emit("exit", 255);
  const t = h.timers.find((x) => x.ms === 2000);
  assert.ok(t);
  t.fn();
  assert.equal(h.spawned.length, 2);
  h.r.stop();
  assert.equal(h.spawned[1].killed, true);
});
