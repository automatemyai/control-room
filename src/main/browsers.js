"use strict";
// Browser live view, main's side (SPEC "Browser live view"): which lane, robot or agent holds a Chrome login (the
// registry the project's live-view.ts writes, <browsersDir>/<pid>-<login>.json (config browsersDir); docs/crawler-standard.md § Live
// view) and, only while someone is looking, a ~2 fps view of its page.
// - Registry: read every 2 s and on any change in the folder. An entry shows while its pid is alive; its view only
//   while the port in <profileDir>/DevToolsActivePort answers /json/version on 127.0.0.1 (else "No live view for this
//   browser"). A dead-pid entry is deleted; besides control/ (Take control) nothing else in that folder is
//   written, and a malformed entry is left alone.
// - Watching: a page asks frame(id, viewer, size, target, since) about every 500 ms; each ask renews that viewer's
//   lease. A screencast runs only while a lease is fresh (LEASE_MS); the last one gone → Page.stopScreencast and the
//   socket closes, within 2 s. While watching, the entry is re-read every 500 ms and on fs.watch: viewOff → stop at
//   once, the frame dropped ("View off"); entry gone or pid dead → "Browser closed".
// - 🚨 Frames live in memory only (this object), never a file, log or the store; a page gets the host of a tab,
//   never its URL or text. All Chrome traffic goes through cdp.js's allowlist.
// - Waiting on you: input(id, viewer, target, ev) forwards one click, scroll, text or key, and only when the viewer's
//   enlarged view of that tab is live and the entry, re-read from disk at that moment, is on and says waitingSince,
//   or that viewer took control of it.
// - Take control: control(id, viewer, target, on) lets the user drive any live browser from the user's enlarged view. While the user
//   holds it, <browsersDir>/control/<id> exists and is rewritten every CONTROL_TOUCH_MS while the user's large lease is
//   fresh (the crawler's live-view.ts heHasControl reads its mtime and pauses between steps); it is deleted when the user
//   presses Done, closes the view, the lease runs out, or the browser goes off or away. The agent acks its pause
//   (ack/<id>); frame() says "pausing" until it does and "unsure" after UNSURE_MS without one.
// - Needs you: an agent's askHim writes needs/<id>.json {since, reason}; it counts as waiting (with its reason) on an
//   entry that is on. done(id, viewer, target) answers it (done/<id>) or ends the user's control. browser-control.js owns the
//   marks.

const fs = require("fs");
const path = require("path");
const B = require("../lib/browsers");
const cdp = require("./cdp");
const { controlFiles } = require("./browser-control");
const U = require("../lib/unlisted");
const { execFile } = require("child_process");

// Every process, for the unlisted-Chrome list (lib/unlisted.js). Read only; never a signal or a port.
function psText() {
  return new Promise((res) => execFile("/bin/ps", ["-axo", "pid=,ppid=,rss=,etime=,command="], { timeout: 5000, maxBuffer: 8 << 20 },
    (err, out) => res(err ? null : String(out))));
}

const SCAN_MS = 2000, TICK_MS = 500, LEASE_MS = 1500, ACK_MS = 500, RETRY_MS = 2000;
const CONTROL_TOUCH_MS = 2000, ACK_FRESH_MS = 3000, UNSURE_MS = 5000;
const UNLISTED_MS = 10000;
// Chrome drops screencast frames while two wait on our held ack, so the last one delivered after a burst (the user's click,
// a scroll, a page load) can be older than the page (measured 2026-11-13: stale after 40 paints and after a scroll).
// SETTLE_MS after the last frame's ack the screencast is restarted, which always sends the page as it is now.
// An agent's full-page screenshot stretches the page for a moment and leaks one very tall frame (measured: 1400×6300
// on a 1400×1000 page): such a frame is held back, up to ODD_MAX in a row, and a fresh one asked for after ODD_MS.
const SETTLE_MS = 350, ODD_MS = 300, ODD_MAX = 3;
const MAX_SESSIONS = 6, MAX_ENTRY = 64 << 10, MAX_FRAME = 8 << 20;
// ~2 fps either way (the ack is held ACK_MS); the enlarged view is sharper.
const SIZES = {
  // Agents' headless browsers are 1600×1200: a 1000-high cap shrank the enlarged picture to 1333 wide and its text went
  // soft (ruled 2026-11-13 3:28 PM CST, "PIP is blurring"). Large now takes that page pixel for pixel.
  thumb: { format: "jpeg", quality: 80, maxWidth: 640, maxHeight: 640, everyNthFrame: 1 },
  large: { format: "jpeg", quality: 85, maxWidth: 1600, maxHeight: 1600, everyNthFrame: 1 },
};
// A very tall page keeps its width (lib castSize); its whole picture stays under this many pixels, well inside MAX_FRAME.
const TALL_PIXELS = { thumb: 4e6, large: 16e6 };

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return !!(e && e.code === "EPERM"); }
}

// deps: { dir (the config's browsersDir: absolute), keys (the app's agent keys), alive?(pid), onHand?({ chat, login }, "took" | "done"), getJson?, openPage?, socket?(url) (tests), onChange?, now?,
//         scanMs?, tickMs?, leaseMs?, ackMs?, nameOf?(login) (a login's display name, stamped on each view entry as `name`:
//         main's comes from the config's loginWords / loginTrim), robotPrefix? (config robots.prefix: a `robot` entry must
//         start with it; unset = any launchd label), onVisible?({ live, headed }) (every ps read: lib/visiblenote.js) }
function createBrowsers(d = {}) {
  if (!d.dir) throw new Error("createBrowsers: no dir");
  const dir = d.dir, keys = d.keys || [], robotPrefix = d.robotPrefix || "";
  const alive = d.alive || pidAlive, now = d.now || Date.now;
  const getJson = d.getJson || cdp.getJson, openPage = d.openPage || cdp.openPage;
  const leaseMs = d.leaseMs ?? LEASE_MS, ackMs = d.ackMs ?? ACK_MS, settleMs = d.settleMs ?? SETTLE_MS, oddMs = d.oddMs ?? ODD_MS;
  let frameSeq = 0;             // one count for every stream: a restarted stream's first frame is newer than any a page holds
  const onChange = d.onChange || (() => {});
  const nameOf = d.nameOf || ((login) => require("../lib/activity").shortLogin(login));
  const onHand = d.onHand || (() => {}); // ({ chat, login }, "took" | "done"): the user's Take control / Done, for the lane's chat
  let entries = new Map();      // id -> { ...entry, chatKey, port (null: no live view), targets }
  const sessions = new Map();   // `${id}|${target}` -> session
  let scanning = null, timers = [], watcher = null, lastView = "[]";
  const ps = d.ps || psText;
  let unlisted = [], unlistedAt = -Infinity; // Chromes no entry covers (SPEC "Unlisted Chrome"): listed, never viewed
  const controls = new Map();   // id -> { viewer, touched } while the user has control (SPEC "Take control")
  const controlFile = controlFiles(dir);

  const changed = () => { const v = JSON.stringify([view(), unlistedView()]); if (v !== lastView) { lastView = v; onChange(); } };

  async function readEntry(id) {
    if (!B.validId(id)) return { gone: true, entry: null };
    const name = `${id}.json`, full = path.join(dir, name);
    try {
      const st = await fs.promises.lstat(full);
      if (!st.isFile() || st.size > MAX_ENTRY) return { gone: false, entry: null };
      return { gone: false, entry: B.parseEntry(await fs.promises.readFile(full, "utf8"), name, robotPrefix), full };
    } catch (e) { return { gone: !!(e && e.code === "ENOENT"), entry: null }; }
  }

  async function portOf(e) {
    try {
      const fh = await fs.promises.open(path.join(e.profileDir, "DevToolsActivePort"), "r");
      try { const { buffer, bytesRead } = await fh.read(Buffer.alloc(256), 0, 256, 0); return cdp.activePort(buffer.toString("utf8", 0, bytesRead)); }
      finally { await fh.close(); }
    } catch { return { port: null, browserPath: null }; }
  }

  // The disk's word now, synchronously (no await between it and a frame or a key going out): "gone" (no entry, or its
  // pid is dead), "off" (its viewOff, or ANY entry on the same profile says viewOff: a stale entry never outranks a
  // fresh one), else null. diskNow also hands back the entry it read.
  const offNow = (id) => diskNow(id).word;
  function diskNow(id) {
    let e = null;
    try {
      const full = path.join(dir, `${id}.json`), st = fs.lstatSync(full);
      if (st.isFile() && st.size <= MAX_ENTRY) e = B.parseEntry(fs.readFileSync(full, "utf8"), `${id}.json`, robotPrefix);
    } catch { e = null; }
    return { word: wordOf(id, e), e };
  }
  function wordOf(id, e) {
    if (!e || !alive(e.pid)) return "gone";
    if (e.viewOff) return "off";
    let names = [];
    try { names = fs.readdirSync(dir).filter((n) => B.FILE_RE.test(n) && n !== `${id}.json`); } catch { names = []; }
    for (const n of names) {
      let o = null;
      try { const full = path.join(dir, n), st = fs.lstatSync(full); if (st.isFile() && st.size <= MAX_ENTRY) o = B.parseEntry(fs.readFileSync(full, "utf8"), n, robotPrefix); } catch { o = null; }
      if (o && o.viewOff && o.profileDir === e.profileDir && alive(o.pid)) return "off";
    }
    return null;
  }

  // Stops every stream of id and records what the disk said; true when anything moved.
  function settle(id, word) {
    for (const s of [...sessions.values()]) if (s.id === id) stopSession(s);
    const b = entries.get(id);
    if (word === "gone") { if (!b) return false; entries.delete(id); return true; }
    if (b && !b.viewOff) { entries.set(id, { ...b, viewOff: true, targets: [] }); return true; }
    return false;
  }

  // One entry checked: null unless its pid lives (a dead pid's file is removed). port null: no DevToolsActivePort, it
  // does not answer, or the browser answering is not the one that wrote the file (line 2 vs /json/version), so there
  // is no live view. The tab list is read only while the view is on.
  async function check(name) {
    const { entry: e, full } = await readEntry(name.slice(0, -5));
    if (!e) return null;
    if (!alive(e.pid)) { try { await fs.promises.unlink(full); } catch { /* already gone */ } return null; }
    // entry.port first (a pinned launch: no DevToolsActivePort, so no line-2 check; scanNow refuses a port two live
    // entries claim); else DevToolsActivePort, whose line 2 must name the browser answering.
    let port, pinned = false;
    if (e.port) {
      port = e.port; pinned = true;
      const v = await getJson(port, "/json/version");
      if (!v || typeof v !== "object") port = null;
    } else {
      const ap = await portOf(e);
      port = ap.port;
      if (port && !cdp.sameBrowser(await getJson(port, "/json/version"), ap.browserPath)) port = null;
    }
    const targets = port && !e.viewOff ? B.pageTargets(await getJson(port, "/json/list")) : [];
    const ask = !e.viewOff ? controlFile.needs(e.id) : null;
    return { ...e, chatKey: B.chatKeyOf(e, keys), claimed: e.port, port, pinned, targets, ask };
  }

  async function scanNow() {
    let names = [];
    try { names = (await fs.promises.readdir(dir)).filter((n) => B.FILE_RE.test(n)); } catch { names = []; }
    const next = new Map();
    for (const n of names.sort()) { const b = await check(n); if (b) next.set(b.id, b); }
    // One browser, one tile: live entries on the SAME profile and the same port (a hold process and the run that took
    // its Chrome over) are one browser; the newest startedAt owns it (a tie: the later file name), the rest are
    // hidden after the viewOff pass below has read them.
    const hidden = new Map(), owner = new Map(); // hidden id -> the key whose owner hides it
    for (const b of next.values()) {
      const p = b.port || b.claimed;
      if (!p) continue;
      const k = `${b.profileDir}\n${p}`, o = owner.get(k);
      if (!o) { owner.set(k, b); continue; }
      const newer = (b.startedAt ?? -Infinity) >= (o.startedAt ?? -Infinity);
      hidden.set(newer ? o.id : b.id, k);
      if (newer) owner.set(k, b);
    }
    // A port two live entries claim (pinned or read) belongs to neither: no live view for either.
    const byPort = new Map();
    for (const b of next.values()) if (!hidden.has(b.id)) for (const p of new Set([b.port, b.claimed].filter(Boolean))) byPort.set(p, (byPort.get(p) || 0) + 1);
    for (const b of next.values()) if (b.port && byPort.get(b.port) > 1) next.set(b.id, { ...b, port: null, targets: [] });
    // A slow scan never writes back a stale "on": any entry viewOff makes its whole profile off, and each "on" is
    // re-read from disk now, at commit (a flip during the scan wins).
    const offProfiles = new Set([...next.values()].filter((b) => b.viewOff).map((b) => b.profileDir));
    for (const b of next.values()) {
      if (b.viewOff) continue;
      const word = offProfiles.has(b.profileDir) ? "off" : offNow(b.id);
      if (word === "gone") next.delete(b.id);
      else if (word === "off") next.set(b.id, { ...b, viewOff: true, targets: [] });
    }
    // Hidden only while its owner still shows (an owner gone at commit leaves the other one up).
    for (const [id, k] of hidden) if (next.has(owner.get(k).id)) next.delete(id);
    entries = next;
    if (now() - unlistedAt >= (d.unlistedMs ?? UNLISTED_MS)) {
      unlistedAt = now();
      const text = await ps();
      // Covered: every live entry (a hidden twin shares its owner's profile, so the owner covers it).
      if (text !== null) unlisted = U.unlistedChromes(text, [...entries.values()]);
      // The visible-window note (lib/visiblenote.js): every live entry and which of them run a visible window.
      if (text !== null && d.onVisible) {
        const live = [...entries.values()];
        try { d.onVisible({ live: live.map((b) => ({ id: b.id, chat: b.chatKey || null, name: nameOf(b.login), window: b.window || null })), headed: U.headedIds(text, live) }); }
        catch (e) { console.error("browsers: visible note:", e && e.message); }
      }
    }
    for (const s of [...sessions.values()]) {
      const b = entries.get(s.id);
      if (!b || b.viewOff || !b.port || b.port !== s.port) stopSession(s);
    }
    watchDir();
    changed();
  }
  // One scan at a time; an ask during one gets a fresh scan right after it (a change seen mid-scan is never lost).
  let queued = null;
  function scan() {
    if (!scanning) { scanning = scanNow().catch((e) => console.error("browsers:", e && e.name)).finally(() => { scanning = null; }); return scanning; }
    if (!queued) queued = scanning.then(() => { queued = null; return scan(); });
    return queued;
  }

  // ---------- watching ----------

  function stopSession(s) {
    sessions.delete(s.key);
    clearTimeout(s.ackTimer); clearTimeout(s.settleTimer);
    s.frame = null; s.stopped = true;
    if (s.conn) { try { s.conn.send("Page.stopScreencast"); } catch { /* closed */ } s.conn.close(); s.conn = null; }
  }

  // The screencast's box for this stream's size and the page's shape; s.cast remembers the one in use.
  const castFor = (s) => B.castSize(SIZES[s.size], s.meta, TALL_PIXELS[s.size]);
  const castKey = (p) => `${p.maxWidth}x${p.maxHeight}`;
  function startCast(s) { const p = castFor(s); s.cast = castKey(p); s.conn.send("Page.startScreencast", p); }

  const wantSize = (s) => ([...s.leases.values()].some((l) => l.size === "large") ? "large" : "thumb");

  async function stream(s) {
    if (s.stopped) return;
    if (!s.conn) {
      if (s.opening || now() - s.failedAt < RETRY_MS) return;
      s.opening = true;
      let conn;
      try {
        conn = openPage(s.port, s.target, { socket: d.socket, onEvent: (m, p) => onEvent(s, m, p), onClose: () => { if (s.conn === conn) { s.conn = null; s.frame = null; s.failedAt = now(); } } });
      } catch { s.opening = false; s.failedAt = now(); return; }
      const ok = await conn.ready;
      s.opening = false;
      if (!ok || s.stopped) { conn.close(); if (!s.stopped) s.failedAt = now(); return; }
      s.conn = conn; s.size = null;
    }
    const size = wantSize(s);
    if (s.size === size) return;
    if (s.size) s.conn.send("Page.stopScreencast");
    s.size = size;
    startCast(s);
  }

  // The page as it is now: a restarted screencast always sends one frame. Its frame asks for no further restart.
  function freshSoon(s, ms) {
    clearTimeout(s.settleTimer);
    s.settleTimer = setTimeout(() => {
      if (s.stopped || !s.conn || !s.size) return;
      s.refreshing = true;
      s.conn.send("Page.stopScreencast");
      startCast(s);
    }, ms);
    if (s.settleTimer.unref) s.settleTimer.unref();
  }

  function onEvent(s, method, p) {
    if (method !== "Page.screencastFrame" || s.stopped) return;
    const wasFresh = s.refreshing; s.refreshing = false;
    // The page's size in CSS pixels, so a click on the picture lands where the user sees it.
    const m = p.metadata || {};
    const meta = m.deviceWidth > 0 && m.deviceHeight > 0 && m.deviceWidth < 1e5 && m.deviceHeight < 1e5 ? { w: m.deviceWidth, h: m.deviceHeight } : null;
    // A full-page screenshot's stretched frame: never shown, acked at once (so the next one is not dropped), and the
    // page asked for again. ODD_MAX in a row and it is the page's real shape.
    if (B.oddShape(meta, s.meta) && s.odd < ODD_MAX) {
      s.odd += 1;
      if (Number.isInteger(p.sessionId) && s.conn) s.conn.send("Page.screencastFrameAck", { sessionId: p.sessionId });
      freshSoon(s, oddMs);
      return;
    }
    s.odd = 0;
    if (meta) s.meta = meta;
    // The page's shape changed the box to ask for (very tall ↔ a window): this frame was drawn for the old box (a tall
    // page arrives a few pixels wide), so it is never shown; acked at once and the screencast restarted with the new box.
    if (s.conn && s.size && castKey(castFor(s)) !== s.cast) {
      clearTimeout(s.settleTimer);
      if (Number.isInteger(p.sessionId)) s.conn.send("Page.screencastFrameAck", { sessionId: p.sessionId });
      s.refreshing = true;
      s.conn.send("Page.stopScreencast");
      startCast(s);
      return;
    }
    if (typeof p.data === "string" && p.data.length <= MAX_FRAME && /^[A-Za-z0-9+/=]+$/.test(p.data.slice(0, 64))) {
      const data = "data:image/jpeg;base64," + p.data;
      if (data !== s.frame) { s.frame = data; s.seq = ++frameSeq; } // the same picture again is not news to a page
    }
    if (!wasFresh) freshSoon(s, ackMs + settleMs);
    // Held ACK_MS before the ack, so Chrome sends at most ~2 frames a second.
    if (Number.isInteger(p.sessionId)) {
      clearTimeout(s.ackTimer);
      s.ackTimer = setTimeout(() => { if (!s.stopped && s.conn) s.conn.send("Page.screencastFrameAck", { sessionId: p.sessionId }); }, ackMs);
    }
  }

  function drop(id, viewer, exceptKey) {
    for (const s of [...sessions.values()]) {
      if (s.id !== id || s.key === exceptKey) continue;
      s.leases.delete(viewer);
      if (!s.leases.size) stopSession(s);
    }
  }

  // A page's ask, about every 500 ms while it shows this browser. Returns the newest frame only when it is newer than
  // `since` (the page holds the one it has).
  async function frame(id, viewer, size, target, since) {
    const first = entries.has(String(id)) ? offNow(String(id)) : null;
    if (first) { if (settle(String(id), first)) changed(); }
    const b = entries.get(String(id));
    if (!b) { drop(String(id), viewer); return { ok: true, state: "closed" }; }
    const base = { ok: true, login: b.login, startedAt: b.startedAt };
    if (!b.port) { drop(b.id, viewer); return { ...base, state: "noview" }; }
    if (b.viewOff) { drop(b.id, viewer); return { ...base, state: "off" }; }
    const t = b.targets.find((x) => x.id === target) || b.targets[0];
    if (!t) { drop(b.id, viewer); return { ...base, state: "empty", tabs: [] }; }
    const key = `${b.id}|${t.id}`;
    drop(b.id, viewer, key);
    let s = sessions.get(key);
    if (!s) {
      if (sessions.size >= MAX_SESSIONS) return { ...base, state: "busy", tabs: b.targets, target: t.id, host: t.host };
      s = { key, id: b.id, target: t.id, port: b.port, leases: new Map(), conn: null, size: null, cast: null, frame: null, seq: 0, meta: null,
        ackTimer: null, settleTimer: null, refreshing: false, odd: 0, stopped: false, opening: false, failedAt: -Infinity };
      sessions.set(key, s);
    }
    s.leases.set(viewer, { size: size === "large" ? "large" : "thumb", at: now() });
    await stream(s);
    const fresh = s.frame && s.seq > (Number.isInteger(since) ? since : -1);
    const out = { ...base, state: s.frame ? "live" : "starting", tabs: b.targets, target: t.id, host: t.host, seq: s.seq, frame: fresh ? s.frame : null };
    // 🚨 The frame is picked; before it goes out the disk is asked again, synchronously. Off or gone → never the frame.
    const { word, e } = diskNow(b.id);
    if (word) { if (settle(b.id, word)) changed(); return word === "gone" ? { ok: true, state: "closed" } : { ...base, state: "off" }; }
    // input: this browser waits on the user, or the user took control, so the enlarged view takes the user's clicks and keys (input()
    // checks again). control: this viewer holds it (the bar's Give back).
    // reason: what the agent asked the user for (askHim's needs/ mark), "" when it gave none. hold: while this viewer holds
    // it, "held" once the agent acks its pause, "pausing" until then, "unsure" when no ack came in UNSURE_MS.
    const mine = heControls(b.id, viewer), ask = askOf(b.id, e);
    return { ...out, input: !!ask || mine, control: mine, waiting: !!ask, reason: ask ? ask.reason : "", hold: mine ? holdOf(b.id) : null };
  }

  // One click, scroll, text or key from the user's enlarged view. 🚨 Only to the tab the user's view of it is streaming, with a fresh
  // "large" lease of that viewer, and only when the entry, read from disk now, is on and waiting on the user.
  function input(id, viewer, target, ev) {
    const s = sessions.get(`${String(id)}|${String(target)}`), lease = s && s.leases.get(viewer);
    if (!s || !s.conn || !lease || lease.size !== "large" || now() - lease.at > leaseMs) return { ok: false, error: "Open the browser's view first." };
    const steps = B.inputEvents(ev, s.meta);
    if (!steps) return { ok: false, error: "Not something this view can send." };
    const { word, e } = diskNow(s.id);
    if (word) { if (settle(s.id, word)) changed(); return { ok: false, error: word === "gone" ? "Browser closed." : "View off." }; }
    if (!e || !(askOf(s.id, e) || heControls(s.id, viewer))) return { ok: false, error: "This browser isn't waiting on you." };
    for (const [m, p] of steps) if (!s.conn.input(m, p)) return { ok: false, error: "Browser not answering." };
    return { ok: true };
  }

  function unwatch(id, viewer) { if (heControls(String(id), viewer)) release(String(id)); drop(String(id), viewer); }

  // ---------- take control ----------

  const heControls = (id, viewer) => { const c = controls.get(id); return !!(c && c.viewer === viewer); };
  const largeLease = (s, viewer) => { const l = s && s.leases.get(viewer); return !!(l && l.size === "large" && now() - l.at <= leaseMs); };
  const touch = (id) => controlFile.touch(id, now());
  // Every way control ends (Done, closing the view, the lease running out, the browser off or gone, quit) tells the
  // lane, so a lane between commands knows the agent may drive again.
  function release(id) { if (controls.delete(id)) { controlFile.remove(id); hand(id, "done"); } }
  function hand(id, what) {
    const b = entries.get(id);
    if (b && b.chatKey) { try { onHand({ chat: b.chatKey, login: b.login }, what); } catch { /* the message is a courtesy */ } }
  }
  // The agent's open ask on an entry read from disk now (null while off): its needs/ mark, else waitingSince.
  function askOf(id, e) {
    if (!e || e.viewOff) return null;
    const n = controlFile.needs(id);
    return n || (e.waiting ? { since: e.waiting, reason: "" } : null);
  }
  function holdOf(id) {
    const c = controls.get(id), ack = controlFile.ackAt(id);
    if (ack !== null && now() - ack < ACK_FRESH_MS) return "held";
    return c && now() - c.since < UNSURE_MS ? "pausing" : "unsure";
  }
  // The user's Take control / Give back, from the enlarged view of a live tab of that browser (a fresh large lease).
  function control(id, viewer, target, on) {
    id = String(id);
    if (!on) { release(id); return { ok: true, control: false }; }
    if (!B.validId(id)) return { ok: false, error: "Browser closed." };
    const s = sessions.get(`${id}|${String(target)}`);
    if (!s || !s.conn || !largeLease(s, viewer)) return { ok: false, error: "Open the browser's view first." };
    const { word } = diskNow(id);
    if (word) { if (settle(id, word)) changed(); release(id); return { ok: false, error: word === "gone" ? "Browser closed." : "View off." }; }
    const again = heControls(id, viewer);
    try { touch(id); } catch { release(id); return { ok: false, error: "Couldn't take control." }; }
    if (!again) { controls.set(id, { viewer, touched: now(), since: now() }); hand(id, "took"); }
    return { ok: true, control: true };
  }
  // The user's Done, from the enlarged view of a live tab of that browser (a fresh large lease): ends the user's control, or answers
  // the agent's Needs-you (writes done/<id>, which the agent's askHim consumes).
  function done(id, viewer, target) {
    id = String(id);
    if (!B.validId(id)) return { ok: false, error: "Browser closed." };
    if (heControls(id, viewer)) { release(id); return { ok: true, control: false }; }
    const s = sessions.get(`${id}|${String(target)}`);
    if (!s || !s.conn || !largeLease(s, viewer)) return { ok: false, error: "Open the browser's view first." };
    const { word, e } = diskNow(id);
    if (word) { if (settle(id, word)) changed(); return { ok: false, error: word === "gone" ? "Browser closed." : "View off." }; }
    if (!askOf(id, e)) return { ok: false, error: "Nothing here is waiting on you." };
    try { controlFile.done(id, now()); } catch { return { ok: false, error: "Couldn't tell the agent." }; }
    hand(id, "done");
    return { ok: true, control: false };
  }
  // Each tick: kept while the user's large lease on any tab of it is fresh and the browser is on, rewritten every
  // CONTROL_TOUCH_MS; else released.
  function keepControls() {
    for (const [id, c] of [...controls]) {
      const held = [...sessions.values()].some((s) => s.id === id && s.conn && largeLease(s, c.viewer));
      if (!held || offNow(id)) { release(id); continue; }
      if (now() - c.touched >= CONTROL_TOUCH_MS) { try { touch(id); c.touched = now(); } catch { release(id); } }
    }
  }

  // While anything is watched: leases expire, and each watched entry is re-read (viewOff, gone, dead pid).
  let ticking = false, tickAgain = false;
  async function tick() {
    if (ticking) { tickAgain = true; return; } // a watch event during a tick is never dropped: one re-run after it
    if (!sessions.size) { for (const id of [...controls.keys()]) release(id); return; }
    ticking = true;
    try {
      const t = now();
      for (const s of [...sessions.values()]) {
        for (const [v, l] of s.leases) if (t - l.at > leaseMs) s.leases.delete(v);
        if (!s.leases.size) stopSession(s);
      }
      let moved = false;
      for (const id of new Set([...sessions.values()].map((s) => s.id))) {
        const word = offNow(id);
        if (word && settle(id, word)) moved = true;
      }
      keepControls();
      if (moved) { changed(); scan(); }
    } finally {
      ticking = false;
      if (tickAgain) { tickAgain = false; tick(); }
    }
  }

  function watchDir() {
    if (watcher) return;
    try {
      watcher = fs.watch(dir, { persistent: false }, () => { tick(); scan(); });
      watcher.on("error", () => { try { watcher.close(); } catch { /* gone */ } watcher = null; });
    } catch { watcher = null; } // no folder yet: the next scan tries again
  }

  // The snapshot's part: who holds a browser, and the active tab's host (none while the view is off). chat: the lane
  // whose chat shows it (null for a robot, the user's terminal, any other runner); owner: those in words.
  function view() {
    return [...entries.values()].map((b) => {
      const on = !b.viewOff && !!b.port;
      return { id: b.id, chat: b.chatKey, robot: b.robot, owner: B.ownerWords(b), login: b.login, name: nameOf(b.login), startedAt: b.startedAt,
        off: !!b.viewOff, noview: !b.port, waiting: on && !!(b.waiting || b.ask), reason: on && b.ask ? b.ask.reason : "", host: on ? (b.targets[0] && b.targets[0].host) || "" : "", tabs: on ? b.targets.length : 0,
        tabList: on ? b.targets.map((t) => ({ id: t.id, host: t.host })) : [] };
    });
  }

  // The snapshot's unlisted part: profile name, headless or not, memory and age in words. Never a path or a port.
  function unlistedView() {
    return unlisted.map((u) => ({ pid: u.pid, profile: u.profile, headless: u.headless, mb: u.mb, age: U.ageWords(u.ageSecs) }));
  }

  return {
    scan, tick, view, unlisted: unlistedView, frame, input, control, done, unwatch,
    watching: () => sessions.size,
    start() {
      scan();
      timers = [setInterval(scan, d.scanMs ?? SCAN_MS), setInterval(tick, d.tickMs ?? TICK_MS)];
    },
    stop() {
      timers.forEach(clearInterval); timers = [];
      for (const s of [...sessions.values()]) stopSession(s);
      for (const id of [...controls.keys()]) release(id);
      if (watcher) { try { watcher.close(); } catch { /* gone */ } watcher = null; }
    },
  };
}

module.exports = { createBrowsers, TICK_MS, CONTROL_TOUCH_MS, SETTLE_MS };
