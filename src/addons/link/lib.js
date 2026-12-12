"use strict";
// Linked Control Rooms, the pure half (SPEC "Linked Control Rooms"): the pairing code, a peer's shape, the reads and
// the one send a linked Mac may make, and the words. No file, no network, no clock of its own.
// 🚨 A pair key is a secret: 32 random bytes, base64url. Nothing here logs one or puts one in a view.

const crypto = require("crypto");
const net = require("net");
const State = require("../../lib/state.js");

const PROTO = 2;                     // the link's protocol number, in every answer (2: a linked Mac's message is taken)
const CODE_LEN = 6;                  // digits
const PAIR_MS = 2 * 60 * 1000;       // the pairing window
const MAX_BAD_CODES = 5;             // the 5th wrong code closes the window
const BEAT_MS = 10 * 1000;           // the event stream's beat
const OFFLINE_MS = 30 * 1000;        // no beat this long: that Mac is offline
const MAX_PEERS = 8;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;                         // 32 bytes, base64url
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} .'-]{0,39}$/u;      // config macName's rule
const HOST_RE = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/; // a bare host name
// Look-only: the three reads a linked Mac may make (phone/routes.js names; the same functions the phone reaches).
const LOOK = ["snapshot", "transcriptItems", "transcriptPage"];
// The one write: the user's message to an agent, typed on a linked Mac (ruled 2026-12-11). Text only: an agent's key and
// the words, never a third value (no button tag, no attachment, no option).
const SEND = ["send"];
const SEND_MAX_BYTES = 100 * 1000;   // one message, as UTF-8
const SEND_BODY_MAX = 256 << 10;     // its request, as JSON
// [key, text] exactly, or null: a key of 1-80 characters, words that are not blank and fit.
function sendArgs(list) {
  if (!Array.isArray(list) || list.length !== 2) return null;
  const [key, text] = list;
  if (typeof key !== "string" || !key || key.length > 80 || typeof text !== "string" || !text.trim()) return null;
  return text.length <= SEND_MAX_BYTES && Buffer.byteLength(text, "utf8") <= SEND_MAX_BYTES ? [key, text] : null;
}
// What a log may say of a message: its size and its hash, never a word of it.
const sendMark = (text) => `${Buffer.byteLength(String(text), "utf8")} bytes, sha256 ${crypto.createHash("sha256").update(String(text), "utf8").digest("hex")}`;

const newKey = () => crypto.randomBytes(32).toString("base64url");
function newCode() {
  let c = "";
  for (let i = 0; i < CODE_LEN; i++) c += String(crypto.randomInt(10));
  return c;
}
const normCode = (s) => String(s ?? "").replace(/[\s-]/g, "");
// Constant time over equal lengths; a wrong length still does one compare.
function same(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length ? crypto.timingSafeEqual(x, y) : (crypto.timingSafeEqual(y, y), false);
}

const validName = (v) => typeof v === "string" && NAME_RE.test(v.trim());
const validHost = (v) => typeof v === "string" && HOST_RE.test(v);
const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// One saved peer, or null: { name, host, key }.
function parsePeer(p) {
  if (!p || typeof p !== "object" || !validName(p.name) || !validHost(p.host) || typeof p.key !== "string" || !KEY_RE.test(p.key)) return null;
  return { name: p.name.trim(), host: p.host, key: p.key };
}
// The saved list: valid peers, one per name and per host (the first wins), at most MAX_PEERS.
function parsePeers(v) {
  const out = [];
  for (const raw of Array.isArray(v) ? v : []) {
    const p = parsePeer(raw);
    if (p && !out.some((o) => sameName(o.name, p.name) || o.host === p.host) && out.length < MAX_PEERS) out.push(p);
  }
  return out;
}

// May a Mac called `name` at `host` pair with this one? → "" (yes) or the refusal's words.
// The same host pairing again replaces its old row, so its own old name is no collision.
function pairRefusal({ name, host }, me, peers) {
  if (!validName(name) || !validHost(host)) return "That Mac sent a name or address Control Room can't use.";
  if (host === me.host) return "A Mac can't be linked to itself.";
  if (sameName(name, me.name)) return `Both Macs are named ${me.name}. Rename one in Settings, then link again.`;
  const others = peers.filter((p) => p.host !== host);
  if (others.some((p) => sameName(p.name, name))) return `A linked Mac is already named ${name.trim()}. Rename one, then link again.`;
  if (others.length >= MAX_PEERS) return "This Mac is linked to as many Macs as it can be.";
  return "";
}

// The peer whose key this Authorization header carries, or null. Every peer is compared (no early exit on a match).
function peerOf(header, peers) {
  const m = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(String(header || ""));
  let hit = null;
  for (const p of peers) if (same(m ? m[1] : "", p.key) && !hit) hit = p;
  return hit;
}

// The calling device's tailnet address, as `tailscale serve` states it: the one X-Forwarded-For value, or "" when it
// is missing, repeated or no address. Measured 2026-12-11: serve overwrites a forged value with the caller's own
// address, always one. Nothing else says where a request came from (the socket is always 127.0.0.1; X-Real-Ip is
// passed through as sent, so it is never read).
function callerOf(headers) {
  const v = headers && headers["x-forwarded-for"];
  return typeof v === "string" && net.isIP(v) !== 0 ? v : "";
}

const notOverLink = (mac) => `${mac} takes only messages over the link.`;
const sendOffline = (mac) => `Not sent: ${mac} is offline. Your message is still here.`;
const sendUpdate = (mac) => `Not sent: update Control Room on ${mac} first.`;
// The request went out and no answer came back: it may have been typed there.
const sendUnsure = (mac) => `${mac} stopped answering, so this may not have been sent. Check its chat before sending again.`;
const updateLine = (mac) => `Update Control Room on ${mac}`;

// A snapshot's three parts a row is drawn from, each checked: roster [{ key, name, letter? }], agents { key: record },
// muted { key: bool }. Anything else in a linked Mac's snapshot is never used.
function partsOf(snapshot) {
  const s = snapshot && typeof snapshot === "object" ? snapshot : {};
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const roster = (Array.isArray(s.roster) ? s.roster : []).filter((a) => a && typeof a.key === "string" && a.key && typeof a.name === "string");
  return { roster, agents: obj(s.agents), muted: obj(s.muted), groups: obj(s.groups) };
}

// How many of a Mac's agents wait on the user (the picker's quiet count), from its snapshot: the rows whose look is
// "needs" (lib/state.js look, the row's own rule), so a muted agent that needs the user still counts.
function quietCount(snapshot) {
  const { roster, agents, muted } = partsOf(snapshot);
  return roster.filter((a) => agents[a.key] && State.look(agents[a.key], !!muted[a.key]) === "needs").length;
}

// A linked agent's key on this Mac: "<its key>@<its Mac>" (the address form, SPEC "Agent lookup"), so two Macs' keys
// never collide. A Mac's name holds no "@" (NAME_RE), so the last "@" always splits it.
const linkedKey = (key, mac) => `${key}@${mac}`;
function splitKey(k) {
  const i = typeof k === "string" ? k.lastIndexOf("@") : -1;
  if (i < 1) return null;
  const mac = k.slice(i + 1);
  return validName(mac) ? { key: k.slice(0, i), mac } : null;
}

// What this Mac draws of a linked Mac: its rows only, every key carrying the Mac. → { mac, roster, agents, muted,
// groups }. A record's own pointers at other agents there (waitingOn) are re-keyed too; nothing else of
// the other Mac's snapshot (settings, account, usage, notes, its own linked Macs) crosses into this Mac's page.
function viewOf(snapshot, mac) {
  const { roster, agents, muted, groups } = partsOf(snapshot);
  const keys = new Set(roster.map((a) => a.key)), k = (key) => linkedKey(key, mac);
  const rekey = (o) => Object.fromEntries(Object.entries(o).map(([key, v]) => [keys.has(key) ? k(key) : key, v]));
  const out = { mac, roster: roster.map((a) => ({ key: k(a.key), name: a.name, ...(typeof a.letter === "string" ? { letter: a.letter } : {}), ...(a.desk === true ? { desk: true } : {}) })),
    agents: {}, muted: {}, groups: { ...(typeof groups.agents === "string" ? { agents: groups.agents } : {}), ...(typeof groups.desk === "string" ? { desk: groups.desk } : {}) } };
  for (const a of roster) {
    const r = agents[a.key];
    if (!r || typeof r !== "object") continue;
    out.agents[k(a.key)] = { ...r, ...(r.waitingOn && typeof r.waitingOn === "object" && !Array.isArray(r.waitingOn) ? { waitingOn: rekey(r.waitingOn) } : {}) };
    if (muted[a.key]) out.muted[k(a.key)] = true;
  }
  return out;
}

// What makes a linked Mac read this one again: its rows' state, never this Mac's own view of other Macs (else two
// linked Macs would wake each other for ever).
const stateSig = (snapshot) => { const p = partsOf(snapshot); return crypto.createHash("sha256").update(JSON.stringify([p.roster, p.agents, p.muted])).digest("base64"); };

// One peer's row for the picker, never its key. c: the client's state for it.
function peerRow(peer, c, now, offlineMs = OFFLINE_MS) {
  const seen = c && Number.isFinite(c.seenAt) ? c.seenAt : null;
  const online = seen !== null && now - seen < offlineMs && !c.gone;
  return { name: peer.name, host: peer.host, online, lastSeen: seen, quiet: online ? c.quiet || 0 : 0,
    update: !!(c && Number.isFinite(c.proto) && c.proto !== PROTO), gone: !!(c && c.gone) };
}

module.exports = { PROTO, CODE_LEN, PAIR_MS, MAX_BAD_CODES, BEAT_MS, OFFLINE_MS, MAX_PEERS, KEY_RE, LOOK, SEND, SEND_MAX_BYTES, SEND_BODY_MAX, sendArgs, sendMark, sendOffline, sendUpdate, sendUnsure, newKey, newCode, normCode, same,
  validName, validHost, sameName, parsePeer, parsePeers, pairRefusal, peerOf, callerOf, notOverLink, updateLine, partsOf, quietCount, linkedKey, splitKey, viewOf, stateSig, peerRow };
