"use strict";
// The plan limit (ruled 2026-11-05 4:33 PM CST: the session limit hit at ~4:28 and every cut-off lane still read
// "Thinking… 5m 12s"). Two halves, both pure:
// - limitOfRow: Claude Code's limit notice in a transcript. Measured on 2.1.x (the project's transcripts, 2026-11-05): an
//   assistant row with isApiErrorMessage true, error "rate_limit", model "<synthetic>", one text block "You've hit your
//   session limit · resets 5pm (America/Chicago)", and quotaLimits { status: "rejected", resetsAt (Unix s),
//   rateLimitType: "five_hour" }. The weekly window's type is taken to start "seven_day" and its text to say "weekly"
//   (not measured yet: none in the transcripts).
// - stepLimit: the app-wide limit (the banner, the aquarium) from the live account's meters and the lanes' notices,
//   kept until a fresh reading shows the window came back.

const CTZ = require("./central.js");
const TZ = CTZ.TZ; // the Mac's zone: Claude Code words a reset on the machine's clock
const LIMIT_TEXT = /\b(?:hit|reached)\s+your\s+(?:[\w-]+\s+){0,2}limit\b/i;
// One model's own limit, not the account's (measured 2026-12-02 11:32 AM CST: four lanes on Fable 5.2 stopped while the
// Opus lanes ran on): error "rate_limit", no quotaLimits, text "You're out of usage credits. /model to switch models.".
// Measured 2026-12-11 9:27 AM CST: the same stop now reads "You've hit your Fable limit · resets Dec 15 at 6am
// (America/Chicago). /model to switch models." WITH quotaLimits { status: "rejected", rateLimitType:
// "seven_day_overage_included", resetsAt }: a seven_day type that is not the account's week (the banner said "Weekly
// limit reached" at week 94%). The words decide: "/model to switch" or a limit named for a model is that model's own.
const MODEL_TEXT = /out of usage credits|\/model to switch|\b(?:hit|reached)\s+your\s+(?:opus|fable|sonnet|haiku)\b[\w .-]{0,20}?\s*limit\b/i;
// The server's per-minute limit, also error "rate_limit" ("Server is temporarily limiting requests (not your usage
// limit) · … per-minute rate limit", measured 2026-12-02): over in seconds, never a pause or a banner.
const BRIEF_TEXT = /not your usage limit|temporarily limiting requests/i;
// A model id ("claude-fable-5-2") → its name ("Fable"), or "".
const modelName = (m) => { const x = String(m || "").toLowerCase().match(/(opus|fable|sonnet|haiku)/); return x ? x[1][0].toUpperCase() + x[1].slice(1) : ""; };
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

// The Central wall clock (y, m 1-12, d, h, min) as ms, DST-safe: guess as UTC, then correct by Central's offset there.
function centralMs(y, m, d, h, min) {
  const want = Date.UTC(y, m - 1, d, h, min);
  let t = want + 6 * 3600000;
  for (let i = 0; i < 2; i++) {
    const p = partsOf(t);
    t += want - Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
  }
  return t;
}
function partsOf(ms) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric",
    weekday: "short", hourCycle: "h23" }).formatToParts(new Date(ms));
  const v = (k) => (f.find((x) => x.type === k) || {}).value;
  return { y: +v("year"), m: +v("month"), d: +v("day"), h: +v("hour"), min: +v("minute"), wd: WEEKDAYS.indexOf(String(v("weekday")).slice(0, 3).toLowerCase()) };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// "resets 5pm", "resets 4:30pm", "resets Wed 7pm" (Central) → the next such time after `at` (ms), or null.
// "resets Oct 20, 9am" (a long limit) names that day: this year, or next when a month 7+ behind `at`'s ("Jan 2" in Dec).
function resetFromText(text, at) {
  const d = String(text || "").match(/resets\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b/i);
  if (d) {
    if (!Number.isFinite(at)) return null;
    const p = partsOf(at), mo = MONTHS.indexOf(d[1].toLowerCase()) + 1;
    const h = (Number(d[3]) % 12) + (d[5].toLowerCase() === "p" ? 12 : 0);
    return centralMs(mo < p.m - 6 ? p.y + 1 : p.y, mo, Number(d[2]), h, Number(d[4] || 0));
  }
  const m = String(text || "").match(/resets\s+(?:(sun|mon|tue|wed|thu|fri|sat)[a-z]*,?\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b/i);
  if (!m || !Number.isFinite(at)) return null;
  let h = Number(m[2]) % 12;
  if (m[4].toLowerCase() === "p") h += 12;
  const min = Number(m[3] || 0), p = partsOf(at);
  for (let add = 0; add < 8; add++) {
    const day = new Date(Date.UTC(p.y, p.m - 1, p.d + add));
    const t = centralMs(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), h, min);
    if (t <= at) continue;
    if (m[1] && partsOf(t).wd !== WEEKDAYS.indexOf(m[1].toLowerCase())) continue;
    return t;
  }
  return null;
}

// A parsed transcript row (JSON object) → { scope: "session" | "week" | "model", resetsAt (ms | null) } or null. A model
// limit carries no model name: the row's model is "<synthetic>", so main adds the lane's own (model: "Fable").
function limitOfRow(o) {
  if (!o || o.type !== "assistant" || o.isSidechain) return null;
  const msg = o.message && typeof o.message === "object" ? o.message : null;
  const c = msg && msg.content;
  const text = typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (b && b.type === "text" && typeof b.text === "string" ? b.text : "")).join(" ") : "";
  const q = o.quotaLimits && typeof o.quotaLimits === "object" ? o.quotaLimits : null;
  const limited = o.error === "rate_limit" || (q && q.status === "rejected");
  if (!(o.isApiErrorMessage === true && limited) && !(o.isApiErrorMessage === true && LIMIT_TEXT.test(text))) return null;
  if (BRIEF_TEXT.test(text)) return null;
  const at = Date.parse(o.timestamp);
  const resetsAt = q && Number.isFinite(q.resetsAt) && q.resetsAt > 0 ? q.resetsAt * 1000 : resetFromText(text, Number.isFinite(at) ? at : Date.now());
  if (MODEL_TEXT.test(text)) return { scope: "model", resetsAt: Number.isFinite(resetsAt) ? resetsAt : null };
  const type = q && typeof q.rateLimitType === "string" ? q.rateLimitType : "";
  const scope = /^seven_day/.test(type) || (!type && /\bweek(?:ly)?\b/i.test(text)) ? "week" : "session";
  return { scope, resetsAt: Number.isFinite(resetsAt) ? resetsAt : null };
}

// The note the chat shows in the notice's place: "Session limit reached · resets 5:00 PM" (Central).
function noticeText(l, now = Date.now()) {
  if (l.scope === "model") return `${l.model || "Model"} limit reached${Number.isFinite(l.resetsAt) ? ` · resets ${CTZ.weekday(l.resetsAt)} ${CTZ.time(l.resetsAt)}` : ""}`;
  const head = l.scope === "week" ? "Weekly limit reached" : "Session limit reached";
  if (!Number.isFinite(l.resetsAt)) return head;
  const sameDay = partsOf(l.resetsAt).d === partsOf(now).d && l.resetsAt - now < 86400000;
  const time = CTZ.time(l.resetsAt), day = CTZ.weekday(l.resetsAt);
  return `${head} · resets ${l.scope === "week" || !sameDay ? day + " " : ""}${time}`;
}

// ---------- the app-wide limit ----------

const FULL = 100;
const GRACE_MS = 15 * 60 * 1000; // past the reset with no fresh reading: alive again anyway (nobody may run a thing)

// What the meters and the lanes say right now. usage: snapshot usage ({ five_hour, seven_day: { pct, resetsAt (s) } , ts }),
// notices: [{ scope, resetsAt (ms), at }] (each paused lane's notice, already filtered to the live account). The week wins.
function limitNow(usage, notices, now) {
  const fromMeter = (k, scope) => {
    const w = usage && usage[k];
    if (!w || w.justReset || typeof w.pct !== "number" || w.pct < FULL) return null;
    const r = Number.isFinite(w.resetsAt) ? w.resetsAt * 1000 : null;
    return r && r <= now ? null : { scope, resetsAt: r };
  };
  const fromLanes = (scope) => {
    let best = null;
    for (const n of notices || []) {
      if (!n || n.scope !== scope) continue;
      if (Number.isFinite(n.resetsAt) ? n.resetsAt <= now : now - (n.at || 0) > 5 * 3600000) continue;
      if (!best || (n.resetsAt || 0) > (best.resetsAt || 0)) best = { scope, resetsAt: Number.isFinite(n.resetsAt) ? n.resetsAt : null };
    }
    return best;
  };
  return fromMeter("seven_day", "week") || fromLanes("week") || fromMeter("five_hour", "session") || fromLanes("session");
}

// One step of the app-wide limit. prev: the last result (null when none). → { scope, resetsAt, since } or null.
// It starts as soon as a meter reads 100% or a lane is stopped by a notice whose reset is ahead; it ends (the revival)
// when neither says so any more and either the reset has not come yet (the meter dropped: a switch to another account)
// or a reading newer than the reset shows, or GRACE_MS after the reset with no reading at all.
function stepLimit(prev, { usage = null, notices = [], now = Date.now() } = {}) {
  const cur = limitNow(usage, notices, now);
  if (cur) {
    const resetsAt = cur.resetsAt ?? (prev && prev.scope === cur.scope ? prev.resetsAt : null);
    return prev && prev.scope === cur.scope && prev.resetsAt === resetsAt ? prev : { scope: cur.scope, resetsAt, since: prev && prev.scope === cur.scope ? prev.since : now };
  }
  if (!prev) return null;
  if (!Number.isFinite(prev.resetsAt) || now < prev.resetsAt) return null;
  const fresh = usage && Number.isFinite(usage.ts) && usage.ts >= prev.resetsAt;
  return fresh || now - prev.resetsAt >= GRACE_MS ? null : prev;
}

module.exports = { limitOfRow, resetFromText, noticeText, stepLimit, GRACE_MS, modelName };
