"use strict";
// Live session-only schedules at a switch (src/lib/schedules.js). Rows are built in the shapes measured on real
// transcripts (2026-11-05), with made-up ids and no real prompt or command.

const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../src/lib/schedules");

const T0 = Date.parse("2026-11-05T15:00:00Z");
const iso = (ms) => new Date(ms).toISOString();
const use = (id, name, input, ts) => JSON.stringify({ type: "assistant", timestamp: iso(ts), message: { content: [{ type: "tool_use", id, name, input }] } });
const res = (id, tur, ts, extra = {}) => JSON.stringify({ type: "user", timestamp: iso(ts), message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok", ...extra }] }, toolUseResult: tur });
const note = (taskId, status, ts, type = "user") => JSON.stringify({ type, timestamp: iso(ts),
  ...(type === "user" ? { message: { role: "user", content: `<task-notification>\n<task-id>${taskId}</task-id>\n${status ? `<status>${status}</status>\n` : "<event>x</event>\n"}<summary>s</summary>\n</task-notification>` } }
    : { operation: "enqueue", content: `<task-notification>\n<task-id>${taskId}</task-id>\n${status ? `<status>${status}</status>\n` : ""}</task-notification>` }) });
const live = (lines, until = T0 + 3600e3, since = T0 - 1) => S.liveSchedules(lines, { since, until });

test("CronCreate: session-only crons count until CronDelete; durable ones and errors never", () => {
  const rows = [
    use("u1", "CronCreate", { cron: "7 * * * *", prompt: "p" }, T0), res("u1", { id: "c1", humanSchedule: "Every hour at :07", recurring: true, durable: false }, T0 + 1),
    use("u2", "CronCreate", { cron: "9 * * * *", prompt: "p" }, T0 + 2), res("u2", { id: "c2", humanSchedule: "h", recurring: true, durable: true }, T0 + 3),
    use("u3", "CronCreate", { cron: "bad", prompt: "p" }, T0 + 4), res("u3", { id: "c3" }, T0 + 5, { is_error: true }),
    use("u4", "CronCreate", { cron: "1 * * * *", prompt: "p" }, T0 + 6), res("u4", { id: "c4", humanSchedule: "h", recurring: true, durable: false }, T0 + 7),
  ];
  const { cronAt, ...counts } = live(rows);
  assert.deepEqual(counts, { cron: 2, wakeup: 0, monitor: 0, total: 2 });
  assert.ok(cronAt > 0, "the newest cron row's time (withStopCrons)");
  assert.equal(live([...rows, use("d1", "CronDelete", { id: "c1" }, T0 + 8)]).cron, 1);
  // Recurring session crons are taken to expire 7 days after creation.
  assert.equal(live(rows, T0 + S.RECURRING_TTL_MS + 10).cron, 0);
});

test("CronCreate one-shot: counted until its pinned time; a wildcard one-shot until deleted", () => {
  const at = new Date(T0); // local time, like Claude Code's scheduler
  const pin = `${(at.getMinutes() + 30) % 60} ${at.getHours() + (at.getMinutes() + 30 >= 60 ? 1 : 0)} ${at.getDate()} ${at.getMonth() + 1} *`;
  const rows = [use("u1", "CronCreate", { cron: pin, prompt: "p", recurring: false }, T0), res("u1", { id: "o1", humanSchedule: "h", recurring: false, durable: false }, T0 + 1)];
  assert.equal(live(rows, T0 + 10 * 60e3).cron, 1, "before its time");
  assert.equal(live(rows, T0 + 31 * 60e3).cron, 0, "fired");
  const wild = [use("u2", "CronCreate", { cron: "*/5 * * * *", prompt: "p", recurring: false }, T0), res("u2", { id: "o2", humanSchedule: "h", recurring: false, durable: false }, T0 + 1)];
  assert.equal(live(wild, T0 + 30 * 24 * 3600e3).cron, 1);
  assert.equal(S.oneShotAt("5 14 25 9 *", Date.parse("2026-10-01T00:00:00Z")) > Date.parse("2027-01-01T00:00:00Z"), true, "a date already past this year is next year's");
});

test("ScheduleWakeup: live until scheduledFor; a stop cancels them all", () => {
  const rows = [use("w1", "ScheduleWakeup", { delaySeconds: 1200, prompt: "p", reason: "r" }, T0), res("w1", { scheduledFor: T0 + 1200e3, clampedDelaySeconds: 1200, wasClamped: false }, T0 + 1)];
  assert.equal(live(rows, T0 + 600e3).wakeup, 1);
  assert.equal(live(rows, T0 + 1300e3).wakeup, 0, "fired");
  const stopped = [...rows, use("w2", "ScheduleWakeup", { stop: true }, T0 + 5), res("w2", { cancelledWakeups: 1, clampedDelaySeconds: 0, scheduledFor: 0, stopped: true, wasClamped: false }, T0 + 6)];
  assert.equal(live(stopped, T0 + 600e3).wakeup, 0);
});

test("Monitor: live until a notification with a status for its task, TaskStop, or its timeout; events alone keep it live", () => {
  const rows = [
    use("m1", "Monitor", { command: "c", description: "d", persistent: true }, T0), res("m1", { taskId: "bmon1", timeoutMs: 0, persistent: true }, T0 + 1),
    use("m2", "Monitor", { command: "c", description: "d", timeout_ms: 600000 }, T0 + 2), res("m2", { taskId: "bmon2", timeoutMs: 600000, persistent: false }, T0 + 3),
    note("bmon1", null, T0 + 10),
  ];
  assert.equal(live(rows, T0 + 60e3).monitor, 2);
  assert.equal(live(rows, T0 + 700e3).monitor, 1, "the 10-minute one timed out");
  assert.equal(live([...rows, note("bmon1", "killed", T0 + 20, "queue-operation")], T0 + 60e3).monitor, 1, "a final notification (queue row) ends it");
  assert.equal(live([...rows, use("s1", "TaskStop", { task_id: "bmon2" }, T0 + 30)], T0 + 60e3).monitor, 1, "TaskStop ends it");
});

test("only rows since the process started count (a restart drops every session schedule); sub-agent rows never", () => {
  const rows = [use("u1", "CronCreate", { cron: "7 * * * *", prompt: "p" }, T0), res("u1", { id: "c1", humanSchedule: "h", recurring: true, durable: false }, T0 + 1)];
  assert.equal(S.liveSchedules(rows, { since: T0 + 100, until: T0 + 3600e3 }).cron, 0);
  const side = rows.map((r) => JSON.stringify({ ...JSON.parse(r), isSidechain: true }));
  assert.equal(live(side).cron, 0);
  assert.equal(live(["not json", "", null]).total, 0);
});

test("marked: the fixed strings the transcript read keeps; schedulesText", () => {
  assert.equal(S.marked(use("u", "CronCreate", {}, T0)), true);
  assert.equal(S.marked(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "CronCreate" }] } })), false);
  assert.equal(S.marked(note("b1", "completed", T0)), true);
  assert.equal(S.schedulesText([{ short: "B", n: 1 }, { short: "G", n: 2 }]), "Had schedules: B (1), G (2).");
  assert.equal(S.schedulesText([], ["C"]), "Couldn't check schedules for C.");
  assert.equal(S.schedulesText(), "");
});
