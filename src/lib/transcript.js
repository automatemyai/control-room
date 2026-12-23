"use strict";
// Parses Claude Code session transcript lines (its internal JSONL format) into chat items.
// The format is not a public contract: anything unknown or malformed yields [] and never throws.
//
// Item kinds:  { kind: "user", text, images }   the user's message (right bubble)
//              { kind: "assistant", text }      Claude's prose
//              { kind: "tool", name, summary }  one tool call (folded into quiet lines by fold.js); a background
//                                               Bash call also has bg: true, a TaskStop/KillShell call stopId
//              { kind: "thinking", ms, text }   a thinking block; text is usually "" (only a signature is
//                                               stored); ms is filled in by parseLines from row timestamps
//              { kind: "note", text, peer }     one quiet line (peer message, idle notice, slash command, interrupt);
//                                               a background task's notice, a scheduled check-in and Stop hook
//                                               feedback (hook: true) carry a body too when there is more to read;
//                                               a peer message also has from (sender name), head (first line) and
//                                               body (the whole message, capped; the note opens to show it);
//                                               Claude Code's plan-limit notice also has limit: { scope, resetsAt }
//                                               (lib/limits.js; its text says it in Central)
//              { kind: "mode", mode }           permission-mode row (not rendered; feeds the composer)
//              { kind: "model", model }         model of an assistant row (not rendered; feeds the composer)
//              { kind: "ctx", tokens, usage, msg, ts } context size after an assistant row (not rendered; feeds the
//                                               ring), its usage numbers and reply id (feed the daily recap)
//              { kind: "todo", text }           in-progress todo item (not rendered; feeds the subtitle)
//              { kind: "result", toolId, error } a tool call finished (not rendered; fold marks failures and
//                                               knows which call is still running). An Agent call that went to
//                                               the background also has async: true, agentId (its task id); a
//                                               background shell's launch has bgTaskId; an Artifact publish has
//                                               page: { url, title } (the page it made; fold draws its link card)
//              { kind: "notice", text }         the agent's own notification to the user (PushNotification): a card
//              { kind: "plan", text, toolId }   the plan an agent proposed (ExitPlanMode): a quiet line that opens to it
//              { kind: "findings", level, list } a code review's findings (ReportFindings): a card, one row a finding
//              { kind: "taskdone", taskId, toolUseId } a background task's <task-notification> (not rendered;
//                                               ends that sub-agent)
//              { kind: "stophook", blocked, ts } Stop hooks ran: the turn ended, unless one blocked it (not rendered)
// A result the safety check or a permission rule refused also has denied: "<reason, one line>".
// Rendered items also carry ts (ms epoch, from the row) and id (row uuid + block index) when the row has them.

const { limitOfRow, noticeText } = require("./limits");
const Button = require("./buttontag");

const MAX_TEXT = 20000;
const MAX_THINKING = 4000;
const IDLE_NOTICE = "[Cross-session idle notice]";
// The opening of a line Control Room typed for an agent on a linked Mac: addons/link/lib-agentsend.js TAG_RE, kept
// equal by test (this file loads with the link add-on off too).
const FAR_TAG = /^\[From ([^\]\n]{1,40}) on ([^\]\n]{1,40})\] /;
// User-role strings that Claude Code injects, not things the user typed.
const INJECTED = /^<(local-command-stdout|local-command-stderr|local-command-caveat|task-notification|system-reminder|command-message|command-args|bash-input|bash-stdout|bash-stderr|user-memory-input)\b/;

function clip(s, n) {
  s = String(s ?? "");
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

// A <task-notification>'s tag text arrives XML-escaped ("cd x &amp;&amp; y"); the renderer escapes again, so it
// showed "&amp;&amp;" (his phone, 2026-12-04 9:07 PM CST). Decode once here; &amp; last so "&amp;lt;" stays "&lt;".
const unxml = (s) => String(s ?? "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");

function oneLine(s, n) {
  return clip(String(s ?? "").replace(/\s+/g, " ").trim(), n);
}

function basename(p) {
  const s = String(p ?? "");
  const i = s.lastIndexOf("/");
  return i >= 0 ? s.slice(i + 1) : s;
}

// An MCP tool's name as a person reads it: mcp__claude_ai_Vercel__list_deployments → "Vercel: list deployments"
// (2026-11-05: the raw name and a project id showed as a lane's live step).
function toolName(name) {
  const m = String(name || "").match(/^mcp__(?:claude_ai_)?(.+?)__(.+)$/);
  return m ? m[1].replace(/_/g, " ") + ": " + m[2].replace(/_/g, " ") : name;
}

function toolSummary(name, input) {
  if (String(name || "").startsWith("mcp__")) return ""; // its first argument is usually an id, not words
  const i = input && typeof input === "object" ? input : {};
  let arg = "";
  switch (name) {
    case "Bash": arg = i.description || i.command; break;
    case "Read": case "Write": case "Edit": case "MultiEdit": case "NotebookEdit":
      arg = basename(i.file_path || i.notebook_path); break;
    case "Grep": case "Glob": arg = i.pattern; break;
    case "WebFetch": arg = i.url; break;
    case "WebSearch": arg = i.query; break;
    case "Task": case "Agent": arg = i.description; break;
    case "TodoWrite": arg = "update todos"; break;
    case "SendMessage": arg = i.to || i.recipient; break;
    case "AskUserQuestion": arg = Array.isArray(i.questions) && i.questions[0] ? i.questions[0].question : ""; break;
    case "PushNotification": arg = i.message; break;
    case "ExitPlanMode": case "EnterPlanMode": arg = ""; break; // the plan itself is its own item, never a clipped line
    case "ReportFindings": arg = Array.isArray(i.findings) ? `${i.findings.length} finding${i.findings.length === 1 ? "" : "s"}` : ""; break;
    case "Artifact": arg = [i.action, i.title].filter((v) => typeof v === "string" && v.trim()).join(": "); break;
    case "SendUserFile": arg = Array.isArray(i.files) ? i.files.map(basename).join(", ") : ""; break;
    default: {
      const first = Object.values(i).find((v) => typeof v === "string" && v.trim());
      arg = first || "";
    }
  }
  return oneLine(arg, 100);
}

function todoInProgress(input) {
  const todos = input && Array.isArray(input.todos) ? input.todos : null;
  if (!todos) return null;
  const t = todos.find((x) => x && x.status === "in_progress");
  return t ? oneLine(t.activeForm || t.content, 120) : "";
}

// The row's toolUseResult says whether an Agent call went to the background (2.1.285: status "async_launched",
// isAsync true, agentId = the <task-id> its notification carries). The launch text says "agentId: x" too.
function launchOf(tur, block) {
  const t = tur && typeof tur === "object" ? tur : {};
  const text = typeof block.content === "string" ? block.content
    : Array.isArray(block.content) ? block.content.map((b) => (b && typeof b.text === "string" ? b.text : "")).join("\n") : "";
  const async = t.status === "async_launched" || t.isAsync === true;
  const id = typeof t.agentId === "string" && t.agentId ? t.agentId : ((text.match(/agentId:\s*([\w-]+)/) || [])[1] || null);
  return async && id ? { async: true, agentId: id } : null;
}

// Background tasks (bgtasks.js): a Bash call with run_in_background (true, or the string "true") or a Monitor is bg: true; a
// TaskStop { task_id } / KillShell { shell_id } call names the task it ends as stopId. Its launch result carries
// toolUseResult.backgroundTaskId (2.1.285, measured 2026-11-05).
function bgOf(name, input) {
  const i = input && typeof input === "object" ? input : {};
  // hold: the shell holds a browser login (assistant-browser.mts hold …): the row's browser stands for it (lib/activity.js).
  // Only this boolean leaves; the command does not.
  if (name === "Bash" && (i.run_in_background === true || i.run_in_background === "true")) {
    return /assistant-browser\.mts\s+hold\b/.test(String(i.command || "")) ? { bg: true, hold: true } : { bg: true };
  }
  // A Monitor is a background task too (2026-11-14: the Integrator's monitor kept it "busy" through an account switch
  // and its row showed no task). Its launch result carries toolUseResult.taskId (measured 2026-11-14).
  if (name === "Monitor") return { bg: true };
  const stop = name === "TaskStop" ? i.task_id : name === "KillShell" || name === "KillBash" ? i.shell_id : null;
  return typeof stop === "string" && stop ? { stopId: stop } : {};
}
// Bash: backgroundTaskId; Monitor: taskId (read only for a call the tracker holds, bgtasks.js applyBgRow).
// An Artifact publish (measured 2026-12-14, 2.1.3xx): the row's toolUseResult is { url: "https://claude.ai/artifact/<id>",
// title, version, owned, … }. A read or a list carries its address elsewhere (read.url), so only a publish matches.
// The link otherwise lives only in the tool's result, which the chat never draws.
const PAGE_URL = /^https:\/\/claude\.ai\/artifact\/[A-Za-z0-9_-]{6,80}$/;
function pageOf(tur) {
  if (!tur || typeof tur !== "object" || typeof tur.url !== "string" || !PAGE_URL.test(tur.url) || typeof tur.version !== "string") return null;
  return { page: { url: tur.url, title: oneLine(typeof tur.title === "string" ? tur.title : "", 120) } };
}
const bgLaunchOf = (tur) => {
  if (!tur || typeof tur !== "object") return null;
  const id = typeof tur.backgroundTaskId === "string" && tur.backgroundTaskId ? tur.backgroundTaskId
    : typeof tur.taskId === "string" && tur.taskId && Number.isFinite(tur.timeoutMs) ? tur.taskId : null;
  return id ? { bgTaskId: id } : null;
};

// A refused tool call, or null. Measured on 2.1.285 (2026-11-04): the row's toolDenialKind is
// "automode-blocked" (text "Permission for this action was denied by the Claude Code auto mode classifier.
// Reason: [Self-Modification]. …"), "permission-rule" (text "Permission to use Bash [with command …] has been
// denied[ because …]." , or a PreToolUse hook's "… hook error: …", which is not the safety check) or
// "user-rejected" (the user's own No). Anything else: null.
function denialOf(kind, b) {
  const c = b.content;
  const t = (typeof c === "string" ? c : Array.isArray(c) ? c.map((x) => (x && typeof x.text === "string" ? x.text : "")).join(" ") : "")
    .replace(/^<tool_use_error>/, "").trim();
  const auto = /^Permission for this action was denied by the Claude Code auto mode classifier\b/.test(t);
  if (auto || kind === "automode-blocked") {
    const m = t.match(/\bReason:\s*\[([^\]\n]{1,80})\]/) || t.match(/\bReason:\s*([^.\n]{1,80})/);
    return oneLine(m ? m[1] : "blocked by the auto mode classifier", 100);
  }
  if (kind && kind !== "permission-rule") return null;
  const p = t.match(/^Permission to use ([\w.-]{1,40}) /);
  if (!p) return null;
  const why = t.match(/has been denied because ([^.\n]{1,80})/);
  return oneLine(why ? `${p[1]} denied: ${why[1]}` : `a permission rule denied ${p[1]}`, 100);
}

function userItems(content, tur, denialKind) {
  if (typeof content === "string") return userText(content, []);
  if (!Array.isArray(content)) return [];
  const texts = [], results = [];
  let images = 0;
  for (const b of content) {
    if (!b || typeof b !== "object") continue;
    if (b.type === "text" && typeof b.text === "string") texts.push(b.text);
    else if (b.type === "image") images++;
    else if (b.type === "tool_result" && typeof b.tool_use_id === "string") {
      const r = { kind: "result", toolId: b.tool_use_id, error: b.is_error === true, block: b };
      const denied = r.error ? denialOf(typeof denialKind === "string" ? denialKind : null, b) : null;
      if (denied) r.denied = denied;
      results.push(r);
    }
    // anything else: not part of the chat
  }
  // toolUseResult belongs to the row, so it is read only when the row holds one result (always, measured).
  for (const r of results) {
    const l = results.length === 1 && !r.error ? launchOf(tur, r.block) || bgLaunchOf(tur) || pageOf(tur) : null;
    delete r.block;
    if (l) Object.assign(r, l);
  }
  if (!texts.length && !images) return results;
  return [...results, ...userText(texts.join("\n\n"), images)];
}

// Text kept as typed inside a markdown code block; the fence is longer than any run of backticks in it.
function fenced(s) {
  const run = (String(s).match(/`+/g) || []).reduce((n, x) => Math.max(n, x.length), 0);
  const f = "`".repeat(Math.max(3, run + 1));
  return f + "\n" + s + "\n" + f;
}
// An agent's <result> that only says its report came as a message (measured 2026-12-11): nothing to open.
const HANDED_BACK = /^This agent's report was delivered to you as a message\b/;

function userText(text, images) {
  const t = String(text).trim();
  const imgCount = typeof images === "number" ? images : 0;
  if (!t && !imgCount) return [];
  if (t.startsWith("<task-notification>")) {
    const tag = (n) => ((t.match(new RegExp(`<${n}>([^<]*)</${n}>`)) || [])[1] || "").trim() || null;
    const taskId = tag("task-id"), toolUseId = tag("tool-use-id");
    const out = taskId || toolUseId ? [{ kind: "taskdone", taskId, toolUseId }] : [];
    const summary = t.match(/<summary>([\s\S]*?)<\/summary>/);
    if (summary) {
      // The line opens to the notice's own text when it holds more than the line shows: the whole summary, a
      // Monitor's <event> lines (kept as typed, in a code block) and an agent's <result> (ruled 2026-12-11).
      const full = unxml(summary[1]).trim(), text = oneLine(full, 100);
      const inner = (n) => unxml((t.match(new RegExp(`<${n}>([\\s\\S]*)</${n}>`)) || [])[1] || "").trim();
      const event = inner("event"), result = inner("result");
      const parts = [full];
      if (event) parts.push(fenced(event));
      if (result && !HANDED_BACK.test(result)) parts.push(result);
      const more = parts.length > 1 || oneLine(full, Infinity) !== text;
      out.push({ kind: "note", text, ...(more ? { body: parts.join("\n\n").slice(0, PEER_BODY_MAX) } : {}) });
    }
    return out;
  }
  if (INJECTED.test(t)) return [];
  // A bare /exit is a restart's (Control Room's restarter types it; his own ends the chat anyway): never a line in the
  // chat (field report 2026-12-22: home's bounced /exits showed on his phone).
  if (/^(?:\/exit|<command-name>\/exit<\/command-name>(?:\s*<command-message>exit<\/command-message>)?(?:\s*<command-args>\s*<\/command-args>)?)\s*$/.test(t)) return [];
  if (/^\/[a-z][\w:-]*(\s|$)/i.test(t) && t.length < 200) return [{ kind: "note", text: oneLine(t, 100) }]; // a typed slash command
  const cmd = t.match(/^<command-name>([^<]*)<\/command-name>/);
  // With its args, as typed ("/clear Go"): the app's pending echo of the send matches on the whole line, so a bare
  // "/clear" left the typed one stuck above the live line for 10 minutes (the user, 2026-11-24 11:06 AM CST).
  const args = (t.match(/<command-args>([^<]*)<\/command-args>/) || [])[1];
  if (cmd) return [{ kind: "note", text: oneLine(cmd[1] + (args && args.trim() ? " " + args.trim() : ""), 100) }];
  if (/^\[Request interrupted by user/.test(t)) return [{ kind: "note", text: "Interrupted" }];
  // An agent's message from a linked Mac (addons/link/lib-agentsend.js tagLine; SPEC "Agents' messages across Macs"):
  // Control Room typed it into the box, so the row is a user row. It is drawn as a quiet "Message from W on Laptop"
  // line that opens to its words, and counts as a peer's message everywhere: never the user's bubble or the user's word.
  // The new label carries the same thing as "[Control Room · from W on Laptop: Message]\n<words>" (lib/buttontag.js crParse).
  const far = FAR_TAG.exec(t), cr = far ? null : Button.crParse(t);
  if (far || (cr && cr.source === "agent")) {
    const body = far ? t.slice(far[0].length).trim() : cr.body, who = far ? `${far[1]} on ${far[2]}` : cr.from;
    return [{ kind: "note", peer: true, text: "Message from " + who, from: who, head: oneLine(body.split("\n").find((l) => l.trim()) || "", 120), body: body.slice(0, PEER_BODY_MAX) }];
  }
  // A button's send (lib/buttontag.js): the tag is taken off here, once, so everything that finds a message by its
  // opening words (the compact gate, broadcast replies, the robots' fix, the pending echo) reads the text alone.
  const bt = Button.parse(t);
  if (bt) return [{ kind: "user", text: clip(bt.body, MAX_TEXT), images: imgCount, button: { name: bt.name, his: bt.his, ...(bt.source ? { source: bt.source } : {}) } }];
  return [{ kind: "user", text: clip(t, MAX_TEXT), images: imgCount }];
}

// Claude Code's own way to show the user a file, SendUserFile { files: [path…], caption? }, is the primary signal
// (his 12-07: read its own way; `[file:<path>]` lines stay the fallback). It becomes a reply of its caption and one
// `[file:<path>]` line per path, so main's file swap (main/chatfiles.js rewrite) draws the same cards with the
// same checks (under his home, nothing secret-looking). A relative path is read from the folder the agent ran in
// (cwd, the transcript row's own; a field report 2026-12-14: two relative paths drew no card), "." and ".." folded
// the way a shell would. With no folder, a relative path is left out, as an odd one always is; none left → null.
const SENT_MAX = 20;
function sentPath(p, cwd) {
  if (typeof p !== "string" || !p || /[\]\r\n\0]/.test(p) || p.length >= 4096) return null;
  if (!p.startsWith("/")) {
    if (typeof cwd !== "string" || !cwd.startsWith("/") || p.startsWith("~")) return null;
    p = cwd + "/" + p;
  }
  const out = [];
  for (const s of p.split("/")) {
    if (s === "" || s === ".") continue;
    if (s === "..") { if (!out.length) return null; out.pop(); } else out.push(s);
  }
  return out.length ? "/" + out.join("/") : null;
}
function sentFiles(name, input, cwd) {
  if (name !== "SendUserFile" || !input || typeof input !== "object" || !Array.isArray(input.files)) return null;
  const lines = input.files.map((p) => sentPath(p, cwd)).filter(Boolean).slice(0, SENT_MAX).map((p) => `[file:${p}]`);
  if (!lines.length) return null;
  const caption = typeof input.caption === "string" ? clip(input.caption.trim(), 2000) : "";
  return { kind: "assistant", text: (caption ? caption + "\n\n" : "") + lines.join("\n") };
}

// A file the agent opened for the user with the shell's own `open <one file>` (no flags, nothing chained): on the Mac it
// opens; on the phone nothing shows. The same card as a sent file, for the kinds a person looks at (lib/chatfiles.js
// SHOWN_EXT, kept equal by test). → the reply item, or null.
const OPEN_RE = /^\s*open\s+(?:"([^"\n$`\\]{1,4000})"|'([^'\n]{1,4000})'|([^\s"'$`\\;&|<>*?(){}-][^\s"'$`\\;&|<>*?(){}]{0,4000}))\s*$/;
const SHOWN_EXT = /\.(png|jpe?g|gif|webp|avif|pdf|html?|csv|tsv|xlsx?|docx?|pptx?|mov|mp4)$/i;
function openedFile(name, input, cwd) {
  if (name !== "Bash" || !input || typeof input.command !== "string") return null;
  const m = OPEN_RE.exec(input.command), arg = m && (m[1] || m[2] || m[3]);
  const p = arg && !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(arg) && sentPath(arg, cwd); // an address (https:, file:) is no file
  return p && SHOWN_EXT.test(p) ? { kind: "assistant", text: `[file:${p}]` } : null;
}

// What an agent does for the user on its own, each read as its own item (ruled 2026-12-14: read what an agent does,
// never tell it how). Shapes measured in real transcripts 2026-12-14:
//   PushNotification { message, status }            → notice
//   ExitPlanMode { plan, planFilePath, … }          → plan (its result: approved, or is_error with his words)
//   ReportFindings { level, findings: [{ file, line, summary, failure_scenario, severity?, short_summary?,
//                    category?, verdict?, outcome? }] } → findings
const FINDINGS_MAX = 32;
const SEVERITY = new Set(["important", "pre_existing", "nit"]), OUTCOME = new Set(["fixed", "skipped", "no_change_needed"]);
function ownItems(b) {
  const i = b.input && typeof b.input === "object" ? b.input : {};
  if (b.name === "PushNotification" && typeof i.message === "string" && i.message.trim()) return [{ kind: "notice", text: clip(i.message.trim(), 2000) }];
  if (b.name === "ExitPlanMode" && typeof i.plan === "string" && i.plan.trim()) return [{ kind: "plan", text: clip(i.plan.trim(), MAX_TEXT), toolId: typeof b.id === "string" ? b.id : null }];
  if (b.name === "ReportFindings" && Array.isArray(i.findings)) {
    const str = (v, n) => (typeof v === "string" ? clip(v.trim(), n) : "");
    const list = i.findings.filter((f) => f && typeof f === "object").slice(0, FINDINGS_MAX).map((f) => ({
      file: oneLine(str(f.file, 400), 400), line: Number.isInteger(f.line) && f.line > 0 ? f.line : 0,
      title: oneLine(str(f.short_summary, 200), 200), text: str(f.summary, 2000), why: str(f.failure_scenario, 4000),
      severity: SEVERITY.has(f.severity) ? f.severity : "", outcome: OUTCOME.has(f.outcome) ? f.outcome : "",
      verdict: f.verdict === "CONFIRMED" || f.verdict === "PLAUSIBLE" ? f.verdict : "", category: oneLine(str(f.category, 40), 40),
    })).filter((f) => f.text || f.title);
    return [{ kind: "findings", level: oneLine(str(i.level, 20), 20), list, more: Math.max(0, i.findings.length - FINDINGS_MAX) }];
  }
  return [];
}

function assistantItems(content, cwd) {
  if (typeof content === "string") return content.trim() ? [{ kind: "assistant", text: clip(content.trim(), MAX_TEXT) }] : [];
  if (!Array.isArray(content)) return [];
  const out = [];
  for (const b of content) {
    if (!b || typeof b !== "object") continue;
    if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
      out.push({ kind: "assistant", text: clip(b.text.trim(), MAX_TEXT) });
    } else if (b.type === "thinking" || b.type === "redacted_thinking") {
      const text = typeof b.thinking === "string" ? b.thinking.trim() : "";
      out.push({ kind: "thinking", ms: 0, text: clip(text, MAX_THINKING) });
    } else if (b.type === "tool_use" && typeof b.name === "string") {
      const tool = { kind: "tool", name: toolName(b.name), summary: toolSummary(b.name, b.input), toolId: typeof b.id === "string" ? b.id : null };
      Object.assign(tool, bgOf(b.name, b.input));
      // A foreground command's own text, for the live card under its description (chat.js, SPEC § Run in background).
      if (b.name === "Bash" && b.input && typeof b.input.command === "string") tool.command = oneLine(b.input.command, 300);
      // A send's address (main turns it into peerKey) and whether it asked to hear back (fold.js: "Waited on B").
      if (b.name === "SendMessage" && b.input && typeof b.input === "object") {
        tool.to = oneLine(b.input.to || b.input.recipient || "", 120);
        tool.asks = b.input.notify_when_idle === true;
      }
      out.push(tool);
      const sent = sentFiles(b.name, b.input, cwd) || openedFile(b.name, b.input, cwd);
      if (sent) out.push(sent);
      out.push(...ownItems(b));
      if (b.name === "TodoWrite") {
        const todo = todoInProgress(b.input);
        if (todo !== null) out.push({ kind: "todo", text: todo });
      }
    }
    // server tool blocks, unknown: skipped
  }
  return out;
}

// A peer's message as a note. from: the sender's session name; head: the first line of what it sent (the
// flush view reads the Integrator's "flush N: full" line from it). Body from origin.body, else the
// <cross-session-message> (or <agent-message>) wrapper in the text.
// body: the whole message (trimmed, at most PEER_BODY_MAX chars), which the chat's note line opens to show.
// A sub agent's hand-back (origin.handback, a body opening "[Subagent hand-back]", or a sender that is a bare agent
// id such as "ac5e12bedb17a7963" with no name; measured 2026-09-22) reads "Message from sub agent", never as a lane.
const PEER_BODY_MAX = 20000;
const HANDBACK_TAG = "[Subagent hand-back]";
const AGENT_ID_RE = /^[0-9a-f]{12,40}$/i;
function isHandback(org, body, text) {
  if (org.handback === true || body.trimStart().startsWith(HANDBACK_TAG)) return true;
  if (typeof org.name === "string" && org.name.trim()) return false;
  const sender = String(org.from || org.senderTaskId || (String(text ?? "").match(/<agent-message\b[^>]*\bfrom="([^"]*)"/) || [])[1] || "");
  return AGENT_ID_RE.test(sender);
}
// A message with no sender name (C's lane_asks relay, `lane-ask-lane.mts`, sends from a script: origin.from
// "unknown"; measured 2026-11-13) is named from its own opening: "The thread session on mail thread …" → Thread
// agent (the sidebar's name for it), "The user's desk session …" → Desk agent.
// Measured 2026-12-11 (7 days of transcripts): the opening is "Request for Lane X." / "Request for the Assistant." /
// "Lane ask for Lane X.", then at most one "Lane B handed this on to you: …" line, then "The thread session …" /
// "A thread session …" / "His desk session …"; the browser keeper's "Your hold on <slot> ended: …" → Browser hold.
function unnamedSender(body) {
  const b = String(body ?? "").slice(0, 2000);
  const m = b.match(/^\s*(?:Request|Lane ask) for (?:Lane \w+|the Assistant)\.[^\n]*\n(?:\s*Lane \w+ handed this on to you:[^\n]*\n)?\s*(The thread session|A thread session|His desk session)\b/);
  if (m) return m[1] === "His desk session" ? "Desk agent" : "Thread agent";
  if (/^\s*Your hold on \S+ ended:/.test(b)) return "Browser hold";
  return "";
}
function peerNote(org, text, bare) {
  const wrapped = String(text ?? "").match(/<(cross-session-message|agent-message)\b[^>]*>\n?([\s\S]*?)(?:<\/\1>|$)/);
  // bare: a mid-turn (queued) message's prompt is the body itself, with no wrapper.
  // No wrapper at all (a script's relay, measured 2026-12-11: the text is "Another Claude session sent a message:" and
  // then the message): the rest is the body, so the line is named from it and opens to show it.
  const plain = String(text ?? "").match(/^\s*Another Claude session sent a message:\s*\n([\s\S]*)$/);
  const body = typeof org.body === "string" ? org.body : wrapped ? wrapped[2] : bare ? String(text ?? "") : plain ? plain[1] : "";
  const head = oneLine(body.split("\n").find((l) => l.trim()) || "", 120);
  const sub = isHandback(org, body, text);
  return { kind: "note", peer: true, text: "Message from " + (sub ? "sub agent" : oneLine(org.name || unnamedSender(body) || "another agent", 40)),
    from: !sub && typeof org.name === "string" ? oneLine(org.name, 40) : "", head, body: body.trim().slice(0, PEER_BODY_MAX) };
}

function metaUserItems(o, msg) {
  // Meta rows are skipped, except what another agent sent: a peer message or an idle notice.
  const org = o.origin, c = msg.content;
  const text = typeof c === "string" ? c : Array.isArray(c) ? ((c.find((b) => b && b.type === "text") || {}).text || "") : "";
  if (org && org.kind === "peer") return [peerNote(org, text)];
  if (String(text).trimStart().startsWith(IDLE_NOTICE)) return [idleNote(text)];
  return [];
}

// Claude Code's idle notice: '[Cross-session idle notice] "C: Mail", which you asked to be notified about, is idle now
// — …' (measured 2026-11-05; the quoted name can be a uds: address). from: that name (it ends a wait on that peer).
function idleNote(text) {
  const m = String(text).match(/^\s*\[Cross-session idle notice\]\s*"([^"]*)"/);
  return { kind: "note", peer: true, idle: true, text: (m ? oneLine(m[1], 40) : "Another agent") + " went idle", from: m ? oneLine(m[1], 120) : "" };
}

// Tokens in the context window after this reply: everything sent in plus what was written out.
function contextTokens(u) {
  if (!u || typeof u !== "object") return 0;
  const n = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return n(u.input_tokens) + n(u.cache_creation_input_tokens) + n(u.cache_read_input_tokens) + n(u.output_tokens);
}

function rowItems(o) {
  if (o.isSidechain) return [];
  if (o.type === "permission-mode" && typeof o.permissionMode === "string") return [{ kind: "mode", mode: o.permissionMode }];
  if (o.type === "system" && o.subtype === "compact_boundary") return [{ kind: "note", text: "Compacted" }];
  if (o.type === "system" && o.subtype === "stop_hook_summary") {
    // Written once the Stop hooks finish. A hook error (the project's canon-gates "Not ready yet…") blocks the stop:
    // the turn goes on, and a later summary ends it.
    const ts = Date.parse(o.timestamp);
    const out = [{ kind: "stophook", blocked: Array.isArray(o.hookErrors) && o.hookErrors.length > 0, ...(Number.isFinite(ts) ? { ts } : {}) }];
    // What the hook sent back is shown: a quiet line that opens to its text (ruled 2026-12-11; it was drawn nowhere).
    // hook: true, so main never reads it as the lane working again (LIMIT_ENDERS).
    const said = (Array.isArray(o.hookErrors) ? o.hookErrors : []).filter((e) => typeof e === "string" && e.trim()).map((e) => e.trim()).join("\n\n");
    if (said) out.push({ kind: "note", text: "Stop hook feedback", hook: true, body: said.slice(0, PEER_BODY_MAX) });
    return out;
  }
  if (o.type === "system" && o.subtype === "scheduled_task_fire") {
    // The row carries the start of the task's own prompt (measured 2026-12-11): the line opens to it.
    const said = typeof o.prompt === "string" ? o.prompt.trim() : "";
    return [{ kind: "note", text: "Scheduled check-in", ...(said ? { body: said.slice(0, PEER_BODY_MAX) } : {}) }];
  }
  const msg = o.message && typeof o.message === "object" ? o.message : null;
  if (o.type === "user" && o.isCompactSummary) return []; // the summary a compact feeds back in; "Compacted" marks it
  if (o.type === "user" && msg) {
    const items = o.isMeta ? metaUserItems(o, msg) : userItems(msg.content, o.toolUseResult, o.toolDenialKind);
    // A session that began with /clear writes no permission-mode row (measured 2026-11-14: 9 of 14 transcripts had
    // none); its prompt rows carry the mode instead.
    return typeof o.permissionMode === "string" && o.permissionMode ? [{ kind: "mode", mode: o.permissionMode }, ...items] : items;
  }
  if (o.type === "assistant" && msg && !o.isMeta) {
    // The plan-limit notice ends the turn: a quiet note, never a reply (it would become the row's preview).
    const limit = limitOfRow(o);
    if (limit) { const ts = Date.parse(o.timestamp); return [{ kind: "note", text: noticeText(limit, Number.isFinite(ts) ? ts : Date.now()), limit }]; }
    const out = assistantItems(msg.content, o.cwd);
    // The folder the agent ran in, for main's picture swap (main/chatfiles.js rewrite): not enumerable, so it is never
    // copied into what a page receives (structured clone and JSON both skip it).
    if (typeof o.cwd === "string" && o.cwd.startsWith("/")) for (const it of out) if (it.kind === "assistant") Object.defineProperty(it, "cwd", { value: o.cwd, enumerable: false });
    if (typeof msg.model === "string" && msg.model && !msg.model.startsWith("<")) out.push({ kind: "model", model: msg.model });
    const tokens = contextTokens(msg.usage);
    if (tokens) {
      // usage, msg (the reply's id) and ts feed the daily recap (lib/recap.js); numbers only.
      const u = msg.usage, n = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0), ts = Date.parse(o.timestamp);
      out.push({ kind: "ctx", tokens, usage: { input: n(u.input_tokens), cacheWrite: n(u.cache_creation_input_tokens),
        cacheRead: n(u.cache_read_input_tokens), output: n(u.output_tokens) },
        ...(typeof msg.id === "string" ? { msg: msg.id } : {}), ...(Number.isFinite(ts) ? { ts } : {}) });
    }
    return out;
  }
  if (o.type === "attachment" && o.attachment && o.attachment.type === "queued_command") return queuedItems(o.attachment);
  if (o.type === "api-request-blob") return echoItems(o);
  return []; // other attachments, system, summary, file-history-*, and every type not known yet
}

// A message sent while the agent was mid-turn is absorbed as a queued_command attachment, not a user row.
function queuedItems(a) {
  if (typeof a.prompt !== "string") return [];
  if (a.prompt.trimStart().startsWith(IDLE_NOTICE)) return [idleNote(a.prompt)];
  if (a.commandMode === "task-notification") return userText(a.prompt, 0);
  if (a.commandMode !== "prompt") return [];
  const kind = a.origin && a.origin.kind;
  if (kind === "human") return userText(a.prompt, 0).map((it) => (it.kind === "user" ? { ...it, midTurn: true } : it));
  if (kind === "peer") return [peerNote(a.origin, a.prompt, true)];
  return [];
}

// The same mid-turn message as the model saw it: an api-request-blob user row (no timestamp, no uuid) whose text block
// wraps it as MIDTURN_HEAD + message + a fixed explanation. 2.1.322 also writes the queued_command twin just before it
// (measured 12-08); a keeper's 2.1.332 transcript showed only this row, so the app's send stayed dimmed "pending" for
// 10 minutes. An "echo" item: lib/fold.js shows it only when no twin sits beside it. Other readers ignore the kind.
const MIDTURN_HEAD = "The user sent a new message while you were working:\n";
const MIDTURN_TAIL = "\n\nThis is how Claude Code surfaces messages the user sends mid-turn";
function echoItems(o) {
  const msg = o.message;
  if (!msg || msg.role !== "user" || !Array.isArray(msg.content)) return [];
  const out = [];
  msg.content.forEach((b, n) => {
    if (!b || b.type !== "text" || typeof b.text !== "string" || !b.text.startsWith(MIDTURN_HEAD)) return;
    let body = b.text.slice(MIDTURN_HEAD.length);
    const end = body.lastIndexOf(MIDTURN_TAIL);
    if (end >= 0) body = body.slice(0, end);
    if (body.trimStart().startsWith("<")) return; // a peer's or a task's message, never his
    for (const it of userText(body, 0)) {
      if (it.kind !== "user") continue;
      out.push({ ...it, kind: "echo", ...(typeof o.hash === "string" ? { id: "echo:" + o.hash.slice(0, 16) + ":" + n } : {}) });
    }
  });
  return out;
}

function parseRow(line) {
  if (typeof line !== "string" || !line.trim()) return null;
  let o;
  try { o = JSON.parse(line); } catch { return null; }
  return o && typeof o === "object" && !Array.isArray(o) ? o : null;
}

const RENDERED = new Set(["user", "assistant", "tool", "thinking", "note", "result", "echo", "notice", "plan", "findings"]);

function stamp(items, o) {
  const ts = Date.parse(o.timestamp);
  items.forEach((it, n) => {
    if (!RENDERED.has(it.kind)) return;
    if (Number.isFinite(ts)) it.ts = ts;
    if (typeof o.uuid === "string") it.id = o.uuid + ":" + n;
  });
  return items;
}

// One raw line in, zero or more items out.
function parseLine(line) {
  const o = parseRow(line);
  if (!o) return [];
  try { return stamp(rowItems(o), o); } catch { return []; }
}

// Several lines in order. ctx carries the previous main-chain row's time across calls, so a thinking
// block gets ms = its row's time minus the row before it (Claude Code writes the row when the block ends).
function parseLines(lines, ctx = {}) {
  const out = [];
  for (const line of lines || []) {
    const o = parseRow(line);
    if (!o) continue;
    let items = [];
    try { items = stamp(rowItems(o), o); } catch { items = []; }
    const ts = Date.parse(o.timestamp);
    for (const it of items) {
      if (it.kind === "thinking" && Number.isFinite(ts) && ctx.prevTs) it.ms = Math.max(0, ts - ctx.prevTs);
      out.push(it);
    }
    if (!o.isSidechain && Number.isFinite(ts)) ctx.prevTs = ts;
  }
  return out;
}

// Splits a chunk into complete lines and parses each. Used for the initial tail window.
function parseChunk(text) {
  const items = [];
  for (const line of String(text ?? "").split("\n")) items.push(...parseLine(line));
  return items;
}

module.exports = { FAR_TAG, parseLine, parseLines, parseChunk, toolSummary, toolName, SHOWN_EXT };
