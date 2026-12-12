"use strict";
// Missive (b) step (2): core tokenfile.js and the missive-inbox add-on's token, pasted in
// Settings › Missive. The token never comes back out: not in a status, an error, a log, or the snapshot's desk.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const TF = require("../../../main/tokenfile");
const K = require("../key");
const A = require("../../../main/addons");

const TOKEN = "missive_pat-AbCdEf0123456789_xyz";
const tmpDir = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "cr-mi-")); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test("tokenfile: a set writes the file 0600 with no temp left; a new store reads it back; clear removes it", async (t) => {
  const dir = tmpDir(t), lines = [];
  const valid = (s) => /^[a-z0-9_-]{8,}$/i.test(s);
  const a = TF.createTokenFile({ dir, name: "x.token", valid, log: (m) => lines.push(m) });
  assert.equal(a.exists(), false);
  assert.equal(a.peek(), null);
  assert.deepEqual(a.set(TOKEN), { ok: true });
  assert.deepEqual(fs.readdirSync(dir), ["x.token"]);
  assert.equal(fs.statSync(path.join(dir, "x.token")).mode & 0o777, 0o600);
  const b = TF.createTokenFile({ dir, name: "x.token", valid });
  assert.deepEqual(await b.load(), { ok: true, token: TOKEN });
  assert.equal(b.state(), "ok");
  assert.deepEqual(b.set("no"), { ok: false, why: "invalid" });
  assert.deepEqual(b.clear(), { ok: true });
  assert.equal(b.exists(), false);
  assert.deepEqual(lines, []);
  assert.throws(() => TF.createTokenFile({ dir, name: "../x", valid }));
});

test("tokenfile: a file others can read, or a link, is refused unread; the logs never hold the token", async (t) => {
  const dir = tmpDir(t), lines = [];
  const valid = () => true;
  fs.writeFileSync(path.join(dir, "x.token"), TOKEN, { mode: 0o644 });
  fs.chmodSync(path.join(dir, "x.token"), 0o644);
  const a = TF.createTokenFile({ dir, name: "x.token", valid, log: (m) => lines.push(m) });
  assert.deepEqual(await a.load(), { ok: false, why: "not-private" });
  assert.equal(a.peek(), null);
  assert.equal(a.state(), "not-private");
  fs.writeFileSync(path.join(dir, "real"), TOKEN, { mode: 0o600 });
  fs.symlinkSync(path.join(dir, "real"), path.join(dir, "y.token"));
  assert.deepEqual(await TF.createTokenFile({ dir, name: "y.token", valid, log: (m) => lines.push(m) }).load(), { ok: false, why: "not-private" });
  assert.ok(lines.length >= 2);
  assert.ok(!lines.join("\n").includes(TOKEN));
});

test("missive-inbox token: pasted (Bearer and spaces dropped), saved in its own file, shown as dots only", async (t) => {
  const dir = tmpDir(t);
  let changes = 0;
  const { desk, tokens } = K.createMissiveKey({ dir, log: () => {}, onChange: () => changes++ });
  assert.deepEqual(desk.view(), { set: false });
  const bad = await desk.setLink("https://example.com/not a token");
  assert.equal(bad.ok, false);
  assert.ok(!bad.error.includes("example"));
  const r = await desk.setLink(`  Bearer ${TOKEN}\n`);
  assert.deepEqual(r, { ok: true, masked: K.MASK });
  assert.ok(changes >= 1);
  assert.equal(tokens.peek(), TOKEN);
  assert.deepEqual(fs.readdirSync(dir), [K.FILE]);
  assert.notEqual(K.FILE, "missive-sidebar.token", "desk keeps its own file");
  const st = desk.status();
  assert.equal(st.set, true);
  assert.ok(!JSON.stringify(st).includes(TOKEN) && !JSON.stringify(desk.view()).includes(TOKEN));
  assert.deepEqual(desk.clear(), { ok: true });
  assert.deepEqual(desk.view(), { set: false });
});

test("missive-inbox: needs nothing in config, and never runs beside desk (the earlier one in config wins)", (t) => {
  const m = A.parseManifest(fs.readFileSync(path.join(A.DIR, "missive-inbox", "manifest.json"), "utf8"), "missive-inbox");
  assert.deepEqual(m.needs, []);
  assert.deepEqual(m.conflicts, ["desk"]);
  const r = A.resolve(["missive-inbox"], {});
  assert.deepEqual(r.on.map((a) => a.name), ["missive-inbox"]);
  // A stand-in desk beside a copy of this add-on's manifest: the real desk add-on is private and may not be here.
  const dir = tmpDir(t);
  for (const n of ["desk", "missive-inbox"]) fs.mkdirSync(path.join(dir, n));
  fs.writeFileSync(path.join(dir, "desk", "manifest.json"), JSON.stringify({ name: "desk", needs: ["appOrigin", "project"], role: "desk" }));
  fs.copyFileSync(path.join(A.DIR, "missive-inbox", "manifest.json"), path.join(dir, "missive-inbox", "manifest.json"));
  const both = A.resolve(["desk", "missive-inbox"], { appOrigin: "https://x", project: "p" }, dir);
  assert.deepEqual(both.on.map((a) => a.name), ["desk"]);
  assert.deepEqual(both.off, [{ name: "missive-inbox", why: "conflicts with desk" }]);
});

test("the shareable missive-inbox add-on never reaches into desk", () => {
  const dir = path.join(A.DIR, "missive-inbox");
  for (const f of fs.readdirSync(dir)) if (f !== "test") assert.ok(!/desk\//.test(fs.readFileSync(path.join(dir, f), "utf8")), f);
});

// Step (4): the list read on both doors, and the page's entry, pane and phone rows.
test("inboxList: the watch's rows on both doors, or the not-set-up answer", async () => {
  const { createStateApi } = require("../../../main/state-api");
  const rows = [{ id: "a", subject: "Hi", author: "Dana", at: 1, guest: false }];
  assert.deepEqual(await createStateApi({ inboxList: () => rows }).inboxList(), { ok: true, items: rows });
  assert.equal((await createStateApi({}).inboxList()).ok, false);
  const { ROUTES } = require("../../../main/phone/routes");
  assert.equal(ROUTES.inboxList.channel, "cr:inbox-list");
  assert.equal(ROUTES.inboxList.passive, true);
});

test("page-inbox: badge with 500+, guest rows say (no access), the phone row is Missive's web link", () => {
  const vm = require("vm");
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const ctx = { esc, panes: [], focusedId: null, ICON: { close: "x" }, P_ICON: { back: "<" }, INBOX: null, CSS: { escape: (s) => s },
    document: { addEventListener() {}, querySelector: () => null }, window: { cr: {} }, Date, Math, Number, String, Array, JSON, encodeURIComponent };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(A.DIR, "missive-inbox", "page-inbox.js"), "utf8") + "\n;this.api={deskTake,inboxEntryHtml,inboxPhoneCards,miListHtml,setRows:(r)=>{miRows=r;}};", ctx);
  const p = ctx.api;
  assert.equal(p.inboxEntryHtml(), "", "no token, no entry");
  p.deskTake({ desk: { set: true }, inbox: { count: 500, more: true, subtitle: "Next: Hello", at: 5 } });
  assert.match(p.inboxEntryHtml(), /ib-n">500\+</);
  assert.match(p.inboxEntryHtml(), /Next: Hello/);
  assert.equal(p.inboxPhoneCards().length, 1);
  p.setRows([{ id: "c1", subject: "", author: "", at: null, guest: true }, { id: "c2", subject: "Quote", author: "Sam", at: Date.now(), guest: false }]);
  const mac = p.miListHtml();
  assert.match(mac, /\(no access\)/);
  assert.match(mac, /data-mi-open="c2"/);
  ctx.window.CR_PHONE = true;
  assert.match(p.miListHtml(), /href="https:\/\/mail\.missiveapp\.com\/#inbox\/conversations\/c2"/);
});

test("Settings: this add-on words its part of the shared page (core names neither the page nor a heading), and its dialog rows carry a chevron", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "renderer.js"), "utf8");
  assert.match(src, /settingsSection\(\{ id: "desk", label: "Inbox", page: "Missive", head: "Inbox in Control Room",/);
  for (const w of ["Missive API token…", "Missive rules…"]) assert.ok(new RegExp("smNav\\([^\\n]*" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(src), w);
  assert.equal(require("../../../lib/settingsmenu").pageOf("desk"), "mail");
});
