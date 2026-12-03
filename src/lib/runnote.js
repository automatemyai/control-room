"use strict";
// The note a lane gets when a command it handed the user finishes (SPEC "Run and Copy" › Tells the lane; ruled 2026-11-06
// 4:47 PM CST: the user's one Run click is the only click, and the lane hears how it went by itself). The pure half: the
// note's words, secret-shaped strings masked, and the note's life from the user's Run click to sent. Main (main/runnotes.js)
// keeps the records in the store (`runNotes`, keyed by run id), sends through the composer when the lane is free, and
// calls step() each look. Nothing here touches a file, a pane or the clock.
//
// phase: "waiting" (the run is still going) · "held" (finished; the lane is busy, a prompt is open, or its box has
// text: tried again when free) · "sending" · "sent" · "dropped" (not sent within GIVE_UP_MS, or the user sent the output
// themself first).

const { stepsOf, splitOutput } = require("./runcard");

const MIN = 60000;
const TAIL_LINES = 15;            // a failed run's last lines that go with the note
const HEAD_MAX = 160;             // the command's first line, at most this long
const RETRY_MS = 10000;           // a held note is tried again at most this often
const GIVE_UP_MS = 2 * 60 * MIN;  // never sent after this long: dropped (the card says so)
const KEEP_MS = 24 * 60 * MIN;    // a finished note's record is kept this long, then forgotten
const BUSY = new Set(["working", "needs"]);

// ---------- masking ----------

const MASK = "•••";
// Values after a secret-sounding name: TOKEN=abc, "password": "x", api_key: x, Authorization: Bearer x.
const NAMED = /((?:[A-Za-z0-9_.-]*(?:pass(?:word|wd)?|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|auth(?:orization)?|credential|cookie|signature)[A-Za-z0-9_.-]*)["']?\s*[:=]\s*["']?)(?:bearer\s+|basic\s+)?([^\s"',;&]{4,})/gi;
const BEARER = /\b((?:Bearer|Basic)\s+)[A-Za-z0-9._~+/=-]{8,}/g;
const SHAPES = [
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}/g,            // a JWT
  /\b(?:sk|pk|rk)[-_](?:live|test|ant|proj)?[-_]?[A-Za-z0-9_-]{16,}/g,         // sk-…, sk_live_…, sk-ant-…
  /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{16,}/g,                   // GitHub
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,                                           // Slack
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,                                            // AWS key id
  /\bAIza[A-Za-z0-9_-]{30,}/g,                                                 // Google API key
  /\bsb[ps]_[A-Za-z0-9_-]{16,}/g,                                              // Supabase keys
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b[A-Fa-f0-9]{32,}\b/g,                                                     // a long hex string
  /\b(?=[A-Za-z0-9+_-]*[0-9])(?=[A-Za-z0-9+_-]*[A-Z])(?=[A-Za-z0-9+_-]*[a-z])[A-Za-z0-9+_-]{32,}={0,2}/g, // long mixed base64-ish
];
// user:password@ in a URL (postgres://u:p@host, https://u:p@host).
const URL_PASS = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)([^\s@/]+)(@)/gi;

// Hides what looks like a secret. A heuristic: it masks more than it must and can still miss one.
function maskSecrets(text) {
  let s = String(text ?? "");
  s = s.replace(URL_PASS, (_m, a, _p, c) => a + MASK + c);
  s = s.replace(NAMED, (m, name, val) => (val === MASK ? m : name + MASK));
  s = s.replace(BEARER, (_m, a) => a + MASK);
  for (const re of SHAPES) s = s.replace(re, MASK);
  return s;
}

// ---------- the note's words ----------

// 4 s · 2 min 5 s · 1 h 3 min
function tookWords(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min${s % 60 ? ` ${s % 60} s` : ""}`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

// The command as one quoted line: its first line, cut at HEAD_MAX, " (+N lines)" when there is more.
function quoteHead(command) {
  const lines = String(command ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  let h = maskSecrets(lines[0] || "");
  if (h.length > HEAD_MAX) h = h.slice(0, HEAD_MAX - 1) + "…";
  const fence = h.includes("`") ? "``" : "`", pad = h.startsWith("`") || h.endsWith("`") ? " " : "";
  return `${fence}${pad}${h}${pad}${fence}${lines.length > 1 ? ` (+${lines.length - 1} lines)` : ""}`;
}

const tailOf = (text, n = TAIL_LINES) => {
  const lines = String(text ?? "").replace(/\n+$/, "").split("\n");
  return lines.slice(-n).join("\n");
};
const block = (text) => {
  const t = maskSecrets(text).replace(/```/g, "ˋˋˋ");
  return t.trim() ? "\n\n```\n" + t + "\n```" : "";
};

// out: the runner's output read ({ status, exit, startedAt, endedAt, command, head, steps, stepExits, text }).
// → the message. OK: one line. Failed or window closed: that line, then the last TAIL_LINES lines, masked.
function noteText(out, who) {
  who = who || "The user";
  const took = tookWords((out.endedAt || 0) - (out.startedAt || 0)), inT = took ? ` in ${took}` : "";
  const more = ` ${who} can send you the full output if you need it.`;
  if (out.steps && out.steps.length >= 2) {
    const steps = stepsOf(out), n = steps.length, bad = steps.find((s) => s.cls === "bad");
    if (out.status === "done" && out.exit === 0 && !bad) return `${who} ran your ${n} commands from Control Room: all OK${inT}.`;
    const parts = splitOutput(out.text, n);
    if (bad) {
      const skipped = steps.filter((s) => s.cls === "skip").length;
      return `${who} ran your ${n} commands from Control Room: command ${bad.n} failed (exit ${out.stepExits[bad.n - 1]})${inT}: ${quoteHead(bad.command)}` +
        `${skipped ? `; ${skipped} after it skipped` : ""}. Last ${TAIL_LINES} lines of it (secrets masked):${block(tailOf(parts[bad.n - 1]))}\n\n${more.trim()}`;
    }
    return `${who} ran your ${n} commands from Control Room: the window closed before they finished (no exit code)${inT}. Last ${TAIL_LINES} lines (secrets masked):${block(tailOf(out.text))}\n\n${more.trim()}`;
  }
  const cmd = quoteHead(out.command || out.head);
  if (out.status === "done" && out.exit === 0) return `${who} ran ${cmd} from Control Room: OK (exit 0)${inT}.`;
  const how = out.status === "done" ? `failed (exit ${out.exit})` : "the window closed before it finished (no exit code)";
  return `${who} ran ${cmd} from Control Room: ${how}${inT}. Last ${TAIL_LINES} lines (secrets masked):${block(tailOf(out.text))}\n\n${more.trim()}`;
}

// ---------- the note's life ----------

// The user's Run click started run `id` for lane `key`.
const begin = (id, key, now) => ({ id, key, startedAt: now, phase: "waiting", triedAt: 0, why: null, sentAt: null, doneAt: null });
const active = (n) => !!n && (n.phase === "waiting" || n.phase === "held");

// Try sending now? Only a finished run, its lane running and free (not working, no prompt waiting on the user), and a held
// note not more often than RETRY_MS. run: runner info ({ status }) · lane: { status } or null (not running).
function due(note, run, lane, now) {
  if (!active(note) || !run || run.status === "running") return false;
  if (!lane || BUSY.has(lane.status)) return false;
  return note.phase === "waiting" || now - (note.triedAt || 0) >= RETRY_MS;
}

// Not sendable yet: why, in the card's words. lane null: not running.
function holdWhy(lane) {
  if (!lane) return "its session is not running";
  if (lane.status === "needs") return "it is waiting on your answer";
  if (lane.status === "working") return "it is busy";
  return null;
}

// The composer's answer. Any refusal holds it (a busy box, a prompt, the user's text in its box): never typed over.
function sent(note, r, now) {
  if (!note || note.phase !== "sending") return note;
  if (r && r.ok) return { ...note, phase: "sent", sentAt: now, why: null, doneAt: now };
  return { ...note, phase: "held", why: String((r && r.error) || "Not sent.").replace(/^Not sent: /, "").replace(/ Nothing was sent\.$/, ""), triedAt: now };
}

// A look with no send: still running → nothing; finished but the lane busy → held with why; too old → dropped.
function step(note, run, lane, now) {
  if (!active(note)) return note;
  if (now - note.startedAt >= GIVE_UP_MS && (!run || run.status !== "running")) return { ...note, phase: "dropped", why: "not sent within 2 hours", doneAt: now };
  if (!run || run.status === "running") return note;
  const why = holdWhy(lane);
  if (why && (note.phase !== "held" || note.why !== why)) return { ...note, phase: "held", why };
  return note;
}

// The user sent the output themself first ("Send full output"): the note would only repeat it.
const superseded = (note, now) => (active(note) ? { ...note, phase: "dropped", why: "you sent the output", doneAt: now } : note);

// The app started again with this note stored: one cut off mid-send may have arrived, so it is not sent twice.
function restore(n) {
  if (!n || typeof n !== "object" || typeof n.id !== "string" || typeof n.key !== "string" || !Number.isFinite(n.startedAt)) return null;
  return n.phase === "sending" ? { ...n, phase: "dropped", why: "the app restarted while sending", doneAt: n.startedAt } : n;
}
const expired = (n, now) => !!n && !active(n) && n.phase !== "sending" && now - (n.doneAt || n.startedAt) >= KEEP_MS;

// The card's words for a note: lib/runcard.js noteView (both doors).

module.exports = { maskSecrets, noteText, begin, active, due, sent, step, superseded, restore, expired, RETRY_MS, GIVE_UP_MS, KEEP_MS };
