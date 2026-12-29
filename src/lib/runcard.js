"use strict";
// A run's pure side (SPEC "Run and Copy"), both doors: the status in plain words, which code blocks in one reply make a
// "Run all" group, one batch run's per-command status and output, the message Send builds, which runs belong to a chat
// code block, the status line under it (statusLine) and when it needs an answer (askOf). runpanel.js draws; md.js offers
// Run all; test/runcard.test.js.

{
const Shell = typeof module !== "undefined" && module.exports ? require("./shellcmd") : globalThis.CRShell;

const MAX_STEPS = 20;
// The line the batch driver prints before each command (runner.js batchScript); splits the output per command.
const STEP_MARK = /^── (\d{1,2}) of (\d{1,2}) ──$/;
const stepMark = (i, n) => `── ${i} of ${n} ──`;

// A run's status in words: running → "Running…", exit 0 → "Done", else "Failed (exit N)"; the window gone with no exit
// code → "Window closed". cls: the chip's tone. A run that is merely silent stays "Running…" (his 12-08 report via E: a
// 7-minute quiet step read "Waiting for input?" and looked like it wanted something); only a secret prompt says more.
function runStatusOf(run) {
  if (!run) return { cls: "", text: "" };
  if (run.status === "running") return run.secret ? { cls: "wait", text: "Needs your password" } : { cls: "live", text: "Running…" };
  if (run.status === "done") return run.exit === 0 ? { cls: "ok", text: "Done" } : { cls: "bad", text: `Failed (exit ${run.exit})` };
  return { cls: "", text: "Window closed" };
}


// "1 0\n2 1" (the batch's steps file: command number, exit code) → [0, 1].
function parseSteps(text) {
  const exits = [];
  for (const line of String(text ?? "").split("\n")) {
    const m = line.trim().match(/^(\d{1,2}) (\d{1,3})$/);
    if (m && Number(m[1]) === exits.length + 1) exits.push(Number(m[2]));
  }
  return exits;
}

// Each command of a batch run: Done / Failed (exit N) / Running… / Waiting / Skipped (after a failure, or never
// reached when the window went away).
function stepsOf(run) {
  const steps = (run && run.steps) || [], exits = (run && run.stepExits) || [];
  const failedAt = exits.findIndex((c) => c !== 0);
  return steps.map((command, i) => {
    let s;
    if (i < exits.length) s = exits[i] === 0 ? { cls: "ok", text: "Done" } : { cls: "bad", text: `Failed (exit ${exits[i]})` };
    else if (failedAt >= 0 || run.status !== "running") s = { cls: "skip", text: "Skipped" };
    else if (i === exits.length) s = { cls: "live", text: "Running…" };
    else s = { cls: "", text: "Waiting" };
    return { n: i + 1, command, ...s };
  });
}

// A batch's output cut at the driver's "── i of n ──" lines → one string per command (empty when never reached).
function splitOutput(text, n) {
  const out = Array.from({ length: n }, () => []);
  let cur = -1;
  for (const line of String(text ?? "").split("\n")) {
    const m = line.match(STEP_MARK);
    if (m && Number(m[2]) === n && Number(m[1]) >= 1 && Number(m[1]) <= n) { cur = Number(m[1]) - 1; continue; }
    if (cur >= 0) out[cur].push(line);
  }
  return out.map((l) => l.join("\n").replace(/^\n+|\n+$/g, ""));
}

// What "Send to <lane>" sends: one command's output, or every command's, labelled 1, 2, 3. The last `lines` lines each.
function sendMessage(out, lines = 150) {
  const tail = (s) => String(s || "").split("\n").slice(-lines).join("\n");
  const end = (r) => runStatusOf(r).text.replace("Running…", "still running");
  if (!out.steps || !out.steps.length) {
    return `Output of the command you gave me to run (in ${out.cwd}; ${end(out)}; last ${lines} lines at most):\n\n` +
      "```\n$ " + (out.command || out.head) + "\n" + tail(out.text) + "\n```";
  }
  const parts = splitOutput(out.text, out.steps.length);
  return `Output of the ${out.steps.length} commands you gave me to run, in order, stopping at the first failure (in ${out.cwd}; last ${lines} lines of each at most):\n\n` +
    stepsOf(out).map((s, i) => `${s.n}. ${s.text}\n\n` + "```\n$ " + s.command + "\n" + tail(parts[i]) + "\n```").join("\n\n");
}

// ---------- Run all: which blocks group ----------

// marked's lexer tokens of one reply → groups of 2+ runnable code blocks, as indexes of the reply's code blocks in
// document order (the order md.js renders them). A group: blocks one after another with nothing but blank space
// between them, or the blocks of one list item (its text between them too). Outside a list item, text between two
// blocks ends the group; a block Run would not offer always does.
function runGroups(tokens, runnable = (t) => Shell.isShellBlock(t.lang, t.text)) {
  const groups = [];
  let idx = 0;
  const walk = (list, inItem) => {
    let cur = [];
    const end = () => { if (cur.length >= 2) groups.push(cur); cur = []; };
    for (const t of list || []) {
      if (t.type === "space") continue;
      if (t.type === "code") { const i = idx++; if (runnable(t)) cur.push(i); else end(); continue; }
      if (!inItem) end(); // in a list item, its text between blocks keeps the group
      if (t.type === "list") for (const item of t.items || []) walk(item.tokens, true);
      else if (t.tokens) walk(t.tokens, false);
    }
    end();
  };
  walk(tokens, false);
  return groups;
}

// ---------- a code block's own runs (the status line under it) ----------

const normCmd = (s) => String(s ?? "").replace(/\s+$/, "");

// The runs of one code block in its lane, newest first. A block matches a run by the EXACT command text (trailing
// whitespace aside, as prepare and the runner store it) and lane: a single run whose command is the block's, or a Run all
// with it as one of its steps (that step's status). A run without its command text (one listed before main sent it) matches
// only a one-line block equal to its first line. runs: the lane's runs (runner.list, 10 per lane, 14 days) · key: the lane.
// → [{ run, cls, text, step? }]
// since: the message's own time (ms). A run that started before the message existed is the same text run for an
// earlier message, not this block's (ruled 2026-11-10 2:51 PM CST: a push line showed "Ran 11:03 AM · Done").
const SINCE_SLACK_MS = 5000; // the transcript row's time and the run's start come from one clock; a little slack only
function blockRuns(command, runs, key, since = 0) {
  const c = normCmd(command);
  if (!c.trim()) return [];
  const out = [];
  for (const r of runs || []) {
    if (!r || (key && r.key && r.key !== key)) continue;
    if (since && !((r.startedAt || 0) >= since - SINCE_SLACK_MS)) continue;
    if (Array.isArray(r.steps) && r.steps.length >= 2) {
      const i = r.steps.findIndex((x) => normCmd(x) === c);
      if (i >= 0) { const s = stepsOf(r)[i]; out.push({ run: r, cls: s.cls, text: s.text, step: i + 1 }); }
      continue;
    }
    const same = typeof r.command === "string" ? normCmd(r.command) === c
      : !c.includes("\n") && c.trim().length < 300 && typeof r.head === "string" && r.head === c.trim();
    if (same) out.push({ run: r, ...runStatusOf(r) });
  }
  return out.sort((a, b) => (b.run.startedAt || 0) - (a.run.startedAt || 0));
}

// ---------- the note to the lane (lib/runnote.js, main/runnotes.js) ----------

// The status line's words for the note main sends the lane when the run ends (SPEC "Status under the block"). note:
// { phase, why, sentAt } · who: the lane's short label · running: the run has not ended (nothing to say yet).
// → { cls: "" | "bad", text, title? } or null.
function noteView(note, who, running = false) {
  if (!note || running) return null;
  if (note.phase === "sent" || (note.phase === "dropped" && note.why === "you sent the output")) return { cls: "", text: `Sent to ${who}` };
  if (["waiting", "held", "sending"].includes(note.phase)) return { cls: "", text: `Sending to ${who}…` };
  return { cls: "bad", text: `Not sent to ${who}`, title: note.why || "dropped" };
}

// The line under a block that ran (m: a blockRuns match, its newest). → { cls, label, live?, since?, told?, stop?, retry? }
// "● Running 0:32" + Stop · "✓ Done" + "9:31 AM · Sent to C" · "✗ Failed" + time + Retry · "Window closed" + time + Retry.
// A Run all's step not reached yet: "Waiting"; after a failure: "Skipped" + Retry. timeOf(ms) → "9:31 AM".
function runStatusLine(m, who, timeOf) {
  const r = m.run, running = r.status === "running";
  if (m.cls === "live" || (running && !m.step)) return { cls: "live", label: "Running", live: true, since: r.startedAt, stop: true };
  if (running && m.text === "Waiting") return { cls: "", label: "Waiting", stop: true };
  const at = timeOf(r.endedAt || r.startedAt), n = noteView(r.note, who, running);
  const told = { text: n ? `${at} · ${n.text}` : at, cls: n ? n.cls : "", title: (n && n.title) || "" };
  if (m.cls === "ok") return { cls: "ok", label: "✓ Done", told };
  if (m.cls === "bad") return { cls: "bad", label: "✗ Failed", told, retry: true };
  if (m.cls === "skip") return { cls: "", label: "Skipped", told, retry: true };
  return { cls: "", label: "Window closed", told, retry: true };
}

// ---------- needs an answer ----------

const YN = /\s*(\[(y\/n|yes\/no)\]|\((y\/n|yes\/no)\))\s*[:?]?\s*$/i;
const QUIET_MS = 3000;
const lastLine = (text) => { const ls = String(text ?? "").split("\n").filter((l) => l.trim()); return ls.length ? ls[ls.length - 1].trim() : ""; };

// A last line that asks for a secret ("Password:", "Enter passphrase for key ...:", "PIN:"), and whether the plain box, which
// shows what is typed, may answer it: never such a line, unless it takes only yes or no.
const SECRET_RE = /\b(pass(word|phrase|code)|pin|secret|token|(api|private|secret|access|license) key)\b[^\n]{0,80}[:?]\s*$/i;
const secretLine = (text) => SECRET_RE.test(lastLine(text));
const plainOk = (text) => !secretLine(text) || YN.test(lastLine(text));

// While a run runs, does it need his answer? Only a secret prompt or a question-shaped last line; silence alone never
// opens the box (his 12-08 report via E). run: { status, secret, answered } (main's; answered: this line was already asked hidden) · text: its output so far ·
// quietMs: how long the output has not changed. → null, { kind: "secret", heading }, or { kind: "yn" | "other", heading,
// yes?, no? } (yes / no: what the Yes / No buttons type).
function askOf(run, text, quietMs = 0) {
  if (!run || run.status !== "running") return null;
  const line = lastLine(text);
  if (run.secret) return { kind: "secret", heading: !line || /^(\[sudo\] )?password( for [^:]*)?:$/i.test(line) ? "Mac password" : line };
  const q = /[?:]$/.test(line) || YN.test(line);
  if (!q || quietMs < QUIET_MS || run.answered || !plainOk(line)) return null;
  const yn = line.match(YN), heading = (yn ? line.slice(0, yn.index) : line).trim();
  if (!yn) return { kind: "other", heading };
  const yes = /yes/i.test(yn[1]);
  return { kind: "yn", heading, yes: yes ? "yes" : "y", no: yes ? "no" : "n" };
}

// How long a run took, for Details: "3 s", "1 min 5 s", "2 h 4 min".
function tookText(ms) {
  const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

const api = { tookText, MAX_STEPS, stepMark, statusOf: runStatusOf, parseSteps, stepsOf, splitOutput, sendMessage, runGroups, blockRuns, noteView, statusLine: runStatusLine, askOf, QUIET_MS, secretLine, plainOk, lastLine };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRRunCard = api;
}
