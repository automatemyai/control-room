"use strict";
// hooks/cr-canon.mjs (SPEC § Self-clear › The read gate): after a clear, compact or resume, a listed project's docs are
// read in full before Edit, Write or SendMessage.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const HOOK = path.join(__dirname, "..", "hooks", "cr-canon.mjs");

function mac({ reads = ["docs/rules.md", "docs/context/{name}.md", "docs/gone.md"], note = true, noteAgeMs = 0, list = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-canon-"));
  const proj = path.join(dir, "proj");
  fs.mkdirSync(path.join(proj, "docs", "context"), { recursive: true });
  fs.mkdirSync(path.join(proj, "tmp", "handoff"), { recursive: true });
  fs.writeFileSync(path.join(proj, "docs", "rules.md"), "rules");
  fs.writeFileSync(path.join(proj, "docs", "context", "h.md"), "notes");
  if (note) {
    const n = path.join(proj, "tmp", "handoff", "h.md");
    fs.writeFileSync(n, "CURRENT TASK: x");
    const t = (Date.now() - noteAgeMs) / 1000;
    fs.utimesSync(n, t, t);
  }
  const projects = list ? { [proj]: { note: "tmp/handoff/{name}.md", ...(reads ? { reads } : {}) } } : {};
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({ selfClear: { on: false, projects } }));
  const tmux = path.join(dir, "tmux");
  fs.writeFileSync(tmux, "#!/bin/sh\necho H\n", { mode: 0o755 });
  const env = { ...process.env, CR_CONFIG_FILE: path.join(dir, "config.json"), CR_SELFCLEAR_DIR: path.join(dir, "sc"), CR_TMUX: tmux, TMUX_PANE: "%7" };
  return { proj, env };
}
function hook(m, input, env = m.env) {
  const r = spawnSync(process.execPath, [HOOK], { env, input: JSON.stringify({ session_id: "s-1", cwd: m.proj, ...input }), timeout: 10000 });
  assert.equal(r.status, 0, "always exits 0");
  const out = r.stdout.toString().trim();
  return out ? JSON.parse(out).hookSpecificOutput : null;
}
const start = (m, source = "clear") => hook(m, { hook_event_name: "SessionStart", source });
const pre = (m, tool = "Edit") => hook(m, { hook_event_name: "PreToolUse", tool_name: tool, tool_input: { file_path: path.join(m.proj, "x") } });
const read = (m, file, extra = {}) => hook(m, { hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: path.join(m.proj, file), ...extra } });

test("a clear owes the listed docs that exist and a fresh note; Edit, Write, NotebookEdit and SendMessage wait for them", () => {
  const m = mac();
  const s = start(m);
  assert.equal(s.hookEventName, "SessionStart");
  assert.equal(s.additionalContext, "You were just cleared as H. Your summary is a claim, not evidence. Before any Edit, Write or SendMessage, Read IN FULL (no offset/limit): docs/rules.md, docs/context/h.md, tmp/handoff/h.md. A hook blocks those tools until you do. Your handoff note is your task: restate its CURRENT TASK in one line, then continue it.");
  for (const t of ["Edit", "Write", "NotebookEdit", "SendMessage"]) assert.equal(pre(m, t).permissionDecision, "deny", t);
  assert.equal(pre(m, "Bash"), null, "reading and running stay open");
  assert.equal(read(m, "docs/rules.md", { limit: 40 }), null);
  assert.match(pre(m).permissionDecisionReason, /docs\/rules\.md, docs\/context\/h\.md, tmp\/handoff\/h\.md/, "a partial read strikes nothing");
  read(m, "docs/rules.md");
  hook(m, { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "cat docs/context/h.md" } });
  assert.equal(pre(m).permissionDecisionReason, "Control Room: read before acting. Read IN FULL first (Read with no offset/limit, or cat): tmp/handoff/h.md.");
  read(m, "tmp/handoff/h.md");
  assert.equal(pre(m), null, "all read: open");
});

test("a compact or resume owes the docs, not the note; an old note is not owed after a clear", () => {
  for (const source of ["compact", "resume"]) assert.doesNotMatch(start(mac(), source).additionalContext, /handoff|CURRENT TASK/, source);
  assert.match(start(mac(), "resume").additionalContext, /^You were just resumed as H\./);
  assert.doesNotMatch(start(mac({ noteAgeMs: 2 * 3600e3 })).additionalContext, /handoff/);
});

test("silent: a fresh start, an unlisted project, no reads, outside tmux, nothing that exists", () => {
  assert.equal(start(mac(), "startup"), null);
  assert.equal(start(mac({ list: false })), null);
  assert.equal(start(mac({ reads: null, note: true })), null, "no reads: the gate is off even with a note");
  const m = mac();
  const { TMUX_PANE, ...noTmux } = m.env;
  assert.equal(hook(m, { hook_event_name: "SessionStart", source: "clear" }, noTmux), null);
  const g = mac({ reads: ["docs/gone.md"], note: false });
  assert.equal(start(g), null);
  assert.equal(pre(g), null);
});

test("a new start wipes what an earlier start owed; bad input allows", () => {
  const m = mac();
  start(m);
  start(m, "startup");
  assert.equal(pre(m), null);
  const r = spawnSync(process.execPath, [HOOK], { env: m.env, input: "not json", timeout: 10000 });
  assert.equal(r.status, 0);
  assert.equal(r.stdout.toString(), "");
});
