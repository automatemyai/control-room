"use strict";
// Robots (SPEC "Robots"), the pure half: the user's Mac automations (launchd agents under config robots.prefix) as one
// read-only list.
// Main's src/main/robots.js reads the plists, launchctl and log-file mtimes and feeds them here; nothing here touches
// a file. 🚨 A model carries a name, schedule words, health, times and an exit code: never a program argument, an
// environment value or anything read from a log (logs can hold door codes, tenant names, account numbers). The one
// path a page sees is a log's stdout/stderr path inside fixAsk's text, so the lane knows where to look.

const CTZ = require("../../lib/central.js"); // the Mac's zone and its plain name
const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const STALE_FLOOR = 10 * MIN;  // a quiet interval robot (no log line) is never stale sooner: sleep, a slow run
const WATCH_SLACK = 30000;     // launchd fires an interval robot a little late; one sample a minute
const SLACK = 2 * HOUR;        // daily → 26 h, weekly → 7 d 2 h (a run missed while asleep fires on wake)

// The user's robots, from config `robots` (main/config.js robotsCatalog checks it; main.js sets it at createRobots):
//   prefix    the launchd label prefix listed ("com.example."); "" → no launchd robots, only Control Room's own rows
//   ownerKey  the owner file's key for a robot, "{label}" filled in (e.g. "scripts/{label}.plist"); "" → the label itself
//   names     clearer names than the label gives, by short id (the label without the prefix); the rest are derived
//   words     how a label's parts are written ("hvac" → "HVAC")
//   purposes  one plain sentence per robot, by short id, at the top of its page; a robot not listed shows none, never a guess
//   runLogs   the robot's own dated run logs' prefixes (<prefix>-YYYY-MM-DD.log) beside its launchd logs, by short id; most
//             robots print nothing to stdout, so its mtime alone reads every quiet robot as weeks old. Folders can be
//             shared, so each robot names its prefixes; unlisted: its own short id.
const EMPTY = Object.freeze({ prefix: "", ownerKey: "", names: {}, words: {}, purposes: {}, runLogs: {} });
let CAT = EMPTY;
function setCatalog(cat) { CAT = { ...EMPTY, ...(cat || {}) }; }
const prefix = () => CAT.prefix;

// Control Room's own two rows: their purposes; their owner is the keeper (setOwners).
const OWN_PURPOSES = {
  "control-room.selfcheck": "Weekly check that Claude Code output still reads.",
  "control-room.signals": "Checks Claude Code's status signals after each update.",
};
const purposeOf = (id) => OWN_PURPOSES[id] || (isRobot(id) && CAT.purposes[short(id)]) || "";

// The agent that owns each robot comes from the owner file (config robotOwnersFile: one row per tracked robot, key →
// agent): a roster key, matched without case ("INTEGRATOR" → "Integrator"). Control Room's own rows belong to config
// `keeper` (the agent that keeps Control Room). A robot with no row, or a value no roster agent has, gets no
// "Have X fix it" button and reads "Owner unregistered", never a guess. setOwners: { keys: roster keys, keeper } (main.js).
const OWN_IDS = new Set(["control-room.selfcheck", "control-room.signals"]);
let OWNERS = { keys: [], keeper: null };
function setOwners(o) {
  const keys = Array.isArray(o && o.keys) ? o.keys.filter((k) => typeof k === "string" && k) : [];
  OWNERS = { keys, keeper: o && keys.includes(o.keeper) ? o.keeper : null };
}
const rosterKey = (v) => { const s = typeof v === "string" ? v.toLowerCase() : ""; return (s && OWNERS.keys.find((k) => k.toLowerCase() === s)) || null; };
const ownerKeyOf = (id) => (CAT.ownerKey ? CAT.ownerKey.replace("{label}", id) : id);
function ownerOf(id, registry = {}) {
  if (OWN_IDS.has(id)) return OWNERS.keeper;
  return rosterKey(registry && registry[ownerKeyOf(id)]);
}

const isRobot = (label) => !!CAT.prefix && typeof label === "string" && label.startsWith(CAT.prefix);
const short = (label) => (isRobot(label) ? label.slice(CAT.prefix.length) : String(label || ""));

// <prefix>hvac-nightly → "HVAC nightly"; "-com-" joins as ".com".
function nameOf(label) {
  const s = short(label);
  if (CAT.names[s]) return CAT.names[s];
  const words = s.replace(/-com-/g, ".com-").split("-").filter(Boolean).map((w) => CAT.words[w] || w);
  const out = words.join(" ");
  return out ? out[0].toUpperCase() + out.slice(1) : s;
}

function runLogMatcher(label) {
  const pre = CAT.runLogs[short(label)] || [short(label)];
  const re = new RegExp(`^(${pre.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})-\\d{4}-\\d{2}-\\d{2}[^/]*\\.log$`);
  return (name) => re.test(name);
}

// ---------- schedule ----------

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ord = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
function clock(h, m) {
  const mm = String(m || 0).padStart(2, "0");
  return `${h % 12 || 12}:${mm} ${h < 12 ? "AM" : "PM"}`;
}
function every(sec) {
  if (sec < 60) return `Every ${sec} sec`;
  if (sec === 60) return "Every minute";
  if (sec % 3600 === 0) return sec === 3600 ? "Every hour" : `Every ${sec / 3600} hours`;
  return `Every ${Math.round(sec / 60)} min`;
}

// One StartCalendarInterval entry (launchd: an absent key = every value; Weekday 0 and 7 = Sunday).
function entryWords(e) {
  const at = e.Hour === undefined ? null : clock(e.Hour, e.Minute);
  if (e.Month !== undefined) return `Yearly ${e.Month}/${e.Day ?? 1}${at ? " " + at : ""}`;
  if (e.Day !== undefined) return `Monthly on the ${ord(e.Day)}${at ? " " + at : ""}`;
  if (e.Weekday !== undefined) return `${DAYS[e.Weekday % 7]}${at ? " " + at : " every hour"}`;
  if (at) return `Daily ${at}`;
  return e.Minute !== undefined ? `Hourly at :${String(e.Minute).padStart(2, "0")}` : "Every minute";
}
function entryPeriod(e) {
  if (e.Month !== undefined) return 366 * DAY;
  if (e.Day !== undefined) return 31 * DAY;
  if (e.Weekday !== undefined) return e.Hour === undefined ? HOUR : 7 * DAY;
  if (e.Hour !== undefined) return DAY;
  return e.Minute !== undefined ? HOUR : MIN;
}

// Several daily times at one minute: "Daily 7:20 AM–7:20 PM, every hour" when evenly spaced, else the first three.
function dailyRun(list) {
  if (list.length < 2 || !list.every((e) => e.Hour !== undefined && e.Weekday === undefined && e.Day === undefined && e.Month === undefined &&
    (e.Minute || 0) === (list[0].Minute || 0))) return null;
  const hs = list.map((e) => e.Hour).sort((a, b) => a - b), m = list[0].Minute || 0;
  const step = hs[1] - hs[0];
  if (step > 0 && hs.every((h, i) => !i || h - hs[i - 1] === step))
    return `Daily ${clock(hs[0], m)}–${clock(hs[hs.length - 1], m)}, every ${step === 1 ? "hour" : step + " hours"}`;
  const shown = hs.slice(0, 3).map((h) => clock(h, m)).join(", ");
  return `Daily ${shown}${hs.length > 3 ? ` +${hs.length - 3} more` : ""}`;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const andList = (xs) => xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1];

// Several entries: the time is said once for the entries that share it (ruled 2026-11-05: "Reads weird to show time
// twice"). Weekdays alone: "Mon, Wed, Fri · 9:35 AM"; with days of the month: "The 2nd of each month and Mondays ·
// 9:35 AM". Entries at other times, or with no hour, keep their own words; groups are joined with "and".
function calendarWords(list) {
  const groups = new Map(); // time → entries, in first-seen order; entries with no hour or a month stand alone
  const parts = [];
  for (const e of list) {
    if (e.Hour === undefined || e.Month !== undefined) { parts.push({ words: entryWords(e) }); continue; }
    const at = clock(e.Hour, e.Minute);
    if (!groups.has(at)) { groups.set(at, []); parts.push({ at }); }
    groups.get(at).push(e);
  }
  const out = parts.map((p) => {
    if (p.words) return p.words;
    const es = groups.get(p.at);
    if (es.length === 1) return entryWords(es[0]);
    if (es.some((e) => e.Day === undefined && e.Weekday === undefined)) return `Daily ${p.at}`; // a daily entry covers the rest
    const days = [...new Set(es.filter((e) => e.Day !== undefined).map((e) => e.Day))].sort((a, b) => a - b);
    const wds = [...new Set(es.filter((e) => e.Weekday !== undefined).map((e) => e.Weekday % 7))].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    if (days.length + wds.length === 1) return entryWords(es[0]); // the same entry twice
    if (!days.length) return `${wds.map((d) => DAYS[d]).join(", ")} · ${p.at}`;
    const month = `The ${andList(days.map(ord))} of each month`;
    return `${andList([month, ...wds.map((d) => DAY_NAMES[d] + "s")])} · ${p.at}`;
  });
  return [...new Set(out)].join(" and ");
}

// The plist's timing as plain words, plus kind and how long a quiet spell may last before it is Stale (null = never
// stale). launchd reads calendar times on the Mac's own clock (lib/central.js TZ; measured 2026-11-05).
function scheduleOf(p) {
  const ka = p.KeepAlive === true || (p.KeepAlive && typeof p.KeepAlive === "object");
  if (ka) return { kind: "always", words: "Always on (restarts if it stops)", staleMs: null };
  if (Number.isFinite(p.StartInterval) && p.StartInterval > 0)
    return { kind: "interval", words: every(p.StartInterval), everyMs: p.StartInterval * 1000,
      staleMs: Math.max(2 * p.StartInterval * 1000, STALE_FLOOR) };
  const cal = p.StartCalendarInterval;
  const list = Array.isArray(cal) ? cal.filter((e) => e && typeof e === "object") : cal && typeof cal === "object" ? [cal] : [];
  if (list.length) {
    const period = Math.min(...list.map(entryPeriod)); // it runs at least as often as its most frequent entry
    const words = dailyRun(list) || calendarWords(list);
    return { kind: "calendar", words, staleMs: period <= HOUR ? 2 * period : period + SLACK, cal: list };
  }
  if (p.RunAtLoad) return { kind: "login", words: "At login", staleMs: null };
  if (Array.isArray(p.WatchPaths) && p.WatchPaths.length) return { kind: "watch", words: "When a watched file changes", staleMs: null };
  return { kind: "none", words: "Only when started by hand", staleMs: null };
}

// A plist (as `plutil -convert json` gives it) → what main needs. Arguments and env are never kept; the log paths stay
// in main (for mtimes) and reach a page only inside fixAsk's text.
function plistModel(p) {
  if (!p || !isRobot(p.Label)) return null;
  return { label: p.Label, name: nameOf(p.Label), schedule: scheduleOf(p), disabled: p.Disabled === true,
    logs: [p.StandardOutPath, p.StandardErrorPath].filter((x) => typeof x === "string" && x) };
}

// ---------- "Have X fix it" ----------

const NEEDS_FIX = new Set(["failed", "notloaded", "stale"]);

// "Mon Nov 2 9:35 AM", on the Mac's clock.
function centralWhen(ms) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: CTZ.TZ, weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit" }).formatToParts(new Date(ms));
  const g = (t) => (f.find((x) => x.type === t) || {}).value || "";
  return `${g("weekday")} ${g("month")} ${g("day")} ${g("hour")}:${g("minute")} ${g("dayPeriod")}`;
}

// The ask a "Have X fix it" click sends to the owning lane (main/robots.js fix; lib/robotfix.js tracks it). r: a panel row
// plus `label` (launchd label, absent for an in-app row) and `logs` (stdout/stderr paths: paths only, never contents).
// "" when the robot is healthy or nobody owns it.
function fixAsk(r) {
  if (!r || !NEEDS_FIX.has(r.health)) return ""; // the caller drafts it only for an owned robot (main/robots.js withOwner)
  const where = r.app ? "in Control Room, not launchd" : `launchd ${r.label || r.id}`;
  const when = r.lastRun ? `, ${centralWhen(r.lastRun)} ${CTZ.label},` : "";
  let what;
  if (r.health === "notloaded") what = r.why === "Turned off in its plist" ? "is not loaded: it is turned off in its plist."
    : "is not loaded: its plist is there, but launchd has not loaded it.";
  else if (r.health === "stale") what = r.lastRun ? `is stale: it hasn't run when it should have (schedule: ${r.schedule}; last run ${centralWhen(r.lastRun)} ${CTZ.label}).`
    : `is stale: it has never run (schedule: ${r.schedule}).`;
  else if (Number.isFinite(r.exit) && r.exit < 0) what = `failed: its last run${when} was stopped (signal ${-r.exit}).`;
  else if (Number.isFinite(r.exit) && r.exit !== 0) what = `failed: its last run${when} ended with code ${r.exit}.`;
  else what = `failed: ${String(r.why || "it is not working").replace(/^./, (c) => c.toLowerCase())}.`;
  const logs = (r.logs || []).filter(Boolean);
  const logLine = !logs.length ? "" : logs.length === 2 && logs[0] !== logs[1] ? ` Its logs: stdout ${logs[0]}, stderr ${logs[1]}.`
    : ` Its log: ${logs[0]}.`;
  return `The ${r.name} robot (${where}) ${what}${logLine} Please read its log, find the cause, fix it, and tell me what happened.`;
}

// The self-check's failing checks as fixAsk's why: "After Claude Code 2.1.322, 1 check needs a look: Event shapes (…)".
function selfCheckWhy(fails, version) {
  const n = fails.length, list = fails.map((f) => `${f.name} (${f.reason})`).join("; ");
  return `${version ? `After Claude Code ${version}, ` : ""}${n} check${n === 1 ? " needs" : "s need"} a look: ${list}`;
}

// The same failing checks as the robot page's rows (ruled 2026-12-10 8:01 PM CST: plain rows, never raw paths wrapping):
// [{ name, items: [{ label, value }] }]. A start-cap line "<path> is 4,635 characters, cap 4,000" → { label: "handoff/b.md",
// value: "4,635 of 4,000" }; any other line keeps its words (value ""), its paths cut to their last two parts.
const shortPathOf = (p) => String(p).trim().split("/").filter(Boolean).slice(-2).join("/");
const PATHS = /(?:~|\/Users\/[^/]+)\/[^;()]*?([^/;()]+\/[^/;()\s]+\.\w+)/g; // "~/x y/z/b.md" → "z/b.md" (paths may hold spaces)
function selfCheckProblems(fails) {
  return (Array.isArray(fails) ? fails : []).map((f) => {
    const items = String((f && f.reason) || "").split(/;\s*/).map((s) => s.trim()).filter(Boolean).map((s) => {
      let m = s.match(/^(.+?) is ([\d,]+) characters, cap ([\d,]+)$/);
      if (m) return { label: shortPathOf(m[1]), value: `${m[2]} of ${m[3]}` };
      m = s.match(/^(.+?) can't be read$/);
      if (m) return { label: shortPathOf(m[1]), value: "Can't read" };
      return { label: s.replace(PATHS, "$1"), value: "" };
    });
    return { name: String((f && f.name) || "Check"), items };
  });
}

// ---------- the robot's own run file (<config robots.runDir>/<label>.json) ----------
// Written by the project's robots after each run (ruled 2026-11-05: dir 0700, file 0600, atomic), so a robot
// fixed and re-run by hand between launchd's runs stops reading Failed for days: launchd keeps its last exit code
// until its next scheduled run. 🚨 Untrusted input: only these fields, each type-checked; a wrong label, a bad type or
// a time in the future is ignored whole; no other text from it ever reaches a page.
const RUN_FILE_MAX = 4096;
function parseRunFile(text, label, now) {
  if (typeof text !== "string" || text.length > RUN_FILE_MAX) return null;
  let o;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || typeof o !== "object" || Array.isArray(o) || o.label !== label) return null;
  const at = typeof o.at === "string" ? Date.parse(o.at) : NaN;
  if (!Number.isFinite(at) || at > now + 5 * MIN) return null;
  if (o.status !== "ok" && o.status !== "failed") return null;
  if (typeof o.dry_run !== "boolean") return null;
  const next = typeof o.next === "string" && Number.isFinite(Date.parse(o.next)) ? Date.parse(o.next) : null;
  return { at, status: o.status, dryRun: o.dry_run, next };
}

// The next time a calendar schedule fires after `from` (launchd's clock is the Mac's; each UTC hour start is stepped
// back to the start of the Mac's hour it falls in, for a zone whose offset is not whole hours). null when nothing fires in the next 32 days.
function nextCalendarRun(list, from) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: CTZ.TZ, hourCycle: "h23", weekday: "short", month: "numeric",
    day: "numeric", hour: "numeric", minute: "numeric" });
  const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  let best = null;
  for (let u = Math.floor(from / HOUR) * HOUR; u < from + 32 * DAY + HOUR && best === null; u += HOUR) {
    const g = Object.fromEntries(parts.formatToParts(new Date(u)).map((x) => [x.type, x.value])), h = u - (Number(g.minute) || 0) * MIN;
    const c = { wd: WD[g.weekday], month: Number(g.month), day: Number(g.day), hour: Number(g.hour) % 24 };
    for (const e of list || []) {
      if (e.Month !== undefined && e.Month !== c.month) continue;
      if (e.Day !== undefined && e.Day !== c.day) continue;
      if (e.Weekday !== undefined && e.Weekday % 7 !== c.wd) continue;
      if (e.Hour !== undefined && e.Hour !== c.hour) continue;
      const mins = e.Minute !== undefined ? [e.Minute] : Array.from({ length: 60 }, (_, i) => i);
      for (const m of mins) { const t = h + m * MIN; if (t > from && (best === null || t < best)) { best = t; break; } }
    }
  }
  return best;
}

// The run file decides only when it is newer than launchd's own last run (launchdAt: launchd's run counter or its
// stdout/stderr log time, never the robot's dated logs). ok, real run → healthy, "Fixed since: last run ok <time>";
// ok, a test run (dry_run) → "tested", neutral: "Fixed: test run ok <time>; first real run <next>". Anything else:
// launchd decides (null). verdict: healthOf's answer; schedule: scheduleOf's.
function judgeByRunFile(verdict, file, launchdAt, schedule, now) {
  if (!file || file.status !== "ok" || file.at <= (launchdAt || 0)) return null;
  if (verdict.health === "running" || verdict.health === "notloaded") return null;
  if (!file.dryRun) return { health: "ok", why: "", note: `Fixed since: last run ok ${shortWhen(file.at, now)}` };
  const next = file.next && file.next > now ? file.next : schedule && schedule.kind === "calendar" ? nextCalendarRun(schedule.cal, now) : null;
  const first = next ? centralWhen(next) : schedule && schedule.kind === "interval" ? `within ${schedule.words.toLowerCase().replace(/^every /, "")}` : "at its next run";
  return { health: "tested", why: "", note: `Fixed: test run ok ${shortWhen(file.at, now)}; first real run ${first}` };
}

// ---------- the list's one line per robot ----------

// "9:35 PM" today, "Yesterday 9:35 PM", "Mon 9:35 AM" this week, else "Nov 2": the Mac's clock, short.
function shortWhen(ms, now) {
  const tz = CTZ.TZ;
  const day = (t) => new Date(t).toLocaleDateString("en-US", { timeZone: tz });
  const time = new Date(ms).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  if (day(ms) === day(now)) return time;
  if (day(ms) === day(now - DAY)) return "Yesterday " + time;
  if (now - ms < 6 * DAY && ms <= now) return new Date(ms).toLocaleDateString("en-US", { timeZone: tz, weekday: "short" }) + " " + time;
  return new Date(ms).toLocaleDateString("en-US", { timeZone: tz, month: "short", day: "numeric" });
}

// "Running · 2 min", "9:35 AM · ended with code 1", "Yesterday 2:00 AM · OK", "Mon 9:35 AM · overdue", "Not loaded".
// r: a panel row plus runningSince (ms: first seen running, a lower bound) | null.
function rowLine(r, now) {
  if (r.note) return r.note;
  const last = r.lastRun ? shortWhen(r.lastRun, now) : "";
  if (r.health === "running") {
    if (!r.runningSince) return "Running";
    const m = Math.floor((now - r.runningSince) / MIN);
    return `Running · ${m < 1 ? "just started" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`}`;
  }
  if (r.health === "notloaded") return r.why === "Turned off in its plist" ? "Not loaded · turned off" : "Not loaded";
  if (r.health === "stale") return last ? `${last} · overdue` : "Never ran · overdue";
  if (r.health === "failed") {
    const what = Number.isFinite(r.exit) && r.exit < 0 ? `stopped (signal ${-r.exit})` : Number.isFinite(r.exit) && r.exit !== 0 ? `ended with code ${r.exit}`
      : "not running";
    return last ? `${last} · ${what}` : what[0].toUpperCase() + what.slice(1);
  }
  return last ? `${last} · OK` : `No run yet · ${r.schedule}`;
}

// The list's groups, in order: needs a look (Failed first), running, healthy (folded under "N healthy").
const groupOf = (health) => (health === "running" ? "running" : health === "tested" || health === "waiting" ? "tested" : health === "ok" ? "ok" : "look");

// ---------- launchctl ----------

// `launchctl print gui/<uid>/<label>`: the service's own top-level lines only (one tab deep); env blocks are skipped.
function parsePrint(text) {
  const out = { state: null, pid: null, runs: null, lastExit: null, signal: null };
  for (const line of String(text || "").split("\n")) {
    const m = /^\t([a-z ]+) = (.*)$/.exec(line);
    if (!m) continue;
    const [, k, v] = m;
    if (k === "state") out.state = v.trim();
    else if (k === "pid" && /^\d+$/.test(v)) out.pid = Number(v);
    else if (k === "runs" && /^\d+$/.test(v)) out.runs = Number(v);
    else if (k === "last exit code" && /^-?\d+/.test(v)) out.lastExit = parseInt(v, 10);
    else if (k === "last terminating signal") { const s = /(\d+)\s*$/.exec(v); if (s) out.signal = Number(s[1]); }
  }
  return out;
}

// `launchctl list`: PID, Status, Label per line ("-" = no pid; a negative status = the signal that ended it).
function parseList(text) {
  const map = new Map();
  for (const line of String(text || "").split("\n")) {
    const m = /^(-|\d+)\t(-?\d+|-)\t(\S+)$/.exec(line.trim());
    if (m && isRobot(m[3])) map.set(m[3], { pid: m[1] === "-" ? null : Number(m[1]), status: m[2] === "-" ? null : Number(m[2]) });
  }
  return map;
}

// ---------- health ----------

const RANK = { failed: 0, notloaded: 1, stale: 2, running: 3, waiting: 4, tested: 4, ok: 5 };

// r: { schedule, loaded, running, exit (0, n, or -signal; null = never exited), lastRun (ms|null), since (ms: the plist's
// mtime, for a robot that has never run), watchedMs (how long launchd's run counter has been sampled: a quiet interval
// robot gets no Stale verdict until one interval and WATCH_SLACK have been watched) }. Running wins: mid-run, no verdict.
function healthOf(r, now) {
  if (!r.loaded) return { health: "notloaded", why: r.disabled ? "Turned off in its plist" : "Its plist is there, but launchd has not loaded it" };
  if (r.running) return { health: "running", why: "" };
  if (r.schedule.kind === "always") return { health: "failed", why: "Should always be on, but it is not running" };
  if (Number.isFinite(r.exit) && r.exit !== 0)
    return { health: "failed", why: r.exit < 0 ? `Last run was stopped (signal ${-r.exit})` : `Last run ended with code ${r.exit}` };
  const s = r.schedule.staleMs;
  const ref = r.lastRun || r.since || null;
  const unseen = r.schedule.kind === "interval" && !((r.watchedMs || 0) >= r.schedule.everyMs + WATCH_SLACK);
  if (s && ref && now - ref > s && !unseen) return { health: "stale", why: r.lastRun ? "Hasn't run when it should have" : "Has never run" };
  return { health: "ok", why: "" };
}

// Problems first (Failed, Not loaded, Stale), then running, then OK; by name within each.
function sortRobots(list) {
  return list.slice().sort((a, b) => (RANK[a.health] - RANK[b.health]) || a.name.localeCompare(b.name));
}

// The snapshot's part: the menu row's count (every problem) and the gear's dot (Failed or Not loaded only).
// shown: the sidebar's Robots group (ruled 2026-11-06 12:00 PM CST: "Yes I like that"), the robots running now or
// needing a look, in the list's order; a fix under way shows its words. Names and lines only, as the panel shows them.
const SIDEBAR = new Set(["failed", "notloaded", "stale", "running"]);
function summary(list) {
  const n = (h) => list.filter((r) => r.health === h).length;
  const shown = list.filter((r) => SIDEBAR.has(r.health))
    .map((r) => ({ id: r.id, name: r.name, health: r.health, line: (r.fix && r.fix.busy ? r.fix.text : r.line) || "", purpose: purposeOf(r.id) }));
  return { total: list.length, problems: n("failed") + n("notloaded") + n("stale"), alert: n("failed") + n("notloaded") > 0, shown };
}

module.exports = { nextCalendarRun, setCatalog, setOwners, prefix, isRobot, ownerKeyOf, OWN_PURPOSES, purposeOf, ownerOf, fixAsk, selfCheckWhy, selfCheckProblems, shortWhen, rowLine, groupOf, parseRunFile, judgeByRunFile, nameOf, runLogMatcher, scheduleOf, plistModel, parsePrint, parseList, healthOf, sortRobots, summary, HOUR, DAY };
