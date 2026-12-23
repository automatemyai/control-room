#!/usr/bin/env node
// Template "workflowStep" (keeper hook-templates.md), on Stop: an agent that LEADS an open workflow run is asked, once
// per turn, to keep its run file current. Control Room draws the workflow strip from the run file (SPEC § Workflows);
// a lead that moves the work on without touching the file leaves the user looking at a stale step.
//
// - Run folders: the config's `workflows[].dir` (the workflows add-on's list); a run is a *.json there whose status is
//   "open", whose `workflow` is that entry's id, and whose `lead` is this agent (case ignored).
// - Fires only when the agent used a tool this turn (after the last real user prompt) AND no run file it leads changed
//   since that prompt.
// - Silent for an agent that leads nothing, on stop_hook_active (once per turn), on a sign-off reply, for a symlink or
//   a file over 256 KB. Never writes the run file. Any error: silent.
//
// Options:
//   envAgents: { "<ENV NAME>": "<AGENT>" }: a session started with that variable set to 1 is that agent.
//   signoffs: [ "<reply ending>" ]: a reply ending with one is a sign-off (default the three "Ready to …" lines).
// Who the agent is: file-holds.mjs agentOf (the registry row on this TMUX_PANE, or this session id).
//
// CR_CONFIG_FILE, CR_REGISTRY_FILE as the other templates (tests).
import { readFileSync, readdirSync, lstatSync, statSync } from "node:fs";
import { join } from "node:path";
import { HOME, main, block } from "./_lib.mjs";
import { agentOf } from "./file-holds.mjs";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../../src/lib/home.js"); // the app's home folder (src/lib/home.js)

const ID = "workflowStep";
const MAX_BYTES = 256 * 1024;
const SIGNOFFS = ["Ready to compact.", "Ready to clear.", "Ready to switch."];
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

const readConfig = (env) => {
  try { return JSON.parse(readFileSync(env.CR_CONFIG_FILE || join(crHome(HOME), "config.json"), "utf8")) || {}; } catch { return {}; }
};

// [{ path, run, name }] for every open run this agent leads.
export function runsLedBy(agent, cfg) {
  const out = [];
  const want = String(agent).trim().toUpperCase();
  for (const wf of Array.isArray(cfg.workflows) ? cfg.workflows : []) {
    if (!wf || typeof wf !== "object" || typeof wf.id !== "string" || !ID_RE.test(wf.id)) continue;
    const d = typeof wf.dir === "string" ? wf.dir : "";
    if (!d.startsWith("/") || d.split("/").includes("..")) continue;
    let names = [];
    try { names = readdirSync(d); } catch { continue; }
    for (const f of names) {
      if (!f.endsWith(".json")) continue;
      const p = join(d, f);
      try {
        const st = lstatSync(p);
        if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_BYTES) continue;
        const run = JSON.parse(readFileSync(p, "utf8"));
        if (!run || typeof run !== "object" || Array.isArray(run) || run.status !== "open" || run.workflow !== wf.id) continue;
        if (String(run.lead ?? "").trim().toUpperCase() !== want) continue;
        out.push({ path: p, run, name: wf.name || wf.id });
      } catch { /* not a run */ }
    }
  }
  return out;
}

// The turn began at the last real user prompt (not a tool result, not meta); "worked" = a tool call after it.
export function turnOf(text) {
  let start = null, worked = false;
  for (const lineText of String(text).split("\n")) {
    let e;
    try { e = JSON.parse(lineText); } catch { continue; }
    if (!e || typeof e !== "object") continue;
    const content = (e.message || {}).content;
    if (e.type === "user" && !e.isMeta) {
      const isResult = Array.isArray(content) && content.some((c) => c && c.type === "tool_result");
      const t = e.timestamp ? Date.parse(e.timestamp) : NaN;
      if (!isResult && Number.isFinite(t)) { start = t; worked = false; }
    } else if (e.type === "assistant" && Array.isArray(content) && content.some((c) => c && c.type === "tool_use")) {
      worked = true;
    }
  }
  return { start, worked };
}

export function stepWords(run) {
  const cur = run.current_step;
  const steps = Array.isArray(run.steps) ? run.steps : [];
  let hit = cur ? steps.find((s) => s && typeof s === "object" && String(s.id) === String(cur)) : null;
  if (!hit) hit = steps.find((s) => s && typeof s === "object" && s.status === "current");
  return hit ? `step ${hit.id} "${hit.title ?? ""}"` : "no current step";
}

export function decide(input, opts, env = process.env, deps = {}) {
  if (input.hook_event_name && input.hook_event_name !== "Stop") return null;
  if (input.stop_hook_active) return null;
  const signoffs = Array.isArray(opts.signoffs) && opts.signoffs.every((s) => typeof s === "string" && s) ? opts.signoffs : SIGNOFFS;
  const final = input.last_assistant_message;
  if (typeof final === "string" && signoffs.some((s) => final.trimEnd().endsWith(s))) return null;
  const agent = agentOf(opts, env, input.session_id);
  if (!agent) return null;
  const runs = runsLedBy(agent, deps.config || readConfig(env));
  if (!runs.length) return null;
  let text = "";
  try { text = readFileSync(input.transcript_path || "", "utf8"); } catch { return null; }
  const { start, worked } = turnOf(text);
  if (start == null || !worked) return null;
  if (runs.some((r) => { try { return statSync(r.path).mtimeMs >= start; } catch { return false; } })) return null;
  const lines = runs.map(({ path, run, name }) =>
    `${name} · ${run.title || run.run_id || path.split("/").pop()} (${path}): the file says ${stepWords(run)}`);
  return block("You lead an open workflow run and its run file did not change this turn. " + lines.join("; ") +
    ". If the work moved, update the run file (steps, current_step, updated_at); if it is still right, say so in one " +
    "line. Control Room draws the workflow strip from this file.");
}

main(import.meta, ID, (input, opts) => decide(input, opts));
