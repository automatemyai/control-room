"use strict";
// cr-caps.mjs (keeper lean-start.md § Size caps step 5): a write that leaves a capped start file over its cap is told
// at once, as context (never a block); everything else is silent.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const HOOK = path.join(__dirname, "..", "hooks", "cr-caps.mjs");

function setup(caps, size) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-caps-"));
  const file = path.join(dir, "CLAUDE.md");
  fs.writeFileSync(file, "x".repeat(size));
  const cfg = path.join(dir, "config.json");
  fs.writeFileSync(cfg, typeof caps === "string" ? caps : JSON.stringify({ startCaps: caps(file) }));
  return { dir, file, cfg };
}
function run(t, input) {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), env: { ...process.env, CR_CONFIG_FILE: t.cfg }, timeout: 5000 });
  return { status: r.status, out: r.stdout.toString() };
}
const ev = (file, tool = "Edit") => ({ hook_event_name: "PostToolUse", tool_name: tool, tool_input: { file_path: file } });

test("a capped file over its cap: one context line naming size and cap; never a block", () => {
  const t = setup((f) => ({ files: [{ path: f, cap: 1000 }] }), 1500);
  const a = run(t, ev(t.file, "Write"));
  assert.equal(a.status, 0);
  const j = JSON.parse(a.out);
  assert.equal(j.decision, undefined, "warns, never blocks");
  assert.equal(j.hookSpecificOutput.hookEventName, "PostToolUse");
  assert.match(j.hookSpecificOutput.additionalContext, /1,500 characters; its start cap is 1,000/);
  assert.match(j.hookSpecificOutput.additionalContext, /Never raise the cap yourself/);
});

test("silent: within cap, another file, caps off, no caps, broken config, no file_path", () => {
  const within = setup((f) => ({ files: [{ path: f, cap: 1000 }] }), 1000);
  assert.equal(run(within, ev(within.file)).out, "");
  assert.equal(run(within, ev(path.join(within.dir, "other.md"))).out, "");
  const off = setup((f) => ({ on: false, files: [{ path: f, cap: 10 }] }), 50);
  assert.equal(run(off, ev(off.file)).out, "");
  const none = setup(() => undefined, 50);
  assert.equal(run(none, ev(none.file)).out, "");
  const broken = setup("{not json", 50);
  const b = run(broken, ev(broken.file));
  assert.equal(b.status, 0);
  assert.equal(b.out, "");
  assert.equal(run(within, { hook_event_name: "PostToolUse", tool_input: {} }).out, "");
});

test("a ~/ cap path matches the absolute path the tool wrote", () => {
  const home = os.homedir();
  const dir = fs.mkdtempSync(path.join(home, ".cr-caps-test-"));
  try {
    const file = path.join(dir, "notes.md");
    fs.writeFileSync(file, "y".repeat(30));
    const cfg = path.join(dir, "config.json");
    fs.writeFileSync(cfg, JSON.stringify({ startCaps: { files: [{ path: "~/" + path.relative(home, file), cap: 20 }] } }));
    const a = run({ cfg }, ev(file));
    assert.match(JSON.parse(a.out).hookSpecificOutput.additionalContext, /30 characters/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Stop (step 6): blocks once when this session pushed a capped file over its cap, whatever tool did the edit.
function stopSetup(size, cap = 1000) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-caps-stop-"));
  const transcript = path.join(dir, "s.jsonl");
  const file = path.join(dir, "NEXT-STEPS.md");
  const cfg = path.join(dir, "config.json");
  fs.writeFileSync(cfg, JSON.stringify({ startCaps: { files: [{ path: file, cap }] } }));
  return { dir, transcript, file, cfg, size };
}
const bashUse = (cmd) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: cmd } }] } });
const stopEv = (t, active = false) => ({ hook_event_name: "Stop", stop_hook_active: active, transcript_path: t.transcript });

test("Stop: a capped file this session grew past its cap with Bash is a block, once", () => {
  const t = stopSetup(1500);
  fs.writeFileSync(t.transcript, bashUse(`sed -i '' 's/a/b/' "${t.file}"`) + "\n");
  fs.writeFileSync(t.file, "x".repeat(t.size));
  const a = run(t, stopEv(t));
  assert.equal(a.status, 0);
  const j = JSON.parse(a.out);
  assert.equal(j.decision, "block");
  assert.match(j.reason, /NEXT-STEPS\.md is 1,500 characters, over its start cap of 1,000/);
  assert.match(j.reason, /Never raise the cap yourself/);
  assert.equal(run(t, stopEv(t, true)).out, "", "stop_hook_active: the next stop goes through");
});

test("Stop: silent within cap, for a file this session never named, or caps off", () => {
  const within = stopSetup(900);
  fs.writeFileSync(within.transcript, bashUse(`python3 edit.py NEXT-STEPS.md`) + "\n");
  fs.writeFileSync(within.file, "x".repeat(within.size));
  assert.equal(run(within, stopEv(within)).out, "");
  const other = stopSetup(1500);
  fs.writeFileSync(other.transcript, bashUse("ls") + "\n");
  fs.writeFileSync(other.file, "x".repeat(other.size));
  assert.equal(run(other, stopEv(other)).out, "", "another agent's file");
  fs.writeFileSync(other.cfg, JSON.stringify({ startCaps: { on: false, files: [{ path: other.file, cap: 10 }] } }));
  fs.writeFileSync(other.transcript, bashUse("cat NEXT-STEPS.md") + "\n");
  assert.equal(run(other, stopEv(other)).out, "", "caps off");
});

test("Stop: a file over its cap since before this session began is not this session's", async () => {
  const { stopBlockFor } = await import(HOOK);
  const cfg = { startCaps: { files: [{ path: "/x/NEXT-STEPS.md", cap: 10 }] } };
  const texts = ["sed -i '' 's/a/b/' NEXT-STEPS.md"];
  const old = stopBlockFor({}, cfg, { texts, sessionStartMs: 2000, fileInfo: () => ({ len: 50, mtimeMs: 1000 }) });
  assert.equal(old, null);
  const fresh = stopBlockFor({}, cfg, { texts, sessionStartMs: 2000, fileInfo: () => ({ len: 50, mtimeMs: 3000 }) });
  assert.equal(fresh.decision, "block");
});
