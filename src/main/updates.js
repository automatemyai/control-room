"use strict";
// Updates (SPEC "Updates"): an install never touches the running app. Main keeps the build stamp it started with
// (Resources/app/build.json, written by scripts/build-app.mjs) and watches the installed one (fs.watch on the app
// folder for speed, a 5 s stat poll because the install replaces that folder). A new stamp, read the same twice
// (an install copies for a few seconds), shows one "Update" pill on both doors. apply() (the user's click or tap) reloads the
// window when only page code changed and relaunches the app when anything main runs did (lib/stamp.js updateKind).
// The phone's tap reaches the SAME apply() (phoneUpdateApply), only for a relaunch. A relaunch under way is kept in
// memory only (pending): a second request joins it. × hides that stamp's pill until the next one. No stamp (a dev
// run from the repo): nothing is watched, nothing shows.

const fs = require("fs");
const path = require("path");
const St = require("../lib/stamp");
const Carry = require("../lib/viewcarry");
const { createSource } = require("./source");
const { createRelease, parseRelease, settleComeback } = require("./release");

const POLL_MS = 5000;
const SETTLE_MS = 1500;
// A relaunch (ruled 2026-11-05 5:49 PM CST: the screen froze, flashed dark and came back, the veil never seen):
// the window paints "Updating…" and says so (cr:update-shown) BEFORE anything is saved or the app exits; the veil
// then stays up at least SHOWN_MIN_MS so it reads. A window that never answers (closed, hung) holds it SHOWN_WAIT_MS.
const SHOWN_MIN_MS = 1200;
const SHOWN_WAIT_MS = 2000;
// A broadcast is typed into lanes one at a time; a relaunch mid-way dropped the rest (2026-12-02 1:22 PM CST: A-F got
// his note, G on did not). The exit waits for it, never past BUSY_MAX_MS.
const BUSY_POLL_MS = 250;
const BUSY_MAX_MS = 120000;
// An update asked for from a linked Mac (remote()): how long this Mac keeps going by itself (check, get, restart).
const WISH_MS = 30 * 60 * 1000;

// deps: { appDir (holds build.json and src/), onChange(), relaunch() (flushes and restarts the app), reloadWindow(),
//         onRelaunching() (asks the window to show "Updating…", whoever asked; it answers through shown()),
//         loaded() → src-relative paths main has required (tests pass a list), handoffFile (the view handed to the next
//         app: open chats, scroll places, the scene's state; userData/update-handoff.json, 0600, read once and deleted,
//         ignored past 2 minutes: lib/viewcarry.js), busy() (a broadcast still typing into lanes: the exit waits for it,
//         checked every BUSY_POLL_MS, at most BUSY_MAX_MS), source? (the shared copy's update source, source.js: made
//         from the running stamp when left out: release.js for a copy installed from a disk image, else source.js),
//         feed? (config updateFeed: the release feed, over the one the build names),
//         comebackFile? (the note an update asked for from a linked Mac leaves for the next start, release.js
//         settleComeback; null: no such update keeps the old app), settleMs?, shownMinMs?, shownWaitMs?, timers?, now? }
function createUpdates({ appDir, onChange = () => {}, relaunch = () => {}, busy = () => false, reloadWindow = () => {}, onRelaunching = () => {}, loaded,
  handoffFile = null, source = undefined, feed = "", comebackFile = null, settleMs = SETTLE_MS, shownMinMs = SHOWN_MIN_MS, shownWaitMs = SHOWN_WAIT_MS, timers = globalThis, now = () => Date.now() }) {
  const file = path.join(appDir, "build.json"), srcDir = path.join(appDir, "src") + path.sep;
  const read = () => { try { return St.parseStamp(fs.readFileSync(file, "utf8")); } catch { return null; } };
  const running = read();
  let windowStamp = running, installed = running, dismissed = null;
  let seen = null, watcher = null, watchedIno = null, poll = null, settle = null, lastStat = "";
  let pending = false; // a relaunch is under way (memory only: the next app starts without it)
  let onShown = null;   // resolves the relaunch's wait for the window's painted veil
  let outgoing = null;  // the handoff the window sent with "shown", written just before the exit
  let incoming = loadHandoff(handoffFile, now()); // what the last app handed this one (taken once by the window)
  const bundle = path.resolve(appDir, "..", "..", "..");
  // An update a linked Mac asked for (remote()): memory only. It ends when applied, when the source fails after our
  // fetch, or at `until`. drive() moves it one step; moved() runs it on every stamp or source change.
  let wish = null;
  // His own Update click (Mac or phone; his 2026-12-19 report: Update downloaded, then asked for Update again): the
  // same click restarts into the new version once it is installed. Memory only; ends on the restart, a failed get,
  // or at `until`.
  let follow = null;
  const goOn = () => {
    if (!follow) return;
    const v = src && src.view();
    if (now() > follow.until || pending || !v || v.state === "failed") { follow = null; return; }
    if (kind() === "relaunch") { follow = null; self.apply(); return; }
    if (v.state === "none") follow = null; // nothing being got any more
  };
  const moved = () => { drive(); goOn(); onChange(); };
  const src = source !== undefined ? source : parseRelease(running)
    ? createRelease({ stamp: running, bundle: bundle.endsWith(".app") ? bundle : "", feed, onChange: moved })
    : createSource({ stamp: running, onChange: moved });

  const mainFiles = () => (loaded ? loaded() : Object.keys(require.cache).filter((p) => p.startsWith(srcDir))
    .map((p) => p.slice(srcDir.length).split(path.sep).join("/")));
  const kind = () => St.updateKind({ running, windowStamp, installed, mainFiles: mainFiles() });
  // The version Settings › Updates names: the release's, else package.json's ("" when neither reads).
  const version = (() => {
    const rel = parseRelease(running);
    if (rel) return rel.version;
    try { const v = JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8")).version; return typeof v === "string" && /^[0-9][0-9A-Za-z.+-]{0,30}$/.test(v) ? v : ""; } catch { return ""; }
  })();
  let checkingNow = null;
  const isRelease = () => !!(parseRelease(running) && src && src.on);
  // The last such update never started and this Mac came back on the old version: said until the next remote().
  let cameBack = null;
  if (comebackFile && parseRelease(running)) { try { cameBack = settleComeback({ file: comebackFile, bundle, version, now: now() }); } catch { cameBack = null; } }

  // One step of the wish. Answers "restarting" | "getting" | { error } | null (nothing to do).
  function drive() {
    if (!wish) return null;
    if (now() > wish.until) { wish = null; return null; }
    if (pending) { wish = null; return "restarting"; }
    if (kind() === "relaunch") { wish = null; self.apply(); return "restarting"; }
    const v = src && src.view(), st = v ? v.state : "none";
    if ((st === "available" || st === "failed") && !wish.fetched) {
      wish.fetched = true;
      let f = null;
      try { f = src.fetch({ keepOld: true, comebackFile }); } catch { f = null; }
      if (!f || f.ok !== true) { wish = null; return { error: (f && typeof f.error === "string" && f.error) || "The update didn't start." }; }
      return "getting";
    }
    if (st === "failed") { wish = null; return null; } // our fetch failed: its reason shows in status()
    if (st === "working" || st === "done") return "getting"; // done: the stamp watch says relaunch within seconds
    return null;
  }

  // A changed stamp is taken only once two reads SETTLE_MS apart agree.
  function check() {
    clearTimeout(settle); settle = null;
    const next = read();
    if (!next || next.id === installed.id) { seen = null; return; }
    if (!seen || seen.id !== next.id) { seen = next; settle = setTimeout(check, settleMs); return; }
    installed = next; seen = null;
    moved();
  }
  const soon = () => { if (!settle) settle = setTimeout(check, settleMs); };

  // The install deletes and re-copies the whole app, so the watch is re-armed on the new folder.
  function arm() {
    let ino = null;
    try { ino = fs.statSync(appDir).ino; } catch { return; }
    if (watcher && ino === watchedIno) return;
    if (watcher) { try { watcher.close(); } catch { /* gone */ } watcher = null; }
    try {
      watcher = fs.watch(appDir, () => soon());
      watcher.on("error", () => { try { watcher.close(); } catch { /* gone */ } watcher = null; });
      watchedIno = ino;
    } catch { watcher = null; }
  }
  function tick() {
    arm();
    let st = "";
    try { const s = fs.statSync(file); st = `${s.ino}:${s.mtimeMs}:${s.size}`; } catch { st = ""; }
    if (st !== lastStat) { lastStat = st; soon(); }
  }

  const self = {
    start() {
      if (!running || poll) return;
      tick();
      poll = setInterval(tick, POLL_MS);
      if (src) src.start();
    },
    stop() { if (src) src.stop(); clearInterval(poll); poll = null; clearTimeout(settle); if (watcher) { try { watcher.close(); } catch { /* gone */ } watcher = null; } },
    check,
    // The snapshot's `update` (null with no stamp): the window's pill (kind, id, dismissed), the page id the phone
    // compares its own with (page), and the update source's state (source: absent on his own app; source.js view).
    view() {
      if (!running) return null;
      const k = kind();
      return { kind: k, id: installed.id, dismissed: k !== "none" && dismissed === installed.id, page: St.pageId(installed),
        run: running.id, relaunching: pending, follow: !!follow || !!wish, version, ...(src && src.view() ? { source: src.view() } : {}) };
    },
    // Settings › Updates' "Check for updates" (the user's click or tap): reads the installed stamp now (two reads
    // settleMs apart must agree, as the watch's), then asks the update source now. A hidden update shows again.
    // Starts nothing: an update found is still the user's Update click. Answers { ok, update: view() } or
    // { ok: false, error } when the source could not be asked (offline, signed out). Single-flight.
    checkNow() {
      if (!running) return Promise.resolve({ ok: true, update: null });
      if (checkingNow) return checkingNow;
      checkingNow = (async () => {
        const a = read();
        if (a && a.id !== installed.id) {
          await new Promise((r) => timers.setTimeout(r, settleMs));
          const b = read();
          if (b && b.id === a.id && b.id !== installed.id) { installed = b; seen = null; }
        }
        if (dismissed) dismissed = null;
        let r = { ok: true };
        if (kind() === "none" && src && src.on) { try { r = await src.check(true); } catch (e) { r = { ok: false, error: String((e && e.message) || e).slice(0, 160) }; } }
        onChange();
        return r && r.ok === false ? { ok: false, error: r.error || "No answer.", update: self.view() } : { ok: true, update: self.view() };
      })().finally(() => { checkingNow = null; });
      return checkingNow;
    },
    // The page id of what is on disk now: the phone's index.html is stamped with it as it is served.
    pageNow: () => (running ? St.pageId(read() || installed) : null),
    // A window made or reloaded now loads the installed page code.
    windowLoaded() { windowStamp = installed; },
    dismiss(id) {
      if (typeof id === "string" && id === installed.id) { dismissed = id; onChange(); return; }
      if (src) src.dismiss(id); // "Update available": hidden until a newer upstream commit
    },
    // "Update available"'s click or tap: pull, npm install, rebuild (source.js), or download and swap in the release's
    // app (release.js); "New version ready" follows.
    // The click also restarts into it once it is installed (follow; goOn).
    fetch() {
      if (!src) return { ok: false, error: "This copy has no update source." };
      const r = src.fetch();
      if (r && r.ok) { follow = { until: now() + WISH_MS }; goOn(); }
      return r;
    },
    // The user's click on the pill, or the user's tap on the phone's (phoneUpdateApply). Relaunch: drafts are already saved on every
    // keystroke (phone/drafts.js); the window shows "Updating…" first, then main flushes and restarts. Single-flight.
    apply() {
      if (pending) return { ok: true, kind: "relaunch", already: true };
      const k = kind();
      if (k === "relaunch") return self.restart();
      if (k === "reload") { windowStamp = installed; reloadWindow(); onChange(); return { ok: true, kind: k }; }
      return { ok: false, error: "Nothing new to load." };
    },
    // The same relaunch with nothing new installed: "Settings changed" → Restart (SPEC "Settings take effect"). Veil,
    // handoff and single-flight exactly as an update's.
    restart() {
      if (pending) return { ok: true, kind: "relaunch", already: true };
      pending = true;
      onChange(); // the phone sees relaunching and waits for the new app (a restart its Update tap started on the Mac)
      // 1. the veil painted (or the wait ran out), 2. it stays up shownMinMs, 3. only then save and exit (relaunch).
      let done = false;
      const go = () => {
        if (done) return; done = true; onShown = null;
        const started = now();
        const exit = () => {
          let b = false;
          try { b = !!busy(); } catch { /* unknown: go */ }
          if (b && now() - started < BUSY_MAX_MS) { timers.setTimeout(exit, BUSY_POLL_MS); return; }
          saveHandoff(handoffFile, outgoing); relaunch();
        };
        timers.setTimeout(exit, shownMinMs);
      };
      onShown = go;
      timers.setTimeout(go, shownWaitMs);
      try { onRelaunching(); } catch { /* no window: the wait runs out and the relaunch still goes */ }
      return { ok: true, kind: "relaunch" };
    },
    // The window painted "Updating…" (cr:update-shown) during a relaunch: the exit may follow.
    // It may carry the view to hand over (lib/viewcarry.js pack, checked again here).
    shown(handoff) {
      if (!onShown) return;
      if (handoff && typeof handoff === "object") { try { outgoing = Carry.pack(handoff, now()); } catch { outgoing = null; } }
      onShown();
    },
    // The new window asks once for what the last app handed over (null when none, stale, or already taken).
    takeHandoff() { const h = incoming; incoming = null; return h; },
    // The last app restarted with Settings open on its update (viewcarry quiet): the new window opens with no veil.
    quietStart: () => !!(incoming && incoming.quiet && incoming.settings),
    // ---------- an update asked for from a linked Mac (SPEC "Linked Control Rooms" › Update a linked Mac) ----------
    // Where this Mac's own update stands, for a linked Mac's row (link/lib.js statusOf).
    status() {
      const v = src && src.view(), st = v ? v.state : "none";
      const out = (state, error = "") => ({ release: isRelease(), version, state, to: (v && typeof v.id === "string" && v.id) || (cameBack && cameBack.to) || "", error });
      if (!running) return { release: false, version, state: "none", to: "", error: "" };
      if (pending) return out("restarting");
      if (kind() === "relaunch") return out("ready");
      if (st === "working") return out("working");
      if (st === "done") return out("ready");
      if (cameBack) return out("failed", cameBack.failed);
      if (st === "failed") return out("failed", (v && typeof v.error === "string" && v.error) || "");
      if (st === "available") return out("available");
      return out("none");
    },
    // The user's tap on a linked Mac (link/door.js takeUpdate): this Mac checks its own feed now, then goes on by
    // itself: gets the release (keeping the old app beside it) and restarts as it. Only a copy installed from a
    // release. Answers at once: { ok, state: "current" | "getting" | "restarting", version }.
    async remote() {
      if (!isRelease()) return { ok: false, release: false };
      cameBack = null;
      wish = { until: now() + WISH_MS, fetched: false };
      let r = null;
      try { r = await self.checkNow(); } catch (e) { r = { ok: false, error: String((e && e.message) || e).slice(0, 160) }; }
      const d = drive();
      if (typeof d === "string") return { ok: true, state: d, version };
      wish = null;
      if (d && d.error) return { ok: false, error: d.error };
      if (r && r.ok === false) return { ok: false, error: "Couldn't check for updates: " + (r.error || "no answer.") };
      return { ok: true, state: "current", version };
    },
    drive,
    wishing: () => !!wish,
    // The relaunch's comeback shell (relaunch.js) runs only while the kept old app and its note are both there.
    comeback() {
      try { return comebackFile && bundle.endsWith(".app") && fs.existsSync(comebackFile) && fs.existsSync(bundle + ".old") ? { bundle, note: comebackFile } : null; } catch { return null; }
    },
    // The phone's two calls (routes.js, phone only). Apply: only when the Mac's main is newer (a page-only change is
    // the phone's own reload; the Mac's window is not the phone's to reload); refused when nothing is pending.
    // Status: what the phone polls while it waits (the running main's id; a new one means the new build answers).
    phoneApi: {
      phoneUpdateApply() {
        if (!running) return { ok: false, error: "The Mac app has nothing new to load." };
        if (!pending && kind() !== "relaunch") return { ok: false, error: "The Mac app has nothing new to load." };
        return { ...self.apply(), run: running.id };
      },
      phoneUpdateFetch: () => self.fetch(),
      phoneUpdateCheck: () => self.checkNow(),
      phoneUpdateStatus: () => ({ ok: true, run: running ? running.id : null, page: running ? St.pageId(read() || installed) : null }),
    },
  };
  return self;
}

// The app window's door only (the phone reloads its own page and keeps its own ×).
// onSettled: the window relaunched by an update has faded its veil out (cr:update-settled): main makes the window
// transparent again for the sidebar's vibrancy (it opened painted in the theme's tank color, never a bare fill).
function registerUpdateIpc(ipc, updates, { fromApp, onSettled = () => {} }) {
  ipc.on("cr:update-shown", (e, handoff) => { if (fromApp(e)) updates.shown(handoff); });
  ipc.handle("cr:update-handoff", (e) => (fromApp(e) ? updates.takeHandoff() : null));
  ipc.on("cr:update-settled", (e) => { if (fromApp(e)) onSettled(); });
  ipc.handle("cr:update-apply", (e) => (fromApp(e) ? updates.apply() : { ok: false, error: "Not from the app window." }));
  ipc.handle("cr:settings-restart", (e) => (fromApp(e) ? updates.restart() : { ok: false, error: "Not from the app window." }));
  ipc.handle("cr:update-fetch", (e) => (fromApp(e) ? updates.fetch() : { ok: false, error: "Not from the app window." }));
  ipc.handle("cr:update-check", (e) => (fromApp(e) ? updates.checkNow() : { ok: false, error: "Not from the app window." }));
  ipc.on("cr:update-dismiss", (e, id) => { if (fromApp(e)) updates.dismiss(id); });
}

// The handoff file: written just before a relaunch (temp + rename, 0600); read once at the next start and deleted at
// once, whatever it holds; null when missing, broken or older than 2 minutes.
function saveHandoff(file, h) {
  if (!file) return;
  try {
    if (!h) { fs.rmSync(file, { force: true }); return; }
    const text = JSON.stringify(h);
    if (text.length > Carry.MAX_BYTES) return;
    fs.writeFileSync(file + ".tmp", text, { mode: 0o600 });
    fs.renameSync(file + ".tmp", file);
  } catch { /* a lost handoff only costs the place: the app still relaunches */ }
}
function loadHandoff(file, at) {
  if (!file) return null;
  let text = null;
  try { text = fs.readFileSync(file, "utf8"); } catch { return null; }
  try { fs.rmSync(file, { force: true }); } catch { /* gone */ }
  return Carry.fresh(text, at);
}

// The opaque color a window relaunched by an update opens with: the theme's --bg (its tank) in the mode it shows,
// so the first frame matches the veil the page paints over it. Falls back to a neutral when a theme has none.
function veilColor(themeId, dark) {
  const fallback = dark ? "#151716" : "#f5f5f3";
  try {
    const T = require("../lib/themes"), C = require("../lib/contrast");
    const blocks = C.tokenBlocks(fs.readFileSync(path.join(__dirname, "..", "renderer", T.assets(themeId).tokens), "utf8"));
    const m = (dark ? blocks.dark || blocks.light : blocks.light || blocks.dark) || {};
    return /^#[0-9a-f]{6}$/i.test(m["--bg"] || "") ? m["--bg"] : fallback;
  } catch { return fallback; }
}

module.exports = { createUpdates, registerUpdateIpc, veilColor, saveHandoff, loadHandoff };
