"use strict";
// Files over the link (SPEC "Files over the link"): a file an agent showed on one Mac, opened on another by its id.
// Two Switchboards on 127.0.0.1 with scratch folders; no Electron, no tailnet.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const L = require("../lib");
const { createLink } = require("../main");
const { createChatFiles, withLinked } = require("../../../main/chatfiles");

const IPS = { "desk.example.ts.net": "100.64.0.1", "laptop.example.ts.net": "100.64.0.2" };
const tmp = (t) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-linkfiles-"))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
async function until(fn) { for (let i = 0; i < 200; i++) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 15)); } return false; }

async function mac(t, name, host, ports, deps = {}) {
  const logs = [], calls = [], dir = tmp(t);
  const link = createLink({ dir, api: { snapshot: () => ({ roster: [], agents: {}, muted: {} }), ...deps.api }, macName: name, host, addressesOf: async (h) => [IPS[h]],
    fetch: (url, o = {}) => { calls.push(url.split("/").pop()); return fetch(url, { ...o, headers: { ...o.headers, "X-Forwarded-For": IPS[host] } }); }, files: deps.files,
    ...(deps.now ? { now: deps.now } : {}),
    base: (p) => "http://127.0.0.1:" + ports[p.host], log: (m) => logs.push(m), beatMs: 40, retryMs: 40, refreshMs: 10, offlineMs: 200, callMs: 1000 });
  const server = http.createServer((req, res) => { if (!link.door(req, res)) { res.writeHead(404); res.end(); } });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  ports[host] = server.address().port;
  t.after(() => { link.stop(); server.close(); server.closeAllConnections(); });
  link.start();
  return { link, server, logs, calls, dir };
}

// Desk's agent showed `name`; the laptop has read that chat. → both Macs, the id, and the laptop's files as its window asks them.
async function shown(t, { name = "report.txt", body = "hello from the desk", old = false } = {}) {
  const home = tmp(t), downloads = tmp(t), saves = [], ports = {};
  const file = path.join(home, "work", name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
  const own = createChatFiles({ home }), id = own.register(file);
  const api = { transcriptItems: async () => [{ kind: "assistant", text: `Here it is.\n\n[cr-file:${id}]` }] };
  const a = await mac(t, "Desk", "desk.example.ts.net", ports, { api, files: old ? undefined : { own, deps: {} } });
  const mine = createChatFiles({ home: tmp(t) }), deps = { downloadsDir: () => downloads, pickSave: async (n) => { const p = path.join(downloads, "picked-" + n); saves.push(n); return p; } };
  const b = await mac(t, "Laptop", "laptop.example.ts.net", ports, { files: { own: mine, deps } });
  assert.equal((await b.link.pairWith("desk.example.ts.net", a.link.openPairing().code)).ok, true);
  const files = withLinked(mine, () => b.link.files);
  assert.equal((await files.info(id)).reason, "expired", "an id no linked chat carried is this Mac's own to answer");
  await b.link.reads.linkItems("A@Desk");
  assert.ok(await until(() => b.link.view()[0].online));
  return { a, b, id, file, files, own, mine, downloads, saves, home };
}
const read = async (s) => { assert.equal(s.ok, true, JSON.stringify(s)); const h = []; for await (const c of fs.createReadStream(null, { fd: s.fd })) h.push(c); return Buffer.concat(h); };
const bytesCalls = (m) => m.calls.filter((c) => c === "fileBytes").length;

test("a linked Mac's file: its card names that Mac, its text, bytes and saves come from a private copy, fetched once", async (t) => {
  const s = await shown(t);
  assert.deepEqual(await s.files.info(s.id), { ok: true, id: s.id, name: "report.txt", ext: "txt", kind: "text", preview: "text", size: 19, where: "Desk · ~/work", canOpen: false, mac: "Desk" });
  const [text, bytes] = await Promise.all([s.files.text(s.id), s.files.serve(s.id, {})]);
  assert.deepEqual(text, { ok: true, text: "hello from the desk", truncated: false });
  assert.equal(String(await read(bytes)), "hello from the desk");
  assert.deepEqual(await s.files.saveToDownloads(s.id), { ok: true, savedAs: "report.txt" });
  assert.deepEqual(await s.files.saveCopy(s.id), { ok: true });
  assert.deepEqual(s.saves, ["report.txt"]);
  assert.equal(fs.readFileSync(path.join(s.downloads, "picked-report.txt"), "utf8"), "hello from the desk");
  assert.equal(bytesCalls(s.b), 1);
  const root = path.join(s.b.dir, "linkfiles"), kept = path.join(root, fs.readdirSync(root)[0], "report.txt");
  assert.equal(fs.statSync(root).mode & 0o777, 0o700);
  assert.equal(fs.statSync(kept).mode & 0o777, 0o600);
  for (const m of ["open", "reveal"]) assert.match((await s.files[m](s.id)).error, /on Desk\. Save a copy/);
  assert.ok(s.a.logs.includes("file read by Laptop: 19 bytes"));
  for (const line of [...s.a.logs, ...s.b.logs]) assert.ok(!line.includes("report") && !line.includes(s.id) && !line.includes(s.home), line);
  s.b.link.stop();
  assert.equal(fs.existsSync(root), false, "the copies go when the app stops");
});

test("bytes arrive whole: a large file and an empty one", async (t) => {
  const big = Buffer.alloc(3 << 20, "abcdefg");
  const s = await shown(t, { name: "big.png", body: big });
  assert.ok((await read(await s.files.serve(s.id, {}))).equals(big));
  const e = await shown(t, { name: "empty.txt", body: "" });
  assert.deepEqual(await e.files.text(e.id), { ok: true, text: "", truncated: false });
});

test("the owning Mac checks again: deleted, moved behind a link or made private is refused in its own reason", async (t) => {
  const s = await shown(t);
  const other = path.join(s.home, "work", "id_rsa");
  fs.writeFileSync(other, "private");
  fs.rmSync(s.file);
  assert.equal((await s.files.info(s.id)).reason, "missing");
  assert.equal((await s.files.text(s.id)).reason, "missing");
  fs.symlinkSync(other, s.file);
  assert.equal((await s.files.info(s.id)).reason, "blocked");
  assert.equal((await s.files.serve(s.id, {})).ok, false);
  assert.match((await s.files.saveToDownloads(s.id)).error, /^Can't: Kept private/);
  assert.equal(bytesCalls(s.b), 0, "refused before a byte is asked for");
  assert.equal((await s.b.link.call("Desk", "fileInfo", ["0".repeat(32)])).result.reason, "expired");
  for (const bad of [[], [s.file], ["../x"], [s.id, 1], [s.id.toUpperCase()]]) assert.equal((await s.b.link.call("Desk", "fileInfo", bad)).ok, false, JSON.stringify(bad));
});

test("a changed file is fetched again once its minute is up; an unchanged one is not", async (t) => {
  let now = Date.now();
  const home = tmp(t), file = path.join(home, "a.txt");
  fs.writeFileSync(file, "one");
  const own = createChatFiles({ home }), id = own.register(file);
  let bytes = 0;
  const client = { box: async () => ({ ok: true, result: own.linkInfo(id) }), file: async (_m, _i, dest) => { bytes++; fs.copyFileSync(file, dest); return { ok: true, size: fs.statSync(dest).size }; } };
  const f = require("../files").createLinkFiles({ dir: path.join(tmp(t), "linkfiles"), client, now: () => now });
  t.after(() => f.stop());
  f.learn("Desk", [{ text: `[cr-file:${id}]` }]);
  assert.equal((await f.text(id)).text, "one");
  now += 61000;
  assert.equal((await f.text(id)).text, "one");
  assert.equal(bytes, 1);
  fs.writeFileSync(file, "two!");
  now += 61000;
  assert.equal((await f.text(id)).text, "two!");
  assert.equal(bytes, 2);
});

test("offline or an older Mac: the words name the Mac, never \"expired\"", async (t) => {
  const s = await shown(t, { old: true });
  const i = await s.files.info(s.id);
  assert.deepEqual([i.ok, i.reason, i.words, i.again], [false, "away", "Update Switchboard on Desk first.", false]);
  assert.equal((await s.files.text(s.id)).ok, false);
  const o = await shown(t);
  o.a.server.close(); o.a.server.closeAllConnections(); o.a.link.stop();
  assert.ok(await until(() => !o.b.link.view()[0].online));
  const off = await o.files.info(o.id);
  assert.deepEqual([off.ok, off.reason, off.words, off.again], [false, "away", "Desk is offline.", true]);
  assert.deepEqual(await o.files.saveToDownloads(o.id), { ok: false, error: "Can't: Desk is offline." });
});

test("a file already here still opens when its Mac goes offline", async (t) => {
  const s = await shown(t);
  assert.equal((await s.files.text(s.id)).ok, true);
  s.a.server.close(); s.a.server.closeAllConnections(); s.a.link.stop();
  assert.ok(await until(() => !s.b.link.view()[0].online));
  assert.equal((await s.files.text(s.id)).text, "hello from the desk");
});

test("an id this Mac made is answered here whatever a linked chat says; the door never passes a third Mac's file on", async (t) => {
  const s = await shown(t);
  const p = path.join(tmp(t), "x.txt");
  const h = path.dirname(p); fs.writeFileSync(p, "mine");
  const mine = createChatFiles({ home: h }), id = mine.register(p);
  const f = withLinked(mine, () => ({ has: () => true, text: () => ({ ok: true, text: "theirs" }) }));
  assert.equal((await f.text(id)).text, "mine");
  assert.equal((await s.a.link.call("Laptop", "fileInfo", [s.id])).result.reason, "expired", "the laptop holds a copy, and still answers for its own ids only");
});

test("lib: a file's answer is made new; a name that is not one plain file name is refused", () => {
  const id = "a".repeat(32), ok = { ok: true, id, name: "r.pdf", size: 5, where: "~/x", mtime: 7 };
  assert.deepEqual(L.fileInfoOf({ ...ok, path: "/Users/x" }, id), ok);
  for (const name of ["", ".", "..", "a/b", "a\0b", "a\nb", "x".repeat(256), 5]) assert.equal(L.fileInfoOf({ ...ok, name }, id).ok, false, JSON.stringify(name));
  for (const bad of [{ size: -1 }, { size: 1.5 }, { size: L.FILE_MAX + 1 }, { id: "b".repeat(32) }]) assert.equal(L.fileInfoOf({ ...ok, ...bad }, id).ok, false);
  assert.deepEqual(L.fileInfoOf({ ok: false, reason: "/Users/x" }, id), { ok: false, reason: "failed" });
});
