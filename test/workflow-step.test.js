"use strict";
// Template workflowStep (hooks/templates/workflow-step.mjs): a lead of an open workflow run is asked once per turn to
// keep its run file current. Cases ported from the desk Mac project's own Stop hook (move list R4, item 11). Temp
// files only; never the real config or registry.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const FILE = path.join(__dirname, "..", "hooks", "templates", "workflow-step.mjs");
const load = () => import(FILE);

const T0 = Date.parse("2026-12-16T17:00:00Z");
const iso = (ms) => new Date(ms).toISOString();
const user = (ms, text = "go") => JSON.stringify({ type: "user", timestamp: iso(ms), message: { content: text } });
const result = (ms) => JSON.stringify({ type: "user", timestamp: iso(ms), message: { content: [{ type: "tool_result", content: "ok" }] } });
const tool = () => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: {} }] } });
const said = () => JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "hi" }] } });

function setup(t, runs = {}) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-ws-")));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const runsDir = path.join(d, "runs");
  fs.mkdirSync(runsDir);
  const reg = path.join(d, "registry.json");
  fs.writeFileSync(reg, JSON.stringify({ version: 1, agents: [{ key: "B", pane: "%2", sessionId: "sb", running: true },
    { key: "C", pane: "%3", sessionId: "sc", running: true }] }));
  const config = { workflows: [{ id: "owner-pay", name: "Owner pay", dir: runsDir }] };
  const put = (name, run, mtime = T0 - 3600_000) => {
    const p = path.join(runsDir, name);
    fs.writeFileSync(p, typeof run === "string" ? run : JSON.stringify(run));
    fs.utimesSync(p, mtime / 1000, mtime / 1000);
    return p;
  };
  for (const [n, r] of Object.entries(runs)) put(n, r);
  const tx = (lines) => { const p = path.join(d, "t.jsonl"); fs.writeFileSync(p, lines.join("\n") + "\n"); return p; };
  const env = { CR_REGISTRY_FILE: reg, TMUX_PANE: "%2" };
  return { d, runsDir, put, tx, env, config };
}

const RUN = { status: "open", workflow: "owner-pay", lead: "b", title: "December", current_step: "2",
  steps: [{ id: "1", title: "Pull", status: "done" }, { id: "2", title: "Check", status: "current" }] };

test("workflowStep: a lead that worked and left its file alone is asked once", async (t) => {
  const { decide } = await load();
  const s = setup(t, { "dec.json": RUN });
  const input = { hook_event_name: "Stop", session_id: "x", transcript_path: s.tx([user(T0), tool(), result(T0 + 1000), said()]) };
  const out = decide(input, {}, s.env, { config: s.config });
  assert.equal(out.decision, "block");
  assert.match(out.reason, /Owner pay · December \(.*dec\.json\): the file says step 2 "Check"/);
  assert.doesNotMatch(out.reason, /\bhis\b/);
});

test("workflowStep: silent cases", async (t) => {
  const { decide } = await load();
  const s = setup(t, { "dec.json": RUN });
  const worked = s.tx([user(T0), tool(), result(T0 + 1000)]);
  const base = { hook_event_name: "Stop", session_id: "x", transcript_path: worked };
  const quiet = (input, env = s.env, opts = {}, config = s.config) => assert.equal(decide({ ...base, ...input }, opts, env, { config }), null);
  quiet({ stop_hook_active: true });
  quiet({ last_assistant_message: "All set.\n\nReady to clear.\n" });
  quiet({ last_assistant_message: "Done. Over." }, s.env, { signoffs: ["Over."] });
  quiet({}, { ...s.env, TMUX_PANE: "%3" });                  // C leads nothing
  quiet({}, { ...s.env, TMUX_PANE: "%9" });                  // not an agent
  quiet({ transcript_path: s.tx([user(T0), said()]) });      // no tool this turn
  quiet({ transcript_path: s.tx([tool(), user(T0), said()]) }); // the tool ran before the prompt
  quiet({ transcript_path: path.join(s.d, "missing.jsonl") });
  quiet({}, s.env, {}, { workflows: [{ id: "other", name: "Other", dir: s.runsDir }] }); // file's workflow differs
  // the file changed this turn
  s.put("dec.json", RUN, T0 + 500);
  quiet({});
});

test("workflowStep: closed, other-lead, symlinked, huge and broken files are not runs", async (t) => {
  const { decide, runsLedBy } = await load();
  const s = setup(t, { "closed.json": { ...RUN, status: "closed" }, "theirs.json": { ...RUN, lead: "C" }, "bad.json": "{nope",
    "big.json": JSON.stringify({ ...RUN, pad: "x".repeat(300 * 1024) }) });
  const real = path.join(s.d, "elsewhere.json");
  fs.writeFileSync(real, JSON.stringify(RUN));
  fs.symlinkSync(real, path.join(s.runsDir, "link.json"));
  assert.deepEqual(runsLedBy("B", s.config), []);
  const input = { hook_event_name: "Stop", session_id: "x", transcript_path: s.tx([user(T0), tool()]) };
  assert.equal(decide(input, {}, s.env, { config: s.config }), null);
});

test("workflowStep: envAgents names the agent; no current step is said so", async (t) => {
  const { decide, stepWords } = await load();
  const s = setup(t, { "r.json": { ...RUN, lead: "FIXER", current_step: null, steps: [] } });
  const input = { hook_event_name: "Stop", session_id: "x", transcript_path: s.tx([user(T0), tool()]) };
  const out = decide(input, { envAgents: { TEAM_FIXER: "FIXER" } }, { ...s.env, TEAM_FIXER: "1" }, { config: s.config });
  assert.match(out.reason, /the file says no current step/);
  assert.equal(stepWords({ steps: [{ id: "3", title: "Pay", status: "current" }] }), 'step 3 "Pay"');
});
