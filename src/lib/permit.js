"use strict";
// Prompts from the hook (SPEC § Prompts from the hook): the permission card built from Claude Code's own
// PermissionRequest payload, and the decision each of its choices sends back. Pure; main's permit.js holds the sockets.

const FILE_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);
// What the lane reads on Deny. who: the user's name (config userName), else "The user".
const denyMessage = (who) => `${who || "The user"} declined this in Control Room.`;
const DENY_MESSAGE = denyMessage();
const JSON_MAX = 4000, LINES_MAX = 400;

const WHERE = { session: "this session", localSettings: "this project", projectSettings: "this project", userSettings: "everywhere" };
const whereOf = (d) => WHERE[d] || (d ? String(d) : "this session");
const baseName = (p) => String(p || "").split("/").filter(Boolean).pop() || "a file";
const lines = (s) => String(s ?? "").split("\n").slice(0, LINES_MAX);

function ruleText(r) {
  if (!r || typeof r !== "object") return "";
  const tool = String(r.toolName || "");
  return r.ruleContent ? `${tool}(${r.ruleContent})` : tool;
}

// What "stop asking" covers, in the user's words: never hidden behind the button (a rule as broad as "node *" must show).
function suggestionScope(s) {
  if (!s || typeof s !== "object") return "";
  if (s.type === "addRules" && Array.isArray(s.rules)) return `${s.rules.map(ruleText).filter(Boolean).join(", ")} · ${whereOf(s.destination)}`;
  if (s.type === "addDirectories" && Array.isArray(s.directories)) return `access to ${s.directories.join(", ")} · ${whereOf(s.destination)}`;
  return "";
}

// → [{ n, role, text, full, scope, decision }] in Claude Code's order: Allow, each stop-asking suggestion, accept edits
// (file tools only), Deny; "Switch to auto mode" under More. who: as denyMessage.
function permitChoices(p, who) {
  const tool = String(p && p.tool_name || "");
  const sugg = Array.isArray(p && p.permission_suggestions) ? p.permission_suggestions : [];
  const out = [];
  const add = (role, text, scope, decision) => out.push({ n: out.length + 1, role, text, full: scope ? `${text}: ${scope}` : text, scope, decision });
  add("allow", "Allow", "", { behavior: "allow" });
  const always = sugg.filter((s) => s && (s.type === "addRules" || s.type === "addDirectories") && suggestionScope(s));
  always.forEach((s, i) => add("always", always.length > 1 ? `Allow and stop asking (${i + 1})` : "Allow and stop asking", suggestionScope(s),
    { behavior: "allow", updatedPermissions: [s] }));
  const edits = sugg.find((s) => s && s.type === "setMode" && s.mode === "acceptEdits");
  if (edits && FILE_TOOLS.has(tool)) add("always", "Allow all edits", "file edits, " + whereOf(edits.destination), { behavior: "allow", updatedPermissions: [edits] });
  add("deny", "Deny", "", { behavior: "deny", message: denyMessage(who), interrupt: true });
  if (p && p.permission_mode !== "auto") add("more", "Switch to auto mode", "", { behavior: "allow", updatedPermissions: [{ type: "setMode", mode: "auto", destination: "session" }] });
  return out;
}

function shortJson(v) {
  let s;
  try { s = JSON.stringify(v ?? {}, null, 2); } catch { s = "{}"; }
  return lines(s.length > JSON_MAX ? s.slice(0, JSON_MAX) + "\n…" : s);
}

// → { verb, desc, code[] } from tool_input, the same fields the screen card's view has.
function permitView(p) {
  const tool = String(p && p.tool_name || ""), i = (p && p.tool_input && typeof p.tool_input === "object") ? p.tool_input : {};
  if (tool === "Bash") return { verb: "run a command", desc: String(i.description || ""), code: lines(i.command) };
  if (tool === "Edit") return { verb: "edit " + baseName(i.file_path), desc: String(i.file_path || ""),
    code: [...lines(i.old_string).map((l) => "- " + l), ...lines(i.new_string).map((l) => "+ " + l)].slice(0, LINES_MAX) };
  if (tool === "MultiEdit") return { verb: "edit " + baseName(i.file_path), desc: String(i.file_path || ""),
    code: (Array.isArray(i.edits) ? i.edits : []).flatMap((e) => [...lines(e && e.old_string).map((l) => "- " + l), ...lines(e && e.new_string).map((l) => "+ " + l)]).slice(0, LINES_MAX) };
  if (tool === "Write") return { verb: "create " + baseName(i.file_path), desc: String(i.file_path || ""), code: lines(i.content) };
  return { verb: "use " + (tool || "a tool"), desc: "", code: shortJson(i) };
}

// The card, in the screen card's shape (lib/dialog.js cardFor) so both doors draw it unchanged. The decisions stay
// in main: the card carries only what is drawn.
function permitCard(id, p) {
  const v = permitView(p), choices = permitChoices(p);
  const view = { ...v, cut: false, choices: choices.map(({ decision, ...c }) => c) };
  return { kind: "permission", fp: "hook:" + id, answerable: true, hook: true, title: v.verb, body: v.code, prompt: "",
    options: choices.map((c) => ({ n: c.n, label: c.full })), view };
}

// The decision for choice n, or null.
function permitDecision(p, n, who) {
  const c = permitChoices(p, who).find((x) => x.n === n);
  return c ? c.decision : null;
}

// What the hook prints on stdout for a decision.
const hookOutput = (decision) => ({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } });

module.exports = { permitCard, permitChoices, permitDecision, hookOutput, DENY_MESSAGE, denyMessage };
