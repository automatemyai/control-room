"use strict";
// Claude account switch (SPEC "Account switch"; the user, 2026-11-05: "The switch has to properly move all the lanes
// over and make sure remote control etc is on"). Control Room swaps the sign-in; the project's lane watchdog (launchd, every
// 60 s) notices the new account in `claude auth status` and restarts every tmux lane on it, Remote Control on,
// Integrator last. This file never restarts a lane: it asks, swaps, guards and watches.
// - Prepare (the user's click or tap): every running lane gets SWITCH_NOTE through the broadcast path; each answer is read
//   from its transcript like the compact hold (lib/account.js laneAnswer).
// - Swap: when every running lane said "Ready to switch." (a switch prepared on the Mac), or on the user's "Switch now" (the
//   Mac's click, or the phone's tap with a Face ID assertion bound to this switch's token). The live and parked
//   keychain items exchange their blobs and the two .claude.json files their oauthAccount blocks; both blobs are kept
//   first in Control Room's own items ("Control Room · Claude <email>"). Any failure puts both back.
// - Guard and watch: a process still on the old account can refresh and write it back. Until the switch ends, the
//   live item and ~/.claude.json are re-read; the old account's write is undone (its fresh blob parked) and counted.
//   Each lane: restarted (a new pid for its session id), Remote Control (bridgeSessionId), on the new account.
// - Resume, never restart (the user, 2026-11-05 after the first real switch): per lane the user's "Ask again" (the note to that
//   lane only) and "Skip" (stop waiting for it; still watched after the swap). A lane with a background shell running
//   is not ready (the watchdog restarts only an idle lane).
// - Switch when the flush ends: the user's arm (the Mac's click, or the phone's tap with Face ID bound to an arm token). Once
//   that flush is done NO lane is messaged: the swap runs once every running lane has sat idle for a whole minute
//   (lib/armwait.js); it gives up after 2 hours. Cancel works until the swap starts.
// - At every swap: which lanes hold a live session-only schedule (CronCreate, ScheduleWakeup, Monitor; the restart
//   drops them), named in the summary ("Had schedules: B (1), G (2)"; lib/schedules.js).
// - Usage per account: the meters' readings are kept per live email (store accountUsage), and after a switch only
//   readings from processes started since count for the new account (lib/account.js liveUsage).
// 🚨 Secrets: the blobs live in this closure (`secret`) for one switch only. Nothing here logs, returns, stores or
// sends one; the view holds emails, lane names and words.

const crypto = require("crypto");
const path = require("path");
const L = require("../lib/account");
const W = require("../lib/armwait");
const S = require("../lib/schedules");
const V = require("../lib/acctview");

const TICK_MS = 2000;
const ENDS_EVERY_MS = 10 * 60 * 1000; // re-read when each account's sign-in ends (the keychain items' own date)
const IDLE_EVERY_MS = 30000;      // re-read which account is where (the user may /login by hand)
const WATCH_EVERY_MS = 5000;
const KEYCHAIN_EVERY_MS = 10000;
const REWATCH_EVERY_MS = 30000;   // after the wait gave up: the lane lines still follow the files, slowly
const LATE_MS = 5 * 60 * 1000;    // a lane not back by then: say which and why
const GIVE_UP_MS = 30 * 60 * 1000;
const MAX_RESTORES = 5;
const QUIET_AFTER_MS = 30 * 60 * 1000; // no suggestion from meters read before a switch settled
const PHONE_PREFIX = "acct:";     // the Face ID challenge is bound to this, so a run's check never fits a switch
const ARM_PREFIX = "acct:arm:";   // ...and an arm's to this, so a switch's check never fits an arm (or the reverse)
const ARM_CHECK_MS = 2 * 60 * 1000;
const SCHEDULE_SCAN_MS = 35 * 1000; // the schedule read never holds the swap longer than this
const LOGIN_EVERY_MS = 60 * 1000; // while watching: does the live sign-in still answer a real request?
const ACTIVE = new Set(["preparing", "swapping", "watching"]);

const fail = (error) => ({ ok: false, error });

// deps: { home, parkedDirs: [abs config dir], keychain { read, write, accountOf } (keychain.js), files { read(p), writeAtomic(p, text) },
//   authStatus(configDir|null) → Promise<email|null>, loginWorks(configDir|null) → Promise<{ ok, why }> (one real request;
//   account-io.js: auth status only reads a file, so a dead login still names its email),
//   lanes() → [{ key, name, short (letter or name), wdName, running, pid, sessionId, startedAt, transcriptPath }],
//   idleOf(key) → Promise<{ status, box, needs, sig }> (the armed switch's idle minute; lib/armwait.js),
//   scheduleLines(transcriptPath, sinceMs) → Promise<[raw row]> (lib/schedules.js),
//   broadcast(keys, text, onEach(key, result)?, notes?: { key: its own text }) → Promise<{ [key]: "sent" | error }>, itemsOf(key), quietMsOf(key),
//   bgNamesOf(key) → [its running background tasks' descriptions],
//   sessions() → [{ pid, sessionId, startedAt, bridgeSessionId, status, entrypoint }], alive(pid),
//   kickWatchdog()? (start the lanes watchdog's pass now), watchdog() → { at } | null, watchdogLine(name, sinceMs) → "", usage() → snapshot usage, phoneAuth() → auth | null,
//   bgOf(key) → background shells running, hookOf(key) → the lane's record ({ lastStop, lastStart }, lib/state.js), flushView() → lib/flush.js view | null,
//   statusReadings() → [{ usage, ts }] (every status file; the account screen's backfill),
//   limit() → the app-wide plan limit ({ scope, resetsAt } | null, lib/limits.js), laneNow(key) → { paused, status,
//   needs, step, bg } (the at-limit switch: no note, lib/account.js limitLane),
//   store, onChange(), now()?, log(msg)?, off? (dev snapshot: reads emails only, never a keychain) }
function createAccountSwitch(d) {
  const now = d.now || Date.now;
  const log = d.log || ((m) => console.log("account:", m));
  // The team's own word for an agent (config groupNames one / many; unset = agent / agents): every sentence here uses it.
  const ww = () => L.wordsOf(d.words ? d.words() : null);
  const kc = d.keychain, files = d.files;
  const slots = [{ id: "live", dir: null, file: path.join(d.home, ".claude.json"), service: L.LIVE_SERVICE },
    ...(d.parkedDirs || []).map((dir) => ({ id: dir, dir, file: path.join(dir, ".claude.json"), service: L.serviceFor(dir) }))];

  let accounts = [];   // [{ email, slot }]: who sits where, from the files
  let sw = null;       // the switch in progress or just ended: display words only
  let inner = new Map(); // key -> { pid, sessionId, wdName, sentAt }: the lanes that ran at Prepare
  let secret = null;   // this switch's blobs and oauth blocks, memory only
  let guard = null;    // { expectedFp, expiresAt, restores, lastKc, warned }
  let lastIdle = 0, lastWatch = 0, ticking = false, timer = null;
  let armCheck = null; // phone: { token, email, at } while its Face ID check for an arm is out
  let armClock = null; // the armed switch's idle minute ({ since, sigs }), memory only: a restart starts it again
  let armWait = "";    // what it waits on, for the rail
  let checking = false; // a Prepare is checking the target's sign-in (a real request, a few seconds)
  let lastLogin = 0;   // the live sign-in's last real-request check while a switch is watched
  let endsAt = {};     // email -> ms its sign-in ends (refresh token expiry; L.blobSignInEnds), the number only
  let lastEnds = 0;
  const bgOf = (key) => { try { return Number(d.bgOf ? d.bgOf(key) : 0) || 0; } catch { return 0; } };
  // Each lane's own note when it runs background tasks: the note names them (lib/account.js switchNote). Others get SWITCH_NOTE.
  const notesFor = (keys) => {
    const out = {};
    for (const key of keys) {
      let note = L.SWITCH_NOTE;
      try { note = L.switchNote(d.bgNamesOf ? d.bgNamesOf(key) : []); } catch { note = L.SWITCH_NOTE; }
      if (note !== L.SWITCH_NOTE) out[key] = note;
    }
    return out;
  };
  const flushView = () => { try { return d.flushView ? d.flushView() : null; } catch { return null; } };
  const armed = () => d.store.get("accountArmed") || null;
  const atLimit = () => { try { return d.limit ? d.limit() : null; } catch { return null; } };
  const laneNow = (key) => { try { return d.laneNow ? d.laneNow(key) : null; } catch { return null; } };
  // The lane record's hook state (lib/state.js lastStop / lastStart); null when none or no hookOf dep (the fallbacks decide).
  const hookOf = (key, field) => { try { const r = d.hookOf ? d.hookOf(key) : null; return (r && r[field]) || null; } catch { return null; } };

  function readAccounts() {
    const next = [];
    for (const slot of slots) {
      let email = null;
      try { email = L.emailOf(files.read(slot.file)); } catch { email = null; }
      if (email) next.push({ email, slot });
    }
    const was = JSON.stringify(accounts.map((a) => [a.email, a.slot.id]));
    accounts = next;
    return was !== JSON.stringify(accounts.map((a) => [a.email, a.slot.id]));
  }
  const liveAccount = () => accounts.find((a) => a.slot.id === "live") || null;
  const parkedFor = (email) => accounts.find((a) => a.slot.id !== "live" && a.email === email) || null;
  function others() {
    const live = liveAccount();
    return accounts.filter((a) => a.slot.id !== "live" && (!live || a.email !== live.email));
  }
  const changed = () => { try { d.onChange(); } catch { /* the push is best effort */ } };

  // A sign-in that can't answer a real request: never swap it in (2026-12-04 7:34 AM CST: an expired login was
  // moved live and every lane read "Please run /login"). → null when it works (or no loginWorks dep), else what to tell him.
  async function loginResult(dir) {
    if (!d.loginWorks) return { ok: true };
    try { return (await d.loginWorks(dir)) || { ok: false, why: "no answer" }; } catch (e) { return { ok: false, why: String(e && e.message || e) }; }
  }
  async function loginProblem(slot, email) {
    const r = await loginResult(slot.dir);
    if (r.ok) return null;
    const cmd = slot.dir ? `CLAUDE_CONFIG_DIR="${slot.dir}" claude /login` : "claude /login";
    return `${L.shortEmail(email)} needs a sign-in first: its saved login doesn't work (${r.why || "no answer"}). Run this in Terminal, sign in as ${email}, then switch again: ${cmd}`;
  }
  // While a switch is watched: the live sign-in answers a real request, or the card says the lanes are signed out.
  async function checkLive(mine) {
    const r = await loginResult(null);
    const was = mine.signedOut || "";
    mine.signedOut = r.ok ? "" : `Claude Code is signed out (${r.why || "no answer"}): no ${ww().one} can work. Type /login in any ${ww().one}'s window and sign in as ${mine.to}; the rest restart on it.`;
    if (mine.signedOut !== was) { log(r.ok ? "live sign-in works again" : "live sign-in failed a real request"); changed(); }
  }

  // ---------- the view (snapshot.account) ----------

  function view() {
    const live = liveAccount(), list = others(), target = list[0] ? list[0].email : null;
    const st = d.store;
    const kept = backfill(), arm = armed();
    let suggest = null;
    try {
      suggest = L.suggestion(d.usage(), { now: now(), target, dismissed: st.get("accountSuggestDismissed") || null,
        quietUntil: (st.get("accountSwitchedAt") || 0) + QUIET_AFTER_MS, busy: !!sw && ACTIVE.has(sw.phase) });
      // Never suggest an account that is itself out of room (99%+); the limit banner replaces it at the limit. Near its
      // own limit the page says so beside the suggestion (lib/acctview.js roomOf).
      if (suggest && (atLimit() || V.roomOf(L.shortEmail(target), L.readingOf(kept[target], now()), now()).level === "none")) suggest = null;
    } catch { suggest = null; }
    return {
      live: live ? live.email : null, liveShort: live ? L.shortEmail(live.email) : "",
      others: list.map((a) => ({ email: a.email, short: L.shortEmail(a.email) })),
      // Both accounts with each one's last reading while it was live (the account screen).
      accounts: [...(live ? [live] : []), ...list].map((a) => ({ email: a.email, short: L.shortEmail(a.email), live: a === live,
        reading: L.readingOf(kept[a.email], now()) })),
      note: L.SWITCH_NOTE,
      // The live account at its limit: a switch sends no note (the lanes it stopped can't answer) and swaps at once.
      limit: (() => { const l = atLimit(); return l ? { scope: l.scope, resetsAt: l.resetsAt ?? null } : null; })(),
      suggest: suggest ? { key: suggest.key, text: suggest.text, target: suggest.target } : null,
      switch: sw ? JSON.parse(JSON.stringify(sw)) : null,
      armed: arm ? { to: arm.to, toShort: L.shortEmail(arm.to), n: arm.n, title: arm.title || `Flush ${arm.n}`, door: arm.door,
        waiting: !!arm.waitFrom, wait: arm.waitFrom ? (armWait || `Checking the ${ww().many}…`) : "" } : null,
      armError: st.get("accountArmError") || "",
      // When each switch happened: every chat shows "Claude account switched to ab@" at that time (never a transcript row).
      switches: (st.get("accountSwitches") || []).map((e) => ({ at: e.at, to: e.to, toShort: L.shortEmail(e.to) })),
      // The lanes watchdog confirms Claude Code signed out (account-io.js signedOutFile): the rail card any time.
      // When each account's sign-in ends (readEnds), for the rail's "sign in again before" card (acctview.js endsCard).
      ends: accounts.filter((a) => endsAt[a.email]).map((a) => ({ email: a.email, short: L.shortEmail(a.email), live: a.slot.id === "live",
        at: endsAt[a.email], login: a.slot.dir ? `CLAUDE_CONFIG_DIR="${a.slot.dir}" claude /login` : "" })),
      outage: (() => { try { const o = d.signedOut && d.signedOut(); return o ? { since: o.since, alertedAt: o.alertedAt } : null; } catch { return null; } })(),
      // A sign-in started from the card (signInStart): display words and the page's address only.
      signin: signin ? (({ dir, ...rest }) => rest)(signin) : null,
    };
  }

  // An account with no kept reading gets the newest status-file reading from before the switch that moved it out of
  // live (lib/account.js leftLiveAt, backfillReading), kept like any other. Files before that time never change, so
  // each account is looked up once per span.
  const backfillTried = new Set();
  function backfill() {
    const kept = d.store.get("accountUsage") || {};
    if (!d.statusReadings) return kept;
    const live = liveAccount(), emails = accounts.map((a) => a.email);
    let readings = null, out = kept;
    for (const email of emails) {
      if (out[email]) continue;
      const span = L.leftLiveAt(email, { switches: d.store.get("accountSwitches") || [], switchedAt: d.store.get("accountSwitchedAt") || 0,
        emails, live: live ? live.email : null });
      const key = span ? `${email}|${span.after}|${span.before}` : "";
      if (!span || backfillTried.has(key)) continue;
      backfillTried.add(key);
      try { if (!readings) readings = d.statusReadings() || []; } catch { readings = []; }
      const r = L.backfillReading(readings, span);
      if (r) { out = { ...out, [email]: r }; d.store.set("accountUsage", out); }
    }
    return out;
  }

  // ---------- the meters: the live account's own readings ----------

  // statuses: [{ usage, ts, startedAt }] (main's status files with each lane's process start). Readings from processes
  // that started after the live account went live; each one is kept for that account (store accountUsage). None yet →
  // that account's last kept reading (kept: true, "as of"), else null ("No reading yet for ab@").
  function usageFor(statuses) {
    const live = liveAccount();
    const log = d.store.get("accountSwitches") || [], last = log[log.length - 1];
    const since = last && live && last.to === live.email ? last.at : 0;
    const u = L.liveUsage(statuses, since, now());
    if (!live) return u;
    const kept = d.store.get("accountUsage") || {};
    if (u) {
      const prev = kept[live.email];
      if (!prev || prev.ts !== u.ts || JSON.stringify([prev.five_hour, prev.seven_day]) !== JSON.stringify([u.five_hour, u.seven_day])) {
        if (!prev || (u.ts || 0) >= (prev.ts || 0)) d.store.set("accountUsage", { ...kept, [live.email]: { five_hour: u.five_hour, seven_day: u.seven_day, ts: u.ts } });
      }
      return u;
    }
    return L.keptUsage(kept[live.email], now());
  }

  // ---------- Prepare ----------

  const innerOf = (l) => ({ pid: l.pid, sessionId: l.sessionId, wdName: l.wdName || l.name, short: l.short || l.name, startedAt: l.startedAt || 0,
    transcriptPath: l.transcriptPath || null, sentAt: 0 });

  async function prepare(email, door) {
    if (d.off) return fail("Not in the dev snapshot.");
    if (sw && ACTIVE.has(sw.phase)) return fail("A switch is already in progress.");
    if (armed()) { d.store.set("accountArmed", null); armClock = null; armWait = ""; } // The user's own Prepare replaces an armed one
    readAccounts();
    const live = liveAccount(), target = parkedFor(String(email || ""));
    if (!live) return fail("Can't tell which account is signed in (no oauthAccount in ~/.claude.json).");
    if (!target) return fail(`${email || "That account"} is not signed in on this Mac for Control Room to switch to.`);
    // At Confirm: the account it moves to must answer a real request (asked before any lane hears of a switch).
    if (checking) return fail("Already checking that sign-in.");
    checking = true;
    let bad;
    try { bad = await loginProblem(target.slot, target.email); } finally { checking = false; }
    if (bad) { log("prepare refused: the target's sign-in failed a real request"); return fail(bad); }
    if (sw && ACTIVE.has(sw.phase)) return fail("A switch is already in progress.");
    const lanes = d.lanes() || [];
    const running = lanes.filter((l) => l.running && l.pid && l.sessionId);
    const lim = atLimit();
    if (lim) return prepareAtLimit(live, target, lanes, running, door, lim);
    const mine = {
      token: crypto.randomBytes(18).toString("hex"), door: door === "phone" ? "phone" : "mac", phase: "preparing",
      from: live.email, to: target.email, fromShort: L.shortEmail(live.email), toShort: L.shortEmail(target.email),
      startedAt: now(), swapAt: null, endedAt: null, restores: 0, warnings: [], others: [], result: null, error: null, armed: false, schedules: null,
      lanes: lanes.map((l) => ({ key: l.key, name: l.name, state: running.includes(l) ? "sending" : "offline", reason: "",
        skipped: false, asks: running.includes(l) ? 1 : 0, restarted: false, rc: false, account: false, why: "" })),
    };
    sw = mine;
    inner = new Map(running.map((l) => [l.key, innerOf(l)]));
    // A lane whose last switch note it already answered "Ready to switch." (nothing since) is not asked again.
    const start = now();
    const ask = running.filter((r) => {
      let ok = false;
      try { ok = L.alreadyReady(d.itemsOf(r.key), { now: start, quietMs: d.quietMsOf(r.key), stop: hookOf(r.key, "lastStop") }); } catch { ok = false; }
      if (!ok) return true;
      const l = mine.lanes.find((x) => x.key === r.key);
      l.state = "ready"; l.askedAt = start - L.READY_KEEP_MS; inner.get(r.key).sentAt = start - L.READY_KEEP_MS;
      return false;
    });
    changed();
    const at = now();
    let results = {};
    // Each lane flips as its own send finishes (the note is typed into one pane at a time), and its answer is read at
    // once: a lane that already answered never spins "Sending…" while the rest are typed (ruled 1:34 PM CST 11-19).
    const flip = (l, res, at) => {
      if (res === "sent") { l.state = "waiting"; l.askedAt = at; inner.get(l.key).sentAt = at; }
      else { l.state = "notsent"; l.reason = String(res || "Not sent."); }
    };
    const onEach = (key, res) => {
      if (sw !== mine) return;
      const l = mine.lanes.find((x) => x.key === key);
      if (!l || l.state !== "sending") return;
      flip(l, res, now());
      changed();
      readAnswers();
    };
    if (ask.length) {
      try { results = (await d.broadcast(ask.map((l) => l.key), L.SWITCH_NOTE, onEach, notesFor(ask.map((l) => l.key)))) || {}; }
      catch (e) { results = Object.fromEntries(ask.map((l) => [l.key, String(e && e.message || e)])); }
    }
    if (sw !== mine) return fail("The switch was cancelled.");
    for (const l of mine.lanes) {
      if (l.state === "sending") flip(l, results[l.key], at);
    }
    log(`prepare: ${ask.length} ${ww().one}(s) asked to get ready, ${running.length - ask.length} already ready (${mine.door})`);
    changed();
    // Every lane already ready: nothing left to hear back from, so a Mac switch goes now.
    if (mine.door === "mac" && !ask.length && L.autoSwapDue(mine.lanes, bgOf)) await swap();
    return { ok: true, token: mine.token };
  }

  // At the limit: no note (a lane the limit stopped can't answer it). Each running lane is read as it is: paused by the
  // limit or idle → ready; genuinely busy → blocks with its reason, read again every tick. A switch from the Mac swaps
  // as soon as none blocks (now, usually); the phone's still needs its Face ID'd Switch now.
  async function prepareAtLimit(live, target, lanes, running, door, lim) {
    const keys = new Set(running.map((l) => l.key));
    const mine = {
      token: crypto.randomBytes(18).toString("hex"), door: door === "phone" ? "phone" : "mac", phase: "preparing",
      from: live.email, to: target.email, fromShort: L.shortEmail(live.email), toShort: L.shortEmail(target.email),
      startedAt: now(), swapAt: null, endedAt: null, restores: 0, warnings: [], others: [], result: null, error: null, armed: false, schedules: null,
      atLimit: { scope: lim.scope, resetsAt: lim.resetsAt ?? null }, cutOff: [],
      lanes: lanes.map((l) => ({ key: l.key, name: l.name, short: l.short || l.name, state: keys.has(l.key) ? "ready" : "offline", reason: "",
        skipped: false, asks: 0, restarted: false, rc: false, account: false, why: "" })),
    };
    sw = mine;
    inner = new Map(running.map((l) => [l.key, innerOf(l)]));
    readLimitLanes();
    log(`prepare at the ${lim.scope} limit: no note; ${running.length} ${ww().one}(s) read as they are (${mine.door})`);
    changed();
    if (mine.door === "mac" && L.limitSwapDue(mine.lanes)) await swap();
    return { ok: true, token: mine.token };
  }
  function readLimitLanes() {
    let moved = false;
    for (const l of sw.lanes) {
      if (l.state === "offline" || !inner.has(l.key)) continue;
      const v = L.limitLane(laneNow(l.key));
      if (v.state !== l.state || v.reason !== l.reason) { l.state = v.state; l.reason = v.reason; moved = true; }
    }
    if (moved) changed();
    return sw.door === "mac" && L.limitSwapDue(sw.lanes);
  }

  // A turn can end on a task notification with no new prompt, so a lane that said Not ready (or something else) is read
  // again until it says Ready; a new message first (interrupted) waits for the user's Ask again.
  const REREAD = new Set(["waiting", "notready", "replied"]);
  function readAnswers() {
    let moved = false;
    for (const l of sw.lanes) {
      if (!REREAD.has(l.state)) continue;
      const i = inner.get(l.key);
      if (!i || !i.sentAt) continue;
      let a;
      try { a = L.laneAnswer(d.itemsOf(l.key), { after: i.sentAt, quietMs: d.quietMsOf(l.key), stop: hookOf(l.key, "lastStop") }); } catch { continue; }
      if (a.state === l.state && (a.reason || "") === l.reason) continue;
      if (a.state === "waiting" && l.state !== "waiting") continue; // an answer seen stays until a newer one
      l.state = a.state; l.reason = a.reason || ""; moved = true;
    }
    if (moved) changed();
    // Only a switch prepared at the Mac goes by itself: the phone's needs its Face ID'd Switch now.
    return sw.door === "mac" && L.autoSwapDue(sw.lanes, bgOf);
  }

  // ---------- per lane: Ask again, Skip (the user's click or tap) ----------

  async function askAgain(key) {
    if (d.off) return fail("Not in the dev snapshot.");
    if (!sw || sw.phase !== "preparing") return fail(`No switch is waiting on the ${ww().many}.`);
    if (sw.atLimit) return fail(`At the limit no ${ww().one} gets the note: it can't answer.`);
    const mine = sw, l = mine.lanes.find((x) => x.key === key);
    if (!l) return fail(`That ${ww().one} isn't in this switch.`);
    const lane = (d.lanes() || []).find((x) => x.key === key);
    if (!lane || !lane.running || !lane.pid || !lane.sessionId) return fail(`${l.name} isn't running.`);
    if (!inner.has(key)) inner.set(key, innerOf(lane));
    l.state = "sending"; l.reason = ""; l.skipped = false;
    changed();
    let res;
    try { res = ((await d.broadcast([key], L.SWITCH_NOTE, null, notesFor([key]))) || {})[key]; } catch (e) { res = String(e && e.message || e); }
    if (sw !== mine) return fail("The switch was cancelled.");
    if (res === "sent") { l.state = "waiting"; l.asks = (l.asks || 0) + 1; inner.get(key).sentAt = l.askedAt = now(); }
    else { l.state = "notsent"; l.reason = String(res || "Not sent."); }
    log(`ask again: one ${ww().one}${res === "sent" ? "" : " (not sent)"}`);
    changed();
    return res === "sent" ? { ok: true } : fail(l.reason);
  }

  function skip(key, on = true) {
    if (!sw || sw.phase !== "preparing") return fail(`No switch is waiting on the ${ww().many}.`);
    const l = sw.lanes.find((x) => x.key === key);
    if (!l || l.state === "offline") return fail(`That ${ww().one} isn't in this switch.`);
    l.skipped = !!on;
    changed();
    return { ok: true };
  }

  function cancel() {
    if (!sw || sw.phase !== "preparing") return sw && ACTIVE.has(sw.phase) ? fail("Too late to cancel: the swap has started.") : fail("No switch to cancel.");
    sw = null; inner = new Map();
    log("prepare cancelled");
    changed();
    return { ok: true, note: `Cancelled. The ${ww().many} were asked to stop at a safe point; send Back at the desk to start them again.` };
  }

  // ---------- Switch now ----------

  async function switchNow(token, assertion, viaPhone) {
    if (d.off) return fail("Not in the dev snapshot.");
    if (!sw || sw.phase !== "preparing") return fail("Nothing to switch yet: press Prepare first.");
    if (typeof token !== "string" || token !== sw.token) return fail("That switch expired. Open it again.");
    if (viaPhone) {
      const a = d.phoneAuth && d.phoneAuth();
      const ok = !!a && !!assertion && typeof assertion === "object" && (await a.runVerify(PHONE_PREFIX + token, assertion));
      if (!ok) return fail("Face ID did not confirm the switch, so nothing changed.");
      if (!sw || sw.phase !== "preparing" || sw.token !== token) return fail("That switch expired. Open it again.");
    }
    return swap();
  }

  async function phoneCheck(token) {
    if (!sw || sw.phase !== "preparing" || typeof token !== "string" || token !== sw.token) return fail("That switch expired. Open it again.");
    const a = d.phoneAuth && d.phoneAuth();
    if (!a) return fail("Phone access is off.");
    try { return { ok: true, webauthn: await a.runOptions(PHONE_PREFIX + token) }; } catch (e) { return fail(String(e && e.message || e)); }
  }

  // ---------- the swap ----------

  // Each lane's live session-only schedules, read before the swap (the lanes are idle or said Ready, so nothing moves).
  async function readSchedules(mine) {
    if (!d.scheduleLines) return;
    const had = [], unread = [];
    await Promise.all(mine.lanes.filter((l) => inner.has(l.key)).map(async (l) => {
      const i = inner.get(l.key);
      if (!i.transcriptPath || !i.startedAt) { unread.push(i.short); return; }
      try {
        let timer;
        const lines = await Promise.race([d.scheduleLines(i.transcriptPath, i.startedAt),
          new Promise((_, no) => { timer = setTimeout(() => no(new Error("too slow")), SCHEDULE_SCAN_MS); })]).finally(() => clearTimeout(timer));
        // The lane's own newest Stop's cron count when newer than its last cron row (lib/schedules.js withStopCrons).
        const n = S.withStopCrons(S.liveSchedules(lines, { since: i.startedAt, until: now() }), hookOf(l.key, "lastStop"), i.startedAt).total;
        if (n > 0) had.push({ short: i.short, n });
      } catch { unread.push(i.short); }
    }));
    const order = (a, b) => String(a).localeCompare(String(b));
    had.sort((a, b) => order(a.short, b.short)); unread.sort(order);
    mine.schedules = { had, unread };
    if (had.length || unread.length) log(`schedules at the swap: ${had.length} ${ww().one}(s) had some${unread.length ? `, ${unread.length} unread` : ""}`);
  }

  async function swap() {
    const mine = sw;
    // The lanes the limit stopped (cut off mid-task): named in the summary so the Integrator can wake them.
    if (mine.atLimit) mine.cutOff = mine.lanes.filter((l) => l.state === "paused" && !l.skipped).map((l) => l.short || l.name);
    mine.phase = "swapping";
    changed();
    try { await readSchedules(mine); } catch { mine.schedules = null; }
    const live = slots[0], park = (parkedFor(mine.to) || {}).slot;
    const wrote = [];
    let orig = null, accts = null;
    try {
      if (!park) throw new Error(`${mine.to} is no longer parked here.`);
      // Again right before the swap (Prepare can be long ago; an armed switch has no Prepare). It also refreshes an
      // expired access token, so the blob read next is the fresh one.
      const bad = await loginProblem(park, mine.to);
      if (bad) throw new Error(`${bad} Nothing changed.`);
      const liveAcct = await kc.accountOf(live.service), parkAcct = await kc.accountOf(park.service);
      if (!liveAcct || !parkAcct) throw new Error(`No keychain sign-in found for ${liveAcct ? mine.to : mine.from}. Nothing changed.`);
      accts = { liveAcct, parkAcct };
      let liveBlob = await kc.read(live.service, liveAcct);
      const parkBlob = await kc.read(park.service, parkAcct);
      if (!L.blobOk(liveBlob)) throw new Error(`The sign-in for ${mine.from} is missing or unreadable. Nothing changed.`);
      if (!L.blobOk(parkBlob)) throw new Error(`The sign-in for ${mine.to} is missing or unreadable. Nothing changed.`);
      const liveText = files.read(live.file), parkText = files.read(park.file);
      if (L.emailOf(liveText) !== mine.from || L.emailOf(parkText) !== mine.to) throw new Error("The accounts moved since Prepare. Nothing changed; open the switch again.");
      // Rollback copies first: whatever happens next, either sign-in can be put back from Control Room's own items.
      await kc.write(L.copyService(mine.to), parkAcct, parkBlob);
      await kc.write(L.copyService(mine.from), liveAcct, liveBlob);
      // A token refresh can land between the first read and now: carry the newest live sign-in.
      const again = await kc.read(live.service, liveAcct);
      if (again !== liveBlob && L.blobOk(again)) { liveBlob = again; await kc.write(L.copyService(mine.from), liveAcct, liveBlob); }
      orig = { liveBlob, parkBlob, liveOauth: L.oauthOf(liveText), parkOauth: L.oauthOf(parkText) };
      await kc.write(park.service, parkAcct, liveBlob); wrote.push("parkItem");
      await kc.write(live.service, liveAcct, parkBlob); wrote.push("liveItem");
      // Each file read fresh for its write (running sessions write ~/.claude.json often); only oauthAccount changes.
      files.writeAtomic(park.file, L.withOauth(files.read(park.file), orig.liveOauth)); wrote.push("parkFile");
      files.writeAtomic(live.file, L.withOauth(files.read(live.file), orig.parkOauth)); wrote.push("liveFile");
      const [nowLive, nowPark] = await Promise.all([d.authStatus(null), d.authStatus(park.dir)]);
      if (nowLive !== mine.to) throw new Error(`After the swap Claude Code reported ${nowLive || "no account"}, not ${mine.to}.`);
      if (nowPark !== mine.from) throw new Error(`After the swap the parked folder reported ${nowPark || "no account"}, not ${mine.from}.`);
      // auth status reads a file: only a real request, from the default config the lanes use, proves they can work.
      const works = await loginResult(null);
      if (!works.ok) throw new Error(`After the swap ${mine.toShort}'s sign-in failed a real request (${works.why || "no answer"}).`);
    } catch (e) {
      const why = String(e && e.message || e);
      let back = "";
      if (wrote.length) {
        // Each step on its own: one that fails must not keep the others from putting their part back.
        const undo = [], step = async (what, fn) => { if (!wrote.includes(what)) return; try { await fn(); } catch (u) { undo.push(String(u && u.message || u)); } };
        await step("liveFile", () => files.writeAtomic(live.file, L.withOauth(files.read(live.file), orig.liveOauth)));
        await step("parkFile", () => files.writeAtomic(park.file, L.withOauth(files.read(park.file), orig.parkOauth)));
        await step("liveItem", () => kc.write(live.service, accts.liveAcct, orig.liveBlob));
        await step("parkItem", () => kc.write(park.service, accts.parkAcct, orig.parkBlob));
        back = undo.length ? ` Putting it back also failed (${undo.join("; ")}): both sign-ins are kept in the keychain as "${L.copyService(mine.from)}" and "${L.copyService(mine.to)}".`
          : " Both sign-ins were put back as they were.";
      }
      mine.phase = "failed"; mine.error = why + back; mine.endedAt = now();
      mine.result = { ok: false, text: `Switch failed: ${mine.error}` };
      secret = null; guard = null;
      log(`swap failed: ${why}${wrote.length ? " (rolled back)" : ""}`);
      readAccounts(); changed();
      return fail(mine.error);
    }
    // The check's request may have refreshed the sign-in it moved live: guard that one, not the blob as swapped.
    let incoming = orig.parkBlob;
    try {
      const cur = await kc.read(live.service, accts.liveAcct);
      if (cur && cur !== incoming && L.blobOk(cur)) { incoming = cur; await kc.write(L.copyService(mine.to), accts.parkAcct, cur); }
    } catch { /* the guard's own look decides */ }
    secret = { incoming, incomingOauth: orig.parkOauth, ...accts, park };
    guard = { expectedFp: L.fingerprint(incoming), expiresAt: L.blobExpires(incoming), restores: 0, lastKc: now(), warned: false };
    lastLogin = now(); mine.signedOut = "";
    mine.phase = "watching"; mine.swapAt = now();
    // Start the lanes watchdog's pass now rather than at its next minute (launchctl kickstart; main.js nudgeWatchdog).
    if (d.kickWatchdog) { try { d.kickWatchdog(); } catch { /* its own minute still comes */ } }
    d.store.set("accountSwitchedAt", mine.swapAt);
    d.store.set("accountSwitches", L.addSwitch(d.store.get("accountSwitches"), { at: mine.swapAt, from: mine.from, to: mine.to }));
    // Claude sessions outside the lanes that started before the swap keep the old account in memory.
    const lanePids = new Set([...inner.values()].map((i) => i.pid));
    try {
      mine.others = (d.sessions() || []).filter((r) => r && !lanePids.has(r.pid) && (r.startedAt || 0) < mine.swapAt && d.alive(r.pid))
        .map((r) => `pid ${r.pid}${r.entrypoint ? ` (${r.entrypoint})` : ""}`);
    } catch { mine.others = []; }
    if (mine.others.length) mine.warnings.push(`${mine.others.length} other Claude session${mine.others.length === 1 ? "" : "s"} outside the ${ww().many} still run${mine.others.length === 1 ? "s" : ""} on ${mine.fromShort}; close ${mine.others.length === 1 ? "it" : "them"}, or the old sign-in can be written back when ${mine.others.length === 1 ? "its" : "their"} token refreshes.`);
    log(`swapped: live is now ${mine.to}; watching the ${ww().many} come back`);
    readAccounts(); changed();
    return { ok: true };
  }

  // ---------- guard and watch ----------

  async function watch() {
    const mine = sw, t = now();
    const live = slots[0];
    // ~/.claude.json: an old session that rewrites its config can put the old oauthAccount back.
    try {
      const text = files.read(live.file);
      if (L.emailOf(text) !== mine.to) {
        files.writeAtomic(live.file, L.withOauth(text, secret.incomingOauth));
        mine.restores++; log("guard: the old oauthAccount was written back; restored");
      }
    } catch (e) { log(`guard: config check failed: ${String(e && e.message || e)}`); }
    // The live keychain item: an old session's token refresh writes the old account's blob there.
    if (t - guard.lastKc >= KEYCHAIN_EVERY_MS) {
      guard.lastKc = t;
      try {
        const cur = await kc.read(live.service, secret.liveAcct);
        const call = cur && L.blobOk(cur) ? L.guardCall({ expectedFp: guard.expectedFp, liveFp: L.fingerprint(cur), expiresAt: guard.expiresAt, now: t }) : "clobber";
        if (call === "clobber") {
          const copy = await kc.read(L.copyService(mine.to), secret.parkAcct).catch(() => null);
          const put = L.blobOk(copy) ? copy : secret.incoming;
          if (cur && L.blobOk(cur)) await kc.write(secret.park.service, secret.parkAcct, cur); // the old account's fresh sign-in, parked
          await kc.write(live.service, secret.liveAcct, put);
          guard.expectedFp = L.fingerprint(put);
          mine.restores++; log("guard: the old sign-in was written back to the live item; restored from the rollback copy");
        } else if (call === "refreshed") {
          // The refresh may have retired the old refresh token: the rollback copy and the in-memory one become this
          // sign-in, so a later clobber puts back one that still works. Copy first: if it fails, the next look retries.
          await kc.write(L.copyService(mine.to), secret.parkAcct, cur); secret.incoming = cur;
          guard.expectedFp = L.fingerprint(cur); guard.expiresAt = L.blobExpires(cur);
          if (!guard.warned) {
            guard.warned = true;
            mine.warnings.push(`The live sign-in was refreshed during the switch, close to its expiry; Control Room took it as ${mine.toShort}'s own refresh. If ${ww().a} reports ${mine.fromShort}, switch again.`);
          }
        }
      } catch (e) { log(`guard: keychain check failed: ${String(e && e.message || e)}`); }
    }
    if (t - lastLogin >= LOGIN_EVERY_MS) { lastLogin = t; await checkLive(mine); }
    if (mine.restores > MAX_RESTORES) return finish(false, `Something keeps writing ${mine.fromShort}'s sign-in back (${mine.restores} times). Close any Claude session outside the ${ww().many}, then switch again.`);
    const email = await readLanes(mine, t);
    const asked = mine.lanes.filter((l) => inner.has(l.key));
    if (asked.every((l) => l.restarted && l.rc && l.account) && email === mine.to) return finish(true);
    if (t - mine.swapAt > GIVE_UP_MS) { mine.timedOut = true; return finish(false); }
  }

  // Each lane that ran at Prepare: back on a new process, Remote Control on, the new account live. → the live email.
  // The record is looked up under the session the lane is on NOW first: a lane that cleared between Prepare and its
  // restart is resumed on the new session id, and its Prepare id has no record left (2026-11-19: a flush ended during
  // the switch, every lane had cleared, and all read "Back, Remote Control off" with Remote Control on).
  async function readLanes(mine, t) {
    let email = null;
    try { email = await d.authStatus(null); } catch { email = null; }
    let recs = [];
    try { recs = d.sessions() || []; } catch { recs = []; }
    let wd = null;
    try { wd = d.watchdog(); } catch { wd = null; }
    const cur = new Map();
    try { for (const x of d.lanes() || []) cur.set(x.key, x); } catch { /* the Prepare ids decide */ }
    const late = t - mine.swapAt > LATE_MS;
    for (const l of mine.lanes) {
      const i = inner.get(l.key);
      if (!i) continue;
      const nowId = (cur.get(l.key) || {}).sessionId || null;
      const rec = (nowId && nowId !== i.sessionId ? L.recordFor(recs, nowId, d.alive) : null) || L.recordFor(recs, i.sessionId, d.alive);
      Object.assign(l, L.laneProgress({ pid: i.pid }, rec, email, mine.to, { start: hookOf(l.key, "lastStart"), swapAt: mine.swapAt, noRc: !!(d.rcOff && d.rcOff(l.key)) }));
      l.bg = bgOf(l.key);
      l.why = late && !(l.restarted && l.rc && l.account)
        ? L.notBackWhy({ rec, wd, wait: wd && wd.waits ? wd.waits[l.key] : null, bg: l.bg, logLine: (() => { try { return d.watchdogLine(i.wdName, mine.swapAt); } catch { return ""; } })(), now: t, w: d.words ? d.words() : null }) : "";
    }
    changed();
    return email;
  }

  // A switch that gave up waiting is still watched (2026-11-19: the card stayed at the minute it gave up while the
  // watchdog brought the lanes back): the lane lines and the count follow the files, and it ends "Switched" once every
  // lane is back. Lanes only: the sign-in guard ended with the switch.
  async function rewatch() {
    const mine = sw, t = now();
    if (t - lastLogin >= LOGIN_EVERY_MS) { lastLogin = t; await checkLive(mine); }
    const email = await readLanes(mine, t);
    if (sw !== mine) return;
    const lanes = mine.lanes.filter((l) => inner.has(l.key));
    const ok = lanes.every((l) => l.restarted && l.rc && l.account) && email === mine.to;
    const sched = mine.schedules ? S.schedulesText(mine.schedules.had, mine.schedules.unread) : "";
    const text = L.summaryText({ ok, to: mine.to, lanes, restores: mine.restores, warnings: mine.warnings, sched, cutOff: mine.cutOff || [], w: d.words ? d.words() : null });
    if (ok) { mine.phase = "done"; mine.timedOut = false; mine.endedAt = t; log(`switch to ${mine.to}: every ${ww().one} back after the wait ended`); }
    if (ok || mine.result.text !== text) { mine.result = { ok, text }; changed(); }
  }

  function finish(ok, why = "") {
    const mine = sw;
    const lanes = mine.lanes.filter((l) => inner.has(l.key));
    mine.phase = ok ? "done" : "failed"; mine.endedAt = now();
    const sched = mine.schedules ? S.schedulesText(mine.schedules.had, mine.schedules.unread) : "";
    mine.result = { ok, text: why ? why + (sched ? " " + sched : "") : L.summaryText({ ok, to: mine.to, lanes, restores: mine.restores, warnings: mine.warnings, sched, cutOff: mine.cutOff || [], w: d.words ? d.words() : null }) };
    if (!ok && why) mine.error = why;
    secret = null; guard = null;
    d.store.set("accountSwitchedAt", now());
    log(`switch to ${mine.to}: ${ok ? "done" : "ended with problems"}`);
    readAccounts(); changed();
  }

  // ---------- switch when the flush ends ----------

  function armOk(email) {
    if (d.off) return fail("Not in the dev snapshot.");
    if (sw && ACTIVE.has(sw.phase)) return fail("A switch is already in progress.");
    const v = flushView();
    if (!v || v.phase !== "running") return fail("No flush is running.");
    readAccounts();
    if (!parkedFor(String(email || ""))) return fail(`${email || "That account"} is not signed in on this Mac for Control Room to switch to.`);
    return { ok: true, view: v };
  }
  function doArm(email, door) {
    const ok = armOk(email);
    if (!ok.ok) return ok;
    d.store.set("accountArmed", { to: String(email), n: ok.view.n, title: ok.view.title || `Flush ${ok.view.n}`, at: now(), door });
    d.store.set("accountArmError", "");
    log(`armed: switch after flush ${ok.view.n} (${door})`);
    changed();
    return { ok: true };
  }
  // The Mac: the user's click (main checks the window). The phone: armCheck, then armPhone with the Face ID assertion.
  function arm(email) { return doArm(email, "mac"); }
  async function phoneArmCheck(email) {
    const ok = armOk(email);
    if (!ok.ok) return ok;
    const a = d.phoneAuth && d.phoneAuth();
    if (!a) return fail("Phone access is off.");
    const token = crypto.randomBytes(18).toString("hex");
    armCheck = { token, email: String(email), at: now() };
    try { return { ok: true, token, webauthn: await a.runOptions(ARM_PREFIX + token) }; } catch (e) { return fail(String(e && e.message || e)); }
  }
  async function armPhone(token, assertion) {
    const c = armCheck;
    if (!c || typeof token !== "string" || token !== c.token || now() - c.at > ARM_CHECK_MS) return fail("That check expired. Tap again.");
    const a = d.phoneAuth && d.phoneAuth();
    const ok = !!a && !!assertion && typeof assertion === "object" && (await a.runVerify(ARM_PREFIX + token, assertion));
    if (!ok) return fail("Face ID did not confirm, so nothing was armed.");
    if (armCheck !== c) return fail("That check expired. Tap again.");
    armCheck = null;
    return doArm(c.email, "phone");
  }
  function disarm() {
    if (!armed()) return fail("Nothing is armed.");
    d.store.set("accountArmed", null); armClock = null; armWait = "";
    log("disarmed");
    changed();
    return { ok: true };
  }
  // Once the flush is done: no note to any lane. Every running lane's idle state is read each tick; the swap runs once
  // all have been idle for a whole minute (lib/armwait.js idleStep). waitFrom (stored) starts the 2-hour limit.
  async function armTick() {
    let a = armed();
    if (!a || (sw && ACTIVE.has(sw.phase))) return;
    const title = a.title || "the flush";
    const stop = (why) => {
      d.store.set("accountArmed", null); armClock = null; armWait = "";
      d.store.set("accountArmError", `The switch after ${title} didn't start: ${why}`);
      log(`armed switch did not start: ${why}`);
      changed();
    };
    if (!a.waitFrom) {
      if (!L.armDue(a, flushView())) return;
      a = { ...a, waitFrom: now() };
      d.store.set("accountArmed", a); armClock = null; armWait = "";
      log(`flush ${a.n} done: waiting for every ${ww().one} to sit idle for a minute`);
      changed();
    }
    const running = (d.lanes() || []).filter((l) => l.running && l.pid && l.sessionId);
    const states = await Promise.all(running.map(async (l) => {
      let s = null;
      try { s = d.idleOf ? await d.idleOf(l.key) : null; } catch { s = null; }
      return { key: l.key, short: l.short || l.name, status: s ? s.status : null, box: s ? s.box : null, needs: !!(s && s.needs), bg: bgOf(l.key), sig: s ? s.sig : "" };
    }));
    const cur = armed();
    if (!cur || cur.waitFrom !== a.waitFrom || cur.to !== a.to) return; // cancelled or replaced meanwhile
    const r = W.idleStep(armClock, states, now());
    armClock = r.clock;
    if (r.text !== armWait) { armWait = r.text; changed(); }
    if (r.due) return startArmed(a, running);
    if (now() - a.waitFrom > W.GIVE_UP_MS) stop(`the ${ww().many} were not all idle for a minute within 2 hours (${armWait || "still waiting"}). Nothing was sent or changed.`);
  }

  // The swap for an armed switch: no Prepare, no note; the lanes that ran are watched like any other switch.
  async function startArmed(a, running) {
    readAccounts();
    const live = liveAccount(), target = parkedFor(a.to);
    const title = a.title || "the flush";
    d.store.set("accountArmed", null); armClock = null; armWait = "";
    if (!live || !target) {
      const why = !live ? "can't tell which account is signed in (no oauthAccount in ~/.claude.json)." : `${a.to} is not signed in on this Mac for Control Room to switch to.`;
      d.store.set("accountArmError", `The switch after ${title} didn't start: ${why}`);
      changed();
      return;
    }
    const keys = new Set(running.map((l) => l.key));
    sw = {
      token: crypto.randomBytes(18).toString("hex"), door: "mac", phase: "swapping",
      from: live.email, to: target.email, fromShort: L.shortEmail(live.email), toShort: L.shortEmail(target.email),
      startedAt: now(), swapAt: null, endedAt: null, restores: 0, warnings: [], others: [], result: null, error: null, armed: true, schedules: null,
      lanes: (d.lanes() || []).map((l) => ({ key: l.key, name: l.name, state: keys.has(l.key) ? "ready" : "offline", reason: "",
        skipped: false, asks: 0, restarted: false, rc: false, account: false, why: "" })),
    };
    inner = new Map(running.map((l) => [l.key, innerOf(l)]));
    log(`armed switch: every ${ww().one} idle for a minute after flush ${a.n}; swapping (no ${ww().one} messaged)`);
    await swap();
  }

  function dismiss(what) {
    if (what === "suggest") {
      const v = view();
      if (v.suggest) { d.store.set("accountSuggestDismissed", v.suggest.key); changed(); }
      return { ok: true };
    }
    if (what === "result" && sw && !ACTIVE.has(sw.phase)) { sw = null; inner = new Map(); changed(); }
    if (what === "armError" && d.store.get("accountArmError")) { d.store.set("accountArmError", ""); changed(); }
    return { ok: true };
  }

  // ---------- sign in from the card (his 2026-12-04 ask, "guide me in a log in … gives me a button") ----------
  // One at a time. Start runs `claude auth login` for that account's slot (d.startLogin, account-io.js); the card shows
  // "Open the sign-in page" (the address it printed) and a box for the code that page shows; Finish types the code in.
  // On exit 0 the slot must answer a real request and name the same email, then the accounts and dates are re-read.
  let signin = null;   // { email, short, phase: starting|open|checking|done|failed, url, error } (display only)
  let signinRun = null;
  function signInStart(email) {
    const a = accounts.find((x) => x.email === email);
    if (!a) return fail("That account isn't one Control Room knows.");
    return runSignIn(a.slot, email, false);
  }
  // "Add an account" (his yes 2026-12-09): a fresh folder (d.newParkedDir), the same sign-in card, and only once the
  // new sign-in names that email and answers a real request is the folder kept (d.rememberParked → config parkedDirs)
  // and listed. A sign-in that fails keeps nothing; Try again reuses the folder.
  const EMAIL_OK = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
  function addStart(email) {
    const e = String(email || "").trim().toLowerCase();
    if (!d.newParkedDir || !d.rememberParked) return fail("Adding an account isn't available here.");
    if (!EMAIL_OK.test(e) || e.length > 320) return fail("Type the account's whole email address.");
    if (accounts.some((x) => x.email.toLowerCase() === e)) return fail(`${L.shortEmail(e)} is already here.`);
    if (signin && ["starting", "open", "checking"].includes(signin.phase)) return fail("A sign-in is already open.");
    if (sw && ACTIVE.has(sw.phase)) return fail("Wait for the switch to finish first.");
    const pending = signin && signin.adding && signin.email === e && signin.dir ? signin.dir : null;
    let dir;
    try { dir = pending || d.newParkedDir(e); } catch (err) { return fail(String(err && err.message || err)); }
    return runSignIn({ id: dir, dir, file: path.join(dir, ".claude.json"), service: L.serviceFor(dir) }, e, true);
  }
  function runSignIn(slot, email, adding) {
    if (!d.startLogin) return fail("Signing in from here isn't available.");
    if (signin && ["starting", "open", "checking"].includes(signin.phase)) return fail("A sign-in is already open.");
    if (sw && ACTIVE.has(sw.phase)) return fail("Wait for the switch to finish first.");
    const mine = { email, short: L.shortEmail(email), phase: "starting", url: "", error: "", ...(adding ? { adding: true, dir: slot.dir } : {}) };
    signin = mine;
    const run = d.startLogin(slot.dir, email);
    signinRun = run;
    log(`${adding ? "add" : "sign-in"} started for ${mine.short}`);
    run.url.then((u) => { if (signin !== mine || mine.phase !== "starting") return; if (u) { mine.url = u; mine.phase = "open"; changed(); } });
    run.done.then(async (r) => {
      if (signin !== mine) return;
      signinRun = null;
      if (!r.ok) { mine.phase = "failed"; mine.error = r.why || "It didn't finish."; log(`sign-in for ${mine.short} failed`); changed(); return; }
      mine.phase = "checking"; changed();
      const who = d.authStatus ? await d.authStatus(slot.dir).catch(() => null) : email;
      const works = await loginResult(slot.dir);
      if (signin !== mine) return;
      if (who && who.toLowerCase() !== email.toLowerCase()) { mine.phase = "failed"; mine.error = `That signed in as ${who}, not ${email}. Sign in again as ${email}.`; }
      else if (!works.ok) { mine.phase = "failed"; mine.error = `Signed in, but it doesn't answer yet (${works.why || "no answer"}).`; }
      else if (adding) {
        try {
          d.rememberParked(slot.dir);
          if (!slots.some((s) => s.dir === slot.dir)) slots.push(slot);
          mine.phase = "done";
        } catch (e) { mine.phase = "failed"; mine.error = `Signed in, but Control Room couldn't keep it (${String(e && e.message || e)}).`; }
      }
      else mine.phase = "done";
      log(`${adding ? "add" : "sign-in"} for ${mine.short}: ${mine.phase}`);
      readAccounts(); lastEnds = 0; await readEnds(); changed();
    });
    changed();
    return { ok: true };
  }
  function signInCode(code) {
    const c = String(code || "").trim();
    if (!signin || signin.phase !== "open" || !signinRun) return fail("No sign-in is waiting for a code.");
    if (!c || c.length > 1000 || /\s/.test(c)) return fail("Paste the whole code from the sign-in page.");
    signin.phase = "checking"; signinRun.send(c); changed();
    return { ok: true };
  }
  function signInCancel() {
    if (signinRun) signinRun.kill();
    signinRun = null; signin = null; changed();
    return { ok: true };
  }

  // When each account's sign-in ends, so the rail warns before it strands anyone (ruled 2026-12-04, "can we know
  // when they will expire so we re sign in before that happens"). The blob is read, its date kept, the blob dropped.
  async function readEnds() {
    if (d.off || !kc) return false;
    const next = {};
    for (const a of accounts) {
      try {
        const acct = await kc.accountOf(a.slot.service);
        const blob = acct ? await kc.read(a.slot.service, acct) : null;
        const at = blob ? L.blobSignInEnds(blob) : 0;
        if (at) next[a.email] = at;
      } catch { /* unreadable: no date, no card */ }
    }
    const was = JSON.stringify(endsAt);
    endsAt = next;
    return was !== JSON.stringify(endsAt);
  }

  // ---------- the clock ----------

  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      const t = now();
      if (sw && sw.phase === "preparing") { if (sw.atLimit ? readLimitLanes() : readAnswers()) await swap(); }
      else if (sw && sw.phase === "watching" && t - lastWatch >= WATCH_EVERY_MS) { lastWatch = t; await watch(); }
      else if (!(sw && ACTIVE.has(sw.phase))) await armTick();
      if (sw && sw.phase === "failed" && sw.timedOut && t - lastWatch >= REWATCH_EVERY_MS) { lastWatch = t; await rewatch(); }
      if (t - lastIdle >= IDLE_EVERY_MS && !(sw && ACTIVE.has(sw.phase))) { lastIdle = t; if (readAccounts()) { lastEnds = 0; changed(); } }
      if (t - lastEnds >= ENDS_EVERY_MS && !(sw && ACTIVE.has(sw.phase))) { lastEnds = t; if (await readEnds()) changed(); }
    } catch (e) { log(`tick: ${String(e && e.message || e)}`); }
    finally { ticking = false; }
  }

  function start() {
    readAccounts();
    if (!timer) { timer = setInterval(() => { tick(); }, TICK_MS); if (timer.unref) timer.unref(); }
  }
  function stop() { if (timer) clearInterval(timer); timer = null; }

  return { view, prepare, cancel, switchNow, phoneCheck, askAgain, skip, arm, phoneArmCheck, armPhone, disarm, usageFor, dismiss, signInStart, addStart, signInCode, signInCancel,
    tick, start, stop, readAccounts, readEnds };
}

module.exports = { createAccountSwitch, PHONE_PREFIX, GIVE_UP_MS };
