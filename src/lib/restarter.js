"use strict";
// The background restarter's plan (SPEC "Background restarter"), pure: one tick's state in, the next state and what to
// do out. src/bin/restarter.js reads the Mac and carries the plan out. A launchd job the user turns on (onboarding or
// Settings › Quit and restart) runs it every minute; Switchboard itself never restarts an agent in the background.
//
// What it does, in order, each tick:
//   - Quit and restart's two choices (lane-power.json): whenQuit "stop" and Switchboard gone ≥ 2 min → /exit each idle
//     agent whose box read empty this tick and the last (it comes back when Switchboard does); afterRestart "wait" → after a new boot, nothing
//     starts until Switchboard has answered once.
//   - The agents' tmux session gone (a restart, a power cut, tmux killed) → every agent it last saw comes back in its
//     own window, resuming ITS session by id (never --continue: many agents share a folder); after a new boot each is
//     then woken with one fixed line.
//   - The signed-in account changed → each agent still on the old one restarts on the new one when idle with an empty
//     box; three tries per agent per switch.
//   - A turn cut off by the usage limit → one fixed line 2 minutes after the limit resets, idle with an empty box.
//     One cut off on the old account when the switch restarts it is woken right after (that reset never comes).
//   - After its own switch restart, Claude Code's "Continue this session as <new account>?" → Continue, only when both
//     accounts are in one organization (consentPick); else left for the user, the switch card says why.
//   - An agent that had a Remote Control link and lost it (process ≥ 3 min old) → /remote-control typed once (idle,
//     empty box); still off a tick later → restarted with --remote-control.
//   - Claude Code exited in a window still open (a shell there two ticks running) → started again in that window.
//   - "Login successful. Press Enter" two ticks running → Enter (it finishes the user's own /login).
//   - Claude Code signed out two ticks running → one Mac notification and restarter/signed-out.json (signedOutPlan);
//     one "signed in again" notification when it clears.
// An idle agent whose box holds one of this restarter's own lines, unsent (isOwnLine), has it cleared first (act "clear").
// "Restartable" = idle, and the box empty or holding one line unchanged since the last tick (that text is typed back,
// unsent, after the restart). On an account switch only, a finished turn kept busy by a background shell or monitor
// for 5 minutes is restarted too, its tasks stopped (else the switch strands it).
// One agent's window closed while the session lives stays closed (the Start card brings it back by hand).
// A wake is marked done only once it landed: each wake act carries `done` and the bin applies it (applyDone) when its
// line was typed and sent; one that didn't land is tried again next tick. The limit's reset comes from the hook log's
// cut-off event; with none (the hook failed), from the notice on screen in the latest turn (limitNotice).

const { resetFromText } = require("./limits");

const GRACE_MS = 2 * 60 * 1000;       // Switchboard gone this long counts as quit (an Update reopens it inside it)
const LIMIT_GRACE_MS = 2 * 60 * 1000; // past the limit's reset before the wake
const TRIES = 3;
const WOKE_KEEP_MS = 2 * 86400000;
const RC_GRACE_MS = 3 * 60 * 1000;    // a new process has this long to connect Remote Control
const BG_GRACE_MS = 5 * 60 * 1000;    // background-only busy this long on an account switch → restarted, tasks stopped
const NOTICE_AHEAD_MS = 18 * 3600000; // a clock-only screen notice this far ahead of first sight passed already
const CLOCK_ONLY = /^\d{1,2}(?::\d{2})?\s*[ap]\.?m\b/i;
const SHELL_RETRY_MS = 10 * 60 * 1000; // one relaunch per window per session this often (a launch that dies at once)
const SWITCH_KEEP_MS = 60 * 60 * 1000; // a switch restart's consent question is ours this long after it
// A team of agents (inp.team, the integrator add-on): the boot wake round's clocks, and one profile relaunch per pane and
// profile this often (a profile the relaunch cannot take never loops).
const SHELL_HOLD_MS = 45 * 1000;        // a window at a shell this long (two one-minute ticks) before it is started in
const GAIN_HOLD_MS = 30 * 1000;         // the session's window count unchanged this long = no other starter at work
const ROUND_LEAD_MS = 20 * 60 * 1000;  // the lead's boot wake waits for the others this long at most
const ROUND_END_MS = 90 * 60 * 1000;   // the round closes: whoever wasn't woken is logged and dropped
const PROFILE_RETRY_MS = 30 * 60 * 1000;
const STARTING_KEEP_MS = 60 * 60 * 1000; // a start's record (st.starting) at most this long

// Every line typed into a pane opens with Switchboard's label line (his 12-17; "[Tag] " before, 12-16): the chat draws it
// as a quiet line, never his. Typed with its line break as C-j (lib/prompt.js typeKeys).
const Button = require("./buttontag");
const OLD_WAKE = Object.freeze({
  reboot: "[Mac restarted] Your Mac restarted and you were started again. Pick up where you left off.",
  limit: "[Limit reset] Your usage limit has reset. Your last turn was cut off — continue where you stopped.",
  limitSwitched: "[Account switched] Your last turn was cut off by the usage limit; you were moved to another account, so you can go on now — continue where you stopped.",
  restarted: "[Restarted] You were started again. Pick up where you left off.",
  profile: "[Restarted] You were started again on your new launch profile, as you asked. Pick up where you left off.",
});
// "[Tag] text" → the label line naming Tag, then text; a line with no tag goes under "Restarted"; a tag the label cannot
// carry (a comma, over 40 characters) stays as it was.
function tagged(line) {
  const m = /^\[([^\]\n]+)\]\s+([\s\S]*)$/.exec(line);
  return (m ? Button.crLine("automatic", m[1], m[2]) || line : Button.crLine("automatic", "Restarted", line) || line);
}
const WAKE = Object.freeze(Object.fromEntries(Object.entries(OLD_WAKE).map(([k, v]) => [k, tagged(v)])));
// A team lead's line names why it was woken ({reason}).
const REASON = Object.freeze({ reboot: "the Mac restarted", limit: "the usage limit reset", limitSwitched: "the account changed", restarted: "it was started again" });

// The usage-limit notice in the session's LATEST turn (the lanes watchdog's reading): below the last prompt typed in,
// above the input box; an older, answered one is not one. Plain screen text → its reset words ("11:50am") or null.
const LIMIT_LINE = /hit your (?:[a-z]+ )?limit\s*·\s*resets\s+([^\n(]+?)\s*(?:\(([^)]+)\))?\s*$/im;
function limitNotice(screen) {
  const lines = String(screen || "").split("\n");
  const box = lines.map((l) => /^❯/.test(l)).lastIndexOf(true);
  if (box < 0) return null;
  let start = 0;
  for (let i = box - 1; i >= 0; i--) if (/^❯ ?\S/.test(lines[i])) { start = i; break; }
  if (!start) start = Math.max(0, box - 25);
  const m = lines.slice(start, box).join("\n").match(LIMIT_LINE);
  return m ? m[1].trim() : null;
}

// Is the text in an agent's box this restarter's own line, left unsent (a wake whose Enter never took)? Claude Code's
// C-u removes ONE screen row of a wrapped line (measured 2.1.341, 2026-12-10: a 4-row line took 4), so what is left can
// be the line's first rows. typed: the box's characters, whitespace removed (prompt.js inputBox `typed`); templates:
// the lines this restarter types ({reason} / {profile} stand for any words). Own = at least `min` characters that are
// the whole of a template or its start. Text that only begins like one and goes on differently is the user's.
const OWN_MIN = 20, OWN_WORDS = 120;
const squash = (s) => String(s || "").replace(/\s+/g, "");
function isOwnLine(typed, templates, min = OWN_MIN) {
  const t = squash(typed);
  if (!t || t.length < min) return false;
  // rest against parts[i..]: the text may end anywhere (a start of the line), never go on past its end.
  const walk = (rest, parts, i) => {
    const part = parts[i];
    if (rest.length <= part.length) return part.startsWith(rest);
    if (!rest.startsWith(part) || i === parts.length - 1) return false;
    // A placeholder's words (OWN_WORDS characters at most), then the next part; or the text ends inside the placeholder
    // (it never got as far as the next part's start).
    const after = rest.slice(part.length), next = parts[i + 1];
    for (let j = 1; j < Math.min(OWN_WORDS + 1, after.length); j++) if (walk(after.slice(j), parts, i + 1)) return true;
    return after.length <= OWN_WORDS && !(next && after.includes(next.slice(0, 3)));
  };
  return (templates || []).some((tpl) => {
    const parts = squash(tpl).split(/\{\w+\}/);
    return (parts.length === 1 || parts[0].length >= min) && walk(t, parts, 0);
  });
}
// A team's line (config restarterTeam.lines) as typed: tagged() above. Every line this restarter types: the core ones and
// a team's, labelled, and as typed before (the "[Tag] " lines of 12-16, the untagged ones before them).
const oldTag = (line) => (/^\[[^\]\n]+\]\s/.test(line) ? line : `[Restarted] ${line}`);
const ownLines = (team) => { const t = Object.values((team && team.lines) || {}).filter((x) => typeof x === "string" && x); return [...Object.values(WAKE), ...Object.values(OLD_WAKE), ...t.map(tagged), ...t.map(oldTag), ...t]; };

// A wake act's `done`, applied to the state once its line landed.
function applyDone(st, done, now) {
  if (!done || !st) return st;
  if (done.woke) { st.woke = st.woke || {}; st.woke[done.woke] = now; }
  if (done.wakeDue) { st.wakeDue = st.wakeDue || {}; delete st.wakeDue[done.wakeDue]; }
  if (done.profWoke) { st.profWoke = st.profWoke || {}; st.profWoke[done.profWoke[0]] = done.profWoke[1]; }
  return st;
}

const { rcPick, rcWant } = require("./settingsmenu");
// lane-power.json's text → { whenQuit: "keep"|"stop", afterRestart: "resume"|"wait" }; anything unknown = the default.
function readPower(text) {
  let j = null;
  try { j = JSON.parse(String(text || "")); } catch { /* none or broken */ }
  const o = j && typeof j === "object" ? j : {};
  // rc: Remote Control as the user's choice (settingsmenu.js rcPick: { app, by }; nothing chosen = as before).
  return { whenQuit: o.whenQuit === "stop" ? "stop" : "keep", afterRestart: o.afterRestart === "wait" ? "wait" : "resume", rc: rcPick(o) };
}

const SID = /^[0-9a-f-]{36}$/i;
const cleanRow = (r) => ({ sessionId: r.sessionId, cwd: r.cwd, name: r.name || "", rc: !!r.rc, account: r.account || null, pid: r.pid || 0, ...(r.pane ? { pane: r.pane } : {}), ...(r.boxSum ? { boxSum: r.boxSum } : {}), ...(r.boxEmpty ? { empty: true } : {}) });
// The box's text kept only as a fingerprint (the state file never holds what the user typed). FNV-1a, 32 bits.
function sum(text) {
  let h = 0x811c9dc5;
  for (const ch of String(text)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16);
}
// An account before email+org ("a@b.c") and the same one now ("a@b.c|org"): not a switch.
// Claude Code's "This session belongs to another account" menu (2.1.341, the laptop 2026-12-09: a session started
// before an account switch asks at its next message; fixture menu-account-moved). d: dialog.js parseDialog's menu;
// account: the Mac's "email|org". → the index of "Continue, and don't ask again …" when the menu's "Logged in as" is
// this Mac's account (the switch the user made), else -1: Exit, Change login and Copy are never ours to pick.
function movedPick(d, account) {
  if (!d || d.kind !== "menu" || !/^This session belongs to another account$/.test(d.title || "") || !account) return -1;
  const line = (d.body || []).map((l) => /^Logged in as\s+(\S+@\S+)/.exec(String(l).trim())).find(Boolean);
  if (!line || line[1].toLowerCase() !== String(account).split("|")[0].toLowerCase()) return -1;
  return (d.options || []).findIndex((o) => /^Continue, and don't ask again\b/.test(o.label));
}
const sameAccount = (was, now) => was === now || (!String(was).includes("|") && String(now).startsWith(`${was}|`));

// A menu read off the plain screen by its option words alone (no layout guess): below the LAST line matching anchor,
// each line whose text (after ❯ and "1. ") matches label is an option, the one with ❯ the cursor. → { title (the
// anchor line, trimmed), options: [{ label }], cursor } or null (no anchor, or no option).
function menuOf(plain, anchor, label) {
  const lines = String(plain || "").split("\n");
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (anchor.test(lines[i])) { at = i; break; }
  if (at < 0) return null;
  const options = [];
  let cursor = -1;
  for (const l of lines.slice(at + 1)) {
    const m = /^\s*(❯\s*)?(?:\d+\.\s+)?(.+?)\s*$/.exec(l);
    if (!m || !label.test(m[2])) continue;
    if (m[1]) cursor = options.length;
    options.push({ label: m[2] });
  }
  return options.length ? { title: lines[at].replace(/^\s*❯?\s*/, "").trim(), options, cursor } : null;
}
// Claude Code's "Continue this session as <email> (<org>)?" (2.1.341, his church-Mac report 2026-12-10 7:40 AM: a
// session resumed on the new account asks before going on; Go Back is the default). Not reproduced on a Mac: the
// fixture is built from his report's words. → menuOf's shape plus email, or null.
const CONSENT_TITLE = /Continue this session as\s+\S+@\S+/;
function consentOf(plain) {
  const m = menuOf(plain, CONSENT_TITLE, /^(?:Continue|Go Back)$/);
  const e = m && /Continue this session as\s+(\S+@[^\s(?]+)/.exec(m.title);
  return e ? { ...m, email: e[1] } : null;
}
// Continue only for this restarter's own switch restart, inside one organization: the question's email is this Mac's
// signed-in one, the restart it made for the switch (sw: { from, to }, both "email|org") landed on that account, and
// both sides name the same organization. Anything else is the user's question. → the index of "Continue", or -1.
function consentPick(c, account, sw) {
  if (!c || !account || !sw || !String(sw.from).includes("|") || !String(sw.to).includes("|") || sw.to !== account) return -1;
  const org = (x) => String(x).split("|")[1];
  if (!org(sw.from) || org(sw.from) !== org(sw.to)) return -1;
  if (String(c.email).toLowerCase() !== String(account).split("|")[0].toLowerCase()) return -1;
  return c.options.findIndex((o) => o.label === "Continue");
}
// The /remote-control menu when Remote Control is off ("❯ 1. Enable Remote Control / 2. Never mind", measured on
// 2.1.341 2026-12-10). Linked, the same command opens another menu (Disconnect / Show QR / Continue): never sent then.
const rcMenuOf = (plain) => menuOf(plain, /❯\s*\/remote-control\b/, /^(?:Enable Remote Control|Never mind)$/);

// in: {
//   now (ms), boot (the boot's id: kern.boottime seconds), crUp (Switchboard answered), power (readPower),
//   account: the signed-in email, or null (unknown: no switch is acted on),
//   sessionUp: the agents' tmux session exists, windows: [the names of its windows],
//   live: [{ key, pane, pid, sessionId, cwd, name, rc, idle, box, age, bgOnly, login }] — each roster agent whose window
//     runs Claude Code (rc: its record has a Remote Control link; idle: its session file says idle; box: the input box's
//     text, null when not on screen or not one plain line ({ empty: true } stands for box ""); age: ms since its process
//     started, null unknown; bgOnly: busy only with background shells/monitors, box empty; login: the login-done screen;
//     notice: limitNotice of its screen, or null; moved / consent: the account menus on screen, or null; own: its box
//     holds this restarter's own unsent line (isOwnLine; any number of rows); hasText: its box holds text),
//   shells: [keys] — roster windows whose pane is at a shell (Claude Code exited there),
//   turns: { sessionId: { event, ts, planLimit, resetsAt (ms | null) } } — each session's latest turn event,
//   prev: the last tick's state (null: first run; the bin adds held[key] = pid when an agent kept its background work),
//   team: null, or a team of agents (the integrator add-on, bin teamOf): { lead (key | null), lines: { lead, boot,
//     profile } (each optional), drift (profile drift on), profileWakes: { NAME: { profile, wakePending, at } } }; with
//     drift, each live agent may carry drift (why its launch differs from its profile now, or null) and wantId }
// → { state, acts: [{ do: "launch"|"restart"|"exit"|"wake"|"enter"|"moved"|"consent"|"rc"|"clear", key, pick?, row?, line?, why, done?, then?, owe? }], log,
//   mode } — the lead's acts last. A restart's `then` is typed once it is back; not landed → wakeDue[key] = owe.
function plan(inp) {
  const { now, boot, crUp, power, account, sessionUp } = inp;
  const live = (inp.live || []).filter((a) => a && a.key && SID.test(String(a.sessionId || "")));
  const turns = inp.turns || {};
  const prev = inp.prev && typeof inp.prev === "object" ? inp.prev : null;
  const newBoot = !!prev && prev.boot !== boot;
  const team = inp.team && typeof inp.team === "object" ? inp.team : null;
  const lead = (team && team.lead) || null, tl = (team && team.lines) || {};
  // The line for one wake: the lead's own (naming why), the team's boot line, else the core line.
  const lineFor = (key, kind, reason) => {
    if (lead && key === lead && tl.lead) return tagged(tl.lead.replace("{reason}", reason || REASON[kind] || "it was started again"));
    if (kind === "reboot" && team && tl.boot) return tagged(tl.boot);
    return WAKE[kind] || WAKE.reboot;
  };
  // First run ever counts Switchboard as seen, so turning this on never holds a running Mac.
  const st = {
    boot,
    crSeen: prev && !newBoot ? !!prev.crSeen : !prev,
    absentSince: prev && !newBoot ? prev.absentSince || null : null,
    rows: { ...((prev && prev.rows) || {}) },
    stopped: [...((prev && prev.stopped) || [])],
    tries: { ...((prev && prev.tries) || {}) },
    woke: { ...((prev && prev.woke) || {}) },
    wakeDue: { ...((prev && prev.wakeDue) || {}) },
    held: { ...((prev && prev.held) || {}) }, // key -> pid: answered /exit with "background work is running" (kept)
    rcTries: { ...((prev && prev.rcTries) || {}) }, // key -> { n, logged }: restarts for a lost link, reset once linked
    bgSince: { ...((prev && prev.bgSince) || {}) }, // key -> ms: background-only busy since, during a switch
    shellSeen: { ...((prev && prev.shellSeen) || {}) }, // key -> ms: its window seen at a shell
    shellTried: { ...((prev && prev.shellTried) || {}) }, // key -> { sessionId, at }: last relaunch in its window
    loginSeen: { ...((prev && prev.loginSeen) || {}) }, // key -> pid: the login-done screen seen last tick
    noticeSeen: { ...((prev && prev.noticeSeen) || {}) }, // screen notice id -> ms first seen (its reset's anchor)
    roundStart: prev && !newBoot ? prev.roundStart || null : null, // team: the boot wake round's start (ms)
    // A reboot not yet answered by a relaunch pass (a hold carries it to the first run tick; the reboot test, 12-09).
    bootDue: newBoot || !!(prev && prev.bootDue),
    profTried: { ...((prev && prev.profTried) || {}) }, // team: key -> { pane, want, at }: last profile relaunch
    profWoke: { ...((prev && prev.profWoke) || {}) }, // team: key -> the profile ask's `at` already answered
    // key -> { from, to, at }: this restarter restarted it for an account switch (the row loses the old account once
    // its pid changes); the consent question is answered only for one of these, SWITCH_KEEP_MS at most.
    switched: { ...((prev && prev.switched) || {}) },
    rcCmd: { ...((prev && prev.rcCmd) || {}) }, // key -> pid: /remote-control already typed into this process
    // key -> why it is not back, this tick only ("consent": its account question is the user's; "rc": Remote Control
    // didn't come back): the account switch's card reads it (main/account-io.js watchdog).
    waits: {},
    // key -> { at, do, why, pid }: a launch or restart this restarter made, until its new process is seen (the app's
    // "coming up" words, lib/comingup.js); kept at most STARTING_KEEP_MS.
    starting: { ...((prev && prev.starting) || {}) },
    at: new Date(now).toISOString(),
  };
  const acts = [], log = [];
  // Remote Control as the user's choice (SPEC "Remote Control"): true = this agent always comes back linked, false =
  // never (a link it has is left alone; none is made or brought back), null = nothing chosen (a link once seen sticks).
  const rcp = (power && power.rc) || { app: null, by: {} };
  const want = (k) => rcWant(rcp, k);
  for (const k of Object.keys(st.rows)) { const w = want(k); if (w !== null && st.rows[k]) st.rows[k] = { ...st.rows[k], rc: w }; }
  // The lead's acts after everyone else's (its restart, boot wake and limit wake come last).
  // wins: the session's window count this tick plus the windows this tick's own launches add (the next tick's
  // "still gaining" check compares against it).
  const out = () => {
    st.wins = (sessionUp ? (inp.windows || []).length : 0) + acts.filter((x) => x.do === "launch" && !(sessionUp && windows.has(x.key))).length;
    st.winsAt = st.wins === (inp.windows || []).length && sessionUp ? winsAt : now; // its own launches change the count too
    for (const x of acts) if (x.do === "launch" || x.do === "restart") {
      const r = st.rows[x.key], l = liveBy.get(x.key);
      st.starting[x.key] = { at: now, do: x.do, why: x.why, pid: (l && l.pid) || (r && r.pid) || 0 };
    }
    return { state: st, acts: lead ? [...acts.filter((x) => x.key !== lead), ...acts.filter((x) => x.key === lead)] : acts, log, mode };
  };
  for (const [k, t] of Object.entries(st.profTried)) if (!(now - t.at < WOKE_KEEP_MS)) delete st.profTried[k];
  if (crUp) { st.absentSince = null; st.crSeen = true; } else if (!st.absentSince) st.absentSince = now;
  for (const [k, t] of Object.entries(st.woke)) if (!(now - t < WOKE_KEEP_MS)) delete st.woke[k];
  for (const [k, t] of Object.entries(st.noticeSeen)) if (!(now - t < WOKE_KEEP_MS)) delete st.noticeSeen[k];
  for (const [k, s] of Object.entries(st.switched)) if (!(s && now - s.at < SWITCH_KEEP_MS)) delete st.switched[k];

  // The rows: every live agent, its account kept while its process lives (a new process started on the live one).
  const liveBy = new Map(live.map((a) => [a.key, a]));
  const boxOf = (a) => (a.box !== undefined ? a.box : a.empty ? "" : null);
  const was = {};
  for (const a of live) {
    const old = st.rows[a.key];
    was[a.key] = old || null;
    const acct = old && old.pid === a.pid ? old.account || account : account;
    const b = boxOf(a);
    // rc sticks: an agent that once had a link is restarted with one (it loses it only by a drop).
    const w = want(a.key);
    st.rows[a.key] = cleanRow({ ...a, rc: w !== null ? w : !!a.rc || !!(old && old.rc), account: acct, boxSum: b ? sum(b) : null, boxEmpty: b === "" });
  }
  st.stopped = st.stopped.filter((k) => !liveBy.has(k) && st.rows[k]);
  // A start seen through: its agent runs on a new process. A start never seen through is dropped after STARTING_KEEP_MS.
  for (const [k, s] of Object.entries(st.starting)) {
    const l = liveBy.get(k);
    if (!s || !(now - s.at < STARTING_KEEP_MS) || (l && l.pid !== s.pid)) delete st.starting[k];
  }
  // A window gone while the session lives: closed by hand, so forgotten. One still open but not yet running Claude Code
  // (just started, or Claude Code exited in a shell pane) keeps its row and any wake owed to it.
  const windows = new Set(inp.windows || []);
  // Another starter may be building the session right now (a login job that opens the agents' windows one by one; the
  // 12-11 reboot: 4 of 12 windows up at this tick, the other 8 would have been started twice). A session already up
  // whose window count is not the one the last tick left (its own launches counted; unknown after a reboot or on a
  // first tick) is still gaining windows: nothing is started into it until the count holds across two ticks.
  // Held = the same count as the last tick AND unchanged for GAIN_HOLD_MS (ticks come every 15 s after a boot, bootBusy;
  // a state written before winsAt reads as held long ago).
  const winsSame = !!prev && !newBoot && prev.wins === (inp.windows || []).length;
  const winsAt = winsSame ? prev.winsAt || 0 : now;
  const gaining = sessionUp && !(winsSame && now - winsAt >= GAIN_HOLD_MS);
  const GAINING = "the agents' session is still gaining windows (another starter); nothing started this tick";
  // Not after a reboot: the restart closed every window, not his hand (another starter may have the session up first).
  if (sessionUp && !st.bootDue) for (const k of Object.keys(st.rows)) if (!liveBy.has(k) && !windows.has(k) && !st.stopped.includes(k)) { delete st.rows[k]; delete st.wakeDue[k]; log.push(`${k}: not running and its window is closed; left closed`); }

  let mode = "run";
  if (!crUp && power.whenQuit === "stop") mode = now - st.absentSince >= GRACE_MS ? "stop" : "hold";
  else if (power.afterRestart === "wait" && !st.crSeen) mode = "hold";

  // a.clearing: its own clear waits on the pane (lib/clearlock.js). Nothing is typed there and it is not restarted until
  // that is done (a keeper report 2026-12-29: restarted under a held clear, it was cleared and never woken).
  const ready = (a) => a.idle && !a.clearing && boxOf(a) === "";
  // Restartable: idle, the box empty or one line unchanged since the last tick (kept: typed back after).
  const restartable = (a) => {
    if (!a.idle || a.clearing) return false;
    const b = boxOf(a);
    if (b === "") return true;
    const o = was[a.key];
    return typeof b === "string" && !b.includes("\n") && !!o && o.pid === a.pid && o.boxSum === sum(b);
  };
  // wakeLead: a team's lead restarted for this is woken once it is back (an account switch, a lost link).
  const restart = (a, why, more = {}) => {
    const b = boxOf(a), { wakeLead, ...rest } = more;
    const lw = wakeLead && lead && a.key === lead && !rest.then ? { then: lineFor(a.key, "restarted", why), done: { wakeDue: a.key }, owe: "restarted" } : {};
    acts.push({ do: "restart", key: a.key, rc: !!st.rows[a.key].rc, why, ...(b ? { keep: b } : {}), ...lw, ...rest });
  };
  if (mode === "stop") {
    // A team's lead stops only once every other agent is gone.
    const others = live.filter((a) => a.key !== lead).length;
    for (const a of live) {
      if (lead && a.key === lead && others) continue;
      // Its box read empty on the last tick too (same process): a half-typed line is never /exited over.
      const o = was[a.key];
      if (ready(a) && o && o.pid === a.pid && o.empty && st.held[a.key] !== a.pid) { acts.push({ do: "exit", key: a.key, why: "Switchboard is closed" }); st.stopped.push(a.key); }
    }
    return out();
  }
  if (mode === "hold") return out();
  st.held = {};

  // After a reboot: every row it last saw is owed a wake; one with no process and no window is started again, and one
  // already back (another starter got there first) or starting in its window is only woken. One line per row says which.
  if (st.bootDue) {
    const keys = Object.keys(st.rows);
    // A row to start while another starter is still at work: the whole pass waits (bootDue kept).
    if (gaining && keys.some((k) => { const r = st.rows[k]; return r && SID.test(String(r.sessionId || "")) && r.cwd && !liveBy.has(k) && !windows.has(k); })) { log.push(GAINING); return out(); }
    st.bootDue = false;
    for (const k of keys) {
      const r = st.rows[k];
      if (!r || !SID.test(String(r.sessionId || "")) || !r.cwd) { log.push(`${k}: after the restart, no session to resume; left out`); continue; }
      st.wakeDue[k] = "reboot";
      if (liveBy.has(k)) log.push(`${k}: already running after the restart; wake owed`);
      else if (sessionUp && windows.has(k)) log.push(`${k}: its window is open after the restart, not running yet; wake owed`);
      else acts.push({ do: "launch", key: k, row: r, why: "the Mac restarted" });
    }
    if (team && keys.length) st.roundStart = now;
    st.stopped = [];
    if (acts.length) return out();
  }
  // Back: the session gone (each row it last saw), or agents this stopped when Switchboard quit.
  const relaunch = !sessionUp ? Object.keys(st.rows) : st.stopped.slice();
  if (gaining && relaunch.some((k) => { const r = st.rows[k]; return r && SID.test(String(r.sessionId || "")) && r.cwd; })) { log.push(GAINING); return out(); }
  for (const k of relaunch) {
    const r = st.rows[k];
    if (!r || !SID.test(String(r.sessionId || "")) || !r.cwd) continue;
    acts.push({ do: "launch", key: k, row: r, why: !sessionUp ? "the agents' session was gone" : "Switchboard is open again" });
    // A team's lead started again after a crash (not a reboot, not Switchboard's own stop) is woken.
    if (!sessionUp && k === lead) st.wakeDue[k] = "restarted";
  }
  st.stopped = [];
  if (relaunch.length) return out();

  // A turn cut off by the usage limit: the hook log's event, else the notice on screen (anchored when first seen).
  const cutOf = (a) => {
    const ev = turns[a.sessionId];
    if (ev && ev.event === "StopFailure" && ev.planLimit) return { id: `${a.sessionId}|${ev.ts}`, resetsAt: ev.resetsAt };
    if (!a.notice) return null;
    const id = `${a.sessionId}|screen|${a.pid}|${a.notice}`;
    if (st.noticeSeen[id] === undefined) st.noticeSeen[id] = now;
    const seen = st.noticeSeen[id];
    let resetsAt = resetFromText(`resets ${a.notice}`, seen);
    // A clock-only notice ("11pm") first seen after its reset reads as tomorrow's; a limit never resets more than
    // NOTICE_AHEAD_MS out on a clock-only notice, so one that far ahead already passed (every fresh start sees this).
    if (CLOCK_ONLY.test(a.notice) && Number.isFinite(resetsAt) && resetsAt - seen > NOTICE_AHEAD_MS) resetsAt -= 86400000;
    return { id, resetsAt, screen: a.notice };
  };
  for (const k of Object.keys(st.bgSince)) if (!liveBy.has(k)) delete st.bgSince[k];
  for (const k of Object.keys(st.rcCmd)) if (!liveBy.has(k)) delete st.rcCmd[k];
  for (const k of Object.keys(st.loginSeen)) if (!liveBy.has(k) || !liveBy.get(k).login) delete st.loginSeen[k];
  // A team: the agent's own profile ask not yet answered (profileWakes, its name matched case-ignored) → { profile, at }.
  const asks = (team && team.profileWakes && typeof team.profileWakes === "object") ? team.profileWakes : {};
  const profileAsk = (a) => {
    const n = Object.keys(asks).find((x) => x.toLowerCase() === a.key.toLowerCase());
    const o = n && asks[n];
    if (!o || o.wakePending !== true || typeof o.at !== "string" || st.profWoke[a.key] === o.at) return null;
    return { profile: typeof o.profile === "string" ? o.profile : "", at: o.at };
  };
  // A team's boot round closes at 90 minutes: whoever wasn't woken is named once, with why, and dropped.
  const roundLeft = Object.keys(st.wakeDue).filter((k) => st.wakeDue[k] === "reboot");
  if (team && st.roundStart && !roundLeft.length) st.roundStart = null;
  else if (team && st.roundStart && now - st.roundStart >= ROUND_END_MS) {
    const whyNot = (k) => {
      const a = liveBy.get(k), r = st.rows[k];
      if (!a) return "not running";
      if (r && r.rc && !a.rc) return "not connected";
      return !a.idle ? "busy" : "its box has text";
    };
    log.push(`boot wake round closed after 90 min; not woken: ${roundLeft.map((k) => `${k} (${whyNot(k)})`).join(", ")}`);
    for (const k of roundLeft) delete st.wakeDue[k];
    st.roundStart = null;
  }
  for (const a of live) {
    const r = st.rows[a.key];
    if (account && r.account && r.account !== account && sameAccount(r.account, account)) r.account = account;
    // A conversation begun on the old account (its process may be new), asking whose it is: "Continue, and don't ask again" (movedPick).
    if (a.moved) {
      const pick = movedPick(a.moved, account);
      if (pick >= 0) { acts.push({ do: "moved", key: a.key, pick, why: "its conversation began on the old account" }); continue; }
    }
    // "Continue this session as <the new account>?" after this restarter's own switch restart, same organization:
    // Continue (consentPick). Anything else waits for the user, named on the switch card.
    if (a.consent) {
      const pick = consentPick(a.consent, account, st.switched[a.key]);
      if (pick >= 0) acts.push({ do: "consent", key: a.key, pick, why: "it was restarted onto the new account" });
      else st.waits[a.key] = "consent";
      continue;
    }
    // The login-done screen, two ticks running: Enter (only finishes the user's own /login).
    if (a.login) {
      if (st.loginSeen[a.key] === a.pid) { delete st.loginSeen[a.key]; acts.push({ do: "enter", key: a.key, why: "the login finished" }); }
      else st.loginSeen[a.key] = a.pid;
      continue;
    }
    // Its box holds this restarter's own line, unsent (a wake whose Enter never took, or the rows one C-u left): cleared,
    // so the wake still owed, a switch restart or the agent's own clear is not held by it. Next tick reads it empty.
    if (a.idle && a.own && boxOf(a) !== "") { acts.push({ do: "clear", key: a.key, why: "its box held this restarter's own unsent line" }); continue; }
    // The account switch.
    if (account && r.account && r.account !== account) {
      const t = st.tries[a.key] && st.tries[a.key].to === account ? st.tries[a.key] : { to: account, n: 0 };
      if (t.n >= TRIES) { if (!t.logged) { log.push(`${a.key}: ${TRIES} restarts didn't move it to the new account; left as is`); t.logged = true; } st.tries[a.key] = t; continue; }
      let stopTasks = false;
      if (!a.idle && a.bgOnly) {
        if (st.bgSince[a.key] === undefined) st.bgSince[a.key] = now;
        // Its newest turn ended "Ready to switch." (the note told it to stop its tasks first): no wait (2026-12-10: a
        // lane said Ready with a browser hold still running and sat "waiting for its background task" after the swap).
        const ev = turns[a.sessionId];
        stopTasks = !!(ev && ev.saidReady) || now - st.bgSince[a.key] >= BG_GRACE_MS;
      } else delete st.bgSince[a.key];
      if (restartable(a) || (stopTasks && !a.clearing)) {
        st.tries[a.key] = { to: account, n: t.n + 1 };
        delete st.bgSince[a.key];
        // Cut off by the old account's limit: woken right after (that reset is the old account's).
        const cut = cutOf(a);
        // Back with Remote Control on, linked before or not (ruled 2026-12-09 3:29 PM CST: "Switch doesn't seem to be
        // turning on remote control"); rc then sticks, so a dropped link is restarted like any other.
        if (want(a.key) !== false) st.rows[a.key].rc = true;
        st.switched[a.key] = { from: r.account, to: account, at: now };
        restart(a, stopTasks ? (turns[a.sessionId] && turns[a.sessionId].saidReady) ? "the account changed; it said Ready with a background task still running (stopped)" : "the account changed; only background tasks kept it busy for 5 minutes (they were stopped)" : "the account changed",
          { wakeLead: true, ...(stopTasks ? { stopTasks: true } : {}), ...(cut && !st.woke[cut.id] ? { then: lineFor(a.key, "limitSwitched"), done: { woke: cut.id }, owe: "limitSwitched" } : {}) });
      } else if (!t.waitLogged) {
        // Left on the old account this tick: said once per switch, so a skipped agent is never silent in the log
        // (a report 2026-12-14: "the restarter never restarted the keeper, and no log line said it skipped it").
        log.push(`${a.key}: still on the old account; not restarted yet (${a.clearing ? "its own clear is waiting" : a.idle ? "its box holds unsent text" : "it is busy"})`);
        st.tries[a.key] = { ...t, waitLogged: true };
      }
      continue;
    }
    delete st.bgSince[a.key];
    if (st.tries[a.key] && st.tries[a.key].to === account) delete st.tries[a.key];
    // A Remote Control link lost (or never made after a switch restart): /remote-control typed once into this process
    // when idle with an empty box; still unlinked a tick later, restarted with one, three tries until it links again.
    if (a.rc) { delete st.rcTries[a.key]; delete st.rcCmd[a.key]; }
    else if (r.rc && Number.isFinite(a.age) && a.age >= RC_GRACE_MS) {
      const t = st.rcTries[a.key] || { n: 0 };
      if (st.rcCmd[a.key] !== a.pid && ready(a)) {
        st.rcCmd[a.key] = a.pid;
        acts.push({ do: "rc", key: a.key, why: "its Remote Control link is off" });
        continue;
      }
      st.waits[a.key] = "rc";
      if (t.n < TRIES) {
        if (restartable(a)) { st.rcTries[a.key] = { n: t.n + 1 }; restart(a, "its Remote Control link dropped", { wakeLead: true }); }
        continue;
      }
      if (!t.logged) { log.push(`${a.key}: ${TRIES} restarts didn't bring Remote Control back; left as is`); t.logged = true; st.rcTries[a.key] = t; }
    }
    // A team: a live agent whose launch differs from what its profile gives now → restarted onto it, once per pane and
    // profile per 30 minutes; woken only when it asked for that profile itself (profileWakes, read-only).
    const pw = profileAsk(a);
    if (a.drift) {
      const t = st.profTried[a.key];
      const tried = t && t.pane === a.pane && t.want === (a.wantId || "") && now - t.at < PROFILE_RETRY_MS;
      if (!tried && restartable(a)) {
        st.profTried[a.key] = { pane: a.pane, want: a.wantId || "", at: now };
        restart(a, `its launch profile changed (${a.drift})`, pw ? { then: (tl.profile ? tagged(tl.profile) : WAKE.profile).replace("{profile}", pw.profile), done: { profWoke: [a.key, pw.at] } } : {});
        continue;
      }
    } else if (pw && team && team.drift) st.profWoke[a.key] = pw.at; // already on the profile asked for: nothing to wake
    const cut = cutOf(a);
    if (!ready(a)) continue;
    // A wake owed: after a new boot, or a switched agent's wake that didn't land right after its restart.
    const due = st.wakeDue[a.key];
    if (due) {
      // A team's boot round: a connected agent only (one that had a link), the lead after the others or 20 minutes.
      if (due === "reboot" && team) {
        if (r.rc && !a.rc) continue;
        if (a.key === lead && now - (st.roundStart || 0) < ROUND_LEAD_MS && Object.entries(st.wakeDue).some(([k, v]) => k !== lead && v === "reboot")) continue;
      }
      const why = { limitSwitched: "its last turn was cut off and the account changed", restarted: "it was started again" }[due] || "the Mac restarted";
      acts.push({ do: "wake", key: a.key, line: lineFor(a.key, due), why, done: { wakeDue: a.key } });
      continue;
    }
    // The usage limit's reset.
    if (!cut || st.woke[cut.id]) continue;
    if (!Number.isFinite(cut.resetsAt)) {
      st.woke[cut.id] = now;
      log.push(`${a.key}: cut off by the usage limit with no reset time${cut.screen ? ` it can read ("${cut.screen}")` : ""}; not woken`);
      continue;
    }
    if (now < cut.resetsAt + LIMIT_GRACE_MS) continue;
    acts.push({ do: "wake", key: a.key, line: lineFor(a.key, "limit"), why: "the usage limit reset", done: { woke: cut.id } });
  }
  // Claude Code exited in a window still open: a shell there two ticks running → started again in that window, once per
  // session per 10 minutes (a launch that dies at once never loops).
  const shells = new Set(sessionUp ? inp.shells || [] : []);
  for (const k of Object.keys(st.shellSeen)) if (!shells.has(k)) delete st.shellSeen[k];
  for (const k of shells) {
    const r = st.rows[k];
    if (!r || liveBy.has(k) || !SID.test(String(r.sessionId || "")) || !r.cwd) continue;
    if (st.shellSeen[k] === undefined) { st.shellSeen[k] = now; continue; }
    if (now - st.shellSeen[k] < SHELL_HOLD_MS) continue; // a fast tick after a boot is not "two ticks running"
    if (gaining) continue; // a window another starter just opened is at a shell for a moment
    const tr = st.shellTried[k];
    if (tr && tr.sessionId === r.sessionId && now - tr.at < SHELL_RETRY_MS) continue;
    st.shellTried[k] = { sessionId: r.sessionId, at: now };
    delete st.shellSeen[k];
    acts.push({ do: "launch", key: k, row: r, why: "Claude Code exited in its open window" });
    if (k === lead) st.wakeDue[k] = "restarted";
  }
  for (const [k, tr] of Object.entries(st.shellTried)) if (!(now - tr.at < WOKE_KEEP_MS)) delete st.shellTried[k];
  return out();
}

// The shadow run's trace (SPEC "Shadow run"): what this tick SAW and did not act on, so its log can be read beside
// another restarter's. inp: plan's input; prev: the last shadow state (its `seen` is this function's own memory); out:
// plan's result for this tick, before any `done` is applied. → { lines: ["seen: …"], seen } — pure.
//   (a) a process that changed since the last tick on the same boot: someone else restarted it; says whether the
//       account had changed and what this restarter read there last tick;
//   (b) an agent's first sighting within ROUND_END_MS of a boot (boot = kern.boottime seconds), and whether a boot
//       wake is owed here;
//   (c) a condition the plan saw and held on (the account differs, Remote Control off), once per reason and process;
//   (d) a usage-limit cut-off read while the agent is not ready (the plan speaks of it only once it is), once each.
const stateWords = (a) => {
  if (!a.idle) return a.bgOnly ? "busy with background tasks only" : "busy";
  const b = a.box !== undefined ? a.box : a.empty ? "" : null;
  return b === "" ? "ready" : b === null && !a.hasText ? "its box not readable" : "its box has text";
};
function shadowSeen(inp, prev, out) {
  const { now, boot, account } = inp;
  const live = (inp.live || []).filter((a) => a && a.key && SID.test(String(a.sessionId || "")));
  const ps = prev && prev.seen && typeof prev.seen === "object" ? prev.seen : null;
  const sameBoot = !!prev && prev.boot === boot;
  const seen = { boot, up: ps && ps.boot === boot ? { ...(ps.up || {}) } : {}, was: {}, held: {}, cut: {} };
  const lines = [];
  const acts = out.acts || [], st = out.state || {};
  const acted = new Set(acts.map((x) => x.key));
  const upMs = now - Number(boot) * 1000;
  const afterBoot = Number.isFinite(upMs) && upMs >= 0 && upMs < ROUND_END_MS;
  // The plan's per-agent pass ran (not a stop, a hold or a relaunch tick, which return before it).
  const passed = out.mode === "run" && !acts.some((x) => x.do === "launch");
  for (const a of live) {
    const k = a.key, state = stateWords(a);
    seen.was[k] = state;
    const old = prev && prev.rows && prev.rows[k];
    const before = (ps && ps.was && ps.was[k]) || "not read";
    if (!seen.up[k]) {
      seen.up[k] = 1;
      if (afterBoot) {
        const owed = (st.wakeDue || {})[k] === "reboot" || acts.some((x) => x.key === k && x.done && x.done.wakeDue === k);
        lines.push(`seen: ${k} is up after a reboot, started by another hand; ${owed ? "a boot wake is owed here" : "no boot wake owed here (not known when the reboot was first seen); one would be owed had this restarter started it"}`);
      }
    } else if (sameBoot && old && old.pid && a.pid && old.pid !== a.pid) {
      const changed = !!account && !!old.account && !sameAccount(old.account, account);
      lines.push(`seen: ${k} is a new process, restarted by another hand ${changed ? "after the account changed" : "on the same account"}; last tick here: ${before}`);
    }
    if (!passed || acted.has(k)) continue;
    const r = (st.rows || {})[k] || {};
    const asked = a.moved || a.consent || a.login;
    let cond = null, why = null;
    if (account && r.account && r.account !== account) {
      const t = (st.tries || {})[k];
      if (!(t && t.to === account && t.n >= TRIES)) { cond = "its account differs"; why = asked ? "a question is on its screen" : state; }
    } else if (!a.rc && Number.isFinite(a.age) && a.age >= RC_GRACE_MS) {
      cond = "Remote Control is off";
      if (rcWant((inp.power && inp.power.rc) || null, k) === false) cond = null; // turned off in Settings: nothing held
      else if (!r.rc) why = "never linked here, so not this restarter's to bring back";
      else if (((st.rcTries || {})[k] || {}).n >= TRIES) cond = null;
      else why = asked ? "a question is on its screen" : state;
    }
    // A cut-off read while the agent is not ready: the plan logs and wakes only once it is, so until then say so here.
    const ev = (inp.turns || {})[a.sessionId];
    const hook = !!(ev && ev.event === "StopFailure" && ev.planLimit);
    const cutId = hook ? `${a.sessionId}|${ev.ts}` : a.notice ? `${a.sessionId}|screen|${a.pid}|${a.notice}` : null;
    if (cutId && state !== "ready" && !(st.woke || {})[cutId]) {
      seen.cut[k] = cutId;
      if (!(ps && ps.cut && ps.cut[k] === cutId)) lines.push(`seen: ${k}: cut off by the usage limit (${hook ? `the hook log; ${Number.isFinite(ev.resetsAt) ? "its reset time read" : "no reset time"}` : `the notice on screen: "${a.notice}"`}); held (${state})`);
    }
    if (!cond || why === "ready") continue;
    const id = `${cond}|${why}|${a.pid}`;
    seen.held[k] = id;
    if (!(ps && ps.held && ps.held[k] === id)) lines.push(`seen: ${k}: ${cond}; held (${why})`);
  }
  return { lines, seen };
}

// The latest turn event per session from the hook log's lines (oldest first): a cut-off followed by a new prompt or a
// finished turn is answered. → { sessionId: { event, ts, planLimit, transcript } }
const TURN_EVENTS = new Set(["UserPromptSubmit", "Stop", "StopFailure"]);
function turnEnds(lines) {
  const last = {};
  for (const l of lines || []) {
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    if (!e || !TURN_EVENTS.has(e.event) || typeof e.session_id !== "string") continue;
    last[e.session_id] = { event: e.event, ts: e.ts, planLimit: e.plan_limit === true, transcript: typeof e.transcript_path === "string" ? e.transcript_path : null, ...(e.event === "Stop" && e.signoff === "switch" ? { saidReady: true } : {}) };
  }
  return last;
}

// The launchd job's plist. label: appId(cfg, "restarter"); exec: the app's binary; script: src/bin/restarter.js.
// Signed out (the lanes watchdog's step 8, moved here): one tick's sign-in reading against the kept state → the state to
// keep (null = signed in: the file goes) and the alert, if any. signedIn null = no answer (Claude Code missing, a
// timeout): nothing changes, so a slow check never raises or clears an outage. "out" once, on the SIGNED_OUT_TICKS-th
// failing tick running; "back" once, on the first good tick after an "out". State: { since, count, alertedAt } (ISO),
// the watchdog's file shape (main/account-io.js signedOutFile reads both).
const SIGNED_OUT_TICKS = 2;
function signedOutPlan(prev, signedIn, nowMs) {
  const p = prev && typeof prev === "object" ? prev : null;
  if (signedIn === null || signedIn === undefined) return { state: p, alert: null };
  if (signedIn) return { state: null, alert: p && p.alertedAt ? "back" : null };
  const count = ((p && p.count) || 0) + 1;
  const state = { since: (p && p.since) || new Date(nowMs).toISOString(), count, alertedAt: (p && p.alertedAt) || null };
  if (count >= SIGNED_OUT_TICKS && !state.alertedAt) { state.alertedAt = new Date(nowMs).toISOString(); return { state, alert: "out" }; }
  return { state, alert: null };
}

// A boot still being handled: the relaunch pass not yet run, or a boot wake still owed, within FAST_BOOT_MS of the boot
// (st.boot = kern.boottime seconds). While true the bin ticks every FAST_TICK_MS inside one launchd run (bin ticks);
// after that, or with nothing owed, once a minute as ever. A hold (waiting for Switchboard) or a busy agent keeps a
// boot open for long: the cap keeps that from costing four reads of the Mac a minute all day.
const FAST_TICK_MS = 15000, FAST_BOOT_MS = 10 * 60 * 1000;
function bootBusy(st, now) {
  if (!st || !Number.isFinite(st.boot) || !(now - st.boot * 1000 < FAST_BOOT_MS)) return false;
  return !!st.bootDue || Object.values(st.wakeDue || {}).includes("reboot");
}

const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function plistXml({ label, exec, script, logFile }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array><string>${xml(exec)}</string><string>${xml(script)}</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>ELECTRON_RUN_AS_NODE</key><string>1</string></dict>
  <key>StartInterval</key><integer>60</integer>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${xml(logFile)}</string>
  <key>StandardErrorPath</key><string>${xml(logFile)}</string>
</dict>
</plist>
`;
}

module.exports = { plan, bootBusy, STARTING_KEEP_MS, FAST_TICK_MS, FAST_BOOT_MS, GAIN_HOLD_MS, SHELL_HOLD_MS, shadowSeen, applyDone, isOwnLine, ownLines, OWN_MIN, movedPick, menuOf, consentOf, consentPick, rcMenuOf, SWITCH_KEEP_MS, limitNotice, readPower, turnEnds, plistXml, sum, sameAccount, signedOutPlan, SIGNED_OUT_TICKS, WAKE, REASON, ROUND_LEAD_MS, ROUND_END_MS, PROFILE_RETRY_MS, GRACE_MS, LIMIT_GRACE_MS, TRIES, RC_GRACE_MS, BG_GRACE_MS, SHELL_RETRY_MS, NOTICE_AHEAD_MS };
