"use strict";
// The account switch's words for the page (SPEC "Account switch"), both doors: one line per lane with ONE state word,
// the summary line, the chats' "Claude account switched to ab@" notes, the rows' background-task chip, and the
// account screen's readings and its cards' meters. Pure; shared with the renderer (a plain script there, so the block keeps names out of
// global scope). Main does the work (src/main/account.js); this only says it.

{
const CTZ = typeof module !== "undefined" && module.exports ? require("./central.js") : globalThis.CRCentral;
const central = CTZ.time;
const AFTER = new Set(["watching", "done", "failed"]);
const after = (sw) => !!sw && AFTER.has(sw.phase) && !!sw.swapAt;
const BG_STOP_MS = 6 * 60 * 1000; // the restarter's 5-minute wait (lib/restarter.js BG_GRACE_MS) plus its one-minute tick
const bgN = (ag) => (ag && Array.isArray(ag.bgTasks) ? ag.bgTasks.length : 0);

// "1 task" / "3 tasks" (the rows' chip beside "2 agents").
const taskChip = (n) => (n > 0 ? `${n} task${n === 1 ? "" : "s"}` : "");

// One lane's line in the switch. lane: the switch's lane ({ key, name, state, reason, skipped, restarted, rc, account,
// why }); ag: that agent in the snapshot ({ status, running, live: { label }, needsKind, dialog, bgTasks }); sw: the
// switch; dialog is main's card ({ kind, title }). → { word, tone, detail, spin, ask, skip, unskip }: tone ok | warn | needs | work | wait | off. word is ONE
// state, with its reason inline where it is short ("Not ready: mid-import", "Working · Editing state.js").
function laneLine(lane, ag, sw) {
  const l = lane || {}, a = ag || {}, bg = bgN(a);
  const out = (word, tone, extra = {}) => ({ word, tone, detail: "", spin: false, ask: false, skip: false, unskip: false, ...extra });
  if (l.state === "offline") return out("Offline", "off");
  if (after(sw)) {
    if (l.restarted) {
      const miss = [!l.rc && "Remote Control off", !l.account && `not on ${sw.toShort || "the new account"} yet`].filter(Boolean);
      return miss.length ? out(`Back, ${miss.join(", ")}`, "warn", { detail: l.why || "" }) : out("Back", "ok");
    }
    if (bg) return out("Background task running", "warn", { detail: l.why || "The watchdog restarts it once the task ends." });
    if (sw.phase !== "watching") return out("Not back", "warn", { detail: l.why || "" });
    // The watchdog restarts only an idle lane, once a minute (ruled 1:34 PM CST 11-19: "Restarting" spun on lanes
    // that were busy, or between its minutes): say which from what we know.
    if (a.status === "working" || a.status === "needs") return out("Busy: restarts when idle", "work", { detail: l.why || "" });
    return out("Next check within a minute", "wait", { detail: l.why || "" });
  }
  // An armed switch asks no lane: its lanes were idle for a minute, so they read "Idle".
  if (sw && sw.phase === "swapping") {
    if (l.skipped) return out("Skipped", "off");
    if (l.state === "paused") return out("Paused by the limit", "ok");
    return out(l.state === "ready" ? (sw.armed || sw.atLimit ? "Idle" : "Ready") : "Switching", l.state === "ready" ? "ok" : "wait");
  }
  // At the limit no lane gets the note (a lane the limit stopped can't answer it): no Ask again.
  const act = { ask: !(sw && sw.atLimit), skip: !l.skipped, unskip: !!l.skipped };
  if (l.skipped) return out("Skipped", "off", { ...act, detail: "Not waited for; still watched after the switch." });
  switch (l.state) {
    case "paused": return out("Paused by the limit", "ok", { detail: "Stopped mid-task by the limit; it counts as ready." });
    case "busy": return out(l.reason || "Busy", "work", { ...act, spin: /^Working/.test(l.reason || ""), detail: "Still busy: the switch waits for it (or Skip it)." });
    case "sending": return out("Sending…", "wait", { spin: true });
    case "ready":
      return bg ? out("Background task running", "warn", { ...act, detail: `Said ready, but ${taskChip(bg)} still running: the watchdog won't restart it until ${bg === 1 ? "it ends" : "they end"}.` })
        : out("Ready", "ok");
    case "notready": return out(`Not ready: ${l.reason || "no reason given"}`, "warn", act);
    case "replied": return out(`Replied something else${l.reason ? `: ${l.reason}` : ""}`, "warn", act);
    case "interrupted": return out("Interrupted", "warn", { ...act, detail: "A new message reached it first." });
    case "notsent": return out(`Not sent: ${l.reason || "no reason given"}`, "warn", act);
    default: break;
  }
  // Waiting for its answer: say why from what the app already knows.
  if (a.running === false) return out("Offline", "off", act);
  if (a.status === "needs") {
    const d = a.dialog || {};
    const what = d.kind === "permission" && d.title ? `: ${d.title}` : d.kind === "question" || a.needsKind === "question" ? ": a question" : "";
    return out(`Prompt open${what}`, "needs", act);
  }
  if (a.status === "working") {
    const step = a.live && a.live.label ? a.live.label : "";
    return out(step ? `Working · ${step}` : "Working", "work", { ...act, spin: true });
  }
  if (bg) return out("Background task running", "warn", { ...act, detail: `${taskChip(bg)} running: the watchdog won't restart it until ${bg === 1 ? "it ends" : "they end"}.` });
  return out("Waiting", "wait", { ...act, spin: true });
}

// The summary on top: "9 of 11 ready · 1 skipped", "Switching…", "7 of 11 back".
function summary(sw, agentOf = () => null) {
  if (!sw) return "";
  const asked = (sw.lanes || []).filter((l) => l.state !== "offline");
  if (after(sw)) return `${asked.filter((l) => l.restarted && l.rc && l.account).length} of ${asked.length} back`;
  if (sw.phase === "swapping") return "Switching…";
  const skipped = asked.filter((l) => l.skipped).length;
  const ready = asked.filter((l) => !l.skipped && (l.state === "paused" || (l.state === "ready" && (sw.atLimit || !bgN(agentOf(l.key)))))).length;
  return `${ready} of ${asked.length - skipped} ready${skipped ? ` · ${skipped} skipped` : ""}`;
}

// How many lanes still have a background task running (the warning above Switch now).
function bgWarning(sw, agentOf = () => null, w = null) {
  if (!sw || after(sw)) return "";
  const n = (sw.lanes || []).filter((l) => l.state !== "offline" && bgN(agentOf(l.key))).length;
  return n ? `${n} ${n === 1 ? `${(w && w.one) || "agent"} has a background task` : `${(w && w.many) || "agents"} have background tasks`} running: the watchdog won't restart ${n === 1 ? "it" : "them"} until the tasks end.` : "";
}

// ---------- the switch card (ruled 2:07 PM CST 11-19, mockup tmp/reports/2026-11-19-switch-card) ----------
// Only the lanes that still need something get a line ("Waiting on 4" / "Restarting 3": letter, name, "· why"); the
// finished ones shrink to green letters, the skipped and offline to dashed ones. No spinner per lane.

// One lane in the card: { group: todo | done | off, why, tone: ok | warn | needs | wait | off, ask, skip, unskip }.
function laneState(lane, ag, sw, now = Date.now()) {
  const l = lane || {}, a = ag || {}, bg = bgN(a);
  const r = (group, why, tone = "wait", x = {}) => ({ group, why, tone, ask: false, skip: false, unskip: false, ...x });
  if (l.state === "offline") return r("off", "offline", "off");
  if (after(sw)) {
    if (l.restarted && l.rc && l.account) return r("done", "back", "ok");
    if (l.restarted) {
      const miss = [!l.rc && "Remote Control off", !l.account && `not on ${sw.toShort || "the new account"} yet`].filter(Boolean);
      return r("todo", `back, ${miss.join(", ")}`, "warn");
    }
    // Held only by a background task: the restarter stops it 5 minutes after the swap (at once when the lane said
    // Ready), so the line names the time instead of an open-ended wait (2026-12-10: it read as hung).
    if (bg) return r("todo", `restarts by ${central(Math.max(sw.swapAt + BG_STOP_MS, now + 60000))}, its background task stopped`, "warn");
    if (a.status === "working" || a.status === "needs") return r("todo", "busy, restarts when it stops");
    if (sw.phase === "failed" && !sw.timedOut) return r("todo", "not back", "warn");
    // The watchdog restarts an idle lane on its next minute.
    return r("todo", `restarts by ${central(now + 60000)}`);
  }
  if (sw && sw.phase === "swapping") {
    if (l.skipped) return r("off", "skipped", "off");
    if (l.state === "ready" || l.state === "paused") return r("done", l.state === "paused" ? "paused by the limit" : "ready", "ok");
    return r("todo", "switching");
  }
  const act = { ask: !(sw && sw.atLimit), skip: true };
  if (l.skipped) return r("off", "skipped", "off", { unskip: true });
  switch (l.state) {
    case "paused": return r("done", "paused by the limit", "ok");
    case "ready": return bg && !(sw && sw.atLimit) ? r("todo", "background task still running", "warn", act) : r("done", "ready", "ok");
    case "busy": return r("todo", l.reason && !/^Working/.test(l.reason) ? `busy: ${l.reason}` : "busy, switches when it stops", "wait", act);
    case "sending": return r("todo", "asking now", "wait", { skip: true });
    case "notready": return r("todo", `not ready: ${l.reason || "no reason given"}`, "warn", act);
    case "replied": return r("todo", `answered${l.reason ? `: ${l.reason}` : " something else"}`, "warn", act);
    case "interrupted": return r("todo", "interrupted before it answered", "warn", act);
    case "notsent": return r("todo", `couldn't ask: ${l.reason || "no reason given"}`, "warn", act);
    default: break;
  }
  if (a.running === false) return r("todo", "offline", "off", act);
  if (a.status === "needs") return r("todo", "needs your answer", "needs", act);
  if (a.status === "working") return r("todo", "working", "wait", act);
  if (bg) return r("todo", "background task still running", "warn", act);
  return r("todo", l.askedAt ? `asked ${central(l.askedAt)}` : "asked", "wait", act);
}

// The whole card: { title, count, bar: [ok|warn|wait|off], todo, done, todoLabel, doneLabel, active, allBack, gaveUp, line }.
// todo/done rows: { key, name, ...laneState }; done holds the finished lanes first, then the skipped and offline ones.
function card(sw, agentOf = () => null, now = Date.now(), w = null) {
  if (!sw) return null;
  const rows = (sw.lanes || []).map((l) => ({ key: l.key, name: l.name, ...laneState(l, agentOf(l.key), sw, now) }));
  const todo = rows.filter((x) => x.group === "todo");
  const done = [...rows.filter((x) => x.group === "done"), ...rows.filter((x) => x.group === "off")];
  const seg = (x) => (x.group === "done" ? "ok" : x.group === "off" ? "off" : x.tone === "warn" || x.tone === "needs" ? "warn" : "wait");
  const order = { ok: 0, warn: 1, wait: 2, off: 3 };
  const bar = rows.map(seg).sort((p, q) => order[p] - order[q]);
  const back = after(sw);
  const allBack = sw.phase === "done" && !!(sw.result && sw.result.ok);
  const n = rows.filter((x) => x.group === "done").length;
  return {
    // A live sign-in that fails a real request after the swap (main/account.js checkLive): never a normal switch state.
    title: back && sw.signedOut ? `Signed out — ${(w && w.many) || "agents"} can't work` : back ? `Now on ${sw.toShort}` : `Switching to ${sw.toShort}`,
    signedOut: back ? sw.signedOut || "" : "", count: summary(sw, agentOf), bar, todo, done,
    todoLabel: back ? `Restarting ${todo.length}` : `Waiting on ${todo.length}`, doneLabel: back ? "Back" : "Ready",
    active: ["preparing", "swapping", "watching"].includes(sw.phase), allBack,
    gaveUp: sw.phase === "failed" && !!sw.timedOut && !sw.error, line: allBack ? `all ${n} ${n === 1 ? (w && w.one) || "agent" : (w && w.many) || "agents"} back` : "",
  };
}

// The chats' history line: every switch as a note item at its time, merged into a chat's items by time. A switch older
// than every loaded item is left out (the loaded part of the chat does not reach back that far). Never a transcript row.
function mergeNotes(items, switches) {
  const list = Array.isArray(items) ? items : [];
  const evs = (Array.isArray(switches) ? switches : []).filter((e) => e && typeof e.at === "number");
  if (!evs.length || !list.length) return list;
  const first = list.find((it) => it && typeof it.ts === "number" && it.ts > 0);
  const out = list.slice();
  for (const e of [...evs].sort((x, y) => x.at - y.at)) {
    if (!first || e.at < first.ts) continue;
    const note = { kind: "note", text: e.text || `Claude account switched to ${e.toShort || e.to || "another account"}`, ts: e.at, id: e.id || `acct-switch:${e.at}` };
    let i = out.length;
    while (i > 0 && !(out[i - 1] && typeof out[i - 1].ts === "number" && out[i - 1].ts > 0 && out[i - 1].ts <= e.at)) i--;
    // Items with no time after the anchor stay with it (they belong to the same row).
    while (i < out.length && out[i] && !(typeof out[i].ts === "number" && out[i].ts > 0)) i++;
    out.splice(i, 0, note);
  }
  return out;
}

// When a kept reading was taken: "as of 3:24 PM" today, "as of Nov 30, 5:21 PM" from another day; "" with no time.
function asOfText(ts, now = Date.now()) {
  return typeof ts === "number" && ts > 0 ? `as of ${CTZ.timeOrDate(ts, now)}` : "";
}

// One line for an account's reading (the card's tooltip, and anywhere a line fits): "Session 41% · Week 97% · as of
// 1:24 PM", else "No reading yet". r: main's readingOf ({ session, week: { pct, resetsAt, reset } | null, ts }).
function readingText(r, now = Date.now()) {
  if (!r || (!r.session && !r.week)) return "No reading yet";
  const parts = [r.session ? `Session ${r.session.pct}%` : "", r.week ? `Week ${r.week.pct}%` : "", asOfText(r.ts, now)].filter(Boolean);
  return parts.join(" · ");
}

// Unix s → "resets 2:10 PM" today, else "resets Tue 6 AM" (Central; ":00" left out, the account card is narrow).
function resetShort(sec, now = Date.now()) {
  if (typeof sec !== "number" || !Number.isFinite(sec)) return "";
  const ms = sec * 1000;
  const time = central(ms).replace(":00 ", " ");
  return CTZ.sameDay(ms, now) ? `resets ${time}` : `resets ${CTZ.weekday(ms)} ${time}`;
}

// The account card's two meters (the rail meters' look): [{ label, pct, note, warn }]. A window that ended since the
// reading shows "0% · reset since"; the week at 90% or more is in the warning color.
const WEEK_WARN = 90;
function accountMeters(r, now = Date.now()) {
  if (!r || (!r.session && !r.week)) return [];
  // A window missing beside a reading of the other: 0%, "no use yet" (usage.js meters; the week is null after a rollover).
  return [["session", "Session"], ["week", "Week"]].map(([k, label]) => {
    const w = r[k];
    if (!w) return { label, pct: 0, note: "no use yet", warn: false };
    return { label, pct: w.reset ? 0 : Math.max(0, Math.min(100, w.pct)), note: w.reset ? "reset since" : resetShort(w.resetsAt, now),
      warn: k === "week" && !w.reset && w.pct >= WEEK_WARN };
  });
}

// ---------- the plan limit: the banner, and how much room the other account has ----------

// Unix s or ms → "5:00 PM" today, else "Tue 6:00 AM" (Central); withDay: always the day.
function whenText(t, now = Date.now(), withDay = false) {
  if (typeof t !== "number" || !Number.isFinite(t)) return "";
  const ms = t < 1e12 ? t * 1000 : t;
  return withDay || !CTZ.sameDay(ms, now) ? `${CTZ.weekday(ms)} ${central(ms)}` : central(ms);
}

// How much room an account has, from its last kept reading (r: readingOf's { session, week }; a window that reset since
// reads 0%). Any window at ROOM_NONE% or more: none (no switch offered, just the fact); at ROOM_WARN% or more: warn
// ("Switch anyway" and the fact); no reading at all: unknown (a plain switch, no warning: a new account has no
// reading and is not short of room, ruled 2026-12-09 3:08 PM CST). The fuller window is named.
// → { level: ok | warn | none | unknown, nums: "margaret@: week 96%, session 0%", line: "margaret@ is at 96% for the week, resets Tue 6:00 AM" }
const ROOM_WARN = 90, ROOM_NONE = 99;
function roomOf(short, r, now = Date.now()) {
  const pct = (w) => (w ? (w.reset ? 0 : w.pct) : null);
  const wk = r && pct(r.week), se = r && pct(r.session);
  if (wk == null && se == null) return { level: "unknown", nums: `${short}: no reading yet`, line: `No usage reading yet for ${short}, so its room is unknown.` };
  const nums = `${short}: ` + [wk != null ? `week ${wk}%` : "", se != null ? `session ${se}%` : ""].filter(Boolean).join(", ");
  const worst = (wk ?? -1) >= (se ?? -1) ? { p: wk, what: "the week", w: r.week, day: true } : { p: se, what: "the session", w: r.session, day: false };
  const level = worst.p >= ROOM_NONE ? "none" : worst.p >= ROOM_WARN ? "warn" : "ok";
  const when = worst.w && worst.w.resetsAt ? `, resets ${whenText(worst.w.resetsAt, now, worst.day)}` : "";
  return { level, nums, line: level === "ok" ? "" : `${short} is at ${worst.p}% for ${worst.what}${when}` };
}

// The rail banner while the live account is at its limit (both doors): "Session limit reached · resets 5:00 PM", the
// other account's last numbers, and its switch only when it has room ("Switch anyway" plus the fact when it is near its
// own limit; no button at all at 99% or more). limit: snapshot.limit ({ scope, resetsAt ms }); accounts: the account
// view's list. → { text, nums, button, warn, target, level } or null.
function limitBanner(limit, accounts, now = Date.now()) {
  if (!limit) return null;
  const week = limit.scope === "week", when = whenText(limit.resetsAt, now, week);
  const text = `${week ? "Weekly" : "Session"} limit reached${when ? ` · ${week ? "week resets" : "resets"} ${when}` : ""}`;
  const other = (accounts || []).find((a) => a && !a.live) || null;
  if (!other) return { text, nums: "", button: null, warn: "", target: null, level: null };
  const room = roomOf(other.short, other.reading, now);
  const button = room.level === "none" ? null : room.level === "warn" ? "Switch anyway" : `Switch to ${other.short}`;
  return { text, nums: room.nums, button, warn: room.line, target: other.email, level: room.level };
}

// Lanes stopped by one model's own limit (lib/limits.js scope "model", measured 2026-12-02 on Fable while the Opus lanes ran
// on), not the account's. agents: the snapshot's ({ key: { running, limit, modelPick } }). → { model, keys, moving } for
// the model with the most stopped lanes, or null. moving: the keys already asked to Opus (a pick not failed).
function modelLimitOf(agents) {
  const by = new Map();
  for (const [k, a] of Object.entries(agents || {})) {
    const l = a && a.limit;
    if (!l || l.scope !== "model" || a.running === false) continue;
    const m = l.model || "";
    if (!by.has(m)) by.set(m, []);
    by.get(m).push(k);
  }
  let best = null;
  for (const [model, keys] of by) if (!best || keys.length > best.keys.length) best = { model, keys };
  if (!best) return null;
  const moving = best.keys.filter((k) => { const p = agents[k].modelPick; return !!p && p.want === "opus" && !(p.result && !p.result.ok); });
  return { ...best, moving };
}
// Its rail banner (both doors; ruled 2026-12-02 11:35 AM CST: "Fable limit reached", never the session limit): the fact,
// one click to move every stopped lane to Opus (never offered for Opus itself; each restarts on it when idle, through the
// model switch), and the account switch when the other account has room. words: CRUi.agentWords(groupNames).
// → { text, move, keys, moving, button, target, warn, level } or null.
function modelBanner(ml, accounts, words, now = Date.now()) {
  if (!ml || !ml.keys || !ml.keys.length) return null;
  const w = words || { one: "agent", many: "agents" }, n = ml.keys.length, many = (x) => `${x} ${x === 1 ? w.one : w.many}`;
  const left = ml.keys.filter((k) => !(ml.moving || []).includes(k)), toOpus = ml.model !== "Opus";
  const out = { text: `${ml.model || "Model"} limit reached · ${many(n)} stopped`, move: toOpus && left.length ? `Move ${many(left.length)} to Opus` : null,
    keys: toOpus ? left : [], moving: (ml.moving || []).length ? `Moving ${many(ml.moving.length)} to Opus when idle…` : "", button: null, target: null, warn: "", level: null };
  const other = (accounts || []).find((a) => a && !a.live) || null;
  if (!other) return out;
  const room = roomOf(other.short, other.reading, now);
  return { ...out, button: room.level === "none" ? null : `Switch to ${other.short}${room.level === "warn" ? " anyway" : ""}`, target: other.email, warn: room.line, level: room.level };
}

// "Switch when the flush ends" is offered while a flush runs and no switch is underway or armed.
const armOffered = (flush, view) => !!flush && flush.phase === "running" && !!view && !view.armed &&
  !(view.switch && ["preparing", "swapping", "watching"].includes(view.switch.phase));

// The rail card while the lanes watchdog reports Claude Code signed out (main view().outage), at any time, not only in a
// switch. The words are the switch card's (card title, main/account.js checkLive). → { title, line } or null.
// The rail card between the user's click on "Switch to <short>" and Prepare's answer (the note is still being typed).
const startingCard = (short, w = null) => ({ title: `Switching to ${short}`, line: `Telling your ${(w && w.many) || "agents"}…` });

function outageCard(o, live, w = null, now = Date.now()) {
  if (!o || !o.alertedAt) return null;
  const one = (w && w.one) || "agent", many = (w && w.many) || "agents";
  const since = Number.isFinite(o.since) ? (CTZ.sameDay(o.since, now) ? central(o.since) : `${CTZ.weekday(o.since)} ${central(o.since)}`) : "";
  // The card's Sign in button does the sign-in (renderer acctSignInHtml); with no live email, the hand way.
  return { title: `Signed out — ${many} can't work`, email: live || "",
    line: `${since ? `Since ${since}. ` : ""}${live ? `Sign in as ${live} and the ${many} restart on it.` : `Run /login in any ${one}.`}` };
}

// The rail card when an account's sign-in ends within ENDS_WARN_MS or already has (main view().ends): the soonest one.
// Live → /login in a lane's window as that account; parked → the one Terminal line that signs its saved dir in.
// → { title, line, tag } or null. tag names the account and that date (the phone's one alert per date).
// The saved date is the LATEST it can end: Claude Code 2.1.358 warned "ends between 2026-12-31 and 2027-01-03" for a saved
// date of Jan 3 (measured 2026-12-30), so it can end up to ENDS_EARLY_MS sooner, and the card says so.
const ENDS_WARN_MS = 7 * 24 * 60 * 60 * 1000;
const ENDS_EARLY_MS = 3 * 24 * 60 * 60 * 1000;
function endsCard(ends, w = null, now = Date.now()) {
  const soon = (ends || []).filter((e) => e && Number.isFinite(e.at) && e.at - now <= ENDS_WARN_MS).sort((a, b) => a.at - b.at)[0];
  if (!soon) return null;
  const one = (w && w.one) || "agent";
  const when = CTZ.sameDay(soon.at, now) ? `${central(soon.at)} today` : `${CTZ.weekday(soon.at)} ${central(soon.at)}`;
  const gone = soon.at <= now, early = soon.at - ENDS_EARLY_MS;
  const title = gone ? `${soon.short} is signed out` : early > now && !CTZ.sameDay(early, now) ? `${soon.short}'s sign-in could end as soon as ${CTZ.weekday(early)}` : `${soon.short}'s sign-in ends by ${when}`;
  // The card's "Sign in as <short>" button does the sign-in (renderer acctSignInHtml): no command to type.
  const line = gone ? (soon.live ? `No ${one} can work until you sign in again.` : "Switching to it won't work until you sign in again.")
    : early > now ? "Sign in again before then so nothing stops." : "It could end any time before that. Sign in again so nothing stops.";
  return { title, line, email: soon.email, short: soon.short, tag: `${soon.short}${soon.at}` };
}

const api = { startingCard, endsCard, ENDS_WARN_MS, ENDS_EARLY_MS, outageCard, taskChip, laneLine, laneState, card, summary, bgWarning, mergeNotes, readingText, asOfText, resetShort, accountMeters, armOffered, central, roomOf, limitBanner, modelLimitOf, modelBanner };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRAcct = api;
}
