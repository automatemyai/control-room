"use strict";
// The link door (SPEC "Linked Switchboards"): the routes another of the user's Macs calls on this one, served by the
// phone server under /link/ (server.js hands every request here first; this answers only its own paths).
// 🚨 READS AND FIVE WRITES (the third, the user's tap on Update: see `takeUpdate`; the fourth, the user's Run: see `takeRun`; the fifth, the user's read mark: see `takeMark`). A linked Mac may read what the phone reads of the agent list and a chat (lib.js LOOK),
// may send the user's message to an agent (lib.js SEND: a key and the words, nothing else; ruled 2026-12-11), and may
// answer a permission or question card (lib.js ANSWER: a key, the card's fingerprint and one answer; ruled 2026-12-11
// 10:42 PM CST). Each goes through this Mac's own send or answer, so every hold and refusal of one made here applies,
// and a card that changed on screen is refused as it is here. Every other call is refused 403 "<this Mac> takes only
// messages, attachments, card answers, runs and mode or model picks over the link." No Stop of an agent, no Restart button; mute rides the read mark's call.
// 🚨 THE MESSAGE BOX'S FOUR CALLS (lib.js BOX; ruled 2026-12-13; see `takeBox`): that agent's command list (a read), a
// file's bytes saved by this Mac's own uploads (nothing in the request names a folder), its Mode, and its Model.
// 🚨 A model pick that arrives here RESTARTS THAT AGENT on this Mac once it is idle (this Mac's own model switch):
// the one restart a linked Mac can cause. Each attach, mode and model call is logged: the Mac it came from, the agent,
// and a file's size and hash, never its name or a byte.
// 🚨 A run that arrives here STARTS A COMMAND ON THIS MAC, in that agent's folder, through this Mac's own run engine
// (main/run-actions.js peerRunPrepare / peerRunStart: a prepare, then a start carrying only its one-time token, good
// for 2 minutes and only for the Mac that prepared it). The user's Touch ID or Face ID was asked on the Mac or phone
// they sit at; this Mac cannot see it and trusts the pair key, as it does for a card answer. Each start is logged:
// the Mac it came from, the agent, its session, the run's id, the command's size and hash, never a word of it.
// 🚨 A card answer that arrives here can approve a command on this Mac. Each one is logged: the Mac it came from, the
// agent, its session and which button, never a word of the card or of a typed answer.
// 🚨 A message that arrives here is typed into the agent's pane and lands in its transcript as a USER message. Each
// one is logged: the Mac it came from, the agent, its session, its size and its hash, never its words.
// Who may call: POST /link/pair needs the 6-digit code the user's click opened (2 minutes, 5 wrong tries); every
// other route needs that pair's key (Authorization: Bearer, compared in constant time against every saved peer).
// Every request also needs `X-CR-Link: 1`, which a web page cannot add without a preflight this door never answers.
// No cookie is read or set; the phone's session opens nothing here, and a pair key opens nothing outside /link/.
// Where it came from: a request with a pair key must arrive from that Mac's own tailnet address, and a pair request
// from the address of the host it names (lib.js callerOf: the one X-Forwarded-For value `tailscale serve` sets and
// overwrites; addresses.js: that Mac's addresses by name). A right key from elsewhere is 403, never 401 (the caller
// reads 401 as "unlinked" and stops trying); addresses that can't be looked up are 503, try again.
// 🚨 This stops another tailnet device holding a leaked key. It does not stop a program on THIS Mac: a request made
// straight to 127.0.0.1 carries whatever headers its sender wrote. The key file's lock is what stands there.
// Never logs a code, a key or a body (a message's size and hash only). Every answer carries the protocol number.
// Routes: POST /link/pair { code, name, host } → { key, name, host } · POST /link/call/<name> { args } → { result }
// (send: { args: [key, text] } → { result: { ok } | { ok: false, error } } ·
//  answer: { args: [key, fp, answer] } → { result: { ok, moved } | { ok: false, error } }) ·
// POST /link/call/agentSend { args: [to, from, text] } (an agent's message, only where the user turned it on) ·
// POST /link/call/update { args: [] } → { result: { ok, state, version } | { ok: false, error } } (this Mac gets its own
// newest release; the request names nothing) · POST /link/call/updateStatus { args: [] } → { result: lib.js statusOf } ·
// POST /link/call/runPrepare { args: [key, command | [commands]] } · runStart { args: [token] } · runCancel · runs ·
// runOutput · runStop · runReply (lib.js RUN: each call's exact arguments) → { result: what this Mac's own run call answers } ·
// POST /link/call/mark { args: [key, "read" | "unread" | "snooze" | "mute" | "unmute"] } → { result: { ok } } (this Mac's own row mark) ·
// POST /link/call/commands { args: [key] } → { result: [{ name, description, kind }] } · attach { args: [name, base64] } →
// { result: { ok, path } | { ok: false, error } } · setMode { args: [key, "auto" | "acceptEdits"] } → { result: { ok, mode } |
// { ok: false, error } } · setModel { args: [key, alias] } → { result: { ok } | { ok: false, error } } ·
// fileInfo { args: [id] } → { result: lib.js fileInfoOf } · fileBytes { args: [id] } → the file's bytes, with
// X-CR-File-Size (a refusal: the usual JSON; see `takeFile`) ·
// GET /link/events (a beat every 10 s; "changed" when this Mac's state moved) · POST /link/unlink.

const fs = require("fs");
const L = require("./lib");
const AS = require("./lib-agentsend");
const { ROUTES } = require("../../main/phone/routes");
const { createAddresses } = require("./addresses");

const MAX_BODY = 64 << 10;
const MAX_BACKLOG = 1 << 20;
const NOTE_MS = 60 * 1000; // a refused address is logged at most this often
const RUN_ASK_MS = 2 * 60 * 1000; // a prepared run's token (run-actions.js PHONE_TOKEN_TTL)
const RUN_ASK_MAX = 50;
const RUN_CALLS = { runPrepare: "prepare", runStart: "start", runCancel: "cancel", runs: "list", runOutput: "output", runStop: "stop", runReply: "reply" };

// The pairing window: opened only by the user's click on this Mac; the code lives in memory only.
function createPairing({ now = Date.now, log = () => {} } = {}) {
  let cur = null; // { code, until, bad }
  const isOpen = () => !!cur && now() < cur.until;
  function open() {
    cur = { code: L.newCode(), until: now() + L.PAIR_MS, bad: 0 };
    return { code: cur.code, expiresAt: cur.until };
  }
  // true and the window closes (one Mac per click); a miss counts, and the 5th closes it.
  function take(input) {
    if (!isOpen()) { cur = null; return false; }
    if (L.same(L.normCode(input), cur.code)) { cur = null; return true; }
    cur.bad++;
    if (cur.bad >= L.MAX_BAD_CODES) { cur = null; log("linking closed after 5 wrong codes"); }
    return false;
  }
  // holds(code): is this still the open code? (a newer open replaced it, it was used, or it ran out → false).
  // close(code): with a code, only that code's window is closed, so one opener never ends another's.
  const holds = (code) => isOpen() && cur.code === code;
  return { open, isOpen, take, holds, close: (code) => { if (code === undefined || (cur && cur.code === code)) cur = null; } };
}

// deps: { api (the window.cr functions), store (store.js), pairing (createPairing), me() → { name, host },
//         send?(key, text) → { ok } | { ok: false, error } (this Mac's own send; none: no message is taken),
//         answer?(key, fp, answer) → { ok, moved } | { ok: false, error } (this Mac's own card answer; none: no
//         answer is taken), sessionOf?(key) → that agent's session id or null (the log's),
//         agentInbox?(peerName, [to, from, text]) → { ok } | { ok: false, error } (agentsend.js; none: agents'
//         messages are off on this Mac and refused by name),
//         update?() → { ok, state, version } | { ok: false, error } | { ok: false, release: false } (this Mac's own
//         updates.js remote(); none: no update is taken), updateStatus?() → where its update stands (updates.js status()),
//         runs? { prepare(key, text), start(token), cancel(token), list(key), output(id), stop(id), reply(id, text, secret?) }
//         (this Mac's own run calls, run-actions.js; none: no run is taken),
//         box? { attach(name, bytes) → { ok, path } | { ok: false, error }, setMode(key, mode) → { ok, mode } | { ok: false, error },
//         setModel(key, alias) → { ok } | { ok: false, error } } (this Mac's own attach, mode and model calls; none, or
//         one missing: that call is not taken. The command list is api.commands),
//         files? { linkInfo(id), serve(id, opts) } (this Mac's own chatfiles.js, never one that reaches a third Mac;
//         none: no file is read),
//         alertKey?(peerHost) → this Mac's alert pair or null (main: direct mode on, alerts on, that Mac a linked Mac of
//         this tailnet; none: never answered),
//         bcastMarks?() → this Mac's Broadcast row marks now (lib.js bcastMarks) or null: added to the snapshot a
//         linked Mac reads, as `bcMarks` (none: no marks cross),
//         addressesOf?(host) → its tailnet addresses or null (addresses.js), now?, log?, beatMs? }
function createLinkDoor({ api, store, pairing, me, send = null, answer = null, runs = null, box = null, files = null, sessionOf = () => null, agentInbox = null, agentsOn = () => true, update = null, updateStatus = null, alertKey = null, bcastMarks = null, addressesOf = createAddresses().addressesOf, now = Date.now,
  log = (m) => console.log("link: " + m), beatMs = L.BEAT_MS }) {
  const streams = new Set(); // { res, key, beat }
  let notedAt = -Infinity;

  // Did this request come from `host`'s own tailnet address? → null (yes) or the refusal { status, error }.
  // `who`: the words for that Mac (a peer's name, or the host a pair request names).
  async function notFrom(req, host, who) {
    const caller = L.callerOf(req.headers);
    const known = caller ? await addressesOf(host) : [];
    if (!known) return { status: 503, error: `Couldn't look up ${who}'s address. Try again.` };
    if (known.includes(caller)) return null;
    if (now() - notedAt >= NOTE_MS) { notedAt = now(); log(`refused a request for ${who} from ${caller || "no tailnet address"}`); }
    return { status: 403, error: `Not from ${who}'s address.` };
  }

  function json(res, status, body) {
    res.writeHead(status, { "Content-Type": "application/json", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ proto: L.PROTO, ...body }));
  }
  const fail = (res, status, error) => json(res, status, { ok: false, error });

  // The rest of an oversize body is read and dropped, never destroyed (the answer goes out on that socket).
  function readJson(req, max = MAX_BODY) {
    return new Promise((resolve, reject) => {
      const chunks = []; let n = 0, over = false;
      req.on("data", (c) => { if (over) return; n += c.length; if (n > max) { over = true; chunks.length = 0; } else chunks.push(c); });
      req.on("end", () => {
        if (over) { reject(Object.assign(new Error("too large"), { status: 413 })); return; }
        try { resolve(n ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch { reject(Object.assign(new Error("bad json"), { status: 400 })); }
      });
      req.on("error", reject);
    });
  }

  function drop(s) {
    if (!streams.delete(s)) return;
    clearInterval(s.beat);
    try { s.res.end(); } catch { /* gone */ }
  }
  const linked = (key) => store.peers().some((p) => p.key === key);
  function write(s, data) {
    if (!linked(s.key) || s.res.writableLength > MAX_BACKLOG) { drop(s); return; }
    s.res.write(data);
  }
  function events(req, res, peer) {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff" });
    res.write(`event: open\ndata: ${JSON.stringify({ proto: L.PROTO, name: me().name })}\n\n`); // its own name: the linked Mac's row follows it (client.js named)
    const s = { res, key: peer.key, beat: null };
    s.beat = setInterval(() => write(s, "event: beat\ndata: {}\n\n"), beatMs);
    if (s.beat.unref) s.beat.unref();
    streams.add(s);
    req.on("close", () => drop(s));
  }
  // This Mac's state moved: each linked Mac reads it again, whole. Carries nothing.
  function changed() { for (const s of [...streams]) write(s, "event: changed\ndata: {}\n\n"); }

  async function pair(req, res) {
    const mine = me();
    const closed = `Linking is closed. Click Link a Mac on ${mine.name} first.`;
    if (!pairing.isOpen()) { fail(res, 403, closed); return; }
    const body = await readJson(req);
    const refusal = L.pairRefusal({ name: body && body.name, host: body && body.host }, mine, store.peers());
    // Before the code is read: a request from elsewhere never counts as a wrong code, and never learns a right one.
    // A request naming no usable host has no address to be checked against, so it is refused here too.
    if (!L.validHost(body && body.host)) { fail(res, 409, refusal); return; }
    const away = await notFrom(req, body.host, body.host);
    if (away) { fail(res, away.status, away.error); return; }
    if (!pairing.take(body && body.code)) { fail(res, 403, pairing.isOpen() ? "That code is wrong." : closed); return; }
    if (refusal) { fail(res, 409, refusal); return; }
    const key = L.newKey();
    const saved = await store.add({ name: body.name, host: body.host, key });
    if (!saved.ok) { fail(res, 500, saved.error); return; }
    log("a Mac was linked");
    json(res, 200, { ok: true, key, name: mine.name, host: mine.host });
  }

  // The user's message from a linked Mac. The session is read before the send (the words may be /clear).
  // The answer carries sent or this Mac's own refusal, nothing else of what its send returned.
  async function takeSend(req, res, peer) {
    const body = await readJson(req, L.SEND_BODY_MAX);
    const args = L.sendArgs(body && body.args);
    if (!args) { fail(res, 400, "Not allowed over the link."); return; }
    const [key, text] = args;
    let sid = null, r = null;
    try { sid = sessionOf(key); } catch { sid = null; }
    try { r = await send(key, text); } catch { r = null; }
    const ok = !!(r && r.ok === true);
    log(`message from ${peer.name}: ${ok ? "sent" : "refused"}, ${L.sendMark(text)}, session ${typeof sid === "string" && sid ? sid : "unknown"}, to ${key}`);
    json(res, 200, { ok: true, result: ok ? { ok: true } : { ok: false, error: (r && typeof r.error === "string" && r.error) || "no answer." } });
  }

  // The user's answer to a card, clicked on a linked Mac. This Mac's own answer reads the screen again and takes it
  // only while the same card (fp) still shows. The answer back: taken (and whether the prompt left the screen), or
  // this Mac's own refusal, nothing else.
  async function takeAnswer(req, res, peer) {
    const body = await readJson(req, L.ANSWER_BODY_MAX);
    const args = L.answerArgs(body && body.args);
    if (!args) { fail(res, 400, "Not allowed over the link."); return; }
    const [key, fp, ans] = args;
    let sid = null, r = null;
    try { sid = sessionOf(key); } catch { sid = null; }
    try { r = await answer(key, fp, ans); } catch { r = null; }
    const ok = !!(r && r.ok === true);
    log(`card answer from ${peer.name}: ${ok ? (r.moved === false ? "not taken" : "answered") : "refused"}, ${L.answerMark(ans)}, session ${typeof sid === "string" && sid ? sid : "unknown"}, to ${key}`);
    json(res, 200, { ok: true, result: ok ? { ok: true, moved: r.moved !== false } : { ok: false, error: (r && typeof r.error === "string" && r.error) || "no answer." } });
  }

  // One agent's message from a paired Mac's agent (agentsend.js): the sender's Mac is the pair's saved name, never
  // a value in the body. The inbox logs it; nothing here does.
  async function takeAgentSend(req, res, peer) {
    if (typeof agentInbox !== "function" || agentsOn() !== true) { fail(res, 403, AS.WORDS.off(me().name)); return; }
    const body = await readJson(req, AS.BODY_MAX);
    const args = AS.agentArgs(body && body.args);
    if (!args) { fail(res, 400, AS.WORDS.text); return; }
    let r = null;
    try { r = await agentInbox(peer.name, args); } catch { r = null; }
    json(res, 200, { ok: true, result: r && r.ok === true ? { ok: true } : { ok: false, error: (r && typeof r.error === "string" && r.error) || "no answer." } });
  }

  // The user's tap on a linked Mac: this Mac gets its own newest release and starts again as it (updates.js remote()).
  // No arguments at all: a body that names anything is refused, so no version, file or address ever comes from there.
  // Only a copy installed from a release takes it. Logged: who asked, and what this Mac did.
  async function takeUpdate(req, res, peer) {
    const body = await readJson(req, L.UPDATE_BODY_MAX);
    if (!L.updateArgs(body && body.args)) { fail(res, 400, "Not allowed over the link."); return; }
    let r = null;
    try { r = await update(); } catch { r = null; }
    const ok = !!(r && r.ok === true && L.UPDATE_ANSWERS.includes(r.state));
    const error = ok ? "" : r && r.release === false ? L.notRelease(me().name) : (r && typeof r.error === "string" && r.error) || "no answer.";
    log(`update asked by ${peer.name}: ${ok ? (r.state === "current" ? "already current" : "started") : `refused (${error})`}`);
    json(res, 200, { ok: true, result: ok ? { ok: true, state: r.state, version: L.versionOf(r.version) } : { ok: false, error } });
  }
  async function takeUpdateStatus(req, res) {
    const body = await readJson(req, L.UPDATE_BODY_MAX);
    if (!L.updateArgs(body && body.args)) { fail(res, 400, "Not allowed over the link."); return; }
    let s = null;
    try { s = L.statusOf(updateStatus()); } catch { s = null; }
    json(res, 200, { ok: true, result: s || L.statusOf({}) });
  }

  // A linked Mac asks for this Mac's alert pair (lib.js ALERT_KEY). Logged: who, and whether it was given; never the key.
  async function takeAlertKey(req, res, peer) {
    const body = await readJson(req, L.UPDATE_BODY_MAX);
    if (!L.updateArgs(body && body.args)) { fail(res, 400, "Not allowed over the link."); return; }
    let k = null;
    try { k = L.alertPairOf(alertKey(peer.host)); } catch { k = null; }
    log(`alert key asked by ${peer.name}: ${k ? "given" : "refused (alerts off here)"}`);
    json(res, 200, { ok: true, result: k ? { ok: true, ...k } : { ok: false, error: L.alertKeyOff(me().name) } });
  }

  // The user's read mark from a linked Mac (lib.js MARK): this Mac's own markRead, markUnread or snooze, each with
  // its own checks (an unknown key, or a row that mark is not offered on, changes nothing). Logged: who, which, where.
  async function takeMark(req, res, peer) {
    const body = await readJson(req, L.MARK_BODY_MAX);
    const args = L.markArgs(body && body.args);
    if (!args) { fail(res, 400, "Not allowed over the link."); return; }
    const [key, what] = args, mute = L.isMute(what); // mute, unmute: this Mac's own setMuted (ruled 2026-12-15)
    const fn = mute ? api.setMuted : what === "read" ? api.markRead : what === "unread" ? api.markUnread : api.snooze;
    let ok = typeof fn === "function";
    if (ok) { try { if (mute) fn.call(api, key, what === "mute"); else fn.call(api, key); } catch { ok = false; } }
    log(`${mute ? "mute" : "read mark"} from ${peer.name}: ${mute ? (what === "mute" ? "on" : "off") : what}${ok ? "" : " (refused)"}, to ${key}`);
    json(res, 200, { ok: true, result: ok ? { ok: true } : { ok: false, error: "no answer." } });
  }

  // The user's Run from a linked Mac (lib.js RUN). A start or a cancel is taken only from the Mac whose prepare
  // made that token, once. The answer back is what this Mac's own run call answers.
  const asked = new Map(); // token → { peer (its key), key, mark, at }
  async function takeRun(req, res, name, peer) {
    const fn = runs[RUN_CALLS[name]];
    if (typeof fn !== "function") { fail(res, 403, L.notOverLink(me().name)); return; }
    const body = await readJson(req, name === "runPrepare" ? L.RUN_BODY_MAX : MAX_BODY);
    const args = L.runArgs(name, body && body.args);
    if (!args) { fail(res, 400, "Not allowed over the link."); return; }
    for (const [t, a] of asked) if (now() - a.at > RUN_ASK_MS) asked.delete(t);
    let mine = null;
    if (name === "runStart" || name === "runCancel") {
      const a = asked.get(args[0]);
      if (a && a.peer === peer.key) { mine = a; asked.delete(args[0]); }
      if (!mine) {
        if (name === "runStart") log(`run from ${peer.name}: refused (no such confirm)`);
        json(res, 200, { ok: true, result: name === "runCancel" ? { ok: true } : { ok: false, error: "That confirm expired. Press Run on the block again." } });
        return;
      }
    }
    let sid = null, r = null;
    if (mine) { try { sid = sessionOf(mine.key); } catch { sid = null; } }
    try { r = await fn(...args); } catch { r = null; }
    const ok = !!(r && typeof r === "object" && r.ok === true);
    if (name === "runPrepare" && ok && typeof r.token === "string" && typeof r.command === "string") {
      while (asked.size >= RUN_ASK_MAX) asked.delete(asked.keys().next().value);
      asked.set(r.token, { peer: peer.key, key: args[0], mark: L.sendMark(r.command), at: now() });
    }
    if (name === "runStart") log(`run from ${peer.name}: ${ok ? "started" : "refused"}, ${mine.mark}, run ${ok && r.run && typeof r.run.id === "string" ? r.run.id : "none"}, session ${typeof sid === "string" && sid ? sid : "unknown"}, for ${mine.key}`);
    if (name === "runStop") log(`run stop from ${peer.name}: run ${args[0]}`);
    if (name === "runReply") log(`run answer from ${peer.name}: run ${args[0]}`);
    json(res, 200, { ok: true, result: r && typeof r === "object" && typeof r.ok === "boolean" ? r : { ok: false, error: "no answer." } });
  }

  // The message box's calls from a linked Mac (lib.js BOX). The answer back is made new: nothing else of what this
  // Mac's own call returned goes on.
  const boxHas = (name) => (name === "commands" || L.isMail(name) ? typeof api[name] === "function" : !!box && typeof box[name] === "function");
  async function takeBox(req, res, name, peer) {
    const body = await readJson(req, name === "attach" ? L.ATTACH_BODY_MAX : name === "emailSend" ? L.MAIL_BODY_MAX : L.isMail(name) ? MAX_BODY : L.BOX_BODY_MAX);
    const args = L.boxArgs(name, body && body.args);
    if (!args) { fail(res, 400, "Not allowed over the link."); return; }
    const said = (r) => ({ ok: false, error: (r && typeof r.error === "string" && r.error) || "no answer." });
    if (name === "commands") {
      let list = [];
      try { list = L.commandsOf(await api.commands(args[0])); } catch { list = []; }
      json(res, 200, { ok: true, result: list }); return;
    }
    // An email draft card's call: this Mac's own read, Send, Save or Discard, with every hold and check of a click made
    // here. 🚨 A send that arrives here SENDS THE EMAIL. Each write is logged: the Mac, the draft's id, the outcome; never content.
    if (L.isMail(name)) {
      let m = null;
      try { m = await api[name](...args); } catch { m = null; }
      if (!L.isMailWrite(name)) { json(res, 200, { ok: true, result: L.mailReadOf(m) }); return; }
      const out = L.mailWriteOf(m);
      log(`${L.mailWord(name, args)} from ${peer.name}: ${out.ok ? "done" : out.unclear ? "no clear answer" : "refused"}, draft ${args[0]}`);
      json(res, 200, { ok: true, result: out }); return;
    }
    let r = null;
    if (name === "attach") {
      const bytes = Buffer.from(args[1], "base64");
      const mark = L.attachMark(bytes);
      if (!bytes.length || bytes.length > L.ATTACH_MAX) { log(`file from ${peer.name}: refused (size), ${mark}`); json(res, 200, { ok: true, result: { ok: false, error: "Too large." } }); return; }
      try { r = await box.attach(args[0], bytes); } catch { r = null; }
      const ok = !!(r && r.ok === true && typeof r.path === "string" && r.path && r.path.length <= 2000);
      log(`file from ${peer.name}: ${ok ? "saved" : "refused"}, ${mark}`);
      json(res, 200, { ok: true, result: ok ? { ok: true, path: r.path } : said(r) }); return;
    }
    if (L.isRing(name)) {
      try { r = await box[name](args[0]); } catch { r = null; }
      const ok = !!(r && r.ok === true);
      log(`${name} from ${peer.name}: ${ok ? "started" : "refused"}, to ${args[0]}`);
      json(res, 200, { ok: true, result: ok ? { ok: true } : said(r) }); return;
    }
    const [key, want] = args;
    try { r = await box[name](key, want); } catch { r = null; }
    const ok = !!(r && r.ok === true);
    log(`${name === "setMode" ? "mode" : "model"} from ${peer.name}: ${want}${ok ? "" : " (refused)"}, to ${key}`);
    json(res, 200, { ok: true, result: !ok ? said(r) : name === "setMode" ? { ok: true, mode: L.BOX_MODES.includes(r.mode) ? r.mode : want } : { ok: true } });
  }

  // A file an agent showed here, read by a linked Mac (lib.js fileInfo, fileBytes; ruled 2026-12-31). Only by the random
  // id this Mac made when a reply named the file: no path is taken or answered. chatfiles.js checks the file again now
  // (the private-file rule, the size, that it did not move). Each read of the bytes is logged: the Mac and the size,
  // never the name or the id.
  async function takeFile(req, res, name, peer) {
    const body = await readJson(req, L.BOX_BODY_MAX);
    const args = L.boxArgs(name, body && body.args);
    if (!args) { fail(res, 400, "Not allowed over the link."); return; }
    if (name === "fileInfo") { json(res, 200, { ok: true, result: L.fileInfoOf(files.linkInfo(args[0]), args[0]) }); return; }
    const s = files.serve(args[0], { download: true });
    if (!s.ok) { log(`file read by ${peer.name}: refused (${L.fileNo(s).reason})`); json(res, 200, { ok: true, result: L.fileNo(s) }); return; }
    log(`file read by ${peer.name}: ${s.size} bytes`);
    res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": s.size, "X-CR-File-Size": s.size, "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; sandbox", "Cache-Control": "no-store" });
    if (!s.size) { fs.closeSync(s.fd); res.end(); return; }
    const stream = fs.createReadStream(null, { fd: s.fd, autoClose: true, start: 0, end: s.size - 1 }); // one that grew meanwhile: the size said
    stream.on("error", () => res.destroy());
    stream.on("end", () => { if (stream.bytesRead < s.size) res.destroy(); }); // one that shrank: cut, never passed off as whole
    res.on("close", () => stream.destroy());
    stream.pipe(res);
  }

  async function call(req, res, name, peer) {
    if (L.isFile(name) && files) { await takeFile(req, res, name, peer); return; }
    if (L.isBox(name) && boxHas(name)) { await takeBox(req, res, name, peer); return; }
    if (L.isRun(name) && runs) { await takeRun(req, res, name, peer); return; }
    if (name === AS.CALL) { await takeAgentSend(req, res, peer); return; }
    if (L.UPDATE.includes(name) && typeof update === "function") { await takeUpdate(req, res, peer); return; }
    if (name === L.UPDATE_STATUS && typeof updateStatus === "function") { await takeUpdateStatus(req, res); return; }
    if (name === L.ALERT_KEY && typeof alertKey === "function") { await takeAlertKey(req, res, peer); return; }
    if (L.SEND.includes(name) && typeof send === "function") { await takeSend(req, res, peer); return; }
    if (L.ANSWER.includes(name) && typeof answer === "function") { await takeAnswer(req, res, peer); return; }
    if (L.MARK.includes(name)) { await takeMark(req, res, peer); return; }
    const route = L.LOOK.includes(name) && Object.prototype.hasOwnProperty.call(ROUTES, name) ? ROUTES[name] : null;
    if (!route || typeof api[name] !== "function") { fail(res, 403, L.notOverLink(me().name)); return; }
    const body = await readJson(req);
    const args = route.args(Array.isArray(body && body.args) ? body.args : []);
    if (!args) { fail(res, 400, "Not allowed over the link."); return; }
    let result = await api[name](...args);
    // The snapshot a linked Mac reads also says which of this Mac's rows carry a Broadcast mark (lib.js bcastMarks):
    // the marks only, never a reply's words. A copy: this Mac's own snapshot is not changed.
    if (name === "snapshot" && typeof bcastMarks === "function" && result && typeof result === "object" && !Array.isArray(result)) {
      let m = null;
      try { m = bcastMarks(); } catch { m = null; }
      if (m) result = { ...result, bcMarks: m };
    }
    json(res, 200, { ok: true, result });
  }

  async function handle(req, res, p) {
    const get = req.method === "GET", post = req.method === "POST";
    if (!get && !post) { fail(res, 405, "Method not allowed."); return; }
    if (req.headers["x-cr-link"] !== "1") { fail(res, 403, "Not from a linked Mac."); return; }
    if (p === "/link/pair") { if (!post) { fail(res, 405, "Method not allowed."); return; } await pair(req, res); return; }
    // The saved keys could not be read yet: not a refusal, the caller tries again.
    if (store.state() !== "ok") { store.warm(); fail(res, 503, "The linked Macs aren't loaded yet."); return; }
    const peer = L.peerOf(req.headers.authorization, store.peers());
    if (!peer) { fail(res, 401, "Not linked."); return; }
    const away = await notFrom(req, peer.host, peer.name);
    if (away) { fail(res, away.status, away.error); return; }
    if (get && p === "/link/events") { events(req, res, peer); return; }
    if (post && p === "/link/unlink") {
      const r = await store.remove(peer.name);
      if (!r.ok) { fail(res, 500, r.error); return; }
      for (const s of [...streams]) if (s.key === peer.key) drop(s);
      log("a Mac unlinked itself");
      json(res, 200, { ok: true }); return;
    }
    const m = /^\/link\/call\/([A-Za-z]{1,40})$/.exec(p);
    if (m) { if (!post) { fail(res, 405, "Method not allowed."); return; } await call(req, res, m[1], peer); return; }
    fail(res, post ? 403 : 404, post ? L.notOverLink(me().name) : "Not found.");
  }

  // (req, res) → handled?: true for every /link/ path, answered here; anything else is the phone server's.
  function door(req, res) {
    const p = String(req.url || "/").split("?")[0];
    if (p !== "/link" && !p.startsWith("/link/")) return false;
    handle(req, res, p).catch((e) => {
      if (res.headersSent) { res.destroy(); return; }
      if (e && e.status) { fail(res, e.status, e.status === 413 ? "Too large." : "Could not read that."); return; }
      log(`request failed (${(e && e.name) || "error"})`); // never the message: it can quote a body
      fail(res, 500, "Something went wrong.");
    });
    return true;
  }

  function close() { for (const s of [...streams]) drop(s); }
  return { door, changed, close, streams: () => streams.size };
}

module.exports = { createPairing, createLinkDoor };
