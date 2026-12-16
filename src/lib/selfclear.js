"use strict";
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

const bands = (clearAt = DEFAULT_CLEAR_AT) => FRACTIONS.map((f) => Math.round(f * clearAt));
const k = (n) => Math.round(n / 1000);

// 0..4: how many bands the size has reached.
function band(tokens, clearAt = DEFAULT_CLEAR_AT) {
  if (typeof tokens !== "number") return 0;
  return bands(clearAt).filter((b) => tokens >= b).length;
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

// Control Room's lifecycle lines (the ring's notes message, a wake line, the update queue's wake — lib/updatequeue.js
// WAKE_LINE —, a refusal) and the button tag before them.
const LIFECYCLE = /^\s*(?:\[button:[^\]\n]*\]\s*\n\s*)?(Before you (compact|clear)\b|Compacted\. Resume from your notes\.|Cleared\. Read your handoff note and continue\.|Cleared\. The user's last message may still be waiting|Restarted on the newer Claude Code\. Continue where you left off\.|Clear refused:)/;
const PEER = /<cross-session-message\b|<task-notification>|\[SYSTEM NOTIFICATION/;
const promptKind = (prompt) => (LIFECYCLE.test(prompt || "") ? "lifecycle" : PEER.test(prompt || "") ? "peer" : "human");

// The command an agent runs to clear itself, and the note it writes first. clearCmd: the shell line that starts
// hooks/cr-clear.mjs; notePath: absolute.
function clearSteps({ clearCmd, notePath }) {
  return `write \`${notePath}\` now, even if nothing changed (line 1 \`CURRENT TASK: …\`, or \`CURRENT TASK: none\` when idle; ` +
    "then NEXT STEP, IN FLIGHT with each output file, OPEN QUESTIONS, UNSAVED WORK), then as your last act run " +
    `\`${clearCmd}\` in the FOREGROUND (it detaches and prints STARTED; add \`--yes\` when the user just said yes). ` +
    "`REFUSED <why>` → fix it and run it again this turn. The note is not a reply: the user never sees it. If their " +
    "last message has no answer on screen yet, this reply gives it in full first (the answer, or your question to them). " +
    "End that reply with `Clearing now — back on <next step>.` or " +
    "`Clearing now — idle after.` Never compact yourself; never ask the user to type /clear.";
}

// The advice for this size, or null. human: the user wrote this prompt.
function advice({ tokens, clearAt = DEFAULT_CLEAR_AT, human = false, clearCmd, notePath }) {
  if (typeof tokens !== "number") return null;
  const b = band(tokens, clearAt), B = bands(clearAt).map(k), steps = clearSteps({ clearCmd, notePath });
  const head = `Context: ~${k(tokens)}k tokens`;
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
function noteProblem(text, mtimeMs, sessionStartMs = 0) {
  if (text == null) return "no handoff note";
  if (mtimeMs < sessionStartMs) return "handoff note not written in this session";
  text = String(text);
  if (!text.split("\n")[0].startsWith("CURRENT TASK:")) return "handoff note line 1 does not start CURRENT TASK:";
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
const plainScreen = (s) => String(s).replace(/\x1b\[2m[^\x1b]*(?:\x1b\[(?:0|22)m)?/g, "").replace(/\x1b\[[0-9;]*m/g, "");

// The input box is empty: never type over something the user is writing.
function inputEmpty(screen) {
  const lines = String(screen).split("\n");
  let i = -1;
  for (let j = lines.length - 1; j >= 0; j--) if (lines[j].startsWith("❯")) { i = j; break; }
  if (i < 0 || lines[i].slice(1).trim()) return false;
  for (let j = i + 1; j < lines.length && !lines[j].startsWith("─"); j++) if (lines[j].trim()) return false;
  return true;
}

// A reason to refuse outright, or null. Loop guard: a note rewritten since the last self-clear.
function clearRefusal({ agent, note, lastClearMs, noteMs = 0 }) {
  if (!agent) return "this pane has no agent name";
  if (note) return note;
  if (lastClearMs && !(noteMs > lastClearMs)) return "no new handoff note since the last self-clear (loop guard)";
  return null;
}
const refusedLine = (why) => `Clear refused: ${why}. Fix it and run the clear again.`;

// The user wrote after the clear started: hold until the note is re-saved after it (--yes skips this).
const heldForNote = ({ yes, lastHumanMs, startMs, noteMs }) => !yes && Boolean(lastHumanMs) && lastHumanMs > startMs && !(noteMs > lastHumanMs);

// The pane's live record names another session than the one the run started on (a report, 2026-12-11: a run that
// pinned the session at its start waited forever and logged nothing). Same process: the session changed under the run
// (a clear or resume it did not type) → "stop". Another process: the start matched a different Claude Code naming the
// pane (one a command in it ran) → "follow" the pane's own; the note check then judges the followed session. The run
// keeps the process it started on while that lives (`paneOwner` keepPid), so a follow means that process is gone.
function sessionSwitch(r0, r) {
  if (!r0 || !r || r.sessionId === r0.sessionId) return null;
  return r.pid === r0.pid ? "stop" : "follow";
}

// Why the clear run still waits, or null when it may type /clear now. Logged every minute while it waits.
const short = (id) => String(id || "?").slice(0, 8);
function waitReason({ r, sid, held, lastHumanMs, boxEmpty }) {
  if (!r) return "no live session in the pane";
  if (r.sessionId !== sid) return `the pane's session is ${short(r.sessionId)}, not ${short(sid)}`;
  if (held) return `held: the user wrote at ${new Date(lastHumanMs).toISOString()}, after the clear started; waiting for the note to be re-saved`;
  if (r.status !== "idle" && r.status !== "shell") return `the agent is ${r.status || "in an unknown state"}`;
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
// Off: the model's window, the percent recomputed from tokens and size (Claude Code's own percent is of another
// window, so "126k of 1M · 63%" was drawn). Without tokens the reading passes through.
function ringCtx(ctx, sc) {
  if (!ctx || typeof ctx !== "object") return ctx || null;
  const t = ctx.tokens;
  if (typeof t !== "number" || !Number.isFinite(t)) return ctx;
  const size = sc && sc.on ? sc.clearAt : ctx.size;
  if (typeof size !== "number" || size <= 0) return ctx;
  return { ...ctx, size, pct: Math.min(100, +((t / size) * 100).toFixed(1)), ...(sc && sc.on ? { clearAt: sc.clearAt } : {}) };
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

const WAKE_LINE = "Cleared. Read your handoff note and continue.";
// Typed instead when the user is waiting (userWaiting), whatever the note's line 1 says.
const REPLY_WAKE_LINE = "Cleared. The user's last message may still be waiting on you: read your handoff note, then give them the answer or question in full, or carry on their request.";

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

module.exports = {
  DEFAULT_CLEAR_AT, FRACTIONS, WAKE_LINE, REPLY_WAKE_LINE, userWaiting, LIFECYCLE, settings, bands, band, contextTokens, promptKind, clearSteps, advice,
  NOTE_CAP, noteName, noteIdle, noteProblem, lastHuman, plainScreen, inputEmpty, clearRefusal, refusedLine, heldForNote, sessionSwitch, waitReason, IDLE_GIVE_UP_MS, pidAlive,
  lockHolder, clearedTo, noPromptSince, heSpokeSince, ringCtx, panePids, headless, ttyMap, paneOwner,
};
