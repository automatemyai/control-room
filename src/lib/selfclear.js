"use strict";
const { crHome } = require("./home"); // the app's home folder (lib/home.js)
// Self-clear (SPEC "Self-clear"): an agent that grows big writes a handoff note and clears itself, so a fresh session
// picks the work up from the note instead of paying for the whole history every turn. Pure rules, shared by the advice
// hook (hooks/cr-context.mjs), the clear runner (hooks/cr-clear.mjs), the ring (main.js) and the Clear button
// (main/clearlane.js). Nothing here reads a file or a clock it was not handed.

const DEFAULT_CLEAR_AT = 250000;
const MIN_CLEAR_AT = 50000;
const MAX_CLEAR_AT = 2000000;
// The four bands, as parts of clearAt: 100k / 150k / 200k / 250k at the default.
const FRACTIONS = [0.4, 0.6, 0.8, 1];

// config.json's selfClear → { on, clearAt }. Unset or malformed = off (a user before the keeper's step sees no change).
function settings(cfg) {
  const s = cfg && typeof cfg === "object" ? cfg.selfClear : null;
  if (!s || typeof s !== "object") return { on: false, clearAt: DEFAULT_CLEAR_AT };
  const n = s.clearAt;
  const clearAt = Number.isInteger(n) && n >= MIN_CLEAR_AT && n <= MAX_CLEAR_AT ? n : DEFAULT_CLEAR_AT;
  return { on: s.on === true, clearAt };
}

// The bands in tokens: a listed project's own list (selfClear.projects[dir].bands), else the four fractions of clearAt.
// Either argument may be the list itself, so every caller passes what it has.
const bands = (clearAt = DEFAULT_CLEAR_AT) => (Array.isArray(clearAt) ? clearAt.slice() : FRACTIONS.map((f) => Math.round(f * clearAt)));
const k = (n) => Math.round(n / 1000);

// A project's own band list: 1 to 4 whole token counts, strictly rising, each within MIN/MAX_CLEAR_AT; else null.
// The last one is that project's clear point. Fewer than four drop the mildest steps: the top band always means
// "clear now, unasked", the one under it "clear now" (ask first when the user is here), and so on down (bandLevel).
function bandList(v) {
  if (!Array.isArray(v) || v.length < 1 || v.length > FRACTIONS.length) return null;
  for (let i = 0; i < v.length; i++) {
    if (!Number.isInteger(v[i]) || v[i] < MIN_CLEAR_AT || v[i] > MAX_CLEAR_AT || (i && v[i] <= v[i - 1])) return null;
  }
  return v.slice();
}

// 0..n: how many bands the size has reached (n = 4 at the default, a project's list length otherwise).
function band(tokens, clearAt = DEFAULT_CLEAR_AT) {
  if (typeof tokens !== "number") return 0;
  return bands(clearAt).filter((b) => tokens >= b).length;
}
// The band reached, on the four-step scale the advice speaks (0 = nothing yet, 4 = clear now unasked).
function bandLevel(tokens, clearAt = DEFAULT_CLEAR_AT) {
  const b = band(tokens, clearAt);
  return b ? b + FRACTIONS.length - bands(clearAt).length : 0;
}
// The four-step scale's thresholds in tokens, null for a step a short list leaves out: [piece, step, now-away, now].
function levelBands(clearAt = DEFAULT_CLEAR_AT) {
  const B = bands(clearAt), pad = FRACTIONS.length - B.length;
  return FRACTIONS.map((_, i) => (i < pad ? null : B[i - pad]));
}

// The size of the context now: the last API call's input (fresh + cache read + cache write), read from the
// transcript's lines newest first. Right after a compact the last usage predates it, so the compact's own figure wins.
function contextTokens(lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    const raw = lines[i];
    if (!raw || (raw.indexOf('"usage"') < 0 && raw.indexOf('"compact_boundary"') < 0)) continue;
    let e;
    try { e = JSON.parse(raw); } catch { continue; }
    if (e && e.subtype === "compact_boundary") { const p = e.compactMetadata && e.compactMetadata.postTokens; return typeof p === "number" ? p : null; }
    const u = e && e.type === "assistant" && e.message && e.message.usage;
    if (u) return (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
  }
  return null;
}

// Switchboard's lifecycle lines (the ring's notes message, a wake line, the update queue's wake — lib/updatequeue.js
// WAKE_LINE —, a refusal) and the button tag before them; tagged ("[Cleared] …", 12-16) or the untagged lines before.
const LIFECYCLE = /^\s*(?:(?:\[button:[^\]\n]*\]|\[(?:Control Room|Switchboard) · [^\]\n]*\])\s*\n\s*)?(\[(?:Control Room|Switchboard) · [^\]\n]*: (?:Clear|Compact|Cleared|Compacted|Clear refused|Clear held|Reply not seen|Updated)(?:, his words)?\]\s*\n|Before you (compact|clear)\b|\[(?:Cleared|Compacted|Clear refused|Updated)\]\s|Compacted\. Resume from your notes\.|Cleared\. Read your handoff note and continue\.|Cleared\. The user's last message may still be waiting|Restarted on the newer Claude Code\. Continue where you left off\.|Clear refused:)/;
const PEER = /<cross-session-message\b|<task-notification>|\[SYSTEM NOTIFICATION/;
const promptKind = (prompt) => (LIFECYCLE.test(prompt || "") ? "lifecycle" : PEER.test(prompt || "") ? "peer" : "human");

// selfClear.projects (move list R1, ruled 2026-12-16): a project that had its own self-clear copy is served by this one,
// with its own note path and words. { "<absolute project dir>": { note: "tmp/handoff/{name}.md" (relative to the dir, or
// absolute; {name} = the agent's note name), heads?: the note's headings after IN FLIGHT, rules?: a doc the advice points
// at, flush?: the name whose "flush N: …" messages mean a flush is running (addons/flush/lib.js inFlush), bands?: its own
// band list in tokens (bandList; unset or malformed = the four fractions of clearAt), reads?: the docs an agent reads in
// full after a clear, compact or resume before it may Edit, Write or SendMessage (hooks/cr-canon.mjs; paths relative to
// the dir, {name} allowed; readList) } }.
const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
// A project's read list: relative paths inside the project, at most 12; anything else dropped. → array or null.
function readList(v) {
  if (!Array.isArray(v)) return null;
  const out = v.map(str).filter((p) => p && !p.startsWith("/") && !p.split("/").includes("..")).slice(0, 12);
  return out.length ? out : null;
}
function projectsOf(cfg) {
  const p = cfg && typeof cfg === "object" && cfg.selfClear && typeof cfg.selfClear === "object" ? cfg.selfClear.projects : null;
  if (!p || typeof p !== "object") return [];
  const out = [];
  for (const [dir, e] of Object.entries(p)) {
    if (!dir.startsWith("/") || !e || typeof e !== "object" || !str(e.note) || !e.note.includes("{name}")) continue;
    out.push({ dir: dir.replace(/\/+$/, "") || "/", note: str(e.note), heads: str(e.heads), rules: str(e.rules), flush: str(e.flush), bands: bandList(e.bands), reads: readList(e.reads) });
  }
  return out;
}
// The listed project a working folder is in (the deepest listed folder), or null.
function projectFor(projects, cwd) {
  if (typeof cwd !== "string") return null;
  let best = null;
  for (const p of projects || []) if ((cwd === p.dir || cwd.startsWith(p.dir + "/")) && (!best || p.dir.length > best.dir.length)) best = p;
  return best;
}
// What one session's bands are measured against: its listed project's band list, else the clear point. Pass it as
// advice/band/bands' clearAt.
const scaleFor = (sc, project) => (project && project.bands) || (sc && sc.clearAt) || DEFAULT_CLEAR_AT;
// The note an agent writes before it clears: Switchboard's folder, or the listed project's pattern.
function notePathFor({ home, name, project = null }) {
  if (!name) return null;
  if (!project) return `${crHome(home)}/handoff/${name}.md`;
  const rel = project.note.split("{name}").join(name);
  return rel.startsWith("/") ? rel : `${project.dir}/${rel}`;
}
// A project with a context hook of its own keeps it unless it is listed (a keeper on another Mac never gets two voices).
const served = ({ listed, ownHook }) => Boolean(listed) || !ownHook;

// Free to clear: idle, idle with background shells, or a turn that ended (Stop) with background tasks still running
// (the project copy's rule: a Monitor or watcher left running keeps the record "busy" after the turn ended).
const quiet = (status, turn) => status === "idle" || status === "shell" || Boolean(turn && turn.event === "Stop" && turn.bg > 0);
// A session's newest turn event in events.jsonl: { event, ts, bg } or null.
function lastTurn(lines, sid) {
  let t = null;
  for (const l of lines) {
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    if (!e || e.session_id !== sid || (e.event !== "UserPromptSubmit" && e.event !== "Stop")) continue;
    t = { event: e.event, ts: e.ts, bg: Number(e.bg_tasks != null ? e.bg_tasks : e.extra && e.extra.bg_tasks) || 0 };
  }
  return t;
}

const DEFAULT_HEADS = "OPEN QUESTIONS, UNSAVED WORK";
// The command an agent runs to clear itself, and the note it writes first. clearCmd: the shell line that starts
// hooks/cr-clear.mjs; notePath: absolute; heads, rules: the listed project's words.
function clearSteps({ clearCmd, notePath, heads = null, rules = null }) {
  return `write \`${notePath}\` now, even if nothing changed (line 1 \`CURRENT TASK: …\`, or \`CURRENT TASK: none\` when idle; ` +
    `then NEXT STEP, IN FLIGHT with each output file, ${heads || DEFAULT_HEADS}), then as your last COMMAND run ` +
    `\`${clearCmd}\` in the FOREGROUND (it detaches, prints STARTED and waits for your turn to end; add \`--yes\` when the user just said yes). ` +
    "`REFUSED <why>` → fix it and run it again this turn. Only THEN write your reply, with no command after it: text you write before a command is " +
    "hidden from the user. The note is not a reply: the user never sees it, and it never says you told or gave them something in this reply; it says what is still owed. Anything FOR the user " +
    "(steps, an answer, a question) goes in this reply in full, never only in the note, and never \"see above\" for text not already on screen. If their " +
    "last message has no answer on screen yet, this reply gives it in full first (the answer, or your question to them). " +
    "End that reply with `Clearing now — back on <next step>.` or " +
    "`Clearing now — idle after.` Never compact yourself; never ask the user to type /clear." + (rules ? ` Rules: ${rules}.` : "");
}

// Mid-flush the clear is part of the cycle, never the user's question (the project copy's rule, 2026-11-06/11-10).
function flushAdvice({ b, head, clearCmd, notePath }) {
  if (b >= 2) return `${head} and a flush is running: if you still have flush work, clear NOW at this step boundary so you keep helping: ` +
    `write \`${notePath}\` (the flush number, your part, the step you are on), then run \`${clearCmd} --flush-mid\` in the FOREGROUND. ` +
    `Never ask the user. Nothing left but the sign-off? Sign off with \`${clearCmd} --flush-end\` instead.`;
  return `${head}, but a flush is running: do NOT ask the user to clear or compact, and do not clear yourself mid-step. Finish your ` +
    `flush step; at your sign-off clear yourself with \`${clearCmd} --flush-end\`, then end with the bare line "Ready to clear."`;
}

// The advice for this size, or null. clearAt: the clear point, or a project's band list. human: the user wrote this
// prompt. flushing: a flush is running (inFlush).
function advice({ tokens, clearAt = DEFAULT_CLEAR_AT, human = false, clearCmd, notePath, heads = null, rules = null, flushing = false }) {
  if (typeof tokens !== "number") return null;
  const b = bandLevel(tokens, clearAt), B = levelBands(clearAt).map((n) => (n == null ? null : k(n))), steps = clearSteps({ clearCmd, notePath, heads, rules });
  const head = `Context: ~${k(tokens)}k tokens`;
  if (flushing) return b ? flushAdvice({ b, head, clearCmd, notePath }) : null;
  if (b >= 4) return `${head}, past ${B[3]}k. Clear yourself now, unasked: finish the tool call in flight (never mid-edit), answer the user's last message in this reply if it has no answer on screen yet, put any open question to them in this reply and in the note, then ${steps}`;
  if (human) {
    if (b === 3) return `${head}, past ${B[2]}k and the user is here. Finish this step, end the turn asking them "Can I clear?", then start the clear anyway: it holds until your note is newer than their last message. To clear: ${steps}`;
    if (b === 2) return `${head}, past ${B[1]}k and the user is here. End this turn asking them "Can I clear?" Ask each turn until they answer. On their yes: ${steps}`;
    if (b === 1) return `${head}, past ${B[0]}k and the user is here. If this message starts a new topic, end your reply asking them "Can I clear first?" Otherwise carry on. On their yes: ${steps}`;
    return null;
  }
  if (b === 3) return `${head}, past ${B[2]}k. Clear now: finish the tool call in flight (never mid-edit), then ${steps}`;
  if (b === 2) return `${head}, past ${B[1]}k. Clear at your next step boundary (one edit and its check, one test run), mid-piece included: ${steps}`;
  if (b === 1) return `${head}, past ${B[0]}k. At your next piece boundary, clear first if the next piece does not need what is in context: ${steps}`;
  return null;
}

// The note's file name from the agent's window name: letters, digits, dot, dash, underscore; lower case.
function noteName(windowName) {
  const s = String(windowName || "").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|-+$/g, "").slice(0, 60);
  return s || null;
}

// Wake only an agent that is mid-task: line 1 alone decides.
const noteIdle = (text) =>
  /^CURRENT TASK:\s*(none|nothing|idle|waiting|n\/a|no (open |current )?task)\b/i.test((String(text == null ? "" : text).split("\n")[0] || "").trim());

// The note must exist, be written in this session (after its transcript began) and start CURRENT TASK:.
// Size cap: the note is a forced read after every clear, so a long one undoes the lean start. Same cap and words as
// the host project's lane-compact NOTE_CAP (characters as JS counts them); checked in preflight so the agent trims while its
// turn is open.
const NOTE_CAP = 4000;
// Line 1 names the task. Markdown marks before it and words before the colon pass ("**CURRENT TASK:**",
// "CURRENT TASK (his ask 12-18): …"): 2 of 11 lanes signed off "Ready to clear." on 12-19 and were refused for that alone.
const noteHead = (text) => /^[\s#*>_`-]*CURRENT TASK\b[^\n:]*:/.test(String(text).split("\n")[0]);
function noteProblem(text, mtimeMs, sessionStartMs = 0) {
  if (text == null) return "no handoff note";
  if (mtimeMs < sessionStartMs) return "handoff note not written in this session";
  text = String(text);
  if (!noteHead(text)) return "handoff note line 1 does not start CURRENT TASK:";
  if (text.length > NOTE_CAP) return `handoff note is ${text.length} chars, over the ${NOTE_CAP} cap: trim it (point at files, drop what is done)`;
  return null;
}

// Time (ms) of the user's newest typed message in the transcript; lifecycle lines do not count.
function lastHuman(lines) {
  let t = null;
  for (const l of lines) {
    let d;
    try { d = JSON.parse(l); } catch { continue; }
    if (!d || d.type !== "user" || !d.origin || d.origin.kind !== "human") continue;
    const c = d.message && d.message.content;
    const text = typeof c === "string" ? c : Array.isArray(c) ? c.filter((x) => x && x.type === "text").map((x) => x.text).join("\n") : "";
    if (!LIFECYCLE.test(text)) t = Date.parse(d.timestamp);
  }
  return t;
}

// Screen text without Claude Code's dim prompt suggestion, then without styling (needs capture-pane -e).
// The dim run's LINE BREAKS stay: tmux puts the reset at the start of the NEXT row ("❯ ESC[2m<suggestion>\nESC[0m…────"),
// so dropping the break joined the rule to the ❯ row and an empty box read as typed text (a keeper report 2026-12-26,
// Claude Code 2.1.356: a self-clear gave up after 10 minutes on a box holding only the suggestion). A suggestion that
// wraps keeps its rows' breaks the same way, each row left blank.
const plainScreen = (s) => String(s).replace(/\x1b\[2m[^\x1b]*(?:\x1b\[(?:0|22)m)?/g, (m) => m.replace(/[^\n]/g, "")).replace(/\x1b\[[0-9;]*m/g, "");

// The input box is empty: never type over something the user is writing.
function inputEmpty(screen) {
  const lines = String(screen).split("\n");
  let i = -1;
  for (let j = lines.length - 1; j >= 0; j--) if (lines[j].startsWith("❯")) { i = j; break; }
  if (i < 0 || lines[i].slice(1).trim()) return false;
  for (let j = i + 1; j < lines.length && !lines[j].startsWith("─"); j++) if (lines[j].trim()) return false;
  return true;
}

// The box's rows (the ❯ row and those under it, down to the rule), trimmed; [] when no box is on screen.
function boxRows(screen) {
  const lines = String(screen).split("\n");
  let i = -1;
  for (let j = lines.length - 1; j >= 0; j--) if (lines[j].startsWith("❯")) { i = j; break; }
  if (i < 0) return [];
  const rows = [lines[i].slice(1).trim()];
  for (let j = i + 1; j < lines.length && !lines[j].startsWith("─"); j++) rows.push(lines[j].trim());
  return rows;
}
// The box still holds a line this run typed, unsent (an Enter sent right after the text can be lost: a keeper report
// 2026-12-26, 5 of about 112 clears on one Mac logged "woken" with the wake line still in the box). Judged by the
// box's first row against the typed text's first line; a narrow pane wraps the row, so either may be the shorter.
function holdsOwn(screen, text) {
  const first = String(text).split("\n")[0].trim(), row = boxRows(screen)[0] || "";
  return row.length >= 8 && first.length >= 8 && (first.startsWith(row) || row.startsWith(first));
}
// What kind of text holds a clear, for the run log; never the text itself (it may be the user's).
function boxKind(screen) {
  const row = boxRows(screen)[0] || "";
  return /^\[(?:Control Room|Switchboard) · /.test(row) ? "one of the app's own lines, unsent" : "other text";
}
// A prompt reached this session since then (any sender: the wake line's own counts).
function promptSince(lines, sid, sinceIso) {
  for (const l of lines) {
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    if (e && e.session_id === sid && e.event === "UserPromptSubmit" && e.ts >= sinceIso) return true;
  }
  return false;
}

// A reason to refuse outright, or null. Loop guard: a note rewritten since the last self-clear.
function clearRefusal({ agent, note, lastClearMs, noteMs = 0 }) {
  if (!agent) return "this pane has no agent name";
  if (note) return note;
  if (lastClearMs && !(noteMs > lastClearMs)) return "no new handoff note since the last self-clear (loop guard)";
  return null;
}
const refusedLine = (why) => `[Clear refused] ${why}. Fix it and run the clear again.`;
// The same refusal as hooks/cr-clear.mjs types it: the label line, then the words (his 12-17).
const crRefusedLine = (why) => `[Switchboard · automatic: Clear refused]\n${why}. Fix it and run the clear again.`;
// The user wrote after the clear started and the agent's note is older: said in that message's own turn (cr-context.mjs),
// and typed once by the waiting run if the agent goes idle without a newer note (cr-clear.mjs). Before it, only the run's
// log knew, and an agent told the user its clear would run by itself (a keeper report 2026-12-29).
const HELD_HOW = "answer them if you haven't, re-save your handoff note (even if nothing changed), then end your turn; the clear goes then. If they told you not to clear, leave the note as it is.";
const crHeldLine = () => `[Switchboard · automatic: Clear held]\nThe user wrote after your clear started, so it is waiting for a newer handoff note: ${HELD_HOW}`;
const heldAdvice = (notePath) => `Your self-clear is waiting on this pane, and this message now holds it: ${HELD_HOW} The note: \`${notePath}\`. Don't start another clear.`;
// Tell it now? Held on a message it was not told about yet, and quiet for HELD_TELL_MS (never in the instant between the
// user's message and the turn it starts).
const HELD_TELL_MS = 4000;
const tellHeld = ({ held, lastHumanMs, toldFor, idleSince, now }) => Boolean(held && idleSince) && lastHumanMs !== toldFor && now - idleSince >= HELD_TELL_MS;
// A typed /clear that never ran twice (a new turn began as it landed: a peer message, the user's own input).
const TIMEOUT_WHY = "the typed /clear never ran twice (a new turn began as it landed); re-save your note";
// Said at launch when a plain clear starts while a flush runs (hooks/cr-clear.mjs).
const HELD_LINE = "HELD: a flush is open in this session, so this clear waits until it ends. To clear now, re-run with --flush-end (signing off a flush) or --flush-mid (a mid-flush pivot).";

// Text an agent writes right BEFORE a tool call can come back as a readable `thinking` block (a summary of it), never as
// text: the API's "progress update in a thinking block" on newer models. Switchboard folds thinking away, so the user
// saw no answer while the agent believed it gave one (his 12-31: 57 of 961 turns in 14 days, 55 at a self-clear).
const ANSWER_MIN = 200; // a visible text this long is an answer; longer text before a tool call almost never stays text
const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.filter((x) => x && x.type === "text").map((x) => x.text).join("\n") : "");
// Since the user's newest message (typed at the prompt, or sent mid-turn): the last hidden text, when no answer-sized
// text is on screen → { toolId, at }, else null. toolId: the tool call it stood before.
function unseenReply(lines) {
  let asked = false, hidden = null, prev = null;
  for (const l of lines) {
    let d;
    try { d = JSON.parse(l); } catch { continue; }
    if (!d || d.isSidechain) continue;
    const a = d.type === "attachment" && d.attachment && d.attachment.type === "queued_command" ? d.attachment : null;
    const origin = a ? a.origin : d.type === "user" ? d.origin : null;
    if (origin && origin.kind === "human" && !LIFECYCLE.test(a ? textOf(a.prompt) : textOf(d.message && d.message.content))) { asked = true; hidden = prev = null; continue; }
    if (!asked || d.type !== "assistant" || !d.message || !Array.isArray(d.message.content)) continue;
    for (const b of d.message.content) {
      if (!b) continue;
      if (b.type === "text" && String(b.text || "").trim().length >= ANSWER_MIN) hidden = null;
      if (b.type === "tool_use" && prev && prev === d.message.id) hidden = { toolId: b.id || null, at: Date.parse(d.timestamp) || 0 };
      prev = b.type === "thinking" && String(b.thinking || "").trim() ? d.message.id : null;
    }
  }
  return hidden;
}
// Said right after the tool call the text stood before (cr-context.mjs), and typed once by a waiting clear (cr-clear.mjs).
const UNSEEN_TOOL = "Switchboard: the user did not see the text you wrote just before this command (text before a command is stored as hidden thinking). " +
  "If it holds an answer, a question or a result for them, write it in full in your final reply, after your last command. Never say you already told them.";
const crUnseenLine = () => "[Switchboard · automatic: Reply not seen]\nYour clear is waiting. The user has not seen the reply you wrote before your last command: it was stored as " +
  "hidden thinking. Write it again now, in full, as plain text with no command before or after it; the clear goes when this turn ends. If there was nothing for them, say so in one line.";

// The user wrote after the clear started: hold until the note is re-saved after it (--yes skips this).
const heldForNote = ({ yes, lastHumanMs, startMs, noteMs }) => !yes && Boolean(lastHumanMs) && lastHumanMs > startMs && !(noteMs > lastHumanMs);

// The line a second run prints when a run already waits on the pane. Held on a message the user wrote after it started
// (heldForNote), a bare SKIP left the agent idle and the clear held for good (Laptop, 12-19 4:15 PM CST): say the way out.
const alreadyLine = (pid, held) => `SKIP a clear is already waiting on this pane (pid ${pid}); nothing started` +
  (held ? ". It is held because the user wrote after it started: answer them, re-save your handoff note, then end your turn; the clear goes then." : "");

// The pane's live record names another session than the one the run started on (a report, 2026-12-11: a run that
// pinned the session at its start waited forever and logged nothing). Same process: the session changed under the run
// (a clear or resume it did not type) → "stop". Another process: the start matched a different Claude Code naming the
// pane (one a command in it ran) → "follow" the pane's own; the note check then judges the followed session. The run
// keeps the process it started on while that lives (`paneOwner` keepPid), so a follow means that process is gone.
// Another process on the SAME session: the agent was restarted under the run → "restarted", and the run holds the new
// process (a keeper report 2026-12-29: it kept the dead one, cleared, and never woke the agent).
function sessionSwitch(r0, r) {
  if (!r0 || !r) return null;
  if (r.sessionId === r0.sessionId) return r.pid === r0.pid ? null : "restarted";
  return r.pid === r0.pid ? "stop" : "follow";
}

// Why the clear run still waits, or null when it may type /clear now. Logged every minute while it waits.
const short = (id) => String(id || "?").slice(0, 8);
function waitReason({ r, sid, held, lastHumanMs, boxEmpty, turn = null }) {
  if (!r) return "no live session in the pane";
  if (r.sessionId !== sid) return `the pane's session is ${short(r.sessionId)}, not ${short(sid)}`;
  if (held) return `held: the user wrote at ${new Date(lastHumanMs).toISOString()}, after the clear started; waiting for the note to be re-saved`;
  if (!quiet(r.status, turn)) return `the agent is ${r.status || "in an unknown state"}`;
  if (!boxEmpty) return "the input box has text";
  return null;
}

// How long the agent may sit idle while the run still waits before it gives up and tells the agent.
const IDLE_GIVE_UP_MS = 10 * 60_000;

// A pane lock's holder: a live pid that is not ours, else null.
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return !!e && e.code === "EPERM"; } };
function lockHolder(text, alive = pidAlive, selfPid = process.pid) {
  const pid = Number(String(text == null ? "" : text).trim());
  return Number.isInteger(pid) && pid > 0 && pid !== selfPid && alive(pid) ? pid : null;
}

// From the events log: the new session a /clear started in this pane (its SessionStart source "clear").
function clearedTo(lines, pane, sid, sinceIso) {
  let fresh = null;
  for (const l of lines) {
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    if (e && e.event === "SessionStart" && e.extra && e.extra.source === "clear" && e.pane === pane && e.session_id !== sid && e.ts >= sinceIso) fresh = e.session_id;
  }
  return fresh;
}

// The fresh session has taken no prompt since the clear (a sub-agent's tools are not a prompt).
function noPromptSince(lines, sid, sinceIso) {
  for (const l of lines) {
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    if (e && e.session_id === sid && e.ts >= sinceIso && (e.event === "UserPromptSubmit" || e.event === "Stop")) return false;
  }
  return true;
}

// The user typed into the fresh session already: the wake line would only come after them.
function heSpokeSince(lines, sid, sinceIso) {
  for (const l of lines) {
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    if (!e || e.session_id !== sid || e.event !== "UserPromptSubmit" || e.from_peer || !(e.ts >= sinceIso)) continue;
    const head = String(e.prompt_head || "");
    if (head && !head.startsWith("<") && !LIFECYCLE.test(head)) return true;
  }
  return false;
}

// The ring's one scale (label and percent from the same number). Self-clear on: the clear point is 100%.
// sc.bands (a listed project's own list): its last band is the 100%. Off: the model's window, the percent recomputed from tokens and size (Claude Code's own percent is of another
// window, so "126k of 1M · 63%" was drawn). Without tokens the reading passes through.
function ringCtx(ctx, sc) {
  if (!ctx || typeof ctx !== "object") return ctx || null;
  const t = ctx.tokens;
  if (typeof t !== "number" || !Number.isFinite(t)) return ctx;
  const own = sc && sc.on && Array.isArray(sc.bands) && sc.bands.length ? sc.bands : null; // a listed project's list
  const size = own ? own[own.length - 1] : sc && sc.on ? sc.clearAt : ctx.size;
  if (typeof size !== "number" || size <= 0) return ctx;
  return { ...ctx, size, pct: Math.min(100, +((t / size) * 100).toFixed(1)), ...(sc && sc.on ? { clearAt: size } : {}), ...(own ? { bands: own.slice() } : {}) };
}

// A pane's Claude Code by process when no session file names the pane (a Claude Code whose session file has no tmux
// field: the laptop's keeper, 2026-12-09, so Clear said "no live session" while it ran): the pane's own process and its
// children, as agents.js buildSockMap reads them. psOut: `ps -A -o pid=,ppid=`. → [pid], the pane's own first.
function panePids(psOut, panePid) {
  const root = Number(panePid);
  if (!Number.isInteger(root) || root <= 0) return [];
  const out = [root];
  for (const line of String(psOut || "").split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(\d+)/);
    if (m && Number(m[2]) === root) out.push(Number(m[1]));
  }
  return out;
}

// Which of the live session records naming a pane is the agent's own (a report, 2026-12-11: a command in the pane ran
// headless `claude -p` helpers; each inherits TMUX_PANE and writes a record naming the pane, and it says
// kind "interactive" (measured 2.1.337: only entrypoint "sdk-cli" and no terminal tell it apart). Order: the process the
// run already holds (keepPid), then one on the pane's terminal, then one that is not headless. A headless record off
// the pane's terminal is never the agent.
const headless = (r) => /^sdk/.test(String((r && r.entrypoint) || "")) || Boolean(r && r.kind && r.kind !== "interactive");
function ttyMap(psOut) {
  const out = new Map();
  for (const line of String(psOut || "").split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(\S+)/);
    if (m && !m[2].startsWith("?")) out.set(Number(m[1]), m[2].replace(/^\/dev\//, ""));
  }
  return out;
}
function paneOwner(records, { ttys = new Map(), paneTty = "", keepPid = 0 } = {}) {
  const tty = String(paneTty || "").replace(/^\/dev\//, "");
  let best = null, bestRank = 9;
  for (const r of records || []) {
    if (!r) continue;
    const onTty = Boolean(tty) && ttys.get(r.pid) === tty, h = headless(r);
    const rank = keepPid && r.pid === keepPid ? 0 : onTty && !h ? 1 : onTty ? 2 : !h ? 3 : 9;
    if (rank < bestRank) { best = r; bestRank = rank; }
  }
  return best;
}

// Every line Switchboard types into a pane starts "[Tag] " (his 2:38 PM CST 12-16); the chat draws it as a quiet line.
const WAKE_LINE = "[Cleared] Read your handoff note and continue.";
// The same wake as Switchboard types it itself (a fresh restart, main.js): the label line, then the words (his 12-17).
const CR_WAKE_LINE = "[Switchboard · automatic: Cleared]\nRead your handoff note and continue.";
// Typed instead when the user is waiting (userWaiting), whatever the note's line 1 says.
const REPLY_WAKE_LINE = "[Cleared] The user's last message may still be waiting on you: read your handoff note, then give them the answer or question in full, or carry on their request.";
// The same, as hooks/cr-clear.mjs types it: the label line first (his 12-17).
const CR_REPLY_WAKE_LINE = "[Switchboard · automatic: Cleared]\nThe user's last message may still be waiting on you: read your handoff note, then give them the answer or question in full, or carry on their request.";

// The wake Switchboard types, naming who was cleared and its note (his 12-18: lane A, cleared at 11:25 AM, read
// lane H's note as its own, because the wake named no one). `who` = the agent's window name, `note` = its note path,
// shown relative to `dir` when inside it. Either missing = the unnamed line above (old readers still match it).
function crWakeLine({ who, note, dir, waiting = false } = {}) {
  const w = String(who || "").replace(/\s+/g, " ").trim(), n = String(note || "").trim();
  if (!w || !n) return waiting ? CR_REPLY_WAKE_LINE : CR_WAKE_LINE;
  const shown = dir && n.startsWith(String(dir).replace(/\/+$/, "") + "/") ? n.slice(String(dir).replace(/\/+$/, "").length + 1) : n;
  const id = `You are ${w}. Your handoff note is ${shown}`;
  return waiting
    ? `[Switchboard · automatic: Cleared]\n${id}. The user's last message may still be waiting on you: read your note, then give them the answer or question in full, or carry on their request.`
    : `[Switchboard · automatic: Cleared]\n${id}: read it and continue. Another agent's note is never yours.`;
}

// The user is waiting on the turn that started the clear: their last typed message came before the clear started and
// no turn of this session ended (Stop in events.jsonl) between the two (a keeper report 2026-12-16: an agent answered
// only in its note, cleared, and the fresh session sat idle on CURRENT TASK: none). A message after the start was
// answered in a turn of its own (heldForNote): not waiting. lines: events.jsonl; startIso: when the clear started.
function userWaiting(lines, sid, lastHumanMs, startIso) {
  if (!lastHumanMs) return false;
  const from = new Date(lastHumanMs).toISOString();
  if (!(from < startIso)) return false;
  for (const l of lines) {
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    if (e && e.session_id === sid && e.event === "Stop" && e.ts > from && e.ts < startIso) return false;
  }
  return true;
}

// Claude Code rewrites a session's record (~/.claude/sessions/<pid>.json) on each status change, so a read in that
// instant finds no live session for a pane whose agent is right there (the Clear button, his 2026-12-16 1:36 PM CST
// report: "no live session" as the agent signed off; again 12-17 6:41 AM CST past a ~2 s window, so ~11 s now). Asks
// read() up to `tries` times, waitMs apart; the first answer wins, null only when every try missed.
async function steadyRecord(read, { tries = 12, waitMs = 1000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let i = 0; i < tries; i++) {
    if (i) await sleep(waitMs);
    const r = read();
    if (r) return r;
  }
  return null;
}

module.exports = {
  steadyRecord,
  projectsOf, projectFor, notePathFor, served, quiet, lastTurn, DEFAULT_HEADS, TIMEOUT_WHY, HELD_LINE,
  DEFAULT_CLEAR_AT, FRACTIONS, bandList, bandLevel, levelBands, scaleFor, WAKE_LINE, CR_WAKE_LINE, REPLY_WAKE_LINE, CR_REPLY_WAKE_LINE, crWakeLine, userWaiting, LIFECYCLE, settings, bands, band, contextTokens, promptKind, clearSteps, advice,
  NOTE_CAP, noteHead, noteName, noteIdle, noteProblem, lastHuman, plainScreen, inputEmpty, boxRows, holdsOwn, boxKind, promptSince, clearRefusal, refusedLine, crRefusedLine, crHeldLine, heldAdvice, tellHeld, HELD_TELL_MS, heldForNote, unseenReply, UNSEEN_TOOL, crUnseenLine, alreadyLine, sessionSwitch, waitReason, IDLE_GIVE_UP_MS, pidAlive,
  lockHolder, clearedTo, noPromptSince, heSpokeSince, ringCtx, panePids, headless, ttyMap, paneOwner,
};
