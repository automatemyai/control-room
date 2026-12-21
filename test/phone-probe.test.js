"use strict";
// THROWAWAY pairing-redesign probe (src/main/phone/probe.js): answers the neutral page's origin only, under /probe/ only,
// only while armed and unexpired, and only with the right token. Removed with the probe in step 2.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createProbe, ORIGIN } = require("../src/main/phone/probe");

const CODE = "abcdefghijklmnopqrstuvwx";
const SUB = { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "BPxxxxxxxxxxxxxxxx", auth: "aaaaaaaaaaaa" } };
const KEY = { publicKey: "B".repeat(87), privateKey: "p".repeat(43) };

async function withProbe(opts, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "probe-"));
  const file = path.join(dir, "p.json"), resultsFile = path.join(dir, "r.json");
  if (opts.armed !== false) fs.writeFileSync(file, JSON.stringify({ code: CODE, until: opts.until ?? Date.now() + 60000 }));
  const sent = [];
  const webpush = { sendNotification: async (sub, payload, o) => { sent.push({ sub, payload, o }); return { statusCode: 201 }; } };
  const probe = createProbe({ file, resultsFile, host: "mini.example.ts.net", webpush, log: () => {} });
  const srv = http.createServer((req, res) => { if (!probe(req, res)) { res.writeHead(418); res.end(); } });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${srv.address().port}`;
  const call = async (p, { origin = ORIGIN, token = CODE, method = "POST", body } = {}) => {
    const r = await fetch(url + p, { method, headers: { Origin: origin, ...(token ? { Authorization: "Bearer " + token } : {}), "Content-Type": "application/json" },
      body: method === "POST" ? JSON.stringify(body || {}) : undefined });
    return { status: r.status, acao: r.headers.get("access-control-allow-origin"), json: r.status === 418 || r.status === 204 ? null : await r.json() };
  };
  try { await fn({ call, sent, resultsFile }); } finally { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}

test("unarmed, expired, another origin or another path: not handled at all", async () => {
  await withProbe({ armed: false }, async ({ call }) => assert.equal((await call("/probe/ping")).status, 418));
  await withProbe({ until: Date.now() - 1 }, async ({ call }) => assert.equal((await call("/probe/ping")).status, 418));
  await withProbe({}, async ({ call }) => {
    assert.equal((await call("/probe/ping", { origin: "https://evil.github.io" })).status, 418);
    assert.equal((await call("/api/snapshot")).status, 418);
  });
});

test("armed: a wrong or missing token is refused; the right one pings with CORS for the page only", async () => {
  await withProbe({}, async ({ call }) => {
    assert.equal((await call("/probe/ping", { token: "x".repeat(24) })).status, 401);
    assert.equal((await call("/probe/ping", { token: "" })).status, 401);
    const ok = await call("/probe/ping");
    assert.equal(ok.status, 200); assert.equal(ok.acao, ORIGIN); assert.deepEqual(ok.json, { ok: true, mac: "mini.example.ts.net" });
    const pre = await call("/probe/ping", { method: "OPTIONS", token: "" });
    assert.equal(pre.status, 204); assert.equal(pre.acao, ORIGIN);
  });
});

test("push signs with the page's own key; a bad subscription sends nothing; report is saved", async () => {
  await withProbe({}, async ({ call, sent, resultsFile }) => {
    assert.equal((await call("/probe/push", { body: { sub: { endpoint: "https://evil.example/x", keys: SUB.keys }, ...KEY } })).status, 400);
    assert.equal(sent.length, 0);
    const r = await call("/probe/push", { body: { sub: SUB, ...KEY } });
    assert.deepEqual(r.json, { ok: true, status: 201 });
    assert.equal(sent[0].o.vapidDetails.publicKey, KEY.publicKey);
    assert.match(JSON.parse(sent[0].payload).body, /from mini/);
    assert.equal((await call("/probe/report", { body: { camera: "ok" } })).status, 200);
    assert.equal(JSON.parse(fs.readFileSync(resultsFile, "utf8")).camera, "ok");
  });
});
