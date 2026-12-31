"use strict";
// Linked Switchboards (SPEC "Linked Switchboards"), stage 1: pairing by a 6-digit code, the pair key kept behind
// a locked file, the look-only door and each linked Mac's watcher; stage 2 piece A: a linked Mac's rows re-keyed for
// this Mac's page and the three reads both doors reach; piece B: Settings > Devices; piece C: the picker and a
// linked Mac's look-only view. Two Switchboards stand on 127.0.0.1 with a
// scratch folder: no Electron, no tailnet.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const vm = require("vm");
const L = require("../lib");
const { createPeerStore, FILE, UNREAD } = require("../store");
const { createPairing } = require("../door");
const { createAddresses } = require("../addresses");
const { createLink } = require("../main");
const { createLinkClient } = require("../client");
const A = require("../../../main/addons");
const { createPhoneServer } = require("../../../main/phone/server");
const { ROUTES } = require("../../../main/phone/routes");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await wait(15); }
  return false;
}
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "cr-link-")); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const KEY = L.newKey();
// A Mac's snapshot as main pushes it (the three parts a row is drawn from): one agent per status given.
const snap = (...statuses) => ({ roster: statuses.map((_, i) => ({ key: "K" + i, name: "Agent " + i })), agents: Object.fromEntries(statuses.map((status, i) => ["K" + i, { status }])), muted: {} });

// Each Mac's tailnet address, and the lookup that answers it (addresses.js, stubbed: no DNS in a test).
const IPS = { "desk.example.ts.net": "100.64.0.1", "laptop.example.ts.net": "100.64.0.2", "church.example.ts.net": "100.64.0.3" };
const addressesOf = async (host) => (IPS[host] ? [IPS[host]] : null);
// Stands in for `tailscale serve` in front of the other Mac: every request a Mac makes carries its own address.
// `ip`: a function, so a test can move a Mac to another address (or to none) while it runs.
const served = (ip, seen = () => {}) => async (url, o = {}) => {
  const from = ip();
  const res = await fetch(url, { ...o, headers: { ...(o.headers || {}), ...(from ? { "X-Forwarded-For": from } : {}) } });
  seen(res.status);
  return res;
};

// One Switchboard: its link add-on behind a bare server on 127.0.0.1. `ports` maps a host name to that Mac's port.
async function mac(t, name, host, ports, api = {}, deps = {}) {
  const logs = [];
  const link = createLink({ dir: tmp(t), api: { snapshot: () => snap(), ...api }, macName: name, host, addressesOf, fetch: served(() => IPS[host]), ...deps,
    base: (p) => "http://127.0.0.1:" + ports[p.host], log: (m) => logs.push(m), beatMs: 40, retryMs: 40, refreshMs: 10, offlineMs: 200, callMs: 1000 });
  const server = http.createServer((req, res) => { if (!link.door(req, res)) { res.writeHead(404); res.end("core"); } });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  ports[host] = server.address().port;
  t.after(() => { link.stop(); server.close(); server.closeAllConnections(); });
  link.start();
  return { link, server, logs, url: "http://127.0.0.1:" + ports[host] };
}
async function pair(t, apiA = {}, apiB = {}, depsB = {}, depsA = {}) {
  const ports = {};
  const a = await mac(t, "Desk", "desk.example.ts.net", ports, apiA, depsA);
  const b = await mac(t, "Laptop", "laptop.example.ts.net", ports, apiB, depsB);
  const { code } = a.link.openPairing();
  const r = await b.link.pairWith("desk.example.ts.net", code);
  assert.deepEqual(r, { ok: true, name: "Desk" });
  return { a, b, ports };
}
// A bare request to a Mac's door, from the laptop's address unless `from` says otherwise (null: no address at all).
const req = (url, { method = "POST", key, body, link = true, from = IPS["laptop.example.ts.net"] } = {}) => fetch(url, { method,
  headers: { ...(link ? { "X-CR-Link": "1" } : {}), ...(key ? { Authorization: "Bearer " + key } : {}), ...(from ? { "X-Forwarded-For": from } : {}), "Content-Type": "application/json" },
  ...(method === "POST" ? { body: JSON.stringify(body || {}) } : {}) }).then(async (res) => ({ status: res.status, json: await res.json().catch(() => null) }));

test("the add-on is off without a phone host and a Mac name, and on with both", () => {
  assert.deepEqual(A.resolve(["link"], {}).off, [{ name: "link", why: "config unset: phoneHost, macName" }]);
  assert.equal(A.resolve(["link"], { phoneHost: "desk.example.ts.net", macName: "Desk" }).on[0].name, "link");
});

test("lib: a code is 6 digits, a key 32 random bytes; peers are checked, one per name and host", () => {
  for (let i = 0; i < 50; i++) assert.match(L.newCode(), /^\d{6}$/);
  assert.match(KEY, L.KEY_RE);
  assert.equal(Buffer.from(KEY, "base64url").length, 32);
  assert.equal(L.normCode(" 123-456 "), "123456");
  const p = { name: "Laptop", host: "laptop.example.ts.net", key: KEY };
  assert.deepEqual(L.parsePeers([p, { ...p, name: "laptop " }, { ...p, host: "x.example.ts.net", name: "Other" }, { ...p, key: "short" }, { ...p, host: "-bad" }, null]).map((x) => x.name), ["Laptop", "Other"]);
});

test("lib: pairing is refused for a shared name, the Mac itself and a bad name or address; the same host may pair again", () => {
  const me = { name: "Desk", host: "desk.example.ts.net" }, peers = [{ name: "Laptop", host: "laptop.example.ts.net", key: KEY }];
  assert.equal(L.pairRefusal({ name: "Church", host: "church.example.ts.net" }, me, peers), "");
  assert.equal(L.pairRefusal({ name: "Laptop", host: "laptop.example.ts.net" }, me, peers), "");
  assert.match(L.pairRefusal({ name: "desk", host: "church.example.ts.net" }, me, peers), /Both Macs are named Desk/);
  assert.match(L.pairRefusal({ name: "LAPTOP", host: "church.example.ts.net" }, me, peers), /already named LAPTOP/);
  assert.match(L.pairRefusal({ name: "Other", host: "desk.example.ts.net" }, me, peers), /itself/);
  assert.match(L.pairRefusal({ name: "<b>", host: "church.example.ts.net" }, me, peers), /can't use/);
  assert.match(L.pairRefusal({ name: "Other", host: "http://x/" }, me, peers), /can't use/);
});

test("lib: a key is found only as a whole Bearer value; the row never carries the key", () => {
  const peers = [{ name: "Laptop", host: "laptop.example.ts.net", key: KEY }];
  assert.equal(L.peerOf("Bearer " + KEY, peers).name, "Laptop");
  for (const h of [KEY, "bearer " + KEY, "Bearer " + KEY + "x", "Bearer " + L.newKey(), "", undefined]) assert.equal(L.peerOf(h, peers), null);
  const row = L.peerRow(peers[0], { seenAt: 1000, quiet: 2, proto: L.PROTO + 1 }, 2000);
  assert.deepEqual(row, { name: "Laptop", host: "laptop.example.ts.net", online: true, lastSeen: 1000, quiet: 2, update: true, gone: false, version: "", upd: null });
  assert.equal(L.peerRow(peers[0], { seenAt: 1000, quiet: 2 }, 1000 + L.OFFLINE_MS).online, false);
  assert.equal(L.peerRow(peers[0], { seenAt: 1000, quiet: 2 }, 1000 + L.OFFLINE_MS).quiet, 0);
  assert.equal(L.peerRow(peers[0], undefined, 5).online, false);
  assert.equal(L.quietCount(snap("needs", "working", "read", "needs")), 2);
  assert.equal(L.quietCount({ ...snap("needs", "unread"), muted: { K0: true, K1: true } }), 1, "a muted agent that needs the user still counts");
  assert.equal(L.quietCount({ roster: [{ key: "K0", name: "Gone" }, null, { key: 5 }], agents: { K1: { status: "needs" } }, muted: {} }), 0, "only a roster row with a record counts");
  for (const bad of [null, {}, { agents: [{ look: "needs" }] }, { roster: "x", agents: [] }]) assert.equal(L.quietCount(bad), 0);
});

test("pairing: 2 minutes, one Mac per click, closed by the 5th wrong code", () => {
  let t = 0;
  const p = createPairing({ now: () => t });
  assert.equal(p.take("000000"), false); // never opened
  let { code, expiresAt } = p.open();
  assert.equal(expiresAt, L.PAIR_MS);
  assert.equal(p.take(code), true);
  assert.equal(p.take(code), false); // spent
  ({ code } = p.open());
  t = L.PAIR_MS;
  assert.equal(p.take(code), false); // too late
  ({ code } = p.open());
  const wrong = code === "111111" ? "222222" : "111111";
  for (let i = 0; i < 4; i++) assert.equal(p.take(wrong), false);
  assert.equal(p.isOpen(), true);
  assert.equal(p.take(wrong), false);
  assert.equal(p.isOpen(), false);
  assert.equal(p.take(code), false); // the right code after 5 misses
});

test("store: the file is 0600; a new run reads it back; the last unlink removes it; a file left open to others is locked again", async (t) => {
  const dir = tmp(t);
  const s = createPeerStore({ dir, log: () => {} });
  assert.equal(s.state(), "idle");
  assert.deepEqual(await s.load(), []);
  assert.equal(s.state(), "ok");
  assert.deepEqual(await s.add({ name: "Laptop", host: "laptop.example.ts.net", key: KEY }), { ok: true });
  const file = path.join(dir, FILE);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(dir), [FILE]);
  fs.chmodSync(file, 0o644);
  const again = createPeerStore({ dir, log: () => {} });
  assert.deepEqual(again.peers(), []); // nothing before the read
  assert.equal((await again.load())[0].key, KEY);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const key2 = L.newKey();
  await again.add({ name: "Laptop", host: "laptop.example.ts.net", key: key2 }); // paired again: one row, the new key
  assert.deepEqual(again.peers().map((p) => p.key), [key2]);
  assert.deepEqual(await again.remove("laptop"), { ok: true });
  assert.equal(fs.existsSync(file), false);
});

test("store: a file that can't be read is never saved over, the door says try again, and no key reaches a log", async (t) => {
  const dir = tmp(t), logs = [];
  await createPeerStore({ dir, log: () => {} }).add({ name: "Laptop", host: "laptop.example.ts.net", key: KEY });
  const file = path.join(dir, FILE);
  fs.writeFileSync(file, "{ not a list " + KEY);
  const before = fs.readFileSync(file);
  let pushes = 0;
  const bad = createPeerStore({ dir, log: (m) => logs.push(m), onChange: () => { pushes++; } });
  bad.warm(); bad.warm();
  assert.equal(bad.state(), "unread");
  assert.equal(pushes, 1);
  assert.equal(logs.length, 1);
  assert.deepEqual(await bad.load(), []);
  assert.deepEqual(await bad.add({ name: "Church", host: "church.example.ts.net", key: L.newKey() }), { ok: false, error: UNREAD });
  assert.deepEqual(await bad.remove("Laptop"), { ok: false, error: UNREAD });
  assert.deepEqual(fs.readFileSync(file), before);
  assert.ok(!logs.join("\n").includes(KEY));
  fs.rmSync(file); // gone: an empty list, and saves work again
  assert.deepEqual(await bad.load(), []);
  assert.equal(bad.state(), "ok");
  assert.equal((await bad.add({ name: "Church", host: "church.example.ts.net", key: L.newKey() })).ok, true);
});

test("two Macs pair with the code: each holds the same key under the other's name, and the code is spent", async (t) => {
  const { a, b } = await pair(t);
  const pa = a.link.view(), pb = b.link.view();
  assert.deepEqual(pa.map((p) => [p.name, p.host]), [["Laptop", "laptop.example.ts.net"]]);
  assert.deepEqual(pb.map((p) => [p.name, p.host]), [["Desk", "desk.example.ts.net"]]);
  assert.ok(!JSON.stringify([pa, pb]).match(/[A-Za-z0-9_-]{43}/), "a view never carries a key");
  assert.equal(a.link.pairingOpen(), false);
  assert.ok(!a.logs.concat(b.logs).join("\n").match(/\d{6}|[A-Za-z0-9_-]{43}/), "no code or key in a log");
});

test("pairing over the door: closed without the click, wrong codes count, a shared name is refused and spends the code", async (t) => {
  const ports = {};
  const a = await mac(t, "Desk", "desk.example.ts.net", ports);
  const body = (code, name = "Laptop") => ({ code, name, host: "laptop.example.ts.net" });
  let r = await req(a.url + "/link/pair", { body: body("123456") });
  assert.equal(r.status, 403);
  assert.match(r.json.error, /Click Link a Mac on Desk first/);
  const { code } = a.link.openPairing();
  r = await req(a.url + "/link/pair", { body: body(code), link: false });
  assert.equal(r.status, 403); // a web page cannot add the header
  r = await req(a.url + "/link/pair", { body: body(code, "Desk") });
  assert.equal(r.status, 409, "a shared name is refused in its own words");
  assert.match(r.json.error, /Both Macs are named Desk/);
  assert.equal(a.link.pairingOpen(), false);
  const wrongOf = (c) => (c === "111111" ? "222222" : "111111");
  const second = a.link.openPairing().code;
  for (let i = 0; i < 5; i++) assert.equal((await req(a.url + "/link/pair", { body: body(wrongOf(second)) })).status, 403);
  assert.equal((await req(a.url + "/link/pair", { body: body(second) })).status, 403);
  assert.deepEqual(a.link.view(), []);
});

test("pairing over the door: a request naming no usable host is refused before the code is read", async (t) => {
  const ports = {};
  const a = await mac(t, "Desk", "desk.example.ts.net", ports);
  const { code } = a.link.openPairing();
  const wrong = code === "111111" ? "222222" : "111111";
  // Six wrong codes with no host to check the caller against: none counts, the window stays open.
  for (const host of [undefined, "", "http://x/", 7, "laptop", null]) {
    const r = await req(a.url + "/link/pair", { body: { code: wrong, name: "Laptop", host }, from: "100.64.0.9" });
    assert.equal(r.status, 409);
    assert.match(r.json.error, /can't use/);
  }
  assert.equal(a.link.pairingOpen(), true);
  // The right code learns nothing either: the same answer, and the code is not spent.
  const r = await req(a.url + "/link/pair", { body: { code, name: "Laptop" }, from: "100.64.0.9" });
  assert.equal(r.status, 409);
  assert.equal(a.link.pairingOpen(), true);
  assert.equal((await req(a.url + "/link/pair", { body: { code, name: "Laptop", host: "laptop.example.ts.net" } })).status, 200);
});

test("client: a door's redirect is an error, never followed", async () => {
  const seen = [];
  const peer = { name: "Desk", host: "desk.example.ts.net", key: KEY };
  const c = require("../client").createLinkClient({ store: { peers: () => [peer], load: async () => [peer] }, me: () => ({ name: "Laptop", host: "laptop.example.ts.net" }),
    fetch: (url, o) => { seen.push(o.redirect); return Promise.reject(new Error("refused")); }, retryMs: 1 << 30 });
  assert.deepEqual(await c.call("Desk", "snapshot"), { ok: false, offline: true, error: "Desk is offline." });
  c.start();
  await until(() => seen.length === 2);
  c.stop();
  assert.deepEqual(seen, ["error", "error"]);
});

test("lib: the caller's address is the one X-Forwarded-For value, and only when it is an address", () => {
  assert.equal(L.callerOf({ "x-forwarded-for": "100.64.0.2" }), "100.64.0.2");
  assert.equal(L.callerOf({ "x-forwarded-for": "fd7a:115c:a1e0::1" }), "fd7a:115c:a1e0::1");
  for (const h of [{}, null, { "x-forwarded-for": "" }, { "x-forwarded-for": "100.64.0.2, 100.64.0.9" }, { "x-forwarded-for": ["100.64.0.2"] },
    { "x-forwarded-for": "laptop" }, { "x-real-ip": "100.64.0.2" }, { "X-Forwarded-For": "100.64.0.2" }]) assert.equal(L.callerOf(h), "");
});

test("addresses: one lookup per name, kept a minute; a failure kept 5 seconds; callers at once share one lookup", async () => {
  let t = 0, fail = false;
  const asked = [];
  const A2 = createAddresses({ now: () => t, lookup: async (h) => { asked.push(h); if (fail) throw new Error("ENOTFOUND"); return [{ address: "100.64.0.2", family: 4 }, { address: "nope" }]; } });
  const both = await Promise.all([A2.addressesOf("laptop.example.ts.net"), A2.addressesOf("laptop.example.ts.net")]);
  assert.deepEqual(both, [["100.64.0.2"], ["100.64.0.2"]]);
  assert.equal(asked.length, 1);
  t = 59999; await A2.addressesOf("laptop.example.ts.net");
  assert.equal(asked.length, 1);
  t = 60000; fail = true;
  assert.equal(await A2.addressesOf("laptop.example.ts.net"), null);
  assert.equal(asked.length, 2);
  t = 64999; assert.equal(await A2.addressesOf("laptop.example.ts.net"), null);
  assert.equal(asked.length, 2, "a failure is not asked again for 5 seconds");
  t = 65000; fail = false;
  assert.deepEqual(await A2.addressesOf("laptop.example.ts.net"), ["100.64.0.2"]);
  assert.equal(asked.length, 3);
  const none = createAddresses({ lookup: async () => [] });
  assert.equal(await none.addressesOf("x.example.ts.net"), null, "no address is a failed lookup");
});

test("the door's address check: a right key from another address, or from none, is 403 and never ends the link; no lookup is 503", async (t) => {
  let ip = IPS["laptop.example.ts.net"], down = false;
  const statuses = [];
  const { a, b } = await pair(t, { snapshot: () => snap("needs") }, {}, { fetch: served(() => ip, (s) => statuses.push(s)) },
    { addressesOf: async (h) => (down ? null : addressesOf(h)) });
  assert.ok(await until(() => b.link.view()[0].online && b.link.view()[0].quiet === 1));
  assert.ok(await until(() => statuses.includes(403)), "the status read this Desk refuses has landed, so it cannot count below");
  ip = "100.64.0.9"; // the laptop's key, from a device that is not the laptop
  statuses.length = 0;
  for (let i = 0; i < 3; i++) assert.deepEqual(await b.link.call("Desk", "snapshot"), { ok: false, error: "Not from Laptop's address." });
  assert.deepEqual(statuses, [403, 403, 403]);
  const noted = a.logs.filter((m) => /refused a request/.test(m));
  assert.deepEqual(noted, ["refused a request for Laptop from 100.64.0.9"], "logged once a minute at most");
  assert.ok(!a.logs.join("\n").match(/[A-Za-z0-9_-]{43}/), "never a key");
  a.server.closeAllConnections(); // the stream it held is cut: every new try is refused, and it keeps trying
  assert.ok(await until(() => !b.link.view()[0].online));
  statuses.length = 0;
  assert.ok(await until(() => statuses.filter((s) => s === 403).length >= 2), "the watcher tries again after a 403");
  assert.equal(b.link.view()[0].gone, false, "a 403 is not an unlink");
  ip = null; // straight to the server, no serve in front
  assert.deepEqual(await b.link.call("Desk", "snapshot"), { ok: false, error: "Not from Laptop's address." });
  ip = IPS["laptop.example.ts.net"]; down = true;
  statuses.length = 0;
  assert.deepEqual(await b.link.call("Desk", "snapshot"), { ok: false, error: "Couldn't look up Laptop's address. Try again." });
  assert.ok(statuses.includes(503));
  assert.equal(b.link.view()[0].gone, false);
  down = false;
  assert.ok(await until(() => b.link.view()[0].online), "back at its own address, the link is live again");
  assert.deepEqual(await b.link.call("Desk", "snapshot"), { ok: true, result: snap("needs") });
});

test("the door's address check, pairing: the request must come from the host it names, before the code is read", async (t) => {
  const ports = {};
  const a = await mac(t, "Desk", "desk.example.ts.net", ports);
  const body = (code, host = "laptop.example.ts.net") => ({ code, name: "Laptop", host });
  const { code } = a.link.openPairing();
  for (let i = 0; i < 6; i++) { // the right code from the church Mac's address, naming the laptop: refused, and no try is counted
    const r = await req(a.url + "/link/pair", { body: body(code), from: IPS["church.example.ts.net"] });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, "Not from laptop.example.ts.net's address.");
    assert.equal(r.json.key, undefined);
  }
  assert.equal((await req(a.url + "/link/pair", { body: body(code), from: null })).status, 403);
  let r = await req(a.url + "/link/pair", { body: body(code, "x.example.ts.net") });
  assert.equal(r.status, 503);
  assert.match(r.json.error, /Couldn't look up x\.example\.ts\.net's address/);
  assert.equal(a.link.pairingOpen(), true, "none of those spent the code or counted as a wrong one");
  assert.deepEqual(a.link.view(), []);
  r = await req(a.url + "/link/pair", { body: body(code) });
  assert.equal(r.status, 200);
  assert.match(r.json.key, L.KEY_RE);
});

test("the door's calls: the three reads answer with the protocol number; with no send of its own a Mac takes none; everything else is refused by name", async (t) => {
  const calls = [];
  const { a, b } = await pair(t, { snapshot: () => snap("needs"), transcriptItems: (k) => { calls.push(k); return [{ seq: 1 }]; },
    transcriptPage: (k, before, n) => ({ items: [], more: false, k, before, n }), send: () => { calls.push("SEND"); return { ok: true }; }, answer: () => { calls.push("ANSWER"); } });
  assert.deepEqual(await b.link.call("Desk", "snapshot"), { ok: true, result: snap("needs") });
  assert.deepEqual(await b.link.call("desk", "transcriptItems", ["A"]), { ok: true, result: [{ seq: 1 }] });
  assert.deepEqual((await b.link.call("Desk", "transcriptPage", ["A", 5, 20])).result, { items: [], more: false, k: "A", before: 5, n: 20 });
  for (const name of ["send", "answer", "setSetting", "phoneRunStart", "clearLane", "noSuchCall"]) {
    const r = await b.link.call("Desk", name, ["A", "hello"]);
    assert.deepEqual(r, { ok: false, error: "Desk takes only messages, attachments, card answers, runs, mode or model picks, email drafts, compact and clear over the link." }, name);
  }
  assert.deepEqual(calls, ["A"]);
  assert.deepEqual(await b.link.call("Church", "snapshot"), { ok: false, error: "That Mac isn't linked." });
  const raw = await req(a.url + "/link/call/snapshot", { key: L.newKey() });
  assert.equal(raw.status, 401);
  assert.equal(raw.json.proto, L.PROTO);
  assert.equal((await req(a.url + "/link/call/snapshot", {})).status, 401);
  assert.equal((await req(a.url + "/link/other", { method: "GET" })).status, 401); // nothing is told to a stranger
  const core = await fetch(a.url + "/api/snapshot", { method: "POST" });
  assert.equal(await core.text(), "core"); // not the link's path: the phone server's own rules
});

test("the watcher: online on the first beat, the quiet count follows the other Mac's state, offline when it stops", async (t) => {
  let needs = 1;
  const { a, b } = await pair(t, { snapshot: () => snap(...Array(needs).fill("needs"), "working") });
  assert.ok(await until(() => b.link.view()[0].online && b.link.view()[0].quiet === 1));
  assert.ok(await until(() => a.link.view()[0].online)); // each Mac watches the other
  needs = 3;
  a.link.changed();
  assert.ok(await until(() => b.link.view()[0].quiet === 3));
  assert.equal(b.link.snapshotOf("Desk").roster.length, 4);
  a.link.stop(); a.server.close(); a.server.closeAllConnections();
  assert.ok(await until(() => !b.link.view()[0].online));
  const row = b.link.view()[0];
  assert.equal(row.quiet, 0);
  assert.equal(row.gone, false);
  assert.ok(Number.isFinite(row.lastSeen));
  assert.deepEqual(await b.link.call("Desk", "snapshot"), { ok: false, offline: true, error: "Desk is offline." });
});

test("lib: a peer's old names are kept, a name finds its Mac by the name now first, and a Mac is never renamed into a collision", () => {
  const me = { name: "Desk", host: "desk.example.ts.net" };
  const lap = { name: "Laptop", host: "laptop.example.ts.net", key: KEY }, church = { name: "Church", host: "church.example.ts.net", key: L.newKey() };
  assert.deepEqual(L.parsePeer({ ...lap, was: ["Old", "old ", "Laptop", "<b>", 7] }), { ...lap, was: ["Old"] });
  assert.deepEqual(L.parsePeer({ ...lap, was: [] }), lap);
  const next = L.renameOf(lap, " JG Macbook Pro ", me, [lap, church]);
  assert.deepEqual(next, { ...lap, name: "JG Macbook Pro", was: ["Laptop"] });
  assert.deepEqual(L.renameOf(next, "Study", me, [next, church]).was, ["JG Macbook Pro", "Laptop"]);
  assert.deepEqual(L.renameOf(next, "laptop", me, [next, church]), { ...lap, name: "laptop", was: ["JG Macbook Pro"] }); // back to an old name: no alias of itself
  for (const said of ["Laptop", "desk", "CHURCH", "<b>", "", null]) assert.equal(L.renameOf(lap, said, me, [lap, church]), null);
  assert.equal(L.peerNamed([next, church], "laptop"), next);
  assert.equal(L.peerNamed([next, church], "jg macbook pro"), next);
  assert.equal(L.peerNamed([next, { ...church, name: "Laptop" }], "Laptop").host, church.host); // a name now beats an old one
  assert.equal(L.peerNamed([next, church], "Other"), null);
  assert.deepEqual(L.peerRow(next, null, 0).was, ["Laptop"]);
  assert.equal("was" in L.peerRow(lap, null, 0), false);
});

test("a linked Mac's new name: its row follows what its stream says, and the old name still reaches it", async (t) => {
  const dir = tmp(t);
  const { a, b, ports } = await pair(t, { snapshot: () => snap("working") }, {}, {}, { dir });
  assert.ok(await until(() => b.link.view()[0].online));
  assert.equal(b.link.view()[0].name, "Desk");
  a.link.stop(); a.server.close(); a.server.closeAllConnections();
  // The same Mac (its own data dir, so the same pair key) starts again under another name.
  await mac(t, "Office Mac", "desk.example.ts.net", ports, { snapshot: () => snap("working") }, { dir });
  assert.ok(await until(() => b.link.view()[0].name === "Office Mac" && b.link.view()[0].online));
  assert.deepEqual(b.link.view()[0].was, ["Desk"]);
  assert.equal(b.link.view().length, 1);
  assert.ok(b.logs.some((m) => m === "a linked Mac is now called Office Mac (was Desk)"));
  for (const name of ["Desk", "Office Mac", "office mac"]) {
    assert.ok(await until(() => b.link.reads.linkSnapshot(name).ok));
    assert.equal(b.link.reads.linkSnapshot(name).view.mac, "Office Mac");
    assert.equal((await b.link.call(name, "snapshot")).ok, true);
  }
  assert.deepEqual(b.link.peerNames(), ["Office Mac"]);
});

test("unlink on either side ends it at once: the other Mac's key opens nothing and its row reads gone or is removed", async (t) => {
  const { a, b } = await pair(t);
  assert.ok(await until(() => a.link.view()[0].online && b.link.view()[0].online));
  assert.deepEqual(await b.link.unlink("Desk"), { ok: true });
  assert.deepEqual(b.link.view(), []);
  assert.ok(await until(() => a.link.view().length === 0), "the reachable Mac is told and drops its half");
  // The other Mac unreachable at unlink: it learns from its next refused request.
  const again = await pair(t);
  again.b.server.close(); again.b.server.closeAllConnections();
  const port = again.ports["laptop.example.ts.net"];
  assert.deepEqual(await again.a.link.unlink("Laptop"), { ok: true });
  const back = http.createServer((q, s) => { if (!again.b.link.door(q, s)) { s.writeHead(404); s.end(); } });
  await new Promise((r) => back.listen(port, "127.0.0.1", r));
  t.after(() => { back.close(); back.closeAllConnections(); });
  assert.ok(await until(() => again.b.link.view()[0] && again.b.link.view()[0].gone), "a 401 marks it gone");
  assert.equal((await again.b.link.call("Desk", "snapshot")).gone, true);
});

test("a link's event stream ends when its Mac is unlinked here", async (t) => {
  const { a, b } = await pair(t);
  assert.ok(await until(() => b.link.view()[0].online));
  await a.link.unlink("Laptop");
  assert.ok(await until(() => b.link.view().length === 0 || b.link.view()[0].gone));
});

test("on the phone server: /link/ is the link's, a pair key opens nothing else, and the phone's session opens nothing here", async (t) => {
  const { a, b } = await pair(t);
  void b;
  const auth = { origin: "https://desk.example.ts.net", session: () => null, touch: () => null, onSignOut: () => () => {} };
  const phone = createPhoneServer({ api: { snapshot: () => ({ secret: true }) }, auth, linkDoor: a.link.door, port: 0, log: () => {} });
  const addr = await phone.listen();
  t.after(() => phone.close());
  const url = `http://127.0.0.1:${addr.port}`;
  let r = await req(url + "/link/call/snapshot", {});
  assert.equal(r.status, 401);
  assert.equal(r.json.error, "Not linked.");
  r = await req(url + "/api/snapshot", { key: L.newKey() });
  assert.equal(r.status, 401);
  assert.equal(r.json.error, "Sign in first.");
});

test("the link door reaches the server: main hands it on only when the add-on is on, and core names no link file but its main", () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", "..", "..", "main", f), "utf8");
  assert.match(read("phone/door.js"), /function createPhoneDoor\(\{[^)]*\blinkDoor = null\b/);
  assert.match(read("phone/door.js"), /createPhoneServer\(\{[^)]*\blinkDoor\b/);
  assert.match(read("phone/server.js"), /function createPhoneServer\(\{[^\n]*\blinkDoor = null\b/);
  assert.match(read("main.js"), /if \(ADDON_ON\.has\("link"\) && !devSnapshot\.snapshotMode\(\)\) link = require\("\.\.\/addons\/link\/main"\)\.createLink\(/);
  assert.match(read("main.js"), /linkDoor: link && link\.door/);
  // Look-only is the door's own list, not the phone's: a route added to the phone never becomes a link route.
  assert.deepEqual(L.LOOK, ["snapshot", "transcriptItems", "transcriptPage"]);
});

// ---------- stage 2, piece A: a linked Mac's rows for this Mac's page ----------

test("lib: a linked key is <key>@<Mac>, split at the last @; a plain key or a bad Mac name is no linked key", () => {
  assert.equal(L.linkedKey("A", "Desk"), "A@Desk");
  assert.deepEqual(L.splitKey("A@Desk"), { key: "A", mac: "Desk" });
  assert.deepEqual(L.splitKey("me@example.com@Church Mac"), { key: "me@example.com", mac: "Church Mac" });
  for (const bad of ["A", "@Desk", "A@", "A@<b>", "", null, undefined, 5, {}]) assert.equal(L.splitKey(bad), null, String(bad));
});

test("lib: viewOf carries each row's creature under its linked key, and only a row's", () => {
  const theirs = { roster: [{ key: "A", name: "Alpha" }, { key: "B", name: "Beta" }, { key: "C", name: "Gamma" }], agents: {}, muted: {},
    fish: { A: "tang", B: "shark", C: 5, Z: "manta", __proto__: { D: "crab" } } };
  assert.deepEqual(L.viewOf(theirs, "Desk").fish, { "A@Desk": "tang", "B@Desk": "shark" });
  assert.equal("fish" in L.viewOf({ roster: [{ key: "A", name: "Alpha" }], fish: { A: "<b>" } }, "Desk"), false, "nothing usable: no table");
  assert.equal("fish" in L.viewOf({ roster: [{ key: "A", name: "Alpha" }], fish: ["tang"] }, "Desk"), false);
  // A changed creature there is a change this Mac reads; a Mac that sends no table signs as before.
  assert.notEqual(L.stateSig(theirs), L.stateSig({ ...theirs, fish: { ...theirs.fish, A: "angel" } }));
  assert.equal(L.stateSig({ roster: [], agents: {}, muted: {} }), L.stateSig({ roster: [], agents: {}, muted: {}, fish: {} }));
});

test("lib: viewOf carries the other Mac's run strips, each field checked and cut", () => {
  const strip = { key: "flush/1", name: "Owner cycle · December", pos: "Step 3 of 8", line: "Gates · 5 of 7", count: "5 of 7", needs: true, what: "Approve the list", stale: false, lead: "A", helpers: ["B (working)", 5], segs: "ddcttttt", dir: "/Users/x/secret", stepFor: "12m", total: "1h 48m", wait: "<1m" };
  const v = L.viewOf({ roster: [], workflows: [strip, { name: "", segs: "c" }, "x", null, { name: "Bad bar", segs: "<i>", needs: "yes", helpers: "B", stepFor: "<b>", total: 5, wait: "12m on /Users/x" }] }, "Desk");
  assert.deepEqual(v.workflows, [
    { name: "Owner cycle · December", pos: "Step 3 of 8", line: "Gates · 5 of 7", needs: true, stale: false, what: "Approve the list", lead: "A", stepFor: "12m", total: "1h 48m", wait: "<1m", helpers: ["B (working)"], segs: "ddcttttt" },
    { name: "Bad bar", pos: "", line: "", needs: false, stale: false, what: "", lead: "", stepFor: "", total: "", wait: "", helpers: [], segs: "" }]);
  assert.equal(L.viewOf({ roster: [], workflows: Array.from({ length: 20 }, (_x, i) => ({ name: "Run " + i })) }, "Desk").workflows.length, 8);
  assert.equal(L.viewOf({ roster: [], workflows: [{ name: "x".repeat(500) }] }, "Desk").workflows[0].name.length, 120);
  assert.equal("workflows" in L.viewOf({ roster: [], workflows: [] }, "Desk"), false);
  // A step that moved there is a change this Mac reads; a Mac with no runs signs as before.
  const base = { roster: [], agents: {}, muted: {} };
  assert.notEqual(L.stateSig({ ...base, workflows: [strip] }), L.stateSig({ ...base, workflows: [{ ...strip, pos: "Step 4 of 8" }] }));
  assert.equal(L.stateSig(base), L.stateSig({ ...base, workflows: [] }));
});

test("lib: viewOf carries the other Mac's running flush (strip first, its lanes), its lead and its robots", () => {
  const roster = [{ key: "A", name: "Alpha" }, { key: "B", name: "Beta" }, { key: "I", name: "Lead" }];
  const flush = { n: 12, title: "", phase: "running", step: 2, label: "Pushing", count: "3 of 5", startedAt: 5, summary: { text: "x" },
    lanes: { A: { group: "flush", stage: "Waiting on commit", tone: "lock" }, B: { group: "notes" }, I: { group: "flush" }, Z: { group: "flush" }, __proto__: { Q: { group: "flush" } } } };
  const bots = { total: 9, alert: true, shown: [{ id: "com.x.sync", name: "Sync", health: "failed", line: "Failed · 2 h ago", purpose: "p" }, { name: "Ok one", health: "ok" }, { name: "", health: "running" }, { name: "Odd", health: "<b>" }, null, { name: "Run", health: "running", line: 5 }] };
  const v = L.viewOf({ roster, flush, lead: "I", robots: bots, workflows: [{ name: "Owner cycle", segs: "c" }] }, "Desk");
  assert.deepEqual(v.workflows[0], { name: "Flush 12", pos: "Step 3 of 8", line: "Pushing · 3 of 5", needs: false, stale: false, what: "", lead: "", stepFor: "", total: "", wait: "", helpers: [], segs: "ddcttttt" });
  // Its two times cross as lib/ui.js runAgo's words only; anything else is dropped.
  const timed = L.viewOf({ roster, flush: { ...flush, stepFor: "12m", total: "1h 48m" } }, "Desk").workflows[0];
  assert.deepEqual([timed.stepFor, timed.total], ["12m", "1h 48m"]);
  const odd = L.viewOf({ roster, flush: { ...flush, stepFor: "<b>", total: 5 } }, "Desk").workflows[0];
  assert.deepEqual([odd.stepFor, odd.total], ["", ""]);
  assert.notEqual(L.stateSig({ roster, agents: {}, muted: {}, flush: { ...flush, total: "1m" } }), L.stateSig({ roster, agents: {}, muted: {}, flush: { ...flush, total: "2m" } }), "a minute passing reaches the Mac looking");
  assert.equal(v.workflows[1].name, "Owner cycle");
  assert.deepEqual(v.flush, { n: "12@Desk", phase: "running", step: 2, keys: ["A@Desk", "I@Desk"] }, "only its rows in the flush group; a number never this Mac's own");
  assert.equal(v.lead, "I@Desk");
  assert.deepEqual(v.robots, [{ name: "Sync", health: "failed", line: "Failed · 2 h ago" }, { name: "Run", health: "running", line: "" }], "never an id or a purpose; only a health this page draws");
  assert.equal(L.viewOf({ roster, flush: { ...flush, title: "Flush 12 · notes" } }, "Desk").workflows[0].name, "Flush 12 · notes");
  assert.equal(L.viewOf({ roster, flush: { ...flush, step: 8 } }, "Desk").workflows[0].pos, "Step 8 of 8");
  // Nothing drawn of a flush that is done, or one this page cannot read; a lead off its roster is no lead.
  for (const bad of [{ ...flush, phase: "done" }, { ...flush, n: "12" }, { ...flush, step: 1.5 }, { ...flush, step: 9 }, { ...flush, step: -1 }, null, "x", []]) {
    const o = L.viewOf({ roster, flush: bad }, "Desk");
    assert.equal("flush" in o || "workflows" in o, false, JSON.stringify(bad));
  }
  assert.deepEqual(L.viewOf({ roster, flush: { ...flush, lanes: null } }, "Desk").flush.keys, []);
  for (const o of [L.viewOf({ roster, lead: "Z" }, "Desk"), L.viewOf({ roster, lead: 5 }, "Desk"), L.viewOf({ roster }, "Desk")]) assert.equal("lead" in o, false);
  for (const r of [null, {}, { shown: "x" }, { shown: [] }, []]) assert.equal("robots" in L.viewOf({ roster, robots: r }, "Desk"), false);
  assert.equal(L.viewOf({ roster, robots: { shown: Array.from({ length: 60 }, (_x, i) => ({ name: "R" + i, health: "stale" })) } }, "Desk").robots.length, 40);
  // Each is a change this Mac reads; a Mac with none of them signs as before.
  const base = { roster, agents: {}, muted: {} }, sig = L.stateSig(base);
  assert.equal(L.stateSig({ ...base, flush: null, lead: null, robots: null }), sig);
  assert.equal(L.stateSig({ ...base, flush: { ...flush, phase: "done" }, robots: { total: 3, shown: [] } }), sig);
  assert.notEqual(L.stateSig({ ...base, flush }), sig);
  assert.notEqual(L.stateSig({ ...base, flush }), L.stateSig({ ...base, flush: { ...flush, step: 3 } }));
  assert.notEqual(L.stateSig({ ...base, lead: "I" }), sig);
  assert.notEqual(L.stateSig({ ...base, robots: bots }), sig);
  assert.notEqual(L.stateSig({ ...base, robots: bots }), L.stateSig({ ...base, robots: { shown: [{ name: "Sync", health: "stale" }] } }));
});

test("lib: viewOf carries the other Mac's agents' browsers (names only, never watched) and its account switches", () => {
  const roster = [{ key: "A", name: "Alpha" }, { key: "B", name: "Beta" }];
  const browsers = [{ id: "b1", chat: "A", robot: null, owner: "Alpha", login: "depot", name: "Home Depot", startedAt: 5, off: false, noview: false, waiting: true, reason: "sign in", host: "x.example", tabs: 2, tabList: [{ id: "t", host: "x.example" }] },
    { id: "b2", chat: "A", login: "lowes", name: "" }, { id: "b3", chat: null, robot: "com.x.sync", name: "Robot one" }, { id: "b4", chat: "Z", name: "Not on the list" }, { chat: "B", name: "", login: "" }, { chat: "B", name: 5 }, null, "x", []];
  const v = L.viewOf({ roster, browsers, account: { live: "one@example.com", switches: [{ at: 100, to: "two@example.com", toShort: "two@" }, { at: "x", toShort: "bad@" }, { at: 0 }, null, { at: 200, to: "one@example.com", toShort: 7 }] } }, "Desk");
  assert.deepEqual(v.browsers, { "A@Desk": [{ name: "Home Depot", login: "depot", noview: true }, { name: "", login: "lowes", noview: true }] }, "its agents' only, under the linked key; never an id, a host, a tab or a reason, and none viewable");
  assert.deepEqual(v.switches, [{ at: 100, toShort: "two@" }, { at: 200, toShort: "" }], "a time and the short name; never the address");
  assert.equal(JSON.stringify(v).includes("example.com"), false);
  const A = require("../../../lib/activity").activityOf({}, v.browsers["A@Desk"]);
  assert.equal(A.viewable, null, "the pill opens no live view of another Mac's browser");
  assert.equal(A.title, "Chrome: Home Depot, Lowes");
  assert.equal(L.viewOf({ roster, browsers: Array.from({ length: 20 }, () => ({ chat: "B", name: "n".repeat(300) })) }, "Desk").browsers["B@Desk"].length, 8);
  assert.equal(L.viewOf({ roster, browsers: [{ chat: "B", name: "n".repeat(300) }] }, "Desk").browsers["B@Desk"][0].name.length, 80);
  assert.equal(L.viewOf({ roster, account: { switches: Array.from({ length: 30 }, (_x, i) => ({ at: i + 1, toShort: "a@" })) } }, "Desk").switches[0].at, 11, "the newest 20");
  for (const o of [L.viewOf({ roster }, "Desk"), L.viewOf({ roster, browsers: "x", account: "x" }, "Desk"), L.viewOf({ roster, browsers: [{ chat: "Z", name: "n" }], account: { switches: [] } }, "Desk"), L.viewOf({ roster, account: null }, "Desk")]) assert.equal("browsers" in o || "switches" in o, false);
  // Each is a change this Mac reads; a Mac with none of them signs as before.
  const base = { roster, agents: {}, muted: {} }, sig = L.stateSig(base);
  assert.equal(L.stateSig({ ...base, browsers: [], account: { live: "one@example.com", switches: [] } }), sig);
  assert.equal(L.stateSig({ ...base, browsers: [{ chat: null, name: "Robot one" }], account: null }), sig);
  assert.notEqual(L.stateSig({ ...base, browsers }), sig);
  assert.notEqual(L.stateSig({ ...base, browsers }), L.stateSig({ ...base, browsers: browsers.slice(0, 1) }));
  assert.notEqual(L.stateSig({ ...base, account: { switches: [{ at: 100, toShort: "two@" }] } }), sig);
  assert.equal(L.stateSig({ ...base, browsers: [{ ...browsers[0], host: "y.example", tabs: 9 }] }), L.stateSig({ ...base, browsers: [browsers[0]] }), "a tab that moved there is nothing this Mac draws");
});

test("page: the Mac in view's browsers and account switches are read from its view alone; none on This Mac", async () => {
  const p = viewPage();
  assert.deepEqual(p.val('lkBrowsers("a@Laptop")'), []);
  assert.deepEqual(p.val("lkSwitches()"), []);
  p.answers.there = { ...p.answers.there, browsers: [{ id: "b1", chat: "a", name: "Home Depot", login: "depot" }], account: { switches: [{ at: 100, to: "two@example.com", toShort: "two@" }] } };
  await p.get('lkPick("Laptop")');
  assert.deepEqual(p.val('lkBrowsers("a@Laptop")'), [{ name: "Home Depot", login: "depot", noview: true }]);
  assert.deepEqual(p.val('lkBrowsers("b@Laptop")'), []);
  assert.deepEqual(p.val('lkBrowsers("constructor")'), []);
  assert.deepEqual(p.val("lkSwitches()"), [{ at: 100, toShort: "two@" }]);
  await p.get("lkPick(null)");
  assert.deepEqual(p.val('lkBrowsers("a@Laptop")'), []);
  assert.deepEqual(p.val("lkSwitches()"), []);
  const src = (f) => fs.readFileSync(path.join(__dirname, "..", "..", "..", "renderer", f), "utf8");
  assert.match(src("browserview.js"), /const bvForChat = \(k\) => \(typeof isLinked === "function" && isLinked\(k\) \? \(typeof lkBrowsers === "function" \? lkBrowsers\(k\) : \[\]\) : bvList\.filter\(\(b\) => b\.chat === k\)\);/, "a linked row's pill: that Mac's browsers, never this Mac's list");
  assert.match(src("chat.js"), /\(isLinked\(k\) \? typeof lkSwitches === "function" && lkSwitches\(\) : typeof acctView === "object" && acctView && acctView\.switches\) \|\| \[\]/, "a linked chat's notes: that Mac's switches, never this Mac's");
});

test("page: the Mac in view's flush, lead and robots are drawn from its read alone; none on This Mac", async () => {
  const p = viewPage();
  p.ctx.esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  assert.equal(p.get("lkExtras()"), null, "This Mac: the scene reads this Mac's own flush and lead");
  assert.equal(p.get("lkRobotsHtml()"), "");
  p.answers.there = { ...p.answers.there, flush: { n: 4, phase: "running", step: 1, label: "Committing", lanes: { a: { group: "flush" }, b: { group: "free" } } },
    robots: { shown: [{ id: "com.x.one", name: "One <b>", health: "running", line: "Running · 5 min" }, { name: "Two", health: "failed", line: "Failed" }] } };
  await p.get('lkPick("Laptop")');
  assert.deepEqual(p.val("lkExtras()"), { flush: { n: "4@Laptop", phase: "running", step: 1, keys: ["a@Laptop"] }, lead: "a@Laptop" });
  assert.equal(p.get("leadKey"), null, "this Mac's lead is never that Mac's: no lead prompts there");
  assert.equal(p.get("flush"), null, "nor its flush view: rows stay in their two groups, no lock stage");
  const folded = p.get("lkRobotsHtml()");
  assert.match(folded, /^<button type="button" class="group rb-fold" data-lk-botsfold aria-expanded="false">.*<span>Robots<\/span><span class="gcount">2<\/span><span class="rb-dot rb-failed" title="Failed"><\/span><\/button>$/);
  p.listeners.click({ target: { closest: (sel) => (sel === "[data-lk-botsfold]" ? {} : null) } });
  const open = p.get("lkRobotsHtml()");
  assert.match(open, /class="group rb-fold open"/);
  assert.match(open, /<div class="srobot lk-bot" title="One &lt;b&gt; · Running"><span class="rb-dot rb-running"><\/span><span class="sr-name">One &lt;b&gt;<\/span><span class="sr-line">5 min<\/span><\/div>/);
  assert.equal(/<button[^>]*srobot|data-rb-rail|com\.x\.one/.test(open), false, "a row opens nothing and carries no id");
  assert.deepEqual(p.val("lkRobotRows().map((r) => [r.id, r.tag, r.cls])"), [["g:lkrobots", "button", "pgroup rb-fold open"], ["lkrb:0", "div", "srobot lk-bot"], ["lkrb:1", "div", "srobot lk-bot"]]);
  await p.get("lkPick(null)");
  assert.equal(p.get("lkExtras()"), null);
  assert.equal(p.get("lkRobotsHtml()"), "");
  const themer = fs.readFileSync(path.join(__dirname, "..", "..", "..", "renderer", "themer.js"), "utf8");
  assert.match(themer, /const lk = typeof lkExtras === "function" \? lkExtras\(\) : null;\n    const f = lk \? lk\.flush : typeof flush/);
  assert.match(themer, /const lead = lk \? lk\.lead : typeof leadKey/);
});

// A summarized broadcast as main/actions.js broadcasts() answers one (lib/broadcast.js rollUp's shape).
const bcast = (o = {}) => ({ id: "b1", kind: "wrap", text: "Wrap up", at: 1000, keys: ["K0", "K1", "K2"], dismissed: false, seen: [],
  rollup: { style: "", waiting: ["K2"], failed: [], clear: ["K0"], items: [{ key: "K1", first: "Blocked", rest: [] }] }, ...o });

test("lib: bcastMarks is what the owning Mac's sidebar marks now; viewOf carries only checked marks of its rows", () => {
  const HOUR = 60 * 60 * 1000;
  assert.deepEqual(L.bcastMarks([bcast()], 1000 + 60000), { marks: { K0: "clear", K1: "need" }, left: 2 * HOUR - 60000 });
  assert.deepEqual(L.bcastMarks([bcast({ seen: ["K1", "K0"] })], 2000).marks, { K0: "clear" }, "an opened thread's reply chip is gone; a check stays");
  assert.equal(L.bcastMarks([bcast({ dismissed: true })], 2000), null);
  assert.equal(L.bcastMarks([bcast()], 1000 + 2 * HOUR), null, "its pill aged out");
  assert.equal(L.bcastMarks([bcast({ dismissed: true }), bcast({ id: "b0" })], 2000), null, "only the newest, as the pill");
  const allClear = bcast({ rollup: { style: "", waiting: [], failed: [], clear: ["K0", "K1", "K2"], items: [] } });
  assert.equal(L.bcastMarks([allClear], 1000 + 5 * 60000).left, 10 * 60000, "every reply clear: 15 minutes in all");
  assert.equal(L.bcastMarks([allClear], 1000 + 15 * 60000), null);
  assert.equal(L.bcastMarks([bcast({ rollup: { style: "", waiting: ["K0", "K1", "K2"], failed: [], clear: [], items: [] } })], 2000), null, "no reply yet: no mark");
  for (const bad of [null, [], [null], [{}], "x", [{ id: "b", keys: ["K0"] }]]) assert.equal(L.bcastMarks(bad, 2000), null);

  const roster = [{ key: "K0", name: "Agent 0" }, { key: "K1", name: "Agent 1" }];
  const theirs = { roster, agents: {}, muted: {}, bcMarks: { marks: { K0: "clear", K1: "need", Z: "clear", K2: "need" }, left: 5000, text: "secret" } };
  assert.deepEqual(L.viewOf(theirs, "Desk").bcMarks, { "K0@Desk": "clear", "K1@Desk": "need" }, "re-keyed; a key that is no row of theirs is dropped");
  assert.deepEqual(L.viewOf({ roster, bcMarks: { marks: { K0: "<b>", K1: 5 } } }, "Desk").bcMarks, undefined);
  for (const bad of [null, "x", [], { marks: "x" }, { marks: ["clear"] }, { K0: "clear" }]) assert.equal("bcMarks" in L.viewOf({ roster, bcMarks: bad }, "Desk"), false);
  const many = Object.fromEntries(Array.from({ length: 300 }, (_x, i) => ["K" + i, "clear"]));
  assert.equal(Object.keys(L.viewOf({ roster: Object.keys(many).map((key) => ({ key, name: key })), bcMarks: { marks: many } }, "Desk").bcMarks).length, 200);
  // A mark that moved is read again; how long is left, or a mark of no row, is nothing to draw.
  const base = { roster, agents: {}, muted: {} }, sig = L.stateSig(base);
  assert.equal(L.stateSig({ ...base, bcMarks: { marks: {}, left: 9 } }), sig);
  assert.equal(L.stateSig({ ...base, bcMarks: { marks: { Z: "clear" }, left: 9 } }), sig);
  assert.notEqual(L.stateSig(theirs), sig);
  assert.equal(L.stateSig(theirs), L.stateSig({ ...theirs, bcMarks: { ...theirs.bcMarks, left: 1 } }));
  assert.notEqual(L.stateSig(theirs), L.stateSig({ ...theirs, bcMarks: { marks: { K0: "clear" }, left: 5000 } }));
  assert.equal(L.marksLeft(theirs), 5000);
  assert.equal(L.marksLeft({ bcMarks: { marks: {}, left: 99 * HOUR } }), 2 * HOUR, "never longer than a pill lives");
  for (const bad of [null, {}, { bcMarks: null }, { bcMarks: { left: -1 } }, { bcMarks: { left: "5" } }, { bcMarks: [] }]) assert.equal(L.marksLeft(bad), null);
});

test("a linked Mac's Broadcast marks: they ride the snapshot its door answers, follow a dismiss, age out on the Mac looking, and a Mac with none sends none", async (t) => {
  let list = [bcast({ at: Date.now() })];
  const { a, b } = await pair(t, { snapshot: () => snap("read", "read", "working") }, {}, {}, { broadcasts: () => list });
  assert.ok(await until(() => b.link.snapshotOf("Desk")));
  assert.deepEqual(b.link.reads.linkSnapshot("Desk").view.bcMarks, { "K0@Desk": "clear", "K1@Desk": "need" });
  assert.equal("bcMarks" in a.link.snapshotOf("Laptop"), false, "a Mac with no broadcasts of its own sends no marks");
  assert.equal("bcMarks" in a.link.reads.linkSnapshot("Laptop").view, false);
  // The user opened that thread on the Desk: its push (the same rows) still tells the Laptop, which drops the chip.
  list = [bcast({ at: Date.now(), seen: ["K1"] })];
  a.link.changed(snap("read", "read", "working"));
  assert.ok(await until(() => !("K1@Desk" in (b.link.reads.linkSnapshot("Desk").view.bcMarks || {}))));
  assert.deepEqual(b.link.reads.linkSnapshot("Desk").view.bcMarks, { "K0@Desk": "clear" });
  // The same push again says nothing new: nobody is woken.
  const before = b.link.snapshotOf("Desk");
  a.link.changed(snap("read", "read", "working"));
  await wait(80);
  assert.equal(b.link.snapshotOf("Desk"), before);
  // Dismissed there: gone here.
  list = [bcast({ at: Date.now(), dismissed: true })];
  a.link.changed(snap("read", "read", "working"));
  assert.ok(await until(() => !("bcMarks" in b.link.reads.linkSnapshot("Desk").view)));
  // A pill with 120 ms left there: with no word from the Desk, the Laptop drops the marks itself.
  list = [bcast({ at: Date.now() - 2 * 60 * 60 * 1000 + 400 })];
  a.link.changed(snap("read", "read", "working"));
  assert.ok(await until(() => "bcMarks" in b.link.reads.linkSnapshot("Desk").view, 300), "shown while it lives");
  assert.ok(await until(() => !("bcMarks" in b.link.reads.linkSnapshot("Desk").view)));
  assert.equal(b.link.snapshotOf("Desk").roster.length, 3, "only the marks went");
  // A broadcasts read that throws is no marks, never a failed snapshot.
  list = null;
  const c = await pair(t, { snapshot: () => snap("read") }, {}, {}, { broadcasts: () => { throw new Error("boom"); } });
  assert.ok(await until(() => c.b.link.snapshotOf("Desk")));
  assert.equal("bcMarks" in c.b.link.snapshotOf("Desk"), false);
});

test("a linked row's Broadcast mark in the page: both doors draw the link's mark where this Mac's own would be, and nothing of the pill", () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, "..", "..", "..", rel), "utf8");
  const app = read("renderer/app.js"), phone = read("phone/phone.js"), lk = read("addons/link/renderer.js"), replies = read("renderer/bcast-replies.js");
  assert.ok(app.includes('${isLinked(a.key) ? (typeof lkBcMark === "function" ? lkBcMark(a.key) : "") : bcMarkHtml(a.key)}'));
  assert.ok(phone.includes('${linked ? (typeof lkBcMark === "function" ? lkBcMark(k) : "") : bcMarkHtml(k)}'));
  const fn = /const lkBcMark = \(k\) => \{[^\n]*\n/.exec(lk)[0];
  assert.match(fn, /lkData\.bcMarks/);
  assert.match(fn, /bcMarkTag\(m, "lk:" \+ k \+ ":" \+ m\)/);
  assert.doesNotMatch(fn, /window\.cr|broadcastSeen|pillB|bcSawThread/, "display only: a look from here reads nothing there");
  assert.match(replies, /function bcMarkTag\(m, id\) \{/);
  // The mark's own markup, run: a check for clear, the chip for need, nothing else.
  const tag = new Function("bcr", "BC_SVG", "linkView", "lkData", fn + "\n" + /function bcMarkTag\(m, id\) \{[^]*?\n\}/.exec(replies)[0] + "\nreturn lkBcMark;")({ seen: {} }, () => "<svg/>", "Desk", { bcMarks: { "K0@Desk": "clear", "K1@Desk": "need", "K2@Desk": "<img>" } });
  assert.match(tag("K0@Desk"), /^<span class="bc-mark ok[^>]*title="Replied clear"><svg\/><\/span>$/);
  assert.match(tag("K1@Desk"), /^<span class="bc-mark need[^>]*title="Replied: needs you">reply<\/span>$/);
  assert.equal(tag("K2@Desk"), "");
  assert.equal(tag("K9@Desk"), "");
  assert.equal(tag("toString"), "");
});

test("lib: viewOf re-keys the rows, their records, mutes and waitingOn, and carries nothing else of the other Mac", () => {
  const theirs = { roster: [{ key: "A", name: "Alpha", letter: "A", pane: "%1", cwd: "/Users/x/secret" }, { key: "B", name: "Beta", desk: true }, { key: "C", name: "No record" }, { name: "no key" }],
    agents: { A: { status: "needs", lastSeq: 7, waitingOn: { B: 1700000000000, "elsewhere": 5 } }, B: { status: "working" }, Z: { status: "needs" } },
    muted: { B: true, Z: true }, groups: { agents: "Lanes", desk: "Desk", other: { x: 1 } },
    settings: { theme: "studio" }, account: { email: "me@example.com" }, usage: { week: 50 }, notes: [{ text: "private" }], link: { me: "Desk", peers: [{ name: "Church" }] } };
  const before = JSON.stringify(theirs);
  const v = L.viewOf(theirs, "Desk");
  assert.deepEqual(v, { mac: "Desk",
    roster: [{ key: "A@Desk", name: "Alpha", letter: "A" }, { key: "B@Desk", name: "Beta", desk: true }, { key: "C@Desk", name: "No record" }],
    agents: { "A@Desk": { status: "needs", lastSeq: 7, waitingOn: { "B@Desk": 1700000000000, elsewhere: 5 } }, "B@Desk": { status: "working" } },
    muted: { "B@Desk": true }, groups: { agents: "Lanes", desk: "Desk" } });
  assert.equal(JSON.stringify(theirs), before, "the other Mac's snapshot is not changed");
  assert.deepEqual(L.viewOf(null, "Desk"), { mac: "Desk", roster: [], agents: {}, muted: {}, groups: {} });
  // What wakes a linked Mac is the rows alone: this Mac's own view of other Macs (or its settings) moves nothing.
  assert.equal(L.stateSig(theirs), L.stateSig({ ...theirs, link: { me: "Desk", peers: [] }, settings: {}, usage: { week: 51 } }));
  assert.notEqual(L.stateSig(theirs), L.stateSig({ ...theirs, agents: { ...theirs.agents, B: { status: "read" } } }));
  assert.notEqual(L.stateSig(theirs), L.stateSig({ ...theirs, muted: {} }));
});

test("the same rows again tell nobody: a push that moved no row wakes no linked Mac, and an unchanged read draws nothing", async (t) => {
  let now = snap("working"), reads = 0, drew = 0;
  const { a, b } = await pair(t, { snapshot: () => { reads++; return now; } }, {}, { onChange: () => { drew++; } });
  assert.ok(await until(() => b.link.view()[0].online && b.link.snapshotOf("Desk")));
  a.link.changed(now); // main's first push: its rows are new to the link
  for (let was = -1; was !== reads;) { was = reads; await wait(300); } // quiet for 300ms: under a loaded suite the first reads land late (150ms was a guess, red once 2026-12-11)
  const settled = reads, drawn = drew;
  a.link.changed(now);
  a.link.changed({ ...now, link: { me: "Desk", peers: [{ name: "Laptop", online: true }] }, usage: { week: 9 } }); // only this Mac's view of the other moved
  await wait(150);
  assert.equal(reads, settled, "no linked Mac read it again");
  a.link.changed(); // told to read again with nothing moved (a beat's worth): read, but nothing to draw
  assert.ok(await until(() => reads === settled + 1));
  await wait(60);
  assert.equal(drew, drawn, "the same rows drew nothing on the other Mac");
  now = snap("needs");
  a.link.changed(now);
  assert.ok(await until(() => b.link.view()[0].quiet === 1));
  assert.ok(drew > drawn);
});

test("the reads both doors reach: a linked Mac's rows under <key>@<Mac>, its chat by that key; an unlinked Mac or a plain key reads empty", async (t) => {
  const asked = [];
  const { b } = await pair(t, { snapshot: () => ({ ...snap("needs", "working"), settings: { theme: "studio" }, account: { email: "me@example.com" } }),
    transcriptItems: (k) => { asked.push(["items", k]); return [{ seq: 1 }, { seq: 2 }]; },
    transcriptPage: (k, before, n) => { asked.push(["page", k, before, n]); return { items: [{ seq: 4 }], more: true, before: 4 }; } });
  const R = b.link.reads;
  assert.deepEqual(Object.keys(R).sort(), ["linkItems", "linkPage", "linkSnapshot"]);
  assert.deepEqual(Object.keys(b.link.sends), ["linkSend", "linkAnswer", "linkMark", "linkCommands", "linkAttach", "linkSetMode", "linkSetModel", "linkRing", "linkEmailDraft", "linkEmailDraftStatus", "linkEmailSend", "linkEmailDiscard", "linkUpdate", "linkUpdateAll", "linkRunPrepare", "linkRunStart", "phoneLinkRunPrepare", "phoneLinkRunStart", "linkRunCancel", "linkRuns", "linkRunOutput", "linkRunStop", "linkRunReply"]);
  assert.ok(await until(() => R.linkSnapshot("Desk").ok));
  const s = R.linkSnapshot("desk");
  assert.deepEqual(s, { ok: true, view: { mac: "Desk", roster: [{ key: "K0@Desk", name: "Agent 0" }, { key: "K1@Desk", name: "Agent 1" }],
    agents: { "K0@Desk": { status: "needs" }, "K1@Desk": { status: "working" } }, muted: {}, groups: {} } });
  for (const bad of ["Church", "", null, undefined, 5]) assert.deepEqual(R.linkSnapshot(bad), { ok: false, error: "That Mac isn't linked." });
  assert.deepEqual(await R.linkItems("K0@Desk"), [{ seq: 1 }, { seq: 2 }]);
  assert.deepEqual(await R.linkPage("K0@Desk", 5, 20), { items: [{ seq: 4 }], more: true, before: 4 });
  assert.deepEqual(await R.linkPage("K0@Desk", undefined, 80), { items: [{ seq: 4 }], more: true, before: 4 });
  assert.deepEqual(asked, [["items", "K0"], ["page", "K0", 5, 20], ["page", "K0", null, 80]], "the owning Mac is asked by its own key");
  // Not a linked key, or a Mac that is not linked: nothing is asked of anyone.
  assert.deepEqual(await R.linkItems("K0"), []);
  assert.deepEqual(await R.linkItems("K0@Church"), []);
  assert.deepEqual(await R.linkPage("K0", null, 80), { items: [], more: false, before: null });
  assert.deepEqual(await R.linkPage("K0@Church", null, 80), { items: [], more: false, before: null, error: "That Mac isn't linked." });
  assert.equal(asked.length, 3);
  assert.deepEqual(b.link.snapshotView(), { me: "Laptop", version: "", to: "", peers: b.link.view(), all: null, agentSends: null, phoneDirect: null });
  assert.ok(!JSON.stringify([s, b.link.snapshotView()]).match(/[A-Za-z0-9_-]{43}/), "no read carries a key");
});

test("the app window's door: the reads join the phone's table and run from there; pairing and Unlink answer the app window only", async (t) => {
  const { a, b } = await pair(t);
  const handlers = {}, into = {};
  a.link.registerIpc({ handle: (ch, fn) => { handlers[ch] = fn; } }, (e) => !!(e && e.fromApp), into);
  assert.deepEqual(Object.keys(handlers).sort(), ["cr:link-agent-sends", "cr:link-answer", "cr:link-attach", "cr:link-close-pairing", "cr:link-commands", "cr:link-email-discard", "cr:link-email-draft", "cr:link-email-draft-status", "cr:link-email-send", "cr:link-items", "cr:link-mark", "cr:link-open-pairing", "cr:link-page", "cr:link-pair", "cr:link-phone-direct", "cr:link-ring", "cr:link-run-cancel", "cr:link-run-output", "cr:link-run-prepare", "cr:link-run-reply", "cr:link-run-start", "cr:link-run-stop", "cr:link-runs", "cr:link-send", "cr:link-set-mode", "cr:link-set-model", "cr:link-snapshot", "cr:link-unlink", "cr:link-update", "cr:link-update-all"]);
  assert.deepEqual(Object.keys(into).sort(), ["linkAnswer", "linkAttach", "linkCommands", "linkEmailDiscard", "linkEmailDraft", "linkEmailDraftStatus", "linkEmailSend", "linkItems", "linkMark", "linkPage", "linkRing", "linkRunCancel", "linkRunOutput", "linkRunPrepare", "linkRunReply", "linkRunStart", "linkRunStop", "linkRuns", "linkSend", "linkSetMode", "linkSetModel", "linkSnapshot", "linkUpdate", "linkUpdateAll", "phoneLinkRunPrepare", "phoneLinkRunStart"]);
  const ran = [];
  for (const n of Object.keys(into)) into[n] = (...args) => { ran.push([n, ...args]); return n; };
  assert.equal(await handlers["cr:link-snapshot"]({}, "Laptop"), "linkSnapshot");
  assert.equal(await handlers["cr:link-items"]({}, "A@Laptop"), "linkItems");
  assert.equal(await handlers["cr:link-page"]({}, "A@Laptop", undefined, 80), "linkPage");
  assert.equal(await handlers["cr:link-send"]({}, "A@Laptop", "hello", { button: "x" }), "linkSend");
  assert.deepEqual(ran, [["linkSnapshot", "Laptop"], ["linkItems", "A@Laptop"], ["linkPage", "A@Laptop", null, 80], ["linkSend", "A@Laptop", "hello"]], "a third value never reaches the send");
  const NOT_APP = { ok: false, error: "Not from the app window." };
  for (const ch of ["cr:link-open-pairing", "cr:link-pair", "cr:link-unlink"]) assert.deepEqual(await handlers[ch]({ fromApp: false }, "Laptop", "123456"), NOT_APP, ch);
  assert.equal(a.link.pairingOpen(), false);
  assert.equal(a.link.view().length, 1, "a page that is not the app window unlinked nothing");
  const opened = await handlers["cr:link-open-pairing"]({ fromApp: true });
  assert.equal(opened.ok, true);
  assert.match(opened.code, /^\d{6}$/);
  assert.equal(opened.host, "desk.example.ts.net");
  await handlers["cr:link-close-pairing"]({ fromApp: false });
  assert.equal(a.link.pairingOpen(), true, "only the app window closes it");
  await handlers["cr:link-close-pairing"]({ fromApp: true });
  assert.equal(a.link.pairingOpen(), false);
  assert.deepEqual(await handlers["cr:link-unlink"]({ fromApp: true }, "Laptop"), { ok: true });
  assert.deepEqual(a.link.view(), []);
  void b;
});

test("the phone's routes: three reads, the one send and the one card answer with checked args, the rows passive; no pairing or unlink route", () => {
  assert.deepEqual(Object.keys(ROUTES).filter((n) => /^link/i.test(n)).sort(), ["linkAnswer", "linkAttach", "linkCommands", "linkEmailDiscard", "linkEmailDraft", "linkEmailDraftStatus", "linkEmailSend", "linkItems", "linkMark", "linkPage", "linkRing", "linkRunCancel", "linkRunOutput", "linkRunReply", "linkRunStop", "linkRuns", "linkSend", "linkSetMode", "linkSetModel", "linkSnapshot", "linkUpdate", "linkUpdateAll"]);
  assert.ok(!ROUTES.linkAnswer.passive && !ROUTES.linkAnswer.oneWay && ROUTES.linkAnswer.channel === "cr:link-answer");
  assert.deepEqual(ROUTES.linkAnswer.args(["A@Desk", "fp1", { option: 1 }]), ["A@Desk", "fp1", { option: 1 }]);
  for (const bad of [[], ["A@Desk", "fp1"], ["A@Desk", "fp1", 1], ["A@Desk", "fp1", [1]], ["A@Desk", "fp1", null], [5, "fp1", {}], ["A@Desk", 5, {}], ["A@Desk", "fp1", {}, "x"], ["x".repeat(201), "fp1", {}]]) assert.equal(ROUTES.linkAnswer.args(bad), null, JSON.stringify(bad).slice(0, 60));
  assert.ok(!ROUTES.linkSend.passive && !ROUTES.linkSend.oneWay && ROUTES.linkSend.channel === "cr:link-send");
  assert.deepEqual(ROUTES.linkSend.args(["A@Desk", "hello"]), ["A@Desk", "hello"]);
  for (const bad of [[], ["A@Desk"], ["A@Desk", ""], ["A@Desk", "  \n"], ["A@Desk", 5], [5, "hello"], ["A@Desk", "hello", { button: "x" }], ["A@Desk", "x".repeat(100001)], ["x".repeat(201), "hello"]]) assert.equal(ROUTES.linkSend.args(bad), null, JSON.stringify(bad).slice(0, 60));
  assert.equal(ROUTES.linkSnapshot.passive, true);
  assert.ok(!ROUTES.linkItems.passive && !ROUTES.linkPage.passive);
  assert.deepEqual(ROUTES.linkSnapshot.args(["Desk"]), ["Desk"]);
  for (const bad of [[], [5], [null], ["x".repeat(41)]]) assert.equal(ROUTES.linkSnapshot.args(bad), null);
  assert.deepEqual(ROUTES.linkItems.args(["A@Desk"]), ["A@Desk"]);
  for (const bad of [[], [5], ["x".repeat(201)]]) assert.equal(ROUTES.linkItems.args(bad), null);
  assert.deepEqual(ROUTES.linkPage.args(["A@Desk", 5, 80]), ["A@Desk", 5, 80]);
  assert.deepEqual(ROUTES.linkPage.args(["A@Desk", null, 80]), ["A@Desk", null, 80]);
  assert.deepEqual(ROUTES.linkPage.args(["A@Desk"]), ["A@Desk", null, undefined]);
  for (const bad of [[], [5, null, 80], ["A@Desk", "5", 80], ["A@Desk", 5, 0], ["A@Desk", 5, 501], ["A@Desk", 5, 1.5], ["A@Desk", 5, "80"]]) assert.equal(ROUTES.linkPage.args(bad), null, JSON.stringify(bad));
  // The table names them; the functions are there only while the add-on is on (main: registerIpc into Run's table).
  const main = fs.readFileSync(path.join(__dirname, "..", "..", "..", "main", "main.js"), "utf8");
  assert.match(main, /if \(link\) link\.registerIpc\(ipcMain, \(e\) => fromAppWindow\(e, win\), runApi\);/);
  assert.match(main, /if \(link && channel === "cr:state"\) link\.changed\(payload\);/);
  assert.match(main, /link: link \? link\.snapshotView\(\) : null,/);
});

// ---------- Sends over the link: the user's message to a linked agent (ruled 2026-12-11) ----------

const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");

test("lib: a send is a key and words, exactly two values; its log mark is size and hash, never a word", () => {
  assert.equal(L.PROTO, 4);
  assert.deepEqual(L.SEND, ["send"]);
  assert.deepEqual(L.sendArgs(["A", "hello"]), ["A", "hello"]);
  assert.deepEqual(L.sendArgs(["A", " /clear "]), ["A", " /clear "], "the words go as typed");
  for (const bad of [null, "A", [], ["A"], ["A", ""], ["A", " \n\t"], ["", "hello"], ["x".repeat(81), "hello"], [5, "hello"], ["A", 5], ["A", "hello", {}], ["A", "hello", undefined],
    ["A", "x".repeat(L.SEND_MAX_BYTES + 1)], ["A", "é".repeat(L.SEND_MAX_BYTES / 2 + 1)]]) assert.equal(L.sendArgs(bad), null, JSON.stringify(bad).slice(0, 60));
  assert.ok(L.sendArgs(["A", "x".repeat(L.SEND_MAX_BYTES)]));
  assert.equal(L.sendMark("héllo secret"), `13 bytes, sha256 ${sha("héllo secret")}`);
  assert.ok(!L.sendMark("héllo secret").includes("secret"));
});

test("a message over the link: the owning Mac's own send types it, both Macs log it by hash and session, and its refusal comes back as said", async (t) => {
  const got = [];
  let answer = () => ({ ok: true, extra: "never crosses" });
  const { a, b } = await pair(t, {}, {}, {}, { send: (...args) => { got.push(args); return answer(); }, sessionOf: (k) => (k === "A" ? "11111111-2222-3333-4444-555555555555" : null) });
  assert.deepEqual(await b.link.sends.linkSend("A@Desk", "hello there"), { ok: true });
  assert.deepEqual(got, [["A", "hello there"]], "the key is the agent's own on that Mac; no third value");
  const mark = `11 bytes, sha256 ${sha("hello there")}`;
  assert.ok(a.logs.includes(`message from Laptop: sent, ${mark}, session 11111111-2222-3333-4444-555555555555, to A`), a.logs.join("\n"));
  assert.ok(b.logs.includes(`message to Desk: sent, ${mark}, to A`), b.logs.join("\n"));
  // Its own refusal (a hold, a stopped model, a typo guard), word for word; `clearable` never crosses (no Clear the box over the link).
  answer = () => ({ ok: false, error: "It is stopped at its limit, so nothing was sent.", clearable: true });
  assert.deepEqual(await b.link.sends.linkSend("B@Desk", "again"), { ok: false, error: "It is stopped at its limit, so nothing was sent." });
  assert.ok(a.logs.some((l) => l.startsWith("message from Laptop: refused, 5 bytes, ") && l.endsWith(", session unknown, to B")));
  assert.ok(b.logs.some((l) => l.startsWith("message to Desk: refused, 5 bytes, ")));
  answer = () => { throw new Error("secret words"); };
  assert.deepEqual(await b.link.sends.linkSend("A@Desk", "third"), { ok: false, error: "no answer." });
  assert.ok(![...a.logs, ...b.logs].some((l) => /hello there|again|third|secret words/.test(l)), "no log holds a word of a message");
  // Not a linked key, not words, or a Mac that is not linked: nothing is asked of anyone.
  const n = got.length;
  for (const [k, text] of [["A", "hello"], ["A@Desk", ""], ["A@Desk", "  "], ["A@Desk", 5], ["A@Desk", undefined], [null, "hello"]]) assert.deepEqual(await b.link.sends.linkSend(k, text), { ok: false, error: "That can't be sent over the link." });
  assert.deepEqual(await b.link.sends.linkSend("A@Church", "hello"), { ok: false, error: "That Mac isn't linked." });
  assert.equal(got.length, n);
});

test("the door's send: only [key, text]; a third value, an option, a blank or an oversize body is refused and nothing is typed", async (t) => {
  const got = [];
  let key = "";
  const viaLaptop = served(() => IPS["laptop.example.ts.net"]);
  const { a, b } = await pair(t, {}, {}, { fetch: (url, o = {}) => { const h = (o.headers || {}).Authorization; if (h) key = h.slice(7); return viaLaptop(url, o); } },
    { send: (...args) => { got.push(args); return { ok: true }; } });
  assert.ok(await until(() => L.KEY_RE.test(key)));
  for (const args of [["A", "hello", { button: "Approve" }], ["A", "hello", null], ["A"], [], ["A", ""], ["A", "   "], [{ key: "A" }, "hello"], ["A", ["hello"]], "A"]) {
    const r = await req(a.url + "/link/call/send", { key, body: { args } });
    assert.equal(r.status, 400, JSON.stringify(args));
    assert.deepEqual(r.json, { proto: 4, ok: false, error: "Not allowed over the link." });
  }
  assert.equal((await req(a.url + "/link/call/send", { key, body: { args: ["A", "x".repeat(300 * 1024)] } })).status, 413);
  assert.equal((await req(a.url + "/link/call/send", { key: L.newKey(), body: { args: ["A", "hello"] } })).status, 401);
  assert.equal((await req(a.url + "/link/call/send", { key, body: { args: ["A", "hello"] }, from: IPS["church.example.ts.net"] })).status, 403, "a right key from another address sends nothing");
  assert.deepEqual(got, []);
  const ok = await req(a.url + "/link/call/send", { key, body: { args: ["A", "hello"] } });
  assert.deepEqual(ok, { status: 200, json: { proto: 4, ok: true, result: { ok: true } } });
  assert.deepEqual(got, [["A", "hello"]]);
  // Still everything else is refused by name: no Stop, no mute, no Run (and no card answer on a Mac handed no answer of its own).
  for (const name of ["answer", "interrupt", "setMuted", "clearBox", "clearLane", "broadcast", "phoneRunStart"]) {
    assert.deepEqual(await b.link.call("Desk", name, ["A", "hello"]), { ok: false, error: "Desk takes only messages, attachments, card answers, runs, mode or model picks, email drafts, compact and clear over the link." }, name);
  }
});

test("a message to a Mac that is away: offline says so and keeps the words; no answer after it went out is never called offline; an older Mac is never sent to", async (t) => {
  const got = [];
  let hang = false;
  const ports = {};
  const a = await mac(t, "Desk", "desk.example.ts.net", ports, {}, { send: async (...args) => { got.push(args); if (hang) await wait(600); return { ok: true }; } });
  const b = await mac(t, "Laptop", "laptop.example.ts.net", ports, {}, { sendMs: 150 });
  assert.deepEqual(await b.link.pairWith("desk.example.ts.net", a.link.openPairing().code), { ok: true, name: "Desk" });
  assert.ok(await until(() => b.link.view()[0].online));
  // It answers beats but not this send in time: the words may have been typed there.
  hang = true;
  assert.deepEqual(await b.link.sends.linkSend("A@Desk", "slow one"), { ok: false, unsure: true, error: "Desk stopped answering, so this may not have been sent. Check its chat before sending again." });
  assert.equal(got.length, 1, "never sent twice by itself");
  assert.ok(b.logs.some((l) => l.startsWith("message to Desk: no answer, 8 bytes, ")));
  hang = false;
  // Gone long enough to read offline: nothing went anywhere.
  a.link.stop(); a.server.close(); a.server.closeAllConnections();
  assert.ok(await until(() => !b.link.view()[0].online));
  assert.deepEqual(await b.link.sends.linkSend("A@Desk", "hello"), { ok: false, away: true, error: "Not sent: Desk is offline. Your message is still here." });
  assert.ok(b.logs.some((l) => l.startsWith("message to Desk: offline, 5 bytes, ")));
  assert.equal(got.length, 1);
});

test("a message to a Mac on the older protocol: refused here with the update words, whether its number is known yet or only its answer tells", async (t) => {
  const store = { peers: () => [{ name: "Desk", host: "desk.example.ts.net", key: KEY }], state: () => "ok", load: async () => {}, warm() {} };
  const asked = [], logs = [];
  const fetchOld = async (url, o = {}) => {
    asked.push([String(url), o.method || "GET"]);
    if (String(url).endsWith("/link/events")) return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('event: open\ndata: {"proto":1}\n\n')); } }), { status: 200 });
    if (String(url).endsWith("/link/call/snapshot")) return Response.json({ proto: 1, ok: true, result: snap() });
    return Response.json({ proto: 1, ok: false, error: "Desk is linked look-only." }, { status: 403 });
  };
  // Its number is not known yet (no watcher): one try, and its answer's number gives the words.
  const cold = createLinkClient({ store, me: () => ({ name: "Laptop", host: "laptop.example.ts.net" }), fetch: fetchOld, log: (m) => logs.push(m) });
  assert.deepEqual(await cold.send("Desk", "A", "hello"), { ok: false, update: true, error: "Not sent: update Switchboard on Desk first." });
  assert.equal(asked.filter(([u]) => u.endsWith("/link/call/send")).length, 1);
  // Known from its stream: never tried at all.
  const warm = createLinkClient({ store, me: () => ({ name: "Laptop", host: "laptop.example.ts.net" }), fetch: fetchOld, log: (m) => logs.push(m), retryMs: 10000 });
  t.after(() => warm.stop());
  warm.start();
  assert.ok(await until(() => warm.view()[0].update === true));
  assert.deepEqual(await warm.send("Desk", "A", "hello"), { ok: false, update: true, error: "Not sent: update Switchboard on Desk first." });
  assert.equal(asked.filter(([u]) => u.endsWith("/link/call/send")).length, 1, "an older Mac is never sent to once its number is known");
  assert.ok(logs.some((l) => l.startsWith("message to Desk: not tried (that Mac needs an update), 5 bytes, ")));
});

test("sends over the link, core's seams: main hands the link its own send and the agent's session; the window and the phone name the one call", () => {
  const src = (...p) => fs.readFileSync(path.join(__dirname, "..", "..", "..", ...p), "utf8");
  const main = src("main", "main.js");
  assert.match(main, /send: \(key, text\) => actionsApi\.send\(key, text\), answer: \(key, fp, answer\) => actionsApi\.answer\(key, fp, answer\), sessionOf: \(key\) => \(sessionInfo\.get\(key\) \|\| \{\}\)\.sessionId \|\| null,/);
  assert.match(src("main", "preload.js"), /linkSend: \(key, text\) => ipcRenderer\.invoke\("cr:link-send", key, text\),/);
  assert.match(src("phone", "shim.js"), /linkSend: \(key, text\) => call\("linkSend", \[key, text\]\),/);
  assert.match(src("main", "preload.js"), /linkAnswer: \(key, fp, answer\) => ipcRenderer\.invoke\("cr:link-answer", key, fp, answer\),/);
  assert.match(src("phone", "shim.js"), /linkAnswer: \(key, fp, answer\) => call\("linkAnswer", \[key, fp, answer\]\),/);
  // The card itself is the core's: one line of card.js sends a linked card's click over the link, and never offers this Mac's Terminal for it.
  const card = src("renderer", "card.js");
  assert.match(card, /isLinked\(k\) \? window\.cr\.linkAnswer\(k, d\.fp, answer\) : window\.cr\.answer\(k, d\.fp, answer\)/);
  assert.match(card, /const termButton = \(k\) => \(!window\.CR_PHONE && window\.cr && window\.cr\.laneOpen && !\(typeof isLinked === "function" && isLinked\(k\)\) \?/);
});

// ---------- Cards over the link: the user's answer to a linked agent's card (ruled 2026-12-11 10:42 PM CST) ----------

test("lib: a card answer is a key, the card's fingerprint and ONE answer, made new; its log mark names the button, never a word", () => {
  assert.deepEqual(L.ANSWER, ["answer"]);
  const extra = { option: 2 };
  assert.deepEqual(L.answerArgs(["A", "fp1", extra]), ["A", "fp1", { option: 2 }]);
  assert.notEqual(L.answerArgs(["A", "fp1", extra])[2], extra, "a new object: nothing else of what was sent goes on");
  assert.deepEqual(L.answerArgs(["A", "hook:9", { option: 0 }]), ["A", "hook:9", { option: 0 }]);
  assert.deepEqual(L.answerArgs(["A", "fp1", { menu: 1 }]), ["A", "fp1", { menu: 1 }]);
  assert.deepEqual(L.answerArgs(["A", "fp1", { dismiss: true }]), ["A", "fp1", { dismiss: true }]);
  assert.deepEqual(L.answerArgs(["A", "fp1", { answers: [{ pick: [0, 2] }, { other: "my words" }, { pick: [] }] }]), ["A", "fp1", { answers: [{ pick: [0, 2] }, { other: "my words" }, { pick: [] }] }]);
  for (const bad of [null, [], ["A", "fp1"], ["A", "fp1", { option: 1 }, "x"], ["", "fp1", { option: 1 }], ["A", "", { option: 1 }], ["x".repeat(81), "fp1", { option: 1 }], ["A", "f".repeat(201), { option: 1 }], [5, "fp1", { option: 1 }], ["A", 5, { option: 1 }],
    ["A", "fp1", null], ["A", "fp1", {}], ["A", "fp1", [1]], ["A", "fp1", { option: "1" }], ["A", "fp1", { option: -1 }], ["A", "fp1", { option: 1.5 }], ["A", "fp1", { option: 100 }], ["A", "fp1", { option: 1, menu: 1 }], ["A", "fp1", { option: 1, text: "x" }],
    ["A", "fp1", { dismiss: false }], ["A", "fp1", { dismiss: "true" }], ["A", "fp1", { keys: "y" }], ["A", "fp1", { answers: [] }], ["A", "fp1", { answers: "x" }], ["A", "fp1", { answers: [{}] }], ["A", "fp1", { answers: [{ pick: [0], other: "x" }] }],
    ["A", "fp1", { answers: [{ pick: ["0"] }] }], ["A", "fp1", { answers: [{ pick: 0 }] }], ["A", "fp1", { answers: [{ other: "  " }] }], ["A", "fp1", { answers: [{ other: "x".repeat(501) }] }], ["A", "fp1", { answers: [{ other: 5 }] }],
    ["A", "fp1", { answers: Array(9).fill({ pick: [0] }) }]]) assert.equal(L.answerArgs(bad), null, JSON.stringify(bad).slice(0, 70));
  assert.equal(L.answerMark({ option: 2 }), "option 2");
  assert.equal(L.answerMark({ menu: 0 }), "choice 0");
  assert.equal(L.answerMark({ dismiss: true }), "dismissed");
  assert.equal(L.answerMark({ answers: [{ pick: [1] }] }), "1 answer (1)");
  assert.equal(L.answerMark({ answers: [{ pick: [0, 2] }, { other: "secret words" }, { pick: [] }] }), "3 answers (0+2, typed, none)");
});

test("a card answer over the link: the owning Mac's own answer takes it with the card's fingerprint, both Macs log the button and the session, and its refusal comes back as said", async (t) => {
  const got = [];
  let answer = () => ({ ok: true, moved: true, extra: "never crosses" });
  const { a, b } = await pair(t, {}, {}, {}, { answer: (...args) => { got.push(args); return answer(); }, sessionOf: (k) => (k === "A" ? "11111111-2222-3333-4444-555555555555" : null) });
  assert.deepEqual(await b.link.sends.linkAnswer("A@Desk", "fp1", { option: 2 }), { ok: true, moved: true });
  assert.deepEqual(got, [["A", "fp1", { option: 2 }]], "the key is the agent's own on that Mac; the fingerprint goes as that Mac gave it");
  assert.ok(a.logs.includes("card answer from Laptop: answered, option 2, session 11111111-2222-3333-4444-555555555555, to A"), a.logs.join("\n"));
  assert.ok(b.logs.includes("card answer to Desk: answered, option 2, to A"), b.logs.join("\n"));
  // The keys went and the prompt is still on that Mac's screen: said as not taken, never as answered.
  answer = () => ({ ok: true, moved: false });
  assert.deepEqual(await b.link.sends.linkAnswer("B@Desk", "fp2", { answers: [{ other: "secret words" }] }), { ok: true, moved: false });
  assert.ok(a.logs.includes("card answer from Laptop: not taken, 1 answer (typed), session unknown, to B"), a.logs.join("\n"));
  assert.ok(b.logs.includes("card answer to Desk: not taken, 1 answer (typed), to B"));
  // Its own refusal (the card changed on its screen, the agent stopped), word for word.
  answer = () => ({ ok: false, error: "The prompt changed. Look again." });
  assert.deepEqual(await b.link.sends.linkAnswer("A@Desk", "old", { dismiss: true }), { ok: false, error: "The prompt changed. Look again." });
  assert.ok(a.logs.includes("card answer from Laptop: refused, dismissed, session 11111111-2222-3333-4444-555555555555, to A"));
  assert.ok(b.logs.includes("card answer to Desk: refused, dismissed, to A"));
  answer = () => { throw new Error("secret words"); };
  assert.deepEqual(await b.link.sends.linkAnswer("A@Desk", "fp1", { menu: 1 }), { ok: false, error: "no answer." });
  assert.ok(![...a.logs, ...b.logs].some((l) => /secret words|fp1|fp2/.test(l)), "no log holds a typed word or a card's fingerprint");
  // Not a linked key, not an answer, or a Mac that is not linked: nothing is asked of anyone.
  const n = got.length;
  for (const [k, fp, ans] of [["A", "fp1", { option: 1 }], [null, "fp1", { option: 1 }], ["A@Desk", "", { option: 1 }], ["A@Desk", "fp1", {}], ["A@Desk", "fp1", { option: 1, menu: 1 }], ["A@Desk", "fp1", undefined], ["A@Desk", undefined, { option: 1 }]]) {
    assert.deepEqual(await b.link.sends.linkAnswer(k, fp, ans), { ok: false, error: "That can't be answered over the link." });
  }
  assert.deepEqual(await b.link.sends.linkAnswer("A@Church", "fp1", { option: 1 }), { ok: false, error: "That Mac isn't linked." });
  assert.equal(got.length, n);
});

test("the door's card answer: only [key, fp, one answer]; anything else, a wrong key or another address is refused and nothing is answered; a Mac handed no answer takes none", async (t) => {
  const got = [];
  let key = "";
  const viaLaptop = served(() => IPS["laptop.example.ts.net"]);
  const { a } = await pair(t, {}, {}, { fetch: (url, o = {}) => { const h = (o.headers || {}).Authorization; if (h) key = h.slice(7); return viaLaptop(url, o); } },
    { answer: (...args) => { got.push(args); return { ok: true, moved: true, card: "never crosses" }; } });
  assert.ok(await until(() => L.KEY_RE.test(key)));
  for (const args of [["A", "fp1"], ["A", "fp1", { option: 1 }, "x"], ["A", "fp1", { option: 1, keys: "y" }], ["A", "fp1", { keys: "y\n" }], ["A", "fp1", "1"], ["A", "", { option: 1 }], [{ key: "A" }, "fp1", { option: 1 }], [], "A"]) {
    const r = await req(a.url + "/link/call/answer", { key, body: { args } });
    assert.equal(r.status, 400, JSON.stringify(args));
    assert.deepEqual(r.json, { proto: 4, ok: false, error: "Not allowed over the link." });
  }
  assert.equal((await req(a.url + "/link/call/answer", { key, body: { args: ["A", "fp1", { answers: [{ other: "x".repeat(500) }], pad: "x".repeat(80 * 1024) }] } })).status, 413);
  assert.equal((await req(a.url + "/link/call/answer", { key: L.newKey(), body: { args: ["A", "fp1", { option: 1 }] } })).status, 401);
  assert.equal((await req(a.url + "/link/call/answer", { key, body: { args: ["A", "fp1", { option: 1 }] }, from: IPS["church.example.ts.net"] })).status, 403, "a right key from another address answers nothing");
  assert.deepEqual(got, []);
  const ok = await req(a.url + "/link/call/answer", { key, body: { args: ["A", "fp1", { option: 1 }] } });
  assert.deepEqual(ok, { status: 200, json: { proto: 4, ok: true, result: { ok: true, moved: true } } });
  assert.deepEqual(got, [["A", "fp1", { option: 1 }]]);
});

test("a card answer to a Mac that is away: offline says so; no answer after it went out is never called offline and never tried again; an older Mac is never asked", async (t) => {
  const got = [];
  let hang = false;
  const ports = {};
  const a = await mac(t, "Desk", "desk.example.ts.net", ports, {}, { answer: async (...args) => { got.push(args); if (hang) await wait(600); return { ok: true, moved: true }; } });
  const b = await mac(t, "Laptop", "laptop.example.ts.net", ports, {}, { answerMs: 150 });
  assert.deepEqual(await b.link.pairWith("desk.example.ts.net", a.link.openPairing().code), { ok: true, name: "Desk" });
  assert.ok(await until(() => b.link.view()[0].online));
  hang = true;
  assert.deepEqual(await b.link.sends.linkAnswer("A@Desk", "fp1", { option: 1 }), { ok: false, unsure: true, error: "Desk stopped answering, so this may not have gone through. Check its chat before answering again." });
  assert.equal(got.length, 1, "never answered twice by itself");
  assert.ok(b.logs.includes("card answer to Desk: no answer, option 1, to A"));
  hang = false;
  a.link.stop(); a.server.close(); a.server.closeAllConnections();
  assert.ok(await until(() => !b.link.view()[0].online));
  assert.deepEqual(await b.link.sends.linkAnswer("A@Desk", "fp1", { option: 1 }), { ok: false, away: true, error: "Not answered: Desk is offline." });
  assert.ok(b.logs.includes("card answer to Desk: offline, option 1, to A"));
  assert.equal(got.length, 1);
});

test("a card answer to a Mac on an older link: refused here with the update words, and nothing goes out once its number is known", async (t) => {
  const posts = [];
  const ports = {};
  const fetchOld = async (url, o = {}) => {
    if (String(url).endsWith("/link/pair")) return Response.json({ proto: 2, ok: true, key: L.newKey(), name: "Desk", host: "desk.example.ts.net" });
    if (String(url).endsWith("/link/events")) return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('event: open\ndata: {"proto":2}\n\n')); } }), { status: 200 });
    if (String(url).endsWith("/link/call/snapshot")) return Response.json({ proto: 2, ok: true, result: snap() });
    posts.push(String(url));
    return Response.json({ proto: 2, ok: false, error: "Desk takes only messages over the link." }, { status: 403 });
  };
  const b = await mac(t, "Laptop", "laptop.example.ts.net", ports, {}, { fetch: fetchOld });
  assert.deepEqual(await b.link.pairWith("desk.example.ts.net", "123456"), { ok: true, name: "Desk" });
  assert.ok(await until(() => b.link.view()[0].update));
  assert.deepEqual(await b.link.sends.linkAnswer("A@Desk", "fp1", { option: 1 }), { ok: false, update: true, error: "Not answered: update Switchboard on Desk first." });
  assert.deepEqual(posts, [], "its number was known: nothing went out");
  assert.ok(b.logs.includes("card answer to Desk: not tried (that Mac needs an update), option 1, to A"));
});

// ---------- Stage 2 piece B: Settings › Macs (the Mac's window) ----------

const D = require("../lib-devices");

test("Devices, the words: how many Macs, a peer's line, the code as read aloud, the countdown, the Mac that just linked", () => {
  const now = new Date(2026, 11, 11, 15, 0, 0).getTime();
  const peer = (o) => ({ name: "Laptop", host: "laptop.example.ts.net", online: false, lastSeen: null, quiet: 0, update: false, gone: false, ...o });
  assert.deepEqual([D.value(null), D.value({ peers: [] }), D.value({ peers: [peer()] }), D.value({ peers: [peer(), peer({ name: "Church" })] })], ["None", "None", "1 Mac", "2 Macs"]);
  assert.equal(D.peerLine(peer({ online: true, lastSeen: now }), now), "Online");
  assert.equal(D.peerLine(peer({ online: true, update: true }), now), "Online · Update Switchboard on Laptop");
  assert.equal(D.peerLine(peer({ lastSeen: new Date(2026, 11, 11, 14, 14).getTime() }), now), "Offline · last seen 2:14 PM");
  assert.equal(D.peerLine(peer({ lastSeen: new Date(2026, 11, 10, 9, 5).getTime() }), now), "Offline · last seen Dec 10, 9:05 AM");
  assert.equal(D.peerLine(peer(), now), "Offline", "never heard from: no time");
  assert.equal(D.peerLine(peer({ gone: true, online: false, lastSeen: now }), now), "No longer linked from that Mac");
  assert.deepEqual([D.shownCode("123456"), D.shownCode("12"), D.shownCode(null)], ["123 456", "12", ""]);
  assert.deepEqual([D.leftLine(now + 119000, now), D.leftLine(now + 5000, now), D.leftLine(now, now), D.leftLine(now - 9000, now)], ["Expires in 1:59.", "Expires in 0:05.", "", ""]);
  assert.equal(D.newPeer(["Laptop"], { peers: [peer(), peer({ name: "Church" })] }), "Church");
  assert.equal(D.newPeer(["laptop"], { peers: [peer()] }), "");
  assert.equal(D.newPeer([], null), "");
  // The page's signature moves with a word, never with a second inside the same minute or with the quiet count.
  const a = { peers: [peer({ lastSeen: now - 60000 })] };
  assert.equal(D.sig(a, now), D.sig({ peers: [peer({ lastSeen: now - 60000 + 900, quiet: 3 })] }, now + 900));
  assert.notEqual(D.sig(a, now), D.sig({ peers: [peer({ online: true })] }, now));
  assert.doesNotMatch(D.sig({ peers: [peer({ key: "SECRET" })] }, now), /SECRET|ts\.net/);
  // The switch for agents' messages: drawn with a Mac linked on a Mac that can have them, and the page follows it.
  assert.deepEqual([D.sendsRow({ peers: [peer()], agentSends: false }), D.sendsRow({ peers: [peer()], agentSends: true }), D.sendsRow({ peers: [peer()], agentSends: null }), D.sendsRow({ peers: [peer()] }), D.sendsRow({ peers: [], agentSends: true }), D.sendsRow(null)],
    [true, true, false, false, false, false]);
  assert.notEqual(D.sig({ peers: [peer()], agentSends: false }, now), D.sig({ peers: [peer()], agentSends: true }, now));
});

// The page script in a stand-in page: Settings' own helpers are faked, the screens' elements are plain objects.
function devicesPage({ phone = false, link = { me: "Desk", peers: [] } } = {}) {
  const calls = [], overlays = [], drawn = [], ticks = [];
  const node = () => { const kids = {}; return { textContent: "", innerHTML: "", value: "", disabled: false, isConnected: true, focused: 0, focus() { this.focused++; }, classList: { add() {} }, querySelector: (s) => (kids[s] = kids[s] || node()) }; };
  const sections = {};
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pane = { dataset: { page: "devices" }, screen: null, querySelector: (s) => (s === ":scope > .sm-screen" ? pane.screen : null) };
  const answers = { linkOpenPairing: { ok: true, code: "123456", expiresAt: Date.now() + 120000, host: "desk.example.ts.net" }, linkClosePairing: { ok: true }, linkPair: { ok: true, name: "Laptop" }, linkUnlink: { ok: true } };
  const cr = new Proxy({}, { get: (_t, name) => async (...args) => { calls.push([name, ...args]); return answers[name]; } });
  const ctx = vm.createContext({
    console, Date, JSON, location: { protocol: "file:" }, esc,
    window: { CR_PHONE: phone, cr },
    document: { head: { appendChild: (n) => calls.push(["load", n.href || n.src]) }, createElement: () => ({}), addEventListener() {} },
    crAddonSnap: { link }, CRLinkDevices: D, menuEl: { querySelector: (s) => (s === ".sm-pane" ? pane : null) },
    settingsSection: (s) => { sections[s.id] = s; },
    smAct: (attrs, label, btn, why) => `<act ${attrs}>${esc(label)}|${esc(btn)}|${esc(why)}</act>`,
    smRow: (attrs, label) => `<row ${attrs}>${esc(label)}</row>`,
    smLabel: (label, why) => `${esc(label)}|${esc(why)}`,
    smDrawPage: (el, id) => { drawn.push(id); sections[id].html(); },
    openOverlay: (html, onCancel, label) => {
      const kids = {};
      const el = { html, onCancel, label, isConnected: true, onclick: null, querySelector: (s) => (kids[s] = kids[s] || node()) };
      overlays.push(el); return el;
    },
    closeOverlay: () => calls.push(["closeOverlay"]),
    cancelOverlay: () => { calls.push(["cancelOverlay"]); overlays.at(-1).onCancel?.(); },
    setInterval: (fn) => { ticks.push(fn); return ticks.length; }, clearInterval: () => {},
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "renderer.js"), "utf8"), ctx);
  const hit = (sel) => ({ target: { closest: (s) => (s === sel.split("=")[0] + "]" || s === sel ? { dataset: sel.includes("unlink") ? { lkUnlink: "Laptop" } : { lk: sel.includes("show") ? "show" : "enter" } } : null) } });
  return { ctx, calls, overlays, drawn, ticks, pane, answers, sec: sections.devices, hit };
}
const tickAll = () => new Promise((r) => setImmediate(r));

test("Devices, the page: Mac window only, only while the add-on is on; each linked Mac with Unlink, then the two rows", () => {
  const now = Date.now();
  const p = devicesPage({ link: { me: "Desk", peers: [{ name: "Lap<top", online: true, lastSeen: now }, { name: "Church", online: false, lastSeen: null }] } });
  assert.deepEqual(p.calls.filter((c) => c[0] === "load").map((c) => c[1]), ["../addons/link/link.css", "../addons/link/lib-devices.js"]);
  const html = p.sec.html();
  assert.match(html, /^<div class="sm-row sm-act">Lap&lt;top\|Online<button type="button" class="btn" data-lk-unlink="Lap&lt;top">Unlink…<\/button><\/div><div class="sm-row sm-act">Church\|Offline<button type="button" class="btn" data-lk-unlink="Church">Unlink…<\/button><\/div><row data-lk="show">Link a Mac…<\/row><row data-lk="enter">Enter a code…<\/row>$/);
  assert.equal(p.sec.value(), "2 Macs");
  p.ctx.crAddonSnap.link = null;
  assert.equal(p.sec.html(), "", "the add-on off: no page, so no row");
  const phone = devicesPage({ phone: true });
  assert.equal(phone.sec.html(), "", "never on the phone");
  assert.deepEqual(phone.calls.map((c) => c[1]), ["../addons/link/link.css", "../addons/link/lib-devices.js"], "the phone loads the words and the stylesheet for its picker (piece D), and still has no page");
  phone.ctx.linkTake();
  assert.deepEqual(phone.drawn, []);
});

test("Devices: a state push redraws the page only when its words moved, and never under a screen inside it", () => {
  const p = devicesPage({ link: { me: "Desk", peers: [{ name: "Laptop", online: false, lastSeen: null }] } });
  p.sec.html();
  p.ctx.linkTake();
  assert.deepEqual(p.drawn, [], "the same words: not drawn again");
  p.ctx.crAddonSnap.link = { me: "Desk", peers: [{ name: "Laptop", online: true, lastSeen: Date.now() }] };
  p.pane.screen = {};
  p.ctx.linkTake();
  assert.deepEqual(p.drawn, [], "a screen is open inside the page");
  p.pane.screen = null;
  p.ctx.linkTake();
  assert.deepEqual(p.drawn, ["devices"]);
  p.ctx.linkTake();
  assert.deepEqual(p.drawn, ["devices"]);
  p.pane.dataset.page = "phone";
  p.ctx.crAddonSnap.link = { me: "Desk", peers: [] };
  p.ctx.linkTake();
  assert.deepEqual(p.drawn, ["devices"], "another page shows: left alone");
});

test("Devices › Link a Mac: this Mac's address and the code; the other Mac linking ends the screen; leaving it closes pairing", async () => {
  const p = devicesPage();
  assert.equal(p.sec.click(p.hit('[data-lk="show"]')), "keep");
  await tickAll();
  assert.deepEqual(p.calls.filter((c) => c[0].startsWith("link")), [["linkOpenPairing"]]);
  const el = p.overlays[0];
  assert.equal(el.label, "Link a Mac");
  assert.match(el.html, /<div class="lk-host">desk\.example\.ts\.net<\/div>/);
  assert.match(el.html, /<div class="pair-code" aria-label="Linking code">123 456<\/div>/);
  assert.match(el.querySelector("[data-lk-left]").textContent, /^Expires in [12]:\d\d\.$/);
  // A push with no new Mac changes nothing; the Mac that typed the code ends the screen with its name.
  p.ctx.linkTake();
  assert.equal(el.querySelector("[data-lk-body]").innerHTML, "");
  p.ctx.crAddonSnap.link = { me: "Desk", peers: [{ name: "Laptop", online: true, lastSeen: Date.now() }] };
  p.ctx.linkTake();
  assert.match(el.querySelector("[data-lk-body]").innerHTML, /Linked to Laptop\./);
  assert.deepEqual(p.drawn, [], "the screen is up: the page under it is not drawn");
  // Close, Back, Esc, another page: each ends in the dialog's cancel, which closes the pairing window in main.
  el.onclick({ target: { closest: (s) => (s === "[data-run-cancel]" ? {} : null) } });
  await tickAll();
  assert.deepEqual(p.calls.filter((c) => c[0] !== "load").map((c) => c[0]), ["linkOpenPairing", "cancelOverlay", "linkClosePairing"]);

  // The code runs out: said so, and a Mac linked later no longer rewrites that screen.
  const q = devicesPage();
  q.answers.linkOpenPairing = { ok: true, code: "654321", expiresAt: Date.now() - 1, host: "desk.example.ts.net" };
  q.sec.click(q.hit('[data-lk="show"]'));
  await tickAll();
  assert.equal(q.overlays[0].querySelector("[data-lk-left]").textContent, "This code has expired.");
  // Main refused (not the app window): its words, no code.
  const r = devicesPage();
  r.answers.linkOpenPairing = { ok: false, error: "Not from the app window." };
  r.sec.click(r.hit('[data-lk="show"]'));
  await tickAll();
  assert.match(r.overlays[0].html, /Not from the app window\./);
  assert.doesNotMatch(r.overlays[0].html, /pair-code/);
});

test("Devices › Enter a code and Unlink: what was typed goes to main once; a refusal stays on the screen; Unlink takes a pointer click", async () => {
  const p = devicesPage();
  p.sec.click(p.hit('[data-lk="enter"]'));
  const el = p.overlays[0], body = el.querySelector("[data-lk-body]");
  assert.equal(el.label, "Enter a code");
  assert.doesNotMatch(el.html, /desk-input/, "the address and code are not masked");
  const host = body.querySelector("[data-lk-host]"), code = body.querySelector("[data-lk-code]"), go = { disabled: false };
  assert.equal(host.focused, 1);
  host.value = "laptop.example.ts.net"; code.value = "123 456";
  const goHit = { detail: 1, target: { closest: (s) => (s === "[data-lk-go]" ? go : null) } };
  p.answers.linkPair = { ok: false, error: "That code is wrong or has expired." };
  await el.onclick(goHit);
  assert.deepEqual(p.calls.at(-1), ["linkPair", "laptop.example.ts.net", "123 456"]);
  assert.equal(body.querySelector("[data-lk-msg]").textContent, "That code is wrong or has expired.");
  assert.equal(go.disabled, false);
  p.answers.linkPair = { ok: true, name: "Laptop" };
  await el.onclick(goHit);
  assert.match(body.innerHTML, /Linked to Laptop\./);

  const u = devicesPage({ link: { me: "Desk", peers: [{ name: "Laptop", online: true, lastSeen: Date.now() }] } });
  u.sec.click(u.hit("[data-lk-unlink]"));
  const ul = u.overlays[0], ugo = { disabled: false };
  assert.match(ul.html, /Unlink Laptop\?/);
  await ul.onclick({ detail: 0, target: { closest: (s) => (s === "[data-lk-go]" ? ugo : null) } });
  assert.equal(u.calls.some((c) => c[0] === "linkUnlink"), false, "a key press unlinks nothing");
  u.answers.linkUnlink = { ok: false, error: "The saved linked Macs can't be read on this Mac, so nothing was changed." };
  await ul.onclick({ detail: 1, target: { closest: (s) => (s === "[data-lk-go]" ? ugo : null) } });
  assert.deepEqual(u.calls.at(-1), ["linkUnlink", "Laptop"]);
  assert.match(ul.querySelector("[data-lk-msg]").textContent, /can't be read on this Mac/);
  u.answers.linkUnlink = { ok: true };
  await ul.onclick({ detail: 1, target: { closest: (s) => (s === "[data-lk-go]" ? ugo : null) } });
  assert.deepEqual(u.calls.at(-1), ["closeOverlay"]);
});

test("Devices, core's seams: a place in Settings' groups, a line icon, and every state push reaches the page", () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, "..", "..", "..", rel), "utf8");
  const ids = require("../../../lib/settingsmenu").GROUPS.find((g) => g.label === "Devices").ids;
  assert.equal(ids[ids.indexOf("phone") + 1], "devices", "right under Phone");
  assert.match(read("renderer/settings-menu.js"), /\n  devices: '</);
  assert.match(read("renderer/app.js"), /if \(typeof linkTake === "function"\) linkTake\(s\);/);
});

// ---------- Stage 2 piece C: the picker and a linked Mac's view ----------

test("the picker, the words: This Mac first, a count only for a Mac not in view, offline grey with when it was last seen, the update line", () => {
  const now = new Date(2026, 11, 11, 15, 0).getTime();
  const link = { me: "Desk", peers: [{ name: "Laptop", online: true, lastSeen: now, quiet: 2 }, { name: "Church", online: false, lastSeen: now - 3600000, quiet: 5 },
    { name: "Old", online: true, lastSeen: now, quiet: 1, update: true }] };
  const here = D.pickerRows(link, null, now, 4);
  assert.deepEqual(here.map((r) => [r.mac, r.name, r.on, r.off, r.quiet]), [[null, "Desk", true, false, 0], ["Laptop", "Laptop", false, false, 2], ["Church", "Church", false, true, 0], ["Old", "Old", false, false, 1]]);
  assert.equal(here[0].line, "This Mac");
  assert.equal(here[1].line, "", "a Mac that is simply online says nothing");
  assert.equal(here[2].line, D.peerLine(link.peers[1], now));
  assert.match(here[2].line, /2:00 PM/);
  assert.equal(here[3].line, "Update Switchboard on Old");
  assert.deepEqual(D.pickerHead(here), { name: "Desk", off: false, line: "This Mac", dot: "", tag: "", quiet: 3 });
  assert.deepEqual(here.map((r) => r.dot), ["on", "on", "off", "on"], "green = online now, grey = offline; a Mac that needs an update is still online");
  const away = D.pickerRows(link, "Laptop", now, 4);
  assert.deepEqual(away.map((r) => [r.on, r.quiet]), [[false, 4], [true, 0], [false, 0], [false, 1]]);
  assert.deepEqual(D.pickerHead(away), { name: "Laptop", off: false, line: "", dot: "on", tag: "", quiet: 5 }, "a Mac that takes messages carries no tag");
  assert.equal(D.pickerHead(D.pickerRows(link, "Old", now)).tag, "View only", "a Mac on the older link is still view only");
  const church = D.pickerHead(D.pickerRows(link, "Church", now));
  assert.equal(church.off, true);
  assert.deepEqual([church.dot, church.tag], ["off", ""], "an offline Mac in view: grey dot; its box says so when a send is tried");
  assert.equal(D.pickerRows({ me: "Desk", peers: [{ name: "Gone", online: true, gone: true }] }, null, now)[1].dot, "off", "unlinked from that Mac: grey");
  assert.deepEqual(D.pickerRows(null, null, now).map((r) => r.name), ["This Mac"]);
  assert.equal(D.pickerRows({ me: "Desk", peers: [{ name: "Gone", online: true, gone: true, quiet: 3 }] }, null, now)[1].quiet, 0);
});

test("a linked chat's pages: the newest page joins what is held, a gap starts over, an older page never doubles an item", () => {
  const s = (...n) => n.map((seq) => ({ seq }));
  assert.deepEqual(D.mergeNewest(undefined, s(1, 2)), { items: s(1, 2), reset: true, changed: true });
  assert.deepEqual(D.mergeNewest(s(1, 2, 3), s(2, 3)), { items: s(1, 2, 3), reset: false, changed: false });
  assert.deepEqual(D.mergeNewest(s(1, 2, 3), s(3, 4, 5)), { items: s(1, 2, 3, 4, 5), reset: false, changed: true });
  const edited = D.mergeNewest(s(1, 2, 3), [{ seq: 3, text: "now longer" }]);
  assert.equal(edited.changed, true, "an item changed in place comes too");
  assert.deepEqual(edited.items, [{ seq: 1 }, { seq: 2 }, { seq: 3, text: "now longer" }]);
  assert.deepEqual(D.mergeNewest(s(1, 2, 3), s(7, 8)), { items: s(7, 8), reset: true, changed: true }, "more than a page behind");
  assert.deepEqual(D.mergeNewest(s(7, 8), s(1, 2)), { items: s(1, 2), reset: true, changed: true }, "that Mac's chat began again");
  assert.deepEqual(D.mergeNewest(s(1, 2), []), { items: s(1, 2), reset: false, changed: false }, "an empty answer (offline) keeps what is held");
  assert.deepEqual(D.mergeNewest(s(1, 2), null).items, s(1, 2));
  assert.deepEqual(D.mergeNewest([{ seq: 1 }, { nope: 1 }, null], s(1, 2)).items, s(1, 2));
  assert.deepEqual(D.prependOlder(s(5, 6), s(3, 4, 5)), s(3, 4, 5, 6));
  assert.deepEqual(D.prependOlder(s(5, 6), null), s(5, 6));
  assert.deepEqual(D.prependOlder([], s(1)), s(1));
});

// The page script beside a stand-in for app.js: its variables are real `let`s in the same scope (as in the page), its
// draws are recorders, window.cr answers from `answers`.
function viewPage({ phone = false, peers = [{ name: "Laptop", online: true, lastSeen: Date.now(), quiet: 1 }] } = {}) {
  const calls = [], drawn = [], timers = [], listeners = {}, loads = [], clock = { t: Date.now() };
  const there = { roster: [{ key: "a", name: "Alpha", letter: "A" }, { key: "b", name: "Beta" }], agents: { a: { status: "read", lastSeq: 3 }, b: { status: "needs", lastSeq: 0 } }, muted: { b: true }, lead: "a", groups: { agents: "Bots" } };
  const answers = {
    there,
    linkSnapshot: (mac) => ({ ok: true, view: L.viewOf(answers.there, mac) }),
    linkPage: () => ({ items: [{ seq: 2 }, { seq: 3 }], more: true, before: 2 }),
  };
  const cr = new Proxy({}, { get: (_t, name) => (...args) => { calls.push([name, ...args]); const a = answers[name]; return name === "focus" ? undefined : Promise.resolve(typeof a === "function" ? a(...args) : a); } });
  const el = (id) => ({ id, dataset: {}, style: {}, hidden: false, innerHTML: "", cls: {}, setAttribute() {}, getBoundingClientRect: () => ({ left: 8, bottom: 40, width: 256 }),
    classList: { toggle(c, on) { this.o.cls[c] = !!on; }, remove(c) { this.o.cls[c] = false; }, add(c) { this.o.cls[c] = true; }, o: null } });
  const mk = (id) => { const e = el(id); e.classList.o = e; return e; };
  const dom = { app: mk("app"), rows: mk("rows"), bcpill: mk("bcpill") }, nodes = {};
  dom.bcpill.parentNode = { insertBefore: (n, at) => { assert.equal(at, dom.bcpill); dom[n.id] = n; } };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ctx = vm.createContext({
    console, JSON, Object, Number, Math, Set, Promise, Date: { now: () => clock.t }, location: { protocol: "file:" }, esc,
    window: { CR_PHONE: phone, cr },
    document: { head: { appendChild(n) { loads.push(n); } }, createElement: () => mk(""), getElementById: (id) => dom[id] || null, querySelector: (s) => nodes[s] || null, addEventListener: (t, fn) => { const was = listeners[t]; listeners[t] = was ? (e) => { was(e); fn(e); } : fn; } }, // every listener of a kind is called, in the order set
    crAddonSnap: { roster: [{ key: "x", name: "Xavier" }], agents: { x: { status: "needs" } }, muted: {}, lead: "x", flush: { n: 1 }, mail: { x: 2 }, link: { me: "Desk", peers } },
    CRLinkDevices: D, CRState: require("../../../lib/state"), CRUi: require("../../../lib/ui"), ICON: { up: "<svg up>" }, CSS: { escape: (s) => s },
    settingsSection() {}, rec: (...a) => { drawn.push(a); },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
  });
  vm.runInContext(`"use strict";
    let linkView = null, roster = [], byKey = {}, agents = {}, muted = {}, leadKey = null, flush = null, mailCounts = null, groupNames = { agents: "Agents", desk: "Desk" };
    let panes = [], paneTop = null, focusedId = null, menuEl = null;
    const PV = { view: "agents" }; function goAgents() { rec("goAgents"); PV.view = "agents"; }
    const items = {}, pinned = {}, moreBlocks = {}, MAX_SPLITS = 4;
    const isLinked = (k) => !!linkView && typeof k === "string" && k.length > linkView.length + 1 && k.endsWith("@" + linkView);
    const isInbox = (k) => k === "inbox";
    function takeState(s) { roster = s.roster; byKey = Object.fromEntries(roster.map((a) => [a.key, a])); agents = s.agents; muted = s.muted || {}; leadKey = s.lead || null; flush = s.flush || null; mailCounts = s.mail || null; groupNames = s.groups || groupNames; lkApply(); }
    function render() { rec("render"); } function renderRail() { rec("renderRail"); lkRailDraw(); } function refreshPanes() { rec("refreshPanes"); }
    function renderLog(k, o) { rec("renderLog", k, o); } function loadOlder(k) { rec("loadOlder", k); }
    const sentPending = {}; function addPending(k, text) { const e = { text, at: 1 }; (sentPending[k] ||= []).push(e); rec("addPending", k, text); return e; }
    function removePending(k, e) { sentPending[k] = (sentPending[k] || []).filter((x) => x !== e); rec("removePending", k, e.text); }
    function loadItems(k) { rec("loadItems", k); if (isLinked(k)) lkNewest(k); }
    function openHere(k) { rec("openHere", k); if (!panes.includes(k)) panes.push(k); focusedId = k; loadItems(k); }
    function closeMenu() { rec("closeMenu"); menuEl = null; } function placeMenu(x, y) { rec("placeMenu", x, y); }
    // compose.js's part of a linked chat's box: its draft store, its note and file row, its three buttons, its sendDraft
    // as far as a linked key goes (the wait for a file still on its way, then the link's own send).
    const drafts = {}; const draft = (k) => (drafts[k] ||= { text: "", files: [], sending: false, msg: "" });
    const hasDraft = (k) => { const d = draft(k); return !!(d.text.trim() || d.files.length); };
    const justSent = {};
    const attItem = (f, k, i) => "<att " + i + " " + esc(f.name) + (f.uploading ? " uploading" : "") + ">";
    const compMsgHtml = (k) => esc(draft(k).msg || "");
    const compTools = (k) => "<tools " + esc(k) + ">";
    function syncComposer(k) { rec("syncComposer", k); const m = document.querySelector('[data-msg="' + k + '"]'); if (m) m.innerHTML = compMsgHtml(k); lkDrawBox(k); }
    function sendDraft(k) { rec("sendDraft", k); const d = draft(k); if (d.sending || !hasDraft(k)) return; if (d.files.some((f) => f.uploading)) { d.sendWhenAdded = {}; lkDrawBox(k); return; } delete d.sendWhenAdded; return lkSend(k); }`, ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "renderer.js"), "utf8"), ctx);
  const get = (expr) => vm.runInContext(expr, ctx);
  get("takeState(crAddonSnap)");
  const plain = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v))); // the page's objects are another realm's: compare copies
  const val = (expr) => plain(get(expr));
  const did = (name) => plain(drawn.filter((d) => d[0] === name));
  const asked = (name) => calls.filter((c) => c[0] === name);
  const loaded = () => loads.forEach((n) => n.onload && n.onload()); // lib-devices.js arrived: the page draws its list again
  return { ctx, get, val, plain, calls, drawn, did, asked, timers, listeners, clock, answers, dom, nodes, loaded };
}
const settle = async () => { for (let i = 0; i < 4; i++) await tickAll(); };

test("the picker: another Mac's agents stand in for this Mac's, each view keeps its own open chats, and a local chat brings This Mac back", async () => {
  const p = viewPage();
  p.get('panes = ["x"]; focusedId = "x"');
  await p.get('lkPick("Nope")');
  assert.equal(p.asked("linkSnapshot").length, 0, "a Mac that is not linked is never asked for");
  assert.equal(p.get("linkView"), null);

  await p.get('lkPick("Laptop")');
  assert.deepEqual(p.asked("linkSnapshot"), [["linkSnapshot", "Laptop"]]);
  assert.equal(p.get("linkView"), "Laptop");
  assert.deepEqual(p.val("roster.map((a) => a.key)"), ["a@Laptop", "b@Laptop"]);
  assert.deepEqual(p.val("Object.keys(byKey)"), ["a@Laptop", "b@Laptop"]);
  assert.equal(p.get('agents["b@Laptop"].status'), "needs");
  assert.equal(p.get('muted["b@Laptop"]'), true);
  assert.deepEqual(p.val("[leadKey, flush, mailCounts]"), [null, null, null], "the lead, the flush view and the mail chips are this Mac's");
  assert.equal(p.get("groupNames.agents"), "Bots");
  assert.deepEqual(p.val("[panes, focusedId]"), [[], null]);
  assert.equal(p.dom.app.cls["lk-away"], true);
  assert.deepEqual(p.asked("focus").at(-1), ["focus", null], "main is told no chat of its own is in view");
  assert.equal(p.did("render").length, 1);
  assert.equal(p.get("lkEmpty()"), "⌘-click to open side by side.");

  await p.get('lkPick("Laptop", "a@Laptop")');
  assert.equal(p.asked("linkSnapshot").length, 1, "the Mac already in view is not read again to open a chat");
  assert.deepEqual(p.did("openHere").at(-1), ["openHere", "a@Laptop"]);
  await p.get('lkPick("Laptop", "x")');
  assert.equal(p.did("openHere").length, 1, "a key that view does not hold opens nothing");

  await p.get('lkPick(null, "x")'); // app.js openHere of a local key while away
  assert.equal(p.get("linkView"), null);
  assert.deepEqual(p.val("roster.map((a) => a.key)"), ["x"]);
  assert.deepEqual(p.val("[leadKey, flush, mailCounts, groupNames.agents]"), ["x", { n: 1 }, { x: 2 }, "Agents"]);
  assert.deepEqual(p.val("[panes, focusedId]"), [["x"], "x"]);
  assert.equal(p.dom.app.cls["lk-away"], false);
  assert.deepEqual(p.asked("focus").at(-1), ["focus", "x"]);
  assert.deepEqual(p.did("openHere").at(-1), ["openHere", "x"]);
  assert.equal(p.get('"a@Laptop" in items'), false, "a linked chat is read again on return");

  await p.get('lkPick("Laptop")');
  assert.deepEqual(p.val("[panes, focusedId]"), [["a@Laptop"], "a@Laptop"], "that Mac's open chat is back");
  assert.deepEqual(p.did("loadItems").at(-1), ["loadItems", "a@Laptop"]);
  assert.equal(p.calls.some((c) => /^(markRead|setMuted|send|answer|saveLayout)/.test(c[0])), false, "looking marks, mutes and sends nothing");
});

test("a linked Mac in view: a push that moved none of its rows draws nothing, one that did redraws, an agent that left closes its chat", async () => {
  const p = viewPage();
  await p.get('lkPick("Laptop", "a@Laptop")');
  await settle();
  const n = () => [p.did("render").length, p.did("renderRail").length, p.did("refreshPanes").length];
  const before = n();
  await p.get("lkAfterState()");
  assert.deepEqual(n(), before, "the same rows again draw nothing");

  p.answers.there = { ...p.answers.there, agents: { ...p.answers.there.agents, b: { status: "working", lastSeq: 0 } } };
  await p.get("lkAfterState()");
  assert.deepEqual(n(), [before[0], before[1] + 1, before[2] + 1]);
  assert.equal(p.get('agents["b@Laptop"].status'), "working");

  p.answers.linkSnapshot = () => ({ ok: false, error: "Laptop hasn't answered yet." });
  await p.get("lkAfterState()");
  assert.deepEqual(n(), [before[0], before[1] + 1, before[2] + 1]);
  assert.equal(p.get("roster.length"), 2, "offline keeps the rows last read");

  p.answers.linkSnapshot = (mac) => ({ ok: true, view: L.viewOf({ ...p.answers.there, roster: [{ key: "b", name: "Beta" }] }, mac) });
  await p.get("lkAfterState()");
  assert.deepEqual(p.val("[panes, focusedId]"), [[], null]);
  assert.equal(p.did("render").length, before[0] + 1);

  p.ctx.crAddonSnap = { ...p.ctx.crAddonSnap, link: { me: "Desk", peers: [] } };
  await p.get("lkAfterState()");
  await settle();
  assert.equal(p.get("linkView"), null, "unlinked while in view: back to This Mac");
  assert.deepEqual(p.val("roster.map((a) => a.key)"), ["x"]);
});

test("a linked chat's newest page: asked again after 1 s once it loaded, after 3 s when the read failed", async () => {
  const p = viewPage();
  await p.get('lkPick("Laptop", "a@Laptop")');
  await settle();
  const K = "a@Laptop";
  assert.equal(p.asked("linkPage").length, 1);
  await p.get(`lkNewest("${K}")`);
  assert.equal(p.asked("linkPage").length, 1, "asked a moment ago");
  assert.equal(p.timers.at(-1).ms, 1000, "once more when the short pause is over");
  p.clock.t += 1000;
  p.answers.linkPage = () => ({ items: [], more: false, before: null, error: "Laptop is offline." });
  await p.get(`lkNewest("${K}")`);
  assert.equal(p.asked("linkPage").length, 2);
  assert.deepEqual(p.val(`items["${K}"].map((i) => i.seq)`), [2, 3], "a failed read keeps what is held");
  p.clock.t += 1500;
  await p.get(`lkNewest("${K}")`);
  assert.equal(p.asked("linkPage").length, 2, "a read that failed is not asked again for 3 s");
  p.clock.t += 1500;
  p.answers.linkPage = () => ({ items: [{ seq: 3 }, { seq: 4 }], more: true, before: 3 });
  await p.get(`lkNewest("${K}")`);
  assert.equal(p.asked("linkPage").length, 3);
  p.clock.t += 1000;
  await p.get(`lkNewest("${K}")`);
  assert.equal(p.asked("linkPage").length, 4, "it loaded: the short pause again");
});

test("a linked chat: it opens on its newest page, catches up when its row's lastSeq moves, and pages older at the top", async () => {
  const p = viewPage();
  await p.get('lkPick("Laptop", "a@Laptop")');
  await settle();
  const K = "a@Laptop";
  assert.deepEqual(p.asked("linkPage"), [["linkPage", K, null, 80]]);
  assert.equal(p.asked("linkItems").length, 0);
  assert.deepEqual(p.val(`items["${K}"].map((i) => i.seq)`), [2, 3]);
  assert.deepEqual(p.did("renderLog"), [["renderLog", K, { forceBottom: true, quiet: true }]]);
  assert.equal(p.get(`lkHasOlder("${K}")`), true);

  await p.get("lkAfterState()");
  assert.equal(p.asked("linkPage").length, 1, "not behind: nothing asked");

  // Its row says seq 4: asked a moment ago, so once more when the pause is over.
  p.answers.there = { ...p.answers.there, agents: { ...p.answers.there.agents, a: { status: "read", lastSeq: 4 } } };
  p.answers.linkPage = () => ({ items: [{ seq: 3 }, { seq: 4 }], more: true, before: 3 });
  await p.get("lkAfterState()");
  await p.get("lkAfterState()");
  assert.equal(p.asked("linkPage").length, 1);
  assert.equal(p.timers.length, 1, "one timer a chat");
  p.clock.t += p.timers[0].ms;
  p.timers[0].fn();
  await settle();
  assert.equal(p.asked("linkPage").length, 2);
  assert.deepEqual(p.val(`items["${K}"].map((i) => i.seq)`), [2, 3, 4]);
  assert.deepEqual(p.did("renderLog").at(-1), ["renderLog", K, {}], "a new item is drawn as any new item is: his place kept");
  assert.equal(p.get(`lkOlderAt["${K}"]`), 2, "the older cursor stays with the oldest item held");

  // The same page again draws nothing.
  p.clock.t += 5000;
  await p.get(`lkNewest("${K}")`);
  assert.equal(p.asked("linkPage").length, 3);
  assert.equal(p.did("renderLog").length, 2);

  // More than a page behind: only the page is kept, drawn from its bottom.
  p.clock.t += 5000;
  p.answers.linkPage = () => ({ items: [{ seq: 90 }, { seq: 91 }], more: true, before: 90 });
  await p.get(`lkNewest("${K}")`);
  assert.deepEqual(p.val(`items["${K}"].map((i) => i.seq)`), [90, 91]);
  assert.equal(p.did("renderLog").at(-1)[2].quiet, true);
  assert.equal(p.get(`lkOlderAt["${K}"]`), 90);

  p.answers.linkPage = (k, before) => ({ items: [{ seq: 88 }, { seq: 89 }, { seq: 90 }], more: false, before: null, asked: before });
  assert.deepEqual(p.plain(await p.get(`lkOlder("${K}")`)), { more: false });
  assert.deepEqual(p.asked("linkPage").at(-1), ["linkPage", K, 90, 80]);
  assert.deepEqual(p.val(`items["${K}"].map((i) => i.seq)`), [88, 89, 90, 91]);
  assert.deepEqual(p.did("loadOlder"), [["loadOlder", K]]);
  assert.equal(p.get(`moreBlocks["${K}"]`), true);
  assert.equal(p.get(`lkHasOlder("${K}")`), false);
  assert.deepEqual(p.plain(await p.get(`lkOlder("${K}")`)), { more: false });
  assert.equal(p.asked("linkPage").length, 5, "no older page: nothing asked");

  // A chat that would not load (that Mac offline) stays empty and is asked again by a later push, never in a loop.
  const q = viewPage();
  q.answers.linkPage = () => ({ items: [], more: false, before: null, error: "offline" });
  await q.get('lkPick("Laptop", "a@Laptop")');
  await settle();
  assert.deepEqual(q.val('items["a@Laptop"]'), []);
  assert.equal(q.timers.length, 0);
});

test("the picker on the sidebar: only with a linked Mac, on both doors; its menu lists every Mac and a click shows it", async () => {
  const none = viewPage({ peers: [] });
  none.loaded();
  assert.equal(none.dom.lkpick, undefined, "no linked Mac: no picker");
  const ph = viewPage({ phone: true });
  ph.loaded();
  assert.match(ph.dom.lkpick.innerHTML, /class="lk-btn" data-lk-pick[^>]*><span class="lk-name">Desk<\/span><span class="lk-n"[^>]*>1<\/span>/, "the phone draws the same picker");
  assert.equal(typeof ph.listeners.click, "function", "and opens the same menu");

  const now = Date.now();
  const p = viewPage({ peers: [{ name: "Laptop", online: true, lastSeen: now, quiet: 2 }, { name: "Chur<ch", online: false, lastSeen: now - 60000, quiet: 4 }] });
  p.loaded();
  assert.match(p.dom.lkpick.innerHTML, /class="lk-btn" data-lk-pick[^>]*aria-label="Showing Desk\. Choose a Mac"><span class="lk-name">Desk<\/span><span class="lk-n"[^>]*>2<\/span>/, "drawn at once, with what waits on the other Macs");
  const btn = { getBoundingClientRect: () => ({ left: 8, bottom: 40, width: 256 }) };
  p.listeners.click({ target: { closest: (s) => (s === "[data-lk-pick]" ? btn : null) } });
  const menu = p.get("menuEl");
  assert.deepEqual(p.did("placeMenu").at(-1), ["placeMenu", 8, 44]);
  assert.equal(menu.style.minWidth, "256px");
  assert.equal((menu.innerHTML.match(/class="lk-opt/g) || []).length, 3);
  assert.match(menu.innerHTML, /aria-checked="true" class="lk-opt" data-lk-go=""><span class="lk-dot on" aria-hidden="true"><\/span><span class="lk-o"><span class="lk-oname">Desk<\/span><span class="lk-oline">This Mac<\/span>/);
  assert.match(menu.innerHTML, /class="lk-opt off" data-lk-go="Chur&lt;ch"><span class="lk-dot" aria-hidden="true"><\/span>.*Chur&lt;ch.*Offline/s, "an offline Mac: a grey dot");
  assert.doesNotMatch(menu.innerHTML, /Chur<ch/);
  p.listeners.click({ target: { closest: () => null } });
  assert.equal(p.did("placeMenu").length, 1, "a click elsewhere opens nothing");

  menu.onclick({ target: { closest: (s) => (s === "[data-lk-go]" ? { dataset: { lkGo: "Chur<ch" } } : null) } });
  await settle();
  assert.equal(p.get("linkView"), "Chur<ch");
  p.get("renderRail()");
  assert.match(p.dom.lkpick.innerHTML, /class="lk-btn off"[^>]*title="Offline[^"]*"><span class="lk-dot" aria-hidden="true"><\/span><span class="lk-name">Chur&lt;ch<\/span><span class="lk-n"[^>]*>3<\/span>/, "an offline Mac in view is grey; the count is what waits on the others, this Mac's own included");
  assert.equal(p.dom.rows.cls["lk-off"], true);
  assert.match(p.get("lkEmpty()"), /⌘-click|No agents/);

  // The last Mac unlinked: the picker hides.
  p.ctx.crAddonSnap = { ...p.ctx.crAddonSnap, link: { me: "Desk", peers: [] } };
  await p.get("lkAfterState()");
  await settle();
  p.get("renderRail()");
  assert.equal(p.dom.lkpick.hidden, true);
  assert.equal(p.dom.rows.cls["lk-off"], false);
});

test("a message to a linked agent: the composer's own box, words and files through linkSend, the box empties when it went, and a refusal puts both back with its reason", async () => {
  const p = viewPage();
  await p.get('lkPick("Laptop", "a@Laptop")');
  await settle();
  const k = "a@Laptop";
  const foot = p.get(`lkFoot("${k}")`);
  assert.match(foot, /^<div class="lk-slot" data-lkfoot="a@Laptop" data-lkmode="box"><div class="ask-slot" data-ask="a@Laptop"><\/div><div class="composer lk-comp">/);
  assert.match(foot, /<div class="thumbs" data-thumbs="a@Laptop"><\/div>\s*<div class="comp-msg" data-msg="a@Laptop" role="status"><\/div>\s*<textarea data-ta="a@Laptop" data-lkta="a@Laptop" placeholder="Message Alpha" rows="2"><\/textarea>/, "the composer's own file row, note and text box (data-ta: its typing, paste, slash menu and Return)");
  assert.match(foot, /<div class="comp-row">\s*<tools a@Laptop>\s*<span class="ctx-slot" data-ctx="a@Laptop">[^]*?<\/span>\s*<span class="lk-on">On Laptop<\/span><button class="send" data-lksend="a@Laptop" data-act="send" aria-label="Send" title="Send ⏎" disabled>/, "the composer's +, mode and model, the context ring (his 12-16; missing on a linked chat, his 12-18 8:51 AM), then the link's own Send");
  assert.doesNotMatch(foot, /data-send=|lock-slot|suggests|View only/, "never this Mac's Send (it turns into Stop), the lock note or a suggestion");
  let focused = 0; const ta = { dataset: { lkta: k }, value: "", readOnly: false, focus: () => { focused++; } }, msg = { innerHTML: "" }, btn = { dataset: { act: "send" }, disabled: true };
  Object.assign(p.nodes, { [`[data-lkta="${k}"]`]: ta, [`[data-msg="${k}"]`]: msg, [`[data-lksend="${k}"]`]: btn });

  await p.get(`lkSend("${k}")`);
  assert.equal(p.asked("linkSend").length, 0, "an empty box sends nothing");

  // Sent: exactly the key and the trimmed text, the box emptied at once and left open, the chat asked for again.
  let go; p.answers.linkSend = () => new Promise((r) => { go = r; });
  p.get(`lkDraft("${k}").text = "  hello <there>  "`);
  const pages = p.asked("linkPage").length, sent = p.get(`lkSend("${k}")`);
  assert.deepEqual(p.asked("linkSend").at(-1), ["linkSend", k, "hello <there>"]);
  assert.deepEqual([ta.readOnly, ta.value, p.get(`lkDraft("${k}").text`)], [false, "", ""], "the box empties at once and stays open");
  assert.deepEqual(p.val(`sentPending["${k}"].map((e) => e.text)`), ["hello <there>"], "his bubble is up before that Mac answers");
  assert.deepEqual(p.did("renderLog").at(-1), ["renderLog", k, { forceBottom: true }]);
  assert.match(btn.outerHTML, /class="send is-wait" data-lksend="a@Laptop" data-act="wait" aria-label="Sending" aria-busy="true" title="Sending to Laptop" disabled><span class="spin"/);
  await p.get(`lkSend("${k}")`);
  assert.equal(p.asked("linkSend").length, 1, "a second press while it goes sends nothing");
  btn.dataset.act = "wait"; go({ ok: true }); await sent;
  assert.deepEqual([p.get(`lkDraft("${k}").text`), ta.value, ta.readOnly, msg.innerHTML], ["", "", false, ""]);
  assert.match(btn.outerHTML, /class="send" data-lksend="a@Laptop" data-act="send"[^>]* disabled>/, "Send again, off while the box is empty");
  btn.dataset.act = "send";
  assert.equal(p.asked("linkPage").length, pages + 1, "the chat's newest page is read at once");
  assert.equal(p.val(`sentPending["${k}"].length`), 1, "the bubble stays until that Mac's transcript holds it (chat.js)");
  const chase = p.timers.filter((t) => /lkChase/.test(String(t.fn)));
  assert.deepEqual(chase.map((t) => t.ms), [400], "one more read is set, and each sets the next: 400, 1000, 2000 ms");
  p.get(`sentPending["${k}"] = []`);

  // Files: what goes is the words, a blank line, then each file's path on the Mac that owns the chat, one a line.
  p.answers.linkSend = { ok: true };
  p.get(`Object.assign(lkDraft("${k}"), { text: " see these ", files: [{ name: "a.png", path: "/there/a.png" }, { name: "b c.pdf", path: '"/there/b c.pdf"' }] })`);
  assert.match(p.get(`lkFoot("${k}")`), /data-thumbs="a@Laptop"><att 0 a\.png><att 1 b c\.pdf><\/div>/, "each file has its chip");
  await p.get(`lkSend("${k}")`);
  assert.deepEqual(p.asked("linkSend").at(-1), ["linkSend", k, 'see these\n\n/there/a.png\n"/there/b c.pdf"']);
  assert.deepEqual(p.val(`[lkDraft("${k}").text, lkDraft("${k}").files]`), ["", []]);
  // A file and no words: the paths alone.
  p.get(`lkDraft("${k}").files = [{ name: "a.png", path: "/there/a.png" }]`);
  await p.get(`lkSend("${k}")`);
  assert.deepEqual(p.asked("linkSend").at(-1), ["linkSend", k, "/there/a.png"]);
  p.get(`sentPending["${k}"] = []`);

  // A file still on its way to that Mac: Send waits (it spins, nothing goes), and goes once the file is there.
  { p.get(`Object.assign(lkDraft("${k}"), { text: "with it", files: [{ name: "big.mov", path: "", uploading: true }] })`);
    const n = p.asked("linkSend").length;
    btn.dataset.act = "send"; delete btn.outerHTML;
    p.listeners.click({ target: { closest: (s) => (s === "[data-lksend]" ? { dataset: { lksend: k } } : null) } });
    await settle();
    assert.deepEqual(p.did("sendDraft").at(-1), ["sendDraft", k], "the Send button takes the composer's own road, as Return does");
    assert.equal(p.asked("linkSend").length, n, "nothing goes while a file is still uploading");
    assert.equal(focused, 1, "and the caret is back in the box");
    assert.match(btn.outerHTML, /class="send is-wait"[^>]*title="Sends as soon as your file is added" disabled><span class="spin"/);
    await p.get(`lkSend("${k}")`);
    assert.equal(p.asked("linkSend").length, n, "nor by the link's own send");
    p.get(`const f = lkDraft("${k}").files[0]; f.path = "/there/big.mov"; delete f.uploading; sendDraft("${k}")`);
    await settle();
    assert.deepEqual(p.asked("linkSend").at(-1), ["linkSend", k, "with it\n\n/there/big.mov"]);
    p.get(`sentPending["${k}"] = []`); btn.dataset.act = "send"; }

  // Typed and attached while one goes out and it is refused: the refused words and files come back ahead of the new ones.
  { let stop; p.answers.linkSend = () => new Promise((r) => { stop = r; });
    p.get(`Object.assign(lkDraft("${k}"), { text: "first", files: [{ name: "a.png", path: "/there/a.png" }] })`); const going = p.get(`lkSend("${k}")`);
    p.get(`Object.assign(lkDraft("${k}"), { text: "second", files: [{ name: "z.png", path: "/there/z.png" }] })`);
    stop({ ok: false, error: "busy." }); await going;
    assert.equal(p.get(`lkDraft("${k}").text`), "first\n\nsecond");
    assert.deepEqual(p.val(`lkDraft("${k}").files.map((f) => f.path)`), ["/there/a.png", "/there/z.png"], "the files are back in the box, his first");
    assert.equal(msg.innerHTML, "Not sent: busy.");
    assert.deepEqual(p.val(`sentPending["${k}"]`), [], "the bubble comes down");
    p.get(`lkDraft("${k}").files = []`); }

  // Refused, offline, unsure, no answer: the text stays, the reason shows, nothing goes again by itself.
  const tryIt = async (answer) => {
    p.answers.linkSend = answer; p.get(`lkDraft("${k}").text = "again"`);
    const n = p.asked("linkSend").length; await p.get(`lkSend("${k}")`);
    assert.equal(p.asked("linkSend").length, n + 1);
    assert.deepEqual([p.get(`lkDraft("${k}").text`), ta.value, ta.readOnly], ["again", "again", false]);
    assert.deepEqual(p.val(`sentPending["${k}"]`), [], "no bubble is left for a message that did not go");
    return msg.innerHTML;
  };
  assert.equal(await tryIt({ ok: false, error: "Waiting on your answer to a prompt." }), "Not sent: Waiting on your answer to a prompt.");
  assert.equal(await tryIt({ ok: false, away: true, error: L.sendOffline("Laptop") }), "Not sent: Laptop is offline. Your message is still here.");
  assert.equal(await tryIt({ ok: false, unsure: true, error: L.sendUnsure("Laptop") }), L.sendUnsure("Laptop"), "it may have gone: never \"Not sent\"");
  assert.match(await tryIt({ ok: false, offline: true, error: "Can't reach your Mac." }), /^No answer, so this may not have been sent\./, "the phone lost its own Mac as it went: it may have gone");
  assert.match(await tryIt(() => Promise.reject(new Error("x"))), /^No answer, so this may not have been sent\./);
  assert.equal(p.timers.some((t) => /linkSend/.test(String(t.fn))), false, "no timer ever sends");

  // A Mac on the older link takes no message: the "View only" line, and a send is never tried.
  p.ctx.crAddonSnap = { ...p.ctx.crAddonSnap, link: { me: "Desk", peers: p.ctx.crAddonSnap.link.peers.map((x) => (x.name === "Laptop" ? { ...x, update: true } : x)) } };
  assert.equal(p.get(`lkFoot("${k}")`), '<div class="lk-slot" data-lkfoot="a@Laptop" data-lkmode="foot"><div class="lk-foot">View only · Laptop</div></div>');
  const n = p.asked("linkSend").length; await p.get(`lkSend("${k}")`);
  assert.equal(p.asked("linkSend").length, n);
  const slot = { dataset: { lkmode: "box" }, innerHTML: "" }; p.nodes[`[data-lkfoot="${k}"]`] = slot;
  p.get(`lkDrawFoot("${k}")`);
  assert.deepEqual([slot.dataset.lkmode, slot.innerHTML], ["foot", '<div class="lk-foot">View only · Laptop</div>'], "the box gives way to the line on the next push");

  // The phone: one row; Return, paste, drop and the + are the composer's own listeners on data-ta, none of this file's.
  const ph = viewPage({ phone: true });
  await ph.get('lkPick("Laptop", "a@Laptop")');
  await settle();
  assert.match(ph.get(`lkFoot("${k}")`), /<textarea data-ta="a@Laptop" data-lkta="a@Laptop" placeholder="Message Alpha" rows="1">/);
  const read = (...rel) => fs.readFileSync(path.join(__dirname, "..", "..", "..", ...rel), "utf8");
  const src = read("addons", "link", "renderer.js"), comp = read("renderer", "compose.js");
  assert.doesNotMatch(src, /addEventListener\("(keydown|input|paste|drop)"|lkDrafts|data-lkmsg/, "no typing listener and no draft store of its own");
  assert.match(src, /const b = e\.target\.closest && e\.target\.closest\("\[data-lksend\]"\); if \(b\) \{ sendDraft\(b\.dataset\.lksend\);/);
  assert.match(read("phone", "phone.js"), /if \(e\.key === "Enter" && !e\.isComposing && e\.target\.matches\?\.\("textarea\[data-ta\]"\)\) e\.stopPropagation\(\);/, "the phone's Return is a new line in any data-ta box");
  assert.match(read("phone", "viewport.js"), /const KEEP = "\[data-send\], \[data-lksend\],/, "a tap on its Send keeps the keyboard");
  // compose.js: what a linked key changes there. The send, the files, Mode and Model each go over the link.
  assert.match(comp, /if \(linked\) \{ if \(typeof lkSend === "function"\) lkSend\(k\); return; \}/, "after the wait for a file: the link's send, never held");
  assert.match(comp, /if \(!linked && !d\.files\.length && \/\^\\s\*\\\/mcp\\s\*\$\/i\.test\(d\.text\)\)/, "/mcp is this Mac's sheet: a linked chat sends the words");
  assert.match(comp, /if \(isLinked\(k\)\) \{ if \(typeof lkDrawBox === "function"\) lkDrawBox\(k\); return; \}/, "drawSend never draws Stop in a linked chat");
  assert.match(comp, /sayPickError\(k\);\n  const ctx = [^\n]*ctxSlotHtml\(k\);\n  if \(ctx && ctx\.innerHTML !== html\) ctx\.innerHTML = html;\n  if \(isLinked\(k\)\) return;/, "no held send, lock note or suggestion for a linked key; its ring is drawn");
  assert.match(comp, /const ctxSlotHtml = \(k\) => ctxButton\(k\);/, "a linked chat's ring is the compact button too (2026-12-16)");
  const cmp = read("renderer", "compact.js");
  assert.match(cmp, /if \(linked\) linkRing\(k, b\.hasAttribute\("data-cc-clear"\) \? "clear" : "compact"\);/, "a linked confirm goes to the owning Mac");
  assert.match(cmp, /ready = why \|\| linked \? null : readyNow\(k\)/, "no shortcut for a linked agent: its own Mac checks again");
  assert.match(cmp, /const r = await ringSend\(k, word, \(\) => linkAsk\(k, \(\) => window\.cr\.linkRing\(k, word\),/);
  assert.match(comp, /const takesFiles = \(k\) => !isLinked\(k\) \|\| \(typeof lkTakes === "function" && lkTakes\(\)\);/);
  assert.match(comp, /e\.dataTransfer\?\.files\?\.length && takesFiles\(pane\.dataset\.pane\)/, "a dropped file attaches unless the chat is view only");
  assert.match(comp, /e\.dataTransfer\?\.types\?\.includes\("Files"\) && takesFiles\(pane\.dataset\.pane\)/);
  assert.match(comp, /if \(isLinked\(k\)\) \{ if \(!\(await carryFile\(k, entry, r\.path\)\)\) continue; \}/, "a pasted or dropped file goes on to that Mac");
  assert.match(comp, /const r = await linkAsk\(k, \(\) => window\.cr\.linkAttach\(k, localPath\),/);
  assert.match(comp, /isLinked\(k\) \? linkAsk\(k, \(\) => window\.cr\.linkSetMode\(k, want\), "the mode may not have changed"\) : window\.cr\.setMode\(k, want\)/);
  assert.match(comp, /isLinked\(k\) \? linkAsk\(k, \(\) => window\.cr\.linkSetModel\(k, alias\), "the model may not have changed"\) : window\.cr\.setModel\(k, alias\)/);
  assert.match(comp, /const canSwitchModel = \(k\) => \(isLinked\(k\) \? !!\(typeof lkData !== "undefined" && lkData && lkData\.modelSwitch\) : modelSwitch\);/, "that Mac says whether it can switch, never this one");
  const picker = read("renderer", "picker.js");
  assert.match(picker, /isLinked\(k\) \? window\.cr\.linkCommands\(k\) : window\.cr\.commands\(k\)/, "the commands listed are the owning Mac's");
  assert.match(picker, /const plusLane = \(k\) => \(typeof isLinked === "function" && isLinked\(k\) \? null :/, "no Notes row: a note's send is this Mac's own");
  assert.match(read("renderer", "shots.js"), /if \(await carryFile\(key, entry, r\.path\)\) \{ syncComposer\(key\); sendIfAdded\(key\); return true; \}/, "a screenshot goes on to that Mac too");
});

test("a linked agent's card: the core's own card in a slot above the box, drawn again on every push, and none beside the View only line", async () => {
  const p = viewPage();
  await p.get('lkPick("Laptop", "a@Laptop")');
  await settle();
  const k = "a@Laptop";
  p.get('const askDrawn = {}; function askHtml(k) { rec("askHtml", k); return "<card " + esc(k) + ">"; } function drawAsk(k) { rec("drawAsk", k); }');
  const foot = p.get(`lkFoot("${k}")`);
  assert.match(foot, /^<div class="lk-slot" data-lkfoot="a@Laptop" data-lkmode="box"><div class="ask-slot" data-ask="a@Laptop"><card a@Laptop><\/div><div class="composer lk-comp">/, "the card's slot comes before the box, as this Mac's own chat has it");
  assert.equal((foot.match(/class="ask-slot"/g) || []).length, 1);

  // A push that changed nothing about the link: the slot stays as it is, and the card is still asked to follow the record.
  const slot = { dataset: { lkmode: "box" }, innerHTML: "kept" }; p.nodes[`[data-lkfoot="${k}"]`] = slot;
  p.get(`askDrawn["${k}"] = "sig"`);
  p.get(`lkDrawFoot("${k}")`); p.get(`lkDrawFoot("${k}")`);
  assert.equal(slot.innerHTML, "kept");
  assert.equal(p.get(`askDrawn["${k}"]`), "sig");
  assert.deepEqual(p.did("drawAsk"), [["drawAsk", k], ["drawAsk", k]], "every push");

  // That Mac moves to another version of the link: the line takes the box's place, with no card slot, and what was drawn is forgotten.
  const peers = p.ctx.crAddonSnap.link.peers;
  p.ctx.crAddonSnap = { ...p.ctx.crAddonSnap, link: { me: "Desk", peers: peers.map((x) => ({ ...x, update: true })) } };
  assert.doesNotMatch(p.get(`lkFoot("${k}")`), /ask-slot|<card/, "View only: no card");
  p.get(`lkDrawFoot("${k}")`);
  assert.deepEqual([slot.dataset.lkmode, slot.innerHTML], ["foot", '<div class="lk-foot">View only · Laptop</div>']);
  assert.equal(p.get(`askDrawn["${k}"]`), undefined);

  // Back on this version: the box and the slot return, the card drawn new.
  p.ctx.crAddonSnap = { ...p.ctx.crAddonSnap, link: { me: "Desk", peers } };
  p.get(`askDrawn["${k}"] = "old"`);
  p.get(`lkDrawFoot("${k}")`);
  assert.equal(slot.dataset.lkmode, "box");
  assert.match(slot.innerHTML, /^<div class="ask-slot" data-ask="a@Laptop"><card a@Laptop><\/div><div class="composer lk-comp">/);
  assert.equal(p.get(`askDrawn["${k}"]`), undefined);
  assert.equal(p.did("drawAsk").length, 4);

  // The card's click and its Terminal button: card.js sends a linked card over the link and offers no Terminal for it.
  const card = fs.readFileSync(path.join(__dirname, "..", "..", "..", "renderer", "card.js"), "utf8");
  assert.match(card, /r = await \(typeof isLinked === "function" && isLinked\(k\) \? window\.cr\.linkAnswer\(k, d\.fp, answer\) : window\.cr\.answer\(k, d\.fp, answer\)\);/);
  assert.match(card, /const termButton = \(k\) => \(!window\.CR_PHONE && window\.cr && window\.cr\.laneOpen && !\(typeof isLinked === "function" && isLinked\(k\)\) \?/);
});

test("a linked chat in the page: the link's foot where the composer would be, its read mark sent over the link, and its mute sent over the link; its layout is never saved", () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, "..", "..", "..", rel), "utf8");
  const app = read("renderer/app.js"), chat = read("renderer/chat.js");
  assert.match(app, /const isLinked = \(k\) => !!linkView && typeof k === "string" && k\.length > linkView\.length \+ 1 && k\.endsWith\("@" \+ linkView\);/);
  assert.match(app, /\$\{isLinked\(k\) \? `<div class="runp-slot" data-runp="\$\{esc\(k\)\}">\$\{runPanelHtml\(k\)\}<\/div>\$\{typeof lkFoot === "function" \? lkFoot\(k\) : ""\}` : `<div class="runp-slot"[^]*?\$\{composerHtml\(k\)\}`\}\n  <\/section>`;/, "a linked chat keeps the run slot, then the link's foot where the other slots and the composer would be");
  assert.match(app, /if \(isLinked\(k\)\) \{ if \(typeof lkDrawFoot === "function"\) lkDrawFoot\(k\); \}[^\n]*\n\s*else \{\n\s*refreshComposerLabels\(k\);\n\s*drawAsk\(k\);\n\s*drawConn\(k\);[^\n]*\n\s*drawStart\(k\);[^\n]*\n\s*drawBgt\(k\);[^\n]*\n\s*\}/);
  assert.match(app, /function saveLayout\(\) \{\n  if \(linkView\) return;/);
  assert.match(app, /function focus\(k\) \{\n  focusedId = k;\n  if \(isLinked\(k\)\) \{ window\.cr\.focus\(null\); if \(typeof lkMark === "function"\) lkMark\(k, "read"\); return; \}/);
  assert.match(app, /async function loadItems\(k\) \{\n  if \(isLinked\(k\)\) \{ if \(typeof lkNewest === "function"\) lkNewest\(k\); return; \}/);
  assert.match(app, /function toggleMute\(k\) \{ if \(isLinked\(k\)\) \{ if \(typeof lkMute === "function"\) lkMute\(k\); return; \}/, "a linked agent's mute goes to the Mac that owns it, never into this Mac's store");
  assert.match(app, /<span class="side">\$\{isLinked\(a\.key\) \? \(typeof lkBcMark === "function" \? lkBcMark\(a\.key\) : ""\) : bcMarkHtml\(a\.key\)\}\$\{rowModeHtml\(a\.key\)\}\$\{ctxHtml\(r\.ctx, true\)\}<span class="mute" role="button" tabindex="0" data-mute=/, "a linked row has the bell and its mode mark too, and no broadcast mark");
  assert.match(app, /\(linkView \? \(typeof lkRobotsHtml === "function" \? lkRobotsHtml\(\) : ""\) : typeof robotsRailHtml === "function" \? robotsRailHtml\(\) : ""\)/, "a linked Mac in view: its robots, never this Mac's");
  assert.match(read("renderer/compose.js"), /isLinked\(k\) \? linkAsk\(k, \(\) => window\.cr\.linkSetMode\(k, want\)/, "the row's mode mark on a linked row switches over the link");
  assert.match(app, /\$\{isLinked\(k\) \? \(typeof lkMark === "function" \? lkMarkItems\(k\) : ""\) : `<hr>\n\s*\$\{S\.canMarkUnread/, "a linked row's menu: Open, Open in split, Close split, then the link's two marks");
  assert.match(app, /function openHere\(k\) \{[^\n]*\n  if \(notInView\(k\)\) \{ lkPick\(null, k\); return; \}/);
  assert.match(app, /function openSplit\(k[^)]*\) \{[^\n]*\n  if \(notInView\(k\)\) \{ lkPick\(null, k\); return; \}/);
  assert.match(app, /\n  chats\.forEach\(loadRuns\);/, "a linked chat loads its runs too, from the Mac that owns it");
  assert.match(app, /if \(typeof lkApply === "function"\) lkApply\(\);[^\n]*\n\}\n/, "takeState's last step");
  assert.match(app, /if \(typeof lkAfterState === "function"\) lkAfterState\(\);/);
  assert.match(app, /if \(typeof lkRailDraw === "function"\) lkRailDraw\(\);/);
  assert.match(chat, /\(isLinked\(k\) \? typeof lkSwitches === "function" && lkSwitches\(\) : typeof acctView === "object" && acctView && acctView\.switches\) \|\| \[\]/, "never this Mac's switches in a linked chat");
  assert.match(chat, /r = await \(isLinked\(k\) \? lkOlder\(k\) : window\.cr\.olderHistory\(k\)\);/);
  // This file asks a linked Mac for three reads, the one send and the one read mark; the box's files, commands, Mode
  // and Model are asked by compose.js and picker.js (pinned in the box test above).
  const page = fs.readFileSync(path.join(__dirname, "..", "renderer.js"), "utf8");
  const piece = page.slice(page.indexOf("Stage 2 piece C"));
  assert.deepEqual([...new Set([...piece.matchAll(/window\.cr\.(\w+)/g)].map((m) => m[1]))].sort(), ["focus", "linkMark", "linkPage", "linkSend", "linkSnapshot", "linkUpdate", "linkUpdateAll"]);
});

// ---------- Stage 2 piece D: the phone ----------

test("the phone: one screen, so a view keeps no open chats, and a chat that closed under the user returns to the list", async () => {
  const p = viewPage({ phone: true });
  await p.get('lkPick("Laptop")');
  assert.equal(p.get("linkView"), "Laptop");
  assert.deepEqual(p.val("roster.map((a) => a.key)"), ["a@Laptop", "b@Laptop"], "that Mac's rows stand in on the phone too");
  assert.deepEqual(p.did("goAgents"), [], "picked from the list: the list stays");
  p.get('openHere("a@Laptop")'); p.get('PV.view = "chat"');
  await settle();
  assert.deepEqual(p.val('items["a@Laptop"]'), [{ seq: 2 }, { seq: 3 }], "its chat opens on the newest page, over the link");

  // One of This Mac's chats is asked for (a find result, an alert): This Mac comes back and the linked chat is gone.
  await p.get('lkPick(null, "x")');
  assert.equal(p.get("linkView"), null);
  assert.equal(p.did("goAgents").length, 1, "the list first");
  assert.deepEqual(p.did("openHere").at(-1), ["openHere", "x"], "then the chat asked for");
  p.get("panes = []; focusedId = null"); p.get('PV.view = "agents"');
  await p.get('lkPick("Laptop")');
  assert.deepEqual(p.val("panes"), [], "back on Laptop: no chat is put back (the Mac's window keeps them, the phone does not)");

  // Its agent leaves that Mac while the chat shows.
  p.get('openHere("a@Laptop")'); p.get('PV.view = "chat"');
  await settle();
  p.answers.there = { ...p.answers.there, roster: [{ key: "b", name: "Beta" }], agents: { b: { status: "needs", lastSeq: 0 } } };
  await p.get("lkAfterState()");
  assert.deepEqual(p.val("panes"), []);
  assert.equal(p.did("goAgents").length, 2, "the chat closed: back to the list");

  // The Mac is unlinked while its chat shows.
  p.answers.there = { ...p.answers.there, roster: [{ key: "a", name: "Alpha" }], agents: { a: { status: "read", lastSeq: 3 } } };
  await p.get("lkAfterState()");
  p.get('openHere("a@Laptop")'); p.get('PV.view = "chat"');
  p.ctx.crAddonSnap = { ...p.ctx.crAddonSnap, link: { me: "Desk", peers: [] } };
  await p.get("lkAfterState()");
  await settle();
  assert.equal(p.get("linkView"), null);
  assert.equal(p.did("goAgents").length, 3);

  // The Mac's window never takes that road.
  const m = viewPage();
  await m.get('lkPick("Laptop")');
  m.get('openHere("a@Laptop")'); m.get('PV.view = "chat"');
  await m.get("lkPick(null)");
  assert.deepEqual(m.did("goAgents"), []);
});

test("the phone: an older page of a linked chat is put in front and left for the phone's own pager to draw", async () => {
  const p = viewPage({ phone: true });
  await p.get('lkPick("Laptop")');
  p.get('openHere("a@Laptop")');
  await settle();
  assert.equal(p.get('lkHasOlder("a@Laptop")'), true);
  p.answers.linkPage = (key, before) => { assert.equal(before, 2); return { items: [{ seq: 1 }, { seq: 2 }], more: false }; };
  assert.deepEqual(p.plain(await p.get('lkOlder("a@Laptop", false)')), { more: false });
  assert.deepEqual(p.val('items["a@Laptop"]'), [{ seq: 1 }, { seq: 2 }, { seq: 3 }], "no item doubled");
  assert.deepEqual(p.did("loadOlder"), [], "drawn by paging.js once the scroll is still, not here");
  assert.equal(p.val('moreBlocks["a@Laptop"]'), undefined);
});

test("a linked chat on the phone: the link's foot holds the box; a linked row and chat carry no compact ring, mute, swipe or long-press, and read nothing as seen", () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, "..", "..", "..", rel), "utf8");
  const phone = read("phone/phone.js"), swipe = read("phone/swipe.js"), paging = read("phone/paging.js"), css = read("addons/link/link.css");
  // The row: its mode mark, no broadcast mark; the ring is a picture, never the compact button; the button reads Open.
  assert.match(phone, /<b>\$\{esc\(a\.name\)\}<\/b>\$\{muted\[k\] \? `<span class="ag-mu" role="img" aria-label="Muted">\$\{ICON\.bellOff\}<\/span>` : ""\}\$\{linked \? \(typeof lkBcMark === "function" \? lkBcMark\(k\) : ""\) : bcMarkHtml\(k\)\}\$\{rowModeHtml\(k\)\}/);
  assert.match(phone, /esc\(linked \? "Open" : needsCta\(k\)\)\}<\/span>` : linked \? pringHtml\(r\.ctx\) : rowRingHtml\(k\)\}`;/);
  // The list: none of this Mac's Inbox card or robots while away; the picker is drawn with it.
  assert.match(phone, /if \(box && linkView\) patchList\(box, \[\]\);\n  else if \(box\) patchList\(box, inboxPhoneCards\(\)\);/);
  assert.match(phone, /const bots = !linkView && typeof robotsShown === "function" \? robotsShown\(\) : \[\];/);
  assert.match(phone, /if \(linkView && typeof lkRobotRows === "function"\) list\.push\(\.\.\.lkRobotRows\(\)\);/, "the Mac in view's robots close the list");
  assert.match(phone, /patchList\(document\.getElementById\("rows"\), list\);\n  if \(typeof lkRailDraw === "function"\) lkRailDraw\(\);/);
  assert.match(phone, /if \(linkView && !roster\.length && typeof lkEmpty === "function"\) list\.push\(\{ id: "lk:none"/);
  // The chat: the header ends after the status line; one foot line where the slots and the composer would be.
  assert.match(phone, /\$\{ringBtn\(k\)\}\n\s*<button type="button" class="pmute"[^\n]*<\/button>\n\s*<\/header>/, "a linked chat's header: the compact ring (2026-12-16), the bell stays");
  assert.doesNotMatch(phone, /ringLook/);
  assert.match(phone, /\$\{linked \? `<div class="runp-slot" data-runp="\$\{esc\(k\)\}">\$\{runPanelHtml\(k\)\}<\/div>\$\{typeof lkFoot === "function" \? lkFoot\(k\) : ""\}` : `<div class="runp-slot"[^]*?\$\{composerHtml\(k\)\}`\}\n  <\/section>`;/);
  // Opening: This Mac's chat while away returns to This Mac; a linked one tells main no chat is in view and is marked read on the Mac that owns it.
  assert.match(phone, /openHere = function \(k, fromHistory = false\) \{\n  if \(notInView\(k\)\) \{ lkPick\(null, k\); return; \}/);
  assert.match(phone, /if \(isLinked\(k\)\) \{ window\.cr\.focus\(null\); if \(typeof lkMark === "function"\) lkMark\(k, "read"\); \}[^\n]*\n  else \{\n\s*window\.cr\.focus\(k\);[^\n]*\n\s*window\.cr\.markRead\(k\);\n  \}/);
  assert.match(phone, /if \(isLinked\(focusedId\)\) \{ if \(typeof lkMark === "function"\) lkMark\(focusedId, "read"\); return; \}\n  window\.cr\.markRead\(focusedId\);/);
  // The long-press menu on a linked row: the two marks only, sent over the link, never Restart. No swipe (Read, Unread, the row tray).
  assert.match(phone, /\(!linked && restartOffered\(k\) \? `<button data-m="restart">Restart agent<\/button>` : ""\);/);
  assert.match(phone, /if \(linked\) \{ if \(m === "snooze" \|\| m === "unread"\) lkMark\(k, m\); return; \}/);
  const appJs = read("renderer/app.js");
  assert.match(appJs, /if \(isLinked\(k\)\) \{ window\.cr\.focus\(null\); if \(typeof lkMark === "function"\) lkMark\(k, "read"\); return; \}/);
  assert.match(appJs, /if \(isLinked\(k\)\) \{ if \(m === "unread" \|\| m === "snooze"\) lkMark\(k, m\); return; \}/);
  // A row, a menu item and the picker are pressed, never selected: iOS reads only the prefixed property.
  assert.match(read("phone/phone.css"), /\.phone \[data-ag\], \.phone \[data-ag\] \*, \.phone \.menu button, \.phone \.menu button \*, \.phone \.lk-btn, \.phone \.lk-btn \* \{ -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; \}/);
  assert.doesNotMatch(read("phone/phone.css"), /body\.phone \{[^}]*-webkit-user-select/, "never on body: a box that takes text would stop taking it");
  assert.match(swipe, /if \(!row \|\| \(typeof isLinked === "function" && isLinked\(row\.dataset\.ag\)\) \|\|[^\n]*\{ g = null; return; \}/);
  // Older pages come over the link, never through this Mac's own transcript routes.
  assert.match(paging, /const hasOlder = \(k\) => \(isLinked\(k\) \? typeof lkHasOlder === "function" && lkHasOlder\(k\) : /);
  assert.match(paging, /if \(isLinked\(k\)\) await lkOlder\(k, false\);\n\s*else \{ const p = await window\.crOlder\(k\);/);
  // Settings › Macs stays the Mac's: its section asks lkReady, the picker and the view ask lkHas.
  const page = read("addons/link/renderer.js");
  assert.match(page, /const lkReady = \(\) => !window\.CR_PHONE && lkHas\(\);/);
  assert.equal((page.slice(0, page.indexOf("Stage 2 piece C")).match(/lkHas\(\)/g) || []).length, 1, "above the picker only lkReady's own line asks lkHas");
  assert.doesNotMatch(page.slice(page.indexOf("Stage 2 piece C")), /lkReady\(\)/);
  // A finger-sized picker; Broadcast is This Mac's.
  assert.match(css, /\.phone \.lk-btn \{ height: 44px;/);
  assert.match(css, /\.app\.lk-away \.pfab \{ visibility: hidden; \}/);
});

// ---------- Update a linked Mac from here (SPEC "Linked Switchboards" › Update a linked Mac) ----------

test("update, the words: versions compare as numbers; a row's line and button; Your other Macs; Update all", () => {
  const now = new Date(2026, 11, 12, 9, 0, 0).getTime();
  assert.deepEqual([D.olderThan("0.1.27", "0.1.28"), D.olderThan("0.1.9", "0.1.10"), D.olderThan("0.1.28", "0.1.28"), D.olderThan("0.2", "0.1.28"), D.olderThan("", "0.1.28"), D.olderThan("0.1.27-beta", "0.1.28"), D.olderThan("0.1.27", null)],
    [true, true, false, false, false, false, false]);
  const peer = (o) => ({ name: "Laptop", host: "laptop.example.ts.net", online: true, lastSeen: now, quiet: 0, update: false, gone: false, version: "0.1.28", upd: { state: "none", to: "", error: "" }, ...o });
  const up = (state, o = {}) => peer({ upd: { state, to: "0.1.28", error: "", ...o } });
  assert.equal(D.updateOf(peer(), "0.1.28"), null, "up to date: nothing to say");
  assert.deepEqual(D.updateOf(up("available"), "0.1.28"), { line: "Update available", button: true });
  assert.deepEqual(D.updateOf(up("ready"), "0.1.28"), { line: "Update available", button: true });
  assert.deepEqual(D.updateOf(peer({ version: "0.1.27" }), "0.1.28"), { line: "Update available", button: true }, "older than this Mac, before its own check found it");
  assert.deepEqual(D.updateOf(up("working"), "0.1.28"), { line: "Getting the update…", button: false });
  assert.deepEqual(D.updateOf(up("restarting"), "0.1.28"), { line: "Restarting…", button: false });
  assert.deepEqual(D.updateOf(up("failed", { error: "the download answered 403" }), "0.1.28"), { line: "Couldn't update: the download answered 403", button: true });
  assert.deepEqual(D.updateOf(up("failed"), "0.1.28"), { line: "Couldn't update.", button: true });
  for (const none of [null, up("available", {}) && { ...up("available"), online: false }, { ...up("available"), gone: true }, peer({ version: "0.1.27", upd: null })]) assert.equal(D.updateOf(none, "0.1.28"), null);
  assert.equal(D.peerLine(up("available"), now, "0.1.28"), "Online · Update available");
  assert.equal(D.peerLine(peer({ update: true, upd: { state: "available" } }), now, "0.1.28"), "Online · Update Switchboard on Laptop", "another protocol: its own line wins");
  assert.equal(D.pickerRows({ me: "Desk", version: "0.1.28", peers: [up("available")] }, null, now)[1].line, "Update available");
  assert.notEqual(D.sig({ version: "0.1.28", peers: [peer()] }, now), D.sig({ version: "0.1.28", peers: [up("available")] }, now));
  // Settings › Updates › Your other Macs: every linked Mac with its version number.
  const link = { me: "Desk", version: "0.1.28", all: null, peers: [up("available", {}) && { ...up("available"), version: "0.1.27" }, peer({ name: "Church" }), peer({ name: "Source", version: "0.1.28", upd: null }),
    peer({ name: "Old", version: "", upd: null }), peer({ name: "Away", online: false, lastSeen: null, version: "0.1.26" })] };
  assert.deepEqual(D.updRows(link, now), [{ name: "Laptop", version: "0.1.27", line: "Update available", button: true, tone: "due" }, { name: "Church", version: "0.1.28", line: "Up to date", button: false, tone: "ok" },
    { name: "Source", version: "0.1.28", line: "Up to date", button: false, tone: "ok" }, { name: "Old", version: "", line: "Update Switchboard at Old once", button: false, tone: "due" },
    { name: "Away", version: "0.1.26", line: "Offline", button: false, tone: "off" }]);
  // The newest release known, not this Mac's own version, is what a linked Mac is measured against (a report 2026-12-14:
  // a Mac on 0.1.43 read "Up to date" on a Mac that was itself on 0.1.43 and getting 0.1.46).
  assert.equal(D.newest({ version: "0.1.43", to: "0.1.46", peers: [] }), "0.1.46", "this Mac's own update target");
  assert.equal(D.newest({ version: "0.1.43", peers: [peer({ version: "0.1.45" }), peer({ version: "0.1.43", upd: { state: "available", to: "0.1.46", error: "" } })] }), "0.1.46", "a linked release copy's version or target");
  assert.equal(D.newest({ version: "0.1.43", peers: [peer({ version: "0.1.46", upd: null })] }), "0.1.43", "a copy run from source is never the measure");
  assert.equal(D.newest({ version: "0.1.43", peers: [peer({ version: "0.1.46", gone: true })] }), "0.1.43");
  assert.equal(D.newest(null), "");
  const stale = { me: "Laptop", version: "0.1.43", to: "0.1.46", all: null, peers: [peer({ name: "Desk", version: "0.1.46", upd: null }), peer({ name: "Church", version: "0.1.43" }), peer({ name: "Src", version: "0.1.44", upd: null })] };
  assert.deepEqual(D.updRows(stale, now), [{ name: "Desk", version: "0.1.46", line: "Up to date", button: false, tone: "ok" }, { name: "Church", version: "0.1.43", line: "Update available", button: true, tone: "due" },
    { name: "Src", version: "0.1.44", line: "Update it at that Mac", button: false, tone: "due" }]);
  assert.equal(D.pickerRows(stale, null, now)[2].line, "Update available");
  assert.deepEqual(D.updRows({ ...stale, peers: [up("working"), up("failed")] }, now).map((r) => r.tone), ["busy", "bad"]);
  assert.deepEqual(D.updRows(null, now), []);
  assert.deepEqual(D.updAll(link, now), { running: false, button: false, line: "" }, "one Mac behind: its own button is enough");
  const two = { ...link, peers: [link.peers[0], { ...link.peers[0], name: "Church" }] };
  assert.deepEqual(D.updAll(two, now), { running: false, button: true, line: "" });
  assert.deepEqual(D.updAll({ ...two, all: { at: "Laptop", left: 1, stopped: "" } }, now), { running: true, button: false, line: "Updating Laptop… 1 more after it." });
  assert.deepEqual(D.updAll({ ...two, all: { at: "Church", left: 0, stopped: "" } }, now), { running: true, button: false, line: "Updating Church…" });
  assert.deepEqual(D.updAll({ ...two, all: { at: "", left: 0, stopped: "Stopped: Laptop couldn't update." } }, now), { running: false, button: true, line: "Stopped: Laptop couldn't update." });
  // lib: the request carries nothing; a status is made new, never passed on as it came.
  assert.deepEqual([L.updateArgs([]), L.updateArgs(["0.1.28"]), L.updateArgs(null), L.updateArgs({})], [[], null, null, null]);
  assert.deepEqual(L.statusOf({ release: true, version: "0.1.27", state: "available", to: "0.1.28", error: "a\nb", extra: 1 }), { release: true, version: "0.1.27", state: "available", to: "0.1.28", error: "a b" });
  assert.deepEqual(L.statusOf({ release: "yes", version: "<b>", state: "exploded", to: 5 }), { release: false, version: "", state: "none", to: "", error: "" });
  assert.equal(L.statusOf(null), null);
  assert.equal(L.statusOf({ error: "x".repeat(500) }).error.length, 200);
  const row = L.peerRow({ name: "Laptop", host: "laptop.example.ts.net" }, { seenAt: 1000, upd: L.statusOf({ release: true, version: "0.1.27", state: "available", to: "0.1.28" }) }, 2000);
  assert.deepEqual([row.version, row.upd], ["0.1.27", { state: "available", to: "0.1.28", error: "" }]);
  const src = L.peerRow({ name: "Laptop", host: "laptop.example.ts.net" }, { seenAt: 1000, upd: L.statusOf({ release: false, version: "0.1.27" }) }, 2000);
  assert.deepEqual([src.version, src.upd], ["0.1.27", null], "not installed from a release: its version, no update state");
});

// A Mac's own update as its main hands it to the link: a status the test moves, and every ask counted.
function updater(status, answer = () => ({ ok: true, state: "getting", version: status.version })) {
  const u = { status, asked: 0, answer };
  u.deps = { update: async () => { u.asked++; return u.answer(); }, updateStatus: () => u.status };
  return u;
}
const viaLaptopKey = (keep) => (url, o = {}) => { const h = (o.headers || {}).Authorization; if (h) keep.key = h.slice(7); return served(() => IPS["laptop.example.ts.net"])(url, o); };

test("update over the link: the tap reaches that Mac's own update with no arguments; its status and version ride the row; both Macs log it", async (t) => {
  const desk = updater({ release: true, version: "0.1.27", state: "available", to: "0.1.28", error: "" }), keep = {};
  const { a, b } = await pair(t, {}, {}, { fetch: viaLaptopKey(keep), version: "0.1.28" }, desk.deps);
  assert.ok(await until(() => b.link.view()[0].upd), "the status is read with the snapshot");
  assert.deepEqual([b.link.view()[0].version, b.link.view()[0].upd], ["0.1.27", { state: "available", to: "0.1.28", error: "" }]);
  assert.equal(b.link.snapshotView().version, "0.1.28");
  assert.deepEqual(await b.link.sends.linkUpdate("desk"), { ok: true, state: "getting", version: "0.1.27" });
  assert.equal(desk.asked, 1);
  assert.ok(a.logs.includes("update asked by Laptop: started") && b.logs.includes("update to Desk: asked"), JSON.stringify([a.logs, b.logs]));
  // That Mac's status moving reaches the row with its next push, with no snapshot change at all.
  desk.status = { ...desk.status, state: "working" };
  a.link.changed(snap());
  assert.ok(await until(() => b.link.view()[0].upd.state === "working"));
  // Already current; a refusal in that Mac's words; an answer that is no answer.
  desk.answer = () => ({ ok: true, state: "current", version: "0.1.27" });
  assert.deepEqual(await b.link.update("Desk"), { ok: true, state: "current", version: "0.1.27" });
  assert.ok(a.logs.includes("update asked by Laptop: already current"));
  desk.answer = () => ({ ok: false, error: "Couldn't check for updates: offline." });
  assert.deepEqual(await b.link.update("Desk"), { ok: false, error: "Couldn't check for updates: offline." });
  assert.ok(a.logs.includes("update asked by Laptop: refused (Couldn't check for updates: offline.)") && b.logs.includes("update to Desk: refused"));
  desk.answer = () => ({ ok: true, state: "exploded" });
  assert.deepEqual(await b.link.update("Desk"), { ok: false, error: "no answer." });
  desk.answer = () => { throw new Error("boom"); };
  assert.deepEqual(await b.link.update("Desk"), { ok: false, error: "no answer." });
  // A copy that is not installed from a release never updates this way.
  desk.answer = () => ({ ok: false, release: false });
  assert.deepEqual(await b.link.update("Desk"), { ok: false, error: "Desk isn't updated from a release. Update it there." });
  // The request names nothing: any argument is refused before that Mac's update is asked.
  const asked = desk.asked;
  for (const args of [["0.1.28"], [{ url: "https://example.com/x.dmg" }], "x", null]) {
    assert.equal((await req(a.url + "/link/call/update", { key: keep.key, body: { args } })).status, 400, JSON.stringify(args));
    assert.equal((await req(a.url + "/link/call/updateStatus", { key: keep.key, body: { args } })).status, 400);
  }
  assert.equal((await req(a.url + "/link/call/update", { key: L.newKey(), body: { args: [] } })).status, 401);
  assert.equal((await req(a.url + "/link/call/update", { key: keep.key, body: { args: [] }, from: IPS["church.example.ts.net"] })).status, 403, "a right key from another address updates nothing");
  assert.equal(desk.asked, asked);
  assert.deepEqual((await req(a.url + "/link/call/updateStatus", { key: keep.key, body: { args: [] } })).json.result, { release: true, version: "0.1.27", state: "working", to: "0.1.28", error: "" });
  assert.deepEqual(await b.link.sends.linkUpdate("Church"), { ok: false, error: "That Mac isn't linked." });
  assert.deepEqual(await b.link.sends.linkUpdate("<b>"), { ok: false, error: "That Mac isn't linked." });
  assert.ok(!JSON.stringify([a.logs, b.logs, b.link.snapshotView()]).includes(keep.key), "no log or view carries the key");
});

test("update over the link: a status read refused for its address is no old Mac; it is asked again with the next refresh", async (t) => {
  const desk = updater({ release: true, version: "0.1.28", state: "available", to: "0.1.29", error: "" });
  let wrong = true, refused = 0;
  const f = (url, o) => { const st = /updateStatus$/.test(url); if (st && wrong) refused++; return served(() => (st && wrong ? "100.64.0.9" : IPS["laptop.example.ts.net"]))(url, o); };
  let cur = snap();
  const { a, b } = await pair(t, { snapshot: () => cur }, {}, { fetch: f, version: "0.1.28" }, desk.deps);
  assert.ok(await until(() => refused >= 1 && b.link.view()[0].online));
  assert.equal(b.link.view()[0].upd, null);
  wrong = false;
  cur = snap("needs"); a.link.changed(cur); // the same stream: nothing reopened
  assert.ok(await until(() => b.link.view()[0].upd), "asked again, and answered");
  assert.equal(b.link.view()[0].upd.state, "available");
});

test("update over the link: a Mac from before it answers 403 (updated there once, no status asked again); an offline Mac is never tried", async (t) => {
  let hits = 0;
  const counted = (url, o) => { if (/updateStatus$/.test(url)) hits++; return served(() => IPS["laptop.example.ts.net"])(url, o); };
  let cur = snap();
  const { a, b } = await pair(t, { snapshot: () => cur }, {}, { fetch: counted, version: "0.1.28" });
  assert.ok(await until(() => hits >= 1));
  assert.deepEqual(await b.link.update("Desk"), { ok: false, update: true, error: "Desk runs an older Switchboard. Update it at that Mac once." });
  assert.ok(b.logs.includes("update to Desk: refused"));
  const before = hits;
  cur = snap("needs"); a.link.changed(cur);
  assert.ok(await until(() => b.link.view()[0].quiet === 1));
  assert.equal(hits, before, "its 403 is remembered: the status is not asked with every refresh");
  assert.deepEqual([b.link.view()[0].version, b.link.view()[0].upd], ["", null]);
  assert.deepEqual(D.updRows(b.link.snapshotView(), Date.now()), [{ name: "Desk", version: "", line: "Update Switchboard at Desk once", button: false, tone: "due" }]);
  // Heard from, then quiet: no request is left waiting on a sleeping Mac.
  a.link.stop(); a.server.close(); a.server.closeAllConnections();
  assert.ok(await until(() => !b.link.view()[0].online));
  assert.deepEqual(await b.link.update("Desk"), { ok: false, away: true, error: "Not updated: Desk is offline." });
  assert.ok(b.logs.includes("update to Desk: offline"));
});

// Three Macs: Desk linked to Laptop and Church, each with its own update.
async function three(t, deskDeps = {}) {
  const ports = {};
  const lap = updater({ release: true, version: "0.1.27", state: "available", to: "0.1.28", error: "" });
  const church = updater({ release: true, version: "0.1.27", state: "available", to: "0.1.28", error: "" });
  const own = updater({ release: false, version: "0.1.28", state: "none", to: "", error: "" });
  const a = await mac(t, "Desk", "desk.example.ts.net", ports, {}, { version: "0.1.28", ...own.deps, ...deskDeps });
  const b = await mac(t, "Laptop", "laptop.example.ts.net", ports, {}, lap.deps);
  const c = await mac(t, "Church", "church.example.ts.net", ports, {}, church.deps);
  for (const m of [b, c]) assert.equal((await m.link.pairWith("desk.example.ts.net", a.link.openPairing().code)).ok, true);
  assert.ok(await until(() => a.link.view().length === 2 && a.link.view().every((r) => r.upd)));
  // That Mac restarting as the new version: its status moves, and its push tells the Macs linked to it.
  const lands = (m, u) => { u.status = { release: true, version: "0.1.28", state: "none", to: "", error: "" }; m.link.changed(); };
  return { a, b, c, lap, church, own, lands };
}

test("Update all: one Mac at a time, the next only once the one before is back on another version, this Mac last; a single Update is refused meanwhile", async (t) => {
  const { a, b, c, lap, church, own, lands } = await three(t);
  assert.deepEqual(a.link.snapshotView().all, null);
  assert.deepEqual(await a.link.sends.linkUpdateAll(), { ok: true });
  assert.deepEqual(a.link.updateAll(), { ok: true, already: true });
  assert.ok(await until(() => lap.asked === 1));
  assert.deepEqual(a.link.snapshotView().all, { at: "Laptop", left: 1, stopped: "" });
  assert.deepEqual(await a.link.sends.linkUpdate("Church"), { ok: false, error: "Update all is running. It updates one Mac at a time." });
  lap.status = { ...lap.status, state: "working" }; b.link.changed();
  assert.ok(await until(() => a.link.view()[0].upd.state === "working"));
  await wait(60);
  assert.deepEqual([church.asked, own.asked], [0, 0], "Laptop is still getting it: nobody else is asked");
  lands(b, lap);
  assert.ok(await until(() => church.asked === 1), "Laptop is back on 0.1.28: Church is next");
  assert.deepEqual(a.link.snapshotView().all, { at: "Church", left: 0, stopped: "" });
  assert.equal(own.asked, 0);
  lands(c, church);
  assert.ok(await until(() => own.asked === 1), "every linked Mac done: this Mac's own update, last");
  assert.equal(a.link.snapshotView().all, null);
  assert.deepEqual([lap.asked, church.asked], [1, 1]);
  assert.ok(a.logs.includes("update all: started, 2 Macs") && a.logs.includes("update all: every Mac done"), JSON.stringify(a.logs));
  assert.deepEqual(a.link.updateAll(), { ok: false, error: "No linked Mac has an update waiting." });
});

test("Update all: a Mac already current is passed over; the first that fails stops the run, and the rest are never asked", async (t) => {
  const { a, b, lap, church, own } = await three(t);
  lap.answer = () => ({ ok: true, state: "current", version: "0.1.27" });
  church.answer = () => ({ ok: false, error: "Couldn't check for updates: offline." });
  a.link.updateAll();
  assert.ok(await until(() => { const all = a.link.snapshotView().all; return all && all.stopped; }));
  assert.deepEqual(a.link.snapshotView().all, { at: "", left: 0, stopped: "Stopped: Couldn't check for updates: offline." });
  assert.deepEqual([lap.asked, church.asked, own.asked], [1, 1, 0]);
  assert.ok(a.logs.includes("update all: stopped (Stopped: Couldn't check for updates: offline.)"));
  // It started, then that Mac says it could not: stopped with its reason, Church never asked.
  lap.answer = () => ({ ok: true, state: "getting", version: "0.1.27" });
  a.link.updateAll();
  assert.ok(await until(() => lap.asked === 2));
  lap.status = { ...lap.status, state: "failed", error: "the checksum does not match" }; b.link.changed();
  assert.ok(await until(() => { const all = a.link.snapshotView().all; return all && all.stopped; }));
  assert.equal(a.link.snapshotView().all.stopped, "Stopped: Laptop couldn't update: the checksum does not match");
  assert.deepEqual([church.asked, own.asked], [1, 0]);
  // The stopped line ends with the next single tap.
  lap.answer = () => ({ ok: true, state: "current", version: "0.1.27" });
  assert.equal((await a.link.sends.linkUpdate("Laptop")).ok, true);
  assert.equal(a.link.snapshotView().all, null);
});

test("Update all: a Mac whose row still reads failed from its last try is asked, and the run waits for it instead of stopping on the old state", async (t) => {
  const { a, b, lap, church, lands } = await three(t);
  lap.status = { ...lap.status, state: "failed", error: "the checksum does not match" }; b.link.changed();
  assert.ok(await until(() => a.link.view().find((r) => r.name === "Laptop").upd.state === "failed"));
  // That Mac takes the tap and is getting it; no push follows, so only the tap's own answer can move the row here.
  lap.answer = () => { lap.status = { ...lap.status, state: "working", error: "" }; return { ok: true, state: "getting", version: "0.1.27" }; };
  a.link.updateAll();
  assert.ok(await until(() => lap.asked === 1));
  await wait(80);
  assert.deepEqual(a.link.snapshotView().all, { at: "Laptop", left: 1, stopped: "" }, "not stopped on the failure from before the tap");
  assert.deepEqual(a.link.view().find((r) => r.name === "Laptop").upd, { state: "working", to: "0.1.28", error: "" });
  assert.equal(church.asked, 0);
  lands(b, lap);
  assert.ok(await until(() => church.asked === 1), "Laptop is back on 0.1.28: Church is next");
});

test("update over the link: a tap refused for this Mac's address is said as that, never as an older Switchboard", async (t) => {
  const desk = updater({ release: true, version: "0.1.28", state: "available", to: "0.1.29", error: "" });
  const f = (url, o) => served(() => (/\/call\/update$/.test(url) ? "100.64.0.9" : IPS["laptop.example.ts.net"]))(url, o);
  const { b } = await pair(t, {}, {}, { fetch: f, version: "0.1.28" }, desk.deps);
  assert.ok(await until(() => b.link.view()[0].upd));
  assert.deepEqual(await b.link.update("Desk"), { ok: false, error: "Desk didn't take it: this Mac reached it from an address it doesn't know. Try again." });
  assert.equal(desk.asked, 0);
  assert.ok(b.logs.includes("update to Desk: refused (address)"), JSON.stringify(b.logs));
});

test("Update all: a Mac that is not back on a new version in 15 minutes stops the run", async (t) => {
  let skew = 0;
  const { a, lap, church, own } = await three(t, { now: () => Date.now() + skew });
  a.link.updateAll();
  assert.ok(await until(() => lap.asked === 1));
  skew = 14 * 60 * 1000; a.link.allStep();
  assert.equal(a.link.snapshotView().all.at, "Laptop", "still waiting");
  skew = 15 * 60 * 1000 + 1000; a.link.allStep();
  assert.deepEqual(a.link.snapshotView().all, { at: "", left: 0, stopped: "Stopped: Laptop didn't come back on the new version." });
  assert.deepEqual([church.asked, own.asked], [0, 0]);
});

test("update, the page: Devices shows Update beside Unlink only for a Mac with one to take; Settings › Updates lists every other Mac with its version", async () => {
  const now = Date.now();
  const peers = [{ name: "Laptop", online: true, lastSeen: now, version: "0.1.27", upd: { state: "available", to: "0.1.28", error: "" } }, { name: "Church", online: true, lastSeen: now, version: "0.1.28", upd: { state: "none", to: "", error: "" } }];
  const p = devicesPage({ link: { me: "Desk", version: "0.1.28", peers, all: null } });
  const html = p.sec.html();
  assert.match(html, /^<div class="sm-row sm-act">Laptop\|Online · Update available<button type="button" class="btn" data-lk-update="Laptop">Update<\/button><button type="button" class="btn" data-lk-unlink="Laptop">Unlink…<\/button><\/div><div class="sm-row sm-act">Church\|Online<button type="button" class="btn" data-lk-unlink="Church">Unlink…<\/button><\/div><row/);
  const updsHtml = () => vm.runInContext("lkUpdPageHtml()", p.ctx);
  const upds = updsHtml();
  assert.match(upds, /^<div class="lk-upds" data-lk-upds><div class="lk-uh">Your other Macs<\/div>/);
  assert.match(upds, /Laptop\|Update available<span class="lk-uv">Version 0\.1\.27<\/span><button type="button" class="btn" data-lk-update="Laptop">Update<\/button><\/div>/);
  assert.match(upds, /<i class="lk-ud lk-ud-due" aria-hidden="true"><\/i>Laptop\|Update available/);
  assert.match(upds, /Church\|Up to date<span class="lk-uv">Version 0\.1\.28<\/span><\/div>/);
  assert.doesNotMatch(upds, /data-lk-update-all/, "one Mac behind: no Update all");
  p.ctx.crAddonSnap.link = { me: "Desk", version: "0.1.28", peers: [peers[0], { ...peers[0], name: "Chur<ch" }], all: null };
  assert.match(updsHtml(), /data-lk-update="Chur&lt;ch">Update<\/button><\/div><div class="lk-uaw"><button type="button" class="btn" data-lk-update-all>Update all<\/button><\/div><\/div>$/);
  // While Update all runs: its line, no Update all button, every single Update off.
  p.ctx.crAddonSnap.link = { ...p.ctx.crAddonSnap.link, all: { at: "Laptop", left: 1, stopped: "" } };
  const running = updsHtml();
  assert.match(running, /<div class="up-line lk-ual" role="status">Updating Laptop… 1 more after it\.<\/div><\/div>$/);
  assert.equal((running.match(/data-lk-update="[^"]*" disabled>/g) || []).length, 2);
  p.ctx.crAddonSnap.link = { me: "Desk", version: "0.1.28", peers: [], all: null };
  assert.equal(updsHtml(), '<div class="lk-upds" data-lk-upds></div>', "no linked Mac: an empty block, nothing drawn");
  p.ctx.crAddonSnap.link = null;
  assert.equal(updsHtml(), "", "the add-on off: nothing joins the Updates page");
  // The tap is the user's own (a pointer's click), with no confirm; the page file asks nothing else of main.
  const page = fs.readFileSync(path.join(__dirname, "..", "renderer.js"), "utf8");
  assert.match(page, /if \(e\.detail < 1 \|\| !e\.target\.closest\) return;[^\n]*\n\s*const b = e\.target\.closest\("\[data-lk-update\]"\), a = e\.target\.closest\("\[data-lk-update-all\]"\);/);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "..", "..", "renderer", "update.js"), "utf8"), /\(typeof lkUpdPageHtml === "function" \? lkUpdPageHtml\(\) : ""\)/);
  assert.deepEqual(ROUTES.linkUpdate.args(["Laptop"]), ["Laptop"]);
  for (const bad of [[], ["Laptop", "0.1.28"], [5], ["x".repeat(41)]]) assert.equal(ROUTES.linkUpdate.args(bad), null, JSON.stringify(bad));
  assert.deepEqual([ROUTES.linkUpdateAll.args([]), ROUTES.linkUpdateAll.args(["Laptop"])], [[], null]);
  assert.ok(!ROUTES.linkUpdate.passive && !ROUTES.linkUpdateAll.passive && ROUTES.linkUpdate.channel === "cr:link-update" && ROUTES.linkUpdateAll.channel === "cr:link-update-all");
});

test("a linked Mac's change is read at once after a quiet spell, and at most once per refreshMs while it keeps changing", async () => {
  const { createLinkClient } = require("../client");
  let push, reads = 0, t = 1000;
  const body = new ReadableStream({ start(c) { push = (x) => c.enqueue(new TextEncoder().encode(x)); } });
  const fetch = async (url) => {
    if (url.endsWith("/link/events")) return { status: 200, body };
    if (url.endsWith("/link/call/snapshot")) { reads++; return { status: 200, json: async () => ({ ok: true, result: { roster: [], agents: {}, n: reads } }) }; }
    return { status: 403, json: async () => ({ ok: false, error: "no." }) };
  };
  const c = createLinkClient({ store: { peers: () => [{ name: "Desk", host: "desk.example", key: "k" }] }, me: () => ({ name: "Laptop", host: "laptop.example" }), fetch, now: () => t, refreshMs: 300, log: () => {} });
  c.start();
  try {
    await wait(40); assert.equal(reads, 1, "read whole when its stream opens");
    t += 5000; push("event: changed\ndata: {}\n\n");
    await wait(40); assert.equal(reads, 2, "the first change after a quiet spell is read at once");
    push("event: changed\ndata: {}\n\n");
    await wait(40); assert.equal(reads, 2, "the next waits out the pause");
    await wait(330); assert.equal(reads, 3);
  } finally { c.stop(); }
});

test("a change pushed inside statusMs still gets its status read, once the window is over (no second change needed)", async () => {
  const { createLinkClient } = require("../client");
  let push, reads = 0, status = 0;
  const body = new ReadableStream({ start(c) { push = (x) => c.enqueue(new TextEncoder().encode(x)); } });
  const fetch = async (url) => {
    if (url.endsWith("/link/events")) return { status: 200, body };
    if (url.endsWith("/link/call/snapshot")) { reads++; return { status: 200, json: async () => ({ ok: true, result: { roster: [], agents: {}, n: reads } }) }; }
    if (url.endsWith("/link/call/updateStatus")) { status++; return { status: 200, json: async () => ({ ok: true, result: { release: true, version: "0.1.33", state: status > 1 ? "none" : "working" } }) }; }
    return { status: 403, json: async () => ({ ok: false, error: "no." }) };
  };
  let drew = 0;
  const c = createLinkClient({ store: { peers: () => [{ name: "Desk", host: "desk.example", key: "k" }] }, me: () => ({ name: "Laptop", host: "laptop.example" }), fetch, onChange: () => { drew++; }, refreshMs: 10, statusMs: 400, log: () => {} });
  c.start();
  try {
    assert.ok(await until(() => status === 1));
    await wait(20); push("event: changed\ndata: {}\n\n"); // that Mac's update landed, 20 ms after its status was read
    assert.ok(await until(() => reads === 2));
    assert.equal(status, 1, "not read again inside statusMs");
    const before = drew;
    assert.ok(await until(() => status === 2, 1500), "read once the window is over");
    assert.ok(await until(() => c.view()[0].upd.state === "none" && drew > before), "and the moved status is drawn");
    await wait(60); assert.equal(reads, 2, "the owed status read reads no rows again");
  } finally { c.stop(); }
});

test("a linked Mac the user looks at is read once per fastMs while it changes, its update status once per statusMs", async () => {
  const { createLinkClient } = require("../client");
  let push, reads = 0, status = 0, t = 1000;
  const body = new ReadableStream({ start(c) { push = (x) => c.enqueue(new TextEncoder().encode(x)); } });
  const fetch = async (url) => {
    if (url.endsWith("/link/events")) return { status: 200, body };
    if (url.endsWith("/link/call/snapshot")) { reads++; return { status: 200, json: async () => ({ ok: true, result: { roster: [], agents: {}, n: reads } }) }; }
    if (url.endsWith("/link/call/updateStatus")) { status++; return { status: 200, json: async () => ({ ok: true, result: { release: true, version: "0.1.33", state: "current" } }) }; }
    return { status: 403, json: async () => ({ ok: false, error: "no." }) };
  };
  const c = createLinkClient({ store: { peers: () => [{ name: "Desk", host: "desk.example", key: "k" }] }, me: () => ({ name: "Laptop", host: "laptop.example" }), fetch, now: () => t, refreshMs: 5000, fastMs: 300, lookMs: 2000, log: () => {} });
  c.start();
  try {
    await wait(40); assert.equal(reads, 1); assert.equal(status, 1, "its status is read with the first read");
    c.looked("Nobody"); // a Mac that is not linked: nothing
    t += 400; push("event: changed\ndata: {}\n\n");
    await wait(40); assert.equal(reads, 1, "nobody looks: the long pause holds");
    c.looked("desk");
    await wait(40); assert.equal(reads, 2, "looked at: the read owed at the long pause is brought forward");
    assert.equal(status, 1, "the status is not read again inside statusMs");
    push("event: changed\ndata: {}\n\n");
    await wait(40); assert.equal(reads, 2, "the next waits out the short pause");
    t += 300; await wait(340); assert.equal(reads, 3);
    t += 3000; push("event: changed\ndata: {}\n\n");
    await wait(40); assert.equal(reads, 3, "not looked at for lookMs: the long pause again");
  } finally { c.stop(); }
});

// ---------- Run over the link: the user's Run of a block in a linked agent's chat (ruled 2026-12-12) ----------

const { registerRunActions } = require("../../../main/run-actions");
const { createLinkRuns } = require("../runs");

// The owning Mac's real run calls (run-actions.js) over a runner that starts nothing.
function ownRuns() {
  const started = [], replies = [], stops = [];
  const runner = {
    start: async (o) => { const run = { id: "r" + (started.length + 1), key: o.key, command: o.command, cwd: o.cwd, status: "running", startedAt: 1 }; started.push({ ...o, id: run.id }); return run; },
    list: async (key) => started.filter((s) => s.key === key).map((s) => ({ id: s.id, key: s.key, command: s.command, status: "running" })),
    output: async (id) => ({ id, key: started.find((s) => s.id === id).key, status: "running", text: "out of " + id }),
    get: () => ({}), stop: async (id) => { stops.push(id); return {}; }, reply: async (id, text, secret) => { replies.push([id, text, secret]); return {}; },
  };
  const { api, pending } = registerRunActions({ ipc: { handle() {} }, runner, fromApp: () => false, validKey: (k) => k === "A", cwdOf: () => "/work/a", nameOf: () => "Agent A", clipboard: {} });
  const runs = { prepare: api.peerRunPrepare, start: api.peerRunStart, cancel: api.runCancel, list: api.runs, output: api.runOutput, stop: api.runStop, reply: api.runReply };
  return { runs, api, pending, started, replies, stops };
}
const touchOk = (asked = []) => ({ can: () => true, prompt: async (reason) => { asked.push(reason); } });

test("lib: each run call takes exactly its own arguments", () => {
  assert.deepEqual(L.runArgs("runPrepare", ["A", "echo hi"]), ["A", "echo hi"]);
  assert.deepEqual(L.runArgs("runPrepare", ["A", ["cd x", "make"]]), ["A", ["cd x", "make"]]);
  for (const bad of [["A"], ["A", ""], ["A", "  "], ["A", "x", 1], ["A", ["one"]], ["A", ["a", ""]], ["A", Array(21).fill("x")], ["A", "x".repeat(L.RUN_MAX + 1)], [5, "x"], ["A", { c: "x" }]]) assert.equal(L.runArgs("runPrepare", bad), null, JSON.stringify(bad).slice(0, 60));
  assert.deepEqual(L.runArgs("runStart", ["tok"]), ["tok"]);
  for (const bad of [[], ["tok", "echo hi"], [""], [{}], "tok"]) assert.equal(L.runArgs("runStart", bad), null);
  assert.deepEqual(L.runArgs("runReply", ["r1", "y"]), ["r1", "y"]);
  assert.deepEqual(L.runArgs("runReply", ["r1", "pw", true]), ["r1", "pw", true]);
  for (const bad of [["r1"], ["r1", "y", false], ["r1", "y", "true"], ["r1", "x".repeat(201)], ["r1", ""]]) assert.equal(L.runArgs("runReply", bad), null);
  for (const name of ["runCancel", "runs", "runOutput", "runStop"]) { assert.deepEqual(L.runArgs(name, ["x"]), ["x"]); assert.equal(L.runArgs(name, ["x", "y"]), null); assert.equal(L.runArgs(name, []), null); }
  for (const name of ["runOpen", "laneOpen", "copy", "runSentFull", "phoneRunStart", "peerRunStart", "constructor", "toString"]) { assert.equal(L.isRun(name), false, name); assert.equal(L.runArgs(name, ["x"]), null, name); }
});

test("a run over the link: Touch ID on the asking Mac first, then the owning Mac's own run starts it, once, logged on both by size and hash", async (t) => {
  const own = ownRuns(), asked = [];
  const { a, b } = await pair(t, {}, {}, { touchId: touchOk(asked) }, { runs: own.runs, sessionOf: () => "sess-1" });
  const p = await b.link.sends.linkRunPrepare("A@Desk", "echo secret-words");
  assert.equal(p.ok, true);
  assert.deepEqual({ command: p.command, cwd: p.cwd, lane: p.lane, mac: p.mac }, { command: "echo secret-words", cwd: "/work/a", lane: "Agent A", mac: "Desk" });
  const [theirs] = [...own.pending.keys()];
  assert.notEqual(p.token, theirs, "the page never holds the owning Mac's token");
  assert.deepEqual(asked, [], "preparing asks nobody to confirm");
  assert.deepEqual(own.started, []);
  // The owning Mac's token opens neither of its other doors.
  assert.equal((await own.api.runStart(theirs)).ok, false);
  const p2 = await b.link.sends.linkRunPrepare("A@Desk", "echo secret-words");
  const r = await b.link.sends.linkRunStart(p2.token);
  assert.deepEqual(asked, ["run a command on Desk"]);
  assert.equal(r.ok, true);
  assert.equal(r.run.key, "A@Desk", "the run is drawn under the linked key");
  assert.equal(own.started.length, 1);
  assert.deepEqual({ key: own.started[0].key, command: own.started[0].command, cwd: own.started[0].cwd, hand: own.started[0].hand }, { key: "A", command: "echo secret-words", cwd: "/work/a", hand: true });
  // Spent: the same token starts nothing again, and the first (its owning token was used up by the other door's try) is gone too.
  assert.deepEqual(await b.link.sends.linkRunStart(p2.token), { ok: false, error: "That confirm expired. Press Run on the block again." });
  assert.equal((await b.link.sends.linkRunStart(p.token)).ok, false);
  assert.equal(own.started.length, 1);
  assert.ok(a.logs.some((l) => l.startsWith("run from Laptop: started, 17 bytes, sha256 ") && l.endsWith(", run r1, session sess-1, for A")), a.logs.join("\n"));
  assert.ok(b.logs.some((l) => l.startsWith("run on Desk: started, 17 bytes, sha256 ") && l.endsWith(", for A")));
  assert.ok(![...a.logs, ...b.logs].some((l) => /secret-words/.test(l)), "no log holds a word of a command");
  // Its list, its output, Stop and an answer, each through the owning Mac's own call.
  const list = await b.link.sends.linkRuns("A@Desk");
  assert.deepEqual(list.runs.map((x) => [x.id, x.key]), [["r1", "A@Desk"]]);
  assert.equal((await b.link.sends.linkRunOutput("A@Desk", "r1")).run.text, "out of r1");
  assert.equal((await b.link.sends.linkRunOutput("A@Desk", "r1")).run.key, "A@Desk");
  assert.equal((await b.link.sends.linkRunStop("A@Desk", "r1")).ok, true);
  assert.equal((await b.link.sends.linkRunReply("A@Desk", "r1", "hunter2", true)).ok, true);
  assert.deepEqual([own.stops, own.replies], [["r1"], [["r1", "hunter2", true]]]);
  assert.ok(a.logs.includes("run stop from Laptop: run r1") && a.logs.includes("run answer from Laptop: run r1"));
  assert.ok(!a.logs.some((l) => /hunter2/.test(l)));
  // Run all: a list of commands is one run.
  const all = await b.link.sends.linkRunPrepare("A@Desk", ["cd x", "make"]);
  assert.deepEqual(all.steps, ["cd x", "make"]);
  assert.equal((await b.link.sends.linkRunStart(all.token)).ok, true);
  assert.deepEqual(own.started[1].steps, ["cd x", "make"]);
  // Not a linked key, a Mac that is not linked, an agent that Mac does not have: nothing starts.
  for (const k of ["A", null, "A@"]) assert.deepEqual(await b.link.sends.linkRunPrepare(k, "ls"), { ok: false, error: "That can't be run over the link." });
  assert.deepEqual(await b.link.sends.linkRunPrepare("A@Church", "ls"), { ok: false, error: "That Mac isn't linked." });
  assert.deepEqual(await b.link.sends.linkRunPrepare("Z@Desk", "ls"), { ok: false, error: "Unknown agent." });
  assert.equal(own.started.length, 2);
});

test("a run over the link is never started without the confirm: no Touch ID refuses in words before anything is asked; a refused Touch ID gives the token back", async (t) => {
  const own = ownRuns();
  let touch = { can: () => false, prompt: async () => { throw new Error("must not be asked"); } };
  const { b } = await pair(t, {}, {}, { touchId: { can: () => touch.can(), prompt: (r) => touch.prompt(r) } }, { runs: own.runs });
  assert.deepEqual(await b.link.sends.linkRunPrepare("A@Desk", "ls"), { ok: false, error: "This Mac has no Touch ID to confirm with. Run it at Desk, or from your phone." });
  assert.equal(own.pending.size, 0, "the owning Mac was asked nothing");
  touch = { can: () => true, prompt: async () => { throw new Error("cancelled"); } };
  const p = await b.link.sends.linkRunPrepare("A@Desk", "ls");
  assert.equal(own.pending.size, 1);
  assert.deepEqual(await b.link.sends.linkRunStart(p.token), { ok: false, error: "Touch ID did not confirm this run, so nothing ran. Press Run on the block again." });
  assert.ok(await until(() => own.pending.size === 0), "the unused token is given back");
  assert.deepEqual(own.started, []);
  // Cancel gives it back too; the window's token never works at the phone's door.
  touch = touchOk();
  const c = await b.link.sends.linkRunPrepare("A@Desk", "ls");
  assert.deepEqual(await b.link.sends.linkRunCancel(c.token), { ok: true });
  assert.ok(await until(() => own.pending.size === 0));
  assert.equal((await b.link.sends.linkRunStart(c.token)).ok, false);
  const d = await b.link.sends.linkRunPrepare("A@Desk", "ls");
  assert.deepEqual(await b.link.sends.phoneLinkRunStart(d.token, { id: "x" }), { ok: false, error: "That confirm expired. Press Run on the block again." });
  assert.deepEqual(own.started, []);
});

test("the phone's run over the link: Face ID bound to this side's token, or nothing starts", async (t) => {
  const own = ownRuns(), verified = [];
  let on = true;
  const auth = { runOptions: async (token) => ({ challenge: "for-" + token }), runVerify: async (token, a) => { verified.push(token); return a.good === true; } };
  const { b } = await pair(t, {}, {}, { phoneAuth: () => (on ? auth : null) }, { runs: own.runs });
  const p = await b.link.sends.phoneLinkRunPrepare("A@Desk", "ls");
  assert.equal(p.ok, true);
  assert.deepEqual(p.webauthn, { challenge: "for-" + p.token });
  assert.deepEqual(await b.link.sends.phoneLinkRunStart(p.token, { good: false }), { ok: false, error: "Face ID did not confirm this run, so nothing ran. Press Run on the block again." });
  assert.deepEqual(own.started, []);
  assert.deepEqual(await b.link.sends.phoneLinkRunStart(p.token, { good: true }), { ok: false, error: "That confirm expired. Press Run on the block again." }, "a token is spent on its first try");
  const q = await b.link.sends.phoneLinkRunPrepare("A@Desk", "ls");
  for (const bad of [null, undefined, "yes"]) assert.equal((await b.link.sends.phoneLinkRunStart((await b.link.sends.phoneLinkRunPrepare("A@Desk", "ls")).token, bad)).ok, false);
  // The phone's token never works at the window's door (no Touch ID is even asked).
  assert.deepEqual(await b.link.sends.linkRunStart(q.token), { ok: false, error: "That confirm expired. Press Run on the block again." });
  const ok = await b.link.sends.phoneLinkRunPrepare("A@Desk", "ls");
  const r = await b.link.sends.phoneLinkRunStart(ok.token, { good: true });
  assert.equal(r.ok, true);
  assert.equal(r.run.key, "A@Desk");
  assert.equal(verified.at(-1), ok.token);
  assert.equal(own.started.length, 1);
  on = false;
  assert.deepEqual(await b.link.sends.phoneLinkRunPrepare("A@Desk", "ls"), { ok: false, error: "Phone access is off." });
});

test("the door's run: exact arguments only; a start needs a token this Mac's prepare made for that Mac; a Mac handed no runs takes none", async (t) => {
  const own = ownRuns();
  let key = "";
  const viaLaptop = served(() => IPS["laptop.example.ts.net"]);
  const { a, b } = await pair(t, {}, {}, { fetch: (url, o = {}) => { const h = (o.headers || {}).Authorization; if (h) key = h.slice(7); return viaLaptop(url, o); } }, { runs: own.runs });
  assert.ok(await until(() => L.KEY_RE.test(key)));
  for (const [name, args] of [["runPrepare", ["A"]], ["runPrepare", ["A", "ls", { hand: true }]], ["runPrepare", "A"], ["runStart", ["t", "ls"]], ["runStart", []], ["runReply", ["r1", "y", false]], ["runStop", ["r1", "x"]]]) {
    const r = await req(a.url + "/link/call/" + name, { key, body: { args } });
    assert.deepEqual(r, { status: 400, json: { proto: 4, ok: false, error: "Not allowed over the link." } }, name);
  }
  assert.equal((await req(a.url + "/link/call/runPrepare", { key: L.newKey(), body: { args: ["A", "ls"] } })).status, 401);
  assert.equal((await req(a.url + "/link/call/runPrepare", { key, body: { args: ["A", "ls"] }, from: IPS["church.example.ts.net"] })).status, 403, "a right key from another address prepares nothing");
  assert.equal(own.pending.size, 0);
  // A token this door never handed out (a guess, or one made at the Mac's own window) starts nothing.
  const local = await own.api.runPrepare("A", "ls");
  for (const tok of ["nope", local.token]) {
    assert.deepEqual((await req(a.url + "/link/call/runStart", { key, body: { args: [tok] } })).json, { proto: 4, ok: true, result: { ok: false, error: "That confirm expired. Press Run on the block again." } });
  }
  assert.ok(a.logs.includes("run from Laptop: refused (no such confirm)"));
  assert.deepEqual(own.started, []);
  const p = (await req(a.url + "/link/call/runPrepare", { key, body: { args: ["A", "ls"] } })).json.result;
  assert.equal(p.ok, true);
  assert.equal((await req(a.url + "/link/call/runStart", { key, body: { args: [p.token] } })).json.result.ok, true);
  assert.equal((await req(a.url + "/link/call/runStart", { key, body: { args: [p.token] } })).json.result.ok, false, "once");
  assert.equal(own.started.length, 1);
  // Never Open in Terminal, the clipboard, or the Mac's own doors by name.
  for (const name of ["runOpen", "laneOpen", "copy", "runSentFull", "peerRunStart", "phoneRunStart", "linkRunStart"]) assert.deepEqual(await b.link.call("Desk", name, ["r1"]), { ok: false, error: "Desk takes only messages, attachments, card answers, runs, mode or model picks, email drafts, compact and clear over the link." }, name);
  // A Mac handed no run calls of its own refuses each by name.
  const { a: a2, b: b2 } = await pair(t, {}, {}, { touchId: touchOk() });
  assert.deepEqual(await b2.link.sends.linkRunPrepare("A@Desk", "ls"), { ok: false, error: "Desk takes only messages, attachments, card answers, runs, mode or model picks, email drafts, compact and clear over the link." });
  assert.ok(a2);
});

test("a run to a Mac that is away: no answer to a start is 'may have started', never offline; an older Mac is never asked", async (t) => {
  const own = ownRuns(), seen = [];
  let hang = false, oldProto = false;
  const viaLaptop = served(() => IPS["laptop.example.ts.net"]);
  const fetchB = async (url, o = {}) => {
    seen.push(String(url).split("/link/")[1]);
    if (hang && String(url).endsWith("/link/call/runStart")) return new Promise((_, rej) => { o.signal.addEventListener("abort", () => rej(o.signal.reason)); });
    const res = await viaLaptop(url, o);
    if (oldProto && String(url).endsWith("/link/call/snapshot")) return Response.json({ ...(await res.json()), proto: 3 });
    return res;
  };
  const { a, b } = await pair(t, {}, {}, { fetch: fetchB, touchId: touchOk(), runStartMs: 80 }, { runs: own.runs });
  const p = await b.link.sends.linkRunPrepare("A@Desk", "ls");
  hang = true;
  assert.deepEqual(await b.link.sends.linkRunStart(p.token), { ok: false, unsure: true, error: "Desk stopped answering, so the command may have started. Check its chat before running it again." });
  assert.ok(b.logs.some((l) => l.startsWith("run on Desk: no answer, ")));
  hang = false;
  // An older Mac: told to update, and no run call is made to it.
  oldProto = true;
  a.link.changed();
  assert.ok(await until(() => b.link.view()[0].update === true));
  const n = seen.filter((s) => s.startsWith("call/run")).length;
  assert.deepEqual(await b.link.sends.linkRunPrepare("A@Desk", "ls"), { ok: false, update: true, error: "Nothing ran: update Switchboard on Desk first." });
  assert.equal(seen.filter((s) => s.startsWith("call/run")).length, n);
  // Offline (heard from before, quiet now): not tried.
  oldProto = false;
  a.link.stop(); a.server.close(); a.server.closeAllConnections();
  assert.ok(await until(() => b.link.view()[0].online === false));
  const r = await b.link.sends.linkRunPrepare("A@Desk", "ls");
  assert.equal(r.ok, false);
  assert.match(r.error, /^Nothing ran: (Desk is offline|update Switchboard on Desk first)\.$/);
});

test("the phone's routes for a run over the link: the phone's own pair only, each with its exact arguments", () => {
  assert.equal(ROUTES.linkRunPrepare, undefined, "the window's pair (Touch ID on the Mac) is not on the phone");
  assert.equal(ROUTES.linkRunStart, undefined);
  for (const n of ["peerRunPrepare", "peerRunStart"]) assert.equal(ROUTES[n], undefined, n);
  assert.equal(ROUTES.phoneLinkRunPrepare.phoneOnly, true);
  assert.equal(ROUTES.phoneLinkRunStart.phoneOnly, true);
  assert.deepEqual(ROUTES.phoneLinkRunPrepare.args(["A@Desk", "ls"]), ["A@Desk", "ls"]);
  assert.equal(ROUTES.phoneLinkRunPrepare.args(["A@Desk", "ls", 1]), null);
  assert.deepEqual(ROUTES.phoneLinkRunStart.args(["tok", { id: "x" }]), ["tok", { id: "x" }]);
  assert.equal(ROUTES.phoneLinkRunStart.args(["tok"]), null);
  assert.deepEqual(ROUTES.linkRunReply.args(["A@Desk", "r1", "y", true]), ["A@Desk", "r1", "y", true]);
  assert.equal(ROUTES.linkRunReply.args(["A@Desk", "r1", "y", false]), null);
  assert.equal(ROUTES.linkRuns.passive && ROUTES.linkRunOutput.passive, true);
  assert.ok(!ROUTES.linkRunStop.passive && !ROUTES.linkRunCancel.passive && !ROUTES.linkRunReply.passive);
});

test("lib: a read mark is a key and one of three words, exactly two values", () => {
  for (const w of ["read", "unread", "snooze"]) assert.deepEqual(L.markArgs(["A", w]), ["A", w]);
  for (const bad of [null, [], ["A"], ["A", "muted"], ["A", "restart"], ["A", "read", 1], ["", "read"], [5, "read"], ["x".repeat(81), "read"], ["A", ["read"]]]) assert.equal(L.markArgs(bad), null, JSON.stringify(bad));
  assert.deepEqual(L.markArgs(["A", "mute"]), ["A", "mute"]); assert.deepEqual(L.markArgs(["A", "unmute"]), ["A", "unmute"]);
  assert.equal(L.isMute("mute") && L.isMute("unmute") && !L.isMute("read"), true);
  assert.equal(L.PROTO, 4, "no protocol bump for the mark: a bump would stop messages to a Mac not yet updated");
});

test("a read mark over the link: the owning Mac's own markRead, markUnread or snooze takes the agent's own key, and it is logged; nothing else of a row's menu crosses", async (t) => {
  const got = [];
  const { a, b } = await pair(t, { markRead: (k) => got.push(["markRead", k]), markUnread: (k) => got.push(["markUnread", k]), snooze: (k) => got.push(["snooze", k]),
    setMuted: () => got.push(["setMuted"]), restart: () => got.push(["restart"]), interrupt: () => got.push(["interrupt"]) });
  assert.deepEqual(await b.link.sends.linkMark("A@Desk", "read"), { ok: true });
  assert.deepEqual(await b.link.sends.linkMark("A@Desk", "unread"), { ok: true });
  assert.deepEqual(await b.link.sends.linkMark("B@Desk", "snooze"), { ok: true });
  assert.deepEqual(got, [["markRead", "A"], ["markUnread", "A"], ["snooze", "B"]]);
  assert.ok(a.logs.includes("read mark from Laptop: unread, to A"), a.logs.join("\n"));
  // Not a linked key, not one of the three words, or a Mac that is not linked: nothing is asked of anyone.
  for (const [k, w] of [["A", "read"], ["A@Desk", "muted"], ["A@Desk", "restart"], ["A@Desk", undefined], [null, "read"]]) assert.deepEqual(await b.link.sends.linkMark(k, w), { ok: false, error: "That can't be marked over the link." });
  assert.deepEqual(await b.link.sends.linkMark("A@Church", "read"), { ok: false, error: "That Mac isn't linked." });
  // The door itself: exactly [key, what]; the row menu's other calls stay refused by name.
  for (const name of ["markRead", "markUnread", "snooze", "setMuted", "restart", "interrupt"]) assert.deepEqual(await b.link.call("Desk", name, ["A"]), { ok: false, error: "Desk takes only messages, attachments, card answers, runs, mode or model picks, email drafts, compact and clear over the link." }, name);
  for (const args of [["A"], ["A", "muted"], ["A", "read", true], []]) assert.deepEqual(await b.link.call("Desk", "mark", args), { ok: false, error: "Not allowed over the link." }, JSON.stringify(args));
  assert.equal(got.length, 3);
});

test("mute over the link (ruled 2026-12-15): the owning Mac's own setMuted takes the agent's own key and true or false, and it is logged", async (t) => {
  const got = [];
  const { a, b } = await pair(t, { setMuted: (k, v) => got.push([k, v]), markRead: () => got.push(["markRead"]) });
  assert.deepEqual(await b.link.sends.linkMark("A@Desk", "mute"), { ok: true });
  assert.deepEqual(await b.link.sends.linkMark("B@Desk", "unmute"), { ok: true });
  assert.deepEqual(got, [["A", true], ["B", false]]);
  assert.ok(a.logs.includes("mute from Laptop: on, to A") && a.logs.includes("mute from Laptop: off, to B"), a.logs.join("\n"));
  // By its own name it stays refused: only the mark call carries it.
  assert.equal((await b.link.call("Desk", "setMuted", ["A", true])).ok, false);
  assert.equal(got.length, 2);
});

test("mute to a Mac from before it took one: its plain refusal becomes \"Update Switchboard on <Mac> first.\", and the page turns the row back and says so", async (t) => {
  const { b } = await pair(t);
  const main = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
  assert.match(main, /L\.isMute\(what\) && r\.error === "Not allowed over the link\." \? L\.boxUpdate\(k\.mac\) : r\.error/);
  assert.equal(L.boxUpdate("Desk"), "Update Switchboard on Desk first.");
  // Desk's api holds no setMuted here: refused there, in words.
  assert.deepEqual(await b.link.sends.linkMark("A@Desk", "mute"), { ok: false, error: "no answer." });
  const page = fs.readFileSync(path.join(__dirname, "..", "renderer.js"), "utf8");
  assert.match(page, /function lkMute\(k\) \{[\s\S]*?put\(on\);[\s\S]*?window\.cr\.linkMark\(k, on \? "mute" : "unmute"\)[\s\S]*?if \(r && r\.ok\) return;[\s\S]*?put\(!on\);[\s\S]*?showToast\(/);
  assert.match(page, /const lkMarkItems = [^\n]*<button data-m="mute">\$\{muted\[k\] \? "Unmute" : "Mute"\}<\/button>`;/);
});

test("a read mark to a Mac that cannot take it: the refusal comes back and the page says nothing of it", async (t) => {
  const { a, b } = await pair(t); // Desk's api holds no markRead here
  assert.deepEqual(await b.link.sends.linkMark("A@Desk", "read"), { ok: false, error: "no answer." });
  assert.ok(a.logs.includes("read mark from Laptop: read (refused), to A"));
  const page = fs.readFileSync(path.join(__dirname, "..", "renderer.js"), "utf8");
  assert.match(page, /try \{ Promise\.resolve\(window\.cr\.linkMark\(k, what\)\)\.catch\(\(\) => \{\}\); \} catch \{/);
});

// ---------- The message box over the link: commands, a file, Mode and Model (ruled 2026-12-13) ----------

const PICK = require("../../../lib/ui.js").MODEL_PICKS[0].alias;

test("lib: the box's four calls take exactly their arguments; a command list is made new; a file's mark is size and hash", () => {
  assert.deepEqual(L.boxArgs("commands", ["A"]), ["A"]);
  for (const bad of [[], ["A", 1], [5], [""], ["x".repeat(81)]]) assert.equal(L.boxArgs("commands", bad), null, JSON.stringify(bad).slice(0, 40));
  assert.deepEqual(L.boxArgs("attach", ["a b.png", "aGk="]), ["a b.png", "aGk="]);
  for (const bad of [[], ["a.png"], ["a.png", ""], ["a.png", "aGk"], ["a.png", "a!k="], ["", "aGk="], ["a\n.png", "aGk="], ["x".repeat(201), "aGk="], ["a.png", "aGk=", "/tmp"], ["a.png", 5]]) assert.equal(L.boxArgs("attach", bad), null, JSON.stringify(bad).slice(0, 40));
  assert.deepEqual(L.boxArgs("setMode", ["A", "auto"]), ["A", "auto"]);
  assert.deepEqual(L.boxArgs("setMode", ["A", "acceptEdits"]), ["A", "acceptEdits"]);
  for (const bad of [["A"], ["A", "bypassPermissions"], ["A", "plan"], ["A", "auto", true], [5, "auto"]]) assert.equal(L.boxArgs("setMode", bad), null, JSON.stringify(bad));
  assert.deepEqual(L.boxArgs("setModel", ["A", PICK]), ["A", PICK]);
  for (const bad of [["A"], ["A", "no-such-model"], ["A", PICK, 1], ["", PICK]]) assert.equal(L.boxArgs("setModel", bad), null, JSON.stringify(bad));
  for (const name of ["send", "interrupt", "setMuted", "restart", "toString", "constructor"]) { assert.equal(L.isBox(name), false, name); assert.equal(L.boxArgs(name, ["A"]), null, name); }
  assert.deepEqual(L.commandsOf([{ name: "clear", description: "Start\nfresh", kind: "builtin", path: "/secret" }, { name: "has space" }, { name: "" }, null, "x", { name: "x".repeat(101) }, { name: "run" }]),
    [{ name: "clear", description: "Start fresh", kind: "builtin" }, { name: "run", description: "", kind: "" }]);
  assert.equal(L.commandsOf(Array.from({ length: 600 }, (_, i) => ({ name: "c" + i }))).length, 500);
  assert.deepEqual(L.commandsOf("nope"), []);
  const bytes = Buffer.from("secret bytes");
  assert.equal(L.attachMark(bytes), `12 bytes, sha256 ${crypto.createHash("sha256").update(bytes).digest("hex")}`);
});

// Desk owns the agent and is handed its own attach, mode and model calls; Laptop has an uploads folder of its own.
async function boxPair(t, got, over = {}) {
  const root = tmp(t), away = tmp(t);
  const box = { attach: (name, bytes) => { got.push(["attach", name, bytes.toString()]); return { ok: true, path: "/there/uploads/" + name, id: "f1" }; },
    setMode: (key, mode) => { got.push(["setMode", key, mode]); return { ok: true, mode }; },
    setModel: (key, alias) => { got.push(["setModel", key, alias]); return { ok: true, secret: "never crosses" }; }, ...over };
  const p = await pair(t, { commands: (k) => { got.push(["commands", k]); return [{ name: "clear", description: "Start fresh", kind: "builtin", extra: 1 }]; } }, {}, { uploadsRoot: root }, { box });
  return { ...p, root, away };
}

test("the box over the link: the owning Mac's commands, a file saved by its own uploads, its Mode and its Model; each write is logged with no name and no byte", async (t) => {
  const got = [];
  const { a, b, root } = await boxPair(t, got);
  assert.deepEqual(await b.link.sends.linkCommands("A@Desk"), [{ name: "clear", description: "Start fresh", kind: "builtin" }]);
  const file = path.join(root, "my holiday.png");
  fs.writeFileSync(file, "PNGBYTES");
  // The path as the composer holds it: quoted, for its space.
  assert.deepEqual(await b.link.sends.linkAttach("A@Desk", `"${file}"`), { ok: true, path: "/there/uploads/my holiday.png" });
  assert.deepEqual(await b.link.sends.linkSetMode("A@Desk", "acceptEdits"), { ok: true, mode: "acceptEdits" });
  assert.deepEqual(await b.link.sends.linkSetModel("A@Desk", PICK), { ok: true }, "nothing else of that Mac's answer crosses");
  assert.deepEqual(got, [["commands", "A"], ["attach", "my holiday.png", "PNGBYTES"], ["setMode", "A", "acceptEdits"], ["setModel", "A", PICK]]);
  const mark = L.attachMark(Buffer.from("PNGBYTES"));
  assert.ok(a.logs.includes(`file from Laptop: saved, ${mark}`), a.logs.join("\n"));
  assert.ok(b.logs.includes(`file to Desk: saved there, ${mark}`), b.logs.join("\n"));
  assert.ok(a.logs.includes("mode from Laptop: acceptEdits, to A") && a.logs.includes(`model from Laptop: ${PICK}, to A`), a.logs.join("\n"));
  assert.ok(b.logs.includes("mode to Desk: taken, acceptEdits, to A"), b.logs.join("\n"));
  for (const line of [...a.logs, ...b.logs]) assert.ok(!/holiday|PNGBYTES/.test(line), line);
  // Not a linked key, not a mode or a model the box offers, or a Mac that is not linked: nothing is asked of anyone.
  const n = got.length;
  assert.deepEqual(await b.link.sends.linkCommands("A"), []);
  assert.deepEqual(await b.link.sends.linkCommands("A@Church"), []);
  for (const [k, m] of [["A", "auto"], ["A@Desk", "bypassPermissions"], ["A@Desk", undefined], [null, "auto"]]) assert.deepEqual(await b.link.sends.linkSetMode(k, m), { ok: false, error: "That can't be changed over the link." });
  assert.deepEqual(await b.link.sends.linkSetModel("A@Desk", "no-such-model"), { ok: false, error: "That can't be changed over the link." });
  assert.deepEqual(await b.link.sends.linkSetMode("A@Church", "auto"), { ok: false, error: "That Mac isn't linked." });
  assert.equal(got.length, n);
  // The door itself: exact arguments, or 400.
  for (const [name, args] of [["commands", ["A", 1]], ["attach", ["a.png", "aGk=", "/tmp"]], ["attach", ["a.png"]], ["setMode", ["A", "plan"]], ["setModel", ["A", "no-such-model"]]]) assert.deepEqual(await b.link.call("Desk", name, args), { ok: false, error: "Not allowed over the link." }, name);
  assert.equal(got.length, n);
});

test("a file over the link leaves this Mac only from its own uploads folder: a path outside, a link out of it, a folder and an empty file are refused and nothing is sent", async (t) => {
  const got = [];
  const { b, root, away } = await boxPair(t, got);
  const outside = path.join(away, "passwords.txt");
  fs.writeFileSync(outside, "hunter2");
  fs.symlinkSync(outside, path.join(root, "innocent.txt"));
  fs.symlinkSync(away, path.join(root, "dir"));
  fs.mkdirSync(path.join(root, "folder"));
  fs.writeFileSync(path.join(root, "empty.txt"), "");
  const no = { ok: false, error: "Only a file added in this box can go to Desk." };
  for (const f of [outside, path.join(root, "innocent.txt"), path.join(root, "dir", "passwords.txt"), root + "/../" + path.basename(away) + "/passwords.txt", root, path.join(root, "folder"), path.join(root, "empty.txt"), path.join(root, "missing.png"), root + "x"]) {
    assert.deepEqual(await b.link.sends.linkAttach("A@Desk", f), no, f);
  }
  for (const f of [null, 5, "", "x".repeat(4097)]) assert.deepEqual(await b.link.sends.linkAttach("A@Desk", f), { ok: false, error: "That can't be sent over the link." });
  assert.deepEqual(await b.link.sends.linkAttach("A", path.join(root, "empty.txt")), { ok: false, error: "That can't be sent over the link." });
  assert.deepEqual(got, []);
  assert.ok(!b.logs.some((l) => /^file to /.test(l)), b.logs.join("\n"));
});

test("the box to a Mac from before these calls: its usual 403 reads as \"update it first\", and its command list is empty", async (t) => {
  const { b } = await pair(t); // Desk: no box, no commands
  const upd = { ok: false, update: true, error: "Update Switchboard on Desk first." };
  assert.deepEqual(await b.link.sends.linkSetMode("A@Desk", "auto"), upd);
  assert.deepEqual(await b.link.sends.linkSetModel("A@Desk", PICK), upd);
  assert.deepEqual(await b.link.sends.linkCommands("A@Desk"), []);
  assert.deepEqual(await b.link.box("Desk", "attach", ["a.png", "aGk="], { wait: "send", unsure: L.attachUnsure }), upd);
});

test("the box's refusals from the owning Mac come back in its words; a Mac that went quiet is not tried", async (t) => {
  const got = [];
  const { a, b, root } = await boxPair(t, got, { setMode: () => ({ ok: false, error: "Could not switch the mode; it is now auto." }), setModel: () => { throw new Error("boom"); }, attach: () => ({ ok: false, error: "Pasted file is too large." }) });
  fs.writeFileSync(path.join(root, "a.png"), "x");
  assert.deepEqual(await b.link.sends.linkSetMode("A@Desk", "acceptEdits"), { ok: false, error: "Could not switch the mode; it is now auto." });
  assert.deepEqual(await b.link.sends.linkSetModel("A@Desk", PICK), { ok: false, error: "no answer." });
  assert.deepEqual(await b.link.sends.linkAttach("A@Desk", path.join(root, "a.png")), { ok: false, error: "Pasted file is too large." });
  assert.ok(a.logs.includes("mode from Laptop: acceptEdits (refused), to A"), a.logs.join("\n"));
  // Desk stops: once Laptop has heard nothing for its offline time, nothing more is tried.
  assert.ok(await until(() => b.link.view()[0].online));
  a.link.stop(); a.server.close(); a.server.closeAllConnections();
  assert.ok(await until(() => !b.link.view()[0].online));
  assert.deepEqual(await b.link.sends.linkSetMode("A@Desk", "auto"), { ok: false, away: true, error: "Desk is offline." });
  assert.deepEqual(await b.link.sends.linkCommands("A@Desk"), []);
});

test("the box's doors: the command list answers any page of the window; a file, Mode and Model only its top frame; the phone's routes check each argument", async (t) => {
  const got = [];
  const { b, root } = await boxPair(t, got);
  const handlers = {}, into = {};
  b.link.registerIpc({ handle: (c, f) => { handlers[c] = f; } }, (e) => e.fromApp === true, into);
  const NOT = { ok: false, error: "Not from the app window." };
  fs.writeFileSync(path.join(root, "a.png"), "x");
  assert.deepEqual(await handlers["cr:link-commands"]({ fromApp: false }, "A@Desk"), [{ name: "clear", description: "Start fresh", kind: "builtin" }]);
  assert.deepEqual(await handlers["cr:link-attach"]({ fromApp: false }, "A@Desk", path.join(root, "a.png")), NOT);
  assert.deepEqual(await handlers["cr:link-set-mode"]({ fromApp: false }, "A@Desk", "auto"), NOT);
  assert.deepEqual(await handlers["cr:link-set-model"]({ fromApp: false }, "A@Desk", PICK), NOT);
  assert.deepEqual(got, [["commands", "A"]]);
  assert.deepEqual(await handlers["cr:link-attach"]({ fromApp: true }, "A@Desk", path.join(root, "a.png")), { ok: true, path: "/there/uploads/a.png" });
  assert.deepEqual(await handlers["cr:link-set-mode"]({ fromApp: true }, "A@Desk", "auto"), { ok: true, mode: "auto" });
  const NAMES = ["linkCommands", "linkAttach", "linkSetMode", "linkSetModel"];
  for (const n of NAMES) assert.equal(typeof into[n], "function", n);
  assert.deepEqual(NAMES.map((n) => ROUTES[n].channel), ["cr:link-commands", "cr:link-attach", "cr:link-set-mode", "cr:link-set-model"]);
  for (const n of NAMES) assert.ok(!ROUTES[n].passive && !ROUTES[n].oneWay, n);
  assert.deepEqual(ROUTES.linkCommands.args(["A@Desk"]), ["A@Desk"]);
  for (const bad of [[], [""], [5], ["A@Desk", 1], ["x".repeat(201)]]) assert.equal(ROUTES.linkCommands.args(bad), null, JSON.stringify(bad).slice(0, 40));
  assert.deepEqual(ROUTES.linkAttach.args(["A@Desk", "/u/a.png"]), ["A@Desk", "/u/a.png"]);
  assert.ok(ROUTES.linkAttach.maxBody <= 16 << 10, "a path, never a file's bytes");
  for (const bad of [[], ["A@Desk"], ["A@Desk", ""], ["A@Desk", 5], ["A@Desk", "/u/a.png", "x"], ["A@Desk", "x".repeat(4097)], [5, "/u/a.png"]]) assert.equal(ROUTES.linkAttach.args(bad), null, JSON.stringify(bad).slice(0, 40));
  assert.deepEqual(ROUTES.linkSetMode.args(["A@Desk", "acceptEdits"]), ["A@Desk", "acceptEdits"]);
  for (const bad of [[], ["A@Desk"], ["A@Desk", "plan"], ["A@Desk", "bypassPermissions"], ["A@Desk", "auto", 1]]) assert.equal(ROUTES.linkSetMode.args(bad), null, JSON.stringify(bad));
  assert.deepEqual(ROUTES.linkSetModel.args(["A@Desk", "opus"]), ["A@Desk", "opus"]);
  for (const bad of [[], ["A@Desk"], ["A@Desk", ""], ["A@Desk", "x".repeat(21)], ["A@Desk", "opus", 1], [5, "opus"]]) assert.equal(ROUTES.linkSetModel.args(bad), null, JSON.stringify(bad));
  const preload = fs.readFileSync(path.join(__dirname, "..", "..", "..", "main", "preload.js"), "utf8"), shim = fs.readFileSync(path.join(__dirname, "..", "..", "..", "phone", "shim.js"), "utf8");
  for (const n of NAMES) { assert.ok(preload.includes(`  ${n}: (`), n); assert.ok(shim.includes(`    ${n}: (`), n); }
});

// ---------- Email draft cards over the link (ruled 2026-12-31) ----------

const DID = "01a1ad82-0acd-7ea9-9e73-a1a78fff96b6", DID2 = "01a1ad7f-c2d0-735d-a086-517a2201f275", DHASH = "abc123def4567890";
const DREAD = { ok: true, id: DID, state: "draft", hash: DHASH, at: 5, secret: "never crosses", draft: { subject: "Lease renewal", to: ["Sam <sam@example.com>"], cc: [], bodyHtml: "<p>Private words</p>",
  aboveSignatureHtml: null, attachments: [], draftedBy: "Lane C", openUrl: "https://mail.example.com/x", token: "no" } };
const mailApi = (got, over = {}) => ({ emailDraft: async (...a) => { got.push(["read", ...a]); return DREAD; }, emailDraftStatus: async (...a) => { got.push(["status", ...a]); return { ok: true, id: DID, state: "sent" }; },
  emailSend: async (...a) => { got.push(["send", ...a]); return a[1].save ? { ok: true, newDraftId: DID2, extra: 1 } : { ok: true, sentId: "m1" }; },
  emailDiscard: async (...a) => { got.push(["discard", ...a]); return { ok: true }; }, ...over });

test("lib: the email calls take exactly their arguments", () => {
  const o = { hash: DHASH, bodyHtml: null, save: false };
  assert.deepEqual(L.boxArgs("emailDraft", [DID, true]), [DID, true]);
  assert.deepEqual(L.boxArgs("emailSend", [DID, o]), [DID, o]);
  assert.deepEqual(L.boxArgs("emailDiscard", [DID, ""]), [DID, ""]);
  for (const n of ["emailDraft", "emailDraftStatus"]) for (const bad of [[], [DID], [DID, 1], ["--x", true], [DID.toUpperCase(), true], [DID, true, 1]]) assert.equal(L.boxArgs(n, bad), null, JSON.stringify(bad));
  for (const bad of [[DID], [DID, null], [DID, []], [DID, { ...o, hash: "" }], [DID, { ...o, hash: "--save" }], [DID, { ...o, hash: "a b" }], [DID, { ...o, save: 1 }], [DID, { ...o, bodyHtml: 5 }], [DID, { ...o, to: "x@example.com" }],
    [DID, { ...o, bodyHtml: "x".repeat((2 << 20) + 1) }], ["x", o], [DID, o, 1]]) assert.equal(L.boxArgs("emailSend", bad), null, JSON.stringify(bad).slice(0, 80));
  for (const bad of [[DID], [DID, null], [DID, "x".repeat(4001)], ["x", ""]]) assert.equal(L.boxArgs("emailDiscard", bad), null);
  assert.equal(L.mailReadOf({ ...DREAD, draft: { ...DREAD.draft, openUrl: "javascript:alert(1)" } }).draft.openUrl, null);
});

test("email drafts over the link: the owning Mac's own read, Send, Save and Discard; answers made new; logs carry the id and the outcome, never content", async (t) => {
  const got = [];
  const { a, b } = await pair(t, mailApi(got));
  const S = b.link.sends;
  const r = await S.linkEmailDraft("A@Desk", DID, true);
  assert.equal(r.ok, true);
  assert.equal(r.draft.bodyHtml, "<p>Private words</p>");
  assert.ok(!("secret" in r) && !("token" in r.draft), "nothing else crosses");
  assert.equal((await S.linkEmailDraftStatus("A@Desk", DID)).state, "sent");
  assert.deepEqual(await S.linkEmailSend("A@Desk", DID, { hash: DHASH, bodyHtml: "<p>My edit</p>", save: false }), { ok: true });
  assert.deepEqual(await S.linkEmailSend("A@Desk", DID, { hash: DHASH, bodyHtml: "<p>My edit</p>", save: true }), { ok: true, newDraftId: DID2 });
  assert.deepEqual(await S.linkEmailDiscard("A@Desk", DID, "Shorter please"), { ok: true });
  assert.deepEqual(got, [["read", DID, true], ["status", DID, false], ["send", DID, { hash: DHASH, bodyHtml: "<p>My edit</p>", save: false }], ["send", DID, { hash: DHASH, bodyHtml: "<p>My edit</p>", save: true }], ["discard", DID, "Shorter please"]]);
  for (const w of ["email send", "email save", "email discard"]) { assert.ok(a.logs.includes(`${w} from Laptop: done, draft ${DID}`), a.logs.join("\n")); assert.ok(b.logs.includes(`${w} to Desk: taken, draft ${DID}`), b.logs.join("\n")); }
  for (const line of [...a.logs, ...b.logs]) assert.ok(!/My edit|Shorter|Private|Lease|sam@/.test(line), line);
  const n = got.length;
  assert.equal((await S.linkEmailSend("A", DID, { hash: DHASH })).ok, false, "not a linked key");
  assert.equal((await S.linkEmailSend("A@Desk", DID, null)).ok, false);
  assert.equal((await b.link.call("Desk", "emailSend", [DID, { hash: DHASH, bodyHtml: null, save: false, to: "x" }])).ok, false);
  assert.equal((await b.link.call("Desk", "emailDraftOpen", [DID])).ok, false, "Open never crosses");
  assert.equal(got.length, n);
});

test("email drafts over the link: a refusal comes back in that Mac's words; an unclear one, a crash or no answer holds the card and is never retried", async (t) => {
  const got = [];
  let how = () => ({ ok: false, refused: true, error: "Not sent: the draft changed." });
  const { a, b } = await pair(t, mailApi(got, { emailSend: async () => { got.push("send"); return how(); } }), {}, {}, {});
  const send = () => b.link.sends.linkEmailSend("A@Desk", DID, { hash: DHASH, bodyHtml: null, save: false });
  assert.deepEqual(await send(), { ok: false, error: "Not sent: the draft changed." });
  how = () => ({ ok: false, unclear: true, error: "It may have gone." });
  assert.deepEqual(await send(), { ok: false, error: "It may have gone.", unclear: true });
  how = () => { throw new Error("boom"); };
  assert.equal((await send()).unclear, true);
  assert.ok(a.logs.includes(`email send from Laptop: no clear answer, draft ${DID}`));
  assert.ok(await until(() => b.link.view()[0].online));
  how = () => { a.server.closeAllConnections(); return new Promise(() => {}); };
  const r = await send();
  assert.deepEqual([r.ok, r.unclear], [false, true]);
  assert.match(r.error, /^Desk stopped answering\. .*may have gone through/);
  assert.equal(got.length, 4, "one request each");
});

test("email drafts to a Mac from before these calls: \"update it first\", for a read and a write; the page and the phone reach them by their own doors", async (t) => {
  const { b } = await pair(t);
  const upd = { ok: false, update: true, error: "Update Switchboard on Desk first." };
  assert.deepEqual(await b.link.sends.linkEmailDraft("A@Desk", DID), upd);
  assert.deepEqual(await b.link.sends.linkEmailSend("A@Desk", DID, { hash: DHASH }), upd);
  const handlers = {};
  b.link.registerIpc({ handle: (c, f) => { handlers[c] = f; } }, (e) => e.fromApp === true, {});
  for (const c of ["draft", "draft-status", "send", "discard"]) assert.deepEqual(await handlers["cr:link-email-" + c]({ fromApp: false }, "A@Desk", DID), { ok: false, error: "Not from the app window." }, c);
  assert.ok(ROUTES.linkEmailDraft.passive && ROUTES.linkEmailDraftStatus.passive && !ROUTES.linkEmailSend.passive && !ROUTES.linkEmailDiscard.passive);
  assert.deepEqual(ROUTES.linkEmailSend.args(["A@Desk", DID, { hash: DHASH, x: 1 }]), ["A@Desk", DID, { hash: DHASH, bodyHtml: null, save: false }]);
  for (const bad of [[], [DID], ["A@Desk"], ["A@Desk", "x", { hash: DHASH }], [5, DID, { hash: DHASH }], ["A@Desk", DID, null]]) assert.equal(ROUTES.linkEmailSend.args(bad), null, JSON.stringify(bad));
});

test("alert key over the link: answered only by the alertKey dep, to a linked Mac at its own address; refused words otherwise; never logged", async (t) => {
  const PAIR = { publicKey: "B" + "p".repeat(86), privateKey: "s".repeat(43) };
  let on = true, askedFor = [];
  const keep = {};
  const { a, b } = await pair(t, {}, {}, { fetch: viaLaptopKey(keep) }, { alertKey: (host) => { askedFor.push(host); return on ? PAIR : null; } });
  assert.deepEqual(await b.link.alertKeyFrom("desk.example.ts.net"), PAIR);
  assert.deepEqual(askedFor, ["laptop.example.ts.net"], "the dep hears which Mac asked");
  assert.ok(a.logs.includes("alert key asked by Laptop: given"));
  on = false;
  assert.equal(await b.link.alertKeyFrom("desk.example.ts.net"), null);
  assert.ok(a.logs.includes("alert key asked by Laptop: refused (alerts off here)"));
  assert.equal(await b.link.alertKeyFrom("church.example.ts.net"), null, "not linked: not asked");
  on = true;
  assert.equal((await req(a.url + "/link/call/alertKey", { key: keep.key, body: { args: ["x"] } })).status, 400);
  assert.equal((await req(a.url + "/link/call/alertKey", { key: L.newKey(), body: { args: [] } })).status, 401);
  assert.equal((await req(a.url + "/link/call/alertKey", { key: keep.key, body: { args: [] }, from: IPS["church.example.ts.net"] })).status, 403);
  assert.ok(!JSON.stringify([a.logs, b.logs]).includes(PAIR.privateKey), "no log carries the key");
  // A Mac with no alertKey dep refuses the call as any other unknown one.
  const { b: b2 } = await pair(t, {}, {}, {}, {});
  assert.equal(await b2.link.alertKeyFrom("desk.example.ts.net"), null);
});

test("the ring over the link (ruled 2026-12-16): Compact and Clear run on the owning Mac by its own call, with only the agent's key; each is logged on both Macs", async (t) => {
  const got = [];
  const { a, b } = await boxPair(t, got, { compact: (key) => { got.push(["compact", key]); return { ok: true, held: true, secret: "never crosses" }; },
    clear: (key) => { got.push(["clear", key]); return { ok: false, error: "A flush is running. Clear after it ends." }; } });
  assert.deepEqual(await b.link.sends.linkRing("A@Desk", "compact"), { ok: true }, "nothing else of that Mac's answer crosses");
  assert.deepEqual(await b.link.sends.linkRing("A@Desk", "clear"), { ok: false, error: "A flush is running. Clear after it ends." }, "its refusal in its own words");
  assert.deepEqual(got, [["compact", "A"], ["clear", "A"]]);
  assert.ok(a.logs.includes("compact from Laptop: started, to A") && a.logs.includes("clear from Laptop: refused, to A"), a.logs.join("\n"));
  assert.ok(b.logs.includes("compact to Desk: taken, to A") && b.logs.includes("clear to Desk: refused, to A"), b.logs.join("\n"));
  for (const [k, w] of [["A", "compact"], ["A@Desk", "restart"], ["A@Desk", undefined], [null, "clear"]]) assert.deepEqual(await b.link.sends.linkRing(k, w), { ok: false, error: "That can't be done over the link." });
  for (const args of [[], ["A", "now"], [5]]) assert.deepEqual(await b.link.call("Desk", "compact", args), { ok: false, error: "Not allowed over the link." }, JSON.stringify(args));
  assert.equal(got.length, 2);
  const old = await pair(t); // a Mac from before: its usual 403 reads as "update it first"
  assert.deepEqual(await old.b.link.sends.linkRing("A@Desk", "clear"), { ok: false, update: true, error: "Update Switchboard on Desk first." });
});

test("the phone-direct switch: drawn only with a Tailscale phone address, and its flip redraws the page", () => {
  const D = require("../lib-devices");
  assert.equal(D.directRow({ peers: [], phoneDirect: { on: false, ready: true } }), true);
  assert.equal(D.directRow({ peers: [], phoneDirect: { on: true, ready: false } }), false, "no Tailscale name: no switch");
  assert.equal(D.directRow({ peers: [], phoneDirect: null }), false);
  assert.equal(D.directRow(null), false);
  assert.notEqual(D.sig({ peers: [], phoneDirect: { on: false, ready: true } }, 0), D.sig({ peers: [], phoneDirect: { on: true, ready: true } }, 0));
});
