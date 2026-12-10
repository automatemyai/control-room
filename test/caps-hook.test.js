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
