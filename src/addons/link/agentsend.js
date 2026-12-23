"use strict";
const { crHome } = require("../../lib/home"); // the app's home folder (lib/home.js)
// One agent's message to an agent on another of the user's Macs (SPEC "Agents' messages across Macs"). Two halves:
//   createAgentInbox: the receiving Mac. The link door (door.js) hands it a paired Mac's `agentSend`; it finds the
//     agent, refuses unless that agent is running with no question waiting on the user, types the tagged line through
//     this Mac's own composer (a working agent takes it mid-turn, as the user's own send) and logs it. Nothing is queued.
//   createAgentOutbox: the sending Mac. hooks/cr-send.mjs talks to its socket (~/.control-room/link-send.sock, 0600);
//     the sender is found from the caller's process (never from what it claims), and the message goes over the link
//     with that Mac's pair key, which no agent's command is handed.
// 🚨 On once two Macs are linked, unless the user turned it off (Settings › Macs, or the menu bar icon of a Mac with no
// window; config `linkAgentMessages: false`). It has to be on at BOTH Macs. Off, the door
// refuses by name and the socket answers "off on this Mac"; the switch is read each time, so no restart. A typed line is a USER message in the transcript; the tag and the log line (pane,
// session, size, hash of the whole line) are what a project's own checks tell it from the user's words by.
// Same-user trust, as pairdoor.js: the socket refuses a command that is no agent's; a program written to lie about
// its process id can name another agent of this Mac as the sender. It still cannot answer a card or send as the user.

const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const A = require("./lib-agentsend");
const L = require("./lib");
const { dropInvisible } = require("../../lib/prompt");
const T = require("./lib-terminal");

const SOCKET = path.join(crHome(os.homedir()), "link-send.sock");
const LINE_MAX = A.BODY_MAX;

// deps: { me() → { name }, roster() → [{ key, name, letter? }], isRunning(key), statusOf(key) → "idle" | "busy" | …,
//         blocked?(key) → "" or why this agent takes no message now, type(key, line) → Promise (throws its refusal),
//         sessionOf?(key), paneOf?(key), rate?, log }
function createAgentInbox({ me, roster, isRunning, statusOf, blocked = () => "", type, sessionOf = () => null, paneOf = () => null, rate = A.createRate(), log = () => {} }) {
  // (the paired Mac's saved name, [to, from, text]) → { ok: true } | { ok: false, error }
  return async function take(peerName, args) {
    const mac = me().name;
    const [to, from, text] = args;
    const hit = A.resolveTo(to, roster(), mac);
    const say = (how, key, line) => log(`agent message from ${from} on ${peerName}: ${how}${line ? `, ${A.lineMark(line)}` : ""}, session ${(key && sessionOf(key)) || "unknown"}, pane ${(key && paneOf(key)) || "unknown"}, to ${key || "nobody"}`);
    if (hit.error) { say("refused (no such agent)", null); return { ok: false, error: hit.error }; }
    const key = hit.key, row = roster().find((a) => a.key === key), name = A.labelOf(row) || key;
    if (!isRunning(key)) { say("refused (not running)", key); return { ok: false, error: A.WORDS.notRunning(name, mac) }; }
    const why = blocked(key);
    if (why) { say("refused (held)", key); return { ok: false, error: A.WORDS.held(name, mac, why) }; }
    if (statusOf(key) !== "idle") { say("refused (asking)", key); return { ok: false, error: A.WORDS.busy(name, mac) }; }
    if (!rate.take(`${from}@${peerName}>${key}`)) { say("refused (rate)", key); return { ok: false, error: A.WORDS.rate }; }
    // As the composer types it (invisible format characters dropped, trailing spaces trimmed), so link.log's hash is the row's.
    const line = dropInvisible(A.tagLine(from, peerName, text)).replace(/\s+$/, "");
    try { await type(key, line); }
    catch (e) { say("refused (not typed)", key, line); return { ok: false, error: `${name} on ${mac}: ${String((e && e.message) || "the message could not be typed.")}` }; }
    say("delivered", key, line);
    return { ok: true };
  };
}

// deps: { on?() → are agents' messages on, read each time (none: on), me() → { name }, peers() → [names], macOf?(name) → the linked Mac that name means, by its name now (none: peers() by name), roster() → [{ key, name, letter? }], procs() → Promise<ps text>,
//         owners() → Map pid → agent key, send(mac, to, from, text) → { ok } | { ok: false, error } (client.js agentSend),
//         macs?() → [lib-agentsend.js macRow] (the linked Macs and their agents, for hooks/cr-agents.mjs), rate?, log }
function createAgentOutbox({ on = () => true, me, peers, macOf = (n) => peers().find((x) => L.sameName(x, n)) || null, roster, procs, owners, send, macs = () => [], rate = A.createRate(), log = () => {} }) {
  async function ask(req) {
    // The agent list's read ({ list: true }; hooks/cr-agents.mjs): this Mac's name and each linked Mac with its agents,
    // as known this moment. A read, so any command of the user's may ask; nothing is stored or logged.
    // Off: said by the app itself (`off`), so a command can tell "off on this Mac" from "Switchboard is not running".
    if (on() !== true) return { ok: false, off: true, error: A.WORDS.offHere };
    if (req && typeof req === "object" && req.list === true) return { ok: true, me: me().name, macs: macs() };
    if (!req || typeof req !== "object" || !Number.isInteger(req.pid)) return { ok: false, error: A.WORDS.notAgent };
    let key = null;
    try { key = A.senderOf(req.pid, T.parsePs(await procs()), owners()); } catch { key = null; }
    const from = key ? A.labelOf(roster().find((a) => a.key === key) || { key }) : "";
    if (!from) return { ok: false, error: A.WORDS.notAgent };
    const addr = A.splitAddress(req.to);
    if (!addr) return { ok: false, error: A.WORDS.address };
    if (L.sameName(addr.mac, me().name)) return { ok: false, error: A.WORDS.sameMac(addr.agent) };
    const mac = macOf(addr.mac); // by its name now, or one it went by before (lib.js peerNamed)
    if (!mac) return { ok: false, error: A.WORDS.notLinked(addr.mac) };
    if (!A.validText(req.text)) return { ok: false, error: A.WORDS.text };
    const mark = `${L.sendMark(req.text)}, to ${addr.agent}`;
    if (!rate.take(`${key}>${addr.agent.toLowerCase()}@${mac.toLowerCase()}`)) { log(`agent message from ${from} to ${mac}: refused here (rate), ${mark}`); return { ok: false, error: A.WORDS.rate }; }
    let r;
    try { r = await send(mac, addr.agent, from, req.text); } catch { r = null; }
    const ok = !!(r && r.ok === true);
    log(`agent message from ${from} to ${mac}: ${ok ? "delivered" : r && r.unsure ? "no answer" : "refused"}, ${mark}`);
    return ok ? { ok: true, out: `Delivered to ${addr.agent} on ${mac}.` } : { ok: false, error: (r && typeof r.error === "string" && r.error) || `${mac} could not answer.` };
  }

  // One connection = one request line ({ pid, to, text }, or { list: true }), one answer line.
  function onConnection(c) {
    let buf = "", done = false;
    c.setEncoding("utf8");
    c.on("error", () => {});
    c.on("data", (chunk) => {
      if (done) return;
      buf += chunk;
      if (buf.length > LINE_MAX) { c.destroy(); return; }
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      done = true;
      let req = null;
      try { req = JSON.parse(buf.slice(0, nl)); } catch { c.destroy(); return; }
      ask(req).catch(() => ({ ok: false, error: "Something went wrong." })).then((r) => { try { c.end(JSON.stringify(r) + "\n"); } catch { /* gone */ } });
    });
  }

  function serve(sockPath = SOCKET) {
    fs.mkdirSync(path.dirname(sockPath), { recursive: true, mode: 0o700 });
    try { if (fs.lstatSync(sockPath).isSocket()) fs.unlinkSync(sockPath); } catch { /* none */ }
    const server = net.createServer(onConnection);
    server.on("error", (e) => log(`the agents' message socket failed (${(e && e.code) || "error"})`));
    const old = process.umask(0o177); // born 0600
    try { server.listen(sockPath); } finally { process.umask(old); }
    server.on("listening", () => { try { fs.chmodSync(sockPath, 0o600); } catch { /* listen failed */ } });
    return { server, close: () => { server.close(); try { fs.unlinkSync(sockPath); } catch { /* gone */ } } };
  }

  return { ask, serve, onConnection };
}

module.exports = { createAgentInbox, createAgentOutbox, SOCKET };
