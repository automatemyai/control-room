"use strict";
// The missive-inbox add-on's Inbox watch, step (3): the user's
// Inbox from Missive's REST API with their own token (key.js), every 60 s while a door is looked at and every 5 min
// otherwise, up to 10 pages of 50 one after another (Missive allows 5 at once per token, shared with the user's other
// tools). A 429 holds for its Retry-After. Read only: never sends, closes or deletes.
// 🚨 The token rides only in the Authorization header. Never logged (a failure logs its status or the error's name),
// never in the snapshot (view() is { count, more, subtitle, at }), never kept here past one read.

const W = require("./lib-watch");

const CHECK_MS = 5 * 1000;   // how often the clock is looked at; reads stay W.intervalMs apart
const TIMEOUT_MS = 10 * 1000;
const HOLD_MS = 5 * 60 * 1000;
const HOLD_MAX_MS = 15 * 60 * 1000;
const FAKE_ITEMS = [ // the dev snapshot's Inbox (no token, no network)
  { id: "fake-1", subject: "Re: Quote for the spring cleanup", author: "Dana Ruiz", at: null, guest: false },
  { id: "fake-2", subject: "Invoice #2291", author: "Northside Supply", at: null, guest: false },
  { id: "fake-3", subject: "", author: "", at: null, guest: true },
  { id: "fake-4", subject: "Welcome to the team", author: "Sam Lee", at: null, guest: false },
];

// deps: { tokens (core tokenfile: exists(), peek(), state()), fetch, onChange(), visible() (the Mac window is on screen),
// phone() (a phone page is open), now(), log(line), fake }
function createMissiveWatch({ tokens, fetch, onChange = () => {}, visible = () => false, phone = () => false, now = Date.now,
  log = (m) => console.error("missive-inbox: " + m), fake = false }) {
  let state = W.initial();
  let items = [];     // the last good read's conversations, newest first
  let last = 0;       // when the last read started
  let busy = false;
  let lastErr = "";
  let shown = "";
  let timer = null;
  let holdUntil = 0;
  const fakeView = fake ? (() => { const t = now(); const it = FAKE_ITEMS.map((x, i) => ({ ...x, at: t - (i + 1) * 47 * 60000 }));
    return { items: it, view: W.view(W.onRead(W.initial(), it, false, t)) }; })() : null;

  function current() {
    if (fake) return fakeView.view;
    if (!tokens.exists()) return null;
    return W.view(state, { tokenState: tokens.peek() ? "ok" : tokens.state() });
  }
  function changed() {
    const v = JSON.stringify(current());
    if (v !== shown) { shown = v; onChange(); }
  }
  function fail(why, kind) {
    state = W.onFail(state, kind);
    if (why !== lastErr) log(`read failed (${why})`);
    lastErr = why;
  }

  // One page → { page } | { status } | { error }.
  async function readPage(token, until) {
    const res = await fetch(W.pageUrl(until), { headers: { accept: "application/json", authorization: `Bearer ${token}` },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status === 429) holdUntil = now() + holdFor(res);
    if (!res.ok) return { status: res.status };
    let p = null;
    try { p = W.parsePage(await res.json()); } catch { p = null; }
    return p ? { page: p } : { error: "not an answer" };
  }

  async function tick({ force = false } = {}) {
    if (fake || busy) return;
    if (!tokens.exists()) { state = W.initial(); items = []; last = 0; changed(); return; }
    const token = tokens.peek();
    if (!token) { changed(); return; }
    const t = now();
    if (t < holdUntil) return;
    if (!force && last && t - last < W.intervalMs({ visible: !!visible(), phone: !!phone() })) return;
    last = t;
    busy = true;
    try {
      const pages = [];
      let until = null, more = false, bad = null;
      for (let i = 0; i < W.MAX_PAGES; i++) {
        const r = await readPage(token, until);
        if (!r.page) { bad = r; break; }
        pages.push(r.page);
        if (r.page.last) break;
        if (i === W.MAX_PAGES - 1) more = true;
        until = r.page.oldest;
      }
      if (bad) {
        const refused = bad.status === 401 || bad.status === 403;
        fail(bad.status ? `answered ${bad.status}` : bad.error, refused ? "refused" : "");
      } else if (tokens.peek() === token) { // removed or replaced meanwhile: dropped
        items = W.merge(pages);
        state = W.onRead(state, items, more, now());
        lastErr = "";
      }
    } catch (e) {
      fail((e && e.name) || "error");
    } finally { busy = false; }
    changed();
  }

  return {
    view: current,
    tick,
    // The Inbox list, newest first: { id, subject, author, at, guest }. For the page's pane (step 4), never the snapshot.
    items: () => (fake ? fakeView.items : !tokens.exists() ? [] : items),
    // A token saved or removed: read now, whatever the cadence.
    changed: () => { if (!fake) { state = W.initial(); items = []; last = 0; holdUntil = 0; Promise.resolve(tick({ force: true })).catch(() => {}); } },
    start() { if (!timer && !fake) { tick(); timer = setInterval(tick, CHECK_MS); } },
    stop() { clearInterval(timer); timer = null; },
  };
}

// Retry-After in seconds, within (0, 15 min]; else 5 min.
function holdFor(res) {
  const v = Number(res.headers && typeof res.headers.get === "function" ? res.headers.get("retry-after") : NaN);
  return v > 0 ? Math.min(v * 1000, HOLD_MAX_MS) : HOLD_MS;
}

module.exports = { createMissiveWatch, holdFor, CHECK_MS, HOLD_MS, HOLD_MAX_MS, FAKE_ITEMS };
