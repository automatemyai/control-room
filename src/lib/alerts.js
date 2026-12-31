"use strict";
// Lock-screen alerts (SPEC "Phone · Lock-screen alerts"), the deciding half: which alerts a state change makes,
// and whether they go out at all. Pure; main's alertwatch.js feeds it once a second and sends what it returns.
// - A lane newly in needs-you → "<lane> needs you", opens its chat.
// - A flush that was running is done → "Flush N done", opens the Flush screen.
// - A thread agent's proposal newly waits on the user (lib/proposals.js, live) → "Thread agent" · "A thread agent is asking you
//   to confirm something", opens the Inbox pane's Drafts tab. Never its title or detail (they come from email).
// - A flush is delayed: a lane IN it has waited on the user 15 minutes with no click (main's waitclock.js)
//   → "Flush N is waiting on you" · "<lane> has waited 15 min", opens that lane's chat.
// - The lanes watchdog newly confirms Claude Code signed out (its signed-out file's alertedAt, main's account-io.js
//   signedOutFile) → "Signed out" · "Claude Code needs a sign-in; nothing can work until then", opens the app. One per
//   outage: the same alertedAt never alerts twice. The Mac's own notification is the watchdog's, never this app's.
// - An account's sign-in ends within 7 days or has ended (lib/acctview.js endsCard) → "Sign-in ending" · its card title
//   ("me@'s sign-in could end as soon as Tue"), opens the app. One per account and date; under the Signed out setting.
// - A lane has waited on the user an hour (WAITING_MS: needs-you, or a finished turn not yet opened; never a muted lane's
//   finished turn, nor a row the user marked or snoozed) → "<lane>" · "has waited on you 1 h", opens its chat. One per
//   episode: it goes again only after the lane stops waiting and starts again (ruled 2026-12-16: two lanes sat waiting
//   overnight).
// - An agent sends the user a notification of its own (its PushNotification call, read from its transcript: an event,
//   not a state; noticeAlert, fed through alertwatch.js event) → "<lane>" · "sent you a notification", opens its chat.
//   Never the agent's words: they are message text. The chat's card shows them.
// Each kind has its own on/off in Settings → Alerts (one setting on the Mac, both doors; default on), checked by
// main before a send (allowed). Nothing goes out unless the user is away from the desktop at that moment; what happened
// while the user was at the desk is never sent later. Alerts never carry message text (a reply can hold codes) and never
// an approve or send action. This app sends no text messages (ruled 2026-11-05): these alerts replaced them.

const WAIT_MS = 15 * 60 * 1000; // the flush-delayed clock

// Lanes in the flush whose needs-you episode has waited WAIT_MS with no click from the user since it began.
// episodes: waitclock.js's { key: { start } }; clickAt: the user's last click anywhere in the app.
function stuckKeys(episodes, clickAt, now, waitMs = WAIT_MS) {
  return Object.keys(episodes || {}).filter((k) => {
    const e = episodes[k];
    return e && Number.isFinite(e.start) && now - Math.max(e.start, clickAt || 0) >= waitMs;
  }).sort();
}

// Lanes waiting on the user WAITING_MS or more: needs-you (any lane), or a finished turn not yet opened (an unmuted lane
// only). A row the user marked or snoozed is the user's own reminder, never this one. muted: key → true.
const WAITING_MS = 60 * 60 * 1000;
function waitingKeys(keys, records, muted, isRunning, now, waitMs = WAITING_MS) {
  return keys.filter((k) => {
    const r = records[k];
    if (!r || !Number.isFinite(r.since) || now - r.since < waitMs) return false;
    if (r.status === "needs") return isRunning(k);
    return r.status === "unread" && !r.markedUnread && !(muted || {})[k];
  }).sort();
}

// cur: { needs: [keys], waiting?: [keys], flush: { n, phase } | null, stuck: [keys], proposals?: [live proposal ids], signedOut?: alertedAt | "" }; prev: the state this returned last time,
// or null on the first call (an app start: nothing is "new" yet). away: the user is away from the desktop now.
// names: key → "A Data Ingest". → { alerts: [{ tag, title, body, open }], state }
function nextAlerts(prev, cur, away, names = {}) {
  const state = { needs: [...new Set(cur.needs || [])].sort(), waiting: [...new Set(cur.waiting || [])].sort(), stuck: [...new Set(cur.stuck || [])].sort(),
    proposals: [...new Set(cur.proposals || [])].sort(),
    flush: cur.flush ? { n: cur.flush.n, phase: cur.flush.phase } : null, signedOut: String(cur.signedOut || ""),
    ending: cur.ending && cur.ending.tag ? { tag: String(cur.ending.tag), title: String(cur.ending.title || "") } : null };
  if (!prev) return { alerts: [], state };
  const alerts = [];
  const name = (k) => names[k] || k;
  for (const k of state.needs) {
    if (!prev.needs.includes(k)) alerts.push({ tag: "needs-" + k, title: name(k), body: "needs you", open: "chat:" + k });
  }
  for (const k of state.waiting) {
    if (!(prev.waiting || []).includes(k)) alerts.push({ tag: "waiting-" + k, title: name(k), body: "has waited on you 1 h", open: "chat:" + k });
  }
  for (const id of state.proposals) {
    if (!(prev.proposals || []).includes(id)) alerts.push({ tag: "proposal-" + id, title: "Thread agent", body: "A thread agent is asking you to confirm something", open: "inbox" });
  }
  if (state.signedOut && state.signedOut !== (prev.signedOut || "")) {
    alerts.push({ tag: "signedout-" + state.signedOut, title: "Signed out", body: "Claude Code needs a sign-in; nothing can work until then", open: "" });
  }
  if (state.ending && state.ending.tag !== (prev.ending ? prev.ending.tag : "")) {
    alerts.push({ tag: "signedout-ends-" + state.ending.tag, title: "Sign-in ending", body: state.ending.title, open: "" });
  }
  const f = state.flush, pf = prev.flush;
  if (f && pf && f.n === pf.n && pf.phase === "running" && f.phase === "done") {
    alerts.push({ tag: "flush-" + f.n, title: `Flush ${f.n} done`, body: "Every lane in it is through.", open: "flush" });
  }
  if (f && f.phase === "running") {
    for (const k of state.stuck) {
      if (!prev.stuck.includes(k)) alerts.push({ tag: "stuck-" + f.n + "-" + k, title: `Flush ${f.n} is waiting on you`, body: `${name(k)} has waited 15 min`, open: "chat:" + k });
    }
  }
  return { alerts: away ? alerts : [], state };
}

// The kinds the user can turn off, in Settings order: the setting (in the Mac's store, absent = on) and its row label.
// A kind is read off the tag nextAlerts gives it, so the payload sent stays { tag, title, body, open }.
const KINDS = [
  { kind: "stuck", setting: "alertStuck", label: "Flush delayed", prefix: "stuck-" },
  { kind: "done", setting: "alertDone", label: "Flush done", prefix: "flush-" },
  { kind: "needs", setting: "alertNeeds", label: "A lane needs you", prefix: "needs-" },
  { kind: "waiting", setting: "alertWaiting", label: "A lane waits an hour", prefix: "waiting-" },
  { kind: "notify", setting: "alertNotify", label: "A lane notifies you", prefix: "notify-" },
  { kind: "proposal", setting: "alertProposal", label: "A thread agent asks you", prefix: "proposal-" },
  { kind: "signedout", setting: "alertSignedOut", label: "Signed out", prefix: "signedout-" },
];
const kindOf = (a) => KINDS.find((x) => String(a && a.tag || "").startsWith(x.prefix)) || null;
// settings: the Mac's store settings. An alert of an unknown kind never goes.
function allowed(alerts, settings) {
  const s = settings || {};
  return alerts.filter((a) => { const k = kindOf(a); return !!k && s[k.setting] !== false; });
}

// The alert for an agent's own notification. id: the transcript item's id (one alert per call, whatever is re-read).
function noticeAlert(key, id, name) {
  const tail = String(id || "").replace(/[^A-Za-z0-9]/g, "").slice(-24);
  return { tag: "notify-" + key + (tail ? "-" + tail : ""), title: name || key, body: "sent you a notification", open: "chat:" + key };
}
// Whether a transcript item is a notification to alert for: a notice read live (never the first read of a transcript,
// a re-read, or an old row: FRESH_MS), so a restart never sends old news.
const FRESH_MS = 2 * 60 * 1000;
const noticeIsNew = (item, { live, now }) => !!item && item.kind === "notice" && !!live && Number.isFinite(item.ts) && now - item.ts < FRESH_MS && now - item.ts > -FRESH_MS;

// Away from the desktop: the Mac's screen is locked, or no keyboard or mouse input for 5 minutes.
const AWAY_IDLE_S = 5 * 60;
function isAway(idleSeconds, locked) {
  return !!locked || (Number.isFinite(idleSeconds) && idleSeconds >= AWAY_IDLE_S);
}

// The open target an alert's tap carries, checked on both ends: "flush", "inbox" (its Drafts tab) or "chat:<key>".
function openTarget(s, validKey) {
  const v = String(s ?? "");
  if (v === "flush" || v === "inbox") return v;
  const m = /^chat:([A-Za-z]{1,20})$/.exec(v);
  return m && validKey(m[1]) ? v : null;
}

// Lanes in needs-you long enough to alert: an episode under NEEDS_SETTLE_MS old waits, so a prompt Switchboard answers
// itself (the Claude in Chrome offer, main refuseChrome, within ~300 ms) never reaches his lock screen (2026-11-24).
const NEEDS_SETTLE_MS = 2000;
function settledNeeds(keys, records, isRunning, now) {
  return keys.filter((k) => records[k] && records[k].status === "needs" && isRunning(k) && now - (records[k].since || 0) >= NEEDS_SETTLE_MS);
}

// ---------- Quiet hours and this Mac's own notifications (SPEC "Settings menu" › Alerts) ----------
// Quiet hours are lib/quiet.js (the pages draw the same span): inside them nothing goes to either door, and nothing
// from them is sent later.
const { QUIET_FROM, QUIET_TO, validClock, quietSpan, quietNow } = require("./quiet");
// This Mac's own notifications (setting macNotify, true = on): for a user at the Mac whose Switchboard window is not
// in front. Signed out and Sign-in ending never go this way: whatever confirmed the outage raised the Mac's own.
const macKinds = (alerts) => alerts.filter((a) => { const k = kindOf(a); return !!k && k.kind !== "signedout"; });
// Where this tick's new alerts go: "none" (quiet hours, or at the Mac with nothing to show them), "mac", "phone".
// macAway: the screen is locked or idle; focused: Switchboard's window is in front.
function routeOf({ quiet, macAway, focused, macNotify }) {
  if (quiet) return "none";
  if (macAway) return "phone";
  return macNotify && !focused ? "mac" : "none";
}

module.exports = { QUIET_FROM, QUIET_TO, validClock, quietSpan, quietNow, macKinds, routeOf, settledNeeds, NEEDS_SETTLE_MS, WAIT_MS, WAITING_MS, waitingKeys, AWAY_IDLE_S, KINDS, noticeAlert, noticeIsNew, FRESH_MS, stuckKeys, nextAlerts, allowed, isAway, openTarget };
