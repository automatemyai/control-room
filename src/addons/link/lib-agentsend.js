"use strict";
// One agent's message to an agent on another of the user's Macs, the pure half (SPEC "Agents' messages across Macs"):
// the address, the sender found from the caller's process, the line as it is typed, the rate, the words.
// No file, no network, no clock of its own.
// 🚨 The line is typed into the other agent's pane, so it lands in the transcript as a USER message. Its first
// characters are always the tag "[From <agent> on <Mac>] ": the Mac is the paired Mac's saved name and the agent is
// named by that Mac's Switchboard from the caller's pane, never from what the sender wrote.

const crypto = require("crypto");
const L = require("./lib");

const CALL = "agentSend";            // the door's name for it (door.js)
const MAX_CHARS = 8000;              // one message
const BODY_MAX = 64 << 10;           // its request, as JSON
const RATE_MAX = 20;                 // messages a minute from one agent to one agent, then refused (a loop guard)
const RATE_MS = 60 * 1000;
const FROM_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u; // a sender's label: a letter or a name, never a bracket or "@"
const TAG_RE = /^\[From ([^\]\n]{1,40}) on ([^\]\n]{1,40})\] /;

const clean = (s) => typeof s === "string" && !/[\x00-\x08\x0b-\x1f\x7f]/.test(s);
const validText = (t) => clean(t) && !!t.trim() && t.length <= MAX_CHARS;
const validFrom = (f) => typeof f === "string" && FROM_RE.test(f);
const validTo = (t) => typeof t === "string" && !!t.trim() && t.length <= 80 && !/[\x00-\x1f\x7f]/.test(t);

// [to, from, text] exactly, or null. to: the word naming an agent on the receiving Mac; from: the sender's label.
function agentArgs(list) {
  if (!Array.isArray(list) || list.length !== 3) return null;
  const [to, from, text] = list;
  return validTo(to) && validFrom(from) && validText(text) ? [to.trim(), from, text] : null;
}

// "<agent>@<Mac>" → { agent, mac } or null. A Mac's name holds no "@", so the last one splits it.
function splitAddress(v) {
  const s = typeof v === "string" ? v.trim() : "";
  const i = s.lastIndexOf("@");
  if (i < 1) return null;
  const agent = s.slice(0, i).trim(), mac = s.slice(i + 1).trim();
  return validTo(agent) && L.validName(mac) ? { agent, mac } : null;
}

// The line as typed: Switchboard's label line naming the sender (his 12-17), then the text. A sender or Mac name the
// label cannot carry (a colon) keeps the old "[From <sender> on <Mac>] " line. The tag is the only thing a hook or a
// project's own check may trust about where it came from.
const Button = require("../../lib/buttontag");
const tagLine = (from, mac, text) => Button.crLine(`from ${from} on ${mac}`, "Message", text) || `[From ${from} on ${mac}] ${text}`;
// A typed user message → { from, mac } when it opens with either tag, else null.
function tagOf(text) {
  const m = TAG_RE.exec(String(text ?? ""));
  if (m) return { from: m[1], mac: m[2] };
  const c = /^\[(?:Control Room|Switchboard) · from ([^\[\]\n:]{1,40}?) on ([^\[\]\n:]{1,40}): Message\]\n\S/.exec(String(text ?? ""));
  return c ? { from: c[1], mac: c[2] } : null;
}
// What a log may say of a delivered line: its size and the hash of the WHOLE line as typed (tag included), so a
// project's "the user wrote it" check can match the transcript's message and leave it out.
const lineMark = (line) => `${Buffer.byteLength(String(line), "utf8")} bytes, sha256 ${crypto.createHash("sha256").update(String(line), "utf8").digest("hex")}`;

// The sender's label from this Mac's roster row: its letter when it has one, else its name, else its key.
function labelOf(row) {
  const pick = [row && row.letter, row && row.name, row && row.key].find((v) => validFrom(typeof v === "string" ? v.trim() : ""));
  return pick ? pick.trim() : "";
}

// Which agent a word names on this Mac's roster ([{ key, name, letter? }]): its key, else its letter, else its whole
// name (the first rule with a hit decides; letters and names without regard to case). → { key } or { error }.
function resolveTo(word, roster, mac) {
  const w = String(word ?? "").trim(), hit = matchTo(w, roster);
  if (hit.length === 1) return { key: hit[0].key };
  if (hit.length > 1) return { error: `"${w}" names ${hit.length} agents on ${mac}. Use one's key: ${hit.map((a) => a.key).join(", ")}.` };
  return { error: `No agent on ${mac} is called "${w}".` };
}
// The rows that rule picks (none, one, or the several a word names). hooks/cr-agents.mjs reads a linked Mac's list by
// the same rule, so what it resolves is what a message would reach.
function matchTo(word, roster) {
  const w = String(word ?? "").trim(), lc = w.toLowerCase();
  const rows = Array.isArray(roster) ? roster.filter((a) => a && typeof a.key === "string" && a.key) : [];
  const rules = [(a) => a.key === w, (a) => typeof a.letter === "string" && a.letter.toLowerCase() === lc, (a) => typeof a.name === "string" && a.name.trim().toLowerCase() === lc];
  for (const rule of rules) { const hit = rows.filter(rule); if (hit.length) return hit; }
  return [];
}

// One linked Mac as the agent list shows it (SPEC "Agent lookup" › Other Macs). row: lib.js peerRow; snapshot: that
// Mac's last one (client.js snapshotOf); myVersion: this Mac's. → { name, online, lastSeen, update, updateReady (it
// has an update the user can start from this Mac's row: lib-devices.js updateOf), gone, agents: [{ key, letter, name,
// running, status }] }, never a key or an address. status: "busy" (working, waiting on the user, or stopped at a
// limit) or "idle", as that Mac last said; the receiving Mac decides again when a message arrives. An offline Mac's
// agents keep their names, but running and status are null: a state last heard before it went quiet is not known now.
function macRow(row, snapshot, myVersion = "") {
  const u = require("./lib-devices").updateOf(row, myVersion);
  const online = !!(row && row.online), { roster, agents } = L.partsOf(snapshot);
  return { name: row.name, ...(Array.isArray(row.was) && row.was.length ? { was: row.was } : {}), online, lastSeen: Number.isFinite(row.lastSeen) ? row.lastSeen : null, update: !!row.update, updateReady: !!(u && u.button), gone: !!row.gone,
    agents: roster.map((a) => {
      const r = agents[a.key] && typeof agents[a.key] === "object" ? agents[a.key] : null, running = !!(r && r.running === true);
      return { key: a.key, letter: typeof a.letter === "string" && a.letter ? a.letter : null, name: a.name, running: online ? running : null,
        status: online && running ? (r.status === "working" || r.status === "needs" || r.limit ? "busy" : "idle") : null };
    }) };
}

// Which agent's process asked: walk up from `pid` through its parents to the first process an agent's pane or session
// owns. procs: Map pid → { ppid } (lib-terminal.js parsePs); owners: Map pid → agent key. → key or null.
function senderOf(pid, procs, owners) {
  let cur = Number.isInteger(pid) && pid > 1 ? pid : 0;
  for (let hops = 0; cur > 1 && hops < 64; hops++) {
    if (owners.has(cur)) return owners.get(cur);
    const p = procs.get(cur);
    if (!p) return null;
    cur = p.ppid;
  }
  return null;
}

// At most `max` takes per `windowMs` for one id. take(id) → true (counted) or false (refused, not counted).
function createRate({ max = RATE_MAX, windowMs = RATE_MS, now = Date.now } = {}) {
  const seen = new Map(); // id → [times]
  return {
    take(id) {
      const t = now(), list = (seen.get(id) || []).filter((at) => t - at < windowMs);
      if (list.length >= max) { seen.set(id, list); return false; }
      list.push(t); seen.set(id, list);
      if (seen.size > 500) for (const [k, v] of seen) if (!v.some((at) => t - at < windowMs)) seen.delete(k);
      return true;
    },
  };
}

const WORDS = {
  off: (mac) => `${mac} doesn't take agents' messages. Its user turns that on there (Settings › Devices).`,
  offHere: "Agents' messages to other Macs are off on this Mac. Its user turns that on (Settings › Devices).",
  notAgent: "cr-send runs from an agent's own session: Switchboard found no agent above this command.",
  address: 'Name the agent and its Mac: cr-send "<agent>@<Mac>" --file <text file>.',
  sameMac: (agent) => `${agent} is on this Mac: use SendMessage (cr-agents resolve ${agent} names the session).`,
  notLinked: (mac) => `No linked Mac is called ${mac}.`,
  text: `A message is plain text, not blank, at most ${MAX_CHARS} characters.`,
  rate: `Refused: more than ${RATE_MAX} messages to that agent in a minute.`,
  notRunning: (name, mac) => `${name} isn't running on ${mac}, so nothing was sent.`,
  busy: (name, mac) => `${name} on ${mac} is waiting on its user's answer to a question, so nothing was sent. Try again once it is answered.`,
  held: (name, mac, why) => `${name} on ${mac} can't take a message now (${why}). Nothing was sent.`,
  away: (mac) => `Not sent: ${mac} is offline.`,
  unsure: (mac) => `${mac} stopped answering, so this may not have been delivered. Don't send it again unasked.`,
};

// May an agent take a message now? session: Claude Code's session-file status (lib/sessions.js laneStatus); record: its
// hook record's status. Working or idle, yes: a working agent takes it mid-turn as it takes the user's own send, as
// SendMessage does on one Mac (his 2026-12-20 11:34 AM CST: "just like they do same device agents, no block"). Never
// while a question or permission card waits on the user: the typed text could answer it. session is kept for the caller.
const takesMessage = (session, record) => record !== "needs";

module.exports = { CALL, MAX_CHARS, BODY_MAX, RATE_MAX, RATE_MS, FROM_RE, TAG_RE, validText, validFrom, validTo, agentArgs, splitAddress, tagLine, tagOf, lineMark, labelOf, resolveTo, matchTo, macRow, senderOf, createRate, takesMessage, WORDS };
