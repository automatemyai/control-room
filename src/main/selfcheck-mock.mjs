// The Claude Code signals check's local mock of the Messages API (SPEC "Self-check", Claude Code signals), ported from
// the Researcher's scratch harness (2026-11-05). 🚨 Never reads or logs request headers (an OAuth token rides there);
// the optional log holds only method, path and the scenario served. One scenario per server: HEAD /api/hello → 200,
// everything else → the scenario's error. Listens on 127.0.0.1 only, on a free port the OS picks.
// As a script: MODE=<scenario> [PORT=n] [MOCK_LOG=file] node selfcheck-mock.mjs (prints the port).
import http from "node:http";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const err = (type, message) => JSON.stringify({ type: "error", error: { type, message }, request_id: "req_mock" });

export function scenarios(now = Date.now()) {
  const reset = Math.floor(now / 1000) + 3600;
  return {
    r429: { status: 429, body: err("rate_limit_error", "Number of request tokens has exceeded your per-minute rate limit"), headers: {} },
    r529: { status: 529, body: err("overloaded_error", "Overloaded"), headers: {} },
    r500: { status: 500, body: err("api_error", "Internal server error"), headers: {} },
    r402: { status: 402, body: err("billing_error", "Your credit balance is too low"), headers: {} },
    r400: { status: 400, body: err("invalid_request_error", "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."), headers: {} },
    // The plan limit, replayed from the shape of a real limit row (2026-11-05: 429, quotaLimits status rejected,
    // rateLimitType five_hour, overage rejected out_of_credits, no fallback).
    plan: { status: 429, body: err("rate_limit_error", "This request would exceed your account's rate limit. Please try again later."), headers: {
      "anthropic-ratelimit-unified-status": "rejected",
      "anthropic-ratelimit-unified-reset": String(reset),
      "anthropic-ratelimit-unified-representative-claim": "five_hour",
      "anthropic-ratelimit-unified-5h-status": "rejected",
      "anthropic-ratelimit-unified-5h-reset": String(reset),
      "anthropic-ratelimit-unified-5h-utilization": "1.0",
      "anthropic-ratelimit-unified-overage-status": "rejected",
      "anthropic-ratelimit-unified-overage-disabled-reason": "out_of_credits",
      "anthropic-ratelimit-unified-fallback": "unavailable",
      "retry-after": "3600",
    } },
  };
}

// → Promise<{ port, close() }>. port 0 = a free one.
export function startMock(mode, { port = 0, log = null } = {}) {
  const S = scenarios();
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const s = req.url.startsWith("/api/hello") ? { status: 200, body: "", headers: {} } : S[mode];
      if (log) { try { appendFileSync(log, `${new Date().toISOString()} ${req.method} ${req.url.split("?")[0]} -> ${mode} ${s ? s.status : 404}\n`); } catch { /* none */ } }
      if (!s) { res.writeHead(404); return res.end(); }
      res.writeHead(s.status, { "content-type": "application/json", "request-id": "req_mock", ...s.headers });
      res.end(s.body);
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve({ port: server.address().port, close: () => new Promise((r) => server.close(() => r())) }));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const m = await startMock(process.env.MODE, { port: Number(process.env.PORT || 0), log: process.env.MOCK_LOG || null });
  console.log(m.port);
}
