"use strict";
// The phone's connection to the Mac (SPEC "Phone · When the Mac goes away"). Pure: the state, what a probe's outcome
// means, the retry backoff, and the words each state shows; plus a small retry loop with injected timers. Loaded by the
// phone page (shim.js, reconnect.js), the offline screen (offline.js, from the service worker's cache) and node tests.
//
// Modes: "online" · "offline" (a probe failed: reason "net" = the Mac can't be reached, which also covers Tailscale
// off on the phone; "app" = the Mac answered through Tailscale but Control Room did not (a 502/503/504); "phone" = the
// phone itself has no network) · "restarting" (an update relaunch the phone asked for; update.js shows its own veil) ·
// "signedout" (the server answered 401: the Face ID sheet, never the offline banner).

{ // block scope: the renderer loads several lib files as plain scripts in one global scope
const BASE_MS = 2000, MAX_MS = 30000, WHY_AFTER_MS = 2 * 60 * 1000, BACK_MS = 2000;
// A tailnet blip (cellular, DERP → direct) fails a probe or two and is back within seconds: the page shows nothing until
// it has been unreachable this long (ruled 2026-11-10 12:14 PM CST, the banner flapping). Send still holds at once.
const GRACE_MS = 15000;
// The longest one probe (a snapshot, the stream, each open chat's newest page) may take before it counts as a miss.
const PROBE_MAX_MS = 20000;
const GATEWAY = new Set([502, 503, 504]); // Tailscale's answer while nothing listens on the Mac's port

// 2 s, 4 s, 8 s, 16 s, then 30 s for every later try.
// The live stream dropping while every probe answers (the Mac cuts a phone too far behind, a proxy closes the stream)
// looped probe → full resync → reopen → drop with no pause. A stream that dies within STREAM_MIN_MS of opening counts
// as a quick drop; the first drop resyncs at once, each quick drop after it waits longer (to MAX_MS); a stream that
// lived STREAM_MIN_MS resets the count.
const STREAM_MIN_MS = 10000;
function streamRetry(quickDrops, openedAt, at) {
  const quick = openedAt != null && at - openedAt < STREAM_MIN_MS;
  const n = quick ? quickDrops + 1 : 0;
  return { quickDrops: n, wait: n <= 1 ? 0 : Math.min(MAX_MS, 1000 * 2 ** Math.min(10, n - 2)) };
}

function backoff(attempt) { return Math.min(MAX_MS, BASE_MS * 2 ** Math.max(0, Math.min(10, attempt | 0))); }

// One probe's outcome → "ok" | "signedout" | "app" | "net" | "phone". threw: fetch rejected or timed out.
// Any other HTTP answer (200, 403, 500…) means Control Room itself answered.
function classify({ status = 0, threw = false, phoneOnline = true } = {}) {
  if (threw || !status) return phoneOnline === false ? "phone" : "net";
  if (status === 401) return "signedout";
  if (GATEWAY.has(status)) return "app";
  return "ok";
}

function initial(lastSeen = null) { return { mode: "online", reason: null, since: null, lastSeen, attempt: 0, back: false }; }

// ev: { type: "ok" } | { type: "fail", reason } | { type: "signedout" } | { type: "signedin" } | { type: "restart", on }
function step(s, ev, now) {
  const t = ev && ev.type;
  if (t === "ok" || t === "signedin") {
    if (s.mode === "restarting" && t === "ok") return { ...s, lastSeen: now }; // the relaunch wait decides (update.js)
    return { mode: "online", reason: null, since: null, lastSeen: now, attempt: 0, back: shown(s, now) };
  }
  if (t === "signedout") return { ...s, mode: "signedout", reason: null, since: null, attempt: 0, back: false };
  if (t === "restart") {
    if (ev.on) return { ...s, mode: "restarting", reason: null, since: null, attempt: 0, back: false };
    return s.mode === "restarting" ? { ...s, mode: "online", back: false } : s;
  }
  if (t === "fail") {
    if (s.mode === "restarting" || s.mode === "signedout") return s; // their own screens say what is going on
    const reason = ["net", "app", "phone"].includes(ev.reason) ? ev.reason : "net";
    const again = s.mode === "offline";
    return { ...s, mode: "offline", reason, since: again ? s.since : now, attempt: again ? s.attempt + 1 : 0, back: false };
  }
  return s;
}

const delay = (s) => backoff(s.attempt);
const offline = (s) => s.mode === "offline";
// Offline long enough to show it (the banner, the dimmed rows, "Back" after); inside the grace the page looks online.
function shown(s, now) { return s.mode === "offline" && now - (s.since ?? now) >= GRACE_MS; }

// "6:10 PM" on the Mac's clock (lib/central.js: whatever the phone's zone); "Nov 4, 6:10 PM" when not today.
function connAsOf(ms, now = Date.now()) {
  if (typeof ms !== "number" || !isFinite(ms)) return "";
  const z = { timeZone: ((typeof module !== "undefined" && module.exports ? require("./central.js") : globalThis.CRCentral) || {}).TZ };
  const day = (x) => new Intl.DateTimeFormat("en-US", { ...z, year: "numeric", month: "numeric", day: "numeric" }).format(x);
  const time = new Intl.DateTimeFormat("en-US", { ...z, hour: "numeric", minute: "2-digit" }).format(ms);
  if (day(ms) === day(now)) return time;
  return new Intl.DateTimeFormat("en-US", { ...z, month: "short", day: "numeric" }).format(ms) + ", " + time;
}

// The words, per reason (ruled 2026-11-05 6:10 PM CST: "Can't reach your Mac", never "Mac is off", when the phone
// cannot tell an asleep Mac from Tailscale being off here).
const WORDS = {
  net: { title: "Can't reach your Mac", banner: "Can't reach your Mac", tip: "Is the Mac awake, and this phone on Tailscale?" },
  app: { title: "Control Room isn't open", banner: "Control Room isn't answering", tip: "Is Control Room open on the Mac?" },
  phone: { title: "This phone is offline", banner: "This phone is offline", tip: "Check Wi-Fi or cellular on this phone." },
};
const words = (reason) => WORDS[reason] || WORDS.net;

// What the page shows for a state at a time: the slim banner (mid-use) and whether it offers "Why?".
function bannerOf(s, now) {
  if (s.mode === "offline") return !shown(s, now) ? null : { text: words(s.reason).banner + " · reconnecting…", why: now - (s.since ?? now) >= WHY_AFTER_MS, tone: "off" };
  if (s.mode === "online" && s.back) return { text: "Back", why: false, tone: "back" };
  return null;
}

// A retry loop: probe() → a classify() outcome. kick() probes at once (a reconnect hint, the user's Try now); a failure
// schedules the next try by backoff; "ok" and "signedout" stop the loop until the next kick. onChange(state) after each.
function createLoop({ probe, onChange = () => {}, timers = globalThis, now = () => Date.now(), state = initial() }) {
  let s = state, timer = null, busy = false, again = false, nextAt = null, stopped = false;
  const set = (n) => { s = n; onChange(s); };
  function clear() { if (timer) timers.clearTimeout(timer); timer = null; nextAt = null; }
  async function run() {
    clear();
    if (busy) { again = true; return; }
    busy = true;
    // A probe that never settles (iOS froze its fetch in the background, a stalled body or chat read) counts as
    // unreachable after PROBE_MAX_MS: else busy stays set, every later kick only marks "again", and the banner
    // never leaves while calls answer (ruled 4:48 PM CST 2026-11-11).
    let out, cap = null;
    const capped = new Promise((r) => { cap = timers.setTimeout(() => r("net"), PROBE_MAX_MS); });
    try { out = await Promise.race([probe(), capped]); } catch { out = "net"; }
    timers.clearTimeout(cap);
    busy = false;
    if (out === "ok") set(step(s, { type: "ok" }, now()));
    else if (out === "signedout") set(step(s, { type: "signedout" }, now()));
    else {
      set(step(s, { type: "fail", reason: out }, now()));
      // stop() during an in-flight probe must hold: no re-arm after it.
      if (!stopped) { const ms = delay(s); nextAt = now() + ms; timer = timers.setTimeout(run, ms); }
    }
    if (again && !stopped) { again = false; run(); }
  }
  return {
    kick: () => { stopped = false; return run(); },
    // A plain event (the stream opened, a call answered, the relaunch began…) without probing.
    note: (ev) => { if (ev.type === "ok" || ev.type === "signedout" || ev.type === "signedin") clear(); set(step(s, ev, now())); },
    stop: () => { stopped = true; again = false; clear(); },
    state: () => s,
    nextAt: () => nextAt,
  };
}

const GATEWAY_STATUS = [...GATEWAY];
const api = { GATEWAY_STATUS, backoff, streamRetry, STREAM_MIN_MS, classify, initial, step, delay, offline, shown, asOf: connAsOf, words, bannerOf, createLoop, MAX_MS, WHY_AFTER_MS, BACK_MS, GRACE_MS, PROBE_MAX_MS };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRConn = api;
}
