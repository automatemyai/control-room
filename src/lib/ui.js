"use strict";
// Small pure helpers behind the polish pass (SPEC "Polish"): the Dock badge count, the ⌘K switcher filter,
// sidebar order for ⌘1–⌘9, and which chat blocks are new since the last render. Shared with the renderer
// (a plain script there, so the block keeps names out of global scope).

{
// Agents in needs-you that are running: the Dock badge. Other states never count.
function badgeCount(agents) {
  return Object.values(agents || {}).filter((r) => r && r.status === "needs" && r.running !== false).length;
}
const badgeText = (n) => (n > 0 ? String(n) : "");

// Sidebar order: lanes first, then the desk (as the sidebar draws them).
function sidebarOrder(roster) {
  const list = roster || [];
  return [...list.filter((a) => !a.desk), ...list.filter((a) => a.desk)];
}

// The switcher's list for a query, best match first, ties in sidebar order.
// 0 letter or key equals it · 1 name starts with it · 2 a word starts with it · 3 name contains it ·
// 4 "letter name" contains it (e.g. "b plat"). Ranks 3–4 need two or more characters.
function filterAgents(roster, query) {
  const order = sidebarOrder(roster);
  const q = String(query || "").trim().toLowerCase();
  if (!q) return order;
  const rank = (a) => {
    const name = String(a.name || "").toLowerCase();
    if ((a.letter && a.letter.toLowerCase() === q) || String(a.key).toLowerCase() === q) return 0;
    if (name.startsWith(q)) return 1;
    if (name.split(/[\s&/-]+/).some((w) => w.startsWith(q))) return 2;
    if (q.length < 2) return -1; // one letter: letters and word starts only, not every name holding it
    if (name.includes(q)) return 3;
    if (`${a.letter || ""} ${name}`.trim().toLowerCase().includes(q)) return 4;
    return -1;
  };
  return order.map((a, i) => ({ a, i, r: rank(a) })).filter((x) => x.r >= 0)
    .sort((x, y) => x.r - y.r || x.i - y.i).map((x) => x.a);
}

// The letters in an agent's circle, on every screen: its own letter, else two from its name ("In" for Integrator, "LG" for
// a two-word name). Shown only: never matched, typed or kept as its letter, so it can never be taken for a lane's.
function agentMark(a) {
  if (a && a.letter) return String(a.letter);
  const w = String((a && (a.name || a.key)) || "?").match(/[\p{L}\p{N}]+/gu) || ["?"];
  if (w.length > 1) return (w[0][0] + w[1][0]).toUpperCase();
  return w[0][0].toUpperCase() + w[0].slice(1, 2).toLowerCase();
}

// A stable key per folded chat block. The user's messages key on their text (and how many times it came before),
// so a message shown early from the composer keeps its key when the transcript's copy replaces it.
function blockKeys(blocks) {
  const seen = new Map();
  return (blocks || []).map((b) => {
    const base = b.type === "user" ? "u:" + String(b.text || "").trim().slice(0, 160)
      : b.type === "live" ? "live" : b.id ? String(b.id) : b.type;
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return n ? base + "#" + n : base;
  });
}

// Keys to animate in: those not drawn last time. prev null (first draw of a pane, a reload) animates none.
function freshKeys(prev, keys) {
  const fresh = prev ? keys.filter((k) => !prev.has(k)) : [];
  return { fresh, seen: new Set(keys) };
}

// The chat log draws only the newest blocks: `shown` of `total` (a page more each time the user scrolls near the top).
// keep: the index of the block drawn first last time while the user reads scrolled up, or -1: a block added at the bottom
// then never drops one off the top under the user (ruled 2026-11-06 8:35 PM CST: the chat jumped as new lines came in).
// → { from: index of the first block drawn, more: older blocks left undrawn }.
const LOG_PAGE = 80;
function logWindow(total, shown = LOG_PAGE, keep = -1) {
  let from = Math.max(0, total - Math.max(shown, 1));
  if (Number.isInteger(keep) && keep >= 0 && keep < from) from = keep;
  return { from, more: from > 0 };
}

// Older blocks went in above what the user is reading: the scrollTop that keeps the same content in view
// (its distance from the bottom unchanged).
function anchorTop(oldHeight, oldTop, newHeight) {
  return Math.max(0, newHeight - (oldHeight - oldTop));
}

// A touch gesture's direction, decided once it has moved `slop` px: "x" (mostly sideways), "y", or null (not yet).
function gestureAxis(dx, dy, slop = 10) {
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (Math.max(ax, ay) < slop) return null;
  return ax > ay ? "x" : "y";
}

// A two-finger sideways swipe read off a trackpad's wheel events (the Mac file viewer, G2). Chromium gives no gesture
// phase, so: a swipe is the wheel stream since the last quiet gap (WHEEL_QUIET ms); it steps ONCE, when its mostly
// sideways travel passes WHEEL_SWIPE px, and its coasting tail is ignored. A fresh push during the tail (the speed
// jumps back up) starts the next swipe. Fingers moving left (deltaX > 0) is next, as Preview's.
const WHEEL_SWIPE = 60, WHEEL_QUIET = 220;
function wheelSwipe(st, dx, dy, now) {
  const ax = Math.abs(dx), fresh = !st || now - st.at > WHEEL_QUIET || (st.done && ax > 20 && ax > st.last * 2);
  const s = fresh ? { sum: 0, done: false, at: now, last: ax } : { ...st, at: now, last: ax };
  if (s.done) return { st: s, step: 0 };
  if (ax <= Math.abs(dy)) { s.sum = 0; return { st: s, step: 0 }; }
  s.sum += dx;
  if (Math.abs(s.sum) < WHEEL_SWIPE) return { st: s, step: 0 };
  s.done = true;
  return { st: s, step: s.sum > 0 ? 1 : -1 };
}

// The phone + sheet's Mode and Model rows (SPEC "Phone"): the mode's name, and the read-only model line.
function plusModeRows(mode, modelName, labels) {
  return { mode: (labels && labels[mode]) || "Mode", model: "Model: " + (modelName && modelName !== "Model" ? modelName : "not known yet") };
}

// The composer's mode switch, both doors (SPEC "Composer"; ruled 2026-11-05 8:48 PM CST: a pick closed the phone's sheet,
// so the user reopened it to see the change). Per lane: null (shows the lane's own mode), { want } while main presses
// Shift+Tab (shows "Switching…"), then { mode, at } once main has read that mode off the lane's footer: shown as current
// at once, until the lane's state says the same (or MODE_HOLD_MS passes). events: { type: "pick", from } (ignored while
// switching), { type: "done", r, now } (main's answer: r.mode is what the footer showed), { type: "state", mode, now }.
const MODE_HOLD_MS = 5000;
const nextMode = (cur) => (cur === "auto" ? "acceptEdits" : "auto");
function modeSwitch(sw, ev) {
  const e = ev || {};
  if (e.type === "pick") return sw && sw.want ? sw : { want: nextMode(e.from) };
  if (e.type === "done") return e.r && e.r.mode ? { mode: e.r.mode, at: e.now || 0 } : null;
  if (e.type === "state" && sw && sw.mode && (e.mode === sw.mode || (e.now || 0) - sw.at > MODE_HOLD_MS)) return null;
  return sw || null;
}
// → { mode, switching }: what the mode button (desktop) or the sheet's Mode row (phone) shows.
const modeShown = (sw, laneMode) => ({ mode: (sw && sw.mode) || laneMode || null, switching: !!(sw && sw.want) });

// The mode badge on every lane row, both doors (the owner, 2026-12-08: "make it visible which lanes stop to
// ask"). asks: the lane stops for his OK before some action; icon names a util.js ICON. A click flips it on the same path
// as the composer's Mode button (nextMode). No mode read yet → null (no badge, never a guess).
const ROW_MODES = {
  auto: { icon: "auto", asks: false, says: "works without stopping to ask" },
  bypassPermissions: { icon: "auto", asks: false, says: "never stops to ask" },
  acceptEdits: { icon: "edits", asks: true, says: "edits files on its own, stops to ask before commands" },
  default: { icon: "ask", asks: true, says: "stops to ask before edits and commands" },
  plan: { icon: "ask", asks: true, says: "plans only; changes nothing until you approve" },
};
function rowModeBadge(shown, labels) {
  const v = shown || {};
  if (v.switching) return { icon: "", asks: false, cls: "switching", tip: "Switching…", label: "Switching…" };
  const m = ROW_MODES[v.mode];
  if (!m) return null;
  const name = (labels && labels[v.mode]) || v.mode, to = (labels && labels[nextMode(v.mode)]) || nextMode(v.mode);
  return { icon: m.icon, asks: m.asks, cls: m.asks ? "asks" : "free", label: `${name}: ${m.says}.`, tip: `${name}: ${m.says}. Click to switch to ${to}.` }; // label: the phone's words, where the mark takes no tap
}

// The model picker, both doors (SPEC "Model switch"; ruled 2026-11-12). Main writes a request the lanes watchdog
// runs when the lane is idle (a restart with --model); the label then follows what the lane itself reports.
const MODEL_FIXED = "Switchable after Switchboard starts."; // snapshot modelSwitch false
// A family alias follows Claude Code's newest version ("Latest"); a version id stays put (SPEC § Proposals (m), his yes
// 2026-12-22). The alias rows come first: the sidebars and "Move N lanes to Opus" pick by alias.
const MODEL_PICKS = [
  { alias: "opus", label: "Opus", family: "opus" }, { alias: "fable", label: "Fable", family: "fable" }, { alias: "sonnet", label: "Sonnet", family: "sonnet" },
  { alias: "claude-opus-5-6", label: "Opus 5.6", family: "opus" }, { alias: "claude-opus-5-5", label: "Opus 5.5", family: "opus" },
  { alias: "claude-fable-5-2", label: "Fable 5.2", family: "fable" },
  { alias: "claude-sonnet-5-6", label: "Sonnet 5.6", family: "sonnet" }, { alias: "claude-sonnet-5-5", label: "Sonnet 5.5", family: "sonnet" },
];
const isFamilyPick = (m) => MODEL_PICKS.some((x) => x.alias === m && x.alias === x.family);
// A model id or display name ("claude-fable-5-1", "Opus 5.5") → its family ("fable"), or null.
const modelFamily = (m) => { const x = String(m || "").toLowerCase().match(/(opus|fable|sonnet|haiku)/); return x ? x[1] : null; };
// "claude-opus-5-5[1m]", "claude-opus-5-5-20260901", "Opus 5.5" → "opus-5-5"; a bare alias → "opus"; else null.
function modelBase(m) {
  const s = String(m || "").toLowerCase().replace(/\[1m\]$/, "");
  const x = s.match(/(opus|fable|sonnet|haiku)[- ](\d+)(?:[-.](\d{1,2}))?(?![\d])/);
  return x ? `${x[1]}-${x[2]}${x[3] ? "-" + x[3] : ""}` : modelFamily(s);
}
// Does the lane's model answer this pick? An alias: same family. A version: the same version.
const modelMatches = (want, laneModel) => (!want || !laneModel ? false : isFamilyPick(want) ? modelFamily(laneModel) === want : modelBase(want) === modelBase(laneModel));
const modelPickLabel = (alias) => (MODEL_PICKS.find((m) => m.alias === alias) || {}).label || alias || "";
// The menu's rows, both doors: the alias row is "Latest", each version under it; ✓ on the version the lane runs, or on
// Latest when no listed version matches. pin: the lane's locked id (settings "model") or null. → [{ alias, label, sub,
// cur, locked }], family order kept.
function modelMenuRows(laneModel, pin) {
  const fams = MODEL_PICKS.filter((m) => m.alias === m.family), rows = [];
  for (const f of fams) {
    const vers = MODEL_PICKS.filter((m) => m.family === f.family && m.alias !== m.family);
    const curVer = vers.find((v) => modelMatches(v.alias, laneModel));
    rows.push({ alias: f.alias, label: `${f.label} · Latest`, sub: false, cur: !curVer && modelFamily(laneModel) === f.family, locked: !!pin && modelBase(pin) === f.family });
    for (const v of vers) rows.push({ alias: v.alias, label: v.label, sub: true, cur: v === curVer, locked: !!pin && modelBase(pin) === modelBase(v.alias) });
  }
  return rows;
}
// A pick that differs from the lane's lock asks first (SPEC § Model switch › Locked lanes). → the lock's label or null.
const pickBreaksLock = (alias, pin) => (pin && modelBase(alias) !== modelBase(pin) ? (MODEL_PICKS.find((m) => modelBase(m.alias) === modelBase(pin)) || {}).label || pin : null);
// pick: main's { want, result? } for the lane (lib/modelpick.js settle). → { switching, want, label, error }.
function modelPickShown(pick, laneModel) {
  const want = pick && pick.want, label = modelPickLabel(want);
  if (!want) return { switching: false, want: null, label: "", error: null };
  if (pick.result && !pick.result.ok) return { switching: false, want, label, error: pick.result.error || "The switch failed." };
  if (pick.result && modelMatches(want, laneModel)) return { switching: false, want, label, error: null };
  return { switching: true, want, label, error: null };
}

// The composer's one button (SPEC "Composer"): Stop while the lane works and the box is empty, else Send.
const sendOrStop = ({ working, hasDraft } = {}) => (working && !hasDraft ? "stop" : "send");

// What a tap on Send does (ruled 2026-11-06 6:46 AM CST: the "Send anyway / Send when free" row is gone). A lane held
// by the flush, or one working, asks first: a small popover over the button, "Send now" or "Send when free" (the
// default, nearest the user's thumb). Free: it sends at once. Offline ("Send when back") and an open prompt ("Send after") keep
// their own one-tap holds. → "ask" | "send".
const sendChoice = ({ locked = false, working = false, prompt = false, offline = false } = {}) =>
  (offline || (prompt && !locked) ? "send" : locked ? "ask" : "send"); // a working lane takes it at once (Claude Code queues it mid-turn); only a flush hold asks (ruled 2026-11-06 7:47 AM CST)

// The chat log's pinned-to-bottom rule (ruled 2026-11-06 6:42-6:48 AM CST: the newest bubble stayed out of reach and
// a scroll snapped back). PIN_NEAR: within this many px of the end counts as at the end.
const PIN_NEAR = 40;
// After a scroll event: is the log pinned to its end? fromEnd: px left below the view; dy: scrollTop's change since the
// last event; own: the event is our own write (a rebuild, a follow); touching: the user's finger is on the log. The user's finger
// moving the view up unpins at once, even within PIN_NEAR (else the next streamed reply would yank it back down); any
// other position within PIN_NEAR of the end pins; a move up of more than 2 px unpins (a mouse wheel or a key); our own
// writes and moves down change nothing. A leap to the very top (top 0) of more than a whole view (view: the log's height) in
// ONE event is never the user's scroll: iOS resets the log while the chat is being left (phone trace 2026-11-25 7:09-7:45
// AM CST, 4 of 4: dy -952 to -7956 to top 0 just before "leave", so a chat left at the bottom reopened way up); it keeps
// what it was.
// handsOnly: a screen with touch alone (a phone); busy: the user's finger or fling is on the log. There a pinned log that
// moved up with neither was not moved by the user (ruled 2026-12-12 11:08 PM CST recording: a chat reopened at its end
// dropped by the pill's room a second later with no tap, and stayed there with the jump button up; phone trace "unpin
// dy=-64 fromEnd=64 own=0 touch=0"): it stays pinned and chat.js strayBack takes it back to its end.
function pinAfterScroll({ pinned = true, fromEnd = 0, dy = 0, own = false, touching = false, top = null, view = 0, handsOnly = false, busy = false } = {}) {
  if (!own && top === 0 && view > 0 && -dy > view) return !!pinned;
  if (handsOnly && pinned && !own && !busy && !touching && dy < 0) return true;
  if (!own && touching && dy < 0) return false;
  if (fromEnd < PIN_NEAR) return true;
  if (!own && dy < -2) return false;
  return !!pinned;
}
// New content or a resize: "end" (scroll to the newest), "later" (pinned, but the user's finger or a fling is moving the log:
// any write now would jump the view under the user's finger, so it waits until the scroll settles), or "keep" (the user is reading
// above: the user's place stays, the jump button counts what came in).
const followNew = ({ pinned = true, busy = false } = {}) => (!pinned ? "keep" : busy ? "later" : "end");
// A scrolled-up log never redraws mid-gesture (ruled 2026-11-12 4:51 PM CST: "the second that I scroll up … it needs
// to lock right there and not move no matter what"): the rebuild waits until the user's finger and any fling have stopped,
// then draws with the user's place held. The user's own tap (opening a step) draws at once.
// selecting: the user's mouse is down in the log or text is selected in it (ruled 2026-11-21 7:18 AM CST): any log, pinned
// or not, waits until the selection clears (CRHold, util.js), so a stream never drops what the user is selecting.
const deferDraw = ({ pinned = true, busy = false, mine = false, forceBottom = false, selecting = false } = {}) =>
  !mine && !forceBottom && (selecting || (!pinned && busy));
// A reset (a resync, a reconnect) while the user reads above: what the user is reading stays. The older items the reset no longer
// carries are kept in front of it (by seq, never doubled); a reset whose newest seq is below what is held (the Mac app
// restarted, numbering began again) replaces the list.
function keepOnReset(old, list) {
  const next = (list || []).slice();
  if (!Array.isArray(old) || !old.length) return next;
  const seqs = next.map((it) => it && it.seq).filter(Number.isFinite);
  const oldTop = old.reduce((m, it) => Math.max(m, Number.isFinite(it && it.seq) ? it.seq : -Infinity), -Infinity);
  if (!seqs.length) return next.length ? next : old.slice();
  if (Math.max(...seqs) < oldTop) return next;
  const first = Math.min(...seqs);
  return [...old.filter((it) => Number.isFinite(it && it.seq) && it.seq < first), ...next];
}
// The jump button: only while the user is away from the end.
const showJump = ({ pinned = true, fromEnd = 0 } = {}) => !pinned && fromEnd >= PIN_NEAR;
// The phone pill's count beside the arrow: how many came in below, the number alone (ruled 2026-11-13 4:37 PM CST:
// it floats over the user's text, so it stays small).
// The + menu's Attach row, one definition for every door (picker.js plusRoot; the mail sidebar draws it too).
const PLUS_ATTACH = { attr: "data-pm-attach", label: "Attach files", hint: "Images, PDFs, anything", more: false,
  icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.4 11.1-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8"/></svg>' };
// Its Screenshots and Prompts rows, the same way (the mail sidebar draws these too, ruled 2026-12-01 9:18 AM CST).
const PLUS_SHOTS = { attr: 'data-ps-open="shots"', label: "Screenshots", hint: "Attach a recent one", more: true,
  icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="m20.5 15.5-4.5-4.5-8 8"/></svg>' };
const PLUS_PROMPTS = { attr: 'data-ps-open="prompts"', label: "Prompts", hint: "Saved messages", more: true,
  icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 11 15-6v14L3 13z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/><path d="M21 9v6"/></svg>' };

const jumpLabel = (n) => (n > 99 ? "99+" : String(n));

// How far into its loop a looping animation of period ms is at time now (the shared clock every spinner's negative
// animation-delay comes from, so a redrawn spinner carries on from where the old one was).
const phaseMs = (now, ms) => (ms > 0 ? ((Math.floor(now) % ms) + ms) % ms : 0);

// The team's own word for one agent and for several: config groupNames { one, many } (unset = agent / agents); a = with its article.
const agentWords = (g) => { const one = (g && g.one) || "agent"; return { one, many: (g && g.many) || "agents", a: (/^[aeiou]/i.test(one) ? "an " : "a ") + one }; };

// The stage with no chat open. No agents at all (a new Mac, an empty roster): say how they arrive, never "click one".
const emptyStage = (count, g) => (count > 0 ? "⌘-click to open side by side."
  : `No ${agentWords(g).many} yet. Ask your keeper to add them.`);

// An open chat with nothing to show. An agent that is not running has no next turn to wait for: say so, and where
// nothing on this Mac restarts one (restarts false: no watchdogDir) say how it starts.
const emptyChat = (o, g) => {
  if (o && o.transcript) return "No messages in the recent part of this chat yet.";
  if (!o || o.running) return "This chat appears after the agent's next turn.";
  const w = agentWords(g);
  return o.restarts ? `This ${w.one} isn't running. Its chat appears once it starts.`
    : `This ${w.one} isn't running. Ask your keeper to start it.`;
};

// A send main refused because the agent is not running (actions.js check): the composer names the agent and says the
// draft was kept, never main's bare "That agent is not running.". Any other refusal passes through.
const NOT_RUNNING = "That agent is not running.";
// Both draw in red under the message's own bubble (his 12-09: failures on the thing that failed), so neither says "message".
const heldRefusal = (error, name) => (error === NOT_RUNNING ? `Not sent yet: ${name || "this agent"} isn't running. Still waiting.`
  : /^Not sent\b/.test(error || "") ? error : "Not sent yet: " + error);
// A held message's refusal that must not retry by itself: its send stopped partway ("Not sent…") or left text in the box
// (clearable). It turns into a failed bubble with Retry and Dismiss (and Clear its box); a busy lock or a stopped agent
// stays held and goes by itself.
const heldStops = (error, clearable) => !!clearable || /^Not sent\b/.test(error || "");
const sendRefusal = (error, name) => (error === NOT_RUNNING ? `Not sent: ${name || "this agent"} isn't running.` : /^Not sent\b/.test(error || "") ? error : "Not sent: " + (error || "no answer."));

// One attached file in a composer's tray, the same in the Mac chats and the mail sidebar (his 12-08: "behave
// identically"). A file still on its way shows at once, its picture dimmed under a spinner (a non-picture: a spinner and
// "Adding <name>…"), so a paste or drop never looks ignored (his 12-04). x = the caller's remove button; doc = its icon.
function attChip(f, x, doc, esc) {
  const up = f.uploading ? `<span class="att-up" role="status" aria-label="Adding ${esc(f.name)}"><span class="spin"></span></span>` : "";
  const tip = f.uploading ? "Adding…" : (f.path || f.name);
  return f.src ? `<span class="att${f.uploading ? " uploading" : ""}"><img src="${f.src}" alt="${esc(f.name)}" title="${esc(tip)}">${up}${x}</span>`
    : `<span class="att file${f.uploading ? " uploading" : ""}" title="${esc(tip)}">${f.uploading ? '<span class="spin"></span>' : doc}<span class="att-name">${esc(f.uploading ? `Adding ${f.name}…` : f.name)}</span>${x}</span>`;
}

// What the text box's attachment row does with each chip when its list changed (compose.js drawChips): "keep" one whose
// markup is the same, "state" one that holds the same picture and only its uploading mark changed (its <img> stays: a
// remade <img> decodes the picture again, and on the phone a remade row moved the chat), "swap" any other, "add" a
// new last one. was, now: [{ html, src }], one per file, in order.
function attPlan(was, now) {
  return now.map((n, i) => { const w = was[i]; return !w ? "add" : w.html === n.html ? "keep" : n.src && w.src === n.src ? "state" : "swap"; });
}

// One layout for every run strip atop the agents (the flush tracker and each workflow run; SPEC "Run strips"): line one
// is the name with its place at the right ("Step 3 of 8"; "Needs you" takes that slot and the place moves down), line
// two the step's own words, then one solid bar the full width whatever the step count. A run of equal steps is one
// slice, as wide as its count.
// o: { name, pos, line, needs, stale, segs (a letter a step: d done, s skipped, c current, b blocked, t to do),
//      tip (tooltip), tag ("div" | "button"), cls, attrs, tail (markup after the place: the phone's chevron),
//      nowAttr (the breathing slice's phase attribute) }.
function runBar(segs, nowAttr = "", extra = "") {
  const runs = String(segs || "").replace(/[^dsctb]/g, "").match(/(.)\1*/g) || [];
  if (!runs.length) return "";
  return `<span class="rs-bar" aria-hidden="true">${runs.map((r) => `<i class="rs-seg rs-${r[0]}" style="flex-grow:${r.length}">${r[0] === "c" ? `<b${nowAttr}></b>` : ""}</i>`).join("")}${extra}</span>`;
}
// How long, in a strip's few characters: "<1m", "12m", "1h 48m", "2h", "1d 3h", "4d". "" when not a time that has passed.
function runAgo(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return "";
  const m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (m < 1) return "<1m";
  if (h < 1) return `${m}m`;
  if (d < 1) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}
// o.wait: how long it has waited on the user ("47m"), beside "Needs you". o.stepFor / o.total: the caption under the bar,
// "12m on this step" left and "1h 48m total" right (ruled 2026-12-15, mockup addons/workflows/mockups/strip-times-*.html
// option E); either alone keeps its side; neither, or a stale strip: no caption, and the strip is one line shorter.
function runStrip(o, esc) {
  const tag = o.tag === "button" ? "button" : "div";
  const foot = !o.stale && (o.stepFor || o.total) ? `<span class="rs-foot"><span>${o.stepFor ? esc(o.stepFor) + " on this step" : ""}</span><span>${o.total ? esc(o.total) + " total" : ""}</span></span>` : "";
  const side = o.needs ? `<span class="rs-needs">Needs you${o.wait ? " · " + esc(o.wait) : ""}</span>` : o.pos ? `<span class="rs-pos">${esc(o.pos)}</span>` : "";
  const line = [o.needs ? o.pos : "", o.line].filter(Boolean).join(" · ");
  return `<${tag}${tag === "button" ? ` type="button"` : ""} class="rstrip${o.cls ? " " + o.cls : ""}${o.stale ? " stale" : ""}${o.needs ? " needs" : ""}"${o.tip ? ` title="${esc(o.tip)}"` : ""}${o.attrs || ""}>` +
    `<span class="rs-head"><span class="rs-name">${esc(o.name)}</span>${side}${o.tail || ""}</span>` +
    (line ? `<span class="rs-line">${esc(line)}</span>` : "") + (o.stale ? "" : runBar(o.segs, o.nowAttr)) + foot + `</${tag}>`;
}

const api = { mark: agentMark, runBar, runAgo, runStrip, attChip, attPlan, phaseMs, badgeCount, badgeText, sidebarOrder, filterAgents, blockKeys, freshKeys, LOG_PAGE, logWindow, anchorTop, gestureAxis, wheelSwipe, plusModeRows, sendOrStop,
  sendChoice, PIN_NEAR, pinAfterScroll, followNew, showJump, jumpLabel, deferDraw, keepOnReset,
  nextMode, modeSwitch, modeShown, rowModeBadge, MODE_HOLD_MS, MODEL_PICKS, MODEL_FIXED, modelFamily, modelBase, modelMatches, modelPickLabel, modelMenuRows, pickBreaksLock, isFamilyPick, modelPickShown, PLUS_ATTACH, PLUS_SHOTS, PLUS_PROMPTS, agentWords, emptyStage, emptyChat, NOT_RUNNING, sendRefusal, heldRefusal, heldStops };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRUi = api;
}
