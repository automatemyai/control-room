#!/usr/bin/env node
// Template "now" (keeper hook-templates.md), on UserPromptSubmit: adds the current time to every prompt. Claude Code
// gives an agent today's date only, never the time, so "is it past 5?" or "how long ago was 9:31?" gets guessed.
// Options: timeZone (an IANA name, e.g. "America/Chicago"; default the Mac's own). One short line per prompt.
import { main, context } from "./_lib.mjs";

export function nowLine(date, timeZone) {
  const fmt = (o) => new Intl.DateTimeFormat("en-US", { ...o, ...(timeZone ? { timeZone } : {}) }).formatToParts(date);
  const p = Object.fromEntries(fmt({ weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).map((x) => [x.type, x.value]));
  const utc = date.toISOString().slice(11, 16);
  return `Now: ${p.weekday} ${p.month} ${p.day}, ${p.hour}:${p.minute} ${p.dayPeriod} ${p.timeZoneName} (${utc} UTC)`;
}

export function decide(input, opts, date = new Date()) {
  let tz = typeof opts.timeZone === "string" && opts.timeZone ? opts.timeZone : undefined;
  try { if (tz) new Intl.DateTimeFormat("en-US", { timeZone: tz }); } catch { tz = undefined; } // a bad name: the Mac's zone
  return context(input.hook_event_name || "UserPromptSubmit", nowLine(date, tz));
}

main(import.meta, "now", decide);
