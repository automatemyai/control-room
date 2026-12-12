"use strict";
// Start yourself over (SPEC "Restart agent" › Start yourself over): the rules (lib/freshrestart.js), the agent's
// `restart-agent.js --fresh` against a real socket served by the same door main.js starts (notesdoor.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const FR = require("../src/lib/freshrestart");
const { askFresh } = require("../src/bin/restart-agent");
const { startNotesDoor } = require("../src/main/notesdoor");
const { noteIdle } = require("../src/lib/selfclear");

const SID = "11111111-1111-1111-1111-111111111111", SID2 = "22222222-2222-2222-2222-222222222222";
const OK = { remote: false, running: true, claude: "/bin/claude", pane: "%3" };

test("refusal: only a running agent of this Mac with a window can be queued", () => {
  assert.equal(FR.refusal(OK), null);
  assert.match(FR.refusal({ ...OK, remote: true }), /another Mac/);
  assert.match(FR.refusal({ ...OK, running: false }), /isn't running/);
  assert.match(FR.refusal({ ...OK, claude: null }), /Claude Code/);
  assert.match(FR.refusal({ ...OK, pane: "3" }), /window/);
  assert.match(FR.queuedLine("Keeper"), /^Queued: when this turn ends, Control Room starts Keeper over in a new chat\./);
  assert.equal(FR.refusedLine("Keeper", "it isn't running."), "Can't start Keeper over: it isn't running.");
});

test("step: waits through the turn, goes once idle with a clear box, gives up after 10 idle minutes blocked", () => {
  const q = { at: 0, sessionId: SID };
  const f = { now: 1000, running: true, idle: false, boxClear: true, sessionId: SID };
  assert.equal(FR.step(q, f), "wait", "mid-turn");
  assert.equal(FR.step(q, { ...f, idle: true }), "go");
  assert.equal(FR.step({ ...q, blockedSince: 1000 }, { ...f, idle: true, boxClear: false, now: 1000 + FR.GIVE_UP_MS - 1 }), "wait");
  assert.match(FR.step({ ...q, blockedSince: 1000 }, { ...f, idle: true, boxClear: false, now: 1000 + FR.GIVE_UP_MS }), /^drop:its message box/);
  assert.equal(FR.step(q, { ...f, sessionId: SID2 }), "done", "a /clear meanwhile did the job");
  assert.match(FR.step(q, { ...f, running: false }), /^drop:it stopped running/);
});

test("wakeWanted: a note from the asking turn whose line 1 is a task; never an idle or old one", () => {
  const at = 10 * 60 * 1000 * 5;
  assert.equal(FR.wakeWanted("CURRENT TASK: build X\nmore", at + 5, at, noteIdle), true);
  assert.equal(FR.wakeWanted("CURRENT TASK: build X", at - FR.NOTE_FRESH_MS, at, noteIdle), true, "written just before asking");
  assert.equal(FR.wakeWanted("CURRENT TASK: build X", at - FR.NOTE_FRESH_MS - 1, at, noteIdle), false, "a past task's note");
  assert.equal(FR.wakeWanted("CURRENT TASK: none", at + 5, at, noteIdle), false);
  assert.equal(FR.wakeWanted("Some note", at + 5, at, noteIdle), false);
  assert.equal(FR.wakeWanted(null, at + 5, at, noteIdle), false);
});

test("--fresh: asks the door as its own session; queued 0, refused 1, no answer 2", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crfresh-"));
  const sock = path.join(dir, "restart.sock");
  const seen = [];
  const door = startNotesDoor({ sockPath: sock, laneOf: (sid) => (sid === SID ? "keeper" : null),
    handle: (key, req) => { seen.push([key, req.verb]); return key === "keeper" ? { ok: true, out: FR.queuedLine("Keeper") } : { ok: false, error: "no" }; } });
  await new Promise((r) => door._server.once("listening", r));
  try {
    const ok = await askFresh({ sock, session: SID });
    assert.equal(ok.code, 0); assert.match(ok.line, /^Queued:/);
    assert.deepEqual(seen, [["keeper", "fresh"]]);
    const nobody = await askFresh({ sock, session: SID2 });
    assert.equal(nobody.code, 1); assert.match(nobody.line, /not one of Control Room's agents/);
    const none = await askFresh({ sock, session: "" });
    assert.equal(none.code, 1); assert.match(none.line, /CLAUDE_CODE_SESSION_ID/);
  } finally { door.close(); }
  const down = await askFresh({ sock: path.join(dir, "gone.sock"), session: SID, timeoutMs: 500 });
  assert.equal(down.code, 2); assert.match(down.line, /did not answer/);
  fs.rmSync(dir, { recursive: true, force: true });
});
