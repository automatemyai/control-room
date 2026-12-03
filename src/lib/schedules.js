"use strict";
// Which lanes hold a live session-only schedule at an account switch (wanted by the Integrator, 2026-11-05): the
// watchdog's restart drops them, so the switch summary says "Had schedules: B (1), G (2)". Pure; main greps the
// transcript rows (account-io.js scheduleLines) and passes the raw lines in. Nothing here keeps or returns a prompt,
// a command or any message text: only ids, times and counts.
//
// Shapes measured on Claude Code 2.1.x transcripts (2026-11-05, structure only, the project's lanes):
// - CronCreate: tool_use input { cron, prompt, recurring? }; its result row's toolUseResult { id, humanSchedule,
//   recurring, durable }. durable false = session-only (true is on disk and survives a restart: not counted).
//   Ends at CronDelete { id }. A one-shot (recurring false) fires once: counted until its time when the cron pins
//   minute, hour, day and month, else until deleted. Recurring session crons are taken to expire 7 days after creation
//   (Claude Code's documented limit; not measured).
// - ScheduleWakeup: input { delaySeconds, prompt, reason } → toolUseResult { scheduledFor (ms), clampedDelaySeconds,
//   wasClamped }; live until scheduledFor. input { stop: true } → { cancelledWakeups, stopped: true } cancels them all.
// - Monitor: input { command, description, timeout_ms?, persistent? } → toolUseResult { taskId, timeoutMs, persistent }.
//   Its events arrive as <task-notification> with <event> and no <status>; it ends at a notification for its
//   <task-id> that carries <status> (completed, killed, stopped, failed…), at TaskStop { task_id }, or after timeoutMs
//   when that is not 0.
// Every schedule here lives in the Claude process only, so rows before the process started are not counted.

// Fixed strings a row must hold to matter (grep -F); anything else is never read.
const MARKS = ['"name":"CronCreate"', '"name":"CronDelete"', '"name":"ScheduleWakeup"', '"name":"Monitor"', '"name":"TaskStop"',
  '"humanSchedule":', '"scheduledFor":', '"persistent":', '"cancelledWakeups":', "<task-notification>\\n<task-id>"];
const RECURRING_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const marked = (line) => MARKS.some((m) => line.includes(m));

// A one-shot cron's fire time (ms) when minute, hour, day and month are plain numbers (local time, like Claude Code's
// scheduler); null otherwise. The first such time at or after its creation.
function oneShotAt(cron, createdAt) {
  const f = String(cron || "").trim().split(/\s+/);
  if (f.length !== 5 || !f.slice(0, 4).every((x) => /^\d{1,2}$/.test(x))) return null;
  const [mi, h, dom, mon] = f.slice(0, 4).map(Number);
  const y = new Date(createdAt).getFullYear();
  let at = new Date(y, mon - 1, dom, h, mi).getTime();
  if (at < createdAt - 60000) at = new Date(y + 1, mon - 1, dom, h, mi).getTime();
  return at;
}

// lines: raw transcript rows in file order (only marked ones need be passed). since: the Claude process's start (ms);
// until: the switch (ms). → { cron, wakeup, monitor, total }.
function liveSchedules(lines, { since = 0, until = Date.now() } = {}) {
  const uses = new Map();   // tool_use id -> { name, input, ts }
  const crons = new Map();  // cron id -> { until (ms | Infinity) }
  let wakes = [];           // [scheduledFor ms]
  const mons = new Map();   // task id -> { until }
  let cronAt = 0;
  for (const line of lines || []) {
    const raw = String(line || "");
    if (!marked(raw)) continue;
    let o;
    try { o = JSON.parse(raw); } catch { continue; }
    if (!o || typeof o !== "object" || o.isSidechain) continue;
    const ts = Date.parse(o.timestamp);
    if (Number.isFinite(ts) && (ts < since || ts > until)) continue;
    const at = Number.isFinite(ts) ? ts : until;
    const content = o.message && Array.isArray(o.message.content) ? o.message.content : [];
    if (o.type === "assistant") {
      for (const b of content) {
        if (!b || b.type !== "tool_use" || typeof b.name !== "string") continue;
        const i = b.input && typeof b.input === "object" ? b.input : {};
        if (b.name === "CronDelete" && typeof i.id === "string") { crons.delete(i.id); cronAt = Math.max(cronAt, at); }
        else if (b.name === "TaskStop" && typeof i.task_id === "string") mons.delete(i.task_id);
        else if (b.name === "ScheduleWakeup" && i.stop === true) wakes = [];
        if ((b.name === "CronCreate" || b.name === "ScheduleWakeup" || b.name === "Monitor") && typeof b.id === "string") {
          uses.set(b.id, { name: b.name, input: { cron: typeof i.cron === "string" ? i.cron : "", recurring: i.recurring }, ts: at });
        }
      }
      continue;
    }
    const tur = o.toolUseResult && typeof o.toolUseResult === "object" ? o.toolUseResult : null;
    for (const b of content) {
      if (!b || b.type !== "tool_result" || !uses.has(b.tool_use_id) || b.is_error === true || !tur) continue;
      const u = uses.get(b.tool_use_id);
      uses.delete(b.tool_use_id);
      if (u.name === "CronCreate" && typeof tur.id === "string" && tur.durable !== true) {
        const recurring = tur.recurring === false || u.input.recurring === false ? false : true;
        const end = recurring ? u.ts + RECURRING_TTL_MS : (oneShotAt(u.input.cron, u.ts) ?? Infinity);
        crons.set(tur.id, { until: end });
        cronAt = Math.max(cronAt, at);
      } else if (u.name === "ScheduleWakeup") {
        if (tur.stopped === true) wakes = [];
        else if (typeof tur.scheduledFor === "number" && tur.scheduledFor > 0) wakes.push(tur.scheduledFor);
      } else if (u.name === "Monitor" && typeof tur.taskId === "string") {
        const t = Number(tur.timeoutMs) || 0;
        mons.set(tur.taskId, { until: t > 0 ? u.ts + t : Infinity });
      }
    }
    // A finished background task: its notification carries <status> (an event alone has none).
    if (raw.includes("<task-notification>")) {
      for (const seg of raw.split("<task-notification>").slice(1)) {
        const id = (seg.match(/<task-id>([^<]{1,64})<\/task-id>/) || [])[1];
        if (id && /<status>[a-z_]{1,24}<\/status>/.test(seg)) mons.delete(id);
      }
    }
  }
  const cron = [...crons.values()].filter((c) => c.until > until).length;
  // cronAt: the newest CronCreate / CronDelete row counted (withStopCrons).
  const wakeup = wakes.filter((w) => w > until).length;
  const monitor = [...mons.values()].filter((m) => m.until > until).length;
  return { cron, wakeup, monitor, total: cron + wakeup + monitor, cronAt };
}

// The lane's newest Stop (lib/state.js lastStop) carries crons, the hook's count of Claude Code's own session_crons. It
// replaces the transcript's cron count when it is newer than the last cron row read and from the running process (at or
// after since); wake-ups and monitors stay the transcript's (session_crons is not known to hold them). An older hook
// (no count): the transcript's, unchanged.
function withStopCrons(live, stop, since = 0) {
  if (!live || !stop || !Number.isInteger(stop.crons) || !Number.isFinite(stop.at) || stop.at < since || stop.at <= (live.cronAt || 0)) return live;
  return { ...live, cron: stop.crons, total: stop.crons + live.wakeup + live.monitor, fromStop: true };
}

// The summary's line. had: [{ short, n }] (n > 0), unread: [short] (couldn't check). "" when there is nothing to say.
function schedulesText(had = [], unread = []) {
  const parts = [];
  if (had.length) parts.push(`Had schedules: ${had.map((h) => `${h.short} (${h.n})`).join(", ")}.`);
  if (unread.length) parts.push(`Couldn't check schedules for ${unread.join(", ")}.`);
  return parts.join(" ");
}

module.exports = { marked, oneShotAt, liveSchedules, withStopCrons, schedulesText, RECURRING_TTL_MS };
