"use strict";
// window.cr on the phone (SPEC "Phone"): the same method names and return shapes as src/main/preload.js, over
// the signed-in phone API instead of IPC. Calls are POST /api/<method> (JSON { args }, with X-CR: 1); state and
// transcript pushes arrive as Server-Sent Events from /api/events. Main runs the same functions for both doors.
// Not on the phone: Open in Terminal, the Mac's file picker, pairing, the self-check's details and run. Those answer
// { ok: false } here. Run is (SPEC "Run and Copy"): runPrepare also brings a Face ID challenge for that run's token,
// and runStart, called straight from the confirm's Run tap, asks Face ID (iOS needs the tap) and sends the assertion.
// A 401 means the session ended (3 AM, 2 hours idle, sign-out or Forget phones): the page stays where it is and the
// Face ID sheet (phone/resign.js) opens over it. A write refused that way is never sent again by itself: it answers
// { ok: false } with "signed out" and the user taps Send again once signed in.
// Chats come in pages (transcriptPage): the newest PAGE items first, older pages on scroll-up (crOlder).
// The connection to the Mac (lib/conn.js; SPEC "When the Mac goes away"): a dropped stream or a call the Mac did not
// answer starts a probe loop (2 s → 30 s). A probe IS a full resync (snapshot, stream, open chats), so "online" always
// means fresh state is on screen; held "Send when back" messages go only after that (reconnect.js). window.crConn tells
// the page whether it is offline. Kept on the phone for the offline screen: the last theme and when the Mac last
// answered (cr.phone.look, cr.phone.lastSeen), never anything the Mac said.

(() => {
  const NOT_HERE = Object.freeze({ ok: false, error: "Not on the phone" });
  const notHere = () => Promise.resolve({ ...NOT_HERE });
  const PREF = "cr.phone.";      // the phone's own theme and appearance (the Mac keeps its own)
  const LOCAL_SETTINGS = ["theme", "appearance"];
  const MAC_ONLY = ["layout", "railWidth", "notesWidth", "paneWeights", "rowShare", "zoom", "phoneServer", "sideSplit", "sideFold", "sideOrder"];
  const stateCbs = [], transcriptCbs = [];
  const loaded = new Set();      // transcripts this page fetched: re-read after a dropped stream
  // A chat the page holds only from a reset push (the Mac re-sent it whole, e.g. after a clear) is not in `loaded`, so a
  // resync skipped it and opening it reused the copy with a hole where the stream was closed (his 8:04 AM Central
  // 2026-12-05 screenshot: his bubble in B stayed dim, B's rows from 7:58 to 7:59 never reached the phone). After a resync
  // such a chat is stale: the open one is re-read with the others, any other on the user's next open of it.
  const pushed = new Set(), stale = new Set();
  const PAGE = 80;
  const older = {};              // key -> cursor (seq) of the next older page, or null when the start is loaded
  const SIGNED_OUT = "You were signed out. Sign in with Face ID, then try again; nothing was sent.";
  let es = null;
  const C = window.CRConn;
  const GONE = "Can't reach the Mac. Nothing was sent.";

  // One phone app, every Mac directly (SPEC "One phone, every Mac directly"; rules: lib/phonemacs.js). The HOME Mac
  // served this page; the Mac in VIEW is the home Mac ("" base, as always) or a Mac this phone paired with itself
  // (BASE = its https address, every call credentialed). All of it off unless the home Mac put its phone API id in
  // the page (the cr-phone-api meta: the page's "direct is on" sign). An alert or a deep link opens the home Mac.
  const M = window.CRPhoneMacs;
  const raw = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const keep = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, String(v)); } catch { /* private mode: not kept */ } };
  let API_ID = "";
  try { const m = document.querySelector('meta[name="cr-phone-api"]'); API_ID = String((m && m.content) || ""); } catch { /* no such meta: off */ }
  // PAGES (SPEC "Phone pairing redesign"; the `cr-pages` meta, stamped by scripts/build-pages-app.mjs): this page is the
  // neutral one at automatemyai.github.io, served by no Mac. No home Mac: every Mac is a direct Mac, each called with
  // its own token (`Authorization: Bearer`, never a cookie: iOS drops one set by another address), and every Mac must be
  // of the tailnet of the first one paired (cr.phone.tailnet). No Mac yet: phone/pair.js's start screen, nothing called.
  let PAGES = false;
  try { const m = document.querySelector('meta[name="cr-pages"]'); PAGES = !!m && m.content === "1"; } catch { /* not the neutral page */ }
  const DIRECT = !!M && (PAGES || !!API_ID);
  const HOME_HOST = PAGES ? "" : String(location.hostname || "");
  const ROOT = PAGES ? "./" : "/";
  const okHost = (host) => (PAGES ? M.pagesAllowed(host, String(raw(M.K.tailnet) || "")) : M.allowed(host, HOME_HOST));
  const macsNow = () => (DIRECT ? M.parseMacs(raw(M.K.macs), HOME_HOST, okHost) : []);
  const oldNow = () => (DIRECT ? M.parseOld(raw(M.K.old)) : {});
  const OPENED = /^#open=/.test(String(location.hash || "")) || /[?&]open=/.test(String(location.search || ""));
  let OPEN_MAC = "";
  try { OPEN_MAC = String(new URLSearchParams(location.search).get("mac") || "").toLowerCase(); } catch { OPEN_MAC = ""; }
  let VIEW = DIRECT ? M.viewOf({ direct: true, stored: raw(M.K.mac), macs: macsNow(), open: OPENED, mac: OPEN_MAC }) : "";
  if (PAGES && !VIEW) { const l = macsNow(); VIEW = l.length ? l[0].host : ""; } // no home: the first Mac, else none
  const NONE = PAGES && !VIEW; // the neutral page with no Mac paired: nothing to call
  if (DIRECT && OPENED) keep(M.K.mac, VIEW || null); // the Mac a tapped alert named stays in view
  const BASE = DIRECT ? M.baseOf(VIEW) : "";
  // Every request to a Mac: host "" = this page's own origin (the home Mac). PAGES: no cookie, the host's token. → fetch
  function net(host, path, init = {}) {
    const headers = { ...(init.headers || {}) };
    if (PAGES) {
      const t = host ? raw(M.tokenKey(host)) : null;
      if (t && M.TOKEN_RE.test(t)) headers.Authorization = "Bearer " + t;
      return fetch((host ? "https://" + host : "") + path, { ...init, headers, credentials: "omit" });
    }
    return fetch((host ? "https://" + host : "") + path, { ...init, headers, credentials: host ? "include" : "same-origin" });
  }
  window.crNet = net;
  // A file's or screenshot's bytes on the neutral page (PAGES): an <img src> or a link cannot carry the token, so the
  // page's own builders (files.js fcImg, shots.js) write a blank picture holding the address (crImgSrc); here each is
  // read with the token (net) and shown from a blob. A download link to a Mac's file is read the same way, then saved.
  // An address is only ever read from a Mac this phone trusts (okHost) and only under /api/file/ or /api/shot/.
  const BLANK = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7#cr:";
  const bytesOf = (url) => { try { const u = new URL(url); return u.protocol === "https:" && okHost(u.hostname) && /^\/api\/(file|shot)\//.test(u.pathname) ? u : null; } catch { return null; } };
  window.crImgSrc = (url) => (PAGES && bytesOf(url) ? BLANK + encodeURIComponent(url) : url);
  // fetch for those addresses: the token on the neutral page, today's cookies elsewhere.
  window.crGet = (url, init = {}) => {
    const u = PAGES ? bytesOf(String(url).startsWith(BLANK) ? decodeURIComponent(String(url).slice(BLANK.length)) : url) : null;
    if (!PAGES) return fetch(url, init);
    if (!u) return Promise.reject(new Error("not a Mac's file"));
    const { credentials, ...rest } = init; // eslint-disable-line no-unused-vars
    return net(u.hostname, u.pathname + u.search, rest);
  };
  if (PAGES) {
    const blobs = new Map(); // address → object URL, the newest 200
    const load = async (img) => {
      const url = decodeURIComponent(img.getAttribute("src").slice(BLANK.length));
      let b = blobs.get(url);
      if (!b) {
        const r = await window.crGet(url, { cache: "no-store" });
        if (!r.ok) throw new Error(String(r.status));
        b = URL.createObjectURL(await r.blob());
        blobs.set(url, b);
        while (blobs.size > 200) { const [k, v] = blobs.entries().next().value; URL.revokeObjectURL(v); blobs.delete(k); }
      }
      if (img.getAttribute("src") === BLANK + encodeURIComponent(url)) img.src = b;
    };
    const scan = (root) => { if (root.querySelectorAll) root.querySelectorAll('img[src^="' + BLANK + '"]').forEach((img) => { load(img).catch(() => {}); }); };
    if (typeof MutationObserver === "function") new MutationObserver((list) => list.forEach((m) => {
      if (m.type === "attributes") { if (m.target.tagName === "IMG" && String(m.target.getAttribute("src") || "").startsWith(BLANK)) load(m.target).catch(() => {}); }
      else m.addedNodes.forEach((n) => { if (n.nodeType !== 1) return; if (n.tagName === "IMG" && String(n.getAttribute("src") || "").startsWith(BLANK)) load(n).catch(() => {}); else scan(n); });
    })).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });
    document.addEventListener("DOMContentLoaded", () => scan(document));
    // A tapped download link to a Mac's file: read it with the token, then save it from a blob (same name).
    document.addEventListener("click", (e) => {
      const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
      if (!a || a.dataset.crSaved || !bytesOf(a.href)) return;
      e.preventDefault();
      window.crGet(a.href, { cache: "no-store" }).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); }).then((blob) => {
        const s = document.createElement("a");
        s.href = URL.createObjectURL(blob); s.download = a.getAttribute("download") || ""; s.dataset.crSaved = "1"; s.style.display = "none";
        document.body.appendChild(s); s.click(); s.remove();
        setTimeout(() => URL.revokeObjectURL(s.href), 60000);
      }).catch(() => { if (typeof showToast === "function") showToast("That file didn't download. Try again.", null, 4000); });
    }, true);
  }
  let ever = false;              // a state was read from the Mac in view since this page loaded
  // A direct Mac answers with its phone API id in its snapshot (only there, never in a pushed state). Another id than
  // this page's: its routes may not be the ones this page calls, so the phone goes back to the home Mac and marks it.
  const markOld = (host, id) => { const o = oldNow(); if (id === null) delete o[host]; else o[host] = /^[0-9a-f]{1,64}$/.test(String(id || "")) ? String(id) : "0"; keep(M.K.old, JSON.stringify(o)); };
  function gate(s) {
    if (!BASE) return false;
    if (M.sameApi(API_ID, s && s.phoneApi)) { if (oldNow()[VIEW]) markOld(VIEW, null); return false; }
    markOld(VIEW, s && s.phoneApi);
    conn.stop(); // no probe of that Mac while the page leaves
    if (PAGES) { // no home to go back to: another Mac of this phone on this page's API, else say so and stay
      const next = macsNow().find((m) => m.host !== VIEW && !oldNow()[m.host]);
      if (next) { keep(M.K.mac, next.host); location.replace(ROOT); return true; }
      const name = (macsNow().find((m) => m.host === VIEW) || {}).name || "that Mac";
      try { const d = document.createElement("div"); d.className = "pg-old"; d.setAttribute("role", "status"); d.textContent = `Update Switchboard on ${name}, then open this app again.`; document.body.appendChild(d); } catch { /* no page yet */ }
      return true;
    }
    keep(M.K.mac, null);
    location.replace("/");
    return true;
  }

  const pref = (k) => { try { return localStorage.getItem(PREF + k); } catch { return null; } };
  const setPref = (k, v) => { try { localStorage.setItem(PREF + k, String(v)); } catch { /* private mode: not kept */ } };

  // The connection trace (SPEC "When the Mac goes away" › The trace): what this page's connection did and when, kept
  // here while the Mac can't be told and sent with the next call that can (phoneScrollNote, lines "conn …" in
  // phone-chat.log). Machine words and numbers only, never content.
  const connLines = [];
  let connTimer = 0, probeStep = "", probeAt = 0;
  const hhmmss = () => new Date().toLocaleTimeString("en-US", { timeZone: (globalThis.CRCentral || {}).TZ, hour12: false });
  function connNote(line) {
    if (connLines.length >= 120) connLines.splice(0, 1);
    connLines.push(("conn " + hhmmss() + " " + line).replace(/[^\w .:=+\-,|>()]/g, "").slice(0, 200));
    connFlush();
  }
  function connFlush() {
    if (connTimer || !connLines.length) return;
    connTimer = setTimeout(async () => {
      connTimer = 0;
      if (conn.state().mode !== "online" || !connLines.length) return; // the next change to online sends them
      const batch = connLines.splice(0, 40);
      let r;
      try { r = await net(VIEW, "/api/phoneScrollNote", { method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CR": "1", "X-CR-Auto": "1" }, body: JSON.stringify({ args: [batch] }) }); } catch { r = null; }
      if (!r || r.status !== 204) connLines.unshift(...batch); // kept for the next change; never starts a probe itself
      else connFlush();
    }, 1500);
  }
  window.crConnNote = connNote;
  document.addEventListener("visibilitychange", () => connNote("page " + document.visibilityState));

  function unreachable(fail) {
    if (conn.state().mode === "online") { connNote("call unanswered"); kick(); }
    if (fail === "throw") throw Object.assign(new Error(GONE), { offline: true });
    return { ok: false, error: GONE, offline: true };
  }

  // The session ended: the sign-in sheet opens over this screen (drafts and place kept); the call is not retried.
  // The connection state's change opens the sheet (crReauth, below), so a dropped probe and a refused call agree.
  function signedOut(fail) {
    conn.note({ type: "signedout" });
    if (fail === "throw") throw new Error(SIGNED_OUT);
    return { ok: false, error: SIGNED_OUT, signedOut: true };
  }

  // When the Mac last answered, kept for the offline screen (at most every 30 s; a time, never content).
  let seenSaved = 0, heard = null;
  function seen() {
    const now = Date.now();
    heard = now;
    if (!BASE && now - seenSaved > 30000) { seenSaved = now; setPref("lastSeen", now); } // the offline screen is the home Mac's
  }
  // The look the phone app has, kept for the offline screen (it can't ask the Mac): the theme and the appearance.
  let lookSaved = "";
  function keepLook(st) {
    const v = JSON.stringify({ theme: String(st && st.theme || ""), appearance: String(st && st.appearance || "") });
    if (!BASE && v !== lookSaved) { lookSaved = v; setPref("look", v); }
  }

  // fail: "throw" for reads the page awaits as data, else a { ok: false, error } result like main's.
  // auto: the page reads this by itself (a resync), so it never counts as the user's activity (X-CR-Auto).
  // A call the Mac never got (no network, or Tailscale's 502/503/504) answers { ok: false, offline: true } and starts
  // the probe loop; compose.js holds a Send that met it ("Send when back").
  // home: a call that is always the HOME Mac's (lock-screen alerts), whichever Mac is in view. While another
  // Mac is in view its failure is only an answer: no probe, no sign-in sheet, nothing counted as the Mac in view's.
  async function call(method, args, fail = "result", auto = false, home = false) {
    let r;
    const headers = { "Content-Type": "application/json", "X-CR": "1" };
    if (auto) headers["X-CR-Auto"] = "1";
    // PAGES: no home Mac; "home" calls (alerts) go to the Mac in view like the rest. No Mac yet: nothing is called.
    const host = home && !PAGES ? "" : VIEW, away = home && !PAGES && !!BASE;
    if (NONE) { if (fail === "throw") throw new Error("No Mac paired yet."); return { ok: false, error: "No Mac paired yet." }; }
    try {
      r = await net(host, "/api/" + method, { method: "POST", cache: "no-store", headers, body: JSON.stringify({ args }) });
    } catch {
      return away ? { ok: false, error: GONE, offline: true } : unreachable(fail);
    }
    if (C.GATEWAY_STATUS.includes(r.status)) return away ? { ok: false, error: GONE, offline: true } : unreachable(fail);
    if (!away) {
      seen();
      if (conn.state().mode === "offline") kick(); // it answers again: resync now rather than at the next try
    }
    if (r.status === 401) return away ? { ok: false, error: SIGNED_OUT, signedOut: true } : signedOut(fail);
    if (r.status === 204) return undefined;
    let body = null;
    try { body = await r.json(); } catch { /* empty or not JSON */ }
    if (!r.ok) {
      const error = (body && body.error) || (r.status === 413 ? TOO_LARGE : `The Mac answered ${r.status}.`); // a 413 from the path between (no words of ours) reads the same
      if (fail === "throw") throw new Error(error);
      return { ok: false, error };
    }
    return body;
  }
  const fire = (method, args) => { call(method, args).catch(() => {}); };

  // The Mac's window layout is not the phone's; the theme is the phone's own once picked here.
  function phoneSettings(s) {
    const out = { ...(s && s.settings) };
    for (const k of MAC_ONLY) delete out[k];
    for (const k of LOCAL_SETTINGS) { const v = pref(k); if (v) out[k] = v; }
    keepLook(out);
    ever = true;
    if (DIRECT && !BASE && s && s.link && typeof s.link.me === "string" && s.link.me !== homeSaved) { homeSaved = s.link.me; keep(M.K.home, homeSaved); }
    if (BASE) return { ...s, settings: out, update: viewUpd(s && s.update) };
    return { ...s, settings: out };
  }
  let homeSaved = DIRECT ? raw(M.K.home) : null;
  // Updates are the Mac in view's (his 2026-12-19 8:14 AM CST report: viewing the Laptop, the page showed the desk
  // Mac's version and its Check went to the desk). Its page code is never this page's (the home Mac served this one),
  // so its page id is dropped: only a relaunch of that Mac's app is offered, never a reload of this page.
  const viewUpd = (u) => (u && typeof u === "object" ? { ...u, page: null } : u);

  // The first snapshot waits for the Mac: a page with no state has nothing to show.
  async function snapshot() {
    if (NONE) return new Promise(() => {}); // phone/pair.js draws the start screen
    for (let wait = 1000; ; wait = Math.min(wait * 2, 8000)) {
      let s;
      try { s = await call("snapshot", [], "throw"); } catch { await new Promise((r) => setTimeout(r, wait)); continue; }
      if (gate(s)) return new Promise(() => {}); // the page is leaving for the home Mac
      return phoneSettings(s);
    }
  }

  // ---------- events ----------

  let openedAt = null, quickDrops = 0, dropTimer = null;
  function connect() {
    if (es) es.close();
    if (NONE) return;
    if (dropTimer) { clearTimeout(dropTimer); dropTimer = null; }
    openedAt = Date.now();
    // PAGES: EventSource cannot send the token, so phone/sse.js reads the same stream over fetch (never a token in a URL).
    es = PAGES ? window.CRSse.open((signal) => net(VIEW, "/api/events", { cache: "no-store", signal, headers: { Accept: "text/event-stream" } }))
      : new EventSource(...(BASE ? [BASE + "/api/events", { withCredentials: true }] : ["/api/events"])); // the home Mac: the one-argument form, as always
    // A pushed state is the Mac answering with fresh state (open chats heal through catchUp): online, whatever a probe
    // said (his 12:17 AM CST 2026-12-19 report: the pill stayed while pushes drew every reply).
    es.addEventListener("state", (e) => {
      seen(); const s = phoneSettings(JSON.parse(e.data)); stateCbs.forEach((cb) => cb(s)); catchUp(s);
      if (conn.state().mode === "offline") { connNote("online by push"); conn.note({ type: "ok" }); }
    });
    es.addEventListener("transcript", (e) => { seen(); const t = JSON.parse(e.data); if (t.reset && !loaded.has(t.key)) pushed.add(t.key); hold(t.key, t.items, t.reset); transcriptCbs.forEach((cb) => cb(t)); });
    es.addEventListener("open", () => { seen(); connNote("stream open mode=" + conn.state().mode); if (conn.state().mode === "offline") kick(); });
    // Dropped (the Mac went away, the phone slept): the probe decides offline, signed out or a fresh resync.
    // A stream that keeps dying right after it opens waits longer each time (lib/conn.js streamRetry); closed meanwhile
    // so the browser's own retries do not loop underneath.
    es.onerror = () => {
      if (conn.state().mode !== "online" || dropTimer) return;
      const r = C.streamRetry(quickDrops, openedAt, Date.now());
      quickDrops = r.quickDrops;
      connNote("stream dropped lived=" + (Date.now() - openedAt) + " quick=" + r.quickDrops + " wait=" + r.wait);
      if (!r.wait) { kick(); return; }
      es.close();
      dropTimer = setTimeout(() => { dropTimer = null; if (conn.state().mode === "online") kick(); }, r.wait);
    };
  }

  // Catch-up: an open chat that stops getting its transcript pushes while state pushes keep coming (the user's 8:17 PM CST
  // 2026-11-10 screenshot: only the start of each turn showed) heals itself. Each state carries the newest item's seq
  // per lane (lastSeq); an open chat still behind it LAG_MS later is refetched like a resync does.
  const LAG_MS = 2000;
  const heldSeq = {}, heldLast = {}, macSeq = {}, lagTimers = {};
  function hold(key, items, reset) {
    const list = items || [], top = list.reduce((m, it) => Math.max(m, (it && it.seq) || 0), 0);
    heldSeq[key] = reset ? top : Math.max(heldSeq[key] || 0, top);
    if (list.length) heldLast[key] = JSON.stringify(list[list.length - 1]); else if (reset) delete heldLast[key];
  }
  // A refetch of the newest page (catch-up, resync) that still holds the phone's newest item sends only what came after
  // it, as a push would: a reset would drop the older pages the user scrolled into and lose the user's place (ruled 9:19 PM CST
  // 2026-11-10: the phone chat scrolled up on its own). No overlap (a gap over a page, the app restarted): a reset.
  async function refetch(key) {
    const last = heldLast[key], cursor = older[key];
    const page = await newest(key, true);
    const at = last ? page.findIndex((it) => JSON.stringify(it) === last) : -1;
    if (at < 0) return { key, items: page, reset: true };
    older[key] = cursor;
    return { key, items: page.slice(at + 1), reset: false };
  }
  const emit = (t) => { if (t.reset || t.items.length) transcriptCbs.forEach((cb) => cb(t)); };
  function catchUp(s) {
    const agents = (s && s.agents) || {};
    for (const key of loaded) {
      macSeq[key] = (agents[key] && agents[key].lastSeq) || 0;
      if (macSeq[key] <= (heldSeq[key] || 0) || lagTimers[key]) continue;
      lagTimers[key] = setTimeout(async () => {
        lagTimers[key] = null;
        if (macSeq[key] <= (heldSeq[key] || 0)) return;
        try { emit(await refetch(key)); } catch { /* the next state */ }
      }, LAG_MS);
    }
  }

  // The probe IS the resync: fresh reads redraw the page and the stream reopens. → a lib/conn.js outcome.
  async function probe() {
    if (NONE) return "ok"; // nothing to reach until a Mac is paired
    const ac = typeof AbortController === "function" ? new AbortController() : null;
    const t = ac ? setTimeout(() => ac.abort(), 6000) : null;
    const t0 = Date.now(), ms = () => Date.now() - t0;
    const end = (out, why) => { connNote("probe " + out + " " + why + " ms=" + ms()); probeStep = ""; return out; };
    probeStep = "snapshot"; probeAt = t0;
    let r;
    try {
      r = await net(VIEW, "/api/snapshot", { method: "POST", cache: "no-store", signal: ac ? ac.signal : undefined,
        headers: { "Content-Type": "application/json", "X-CR": "1", "X-CR-Auto": "1" }, body: "{\"args\":[]}" });
    } catch (e) { return end(C.classify({ threw: true, phoneOnline: navigator.onLine }), "snapshot " + (e && e.name === "AbortError" ? "timed-out" : "threw") + " phoneOnline=" + navigator.onLine); } finally { if (t) clearTimeout(t); }
    const out = C.classify({ status: r.status });
    if (out !== "ok") return end(out, "snapshot status=" + r.status);
    if (!r.ok) return end("app", "snapshot status=" + r.status);
    probeStep = "body";
    const tBody = ms();
    let s;
    try { s = await r.json(); } catch { return end("net", "body unreadable headers=" + tBody); }
    if (gate(s)) return end("app", "other phone api");
    s = phoneSettings(s);
    const tRead = ms();
    seen();
    document.documentElement.classList.remove("cr-signedout");
    connect();
    stateCbs.forEach((cb) => cb(s));
    for (const key of pushed) {
      if (loaded.has(key)) continue;
      if (key === openKey) loaded.add(key); else stale.add(key);
    }
    for (const key of loaded) {
      probeStep = "chat " + key;
      try { emit(await refetch(key)); } catch { /* the next resync */ }
    }
    return end("ok", "headers=" + tBody + " body=" + tRead + " chats=" + loaded.size);
  }

  // The connection's state, shown by reconnect.js (a "cr-conn" event on every change).
  // Offline: the stream is closed so the browser stops its own retries (the loop's backoff paces them).
  let lastMode = "online";
  const conn = C.createLoop({ probe, onChange: (st) => {
    // A miss while the probe is still running is the loop's 20 s cap: say which step it was waiting on.
    if (st.mode !== lastMode || st.mode === "offline") connNote("state " + st.mode + (st.reason ? " reason=" + st.reason + " try=" + st.attempt : "") + (st.mode === "offline" && probeStep ? " probe-still-at=" + probeStep + " for=" + (Date.now() - probeAt) : ""));
    lastMode = st.mode;
    if (st.mode === "online") connFlush();
    document.documentElement.classList.toggle("cr-restarting", st.mode === "restarting");
    if (st.mode === "offline" && es) es.close();
    if (st.mode === "signedout") { document.documentElement.classList.add("cr-signedout"); if (typeof window.crReauth === "function") window.crReauth(); }
    window.dispatchEvent(new CustomEvent("cr-conn", { detail: withHeard(st) }));
  } });
  // "as of": the last time anything came from the Mac (a pushed state counts, not only a probe).
  const withHeard = (st) => ({ ...st, lastSeen: Math.max(st.lastSeen || 0, heard || 0) || null });
  // An update relaunch has its own wait (update.js): no probing on top of it.
  const kick = () => (conn.state().mode === "restarting" ? Promise.resolve() : conn.kick());
  const resync = () => kick();

  // The newest page of a chat; older pages come with crOlder as the user scrolls up.
  async function newest(key, auto = false) {
    const p = await call("transcriptPage", [key, null, PAGE], "throw", auto);
    older[key] = p && p.more ? p.before : null;
    hold(key, (p && p.items) || [], true);
    return (p && p.items) || [];
  }
  // The page before the oldest item this phone holds for key: { items, more }, or null when there is none.
  async function olderPage(key) {
    if (older[key] === null || older[key] === undefined) return null;
    const p = await call("transcriptPage", [key, older[key], PAGE], "throw");
    older[key] = p && p.more ? p.before : null;
    return { items: (p && p.items) || [], more: older[key] !== null };
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && es) resync(); });
  if (typeof window.addEventListener === "function") window.addEventListener("online", () => { if (es) kick(); });

  // ---------- the chat the user is looking at ----------
  // The open chat counts as looked at only while the page is visible (SPEC "When statuses appear and clear"): reported
  // on open, on leaving (null), on hiding (null) and coming back, and every 45 s while it stays (main forgets it after
  // 2 min without one). Its own route (phoneFocus), so the Mac's focused pane is never touched.
  const BEAT_MS = 45000;
  let openKey = null, beat = null;
  function reportFocus() {
    clearTimeout(beat); beat = null;
    const visible = document.visibilityState === "visible";
    fire("phoneFocus", [openKey && visible ? openKey : null]);
    if (openKey && visible) beat = setTimeout(reportFocus, BEAT_MS);
  }
  document.addEventListener("visibilitychange", () => { if (openKey) reportFocus(); });

  // ---------- Run ----------
  // token -> the WebAuthn options its prepare returned (2 minutes, like the token). Face ID starts inside runStart's
  // first synchronous step, so the tap that called it still counts as the user's gesture.
  const runChecks = new Map(), RUN_CHECK_MS = 2 * 60 * 1000;
  // The same dance for a linked agent's block (phoneLinkRunPrepare / phoneLinkRunStart: the command runs on its own Mac).
  const runPrepare = (key, text) => runPrepareBy("phoneRunPrepare", key, text);
  const runStart = (token) => runStartBy("phoneRunStart", "runCancel", token);
  const linkRunPrepare = (key, text) => runPrepareBy("phoneLinkRunPrepare", key, text);
  const linkRunStart = (token) => runStartBy("phoneLinkRunStart", "linkRunCancel", token);
  async function runPrepareBy(route, key, text) {
    const r = await call(route, [key, text]);
    for (const [t, c] of runChecks) if (Date.now() - c.at > RUN_CHECK_MS) runChecks.delete(t);
    if (r && r.ok && r.webauthn) runChecks.set(r.token, { opts: r.webauthn, at: Date.now() });
    if (r && r.ok) delete r.webauthn;
    return r;
  }
  async function runStartBy(route, cancel, token) {
    const c = runChecks.get(token), opts = c && Date.now() - c.at <= RUN_CHECK_MS ? c.opts : null;
    runChecks.delete(token);
    if (!opts || !window.SimpleWebAuthnBrowser) return { ok: false, error: "That confirm expired. Press Run on the block again." };
    let assertion;
    try { assertion = await window.SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: opts }); } catch (e) {
      fire(cancel, [token]);
      const error = e && (e.name === "NotAllowedError" || e.name === "AbortError") ? "Face ID was cancelled or timed out." : String(e && e.message || e);
      return { ok: false, error };
    }
    return call(route, [token, assertion]);
  }

  // ---------- the account switch ----------
  // Like Run: the Face ID options for this switch's token are fetched before the user's tap (accountArm, re-armed by the flow
  // while Switch now shows), so Face ID starts inside accountSwitch's first synchronous step, from that tap.
  const acctChecks = new Map(), ACCT_CHECK_MS = 2 * 60 * 1000;
  async function accountArm(token) {
    const r = await call("phoneAccountCheck", [token]);
    if (r && r.ok && r.webauthn) { acctChecks.set(token, { opts: r.webauthn, at: Date.now() }); return { ok: true }; }
    return r || { ok: false, error: "The Mac did not answer." };
  }
  async function accountSwitch(token) {
    const c = acctChecks.get(token), opts = c && Date.now() - c.at <= ACCT_CHECK_MS ? c.opts : null;
    acctChecks.delete(token);
    if (!opts || !window.SimpleWebAuthnBrowser) return { ok: false, error: "Face ID wasn't ready. Wait a second and tap Switch now again." };
    let assertion;
    try { assertion = await window.SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: opts }); } catch (e) {
      const error = e && (e.name === "NotAllowedError" || e.name === "AbortError") ? "Face ID was cancelled or timed out." : String(e && e.message || e);
      return { ok: false, error };
    }
    return call("phoneAccountSwitch", [token, assertion]);
  }

  // Switch when the flush ends: the arm's Face ID check (an arm token's options) is fetched ahead of the user's tap
  // (accountArmFlushReady, re-fetched by the page while the button shows), so Face ID starts from that tap.
  let armChk = null;
  async function accountArmFlushReady(email) {
    const r = await call("phoneAccountArmCheck", [email]);
    if (r && r.ok && r.webauthn && r.token) { armChk = { email, token: r.token, opts: r.webauthn, at: Date.now() }; return { ok: true }; }
    return r || { ok: false, error: "The Mac did not answer." };
  }
  async function accountArmFlush(email) {
    const c = armChk && armChk.email === email && Date.now() - armChk.at <= ACCT_CHECK_MS ? armChk : null;
    armChk = null;
    if (!c || !window.SimpleWebAuthnBrowser) return { ok: false, error: "Face ID wasn't ready. Wait a second and tap again." };
    let assertion;
    try { assertion = await window.SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: c.opts }); } catch (e) {
      const error = e && (e.name === "NotAllowedError" || e.name === "AbortError") ? "Face ID was cancelled or timed out." : String(e && e.message || e);
      return { ok: false, error };
    }
    return call("phoneAccountArm", [c.token, assertion]);
  }

  // ---------- a thread agent's proposals ----------
  // Like the account switch: the card arms itself while it shows (proposalArm, re-armed by the page), so Face ID starts
  // inside proposalConfirm's first synchronous step, from the user's tap.
  const propChecks = new Map(), PROP_CHECK_MS = 2 * 60 * 1000;
  async function proposalArm(id, hash) {
    const r = await call("phoneProposalPrepare", [id, hash], "result", true);
    for (const [t, c] of propChecks) if (Date.now() - c.at > PROP_CHECK_MS) propChecks.delete(t);
    if (r && r.ok && r.webauthn && r.token) { propChecks.set(r.token, { opts: r.webauthn, at: Date.now() }); return { ok: true, token: r.token }; }
    // A kind of command the user approved before: no Face ID, the user's tap runs it (main re-checks the approval).
    if (r && r.ok && r.quick && r.token) { propChecks.set(r.token, { quick: true, at: Date.now() }); return { ok: true, token: r.token }; }
    return r || { ok: false, error: "The Mac did not answer." };
  }
  async function proposalConfirm(token) {
    const c = propChecks.get(token), opts = c && Date.now() - c.at <= PROP_CHECK_MS ? c.opts : null;
    propChecks.delete(token);
    if (c && c.quick && Date.now() - c.at <= PROP_CHECK_MS) return call("phoneProposalConfirm", [token, null]);
    if (!opts || !window.SimpleWebAuthnBrowser) return { ok: false, error: "Face ID wasn't ready. Wait a second and tap Confirm again." };
    let assertion;
    try { assertion = await window.SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: opts }); } catch (e) {
      fire("proposalCancel", [token]);
      const error = e && (e.name === "NotAllowedError" || e.name === "AbortError") ? "Face ID was cancelled or timed out." : String(e && e.message || e);
      return { ok: false, error };
    }
    return call("phoneProposalConfirm", [token, assertion]);
  }

  // ---------- attachments ----------

  const MAX_ATTACH = 50 << 20, TOO_LARGE = "Too large to send from the phone.";
  function base64Of(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).replace(/^data:[^,]*,/, ""));
      fr.onerror = () => reject(fr.error || new Error("Could not read the file."));
      fr.readAsDataURL(file);
    });
  }

  window.CR_PHONE = true;
  // A tapped alert is about the Mac that sent it, a deep link about the home Mac (SPEC "Each Mac sends its own alerts"):
  // another Mac than that one in view, the page goes to it first (OPENED sets the view on that load), never acting on
  // the Mac in view. mac: the sender's host; one not on this phone's list means home.
  window.crAwayHome = (suffix, mac) => {
    if (!DIRECT) return false;
    const want = typeof mac === "string" && mac !== HOME_HOST && macsNow().some((m) => m.host === mac) ? mac : "";
    if (want === VIEW) return false;
    keep(M.K.mac, null); conn.stop(); flipStash();
    location.replace(ROOT + suffix + (want ? (suffix.includes("?") ? "&" : "?") + "mac=" + encodeURIComponent(want) : ""));
    return true;
  };
  // Pull to refresh (phone.js): the same fresh reads as coming back to the page, the stream reopened; no page
  // reload, so the session stays. Resolves once the fresh state has been handed to the page.
  window.crResync = () => resync();
  window.crOlder = (key) => olderPage(key);
  // The wait for the relaunched Mac app (update.js, lib/updateplan.js): one probe, never the user's activity, never the
  // sign-in sheet. { run } once the server answers, { signedOut: true } on a 401 (it is up), null while it is down.
  window.crUpdateStatus = async () => {
    const ac = typeof AbortController === "function" ? new AbortController() : null;
    const t = ac ? setTimeout(() => ac.abort(), 2500) : null;
    try {
      const r = await net(VIEW, "/api/phoneUpdateStatus", { method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CR": "1", "X-CR-Auto": "1" }, body: "{\"args\":[]}", signal: ac ? ac.signal : undefined });
      if (r.status === 401) return { signedOut: true };
      if (!r.ok) return null; // tailscale's 502 while the Mac app is down
      const b = await r.json();
      return b && typeof b.run === "string" ? { run: b.run } : null;
    } catch { return null; } finally { clearTimeout(t); }
  };
  // The connection (lib/conn.js state): compose.js holds a Send while offline, reconnect.js draws the banner, update.js
  // marks a relaunch it asked for. tryNow: the user's "Try now".
  window.crConn = {
    offline: () => { const m = conn.state().mode; return m === "offline" || m === "restarting"; },
    state: () => withHeard(conn.state()),
    nextAt: () => conn.nextAt(),
    tryNow: () => conn.kick(),
    restarting: (on) => { conn.stop(); conn.note({ type: "restart", on: !!on }); if (!on) conn.kick(); },
  };
  // Presence (lib/presence.js; phone/presence.js beats it): the page's own report, never the user's activity. → { notes }
  window.crPresence = (visible, ago) => call("phonePresence", [visible === true, ago ?? null], "result", true);
  // The scroll trace (chat.js scrollTrace): lines batched, sent at most every 3 s, never the user's activity.
  const scrollLines = [];
  let scrollTimer = 0;
  window.crScrollNote = (line) => {
    if (scrollLines.length < 40) scrollLines.push(line);
    if (!scrollTimer) scrollTimer = setTimeout(() => { scrollTimer = 0; call("phoneScrollNote", [scrollLines.splice(0)], "result", true).catch(() => {}); }, 3000);
  };
  window.crHasOlder = (key) => older[key] !== null && older[key] !== undefined;
  // Lock-screen alerts (phone/alerts.js): the Mac's VAPID key and this phone's subscription. Phone only.
  window.crPush = {
    key: (endpoint) => call("pushKey", endpoint ? [endpoint] : [], "result", false, true),
    subscribe: (sub) => call("pushSubscribe", [sub], "result", false, true),
    unsubscribe: (endpoint) => call("pushUnsubscribe", [endpoint], "result", false, true),
    // The same at a direct Mac (SPEC "Each Mac sends its own alerts"): its alerts go to this phone's one subscription,
    // made with the home Mac's key, so the subscription carries `home`. → its answer, or null (not reached).
    at: async (host, name, args) => {
      if (!DIRECT || host === HOME_HOST || !okHost(host) || !["pushKey", "pushSubscribe", "pushUnsubscribe"].includes(name)) return null;
      try {
        const r = await net(host, "/api/" + name, { method: "POST", cache: "no-store",
          headers: { "Content-Type": "application/json", "X-CR": "1", "X-CR-Auto": "1" }, body: JSON.stringify({ args }) });
        if (!r.ok) return null;
        const b = await r.json();
        return b && typeof b === "object" ? b : null;
      } catch { return null; }
    },
  };
  // The phone's own Macs (phone/macs.js draws them). ask: one credentialed read of a Mac's snapshot, never the user's
  // activity → "ok" | "old" (another phone API: update it) | "signedout" (it answers; Face ID is next) | "off".
  // read: the same, keeping the snapshot for the one list's sections (phone/macs.js) → { a, snap }; host "" reads
  // the home Mac (this page's own origin) from a direct Mac's page.
  async function readMac(host) {
    const home = host === "";
    if (!DIRECT || (home && PAGES) || (!home && !okHost(host))) return { a: "off", snap: null };
    const ac = typeof AbortController === "function" ? new AbortController() : null;
    const t = ac ? setTimeout(() => ac.abort(), 6000) : null;
    try {
      const r = await net(host, "/api/snapshot", { method: "POST", cache: "no-store", signal: ac ? ac.signal : undefined,
        headers: { "Content-Type": "application/json", "X-CR": "1", "X-CR-Auto": "1" }, body: "{\"args\":[]}" });
      if (r.status === 401) return { a: "signedout", snap: null };
      if (!r.ok) return { a: "off", snap: null };
      const s = await r.json();
      if (home) return { a: "ok", snap: s }; // the home Mac served this page: its API is this page's
      if (M.sameApi(API_ID, s && s.phoneApi)) { if (oldNow()[host]) markOld(host, null); return { a: "ok", snap: s }; }
      markOld(host, s && s.phoneApi);
      return { a: "old", snap: null };
    } catch { return { a: "off", snap: null }; } finally { if (t) clearTimeout(t); }
  }
  const askMac = async (host) => (DIRECT && okHost(host) ? (await readMac(host)).a : "off");
  // phone/flip.js: the tank crosses the reload onto another Mac.
  const flipStash = () => { try { if (typeof window.crFlipStash === "function") window.crFlipStash(); } catch { /* the page starts plain */ } };
  const showHome = () => { if (DIRECT) keep(M.K.mac, null); if (VIEW) flipStash(); location.replace(ROOT); };
  window.crMac = {
    direct: DIRECT, pages: PAGES, api: API_ID, view: VIEW, base: BASE, home: HOME_HOST, okHost,
    macs: macsNow, old: oldNow,
    homeName: () => (DIRECT ? raw(M.K.home) || "" : ""),
    everState: () => ever,
    ask: askMac,
    read: readMac,
    // Show a direct Mac, even one that does not answer (his 2026-12-18: go straight to either Mac, offline too; its
    // kept rows show greyed). Never one on another phone API: that one opens through the home Mac.
    show: async (host) => { if (!DIRECT || !okHost(host)) return "off"; const a = await askMac(host); if (a !== "old") { keep(M.K.mac, host); flipStash(); location.replace(ROOT); } return a; },
    showHome,
    add: (mac) => {
      if (!DIRECT || !mac || !okHost(mac.host) || !M.NAME_RE.test(String(mac.name || ""))) return false;
      keep(M.K.macs, JSON.stringify(M.withMac(macsNow(), mac)));
      return true;
    },
    // Remove from this phone: its row, its marks and what was kept for it (drafts, held messages), and a sign-out on
    // that Mac (best effort, never waited on: an unreachable Mac's session still ends by itself, 2 hours idle, 3 AM).
    remove: (host) => {
      if (!DIRECT) return;
      if (host !== HOME_HOST && okHost(host)) {
        try { net(host, "/auth/logout", { method: "POST", headers: { "X-CR": "1" }, keepalive: true }).catch(() => {}); } catch { /* no sign-out: it ends by itself */ }
      }
      if (PAGES) keep(M.tokenKey(host), null);
      keep(M.K.macs, JSON.stringify(M.withoutMac(macsNow(), host)));
      keep(M.scopeKey(host), null);
      if (oldNow()[host]) markOld(host, null);
      try { const tag = "@" + host + "."; for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k && k.includes(tag)) localStorage.removeItem(k); } } catch { /* nothing kept */ }
      if (VIEW === host) showHome();
    },
  };
  window.cr = {
    snapshot,
    transcriptItems: (key) => { loaded.add(key); return newest(key); },
    transcriptPage: (key, before, count) => call("transcriptPage", [key, before, count], "throw"),
    olderHistory: async () => ({ more: false }), // the phone pages older sessions through transcriptPage (paging.js)
    searchChats: (query) => call("searchChats", [query], "throw"),
    dailyRecap: () => call("dailyRecap", [], "throw"),
    robots: () => call("robots", [], "throw"),
    // Linked Switchboards (reads and the user's message), through the Mac this phone is paired with. Linking and unlinking are the Mac's.
    linkSnapshot: (mac) => call("linkSnapshot", [mac], "result", true),
    linkItems: (key) => call("linkItems", [key], "throw"),
    linkPage: (key, before, count) => call("linkPage", [key, before ?? null, count], "throw"),
    linkSend: (key, text) => call("linkSend", [key, text]),
    linkAnswer: (key, fp, answer) => call("linkAnswer", [key, fp, answer]),
    linkMark: (key, what) => call("linkMark", [key, what]),
    // The message box of a linked agent's chat: the file is already on the home Mac (attachFile); its path goes on.
    linkCommands: (key) => call("linkCommands", [key], "throw"),
    linkAttach: (key, path) => call("linkAttach", [key, path]),
    linkSetMode: (key, mode) => call("linkSetMode", [key, mode]),
    linkSetModel: (key, alias) => call("linkSetModel", [key, alias]),
    linkRing: (key, word) => call("linkRing", [key, word]),
    // An email draft card in a linked agent's chat: reads by themselves while it shows; Send, Save and Discard are the user's taps.
    linkEmailDraft: (key, id, force) => call("linkEmailDraft", [key, id, force === true], "result", true),
    linkEmailDraftStatus: (key, id, focus) => call("linkEmailDraftStatus", [key, id, focus === true], "result", true),
    linkEmailSend: (key, id, opts) => call("linkEmailSend", [key, id, opts]),
    linkEmailDiscard: (key, id, why) => call("linkEmailDiscard", [key, id, why ?? ""]),
    // Run in a linked agent's chat: Face ID here, the command on the Mac that owns the agent.
    linkRunPrepare, linkRunStart,
    linkRunCancel: (token) => call("linkRunCancel", [token]),
    linkRuns: (key) => call("linkRuns", [key]),
    linkRunOutput: (key, id) => call("linkRunOutput", [key, id]),
    linkRunStop: (key, id) => call("linkRunStop", [key, id]),
    linkRunReply: (key, id, text, secret) => call("linkRunReply", secret ? [key, id, text, true] : [key, id, text]),
    linkUpdate: (mac) => call("linkUpdate", [mac]),
    linkUpdateAll: () => call("linkUpdateAll", []),
    linkOpenPairing: notHere, linkClosePairing: notHere, linkPair: notHere, linkUnlink: notHere, linkAgentSends: notHere, linkPhoneDirect: notHere,
    robotFix: (id) => call("robotFix", [id]),
    outsideAsk: (key) => call("outsideAsk", [key]),
    // The feeding leaderboard: the page's own reads and counts (a fish eating is never the user's activity).
    aquariumFed: () => call("aquariumFed", [], "result", true),
    aquariumEat: (counts) => call("aquariumEat", [counts], "result", true),
    aquariumFedImport: notHere,
    // Notes (SPEC "Notes"): the phone's Notes screen, the same list as the Mac's sidebar. The read is the screen's own.
    notes: () => call("notes", [], "result", true),
    noteAdd: (text) => call("noteAdd", [text]),
    noteEdit: (id, text) => call("noteEdit", [id, text]),
    noteTick: (id) => call("noteTick", [id]),
    noteDelete: (id) => call("noteDelete", [id]),
    notePutBack: (id) => call("notePutBack", [id]),
    noteRemove: (id) => call("noteRemove", [id]),
    noteWhen: (id, day) => call("noteWhen", [id, day || ""]),
    noteFor: (id, key) => call("noteFor", [id, key || ""]),
    noteSend: (id, key, word) => call("noteSend", [id, key, word || ""]),
    noteDone: (id, word) => call("noteDone", [id, word || ""]),
    robotLogs: notHere, // Show log is the Mac's Finder
    pageNoteShot: notHere, // page comments carry words only on the phone (no capture here)
    // Email draft cards: read while a card shows (automatic); Open in the mail app is a plain link here.
    emailDraft: (id, force) => call("emailDraft", [id, force === true], "result", true),
    emailDraftStatus: (id, focus) => call("emailDraftStatus", [id, focus === true], "result", true),
    emailDraftOpen: notHere,
    // Files in chat (SPEC "Files in chat"): info and text by id; the bytes are GET /api/file/<id> (the page's own <img>,
    // fetch and links). Open, Show in Finder and Save a copy are the Mac's; the phone shares or downloads instead.
    fileInfo: (id) => call("fileInfo", [id], "result", true),
    fileText: (id) => call("fileText", [id]),
    moveAct: notHere, // the move is a click at that Mac (SPEC "The move: the rows")
    fileOpen: notHere,
    fileReveal: notHere,
    fileSave: notHere,
    fileDownload: notHere,
    mailThreadOpen: notHere, // a plain link on the phone
    // Screenshots (SPEC "Screenshots" › Phone): the list carries no thumbnail bytes (GET /api/shot serves them); the
    // phone's taps are Keep, Unkeep, Delete and Send to. Open, Copy and Finder are the Mac's; no drag on the phone.
    shots: () => call("phoneShots", []),
    shotAct: (action, name, kept) => call("phoneShotAct", [action, name, kept === true]),
    shotDrag: () => {},
    // The user's tap: Send / Save as a draft and Discard (the signed-in session is the door).
    emailSend: (id, opts) => call("emailSend", [id, opts]),
    emailDiscard: (id, why) => call("emailDiscard", [id, why ?? ""]),
    // Browser live view: the page's own poll while it shows a browser (automatic, never the user's activity).
    browserFrame: (id, viewer, size, target, since) => call("browserFrame", [id, viewer, size, target ?? null, since], "result", true),
    browserUnwatch: (id, viewer) => { call("browserUnwatch", [id, viewer], "result", true).catch(() => {}); },
    browserInput: (id, viewer, target, ev) => call("browserInput", [id, viewer, target, ev], "result"),
    browserControl: (id, viewer, target, on) => call("browserControl", [id, viewer, target, on], "result"),
    browserDone: (id, viewer, target) => call("browserDone", [id, viewer, target], "result"),
    // The account switch: Prepare and the Face ID'd swap are the phone's own routes.
    accountPrepare: (email) => call("phoneAccountPrepare", [email]),
    accountSwitch, accountArm,
    accountCancel: () => call("accountCancel", []),
    accountDismiss: (what) => call("accountDismiss", [what]),
    accountSignIn: (email) => call("accountSignIn", [email]),
    accountAdd: (email) => call("accountAdd", [email]),
    accountSignInCode: (code) => call("accountSignInCode", [code]),
    accountSignInCancel: () => call("accountSignInCancel", []),
    // The first-open page is the Mac's own (a first open has no paired phone).
    onboardInstall: notHere, onboardSignIn: notHere, onboardSignInCode: notHere, onboardSignInCancel: notHere,
    onboardHooks: notHere, onboardFolders: notHere, onboardFolderSettings: notHere, onboardStart: notHere, onboardTrust: notHere,
    onboardChoose: notHere, onboardDeviceCheck: notHere, onboardDeviceSession: notHere, onboardDeviceSetUp: notHere,
    // Starting an agent is the Mac's own (its card says so on the phone).
    agentStart: notHere, agentTrust: notHere,
    accountAskAgain: (key) => call("accountAskAgain", [key]),
    accountSkip: (key, on) => call("accountSkip", [key, on !== false]),
    accountArmFlush, accountArmFlushReady,
    accountDisarm: () => call("accountDisarm", []),
    // A thread agent's proposals: the list is the pane's poll; Confirm is Face ID'd from the user's tap; Decline is the user's tap.
    proposals: () => call("proposals", [], "result", true),
    proposalArm, proposalConfirm,
    proposalCancel: (token) => call("proposalCancel", [token]),
    proposalDecline: (id, hash) => call("phoneProposalDecline", [id, hash]),
    proposalForget: (entryId) => call("proposalForget", [entryId]),
    commands: (key) => call("commands", [key], "throw"),
    // The phone's open chat (null: back to the list); never the Mac's focused pane.
    focus: (key) => {
      const k = typeof key === "string" ? key : null;
      if (k && stale.delete(k)) { loaded.add(k); refetch(k).then(emit).catch(() => { /* the next resync */ }); }
      if (k === openKey && (k ? beat : true)) return; openKey = k; reportFocus(); },
    markRead: (key) => fire("markRead", [key]),
    markUnread: (key) => fire("markUnread", [key]),
    snooze: (key) => fire("snooze", [key]),
    activity: () => fire("activity", []),
    setMuted: (key, muted) => fire("setMuted", [key, muted]),
    setSetting: (name, value) => {
      if (LOCAL_SETTINGS.includes(name)) { setPref(name, value); return; }
      if (MAC_ONLY.includes(name)) return;
      fire("setSetting", [name, value]);
    },
    onState: (cb) => { stateCbs.push(cb); if (!es) connect(); },
    onTranscript: (cb) => { transcriptCbs.push(cb); if (!es) connect(); },
    onShortcut: () => {}, // no ⌘W on a phone
    send: (key, text, opts) => call("send", opts ? [key, text, opts] : [key, text]),
    stop: (key) => call("stop", [key]),
    background: (key) => call("background", [key]),
    clearBox: (key) => call("clearBox", [key]),
    clearLane: (key) => call("clearLane", [key]),
    unholdClear: (key) => call("unholdClear", [key]),
    restartAgent: (key) => call("restartAgent", [key]),
    reconnectTools: (key, only) => call("reconnectTools", only ? [key, only] : [key]),
    setMode: (key, mode) => call("setMode", [key, mode]),
    setModel: (key, model) => call("setModel", [key, model]),
    setModelPin: (key, lock) => call("setModelPin", [key, !!lock]),
    answer: (key, fp, answer) => call("answer", [key, fp, answer]),
    // Run: the same confirm and panel as the Mac; Open in Terminal stays on the Mac.
    runPrepare, runStart,
    runCancel: (token) => call("runCancel", [token]),
    runs: (key) => call("runs", [key]),
    runOutput: (id) => call("runOutput", [id]),
    runStop: (id) => call("runStop", [id]),
    runReply: (id, text, secret) => call("runReply", secret ? [id, text, true] : [id, text]),
    runSentFull: (id) => call("runSentFull", [id]),
    runOpen: notHere,
    laneOpen: notHere,
    copy: async (text) => {
      const s = String(text ?? "");
      try { await navigator.clipboard.writeText(s); return { ok: true }; } catch { /* no async clipboard: the old way below */ }
      try { // a hidden, read-only text box selected and copied in the same tap
        const ta = document.createElement("textarea"); ta.value = s; ta.readOnly = true;
        ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none;font-size:16px";
        document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, s.length);
        const ok = document.execCommand("copy"); ta.remove();
        return ok ? { ok: true } : { ok: false, error: "Could not copy." };
      } catch { return { ok: false, error: "Could not copy." }; }
    },
    broadcast: (kind, text, keys, opts) => call("broadcast", opts ? [kind, text, keys, opts] : [kind, text, keys]),
    broadcasts: () => call("broadcasts", [], "throw"),
    broadcastSeen: (id, key) => fire("broadcastSeen", [id, key]),
    pickFiles: notHere,
    attachFile: async (file) => {
      // Over the Mac's limit (uploads.js MAX_BLOB): said at once with its size, never read and sent to be refused
      // (report 2026-12-13 7:38 AM CST: a long screen recording uploaded whole, then "The Mac answered 413").
      if (file && file.size > MAX_ATTACH) return { ok: false, error: `${file.name || "That file"} is ${Math.round(file.size / 1048576)} MB. The phone sends files up to ${MAX_ATTACH >> 20} MB.` };
      let b64;
      try { b64 = await base64Of(file); } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
      return call("attachBlob", [file.name || "photo", b64]);
    },
    // Voice dictation: the recording (a WAV's bytes) as base64 to the Mac in view, whose engine reads it.
    transcribe: async (bytes) => {
      let b64;
      try { b64 = await base64Of(new Blob([bytes])); } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
      return call("transcribe", [b64]);
    },
    pairPhone: notHere,
    forgetPhones: notHere,
    phones: notHere,
    forgetPhone: notHere,
    // The user's own mail sidebar's address carries its key: Settings on the Mac only.
    mailSidebar: notHere,
    mailSidebarRotate: notHere,
    inboxRuleStatus: notHere, // mail rules: Settings on the Mac only (code words never reach the phone)
    inboxRuleSet: notHere,
    inboxRuleClear: notHere,
    sideTankOpen: notHere,
    closeWindow: notHere,
    agentRename: notHere, agentsOrder: notHere, groupRename: notHere, // Settings › Agents is the Mac's
    sideTankSprites: notHere,
    sideTankGone: notHere,
    sideTankFollow: notHere,
    // Open on laptop: a link's long-press opens it there (linkmenu.js); setting the laptop up is the Mac's Settings only.
    laptopStatus: notHere,
    laptopSetup: notHere,
    laptopForget: notHere,
    laptopOpen: (url) => call("laptopOpen", [url]),
    linksStatus: notHere,
    linksSet: notHere,
    linksDefault: notHere,
    // The sidebar link goes to the Mac once; only dots come back.
    deskStatus: () => call("deskStatus", []),
    // Dev servers: the phone's page opens by link (devsrv.js, http://<its host>:<port>); Start and Stop are the Mac's.
    devStart: notHere, devStop: notHere, devOpen: notHere,
    deskSetLink: (text) => call("deskSetLink", [text]),
    deskClear: () => call("deskClear", []),
    // The Inbox pane's Sidebar chat section: the page's own poll while the pane is open (automatic, never the user's activity).
    sidebarChat: (id) => call("sidebarChat", [id ?? null], "result", true),
    // The native Inbox view: its reads are the page's own (automatic, never the user's activity); the writes are the user's taps.
    inboxDesk: () => call("inboxDesk", [], "result", true),
    inboxBatch: (id) => call("inboxBatch", [id], "result", true),
    inboxPeek: (id) => call("inboxPeek", [id], "result", true),
    inboxNext: () => call("inboxNext", [], "result", true),
    inboxDrafts: () => call("inboxDrafts", [], "result", true),
    inboxList: () => call("inboxList", [], "result", true),
    inboxSay: (text, thread, files) => call("inboxSay", [text, thread ?? null, files ?? null]),
    inboxSteps: (key) => call("inboxSteps", [key], "result", true),
    inboxModel: (thread, model) => call("inboxModel", [thread ?? null, model]),
    inboxClear: (thread) => call("inboxClear", [thread ?? null]),
    inboxStop: (thread) => call("inboxStop", [thread ?? null]),
    // bytes: an ArrayBuffer, sent as base64 in the JSON body (the route's own 15 MB cap).
    inboxUpload: (thread, name, bytes) => {
      const u = new Uint8Array(bytes); let bin = "";
      for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
      return call("inboxUpload", [thread ?? null, name, btoa(bin)]);
    },
    inboxAnswer: (id, choice, skip) => call("inboxAnswer", [id, choice, skip || []]),
    inboxAct: (id, action) => call("inboxAct", [id, action]),
    onDeepLink: () => {}, // the phone reads its own #open= (links.js); controlroom:// is the Mac's
    // The self-check: its banner's tap (the stored result), Check now (his 2026-12-12) and ×; the fixes live in the Mac's Settings.
    whatsNew: () => call("whatsNew", []), // Settings › About
    selfCheckView: () => call("selfCheckView", []),
    selfCheckDetails: notHere,
    selfCheckRun: () => call("selfCheckRun", []),
    selfCheckKeeper: (id) => call("selfCheckKeeper", [id]), // "Send to <keeper>": a lane send, like the phone's own
    selfCheckReviewed: notHere,
    claudeAct: (act) => call("claudeAct", [act]), // the Claude Code card: update / switch / restart, fixed commands on the Mac
    // Settings › Claude Code updates (Off / Stable / Latest) is the Mac's Settings only.
    claudeUpdates: notHere,
    claudeUpdatesSet: notHere,
    selfCheckDismiss: (runId) => fire("selfCheckDismiss", [runId]),
    // Updates (update.js): the user's tap on "Update" when the Mac's main is newer asks the Mac to relaunch (the same
    // function as the Mac's button); a page-only update is this page's own reload. The × is kept on the phone.
    // All three go to the Mac in view.
    updateApply: () => call("phoneUpdateApply", []),
    updateFetch: () => call("phoneUpdateFetch", []), // "Update available": the Mac pulls and rebuilds
    updateCheck: () => call("phoneUpdateCheck", []) // Settings › Updates: the Mac checks now
      .then((r) => (BASE && r && r.update && typeof r.update === "object" ? { ...r, update: viewUpd(r.update) } : r)),
    updateDismiss: () => {},
    settingsRestart: notHere, // "Settings changed" shows on the Mac only
    onUpdating: () => {}, // the Mac window's own signal; the phone shows its overlay from its own tap
    updateShown: () => {}, // the Mac window's handshake with its own main
    updateSettled: () => {},
    updateHandoff: () => Promise.resolve(null), // the phone hands over through sessionStorage (it reloads itself)
  };
})();
