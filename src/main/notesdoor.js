"use strict";
// The lanes' door to Notes (SPEC "Notes" › The lane's door): the socket hooks/cr-note.mjs connects to. One connection =
// one request line, one answer line. The caller's lane is found from ITS OWN session id (laneOf, as the permission
// hook's socket does), never from an argument, so a lane touches only its own items. A session no agent runs gets a
// refusal. The rules and the words answered are state-api.js laneNote's; nothing is logged.

const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");

const LINE_MAX = 64 * 1024;
const NOBODY = "This session is not one of Control Room's agents, so it has no notes door.";

// deps: { sockPath, laneOf(sessionId) → key | null, handle(key, req) → { ok, out } | { ok: false, error } }
function startNotesDoor(deps) {
  const dir = path.dirname(deps.sockPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch {}
  try { fs.unlinkSync(deps.sockPath); } catch {}  // removed and rebound at start: nothing else keeps its place

  function answer(req) {
    const key = req && typeof req === "object" && typeof req.session_id === "string" ? deps.laneOf(req.session_id) : null;
    if (!key) return { ok: false, error: NOBODY };
    let r;
    try { r = deps.handle(key, req); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
    return r && r.ok === true ? { ok: true, out: typeof r.out === "string" ? r.out : "" } : { ok: false, error: (r && r.error) || "That did not go." };
  }

  const server = net.createServer((sock) => {
    let buf = "", done = false;
    sock.setEncoding("utf8");
    sock.on("error", () => {});
    sock.on("data", (chunk) => {
      if (done) return;                     // one request per connection; anything after it is ignored
      buf += chunk;
      if (buf.length > LINE_MAX) { sock.destroy(); return; }
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      done = true;
      let req;
      try { req = JSON.parse(buf.slice(0, nl)); } catch { sock.destroy(); return; }
      sock.end(JSON.stringify(answer(req)) + "\n");
    });
  });
  server.on("error", () => {});
  server.listen(deps.sockPath, () => { try { fs.chmodSync(deps.sockPath, 0o600); } catch {} });

  return { close() { server.close(); }, _server: server };
}

module.exports = { startNotesDoor };
