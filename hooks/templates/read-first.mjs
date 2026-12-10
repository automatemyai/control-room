#!/usr/bin/env node
// Template "readFirst" (keeper hook-templates.md): "read doc X in full before doing Y". A rule file the agent only
// half remembers (a summary after a compact, a skimmed section) is the usual cause of a rule broken twice; this makes
// the read happen at the tool boundary. It sees that a Read happened, never that it was understood.
//
// Options: rules: [{ doc, tools?, path?, command?, prompt? }]
//   doc      the file to read: absolute, "~/…", or relative to the agent's folder.
//   tools    regex on the tool's name; default "^(Edit|Write|MultiEdit|NotebookEdit)$".
//   path     regex on the file the tool writes (tool_input.file_path); unset = any.
//   command  regex on a Bash command (then tools defaults to "^Bash$").
//   prompt   regex (case ignored) on the user's prompt: the doc becomes owed from that prompt on, and the next
//            tool call the rule's tools match is refused until it is read.
// A rule applies once per session: after a full Read (no offset or limit) the doc counts as read until the session
// is compacted (Claude Code's summary is not the doc). A /clear starts a new session, so it is owed again.
//
// Events: SessionStart (compact) forgets reads; UserPromptSubmit marks prompt rules owed; PostToolUse on Read
// records a full read; PreToolUse refuses a matching call while its doc is unread.
import { realpathSync } from "node:fs";
import { main, deny, context, expand, regex, loadState, saveState } from "./_lib.mjs";

const ID = "readFirst";
const real = (p) => { try { return realpathSync(p); } catch { return p; } };

export function rulesOf(opts, cwd) {
  const out = [];
  for (const r of Array.isArray(opts.rules) ? opts.rules.slice(0, 40) : []) {
    if (!r || typeof r !== "object" || typeof r.doc !== "string" || !r.doc) continue;
    const command = r.command ? regex(r.command) : null, prompt = r.prompt ? regex(r.prompt, "i") : null;
    const path = r.path ? regex(r.path) : null;
    if ((r.command && !command) || (r.prompt && !prompt) || (r.path && !path)) continue; // a broken pattern: rule off
    const tools = regex(r.tools || (command ? "^Bash$" : "^(Edit|Write|MultiEdit|NotebookEdit)$"));
    if (!tools) continue;
    out.push({ doc: real(expand(r.doc, cwd)), shown: r.doc, tools, command, prompt, path });
  }
  return out;
}

export function decide(input, opts, state = loadState(ID, input.session_id), save = (s) => saveState(ID, input.session_id, s)) {
  const ev = input.hook_event_name, rules = rulesOf(opts, input.cwd);
  if (!rules.length) return null;
  const read = new Set(Array.isArray(state.read) ? state.read : []), owed = new Set(Array.isArray(state.owed) ? state.owed : []);
  const keep = () => save({ read: [...read], owed: [...owed] });

  if (ev === "SessionStart") {
    if (input.source === "compact" && (read.size || owed.size)) { read.clear(); keep(); }
    return null;
  }
  if (ev === "UserPromptSubmit") {
    const hits = rules.filter((r) => r.prompt && r.prompt.test(String(input.prompt || "")) && !read.has(r.doc) && !owed.has(r.doc));
    if (!hits.length) return null;
    for (const r of hits) owed.add(r.doc);
    keep();
    return context(ev, `Before you act on this, Read in full (no offset or limit): ${[...new Set(hits.map((r) => r.shown))].join(", ")}.`);
  }
  const ti = input.tool_input || {};
  if (ev === "PostToolUse") {
    if (input.tool_name !== "Read" || typeof ti.file_path !== "string" || ti.offset != null || ti.limit != null) return null;
    const f = real(expand(ti.file_path, input.cwd));
    if (rules.some((r) => r.doc === f) && !read.has(f)) { read.add(f); owed.delete(f); keep(); }
    return null;
  }
  if (ev !== "PreToolUse") return null;
  const tool = String(input.tool_name || "");
  const unread = rules.filter((r) => {
    if (read.has(r.doc) || tool === "Read" || !r.tools.test(tool)) return false;
    if (r.prompt) return owed.has(r.doc);
    if (r.command && !r.command.test(String(ti.command || ""))) return false;
    if (r.path && !r.path.test(String(ti.file_path || ti.notebook_path || ""))) return false;
    return true;
  });
  if (!unread.length) return null;
  const docs = [...new Set(unread.map((r) => r.shown))];
  return deny(`Read ${docs.join(" and ")} in full first (the Read tool, no offset or limit), then try this again. ` +
    `A summary or an earlier skim does not count.`);
}

main(import.meta, ID, (input, opts) => decide(input, opts));
