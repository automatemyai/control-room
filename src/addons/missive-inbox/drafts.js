"use strict";
// The missive-inbox add-on's Drafts read, step (5): the user's Drafts
// mailbox from Missive's REST API with their own token (key.js), then each conversation's newest draft. Read only when
// the page asks (its Drafts tab is open), at most every 2 min; a draft is read again only when its conversation's
// last_activity_at moves, 3 at once (Missive allows 5 per token, shared with the user's other tools and the Inbox
// watch). A 429 holds for its Retry-After. Read only: never sends, edits or deletes a draft.
// 🚨 The token rides only in the Authorization header. Never logged (a failure logs its status or the error's name),
// never returned to a page, never kept here past one read.

const D = require("./lib-drafts");
const { holdFor } = require("./watch");

const TIMEOUT_MS = 10 * 1000;
const AT_ONCE = 3;
const FAKE = [ // the dev snapshot's Drafts (no token, no network)
  { id: "fake-d1", subject: "Re: Quote for the spring cleanup", to: "Dana Ruiz", preview: "Thanks Dana, that works for us. Can your crew start the week of the 9th?" },
  { id: "fake-d2", subject: "Welcome aboard", to: "Sam Lee, Priya Patel", preview: "Glad to have you both. Your first week looks like this:" },
];
const WHY = {
  refused: "Missive refused the token. Paste a new one in Settings › Missive.",
  busy: "Missive asked us to slow down. Drafts will refresh shortly.",
  failed: "Couldn't reach Missive.",
};

// deps: { tokens (core tokenfile: exists(), peek()), fetch, now(), log(line), fake }
function createMissiveDrafts({ tokens, fetch, now = Date.now, log = (m) => console.error("missive-inbox: " + m), fake = false }) {
  let rows = null;          // the last good read's rows, newest first, or null before one
  let at = null;            // when that read finished
  let last = 0;             // when the last read started
  let busy = false;
  let why = "";             // the last read's failure, for the page
  let lastLog = "";
  let holdUntil = 0;
  let cache = new Map();    // conversation id → { stamp, draft }: a draft is read again only when its stamp moves
  const fakeRows = fake ? (() => { const t = now(); return FAKE.map((x, i) => ({ ...x, at: t - (i + 1) * 26 * 60000 })); })() : null;

  async function get(url, token) {
    const res = await fetch(url, { headers: { accept: "application/json", authorization: `Bearer ${token}` },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status === 429) holdUntil = now() + holdFor(res);
    if (!res.ok) return { status: res.status };
    try { return { json: await res.json() }; } catch { return { error: "not an answer" }; }
  }

  function fail(kind, detail) {
    why = WHY[kind] || WHY.failed;
    if (detail !== lastLog) log(`drafts read failed (${detail})`);
    lastLog = detail;
  }
  const kindOf = (r) => (r.status === 401 || r.status === 403 ? "refused" : r.status === 429 ? "busy" : "failed");

  async function refresh() {
    const token = tokens.peek();
    if (!token) return;
    busy = true;
    last = now();
    try {
      const r = await get(D.listUrl(), token);
      const convs = r.json ? D.parseList(r.json) : null;
      if (!convs) { fail(r.status ? kindOf(r) : "failed", r.status ? `answered ${r.status}` : r.error); return; }
      const next = new Map();
      const due = [];
      for (const c of convs) {
        const had = cache.get(c.id);
        if (had && had.stamp === c.stamp) next.set(c.id, had); else due.push(c);
      }
      let stop = null;
      let i = 0;
      async function worker() {
        while (!stop && i < due.length) {
          const c = due[i++];
          const d = await get(D.draftUrl(c.id), token);
          if (d.json) { const draft = D.parseDraft(d.json); if (draft) next.set(c.id, { stamp: c.stamp, draft }); continue; }
          if (d.status === 401 || d.status === 403 || d.status === 429) { stop = d; break; }
          const had = cache.get(c.id); // one row's failure: keep what it said before, else the conversation's own
          if (had) next.set(c.id, had);
        }
      }
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, due.length) }, worker));
      if (stop) { fail(kindOf(stop), `answered ${stop.status}`); return; }
      if (tokens.peek() !== token) return; // removed or replaced meanwhile: dropped
      cache = next;
      rows = convs.map((c) => D.row(c, (next.get(c.id) || {}).draft));
      at = now();
      why = "";
      lastLog = "";
    } catch (e) {
      fail("failed", (e && e.name) || "error");
    } finally { busy = false; }
  }

  return {
    // The page's read, both doors: { ok, drafts (rows | null before a read), reading, error, at }. A stale list starts a
    // read in the background; the page asks again while `reading` is true.
    read() {
      if (fake) return { ok: true, drafts: fakeRows, reading: false, error: "", at: now() };
      if (!tokens.exists()) return { ok: false, error: "Add your Missive API token in Settings › Missive." };
      const t = now();
      if (!busy && t >= holdUntil && (!last || t - last >= D.EVERY_MS) && tokens.peek()) refresh().catch(() => {});
      return { ok: true, drafts: rows, reading: busy, error: why, at };
    },
    // A token saved or removed: forget everything, so the next read starts fresh.
    changed() { rows = null; at = null; last = 0; why = ""; holdUntil = 0; cache = new Map(); },
  };
}

module.exports = { createMissiveDrafts, EVERY_MS: D.EVERY_MS, AT_ONCE, FAKE };
