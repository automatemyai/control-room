"use strict";
// The self-check (SPEC "Self-check"), the pure half: when it runs (Mondays 3:30 AM Central) and whether the signals
// the app reads from Claude Code still have the shapes it was built on (2.1.285). Main's src/main/selfcheck.js reads
// the files and feeds this rows and lines; nothing here touches a file. Every check returns { id, name, result:
// "pass" | "fail" | "unknown", reason } where reason is one line of counts and field names only: never message
// text, never a path, never a value from a row besides a status or mode word. "unknown" = no sample to judge
// (not a fail).

const { parseLine } = require("./transcript");
const { peerFromPrompt } = require("./agents");

const TZ = require("./central.js").TZ; // the Mac's zone
const RUN_DAY = 1, RUN_HOUR = 3, RUN_MINUTE = 30; // Monday 3:30 AM on the Mac's clock (ruled 2026-11-05 8:28 AM CST)
const DAY_MS = 24 * 3600000;
const EVENTS_WINDOW_MS = DAY_MS;          // events: the last 24 hours
const TRANSCRIPT_WINDOW_MS = 7 * DAY_MS;  // transcripts: the last 7 days

// What the hook must be wired to in ~/.claude/settings.json (hooks/settings-snippet.json): event and matcher.
const HOOK_WIRING = [
  { event: "UserPromptSubmit", matcher: null },
  { event: "Stop", matcher: null },
  { event: "Notification", matcher: null },
  { event: "PreToolUse", matcher: "AskUserQuestion" },
  { event: "PostToolUse", matcher: "*" },
];
// The listening hooks (SPEC "Hook signals"): wired with no matcher. Each one only speeds up or corroborates a state the
// app also reads another way, so a missing one is a fail (the app silently falls back), checked apart from the five.
const LISTEN_WIRING = ["PermissionRequest", "PostToolUseFailure", "StopFailure", "PreCompact", "PostCompact", "SessionStart", "SessionEnd", "SubagentStart", "SubagentStop"]
  .map((event) => ({ event, matcher: null }));
// The short word each listening event must carry (cr-hook.mjs `extra`, or a top-level field), and the values known on
// 2.1.285 (measured or in the hooks docs). A missing word fails (a rename upstream: the hook copies only these names);
// a new value is counted, not failed. PreCompact / PostCompact: the docs say `reason`, the real field is `trigger`.
const LISTEN_FIELDS = {
  PermissionRequest: { field: "tool_name", top: true },
  PermissionDenied: { field: "tool_name", top: true, nonEmpty: true },
  PostToolUseFailure: { field: "tool_name", top: true, nonEmpty: true },
  PreCompact: { field: "trigger", alt: "reason", known: ["manual", "auto"] },
  PostCompact: { field: "trigger", alt: "reason", known: ["manual", "auto"] },
  SessionStart: { field: "source", known: ["startup", "resume", "clear", "compact", "fork"] },
  SessionEnd: { field: "reason", known: ["clear", "resume", "logout", "prompt_input_exit", "other", "bypass_permissions_disabled"] },
  StopFailure: { field: "error", alt: "error_type", known: ["rate_limit", "billing_error", "authentication_failed", "overloaded", "server_error",
    "max_output_tokens", "invalid_request", "unknown"] },
  SubagentStart: { field: "agent_id", top: true, nonEmpty: true },
  SubagentStop: { field: "agent_id", top: true, nonEmpty: true },
};
const HOOK_FILE = /cr-hook\.mjs/;
// PermissionDenied (auto mode's refusals) is wired too, but its wiring is the signals check's (lib/signalcheck.js); here
// it is only a known event whose tool_name must be there.
const HOOK_EVENTS = new Set([...HOOK_WIRING, ...LISTEN_WIRING].map((w) => w.event).concat("PermissionDenied"));
const KNOWN_NOTIFICATIONS = new Set(["permission_prompt", "elicitation_dialog", "idle_prompt"]);
// util.js MODE_LABEL's keys: the modes the composer can name.
const KNOWN_MODES = new Set(["auto", "acceptEdits", "plan", "default", "bypassPermissions"]);
// ~/.claude/sessions/<pid>.json status. "shell" (measured 2026-11-05 on 2.1.285: idle with a background shell
// running) reads as not busy, as the app already treats it.
// "waiting" (seen 2026-12-08, with waitingFor "dialog open"): a dialog is open; every reader treats non-"idle" as busy.
const KNOWN_STATUSES = new Set(["busy", "idle", "shell", "waiting"]);
const PEER_TAG = "<cross-session-message";
const IDLE_NOTICE = "[Cross-session idle notice]";
const IDLE_NAME = /^\s*\[Cross-session idle notice\]\s*"([^"]*)"/;
const AGENT_TOOLS = new Set(["Agent", "Task"]);

const check = (id, name, result, reason) => ({ id, name, result, reason });
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
// w: config groupNames { one, many }, the team's own word for an agent (unset = agent / agents).
const wordsOf = (w) => ({ one: (w && w.one) || "agent", many: (w && w.many) || "agents" });

// ---------- when ----------

const chicagoParts = (t) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", weekday: "short",
  year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(new Date(t))
  .map((x) => [x.type, x.type === "weekday" ? x.value : Number(x.value)]));
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// The next Monday 3:30 AM in Chicago strictly after t (ms). As auth.js nextCutoff: 3:30 always exists there and is
// never doubled (the spring jump is 2:00 → 3:00, the fall-back repeats 1:00–2:00), so of the two UTC offsets
// (-6 h, -5 h) exactly one lands on 3:30 Central, whichever side of a DST change the Monday falls.
function nextRun(t) {
  const d = chicagoParts(t);
  for (let add = 0; add < 9; add++) {
    const base = Date.UTC(d.year, d.month - 1, d.day + add, RUN_HOUR, RUN_MINUTE);
    for (const off of [5, 6]) {
      const at = base + off * 3600000, q = chicagoParts(at);
      if (WEEKDAYS.indexOf(q.weekday) === RUN_DAY && q.hour === RUN_HOUR && q.minute === RUN_MINUTE && at > t) return at;
    }
  }
  return t + 7 * DAY_MS; // never reached
}

// "2.1.285 (Claude Code)" → "2.1.285"; null when the output has no version.
function parseVersion(stdout) {
  const m = String(stdout ?? "").trim().match(/^v?(\d+\.\d+\.\d+(?:[-+][\w.]+)?)\b/);
  return m ? m[1] : null;
}

// ---------- 1. version ----------

// version: from `claude --version` (null: it failed); laneVersions: the running lanes' session files' `version`.
function versionCheck(version, laneVersions = [], w = null) {
  if (!version) return check("version", "Claude Code version", "fail", "`claude --version` gave no version");
  const other = [...new Set(laneVersions.filter((v) => typeof v === "string" && v && v !== version))];
  return check("version", "Claude Code version", "pass", other.length ? `${version} installed; ${wordsOf(w).many} still run ${other.join(", ")} until they restart` : version);
}

// -1 / 0 / 1 for two "x.y.z" versions (a missing part counts 0; anything unparsable compares equal).
function compareVersions(a, b) {
  const pa = String(a || "").split(/[-+]/)[0].split(".").map(Number), pb = String(b || "").split(/[-+]/)[0].split(".").map(Number);
  if ([...pa, ...pb].some((n) => !Number.isFinite(n))) return 0;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d < 0 ? -1 : 1; }
  return 0;
}

// Field report 2026-12-08: a stale Claude Code made lanes fail with "version too old". version: installed (null: unknown);
// newest: the stable release (downloads.claude.ai …/stable; null: offline); laneVersions: the running lanes' own.
// inst: claudebin.js install() { ok, why } (null: not known). A fail carries `act`, its card's one button: "switch" when
// this Mac runs a copy that never updates itself and is not npm's (the first-open page's same installer), "update" when
// it is npm's (the same package, at the newest stable version, where it already is), else "restart"
// when lanes still run an older binary (idle ones restart on the click). Updates turned off: no button (a setting).
// queued[i]: lane i is already in the update queue (lib/updatequeue.js): while every older lane is, the card says so
// and offers no button.
// channel: "stable" | "latest", the one Settings › Claude Code updates chose (lib/claudeupdates.js channelOf); newest is
// that channel's version.
function currentCheck(version, newest, laneVersions = [], w = null, inst = null, queued = [], channel = "stable") {
  const name = "Claude Code up to date";
  if (!version || !newest) return check("version-current", name, "unknown", !version ? "no installed version" : "the newest version could not be fetched");
  // An npm install can run ahead of the stable channel (12-08: installed 2.1.337, stable 2.1.332), and the card then
  // read "newest 2.1.332". A lane is behind when it runs older than what a restart would give it: the newer of the two.
  const ahead = compareVersions(version, newest) > 0;
  const target = ahead ? version : newest;
  const olderAt = laneVersions.map((v, i) => (typeof v === "string" && v && compareVersions(v, target) < 0 ? i : -1)).filter((i) => i >= 0);
  const older = olderAt.length, waiting = older > 0 && olderAt.every((i) => queued[i]);
  const lanes = older ? `; ${plural(older, wordsOf(w).one, wordsOf(w).many)} on an older version: restart when idle` : "";
  const how = inst && !inst.ok && inst.why ? `; install: ${inst.why}` : "";
  const stale = compareVersions(version, newest) < 0;
  const head = ahead ? `installed ${version} (newer than ${channel === "latest" ? "latest" : "stable"} ${newest})` : `installed ${version} · newest ${newest}`;
  if (!stale && !older) return check("version-current", name, "pass", `${head}${how}`);
  // Field report 2026-12-20: "1 thing needs a look" with nothing for anyone to do — the installed copy is current and
  // every older lane is already queued to restart. That passes; the queue shows only in its Details.
  if (!stale && waiting) return check("version-current", name, "pass", `${head}; ${plural(older, wordsOf(w).one, wordsOf(w).many)} restart as each goes idle${how}`);
  const c = check("version-current", name, "fail", `${head}${lanes}${how}`);
  // An npm copy is updated where it is (field report 2026-12-15: launchers that start `claude` from PATH keep running the
  // npm copy after a switch, so the switch alone fixed nothing there); any other copy that can't update itself: switch.
  // `say`: the card's one line, this Mac's own numbers instead of the table's general sentence (ruled 2026-12-15: the
  // card repeated itself). Versions, counts and names only, as every reason.
  c.say = stale ? `Installed ${version}; the newest is ${newest}.` : `${plural(older, wordsOf(w).one, wordsOf(w).many)} still ${older === 1 ? "runs" : "run"} a version older than ${target}.`;
  if (stale && inst && !inst.ok && inst.why === "npm") c.act = "update";
  else if (stale && inst && !inst.ok && inst.why === "other") c.act = "switch";
  // `waiting`: nothing for anyone to do (field report 2026-12-19: the card offered "Send to <keeper>" and the keeper was
  // asked to fix a queue already draining) — the view draws no button at all.
  else if (waiting) { c.say = `${plural(older, wordsOf(w).one, wordsOf(w).many)} restart as each goes idle.`; c.waiting = true; }
  else if (older) c.act = "restart";
  return c;
}

// phantom-holds.log and cant-read.log lines ("<ISO time> <lane> …"; phantom entries span lines, only their head starts
// with a time) → how many fall within the last 24 h.
function countSince(lines, since) {
  let n = 0;
  for (const l of lines || []) { const m = /^(\d{4}-\d\d-\d\dT[\d:.]+Z) \S+/.exec(l); if (m && Date.parse(m[1]) >= since) n++; }
  return n;
}
const CANT_READ_MAX = 5; // a few a day are dialogs this app does not read yet; more is a break

// "Mark reviewed" (field report 2026-12-09: a fixed cause stayed red for up to a day): ~/.control-room/reviewed-through.json
// { "<check id>": "<ISO time>" }, written by the card's button or the keeper; log lines older than it stop counting.
// The logs and saved screens stay on disk as evidence.
const REVIEWABLE = { "held-sends": "phantom-holds.log", "cant-read": "cant-read.log" };
const REVIEWED_FILE = "reviewed-through.json";
const RECHECK_FILE = "selfcheck-recheck"; // a lane touches it after a fix: main runs the check at its next minute tick
// The file's parsed object (or anything) → { id: ms } for the reviewable ids with a readable time only.
function reviewedTimes(o) {
  const out = {};
  if (!o || typeof o !== "object" || Array.isArray(o)) return out;
  for (const id of Object.keys(REVIEWABLE)) { const t = typeof o[id] === "string" ? Date.parse(o[id]) : NaN; if (Number.isFinite(t)) out[id] = t; }
  return out;
}
// Where a check's count starts: the 24 h window, or the reviewed time when later.
const countFrom = (daySince, reviewedAt) => (Number.isFinite(reviewedAt) && reviewedAt > daySince ? reviewedAt : daySince);
const window24 = (reviewed) => (reviewed ? "since marked reviewed" : "in 24 h");
const reviewAct = (c) => (c.result === "fail" ? { ...c, act: "reviewed" } : c);

function heldSendsCheck(n, reviewed = false) {
  return reviewAct(check("held-sends", "No send held by an unseen question", n ? "fail" : "pass", n ? `${plural(n, "hold")} ${window24(reviewed)} with no card; screens saved in ~/.control-room/phantom-holds.log` : `none ${window24(reviewed)}`));
}
function cantReadCheck(n, reviewed = false) {
  return reviewAct(check("cant-read", "Questions read as cards", n >= CANT_READ_MAX ? "fail" : "pass", `${plural(n, "question")} the app couldn't read ${window24(reviewed)}${n ? "; screens saved in ~/.control-room/cant-read-screens.log" : ""}`));
}

// ---------- 2. hook wiring ----------

// A group with no matcher (or "*") runs on every tool; "A|B" runs on each one named.
const covers = (m, want) => !m || m === "*" || (want !== null && want !== "*" && String(m).split("|").includes(want));
const unwired = (hooks, list) => list.filter((w) => !(Array.isArray(hooks[w.event]) ? hooks[w.event] : []).some((g) =>
  g && covers(g.matcher, w.matcher) &&
  Array.isArray(g.hooks) && g.hooks.some((h) => h && typeof h.command === "string" && HOOK_FILE.test(h.command))));

// settings: ~/.claude/settings.json parsed (read only), or null when unreadable.
function hookWiringCheck(settings) {
  if (!settings || typeof settings !== "object") return check("hooks", "Hook wiring", "fail", "~/.claude/settings.json could not be read");
  const hooks = settings.hooks && typeof settings.hooks === "object" ? settings.hooks : {};
  const missing = unwired(hooks, HOOK_WIRING);
  // None at all: this Mac was never set up (a first open), not something an update broke. `setup` words it that way.
  if (missing.length === HOOK_WIRING.length) return { ...check("hooks", "Hook wiring", "fail", "cr-hook.mjs is not wired on any event: the hooks are not set up on this Mac"), setup: true };
  return missing.length
    ? check("hooks", "Hook wiring", "fail", "cr-hook.mjs not wired on " + missing.map((w) => w.event + (w.matcher ? `(${w.matcher})` : "")).join(", "))
    : check("hooks", "Hook wiring", "pass", `cr-hook.mjs on all ${HOOK_WIRING.length} events`);
}

// The nine listening hooks (LISTEN_WIRING). Unwired, each state falls back to its older signal: slower, never wrong.
function listenWiringCheck(settings) {
  const name = "Listening hook wiring";
  if (!settings || typeof settings !== "object") return check("hooks-listen", name, "fail", "~/.claude/settings.json could not be read");
  const hooks = settings.hooks && typeof settings.hooks === "object" ? settings.hooks : {};
  const missing = unwired(hooks, LISTEN_WIRING);
  // Never set up at all: one cause, counted once, on the hook wiring row.
  if (missing.length === LISTEN_WIRING.length && unwired(hooks, HOOK_WIRING).length === HOOK_WIRING.length) return { ...check("hooks-listen", name, "unknown", "the hooks are not set up on this Mac (see Hook wiring)"), note: "Waits on setup" };
  return missing.length
    ? check("hooks-listen", name, "fail", "cr-hook.mjs not wired on " + missing.map((w) => w.event).join(", ") + " (those states fall back to the older signals)")
    : check("hooks-listen", name, "pass", `cr-hook.mjs on all ${LISTEN_WIRING.length} listening events`);
}

// Self-clear's advice hook (hooks/cr-context.mjs) on both of its events, asked only while config selfClear.on: without it
// an agent grows with no advice to clear. Off = no row (null). A Mac wired before self-clear lacks it (field report 12-14).
const CONTEXT_FILE = /cr-context\.mjs/, CONTEXT_EVENTS = ["UserPromptSubmit", "PostToolUse"];
function clearWiringCheck(settings, on) {
  if (!on) return null;
  const name = "Self-clear hook wiring";
  if (!settings || typeof settings !== "object") return check("hooks-clear", name, "fail", "~/.claude/settings.json could not be read");
  const hooks = settings.hooks && typeof settings.hooks === "object" ? settings.hooks : {};
  // Never set up at all: one cause, counted once, on the hook wiring row.
  if (unwired(hooks, HOOK_WIRING).length === HOOK_WIRING.length) return { ...check("hooks-clear", name, "unknown", "the hooks are not set up on this Mac (see Hook wiring)"), note: "Waits on setup" };
  const missing = CONTEXT_EVENTS.filter((ev) => !(Array.isArray(hooks[ev]) ? hooks[ev] : []).some((g) =>
    g && covers(g.matcher, "*") && Array.isArray(g.hooks) && g.hooks.some((h) => h && typeof h.command === "string" && CONTEXT_FILE.test(h.command))));
  return missing.length
    ? check("hooks-clear", name, "fail", "self-clear is on but cr-context.mjs is not wired on " + missing.join(", ") + " (agents get no advice to clear)")
    : check("hooks-clear", name, "pass", "cr-context.mjs on UserPromptSubmit and PostToolUse");
}

// What lets agents find each other (SPEC "Agent lookup"): cr-message.mjs on PreToolUse for SendMessage (a send to a
// stale name is stopped with the right one) and cr-context.mjs on UserPromptSubmit (it tells each agent the others at
// its first prompt). A Mac wired before 2026-12-10 lacks the first (field report 12-15); add-listen-hooks.mjs adds both.
const MESSAGE_FILE = /cr-message\.mjs/;
function agentsWiringCheck(settings) {
  const name = "Agent messaging hook wiring";
  if (!settings || typeof settings !== "object") return check("hooks-agents", name, "fail", "~/.claude/settings.json could not be read");
  const hooks = settings.hooks && typeof settings.hooks === "object" ? settings.hooks : {};
  if (unwired(hooks, HOOK_WIRING).length === HOOK_WIRING.length) return { ...check("hooks-agents", name, "unknown", "the hooks are not set up on this Mac (see Hook wiring)"), note: "Waits on setup" };
  const has = (ev, tool, file) => (Array.isArray(hooks[ev]) ? hooks[ev] : []).some((g) =>
    g && covers(g.matcher, tool) && Array.isArray(g.hooks) && g.hooks.some((h) => h && typeof h.command === "string" && file.test(h.command)));
  const missing = [];
  if (!has("PreToolUse", "SendMessage", MESSAGE_FILE)) missing.push("cr-message.mjs is not wired on PreToolUse(SendMessage): a message to an old or wrong name is not caught");
  if (!has("UserPromptSubmit", "*", CONTEXT_FILE)) missing.push("cr-context.mjs is not wired on UserPromptSubmit: agents are not told who the other agents are");
  return missing.length ? check("hooks-agents", name, "fail", missing.join("; "))
    : check("hooks-agents", name, "pass", "cr-message.mjs on SendMessage, cr-context.mjs on UserPromptSubmit");
}

// A transcript's last turn: the newest user or assistant row's time (ms), or 0. Not the file's mtime: an idle 2.1.285
// session appends bookkeeping rows (artifact-autoreact-ledger, permission-mode, bridge-session…) with no turn and no hook.
function lastTurnAt(rows) {
  for (let i = rows.length - 1; i >= 0; i--) {
    const o = rows[i];
    if (o && (o.type === "user" || o.type === "assistant")) { const t = Date.parse(o.timestamp); if (Number.isFinite(t)) return t; }
  }
  return 0;
}

// lanes: [{ key, sessionId, panes: [pane ids], active }] for the running lanes; active = its transcript's last turn
// (lastTurnAt) fell in the last 24 hours (a lane that sat quiet all day owes no events). events: hook lines of the last 24 hours.
function hookActivityCheck(events, lanes, w = null) {
  const { one, many } = wordsOf(w), NAME = `Hook events from each ${one}`;
  const active = (lanes || []).filter((l) => l.active);
  if (!active.length) return check("hook-activity", NAME, "unknown", `no ${one} was active in the last 24 hours`);
  const silent = active.filter((l) => !events.some((e) => (l.sessionId && e.session_id === l.sessionId) || (e.pane && (l.panes || []).includes(e.pane))));
  return silent.length
    ? check("hook-activity", NAME, "fail", `no events in 24 h from ${silent.map((l) => l.key).join(", ")} though ${silent.length === 1 ? "it was" : "they were"} active`)
    : check("hook-activity", NAME, "pass", `${plural(active.length, "active " + one, "active " + many)} logged events in 24 h`);
}

// ---------- 3. event shapes ----------

// events: the lanes' parsed hook lines of the last 24 hours (cr-hook.mjs record()).
function eventShapeCheck(events, w = null) {
  const name = "Event shapes";
  if (!events.length) return check("events", name, "unknown", `no ${wordsOf(w).one} events in the last 24 hours`);
  const bad = {}, mark = (f) => { bad[f] = (bad[f] || 0) + 1; };
  let subAgent = 0, otherNotes = 0, listened = 0;
  const newValues = new Set();
  for (const e of events) {
    if (typeof e.session_id !== "string" || !e.session_id) mark("session_id");
    if (typeof e.transcript_path !== "string" || !e.transcript_path) mark("transcript_path");
    if (!HOOK_EVENTS.has(e.event)) { mark("event"); continue; }
    if (e.event === "UserPromptSubmit" && typeof e.prompt_head !== "string") mark("prompt_head");
    if (e.event === "Notification") {
      if (typeof e.notification_type !== "string" || !e.notification_type) mark("notification_type");
      else if (!KNOWN_NOTIFICATIONS.has(e.notification_type)) otherNotes++;
    }
    if ((e.event === "PreToolUse" || e.event === "PostToolUse") && (typeof e.tool_name !== "string" || !e.tool_name)) mark("tool_name");
    if (e.agent_id !== undefined && e.agent_id !== null && typeof e.agent_id !== "string") mark("agent_id");
    if (typeof e.agent_id === "string") subAgent++;
    const lf = LISTEN_FIELDS[e.event];
    if (lf) {
      listened++;
      const x = e.extra && typeof e.extra === "object" ? e.extra : {};
      const v = lf.top ? e[lf.field] : typeof x[lf.field] === "string" ? x[lf.field] : lf.alt ? x[lf.alt] : undefined;
      if (typeof v !== "string" || (lf.nonEmpty && !v)) mark(lf.top ? lf.field : "extra." + lf.field);
      else if (lf.known && !lf.known.includes(v) && /^\w{1,30}$/.test(v)) newValues.add(`${lf.field} ${v}`);
    }
  }
  const fields = Object.keys(bad);
  const tail = `${subAgent} from sub-agents (agent_id)` + (otherNotes ? `, ${plural(otherNotes, "notification")} of a new type` : "")
    + (listened ? `, ${listened} from the listening hooks` : "") + (newValues.size ? `; new values: ${[...newValues].join(", ")}` : "");
  if (fields.length) return check("events", name, "fail", `${plural(events.length, "event")}; missing or wrong: ` + fields.map((f) => `${f} ×${bad[f]}`).join(", "));
  return check("events", name, "pass", `${plural(events.length, "event")} OK; ${tail}`);
}

// Peer and idle-notice prompts as the hook logged them (prompt_head): the parser the app runs on them (main's enrich).
function eventPeerCounts(events) {
  const c = { peer: 0, peerBad: 0, idle: 0, idleBad: 0 };
  for (const e of events) {
    if (e.event !== "UserPromptSubmit" || typeof e.prompt_head !== "string") continue;
    const h = e.prompt_head;
    if (h.indexOf(PEER_TAG) >= 0 && h.indexOf(PEER_TAG) < 80) {
      c.peer++;
      const p = peerFromPrompt(h);
      if (!p || p.idle || !p.name) c.peerBad++;
    } else if (h.trimStart().startsWith(IDLE_NOTICE)) {
      c.idle++;
      const p = peerFromPrompt(h);
      if (!p || !p.idle || !p.name) c.idleBad++;
    }
  }
  return c;
}

// ---------- 4. transcript shapes ----------

const newScan = () => ({ rows: 0, compact: 0, compactBad: 0, stop: 0, stopBad: 0, mode: 0, modeBad: 0, modesOther: [],
  agentCalls: new Set(), launches: 0, launchBad: 0, tasks: 0, taskBad: 0, peer: 0, peerBad: 0, peerOther: 0, idle: 0, idleBad: 0 });

function rowText(o) {
  if (o.type === "attachment" && o.attachment && o.attachment.type === "queued_command") return typeof o.attachment.prompt === "string" ? o.attachment.prompt : "";
  if (o.type !== "user" || !o.message) return null;
  const c = o.message.content;
  return typeof c === "string" ? c : Array.isArray(c) ? ((c.find((b) => b && b.type === "text") || {}).text || "") : "";
}

// Feeds one parsed transcript row (an object; the caller drops rows outside the window). Counts only.
function scanRow(s, o) {
  if (!o || typeof o !== "object" || o.isSidechain) return;
  s.rows++;
  const items = () => parseLine(JSON.stringify(o));
  if (o.type === "system" && o.subtype === "compact_boundary") {
    s.compact++;
    if (!Number.isFinite(Date.parse(o.timestamp)) || !items().some((it) => it.kind === "note" && it.text === "Compacted")) s.compactBad++;
    return;
  }
  if (o.type === "system" && o.subtype === "stop_hook_summary") {
    s.stop++;
    // The compact gate reads hookErrors (a non-empty list = the stop was blocked) and the row's time.
    if (!Array.isArray(o.hookErrors) || !Number.isFinite(Date.parse(o.timestamp)) || !items().some((it) => it.kind === "stophook")) s.stopBad++;
    return;
  }
  if (o.type === "permission-mode") {
    s.mode++;
    if (typeof o.permissionMode !== "string") s.modeBad++;
    else if (!KNOWN_MODES.has(o.permissionMode)) { s.modeBad++; if (!s.modesOther.includes(o.permissionMode) && /^\w{1,30}$/.test(o.permissionMode)) s.modesOther.push(o.permissionMode); }
    return;
  }
  if (o.type === "assistant" && o.message && Array.isArray(o.message.content)) {
    for (const b of o.message.content) if (b && b.type === "tool_use" && AGENT_TOOLS.has(b.name) && typeof b.id === "string") s.agentCalls.add(b.id);
    return;
  }
  const org = o.origin || (o.attachment && o.attachment.origin) || null;
  const text = rowText(o);
  if (text === null) return;
  // An Agent call's result (its tool_use seen in the window): a background launch (2.1.285) or a foreground run's end.
  const c = o.message && Array.isArray(o.message.content) ? o.message.content : [];
  const result = c.find((b) => b && b.type === "tool_result" && s.agentCalls.has(b.tool_use_id));
  if (result && result.is_error !== true) {
    s.launches++;
    const r = items().find((it) => it.kind === "result" && it.toolId === result.tool_use_id);
    // A foreground run (2.1.353, field report 2026-12-19: web-fetch) ends with its result: status "completed", no
    // isAsync. subagents.js reads a non-launch result as that, so it passes too.
    const fg = !!o.toolUseResult && typeof o.toolUseResult === "object" && o.toolUseResult.status === "completed";
    if (!fg && (!r || !r.async || !r.agentId)) s.launchBad++;
    return;
  }
  const t = text.trimStart();
  if ((org && org.kind === "task-notification") || (o.attachment && o.attachment.commandMode === "task-notification") || (o.type === "user" && t.startsWith("<task-notification>"))) {
    s.tasks++;
    if (!items().some((it) => it.kind === "taskdone" && it.taskId)) s.taskBad++;
    return;
  }
  if (org && org.kind === "peer") {
    if (text.includes(PEER_TAG)) {
      s.peer++;
      const p = peerFromPrompt(text);
      if (!p || p.idle || !p.name) s.peerBad++;
    } else if (!t.startsWith(IDLE_NOTICE)) s.peerOther++;
  }
  if (t.startsWith(IDLE_NOTICE) && (o.isMeta || org)) {
    s.idle++;
    if (!IDLE_NAME.test(t)) s.idleBad++;
  }
}

// The transcript checks from a finished scan; ev: eventPeerCounts of the same run (the hook's side of peers).
function transcriptChecks(s, ev = { peer: 0, peerBad: 0, idle: 0, idleBad: 0 }) {
  const out = [];
  const one = (id, name, n, bad, what, none) => out.push(!n ? check(id, name, "unknown", none)
    : bad ? check(id, name, "fail", `${bad} of ${plural(n, what)} no longer parse`)
      : check(id, name, "pass", `${plural(n, what)} parse`));
  one("compact", "Compact boundaries", s.compact, s.compactBad, "compact_boundary row", "no compact in 7 days");
  one("stophook", "Stop-hook summaries", s.stop, s.stopBad, "stop_hook_summary row", "no stop_hook_summary in 7 days");
  if (!s.mode) out.push(check("mode", "Permission-mode rows", "unknown", "no permission-mode row in 7 days"));
  else if (s.modeBad) out.push(check("mode", "Permission-mode rows", "fail", `${s.modeBad} of ${plural(s.mode, "row")} have no known mode` + (s.modesOther.length ? ` (new: ${s.modesOther.join(", ")})` : "")));
  else out.push(check("mode", "Permission-mode rows", "pass", `${plural(s.mode, "row")}, all known modes`));
  one("agent-launch", "Sub-agent launches", s.launches, s.launchBad, "Agent result", "no sub-agent launched in 7 days");
  one("task-notification", "Sub-agent task notifications", s.tasks, s.taskBad, "task-notification row", "no task notification in 7 days");
  const peers = s.peer + ev.peer, peersBad = s.peerBad + ev.peerBad;
  const other = s.peerOther ? `; ${plural(s.peerOther, "peer row")} without the wrapper (read by their origin)` : "";
  out.push(!peers ? check("peer", "Peer messages", "unknown", "no cross-session message in the window" + other)
    : peersBad ? check("peer", "Peer messages", "fail", `${peersBad} of ${plural(peers, "cross-session message")} fail the peer parser` + other)
      : check("peer", "Peer messages", "pass", `${plural(peers, "cross-session message")} parse (${s.peer} in transcripts, ${ev.peer} at the hook)` + other));
  const idles = s.idle + ev.idle, idlesBad = s.idleBad + ev.idleBad;
  one("idle-notice", "Idle notices", idles, idlesBad, "idle notice", "no idle notice in the window");
  return out;
}

// ---------- 5. session status ----------

// statuses: the `status` field of each running lane's ~/.claude/sessions/<pid>.json (undefined when absent).
function sessionStatusCheck(statuses, w = null) {
  const name = "Session status files";
  if (!statuses.length) return check("session-status", name, "unknown", `no running ${wordsOf(w).one} has a session file`);
  const missing = statuses.filter((v) => typeof v !== "string").length;
  const other = [...new Set(statuses.filter((v) => typeof v === "string" && !KNOWN_STATUSES.has(v)))];
  const seen = [...new Set(statuses.filter((v) => KNOWN_STATUSES.has(v)))].sort();
  if (missing || other.length) {
    const parts = [];
    if (missing) parts.push(`${missing} without a status field`);
    if (other.length) parts.push("new value" + (other.length > 1 ? "s " : " ") + other.filter((v) => /^\w{1,30}$/.test(v)).join(", "));
    return check("session-status", name, "fail", `${plural(statuses.length, "file")}: ` + parts.join("; "));
  }
  return check("session-status", name, "pass", `${plural(statuses.length, "file")}: ${seen.join(", ")}`);
}

// ---------- folder access ----------

// Start-read meter (lib/startread.js): rows [{ name (the agent's short name), list (its stored starts) }]. Fails naming
// each agent whose newest start this week is more than 20% above the median of its earlier like ones (same shape: what
// Claude Code itself added to the first call); unknown when no agent has enough like starts to judge. Numbers and names only.
function startReadCheck(rows, now, w = null) {
  const SR = require("./startread");
  const name = "Fresh starts stay light";
  const judged = (rows || []).map((r) => ({ name: r && r.name, j: SR.judge(r && r.list, now) })).filter((r) => r.name && r.j.median != null);
  if (!judged.length) return check("start-read", name, "unknown", `no ${wordsOf(w).one} has ${SR.MIN_EARLIER + 1} like starts in the last 7 days`);
  const over = judged.filter((r) => r.j.over);
  if (!over.length) return check("start-read", name, "pass", `${plural(judged.length, wordsOf(w).one, wordsOf(w).many)} within 20% of their 7-day median start`);
  return check("start-read", name, "fail", over.map((r) => `${r.name} started at ${SR.kLabel(r.j.latest.tokens)}, ` +
    `${Math.round((r.j.latest.tokens / r.j.median - 1) * 100)}% above its 7-day median of ${SR.kLabel(r.j.median)}`).join("; "));
}

// Setup steps an update added (ruled 2026-12-09 1:49 PM CST: after an update, the keeper runs any new setup step).
// Each is a keeper guide whose onboarding step leaves its config key set, a "no" included (`{ "on": false }`), so an
// unset key = never asked on this Mac. A new step that ships with an update goes here; this file's change re-runs the
// self-check at the next launch (main/selfcheck.js codeId), so the row shows right after the update.
const SETUP_STEPS = [
  { guide: "self-clear.md", what: "agents clear themselves when they grow big", done: (c) => "selfClear" in c },
  { guide: "lean-start.md", what: "agents start light", done: (c) => "leanStart" in c || c.launchSettings != null },
  { guide: "lean-start.md § Size caps", what: "a size cap on each file agents read at start", done: (c) => "startCaps" in c },
  // Step 5 of the same guide (the live warning hook, hooks/cr-caps.mjs): owed only once caps are set with files; the
  // answer is startCaps.live, true or false. Caps unset or off: the step above covers it.
  { guide: "lean-start.md § Size caps step 5", what: "a warning the moment a capped file grows past its cap",
    done: (c) => { const s = c.startCaps; return !s || typeof s !== "object" || s.on === false || !Array.isArray(s.files) || !s.files.length || "live" in s; } },
  // Step 6 (the stop check, same hook on Stop; a keeper report 2026-12-16: Bash edits never reach step 5's warning): the
  // answer is startCaps.stop, true or false. A Mac that answered step 5 before this shipped is asked again for this.
  { guide: "lean-start.md § Size caps step 6", what: "an agent trims a capped file it pushed past its cap before it stops",
    done: (c) => { const s = c.startCaps; return !s || typeof s !== "object" || s.on === false || !Array.isArray(s.files) || !s.files.length || "stop" in s; } },
  { guide: "hook-templates.md", what: "ready-made hooks for rules the user keeps repeating", done: (c) => "hookTemplates" in c },
];
// Start-file caps (lean-start.md § Size caps; ruled 2026-12-09 4:43 PM CST): config startCaps.files = [{ path, cap }],
// each cap in characters, agreed with the project's own agent. chars(path) → the file's length now (null: unreadable).
// No files (unset, or the user's no) → null, the row is left out. Fails naming each file over its cap or unreadable.
function startCapsCheck(cfg, chars) {
  const files = cfg && cfg.startCaps && Array.isArray(cfg.startCaps.files) ? cfg.startCaps.files.filter((f) => f && typeof f.path === "string" && f.cap > 0) : [];
  if (!files.length) return null;
  const name = "Start files within their caps";
  const bad = [], said = []; // said: the same, by file name alone (the card's line; the whole path stays behind Details)
  for (const f of files) {
    const n = chars(f.path), base = f.path.split("/").filter(Boolean).pop() || f.path;
    if (n == null) { bad.push(`${f.path} can't be read`); said.push(`${base} can't be read`); }
    else if (n > f.cap) { const size = `is ${n.toLocaleString("en-US")} characters, cap ${Number(f.cap).toLocaleString("en-US")}`; bad.push(`${f.path} ${size}`); said.push(`${base} ${size}`); }
  }
  if (!bad.length) return check("start-caps", name, "pass", `${plural(files.length, "file")} within their caps`);
  return { ...check("start-caps", name, "fail", bad.join("; ")), say: said.join("; ") + "." };
}

// Tailscale, where the phone door is set up (lib/tailnet.js). t: { backend (tailnet backendOf, null = no answer),
// rec (the restarter's tailnet.json or null), restarter (its job runs here) } or null → the row is left out.
function tailnetCheck(t) {
  if (!t) return null;
  const name = "Tailscale is on for your phone";
  const rec = t.rec && typeof t.rec === "object" ? t.rec : null;
  if (t.backend === "Running" || t.backend === "Starting") {
    const more = rec && rec.why === "turned on" ? "; turned back on after this Mac's last restart" : t.restarter ? "; turned back on by itself after a restart" : "; the background restarter is off, so a restart can leave it off";
    return check("tailnet", name, "pass", "on" + more);
  }
  if (t.backend == null) return check("tailnet", name, "unknown", "Tailscale did not answer");
  if (t.backend === "NeedsLogin") return check("tailnet", name, "fail", "Tailscale is signed out on this Mac: sign in from its menu");
  return check("tailnet", name, "fail", "Tailscale is off on this Mac, so your phone and other views can't reach it: turn it on from its menu" + (rec && rec.why === "failed" ? " (it would not turn on by itself after the last restart)" : ""));
}

// The phone's direct switch (SPEC "One phone, every Mac directly: the design" › The switch): config phoneDirect is
// read at start and ignored, with one log line, when the link add-on is off or the phone address is not a Tailscale
// name. why: phone/direct.js mode's words for that, or "" → no row (the switch unset, or set and working).
function phoneDirectCheck(why) {
  if (typeof why !== "string" || !why) return null;
  return check("phone-direct", "Phone opens each Mac directly", "fail", why.replace(/\.$/, "") + ": fix that and restart Switchboard, or take phoneDirect out of config");
}

// Tools up to date (ruled 2026-12-15 4:19 PM CST): the few command-line tools the app and its agents lean on, where
// Homebrew installed them. t: { installed: `brew list --versions <TOOLS>` output (null: no answer), outdated: `brew
// outdated --json=v2` output (null: no answer), listAt: when Homebrew's own list was last fetched (ms, null: unknown),
// now } or null (no Homebrew) → the row is left out, as it is when Homebrew installed none of them. Homebrew compares
// against its LOCAL list (nothing is fetched here), so the reason says how old that list is, and a list past
// TOOLS_OLD_MS with nothing behind is unknown, never a pass. Nothing is installed from here: the reason names the
// commands for the keeper (the running agents live in tmux and run node, so those two wait for idle agents). Reasons hold tool names and versions only.
const TOOLS = ["git", "gh", "node", "tmux"];
const TOOLS_OLD_MS = 30 * DAY_MS;
const toolWord = (s) => String(s).replace(/[^\w.@+-]/g, "").slice(0, 40);
function toolsCheck(t) {
  if (!t) return null;
  const name = "Tools up to date";
  if (typeof t.installed !== "string") return check("tools", name, "unknown", "Homebrew did not answer");
  const have = new Map();
  for (const line of t.installed.split("\n")) {
    const p = line.trim().split(/\s+/);
    if (p.length >= 2 && TOOLS.includes(p[0])) have.set(p[0], toolWord(p[p.length - 1]));
  }
  if (!have.size) return null;
  let out = null;
  try { out = JSON.parse(t.outdated); } catch { out = null; }
  if (!out || !Array.isArray(out.formulae)) return check("tools", name, "unknown", "Homebrew did not answer");
  const behind = out.formulae.filter((f) => f && have.has(f.name) && !f.pinned && f.current_version);
  const days = Number.isFinite(t.listAt) && Number.isFinite(t.now) ? Math.max(0, Math.floor((t.now - t.listAt) / DAY_MS)) : null;
  const age = days == null ? "the age of Homebrew's list is not known" : days === 0 ? "Homebrew's list is from today" : `Homebrew's list is ${plural(days, "day")} old`;
  if (behind.length) {
    const names = TOOLS.filter((n) => behind.some((f) => f.name === n));
    const lines = names.map((n) => `${n} ${have.get(n)} → ${toolWord(behind.find((f) => f.name === n).current_version)}`);
    return { say: `Behind: ${lines.join(", ")}.`, ...check("tools", name, "fail", `${lines.join("; ")} (${age}). To update: brew update, then brew upgrade ${names.join(" ")}${names.some((n) => n === "tmux" || n === "node") ? " (tmux and node only while no agent is working)" : ""}`) };
  }
  if (days == null || days * DAY_MS > TOOLS_OLD_MS) return { ...check("tools", name, "unknown", `${age}: run brew update, then check again`), note: "Homebrew's list is old" };
  return check("tools", name, "pass", `${TOOLS.filter((n) => have.has(n)).map((n) => `${n} ${have.get(n)}`).join(", ")} (${age})`);
}

// cfg: the whole config.json object. No keeper in it → null (no one to run the steps; the row is left out). Config
// `setupSteps: false` leaves it out too (ruled 2026-12-10 10:57 AM CST): the Mac where the steps themselves are
// written has its own rules for what they cover, and is never asked.
function setupStepsCheck(cfg) {
  if (!cfg || typeof cfg !== "object" || !cfg.keeper || cfg.setupSteps === false) return null;
  const name = "Setup steps from updates";
  const owed = SETUP_STEPS.filter((s) => !s.done(cfg));
  if (!owed.length) return check("setup-steps", name, "pass", `${plural(SETUP_STEPS.length, "step")} done or answered`);
  return check("setup-steps", name, "fail", "not done yet: " + owed.map((s) => `${s.guide} (${s.what})`).join("; "));
}

// A model no one here has reviewed (SPEC § Model switch › New model review; his yes 2026-12-22 to § Proposals (n)). Claude
// Code moves a family alias ("opus") to its newest version on an update, so a lane can start running a model the user
// never weighed. Known = every version in the picker's list (CRUi.MODEL_PICKS) plus config modelsReviewed (the keeper
// writes each base it reviewed with the user, "opus-5-7", models.md step 6). lanes: [{ name, model }] (the lane's
// resolved model: status line id, else the transcript). No keeper, or config modelReview false → null (no one to run
// the review). A bare alias (no version in it) proves nothing and is skipped. Reason: model ids and lane names only.
function modelReviewCheck(cfg, lanes) {
  if (!cfg || typeof cfg !== "object" || !cfg.keeper || cfg.modelReview === false) return null;
  const UI = require("./ui"), name = "New model to review";
  const known = new Set([...UI.MODEL_PICKS.filter((m) => m.alias !== m.family).map((m) => UI.modelBase(m.alias)),
    ...(Array.isArray(cfg.modelsReviewed) ? cfg.modelsReviewed.map((b) => UI.modelBase(b)) : [])].filter(Boolean));
  const fresh = new Map(); // base → { id, names }
  for (const l of Array.isArray(lanes) ? lanes : []) {
    const base = l && UI.modelBase(l.model);
    if (!base || !/\d/.test(base) || known.has(base)) continue;
    const e = fresh.get(base) || { id: String(l.model).replace(/[^\w.\[\]-]/g, "").slice(0, 60), names: [] };
    if (l.name) e.names.push(String(l.name).slice(0, 40));
    fresh.set(base, e);
  }
  if (!fresh.size) return check("model-review", name, "pass", `${plural(known.size, "version")} known; every running model is one of them`);
  const label = (b) => b.replace(/^(\w)(\w*)-(\d+)(?:-(\d+))?$/, (_, a, r, x, y) => `${a.toUpperCase()}${r} ${x}${y ? "." + y : ""}`);
  const list = [...fresh].map(([b, e]) => `${label(b)} (${e.id}) on ${e.names.join(", ") || "an agent"}`);
  return { ...check("model-review", name, "fail", list.join("; ")), say: `Not reviewed yet: ${[...fresh.keys()].map(label).join(", ")}.` };
}

// The answer the user's last folder click stored (lib/folders.js; { at, folders } | null). Judged from that store only:
// the self-check never reads a folder itself, since an unattended read raises the very ask this guards against.
// act "folders" (ask now) or "fsettings" (open System Settings): the card's own button.
function folderAccessCheck(stored) {
  const FA = require("./folders"), st = FA.stateOf(stored), name = "Agents can open your folders";
  if (st === "allowed") return check("folders", name, "pass", "Desktop, Documents and Downloads opened");
  if (st === "blocked") return { ...check("folders", name, "fail", `macOS said no: ${FA.names(stored.folders, false).join(", ")}`), act: "fsettings" };
  return { ...check("folders", name, "fail", "not asked yet on this Mac"), act: "folders" };
}

// A start file over its cap is a card only once it has stayed over for CAPS_WAIT_MS (ruled 2026-12-29 9:36 AM CST, after
// a false card 2026-12-28: a run caught a file an agent was still trimming, as cr-caps.mjs had just told it to). The
// first run that finds it reads "not checked" and main runs again when the wait is up; still over → the card.
// since: when the fail was first seen (the store's selfcheckCapsSince). → { check, since } (since null once it passes).
const CAPS_WAIT_MS = 5 * 60000, CAPS_WAIT_NOTE = "Checking again shortly";
function capsHold(c, since, now) {
  if (!c || c.result !== "fail") return { check: c, since: null };
  const first = Number.isFinite(since) && since <= now ? since : now;
  if (now - first < CAPS_WAIT_MS) return { check: { ...check(c.id, c.name, "unknown", c.reason), note: CAPS_WAIT_NOTE }, since: first };
  return { check: c, since: first };
}
// The run that ends the wait is due: the wait is up and no run has started since.
const capsRecheckDue = (since, lastAt, now) => Number.isFinite(since) && now >= since + CAPS_WAIT_MS && !(lastAt >= since + CAPS_WAIT_MS);

// ---------- result ----------

// → { failed, unknown, passed, setup } (setup: how many of the fails are "never set up", not a break)
function summarize(checks) {
  const n = (r) => (checks || []).filter((c) => c.result === r).length;
  return { failed: n("fail"), unknown: n("unknown"), passed: n("pass"), setup: (checks || []).filter((c) => c.result === "fail" && c.setup).length };
}

const FOLDERS_NOTICE = "Allow folder access.";
const SETUP_NOTICE = "Setup isn't finished.";
// The rail's banner while a run has fails and the user has not dismissed it; "" otherwise.
function noticeText(view) {
  if (!view || !view.failed || view.dismissed) return "";
  if (view.setup && view.setup === view.failed) return SETUP_NOTICE;
  if (view.folders && view.failed === 1) return FOLDERS_NOTICE;
  return `Self-check: ${view.failed} need${view.failed === 1 ? "s" : ""} a look.`;
}

module.exports = {
  TZ, EVENTS_WINDOW_MS, TRANSCRIPT_WINDOW_MS, LISTEN_WIRING,
  nextRun, parseVersion, versionCheck, compareVersions, currentCheck, countSince, heldSendsCheck, cantReadCheck, REVIEWABLE, REVIEWED_FILE, RECHECK_FILE, reviewedTimes, countFrom, hookWiringCheck, agentsWiringCheck, listenWiringCheck, clearWiringCheck, lastTurnAt, hookActivityCheck, eventShapeCheck, eventPeerCounts,
  newScan, scanRow, transcriptChecks, sessionStatusCheck, folderAccessCheck, startReadCheck, startCapsCheck, CAPS_WAIT_MS, CAPS_WAIT_NOTE, capsHold, capsRecheckDue, tailnetCheck, phoneDirectCheck, TOOLS, toolsCheck, SETUP_STEPS, setupStepsCheck, modelReviewCheck, summarize, noticeText,
};
