"use strict";
// The link's calling side, in main (SPEC "Linked Switchboards"): for each saved peer, one event stream to that Mac's
// link door and a read of its snapshot when it says its state moved. What the picker shows of a linked Mac (online,
// last seen, how many agents wait on the user) comes from here; a linked Mac's agents never enter this Mac's own list.
// Offline is each Mac's own call: no beat for 30 s. Back online: the snapshot is read again, whole, never replayed.
// A 401 means the other Mac unlinked: that peer stops being tried and reads `gone` until it is removed or paired again.
// A message to a linked Mac's agent (send): one POST, never retried here. No answer after it went out is said as
// "may not have been sent", never as offline, so the user looks before sending twice. Each try is logged by size and
// hash, never its words. A Mac on an older protocol is never sent to: the user is told to update it.
// An answer to a linked Mac's card (answer): the same one POST, never retried, with the same three doubts in its own words.
// The user's tap on Update for a linked Mac (update): one POST with no arguments, never retried. That Mac's own update
// status (`upd`) is read with every snapshot refresh; a Mac that has no such read answers 403 and is not asked again
// until its stream opens anew (it may have been updated by then).
// The user's Run in a linked agent's chat (run): each of its calls is one POST, never retried, and not tried at all
// while that Mac is known to be offline or on an older protocol. A start that got no answer is said as "may have
// started", never as offline, so the user looks before running twice.
// The message box of a linked agent's chat (box): its commands, a file, Mode and Model, each one POST, never retried,
// not tried while that Mac is known to be offline. A Mac from before these calls refuses them (403): "update it first".
// 🚨 The pair key goes out only in the Authorization header to that peer's own https address. Never logged, never in view().
// A door never redirects: a redirect is an error here, so a code or a key is never sent on to another address.
// deps: { store (store.js), me() → { name, host }, fetch?, now?, onChange?(), base?(peer) → its address (tests),
//         retryMs?, refreshMs?, offlineMs?, callMs?, sendMs?, answerMs?, agentMs?, updateMs?, log? }
//         fastMs?, lookMs?, statusMs? }
// (a run's start waits runStartMs: runs.js)
// How often a Mac that keeps changing is read: once per refreshMs, or once per fastMs while the user looks at it
// (`looked`: a window or the phone asked for its rows or a chat in the last lookMs). Its update status, a second
// request, is read at most once per statusMs, and at once after the user's tap on Update.

const fs = require("fs");
const L = require("./lib");
const AS = require("./lib-agentsend");

function createLinkClient({ store, me, fetch: fetchFn = globalThis.fetch, now = Date.now, onChange = () => {}, base = (p) => "https://" + p.host,
  retryMs = 5000, refreshMs = 3000, fastMs = 1000, lookMs = 15 * 1000, statusMs = refreshMs, offlineMs = L.OFFLINE_MS, callMs = 8000, sendMs = 90 * 1000, answerMs = 45 * 1000, fileMs = 30 * 1000, agentMs = 25 * 1000, mailMs = 120 * 1000, updateMs = 45 * 1000, log = (m) => console.log("link: " + m) }) {
  const watchers = new Map(); // peer key → { peer, seenAt, quiet, proto, gone, snapshot, abort, timers… }
  let stopped = true;
  const changed = () => { try { onChange(); } catch { /* the push is best effort */ } };
  const headers = (peer, body) => ({ "X-CR-Link": "1", ...(peer ? { Authorization: "Bearer " + peer.key } : {}), ...(body ? { "Content-Type": "application/json" } : {}) });
  const timer = (fn, ms) => { const t = setTimeout(fn, ms); if (t.unref) t.unref(); return t; };

  // One POST to a Mac's link door. → { status, body } (body: the JSON answer, or null) ; throws when unreachable.
  async function post(url, peer, body, ms = callMs) {
    const res = await fetchFn(url, { method: "POST", headers: headers(peer, true), body: JSON.stringify(body || {}), redirect: "error", signal: AbortSignal.timeout(ms) });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    return { status: res.status, body: data };
  }

  // A look-only read on a linked Mac. → { ok: true, result } · { ok: false, error, offline?, gone? }
  async function call(name, method, args = []) {
    const peer = L.peerNamed(store.peers(), name);
    if (!peer) return { ok: false, error: "That Mac isn't linked." };
    const w = watchers.get(peer.key);
    let r;
    try { r = await post(`${base(peer)}/link/call/${method}`, peer, { args }); } catch { return { ok: false, offline: true, error: `${peer.name} is offline.` }; }
    if (w && r.body && Number.isFinite(r.body.proto)) w.proto = r.body.proto;
    if (r.status === 401) { if (w) gone(w); return { ok: false, gone: true, error: `${peer.name} is no longer linked to this Mac.` }; }
    if (r.status !== 200 || !r.body || r.body.ok !== true) return { ok: false, error: (r.body && typeof r.body.error === "string" && r.body.error) || `${peer.name} could not answer.` };
    return { ok: true, result: r.body.result };
  }

  // The user's message to an agent on a linked Mac. → { ok: true } · { ok: false, error, away?, unsure?, update?, gone? }
  // (error: the words as the text box shows them). `key`: the agent's own key on that Mac. `away`, never `offline`:
  // on the phone `offline` means the phone lost its own Mac, and that send is held to go by itself later.
  async function send(name, key, text) {
    const peer = L.peerNamed(store.peers(), name);
    if (!peer) return { ok: false, error: "That Mac isn't linked." };
    if (!L.sendArgs([key, text])) return { ok: false, error: "That can't be sent over the link." };
    const w = watchers.get(peer.key);
    const old = (p) => Number.isFinite(p) && p < L.PROTO;
    const done = (how, out) => { log(`message to ${peer.name}: ${how}, ${L.sendMark(text)}, to ${key}`); return out; };
    if (w && old(w.proto)) return done("not tried (that Mac needs an update)", { ok: false, update: true, error: L.sendUpdate(peer.name) });
    const wasOn = !!(w && Number.isFinite(w.seenAt) && now() - w.seenAt < offlineMs && !w.gone);
    let r;
    try { r = await post(`${base(peer)}/link/call/send`, peer, { args: [key, text] }, sendMs); } catch (e) {
      // Timed out, or cut while that Mac was answering beats: the request may have arrived.
      if ((e && e.name === "TimeoutError") || wasOn) return done("no answer", { ok: false, unsure: true, error: L.sendUnsure(peer.name) });
      return done("offline", { ok: false, away: true, error: L.sendOffline(peer.name) });
    }
    const b = r.body;
    if (w && b && Number.isFinite(b.proto)) w.proto = b.proto;
    if (r.status === 401) { if (w) gone(w); return done("refused (unlinked)", { ok: false, gone: true, error: `${peer.name} is no longer linked to this Mac.` }); }
    if (b && old(b.proto)) return done("refused (that Mac needs an update)", { ok: false, update: true, error: L.sendUpdate(peer.name) });
    const said = (o) => (o && typeof o.error === "string" && o.error) || `${peer.name} could not answer.`;
    if (r.status !== 200 || !b || b.ok !== true) return done(`refused (${r.status})`, { ok: false, error: said(b) });
    if (!b.result || b.result.ok !== true) return done("refused", { ok: false, error: said(b.result) });
    return done("sent", { ok: true });
  }

  // The user's answer to a card of an agent on a linked Mac. → { ok: true, moved } · { ok: false, error, away?,
  // unsure?, update?, gone? }. `fp`: the card's fingerprint from that Mac's snapshot; that Mac checks it against its screen.
  async function answer(name, key, fp, ans) {
    const peer = L.peerNamed(store.peers(), name);
    if (!peer) return { ok: false, error: "That Mac isn't linked." };
    const args = L.answerArgs([key, fp, ans]);
    if (!args) return { ok: false, error: "That can't be answered over the link." };
    const w = watchers.get(peer.key);
    const old = (p) => Number.isFinite(p) && p < L.PROTO;
    const done = (how, out) => { log(`card answer to ${peer.name}: ${how}, ${L.answerMark(args[2])}, to ${key}`); return out; };
    if (w && old(w.proto)) return done("not tried (that Mac needs an update)", { ok: false, update: true, error: L.answerUpdate(peer.name) });
    const wasOn = !!(w && Number.isFinite(w.seenAt) && now() - w.seenAt < offlineMs && !w.gone);
    let r;
    try { r = await post(`${base(peer)}/link/call/answer`, peer, { args }, answerMs); } catch (e) {
      if ((e && e.name === "TimeoutError") || wasOn) return done("no answer", { ok: false, unsure: true, error: L.answerUnsure(peer.name) });
      return done("offline", { ok: false, away: true, error: L.answerOffline(peer.name) });
    }
    const b = r.body;
    if (w && b && Number.isFinite(b.proto)) w.proto = b.proto;
    if (r.status === 401) { if (w) gone(w); return done("refused (unlinked)", { ok: false, gone: true, error: `${peer.name} is no longer linked to this Mac.` }); }
    if (b && old(b.proto)) return done("refused (that Mac needs an update)", { ok: false, update: true, error: L.answerUpdate(peer.name) });
    const said = (o) => (o && typeof o.error === "string" && o.error) || `${peer.name} could not answer.`;
    if (r.status !== 200 || !b || b.ok !== true) return done(`refused (${r.status})`, { ok: false, error: said(b) });
    if (!b.result || b.result.ok !== true) return done("refused", { ok: false, error: said(b.result) });
    return done(b.result.moved === false ? "not taken" : "answered", { ok: true, moved: b.result.moved !== false });
  }

  // One agent's message to an agent on a linked Mac (agentsend.js names the sender and logs it). One POST, never
  // retried, and not tried at all while that Mac is known to be offline. → { ok: true } · { ok: false, error, unsure? }
  async function agentSend(name, to, from, text) {
    const peer = L.peerNamed(store.peers(), name);
    if (!peer) return { ok: false, error: AS.WORDS.notLinked(String(name)) };
    if (!AS.agentArgs([to, from, text])) return { ok: false, error: AS.WORDS.text };
    const w = watchers.get(peer.key);
    const wasOn = !!(w && Number.isFinite(w.seenAt) && now() - w.seenAt < offlineMs && !w.gone);
    // Heard from before and quiet now: refused here, with no try. A request left waiting on a sleeping Mac could
    // land when it wakes, and an instruction that arrives late is worse than one not sent (ruled 2026-12-12).
    if (w && !w.gone && Number.isFinite(w.seenAt) && !wasOn) return { ok: false, error: AS.WORDS.away(peer.name) };
    let r;
    try { r = await post(`${base(peer)}/link/call/${AS.CALL}`, peer, { args: [to, from, text] }, agentMs); } catch (e) {
      if ((e && e.name === "TimeoutError") || wasOn) return { ok: false, unsure: true, error: AS.WORDS.unsure(peer.name) };
      return { ok: false, error: AS.WORDS.away(peer.name) };
    }
    const b = r.body;
    if (r.status === 401) { if (w) gone(w); return { ok: false, error: `${peer.name} is no longer linked to this Mac.` }; }
    const said = (o) => (o && typeof o.error === "string" && o.error) || `${peer.name} could not answer.`;
    if (r.status !== 200 || !b || b.ok !== true) return { ok: false, error: said(b) };
    if (!b.result || b.result.ok !== true) return { ok: false, error: said(b.result) };
    return { ok: true };
  }

  // The user's tap on Update for a linked Mac: that Mac gets its own newest release and starts again as it. The
  // request names nothing. → { ok: true, state, version } · { ok: false, error, away?, unsure?, update?, gone? }
  async function update(name) {
    const peer = L.peerNamed(store.peers(), name);
    if (!peer) return { ok: false, error: "That Mac isn't linked." };
    const w = watchers.get(peer.key);
    const done = (how, out) => { log(`update to ${peer.name}: ${how}`); return out; };
    const wasOn = !!(w && Number.isFinite(w.seenAt) && now() - w.seenAt < offlineMs && !w.gone);
    // Heard from before and quiet now: no try. A request left waiting on a sleeping Mac could start an update when it wakes.
    if (w && !w.gone && Number.isFinite(w.seenAt) && !wasOn) return done("offline", { ok: false, away: true, error: L.updateOffline(peer.name) });
    let r;
    try { r = await post(`${base(peer)}/link/call/${L.UPDATE[0]}`, peer, { args: [] }, updateMs); } catch (e) {
      if ((e && e.name === "TimeoutError") || wasOn) return done("no answer", { ok: false, unsure: true, error: L.updateUnsure(peer.name) });
      return done("offline", { ok: false, away: true, error: L.updateOffline(peer.name) });
    }
    const b = r.body;
    if (w && b && Number.isFinite(b.proto)) w.proto = b.proto;
    if (r.status === 401) { if (w) gone(w); return done("refused", { ok: false, gone: true, error: `${peer.name} is no longer linked to this Mac.` }); }
    // A Mac from before this route answers its usual 403: it takes this one update by hand. A 403 for where the
    // request came from (door.js notFrom) says nothing of its age: its own words, and no "update it there".
    if (r.status === 403 && /^Not from /.test(String((b && b.error) || ""))) return done("refused (address)", { ok: false, error: L.updateNotFrom(peer.name) });
    if (r.status === 403) return done("refused", { ok: false, update: true, error: L.updateOld(peer.name) });
    const said = (o) => (o && typeof o.error === "string" && o.error) || `${peer.name} could not answer.`;
    if (r.status !== 200 || !b || b.ok !== true) return done("refused", { ok: false, error: said(b) });
    if (!b.result || b.result.ok !== true || !L.UPDATE_ANSWERS.includes(b.result.state)) return done("refused", { ok: false, error: said(b.result) });
    // It took the tap: what the row held from before (a "failed" from its last try) is no longer where it stands.
    // Said here, at once, so Update all never reads the old state before the next status read lands.
    if (w && w.upd && b.result.state !== "current") { w.upd = { ...w.upd, state: b.result.state === "restarting" ? "restarting" : "working", error: "" }; changed(); }
    if (w) { w.statusAt = null; refreshSoon(w, 0); }
    return done("asked", { ok: true, state: b.result.state, version: L.versionOf(b.result.version) });
  }

  // One call of a run on a linked Mac (lib.js RUN). → what that Mac's own run call answered ({ ok: true, … } or its
  // refusal { ok: false, error }), or this side's { ok: false, error, away?, unsure?, update?, gone? }.
  // `start`: the call that starts the command, so no answer after it went out is `unsure`. `words`: "run" for a
  // call the user made to run something (the refusals say nothing ran), else plain.
  async function runCall(name, method, args, { start = false, words = "plain", ms = callMs } = {}) {
    const peer = L.peerNamed(store.peers(), name);
    if (!peer) return { ok: false, error: "That Mac isn't linked." };
    const list = L.runArgs(method, args);
    if (!list) return { ok: false, error: "That can't be run over the link." };
    const w = watchers.get(peer.key);
    const old = (p) => Number.isFinite(p) && p < L.PROTO;
    const offline = () => ({ ok: false, away: true, error: words === "run" ? L.runOffline(peer.name) : `${peer.name} is offline.` });
    if (w && old(w.proto)) return { ok: false, update: true, error: L.runUpdate(peer.name) };
    const wasOn = !!(w && Number.isFinite(w.seenAt) && now() - w.seenAt < offlineMs && !w.gone);
    // Heard from before and quiet now: no try. A start left waiting on a sleeping Mac could run when it wakes.
    if (w && !w.gone && Number.isFinite(w.seenAt) && !wasOn) return offline();
    let r;
    try { r = await post(`${base(peer)}/link/call/${method}`, peer, { args: list }, ms); } catch (e) {
      if ((e && e.name === "TimeoutError") || wasOn) return start ? { ok: false, unsure: true, error: L.runUnsure(peer.name) } : { ok: false, error: `${peer.name} stopped answering.` };
      return offline();
    }
    const b = r.body;
    if (w && b && Number.isFinite(b.proto)) w.proto = b.proto;
    if (r.status === 401) { if (w) gone(w); return { ok: false, gone: true, error: `${peer.name} is no longer linked to this Mac.` }; }
    if (b && old(b.proto)) return { ok: false, update: true, error: L.runUpdate(peer.name) };
    const said = (o) => (o && typeof o.error === "string" && o.error) || `${peer.name} could not answer.`;
    if (r.status !== 200 || !b || b.ok !== true) return { ok: false, error: said(b) };
    const out = b.result;
    if (!out || typeof out !== "object" || Array.isArray(out) || out.ok !== true) return { ok: false, error: said(out) };
    return out;
  }

  // One call of the message box on a linked Mac (lib.js BOX: commands, attach, setMode, setModel). One POST, never
  // retried, and not tried at all while that Mac is known to be offline or on an older protocol. → { ok: true, result }
  // (result: what that Mac's door answered) · { ok: false, error, away?, unsure?, update?, gone? }.
  // A Mac from before these calls answers its usual 403: said as "update it first". `wait`: which timeout
  // ("call", "send" for a file, "answer", "mail" for an email's send or discard: longer than that Mac's own 60 s); `unsure(mac)`: the words when no answer came after the request went out.
  async function box(name, method, args, { wait = "call", unsure = L.boxUnsure } = {}) {
    const peer = L.peerNamed(store.peers(), name);
    if (!peer) return { ok: false, error: "That Mac isn't linked." };
    const list = L.boxArgs(method, args);
    if (!list) return { ok: false, error: "That can't be sent over the link." };
    const w = watchers.get(peer.key);
    const old = (p) => Number.isFinite(p) && p < L.PROTO;
    const noted = method === "setMode" || method === "setModel", ring = L.isRing(method), mail = L.isMailWrite(method);
    const done = (how, out) => { if (noted) log(`${method === "setMode" ? "mode" : "model"} to ${peer.name}: ${how}, ${list[1]}, to ${list[0]}`); else if (ring) log(`${method} to ${peer.name}: ${how}, to ${list[0]}`); else if (mail) log(`${L.mailWord(method, list)} to ${peer.name}: ${how}, draft ${list[0]}`); return out; };
    if (w && old(w.proto)) return done("not tried (that Mac needs an update)", { ok: false, update: true, error: L.boxUpdate(peer.name) });
    const wasOn = !!(w && Number.isFinite(w.seenAt) && now() - w.seenAt < offlineMs && !w.gone);
    // Heard from before and quiet now: no try. A pick left waiting on a sleeping Mac could land when it wakes.
    if (w && !w.gone && Number.isFinite(w.seenAt) && !wasOn) return done("offline", { ok: false, away: true, error: L.boxOffline(peer.name) });
    let r;
    try { r = await post(`${base(peer)}/link/call/${method}`, peer, { args: list }, wait === "send" ? sendMs : wait === "mail" ? mailMs : wait === "answer" ? answerMs : callMs); } catch (e) {
      if ((e && e.name === "TimeoutError") || wasOn) return done("no answer", { ok: false, unsure: true, error: unsure(peer.name) });
      return done("offline", { ok: false, away: true, error: L.boxOffline(peer.name) });
    }
    const b = r.body;
    if (w && b && Number.isFinite(b.proto)) w.proto = b.proto;
    if (r.status === 401) { if (w) gone(w); return done("refused (unlinked)", { ok: false, gone: true, error: `${peer.name} is no longer linked to this Mac.` }); }
    if (b && old(b.proto)) return done("refused (that Mac needs an update)", { ok: false, update: true, error: L.boxUpdate(peer.name) });
    const said = (o) => (o && typeof o.error === "string" && o.error) || `${peer.name} could not answer.`;
    // An email's send or discard went out and what came back is no answer of that door's (a proxy's error, a cut body,
    // a crash part-way): it may have gone through.
    if (mail && ((r.status >= 500 && !(r.status === 503 && b)) || (r.status === 200 && !b))) return done("no answer", { ok: false, unsure: true, error: unsure(peer.name) });
    // A 403 for where the request came from (door.js notFrom) says nothing of that Mac's age: its own words.
    if (r.status === 403 && !/^Not from /.test(String((b && b.error) || ""))) return done("refused (that Mac needs an update)", { ok: false, update: true, error: L.boxUpdate(peer.name) });
    if (r.status !== 200 || !b || b.ok !== true) return done(`refused (${r.status})`, { ok: false, error: said(b) });
    return done(b.result && b.result.ok === true ? "taken" : "refused", { ok: true, result: b.result });
  }

  // A file's bytes from the Mac that owns it, written to `dest` (files.js; made here, 0600). One POST, never retried; no
  // whole-file limit, but `fileMs` with nothing arriving ends it. Kept only when every byte that Mac named arrived.
  // → { ok: true, size } · { ok: false, reason } (that Mac's refusal) · { ok: false, error, away?, unsure?, update?, gone? }
  async function file(name, id, dest) {
    const peer = L.peerNamed(store.peers(), name);
    if (!peer) return { ok: false, error: "That Mac isn't linked." };
    if (!L.boxArgs("fileBytes", [id])) return { ok: false, reason: "expired" };
    const w = watchers.get(peer.key);
    const wasOn = !!(w && Number.isFinite(w.seenAt) && now() - w.seenAt < offlineMs && !w.gone);
    const offline = () => ({ ok: false, away: true, error: L.boxOffline(peer.name) }), cut = () => ({ ok: false, unsure: true, error: L.fileCut(peer.name) });
    if (w && !w.gone && Number.isFinite(w.seenAt) && !wasOn) return offline();
    const ac = new AbortController();
    let stall = null, out = null, whole = false, wrote = false;
    const alive = () => { clearTimeout(stall); stall = timer(() => ac.abort(), fileMs); };
    alive();
    try {
      let res;
      try { res = await fetchFn(`${base(peer)}/link/call/fileBytes`, { method: "POST", headers: headers(peer, true), body: JSON.stringify({ args: [id] }), redirect: "error", signal: ac.signal }); }
      catch { return wasOn ? cut() : offline(); }
      const said = res.headers.get("x-cr-file-size"), size = Number(said);
      if (res.status !== 200 || said === null) {
        let b = null;
        try { b = await res.json(); } catch { b = null; }
        if (res.status === 401) { if (w) gone(w); return { ok: false, gone: true, error: `${peer.name} is no longer linked to this Mac.` }; }
        if (res.status === 403 && !/^Not from /.test(String((b && b.error) || ""))) return { ok: false, update: true, error: L.boxUpdate(peer.name) };
        if (res.status === 200 && b && b.ok === true) return L.fileNo(b.result);
        return { ok: false, error: (b && typeof b.error === "string" && b.error) || `${peer.name} could not answer.` };
      }
      if (!Number.isSafeInteger(size) || size < 0 || size > L.FILE_MAX) return { ok: false, reason: "toobig" };
      out = await fs.promises.open(dest, "wx", 0o600);
      wrote = true;
      let got = 0;
      const reader = res.body ? res.body.getReader() : null;
      while (reader) {
        let part;
        try { part = await reader.read(); } catch { return cut(); }
        if (part.done) break;
        alive();
        got += part.value.length;
        if (got > size) return cut();
        await out.writeFile(part.value);
      }
      if (got !== size) return cut();
      whole = true;
      return { ok: true, size };
    } finally {
      clearTimeout(stall);
      if (!whole) ac.abort();
      if (out) await out.close().catch(() => {});
      if (wrote && !whole) await fs.promises.unlink(dest).catch(() => {});
    }
  }

  // That Mac said its own name as its stream opened (door.js). When it is not the saved one (its user renamed it,
  // or it was linked before it had a name of its own), the row takes it and keeps the old name as an alias, so
  // every lookup by either name finds it (lib.js peerNamed). One try per name said: a save that failed is not
  // tried again until the stream opens anew. A Mac from before this says no name and keeps its row as it is.
  function named(w, said) {
    if (typeof said !== "string" || w.gone || watchers.get(w.peer.key) !== w || w.saidName === said) return;
    w.saidName = said;
    const next = L.renameOf(w.peer, said, me(), store.peers());
    if (!next) return;
    const old = w.peer.name;
    store.rename(next).then((r) => {
      if (!r || r.ok !== true) return;
      w.peer = store.peers().find((p) => p.key === next.key) || w.peer;
      log(`a linked Mac is now called ${next.name} (was ${old})`);
    }, () => {});
  }

  function gone(w) {
    if (w.gone) return;
    w.gone = true;
    halt(w);
    changed();
  }
  function halt(w) {
    clearTimeout(w.retry); clearTimeout(w.refresh); clearTimeout(w.watchdog); clearTimeout(w.later); clearTimeout(w.marks);
    w.retry = w.refresh = w.watchdog = w.later = w.marks = null;
    if (w.abort) { try { w.abort.abort(); } catch { /* done */ } w.abort = null; }
  }

  async function refresh(w) {
    w.refresh = null; w.readAt = now();
    const r = await call(w.peer.name, "snapshot");
    if (!watchers.has(w.peer.key) || w.gone) return;
    if (!r.ok) { changed(); return; }
    const sig = L.stateSig(r.result), same = sig === w.sig;
    w.snapshot = r.result; w.sig = sig; w.quiet = L.quietCount(r.result); w.seenAt = now();
    marksOff(w, L.marksLeft(r.result));
    if (!same) changed(); // the same rows again: nothing to draw
    // Inside statusMs the status is not read now, but once it is over: a change whose push fell inside the window
    // (that Mac's update just landed) must not leave its old status standing until it happens to change again.
    if (w.statusAt !== null && now() - w.statusAt < statusMs) { statusLater(w, Math.max(0, statusMs - (now() - w.statusAt))); return; }
    w.statusAt = now();
    if (await readStatus(w)) changed();
  }
  // That Mac's Broadcast marks age out there with no change to tell this one (lib.js marksLeft): when their time is
  // up they are dropped from what was last read, and the rows are drawn again without them.
  function marksOff(w, left) {
    clearTimeout(w.marks); w.marks = null;
    if (left === null) return;
    w.marks = timer(() => {
      w.marks = null;
      if (stopped || w.gone || watchers.get(w.peer.key) !== w || !w.snapshot) return;
      const { bcMarks: _gone, ...rest } = w.snapshot;
      w.snapshot = rest; w.sig = L.stateSig(rest);
      changed();
    }, left);
  }
  // Its own timer, not the snapshot's: a status owed later never holds back the next read of the rows.
  function statusLater(w, ms) {
    if (w.later || w.gone) return;
    w.later = timer(() => {
      w.later = null;
      if (stopped || w.gone || watchers.get(w.peer.key) !== w) return;
      w.statusAt = now();
      readStatus(w).then((moved) => { if (moved) changed(); }, () => {});
    }, ms);
  }
  // Where that Mac's own update stands. → did `w.upd` move? A 403 (a Mac from before this read) is remembered until
  // its stream opens again; no answer leaves what was known.
  async function readStatus(w) {
    if (w.noStatus) return false;
    const was = JSON.stringify(w.upd);
    let r;
    try { r = await post(`${base(w.peer)}/link/call/${L.UPDATE_STATUS}`, w.peer, { args: [] }); } catch { return false; }
    if (watchers.get(w.peer.key) !== w || w.gone) return false;
    if (r.status === 401) { gone(w); return false; }
    // Only "that call isn't taken over the link" means a Mac from before this read. A 403 for where the request came
    // from (door.js notFrom, "Not from a linked Mac.") says nothing of its age: what was known stays, asked again next time.
    if (r.status === 403) { if (/^Not from /.test(String((r.body && r.body.error) || ""))) return false; w.noStatus = true; w.upd = null; }
    else if (r.status === 200 && r.body && r.body.ok === true) w.upd = L.statusOf(r.body.result);
    else return false;
    return JSON.stringify(w.upd) !== was;
  }
  // The pause between two reads of a Mac that keeps changing: short while the user looks at it.
  const pauseOf = (w) => (w.lookAt !== null && now() - w.lookAt < lookMs ? Math.min(fastMs, refreshMs) : refreshMs);
  // A window or the phone asked for this Mac's rows or one of its chats: the user is looking at it.
  function looked(name) {
    const p = L.peerNamed(store.peers(), name), w = p && watchers.get(p.key);
    if (!w) return;
    const was = pauseOf(w);
    w.lookAt = now();
    // A read already owed at the long pause is brought forward: the first look is not left waiting for it.
    if (w.refresh && pauseOf(w) < was) { clearTimeout(w.refresh); w.refresh = null; refreshSoon(w, Math.max(0, pauseOf(w) - (now() - (w.readAt || 0)))); }
  }
  function refreshSoon(w, ms) { if (!w.refresh && !w.gone) w.refresh = timer(() => { refresh(w).catch(() => {}); }, ms); }
  // No beat for offlineMs: the stream is cut and tried again; the row reads offline from its own last-seen time.
  function heard(w) {
    w.seenAt = now();
    clearTimeout(w.watchdog);
    w.watchdog = timer(() => { if (w.abort) { try { w.abort.abort(); } catch { /* done */ } } changed(); }, offlineMs);
  }

  async function stream(w) {
    const ac = new AbortController();
    w.abort = ac;
    const res = await fetchFn(`${base(w.peer)}/link/events`, { headers: headers(w.peer), redirect: "error", signal: ac.signal });
    if (res.status === 401) { gone(w); return; }
    if (res.status !== 200 || !res.body) throw new Error("no stream");
    const was = Number.isFinite(w.seenAt) && now() - w.seenAt < offlineMs;
    w.noStatus = false; w.statusAt = null; w.saidName = null; // it may have been updated since it last refused the status read
    heard(w);
    if (!was) changed();
    refreshSoon(w, 0);
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      heard(w);
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = /^event: (\w+)$/m.exec(block), data = /^data: (.*)$/m.exec(block);
        if (ev && ev[1] === "open" && data) { try { const o = JSON.parse(data[1]); if (Number.isFinite(o.proto)) w.proto = o.proto; named(w, o.name); } catch { /* no number */ } }
        // Read at once when the last read began a pause ago or more, else when that much has passed: the first
        // change after a quiet spell is not left waiting, and a busy Mac is still read once per pause at most
        // (pauseOf: refreshMs, or fastMs while the user looks at it).
        if (ev && ev[1] === "changed") refreshSoon(w, Math.max(0, pauseOf(w) - (now() - (w.readAt || 0))));
      }
      if (buf.length > 65536) buf = "";
    }
  }

  function run(w) {
    if (stopped || w.gone || !watchers.has(w.peer.key)) return;
    stream(w).catch(() => {}).then(() => {
      w.abort = null;
      clearTimeout(w.watchdog); w.watchdog = null;
      if (stopped || w.gone || watchers.get(w.peer.key) !== w) return;
      changed();
      w.retry = timer(() => run(w), retryMs);
    });
  }

  // Follows the saved list: a new peer gets a watcher, a removed (or re-keyed) one loses it.
  function sync() {
    if (stopped) return;
    const peers = store.peers();
    for (const [key, w] of watchers) if (!peers.some((p) => p.key === key)) { halt(w); watchers.delete(key); }
    for (const peer of peers) {
      if (watchers.has(peer.key)) continue;
      const w = { peer, seenAt: null, quiet: 0, proto: null, gone: false, snapshot: null, sig: "", upd: null, noStatus: false, readAt: 0, lookAt: null, statusAt: null, abort: null, retry: null, refresh: null, watchdog: null, later: null, marks: null };
      watchers.set(peer.key, w);
      run(w);
    }
  }

  // The user typed, on this Mac, the code the other Mac shows. → { ok: true, name } · { ok: false, error }
  async function pairWith(host, code) {
    const mine = me();
    if (!L.validHost(host) || host === mine.host) return { ok: false, error: "That isn't another Mac's Switchboard address." };
    const there = { host, key: "" };
    let r;
    try { r = await post(`${base(there)}/link/pair`, null, { code: L.normCode(code), name: mine.name, host: mine.host }); }
    catch { return { ok: false, error: "That Mac didn't answer. Is Switchboard open on it?" }; }
    const b = r.body;
    if (r.status !== 200 || !b || b.ok !== true) return { ok: false, error: (b && typeof b.error === "string" && b.error) || "That Mac refused the link." };
    const peer = L.parsePeer({ name: b.name, host, key: b.key });
    await store.load();
    const refusal = peer ? L.pairRefusal(peer, mine, store.peers()) : "That Mac's answer could not be read.";
    const saved = refusal ? { ok: false, error: refusal } : await store.add(peer);
    if (!saved.ok) {
      // The other Mac already saved its half: take it back, so no half-made link is left there.
      if (peer) { try { await post(`${base(peer)}/link/unlink`, peer, {}); } catch { /* it reads `gone` there on its next try */ } }
      return { ok: false, error: saved.error };
    }
    log("this Mac was linked to another");
    sync();
    return { ok: true, name: peer.name };
  }

  // Unlink ends it here at once; the other Mac is told when it can be reached, and learns from its next 401 if not.
  async function unlink(name) {
    await store.load();
    const peer = L.peerNamed(store.peers(), name);
    if (!peer) return { ok: true };
    const r = await store.remove(peer.name);
    if (!r.ok) return r;
    sync();
    try { await post(`${base(peer)}/link/unlink`, peer, {}); } catch { /* offline: its next request here is refused */ }
    return { ok: true };
  }

  function view() {
    const t = now();
    return store.peers().map((p) => L.peerRow(p, watchers.get(p.key), t, offlineMs));
  }
  const snapshotOf = (name) => { const p = L.peerNamed(store.peers(), name); const w = p && watchers.get(p.key); return (w && w.snapshot) || null; };

  function start() { stopped = false; sync(); }
  function stop() { stopped = true; for (const w of watchers.values()) halt(w); watchers.clear(); }
  return { start, stop, sync, call, send, answer, agentSend, update, run: runCall, box, file, pairWith, unlink, view, snapshotOf, looked };
}

module.exports = { createLinkClient };
