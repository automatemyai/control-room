"use strict";
// THROWAWAY: step 1 of the phone pairing redesign (SPEC § Owed and open › phone pairing redesign). Measures, from the neutral page on GitHub Pages, the
// two unknowns that need a Mac: a cross-address call carrying a token, and an alert signed with a key the page made.
// Removed in step 2.
// 🚨 Answers ONLY the neutral page's origin, ONLY under /probe/, and ONLY while the probe file
// (~/.control-room/pairing-probe.json: { code, until }) holds a code and an unexpired `until`. No session, no data,
// no Mac powers: ping (the token check), push (one test alert to the subscription the page sends, signed with the
// page's own key), report (the page's results, saved for the lane to read). Never logs a code, key, endpoint or body.

const fs = require("fs");
const crypto = require("crypto");
const { cleanSub } = require("./push");

const ORIGIN = "https://automatemyai.github.io";
const MAX_BODY = 16 * 1024;
const B64U = /^[A-Za-z0-9_-]{20,200}$/;

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } }
function same(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function body(req) {
  return new Promise((resolve) => {
    let size = 0; const parts = [];
    req.on("data", (c) => { size += c.length; if (size > MAX_BODY) { req.destroy(); resolve(null); } else parts.push(c); });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(parts).toString("utf8"))); } catch { resolve(null); } });
    req.on("error", () => resolve(null));
  });
}

// deps: { file (the probe file), resultsFile (where report writes), host (this Mac's phone host), webpush?, now? }
// → (req, res) → handled? (true: answered here; false: not the probe's, the door goes on as before)
function createProbe({ file, resultsFile, host = "", webpush = null, now = Date.now, log = (m) => console.log("probe: " + m) }) {
  const armed = () => {
    const p = readJson(file);
    return p && typeof p.code === "string" && p.code.length >= 16 && Number.isFinite(p.until) && now() < p.until ? p : null;
  };
  const head = { "Access-Control-Allow-Origin": ORIGIN, Vary: "Origin", "Content-Type": "application/json", "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff" };
  const send = (res, status, obj) => { res.writeHead(status, head); res.end(JSON.stringify(obj)); };

  return function probe(req, res) {
    const p = String(req.url || "/").split("?")[0];
    if (!p.startsWith("/probe/") || req.headers.origin !== ORIGIN) return false;
    const on = armed();
    if (!on) return false; // disarmed: the door answers as if the probe never existed
    if (req.method === "OPTIONS") {
      res.writeHead(204, { ...head, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Max-Age": "600" });
      res.end(); return true;
    }
    if (req.method !== "POST") { send(res, 405, { ok: false }); return true; }
    const auth = String(req.headers.authorization || "");
    if (!auth.startsWith("Bearer ") || !same(auth.slice(7), on.code)) { send(res, 401, { ok: false, error: "bad token" }); return true; }
    (async () => {
      const b = await body(req);
      if (p === "/probe/ping") { send(res, 200, { ok: true, mac: host }); return; }
      if (p === "/probe/report") {
        if (!b || typeof b !== "object") { send(res, 400, { ok: false }); return; }
        fs.writeFileSync(resultsFile, JSON.stringify({ at: new Date(now()).toISOString(), ua: String(req.headers["user-agent"] || "").slice(0, 300), ...b }, null, 2), { mode: 0o600 });
        send(res, 200, { ok: true }); return;
      }
      if (p === "/probe/push") {
        const sub = cleanSub(b && b.sub);
        if (!sub || !B64U.test(String(b.publicKey)) || !B64U.test(String(b.privateKey))) { send(res, 400, { ok: false, error: "bad subscription or key" }); return; }
        const wp = webpush || require("web-push");
        const label = String(host).split(".")[0] || "this Mac";
        try {
          const r = await wp.sendNotification(sub, JSON.stringify({ title: "Control Room", body: `Test alert from ${label}` }),
            { vapidDetails: { subject: ORIGIN, publicKey: b.publicKey, privateKey: b.privateKey }, TTL: 600, urgency: "high" });
          send(res, 200, { ok: true, status: r && r.statusCode });
        } catch (e) { log(`push failed (${e && e.statusCode || e && e.name || "error"})`); send(res, 200, { ok: false, status: e && e.statusCode || 0 }); }
        return;
      }
      send(res, 404, { ok: false });
    })().catch(() => { if (!res.headersSent) send(res, 500, { ok: false }); });
    return true;
  };
}

module.exports = { createProbe, ORIGIN };
