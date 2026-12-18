"use strict";
// Typing into a lane end to end (SPEC "Composer"): the window.cr call (actions.js) → the composer (composer.js) under the
// shared per-pane lock (panelock.js) → keys into a fake tmux of session cc (fixtures/fake-cc.js), as main.js wires them.
// No real tmux, no Electron.
const test = require("node:test");
const assert = require("node:assert/strict");
const { registerActions } = require("../src/main/actions");
const { Composer } = require("../src/main/composer");
const { Answerer } = require("../src/main/answerer");
const { PaneLocks } = require("../src/main/panelock");
const { initialRecord } = require("../src/lib/state");
const { fakeCc } = require("./fixtures/fake-cc");

const KEYS = ["A", "B", "E"];

function world({ sleep = async () => {}, running = KEYS } = {}) {
  const tmux = fakeCc(KEYS), locks = new PaneLocks();
  const records = Object.fromEntries(KEYS.map((k) => [k, { ...initialRecord(), status: "read" }]));
  const store = { data: {}, get: (k) => store.data[k], set: (k, v) => { store.data[k] = v; } };
  const w = { tmux, records, store, changed: 0, modes: {}, cleared: [] };
  w.api = registerActions({
    ipc: { handle() {} },
    composer: new Composer({ run: tmux.run, session: "cc", sleep, busy: () => null, locks }),
    answerer: new Answerer({ run: tmux.run, session: "cc", sleep, locks }),
    fromApp: () => true, validKey: (k) => KEYS.includes(k), records, isRunning: (k) => running.includes(k), transcripts: {}, store,
    setLiveMode: (k, m) => { w.modes[k] = m; }, dialogChanged() {}, clearNeeds: (k) => w.cleared.push(k), changed: () => { w.changed++; },
  });
  return w;
}
const pane = (w, k) => w.tmux.panes[k];
// The kinds of tmux call made to pane k, in order: read (capture-pane), type (-l), or the key's name.
const steps = (w, k) => w.tmux.calls.filter((c) => c[c.indexOf("-t") + 1] === `=cc:=${k}`)
  .map((c) => (c[0] === "capture-pane" ? "read" : c[0] === "display-message" ? "height" : c.includes("-l") ? "type" : c[c.length - 1]));

test("a send: typed in order in pieces of at most 40, the box re-read before every piece and before Enter; his Back from flush ends", async () => {
  const w = world();
  w.records.A = { ...w.records.A, flushBack: { at: 1 } };
  const text = "Pay the water bill for 12 Elm, then reply 2 if it is due.\nSecond line: 3 if not, and tell me which.";
  assert.deepEqual(await w.api.send("A", text), { ok: true });
  assert.deepEqual(pane(w, "A").submitted, [text]);
  const typed = w.tmux.keysTo("A").filter((k) => k.startsWith("type:")).map((k) => k.slice(5));
  assert.equal(typed.join(""), text.replace("\n", ""), "every character, in order");
  assert.ok(typed.every((t) => t.length <= 40));
  const order = steps(w, "A");
  assert.deepEqual(order.slice(-2), ["Enter", "read"], "Enter, then one read: the box emptied (a swallowed Enter is not a send)");
  order.pop();
  for (let i = 0; i < order.length; i++) {
    if ((order[i] === "type" || order[i] === "C-j" || order[i] === "Enter") && order.slice(0, i).some((x) => x === "type")) {
      assert.equal(order[i - 1], "read", `a fresh read before step ${i} (${order[i]})`);
    }
  }
  assert.equal(w.records.A.flushBack, null, "his message reached the lane: Back from flush ends");
  assert.equal(w.store.get("agents"), w.records);
  assert.deepEqual(pane(w, "B").submitted, [], "only that lane");
});

test("a prompt opening mid-typing: not one more key, no Enter, nothing into the prompt; the refusal is 'Not sent: …' for the page to restore the draft", async () => {
  const w = world();
  pane(w, "A").onType = (p) => { if (p.chunks === 2) p.dialog = true; };
  const r = await w.api.send("A", "x".repeat(150));
  assert.equal(r.ok, false);
  assert.match(r.error, /^Not sent: a prompt opened while typing\. Part of it may still be in its input box in the terminal\.$/);
  assert.equal(r.clearable, undefined, "the box was not readable when it stopped: no Clear offered yet");
  assert.equal(pane(w, "A").chunks, 2);
  assert.equal(pane(w, "A").intoDialog, "", "no key reached the prompt");
  assert.ok(!w.tmux.keysTo("A").includes("Enter"));
  assert.deepEqual(pane(w, "A").submitted, []);
  // He answers the prompt in the terminal; our 80 characters are back on screen. A new send is refused, pressing
  // nothing, and offers Clear the box; Clear takes back only ours, by Backspace alone, at most 20 per read.
  pane(w, "A").dialog = false;
  assert.deepEqual(await w.api.clearBox("A"), { ok: true });
  assert.equal(pane(w, "A").typed, "");
  const erase = steps(w, "A").slice(steps(w, "A").lastIndexOf("type") + 1);
  assert.ok(erase.every((x) => ["read", "height", "BSpace"].includes(x)), "Backspace only: never Esc, Ctrl+C, Ctrl+U or Enter");
  let run = 0;
  for (const x of erase) { if (x === "BSpace") { run++; assert.ok(run <= 20, "at most 20 Backspaces per read of the box"); } else if (x === "read") run = 0; }
  assert.equal(pane(w, "A").backspaces, 80, "exactly what Control Room typed");
  assert.deepEqual(await w.api.send("A", "hello"), { ok: true });
  assert.deepEqual(pane(w, "A").submitted, ["hello"]);
});

test("a box holding text Control Room did not type, agent idle: one Ctrl+C empties it and the message goes", async () => {
  const w = world();
  pane(w, "E").typed = "left over";
  assert.deepEqual(await w.api.send("E", "hello"), { ok: true });
  assert.equal(pane(w, "E").ctrlc, 1);
  assert.deepEqual(pane(w, "E").submitted, ["hello"]);
});

test("the per-pane lock: a second send or a dialog answer while one types is refused at once and never interleaves; another lane is free", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const w = world({ sleep: () => gate });
  const first = w.api.send("A", "a".repeat(100));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(await w.api.send("A", "second"), { ok: false, error: "Still sending the last message." });
  const ans = await w.api.answer("A", "fp", { option: 1 });
  assert.equal(ans.ok, false);
  assert.match(ans.error, /still being typed/);
  const other = world(); // B on its own world: A's lock never holds another pane
  assert.deepEqual(await other.api.send("B", "free"), { ok: true });
  release();
  assert.deepEqual(await first, { ok: true });
  assert.deepEqual(pane(w, "A").submitted, ["a".repeat(100)]);
  assert.ok(!w.tmux.keysTo("A").some((k) => k.includes("second") || k === "1"), "the refused calls typed nothing");
  assert.deepEqual(await w.api.send("A", "now free"), { ok: true }, "the lock is released after the send");
});

test("refused before any read: an unknown lane, one not running, one waiting on his answer to a prompt", async () => {
  const w = world({ running: ["A", "B"] });
  w.records.B = { ...w.records.B, status: "needs" };
  assert.deepEqual(await w.api.send("Z", "hi"), { ok: false, error: "Unknown agent." });
  assert.deepEqual(await w.api.send("E", "hi"), { ok: false, error: "That agent is not running." });
  assert.deepEqual(await w.api.send("B", "hi"), { ok: false, error: "Waiting on your answer to a prompt. Nothing was sent." });
  assert.deepEqual(w.tmux.calls, [], "no tmux call at all");
});

test("mode: Shift+Tab until the footer shows it; main's live mode follows the footer it read", async () => {
  const w = world();
  assert.deepEqual(await w.api.setMode("A", "acceptEdits"), { ok: true, mode: "acceptEdits" });
  assert.deepEqual(w.tmux.keysTo("A"), ["BTab", "BTab"]);
  assert.equal(w.modes.A, "acceptEdits");
  assert.deepEqual(await w.api.setMode("A", "auto"), { ok: true, mode: "auto" });
  assert.equal(pane(w, "A").mode, "auto");
  pane(w, "B").dialog = true;
  const r = await w.api.setMode("B", "acceptEdits");
  assert.equal(r.ok, false);
  assert.deepEqual(w.tmux.keysTo("B"), [], "never a key into a prompt");
});

test("a broadcast types into each ticked lane in turn; a lane that refuses keeps its reason and the rest still go", async () => {
  const w = world();
  pane(w, "B").typed = "his words";
  const r = await w.api.broadcast("free", "Wrap up and report.", ["A", "B", "E", "Z"]);
  assert.equal(r.ok, true);
  const b = w.store.get("broadcasts")[0];
  assert.deepEqual(b.keys, ["A", "B", "E"], "an unknown lane is dropped");
  assert.deepEqual(b.results, { A: "sent", B: "sent", E: "sent" }, "B's leftover text is cleared by one Ctrl+C first");
  assert.deepEqual([pane(w, "A").submitted, pane(w, "B").submitted, pane(w, "E").submitted], Array(3).fill(["[Control Room · button click: Broadcast]\nWrap up and report."]), "typed under the button's tag line (lib/buttontag.js)");
  // One lane at a time: E's first key comes after A's Enter.
  const flat = w.tmux.calls.filter((c) => c[0] === "send-keys").map((c) => c[c.indexOf("-t") + 1] + " " + c[c.length - 1]);
  assert.ok(flat.indexOf("=cc:=A Enter") < flat.findIndex((x) => x.startsWith("=cc:=E")));
});
