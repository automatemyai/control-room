"use strict";
// Prompts from the hook (SPEC § Prompts from the hook): the socket hooks/cr-permit.mjs connects to. One connection =
// one PermissionRequest waiting in a lane. Main shows it as the lane's card; only the user's click writes a decision, once,
// on that request's own connection. The connection closing (answered in the terminal, Remote Control, auto-block,
// the lane gone) drops the card at once. Tool input lives in memory only, never logged.

const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { permitCard, permitDecision, hookOutput } = require("../lib/permit");

const LINE_MAX = 4 * 1024 * 1024;

// deps: { sockPath, laneOf(sessionId) → key | null, changed(key), who? (config userName, for the Deny message) }
function startPermit(deps) {
  const held = new Map();   // id -> { key, req, sock, at, card }
  const dir = path.dirname(deps.sockPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch {}
  try { fs.unlinkSync(deps.sockPath); } catch {}  // removed and rebound at start: nothing else keeps its place

  function drop(id) {
    const h = held.get(id);
    if (!h) return;
    held.delete(id);
    deps.changed(h.key);
  }

  const server = net.createServer((sock) => {
    let buf = "", id = null;
    sock.setEncoding("utf8");
    sock.on("error", () => {});
    sock.on("close", () => { if (id) drop(id); });
    sock.on("data", (chunk) => {
      if (id) return;                       // one request per connection; anything after it is ignored
      buf += chunk;
      if (buf.length > LINE_MAX) { sock.destroy(); return; }
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      let req;
      try { req = JSON.parse(buf.slice(0, nl)); } catch { sock.destroy(); return; }
      const key = req && typeof req.session_id === "string" ? deps.laneOf(req.session_id) : null;
      if (!key) { sock.end(); return; }    // a session no lane runs never draws a card
      id = crypto.randomBytes(9).toString("base64url");
      held.set(id, { key, req, sock, at: Date.now(), card: permitCard(id, req) });
      sock.write(JSON.stringify({ held: true }) + "\n");
      deps.changed(key);
    });
  });
  server.on("error", () => {});
  server.listen(deps.sockPath, () => { try { fs.chmodSync(deps.sockPath, 0o600); } catch {} });

  return {
    // The lane's oldest waiting card, or null.
    cardOf(key) {
      let best = null;
      for (const h of held.values()) if (h.key === key && (!best || h.at < best.at)) best = h;
      return best ? best.card : null;
    },
    // The user's click (either door). → { moved, declined }; throws when the prompt is gone.
    answer(key, fp, option) {
      const id = String(fp || "").replace(/^hook:/, "");
      const h = held.get(id);
      if (h && (h.sock.destroyed || !h.sock.writable)) drop(id);
      if (!h || h.key !== key || !held.has(id)) throw new Error("The prompt changed. Look again.");
      const decision = permitDecision(h.req, option, deps.who);
      if (!decision) throw new Error("That choice is not on this prompt.");
      held.delete(id);                      // once: a second click finds nothing
      h.sock.end(JSON.stringify(hookOutput(decision)) + "\n");
      deps.changed(key);
      return { moved: true, declined: decision.behavior === "deny" };
    },
    close() { for (const h of held.values()) h.sock.destroy(); held.clear(); server.close(); },
    _held: held,
  };
}

module.exports = { startPermit };
