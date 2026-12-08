"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const CA = require("../src/main/claudeact");

const SID = "0123abcd-0123-4567-89ab-0123456789ab";
function fakeTmux({ start = "", afterExit = "zsh" } = {}) {
  const calls = []; let exited = false;
  const tmux = async (args) => {
    calls.push(args);
    if (args[0] === "send-keys" && args.includes("/exit")) exited = true;
    if (args[0] === "display-message") {
      const f = args[args.length - 1];
      if (f === "#{pane_start_command}") return start + "\n";
      if (f === "#{pane_current_command}") return (exited ? afterExit : "2.1.322") + "\n";
      if (f === "#{pane_dead}") return exited ? "1\n" : "0\n";
    }
    return "";
  };
  let t = 0;
  return { calls, deps: { tmux, now: () => t, sleep: async (ms) => { t += ms; }, lock: (key, fn) => fn() } };
}

test("restart: a shell pane exits, then the resume line names its own session (never --continue)", async () => {
  const f = fakeTmux();
  const r = await CA.restartIdle([{ key: "h", pane: "%3", sessionId: SID, cwd: "/w", version: "2.1.322", idle: true }], "2.1.332", "/Users/x/.local/bin/claude", f.deps);
  assert.deepEqual(r.restarted, ["h"]);
  const typed = f.calls.filter((c) => c[0] === "send-keys" && c.includes("-l")).map((c) => c[c.length - 1]);
  assert.deepEqual(typed, ["/exit", `/Users/x/.local/bin/claude --resume ${SID}`]);
  assert.ok(!f.calls.some((c) => c[0] === "respawn-pane"));
});

test("restart: a window running claude directly keeps its pane (remain-on-exit) and respawns it in its folder", async () => {
  const f = fakeTmux({ start: "claude" });
  const r = await CA.restartIdle([{ key: "g", pane: "%9", sessionId: SID, cwd: "/w g", version: "2.1.322", idle: true }], "2.1.332", "/opt/c laude", f.deps);
  assert.deepEqual(r.restarted, ["g"]);
  assert.ok(f.calls.some((c) => c.join(" ") === "set-option -p -t %9 remain-on-exit on"));
  const re = f.calls.find((c) => c[0] === "respawn-pane");
  assert.deepEqual(re, ["respawn-pane", "-t", "%9", "-c", "/w g", `'/opt/c laude' --resume ${SID}`]);
  assert.ok(f.calls.some((c) => c.join(" ") === "set-option -p -u -t %9 remain-on-exit"));
});

test("restart: busy lanes are skipped, current ones untouched, a pane that never exits fails", async () => {
  const f = fakeTmux({ afterExit: "2.1.322" });
  const r = await CA.restartIdle([
    { key: "a", pane: "%1", sessionId: SID, cwd: "/w", version: "2.1.322", idle: false },
    { key: "b", pane: "%2", sessionId: SID, cwd: "/w", version: "2.1.332", idle: true },
    { key: "c", pane: "%4", sessionId: SID, cwd: "/w", version: "2.1.322", idle: true }], "2.1.332", "claude", f.deps);
  assert.deepEqual(r.skipped, [{ key: "a", why: "busy" }]);
  assert.deepEqual(r.restarted, []);
  assert.equal(r.failed[0].key, "c");
  assert.match(CA.restartWords(r, { one: "lane", many: "lanes" }), /^1 busy, skipped: try again when idle · 1 couldn't restart \(c\)$/);
  assert.equal(CA.restartWords({ restarted: ["h", "g"], skipped: [], failed: [] }, null), "Restarted 2 agents");
});

test("switch: the installer's result decides the words; a failure keeps its last lines", async () => {
  const ok = await CA.switchInstall({ run: async () => "done", install: () => ({ bin: "/b", ok: true }) }, "x");
  assert.equal(ok.ok, true);
  const still = await CA.switchInstall({ run: async () => "", install: () => ({ bin: "/b", ok: false, why: "npm" }) }, "x");
  assert.match(still.error, /still runs a copy that doesn't update itself/);
  const bad = await CA.switchInstall({ run: async () => { throw Object.assign(new Error("x"), { stderr: "a\nb" }); }, install: () => ({}) }, "x");
  assert.equal(bad.ok, false); assert.equal(bad.out, "a\nb");
});

test("model switch without a watchdog: the resume line carries --model; a lane with no session is refused", async () => {
  const f = fakeTmux();
  await CA.restartOne({ key: "k", pane: "%4", sessionId: SID, cwd: "/w" }, "/Users/x/.local/bin/claude", f.deps, ["--model", "opus"]);
  const typed = f.calls.filter((c) => c[0] === "send-keys" && c.includes("-l")).map((c) => c[c.length - 1]);
  assert.deepEqual(typed, ["/exit", `/Users/x/.local/bin/claude --resume ${SID} --model opus`]);
  await assert.rejects(CA.restartOne({ key: "k", pane: "%4", sessionId: "" }, "/c", fakeTmux().deps), /no pane or session/);
});

// 12-08: Mail had a scheduled task; /exit opened "Background work is running … Exit and stop tasks / Stay" and the
// restart left it open, so the account switch could not ask the lane. Now: Esc ("Stay"), reported, nothing stopped.
test("restart: a lane whose /exit asks to stop background work is left as is (Esc), never told to stop its tasks", async () => {
  for (const start of ["", "claude"]) {
    const f = fakeTmux({ start, afterExit: "2.1.322" });
    const base = f.deps.tmux;
    f.deps.tmux = async (args) => (args[0] === "capture-pane" && f.calls.some((c) => c.includes("/exit"))
      ? (f.calls.push(args), "Background work is running\n ❯ 1. Exit and stop tasks\n   2. Stay\n Enter to confirm · Esc to cancel")
      : base(args));
    const r = await CA.restartIdle([{ key: "c", pane: "%4", sessionId: SID, cwd: "/w", version: "2.1.322", idle: true }], "2.1.332", "claude", f.deps);
    assert.deepEqual(r.skipped, [{ key: "c", why: "background work running" }]);
    assert.deepEqual([r.restarted, r.failed], [[], []]);
    const keys = f.calls.filter((c) => c[0] === "send-keys").map((c) => c[c.length - 1]);
    assert.deepEqual(keys, ["/exit", "Enter", "Escape"], "Esc once; Enter never answers the dialog");
    assert.ok(!f.calls.some((c) => c[0] === "respawn-pane"));
    assert.equal(CA.restartWords(r, { one: "lane", many: "lanes" }), "1 running background work, left as is");
  }
});

test("restart re-applies the roster's session name as --name, before any extra flags", async () => {
  const f = fakeTmux();
  await CA.restartOne({ key: "k", pane: "%4", sessionId: SID, cwd: "/w", name: "B: Platform & Invoicing" }, "/c", f.deps, ["--model", "opus"]);
  const typed = f.calls.filter((c) => c[0] === "send-keys" && c.includes("-l")).map((c) => c[c.length - 1]);
  assert.equal(typed[1], `/c --resume ${SID} --name 'B: Platform & Invoicing' --model opus`);
});
