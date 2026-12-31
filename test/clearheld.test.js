"use strict";
// A held self-clear (a keeper report 2026-12-29): the agent is told, and a restart under the hold does not lose the
// wake. hooks/cr-clear.mjs itself runs here against a stand-in tmux and session record (no real pane, no real chat).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const { waitingClear } = require("../src/lib/clearlock");

const ROOT = path.join(__dirname, "..");
const SID = "11111111-1111-1111-1111-111111111111", FRESH = "22222222-2222-2222-2222-222222222222";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(ok, ms, what) { const end = Date.now() + ms; while (Date.now() < end) { if (ok()) return; await sleep(200); } assert.fail(`never: ${what}`); }

// A tmux that answers for one pane (%0, window "k") and "types" into files: an Enter on "/clear" gives the pane's
// session record a new id and logs its SessionStart; any other line is logged as a prompt.
const TMUX = `#!${process.execPath}
const fs = require("fs"), path = require("path"), D = process.env.FAKE, a = process.argv.slice(process.argv[2] === "-u" ? 3 : 2), f = (n) => path.join(D, n);
const rd = (n) => { try { return fs.readFileSync(f(n), "utf8"); } catch { return ""; } };
if (a[0] === "display-message") { const q = a[a.length - 1]; process.stdout.write(q === "#{window_name}" ? "k\\n" : q === "#{pane_pid}" ? "1\\n" : "t:@0.%0\\tttys999\\n"); }
else if (a[0] === "capture-pane") process.stdout.write("❯ " + rd("box") + "\\n────────\\n");
else if (a[0] === "send-keys") {
  if (a[3] === "-l") fs.appendFileSync(f("box"), a[a.length - 1]);
  else if (a[3] === "C-j") fs.appendFileSync(f("box"), " / ");
  else if (a[3] === "Enter" && rd("box")) {
    const line = rd("box"); fs.writeFileSync(f("box"), ""); fs.appendFileSync(f("sent"), line + "\\n");
    const S = f(".claude/sessions/s.json"), r = JSON.parse(fs.readFileSync(S, "utf8")), ts = new Date().toISOString();
    const ev = (o) => fs.appendFileSync(f("events"), JSON.stringify({ ts, pane: "%0", ...o }) + "\\n");
    if (line === "/clear") { r.sessionId = "${FRESH}"; fs.writeFileSync(S, JSON.stringify(r)); ev({ event: "SessionStart", session_id: r.sessionId, extra: { source: "clear" } }); }
    else ev({ event: "UserPromptSubmit", session_id: r.sessionId, prompt_head: line });
  }
}
`;

function mac(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-held-"))), f = (...p) => path.join(dir, ...p), kids = [];
  t.after(() => { for (const k of kids) k.kill("SIGKILL"); fs.rmSync(dir, { recursive: true, force: true }); });
  for (const d of [".claude/sessions", ".claude/projects/-w", ".control-room/handoff", "selfclear"]) fs.mkdirSync(f(d), { recursive: true });
  fs.writeFileSync(f("tmux"), TMUX, { mode: 0o755 });
  fs.writeFileSync(f("config.json"), JSON.stringify({ selfClear: { on: true } }));
  fs.writeFileSync(f("events"), "");
  const env = { ...process.env, HOME: dir, FAKE: dir, CR_TMUX: f("tmux"), CR_EVENTS_FILE: f("events"), CR_SELFCLEAR_DIR: f("selfclear"), CR_CONFIG_FILE: f("config.json") };
  delete env.CR_CLEAR_CHILD;
  env.TMUX_PANE = "%0";
  const agent = () => { const k = spawn(process.execPath, ["-e", "setInterval(()=>{},1e3)"], { stdio: "ignore" }); kids.push(k); return k; };
  const session = (pid, status = "idle") => fs.writeFileSync(f(".claude/sessions/s.json"), JSON.stringify({ pid, sessionId: SID, cwd: "/w", status, tmux: "t:@0.%0", kind: "interactive" }));
  const transcript = f(".claude/projects/-w", `${SID}.jsonl`);
  const says = (text) => fs.appendFileSync(transcript, JSON.stringify({ type: "user", origin: { kind: "human" }, timestamp: new Date().toISOString(), message: { content: text } }) + "\n");
  const note = () => fs.writeFileSync(f(".control-room/handoff/k.md"), "CURRENT TASK: build x\n");
  const read = (n) => { try { return fs.readFileSync(f(n), "utf8"); } catch { return ""; } };
  return { env, f, agent, session, says, note, read, log: () => read("selfclear/run-0.log") };
}

test("a held clear tells the agent once, survives a restart, and wakes it", { timeout: 90000 }, async (t) => {
  const m = mac(t), one = m.agent();
  m.session(one.pid, "busy"); m.says("go"); await sleep(50); m.note(); // busy: still in the turn that ran it
  const r = spawnSync(process.execPath, [path.join(ROOT, "hooks/cr-clear.mjs"), "--self", "%0"], { env: m.env, encoding: "utf8" });
  assert.match(r.stdout, /^STARTED pid \d+/, r.stdout + r.stderr);
  t.after(() => { try { process.kill(Number(/pid (\d+)/.exec(r.stdout)[1])); } catch { /* done */ } });
  // The hook, in the turn his message starts: told there and then.
  await until(() => waitingClear(m.f("selfclear"), "%0"), 5000, "the run's lock");
  await sleep(1000); m.says("one more thing");
  const hook = (prompt) => spawnSync(process.execPath, [path.join(ROOT, "hooks/cr-context.mjs")], { env: m.env, encoding: "utf8", input: JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt, session_id: SID, cwd: "/w", transcript_path: m.f(".claude/projects/-w", `${SID}.jsonl`) }) }).stdout;
  assert.match(hook("one more thing"), /this message now holds it/);
  assert.match(hook("one more thing"), /handoff\/k\.md/);
  assert.doesNotMatch(hook("[Switchboard · automatic: Clear held]\nx"), /now holds it/);

  // It went idle without re-saving: told in the pane, once, and nothing cleared.
  m.session(one.pid);
  await until(() => /Clear held/.test(m.read("sent")), 30000, "the held line");
  assert.doesNotMatch(m.read("sent"), /\/clear/);
  // Restarted under the hold: same session, another process.
  const two = m.agent();
  one.kill("SIGKILL"); await sleep(300); m.session(two.pid);
  await until(() => /RESTARTED %0/.test(m.log()), 20000, "the restart seen");
  m.note();
  await until(() => /CLEARED|SKIP|TIMEOUT/.test(m.log()), 40000, "a result");
  assert.match(m.log(), new RegExp(`CLEARED k ${SID} -> ${FRESH}, woken`));
  const sent = m.read("sent").trim().split("\n");
  assert.equal(sent.length, 3, sent.join(" | "));
  assert.match(sent[0], /Clear held\]/); assert.equal(sent[1], "/clear"); assert.match(sent[2], /Cleared\] \/ You are k\./);
});

test("waitingClear: a live run's lock; --yes and the button's run never hold; a dead or pre-boot lock is none", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-lock-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const live = { alive: () => true }, start = (flags = "", at = Date.now()) => fs.writeFileSync(path.join(dir, "run-3.log"), `${new Date(at).toISOString()} --self %3${flags}\n`);
  assert.equal(waitingClear(dir, "%3", live), null);
  fs.writeFileSync(path.join(dir, "lock-3.pid"), "4242\n");
  assert.equal(waitingClear(dir, "%3", live).yes, true, "no start line: the Clear button's run");
  start();
  assert.deepEqual([waitingClear(dir, "%3", live).pid, waitingClear(dir, "%3", live).yes], [4242, false]);
  start(" --yes"); assert.equal(waitingClear(dir, "%3", live).yes, true);
  start("", Date.now() - 3600000); assert.equal(waitingClear(dir, "%3", live).yes, true, "an older run's line is not this run's");
  assert.equal(waitingClear(dir, "%3", { alive: () => false }), null);
  assert.equal(waitingClear(dir, "%3", { ...live, bootMs: Date.now() + 1000 }), null);
  assert.equal(waitingClear(dir, "nope", live), null);
});

// Text before a tool call comes back as a readable thinking block, which the app folds away (his 12-31).
const row = (type, id, ...content) => JSON.stringify({ type, timestamp: new Date().toISOString(), message: { id, content } });
const HID = { type: "thinking", thinking: "Dream Holdings owes 623.50." }, SEALED = { type: "thinking", thinking: "" }, RUN = (id) => ({ type: "tool_use", id, name: "Bash", input: {} });
const HIS = JSON.stringify({ type: "user", origin: { kind: "human" }, message: { content: "what does it owe?" } });
const HIS_MID = JSON.stringify({ type: "attachment", attachment: { type: "queued_command", prompt: "what does it owe?", origin: { kind: "human" } } });
const SAYS = (text) => row("assistant", "z", { type: "text", text });

test("unseenReply: hidden text after his message with no answer on screen; nothing else counts", () => {
  const S = require("../src/lib/selfclear"), hid = [row("assistant", "a", SEALED), row("assistant", "a", HID), row("assistant", "a", RUN("t1"))];
  assert.equal(S.unseenReply([HIS, ...hid, SAYS("Clearing now — idle after.")]).toolId, "t1");
  assert.equal(S.unseenReply([HIS_MID, ...hid]).toolId, "t1", "a message sent mid-turn");
  assert.equal(S.unseenReply([HIS, ...hid, SAYS("x".repeat(200))]), null, "answered after it");
  assert.equal(S.unseenReply(hid), null, "nobody asked");
  assert.equal(S.unseenReply([HIS, row("assistant", "a", SEALED), row("assistant", "a", RUN("t1"))]), null, "ordinary thinking");
  assert.equal(S.unseenReply([HIS, row("assistant", "a", HID), row("assistant", "b", RUN("t1"))]), null, "another message's tool");
  assert.equal(S.unseenReply([...hid, HIS]), null, "before his message");
  assert.equal(S.promptKind(S.crUnseenLine()), "lifecycle");
});

test("a hidden reply: the hook says so after the command, and the clear waits one turn for it", { timeout: 90000 }, async (t) => {
  const m = mac(t), one = m.agent(), file = m.f(".claude/projects/-w", `${SID}.jsonl`);
  m.session(one.pid, "busy"); fs.appendFileSync(file, [HIS.replace('"user"', `"user","timestamp":"${new Date().toISOString()}"`), row("assistant", "a", HID), row("assistant", "a", RUN("t1"))].join("\n") + "\n");
  await sleep(50); m.note();
  const hook = (id, extra = {}) => spawnSync(process.execPath, [path.join(ROOT, "hooks/cr-context.mjs")], { env: m.env, encoding: "utf8", input: JSON.stringify({ hook_event_name: "PostToolUse", tool_use_id: id, session_id: SID, cwd: "/w", transcript_path: file, ...extra }) }).stdout;
  assert.match(hook("t1"), /did not see the text/);
  assert.equal(hook("t2"), ""); assert.equal(hook("t1", { agent_id: "x" }), "");
  const r = spawnSync(process.execPath, [path.join(ROOT, "hooks/cr-clear.mjs"), "--self", "%0", "--yes"], { env: m.env, encoding: "utf8" });
  assert.match(r.stdout, /^STARTED pid \d+/, r.stdout + r.stderr);
  t.after(() => { try { process.kill(Number(/pid (\d+)/.exec(r.stdout)[1])); } catch { /* done */ } });
  fs.appendFileSync(file, SAYS("Clearing now — idle after.") + "\n"); m.session(one.pid);
  await until(() => /Reply not seen/.test(m.read("sent")), 30000, "the line");
  await sleep(5000);
  assert.doesNotMatch(m.read("sent"), /\/clear/, "waits for that turn's end");
  fs.appendFileSync(m.f("events"), JSON.stringify({ ts: new Date().toISOString(), pane: "%0", event: "Stop", session_id: SID }) + "\n");
  await until(() => /CLEARED|SKIP|TIMEOUT/.test(m.log()), 40000, "a result");
  assert.match(m.log(), new RegExp(`CLEARED k ${SID} -> ${FRESH}`));
  assert.equal(m.read("sent").match(/Reply not seen/g).length, 1, "told once");
});
