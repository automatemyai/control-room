"use strict";
// His own Missive sidebar (SPEC "Missive and Switchboard as one place", item 6): the key (made once, 0600, constant-time
// check, a new key ends the old one, accepted on /missive/ only), the page's headers (framable by Missive only, no
// cookies), the page holding no Mac powers (two writes, lane C's own, from its own origin), and the
// [missive-thread:<uuid>] marker.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const M = require("../lib-sidebar");
const AS = require("../../../lib/aquariumsidebar");
const { createMissiveKey, createMissiveSettings, createMissiveSidebar, createMissiveReplies, HERE_MS } = require("../missive");
const R = require("../lib-replies");
const { createPhoneServer } = require("../../../main/phone/server");
const { createAuth } = require("../../../main/phone/auth");
const { RP_ID, ORIGIN } = require("../../../../test/fixtures/phone-host");
const { ROUTES } = require("../../../main/phone/routes");
const { createStateApi, registerStateIpc } = require("../../../main/state-api");
const { pageHtml, MISSIVE_FILES, handleMissive } = require("../phone-missive");
// A stand-in for a partner add-on's half of the page (createMissiveSidebar's `page`): one script, one sheet, a desk agent.
const PARTNER = { deskAgent: "Assistant", styles: ["/missive/partner.css"], scripts: ["/missive/partner.js"],
  files: { "/missive/partner.js": [path.join(__dirname, "..", "..", "..", "lib", "central.js"), "text/javascript; charset=utf-8"],
    "/missive/partner.css": [path.join(__dirname, "..", "..", "..", "renderer", "files.css"), "text/css; charset=utf-8"] } };

const T1 = "1a2b3c4d-0000-4000-8000-00000000abcd";
const T2 = "99999999-1111-4111-8111-222222222222";
const DESK_TOKEN = "DESKTOKEN-fake-marker-0123456789";

const tmpDir = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "cr-missive-")); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

function request(port, method, p, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: p, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on("error", reject);
    req.end(body === null ? undefined : typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  });
}

const items = {
  C: [
    { kind: "assistant", ts: Date.parse("2026-11-06T13:05:00Z"), text: `**Draft is ready** for the tenant.\n\n[missive-thread:${T1.toUpperCase()}]` },
    { kind: "assistant", ts: Date.parse("2026-11-06T12:00:00Z"), text: `Other thread.\n[missive-thread:${T2}]` },
    { kind: "user", ts: Date.parse("2026-11-06T14:00:00Z"), text: `[missive-thread:${T1}]` }, // his message, not a lane reply
    { kind: "assistant", ts: Date.parse("2026-11-06T14:30:00Z"), text: `Mid-line mention [missive-thread:${T1}] does not count.` },
  ],
  Integrator: [{ kind: "assistant", ts: Date.parse("2026-11-06T15:10:00Z"), text: `[missive-thread:${T1}]\n# Flushed\nThe fix is live.` }],
};
const AGENTS = [{ key: "C", letter: "C", name: "Mail" }, { key: "Integrator", letter: "", name: "Integrator" }];

async function setup(t) {
  const dir = tmpDir(t), logs = [];
  const keys = createMissiveKey({ dir, log: (m) => logs.push(m) });
  const settings = createMissiveSettings({ keys, origin: ORIGIN });
  // Fakes for lane C's routes (main/inboxapi.js, main/sidechat.js): what main would answer, and what the page asked.
  const calls = [];
  const inbox = {
    deskChat: async () => { calls.push(["desk"]); return { ok: true, messages: [{ id: "m1", author: "assistant", body: "Hi", choices: null }] }; },
    batch: async (id) => { calls.push(["batch", id]); return { ok: true, done: [] }; },
    say: async (text, thread, files) => { calls.push(files ? ["say", text, thread, files] : ["say", text, thread]); return { ok: true, instant: { ran: false } }; },
    model: async (thread, model) => { calls.push(["model", thread, model]); return { ok: true, model }; },
    upload: async (thread, { name, type, buf }) => { calls.push(["upload", thread, name, type, buf.length]); return { ok: true, id: "f_1", name, bytes: buf.length }; },
    answer: async (id, choice, skip) => { calls.push(["answer", id, choice, skip]); return { ok: true, instant: { ran: true, landed: true } }; },
    stop: async (thread) => { calls.push(["stop", thread]); return { ok: true }; },
    clear: async (thread) => { calls.push(["agent-clear", thread]); return { ok: true }; },
  };
  const chat = { read: async (id) => { calls.push(["chat", id]); return { ok: true, id, messages: [] }; }, clear: () => calls.push(["clear"]) };
  const noted = [];
  // The + menu's two reads: a Screenshots folder of 14 (one kept, one still in iCloud, one recording) and two saved prompts.
  const shotFile = path.join(dir, "Screenshot A.png");
  fs.writeFileSync(shotFile, "PNGBYTES");
  const shotAt = Date.parse("2026-11-06T15:00:00Z");
  const shots = {
    list: async () => ({ items: [{ name: "Kept.png", at: shotAt, kept: true }, { name: "Cloud.png", at: shotAt, cloud: true }, { name: "Rec.mov", at: shotAt, kind: "video" },
      { name: "Screenshot A.png", at: shotAt, thumb: "data:image/jpeg;base64,AAAA" }, ...Array.from({ length: 10 }, (_, n) => ({ name: `S${n}.png`, at: shotAt - n, thumb: 7 }))] }),
    serve: async (name) => (name === "Screenshot A.png" ? { ok: true, fd: fs.openSync(shotFile, "r"), size: 8 } : { ok: false }),
  };
  const prompts = () => [{ id: "wrap", label: "Wrap up", hint: "Before a flush or leaving", text: "WRAP-TEXT", extra: "never served" }, { id: "hold", label: "Hold", text: "HOLD-TEXT" }];
  const sidebar = createMissiveSidebar({ keys, origin: ORIGIN, inbox, chat, agents: AGENTS, itemsOf: (k) => items[k] || [],
    noteEmail: (thread) => { noted.push(thread); return thread.subject === "full" ? { ok: false, error: "500 open notes is the most. Tick some off first." } : { ok: true, item: { id: "n9", text: "HIS-NOTE-TEXT" } }; },
    skin: () => "dusk", page: PARTNER, shots, prompts, now: () => Date.parse("2026-11-06T16:00:00Z") });
  const auth = createAuth({ rpID: RP_ID, store: { get: () => undefined, set: () => {} }, webauthn: {}, log: (m) => logs.push(m) });
  const api = { snapshot: () => assert.fail("the key opened a phone route") };
  const server = createPhoneServer({ api, auth, mailDoor: (req, res) => handleMissive(req, res, sidebar), port: 0, log: (m) => logs.push(m) });
  const { port } = await server.listen();
  t.after(() => server.close());
  return { dir, logs, keys, settings, port, calls, noted, sidebar };
}

// ---------- the key ----------

test("the key: 32 random bytes base64url, made once, 0600 under the dir, the same on a second read", (t) => {
  const dir = tmpDir(t);
  const a = createMissiveKey({ dir, log: () => {} });
  const k = a.key();
  assert.match(k, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(k, "base64url").length, 32);
  const st = fs.statSync(a.file);
  assert.equal(st.mode & 0o777, 0o600);
  assert.equal(path.dirname(a.file), dir);
  assert.equal(createMissiveKey({ dir, log: () => {} }).key(), k, "read back, not made again");
});

test("the key file readable by others is refused and not used", (t) => {
  const dir = tmpDir(t), logs = [];
  const k = M.newKey();
  fs.writeFileSync(path.join(dir, "missive-sidebar.key"), k, { mode: 0o644 });
  fs.chmodSync(path.join(dir, "missive-sidebar.key"), 0o644);
  const a = createMissiveKey({ dir, log: (m) => logs.push(m) });
  assert.equal(a.check(k), false);
  assert.equal(createMissiveSettings({ keys: a, origin: ORIGIN }).status().ok, false);
  assert.ok(logs.every((l) => !l.includes(k)));
});

test("keyMatches: right, wrong, missing, other lengths; always through crypto.timingSafeEqual", () => {
  const k = M.newKey(), real = crypto.timingSafeEqual;
  let calls = 0;
  crypto.timingSafeEqual = (a, b) => { calls++; return real(a, b); };
  try {
    assert.equal(M.keyMatches(k, k), true);
    assert.equal(M.keyMatches(k.slice(0, -1) + (k.endsWith("A") ? "B" : "A"), k), false);
    assert.equal(M.keyMatches("short", k), false);
    assert.equal(M.keyMatches(k + "x", k), false);
    assert.equal(calls, 4, "every string compare is constant time");
    assert.equal(M.keyMatches(undefined, k), false);
    assert.equal(M.keyMatches(null, k), false);
    assert.equal(M.keyMatches(k, ""), false, "no key saved opens nothing");
  } finally { crypto.timingSafeEqual = real; }
});

// ---------- the routes ----------

test("/missive/: missing or wrong key refused (not framable); the right key serves the page, framable by Missive only, no cookies", async (t) => {
  const ctx = await setup(t);
  const key = ctx.keys.key();
  for (const p of ["/missive/", "/missive/?key=", "/missive/?key=" + M.newKey(), "/missive/?key=" + key.slice(1)]) {
    const r = await request(ctx.port, "GET", p);
    assert.equal(r.status, 401, p);
    assert.match(r.headers["content-security-policy"], /frame-ancestors 'none'/, p);
    assert.ok(!r.text.includes("<iframe"), p);
  }
  const r = await request(ctx.port, "GET", "/missive/?key=" + key);
  assert.equal(r.status, 200);
  assert.equal(r.text, pageHtml("dusk", PARTNER));
  assert.match(r.text, /<html lang="en" data-mail="null" data-skin="dusk" data-fish="\{\}" data-desk="Assistant">/, "his Switchboard theme; no config fish, no table; the partner half's desk agent");
  assert.match(pageHtml("dusk", null), /data-fish="\{\}">/, "no partner half: no desk fish");
  assert.match(pageHtml("dusk", { deskAgent: 'a"<b' }), /data-desk="a&quot;&lt;b">/, "the desk key, attribute-escaped");
  require("../../../lib/aquarium").setAssign({ A: "tang" });
  try { assert.match(pageHtml("dusk", null), /data-fish="\{&quot;A&quot;:&quot;tang&quot;\}"/, "main's fish table, attribute-escaped"); }
  finally { require("../../../lib/aquarium").setAssign({}); }
  const CF = require("../../../lib/chatfiles"), MAIL = require("../mail.json");
  assert.deepEqual(CF.mailAppFrom(MAIL), MAIL, "this add-on's mail.json is a whole definition");
  CF.setMailApp(MAIL);
  try { assert.ok(pageHtml("dusk", null).includes(` data-mail="${JSON.stringify(MAIL).replace(/"/g, "&quot;")}" `), "main's mail app, attribute-escaped, for the page's thread chips"); }
  finally { CF.setMailApp(null); }
  assert.equal(r.headers["cache-control"], "no-store");
  assert.equal(r.headers["referrer-policy"], "no-referrer");
  assert.equal(r.headers["set-cookie"], undefined);
  const csp = r.headers["content-security-policy"];
  assert.equal(/frame-ancestors ([^;]+)$/.exec(csp)[1], "https://integrations.missiveapp.com https://mail.missiveapp.com ionic://localhost");
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /frame-src/, "no website frame: the page frames nothing");
  assert.ok(!r.text.includes("<iframe") && !r.text.includes(DESK_TOKEN));
  assert.match(csp, /connect-src 'self';/);
  assert.match(csp, /script-src 'self' https:\/\/integrations\.missiveapp\.com\/missive\.js;/);
  assert.ok(!r.text.includes(key), "the page never echoes the key");
  // Only GET.
  assert.equal((await request(ctx.port, "POST", "/missive/?key=" + key)).status, 405);
});

test("the reads: key in the X-CR-Key header only; missing, wrong or in the query refused", async (t) => {
  const ctx = await setup(t);
  const key = ctx.keys.key();
  const p = `/missive/api/lanes?thread=${T1}`;
  assert.equal((await request(ctx.port, "GET", p)).status, 401);
  assert.equal((await request(ctx.port, "GET", p, { "X-CR-Key": M.newKey() })).status, 401);
  assert.equal((await request(ctx.port, "GET", `${p}&key=${key}`)).status, 401, "never the query");
  assert.equal((await request(ctx.port, "GET", `${p}&key=${key}`, { "X-CR-Key": key })).status, 401, "a key in the query is refused even with the header");
  const ok = await request(ctx.port, "GET", p, { "X-CR-Key": key });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.ok, true);
  assert.deepEqual(ok.json.items.map((i) => i.key), ["Integrator", "C"]);
  assert.equal(ok.headers["set-cookie"], undefined);
  // Lane C's chats, read through main: never the desk token.
  const d = await request(ctx.port, "GET", "/missive/api/desk", { "X-CR-Key": key });
  assert.deepEqual([d.status, d.json.messages.length], [200, 1]);
  const c = await request(ctx.port, "GET", `/missive/api/chat?thread=${T1.toUpperCase()}`, { "X-CR-Key": key });
  assert.equal(c.json.ok, true);
  assert.deepEqual(ctx.calls.find((x) => x[0] === "chat"), ["chat", T1]);
  assert.equal((await request(ctx.port, "GET", "/missive/api/chat?thread=nope", { "X-CR-Key": key })).json.ok, false);
  assert.equal((await request(ctx.port, "GET", "/missive/api/frame?thread=" + T1, { "X-CR-Key": key })).status, 404, "the frame address is gone");
  for (const x of [d, c]) assert.ok(!x.text.includes(DESK_TOKEN));
  assert.equal((await request(ctx.port, "GET", "/missive/api/other", { "X-CR-Key": key })).status, 404);
  // The agents' steps: key in the header like every read; with no reader wired, none.
  assert.equal((await request(ctx.port, "GET", "/missive/api/steps?of=desk")).status, 401);
  const st = await request(ctx.port, "GET", "/missive/api/steps?of=desk", { "X-CR-Key": key });
  assert.deepEqual([st.status, st.json], [200, { ok: true, steps: [], working: false }]);
  assert.ok(ctx.logs.every((l) => !l.includes(key)), "never logged");
});

test("the key opens nothing outside /missive/: /api/ calls, the event stream and /phone/ stay signed-out", async (t) => {
  const ctx = await setup(t);
  const key = ctx.keys.key();
  for (const p of ["/api/events", `/api/events?key=${key}`, "/app.js", `/app.js?key=${key}`]) {
    const r = await request(ctx.port, "GET", p, { "X-CR-Key": key });
    assert.equal(r.status, 401, p);
    assert.match(r.headers["content-security-policy"], /frame-ancestors 'none'/, p);
  }
  const call = await request(ctx.port, "POST", `/api/snapshot?key=${key}`, { "X-CR-Key": key, Origin: ORIGIN, "X-CR": "1" });
  assert.equal(call.status, 401);
  for (const p of ["/phone/", `/phone/?key=${key}`, `/?key=${key}`]) {
    const r = await request(ctx.port, "GET", p, { "X-CR-Key": key });
    assert.equal(r.status, 200, p);
    assert.ok(r.text.includes("signin"), p + " is the sign-in page, not the app");
    assert.match(r.headers["content-security-policy"], /frame-ancestors 'none'/, p);
    assert.doesNotMatch(r.headers["content-security-policy"], /missiveapp/, p);
  }
});

test("a new key ends the old address at once", async (t) => {
  const ctx = await setup(t);
  const old = ctx.keys.key();
  const before = ctx.settings.status();
  assert.equal(before.url, `${ORIGIN}/missive/?key=${old}`);
  const r = ctx.settings.rotate();
  assert.equal(r.ok, true);
  const now = ctx.keys.key();
  assert.notEqual(now, old);
  assert.equal(r.url, `${ORIGIN}/missive/?key=${now}`);
  assert.equal(fs.readFileSync(ctx.keys.file, "utf8"), now);
  assert.equal(fs.statSync(ctx.keys.file).mode & 0o777, 0o600);
  assert.equal((await request(ctx.port, "GET", "/missive/?key=" + old)).status, 401);
  assert.equal((await request(ctx.port, "GET", `/missive/api/lanes?thread=${T1}`, { "X-CR-Key": old })).status, 401);
  assert.equal((await request(ctx.port, "GET", "/missive/?key=" + now)).status, 200);
});

test("the page's static files need no key and hold no data", async (t) => {
  const ctx = await setup(t);
  assert.deepEqual(Object.keys(MISSIVE_FILES).filter((p) => !p.startsWith("/missive/themes/")).sort(), [
    "/missive/aquarium-draw.js", "/missive/aquarium-scene.js", "/missive/aquarium-sidebar.js", "/missive/aquarium.js", "/missive/central.js", "/missive/chatfiles.js", "/missive/codevalue.js",
    "/missive/files.css", "/missive/files.js", "/missive/marked.js", "/missive/md.js", "/missive/notes.css", "/missive/purify.js", "/missive/sidebar.css", "/missive/sidebar.js",
    "/missive/styles.css", "/missive/ui.js"]);
  // A partner add-on's half is served only when main hands it over.
  for (const p of [...Object.keys(MISSIVE_FILES), ...Object.keys(PARTNER.files), "/missive/themes/studio/tokens.css"]) {
    const r = await request(ctx.port, "GET", p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers["set-cookie"], undefined);
  }
});

// The shared core page: with no partner half it is This thread's lanes, Note this
// email and the tank: no composer, no chat or inbox-view code, and the desk files are not served at all.
test("without the desk half the page has no chat and serves none of its files; a half links only its own files", () => {
  const core = pageHtml("dusk");
  for (const off of ["id=\"comp\"", "<textarea", "inboxview", "sidechat", "files-door", "/missive/chat.js"]) assert.ok(!core.includes(off), "core page holds " + off);
  for (const p of Object.keys(PARTNER.files)) assert.equal(handleMissive({ url: p, method: "GET" }, {}, { page: null }), false, p);
  const stray = pageHtml("dusk", { files: { "/missive/x.js": ["/nope", "text/javascript"] }, styles: ["/missive/y.css"], scripts: ["/missive/x.js", "/missive/sidebar.js", "https://evil.example/a.js"] });
  assert.deepEqual([...stray.matchAll(/<script src="(\/missive\/[^"]*)"/g)].map((m) => m[1]).filter((u) => u === "/missive/x.js" || u === "/missive/sidebar.js"), ["/missive/sidebar.js", "/missive/x.js"]);
  assert.ok(!stray.includes("evil.example") && !stray.includes("/missive/y.css"));
});

// ---------- the page holds no powers ----------

test("the core page holds no Mac powers: its three reads and writes under /missive/api/ only, no frames, no phone API, no storage", () => {
  const js = fs.readFileSync(path.join(__dirname, "..", "door-sidebar.js"), "utf8");
  const html = pageHtml("dusk");
  const all = html + js;
  for (const hook of ["window.cr", "EventSource", "/phone/api", "shim.js", "__Host-cr", "\"X-CR\":", "localStorage", "sessionStorage",
    "document.cookie", "credentials: \"include\"", "postMessage", "<iframe", "runStart", "runPrepare", "accountSwitch", "restart",
    "browserFrame", "deskSetLink", "token=", "tokens.peek", "deskToken"]) {
    assert.ok(!all.includes(hook), "the sidebar page holds " + hook);
  }
  const apis = [...all.matchAll(/["'](\/[a-z][^"'?]*)/g)].map((m) => m[1]).filter((p) => p.includes("/api"));
  assert.deepEqual([...new Set(apis)].sort(), ["/missive/api/here", "/missive/api/lanes", "/missive/api/note", "/missive/api/replied"]);
  // No mode button and no + menu of its own: a partner half adds a composer, never this page.
  for (const off of ["data-mode", "modeSwitch", "nextMode", "data-ps-open", "plusRoot(", "data-pm-cmd", "data-pm-note"]) assert.ok(!js.includes(off), "the sidebar page holds " + off);
  assert.match(js, /credentials: "omit"/);
  assert.match(js, /"X-CR-Key": KEY/);
  // The only scripts: Missive's own and ours, all served from /missive/.
  assert.deepEqual([...html.matchAll(/<script src="([^"]*)"/g)].map((m) => m[1]), ["https://integrations.missiveapp.com/missive.js",
    "/missive/marked.js", "/missive/purify.js", "/missive/codevalue.js", "/missive/md.js", "/missive/ui.js", "/missive/chatfiles.js", "/missive/central.js",
    "/missive/sidebar.js", "/missive/files.js", "/missive/aquarium.js", "/missive/aquarium-sidebar.js", "/missive/aquarium-draw.js", "/missive/aquarium-scene.js"]);
  // Opening a lane only navigates: controlroom://<target> on the Mac, /phone/#open=<target> on the phone, and the only
  // target is lane/<key> (SPEC "Deep links").
  assert.match(js, /"\/phone\/#open=" \+ target : "controlroom:\/\/" \+ target/);
  assert.deepEqual([...new Set([...js.matchAll(/openTarget\("([^"]*)"/g)].map((m) => m[1]))].sort(), ["lane/"]);
});

// A call Missive does not document is a silent no-op behind its typeof guard (`openConversations`, 2026-12-28: a tap on
// a related thread did nothing). Names from Missive's JavaScript API page, read 2026-12-28.
test("the sidebar calls only methods Missive documents; a thread opens through navigate", () => {
  const js = fs.readFileSync(path.join(__dirname, "..", "door-sidebar.js"), "utf8");
  const documented = ["reload", "search", "alert", "navigate", "on", "openForm", "closeForm", "openSelf", "closeSelf", "openURL",
    "openContextMenu", "setActions", "setAsUtility", "setPermissions", "storeGet", "storeSet", "respondToMessage", "initiateCallback",
    "fetchConversations", "fetchMessages", "fetchUsers", "fetchLabels", "createConversation", "archive", "trash", "moveToInbox",
    "comment", "createTask", "addLabels", "removeLabels", "close", "reopen", "assign", "addAssignees", "removeAssignees", "setColor",
    "setDescription", "setSubject", "compose", "composeInConversation", "reply", "forward", "insertText", "insertHtml", "writeToClipboard"];
  const called = [...new Set([...js.matchAll(/\bM\.([A-Za-z]+)\b/g)].map((m) => m[1]))];
  assert.ok(called.length, "the scan found no Missive call");
  for (const name of called) assert.ok(documented.includes(name), "Missive documents no " + name);
  assert.match(js, /M\.navigate\(\{ conversationId: id \}\)/);
});

test("Aquarium sidebar: shared species, bounded calm frame rate and desktop-coordinate paths without new data", () => {
  const fry = "thread:" + T1;
  assert.deepEqual(AS.keysFor(null, ["C", "C", "G", null], "Assistant"), ["Assistant", "C", "G"]);
  assert.deepEqual(AS.keysFor(T1.toUpperCase(), ["A", "B", "D", "E", "F", "G"], "Assistant"), ["Assistant", fry, "A", "B", "D"], "desk fish and the thread's own fry");
  assert.deepEqual(AS.keysFor("nope", [], "Assistant"), ["Assistant"], "no fry without a real thread id");
  assert.deepEqual(AS.keysFor(T1, ["C"]), [fry, "C"], "no partner page half: no desk fish");
  assert.deepEqual(AS.keysFor(null, [], ""), [], "an empty desk key is none");
  assert.equal(AS.threadKey(T1), fry, "the Missive window's key for the same thread");
  assert.equal(AS.openKey("thread", T1, "Assistant"), fry);
  assert.equal(AS.openKey("desk", T1, "Assistant"), "Assistant", "Desk tab: the desk fish is the near one");
  assert.equal(AS.openKey("thread", null, "Assistant"), "Assistant");
  assert.equal(AS.openKey("desk", T1), null, "no desk agent: nothing near on Desk");
  assert.deepEqual(AS.worldPoint(12, 9, { screenX: 1920, screenY: 30 }), { x: 1932, y: 39 });
  // Moving Missive's window never jumps a fish or runs one backwards: its share of the phase eases under the slowest swim rate.
  assert.equal(AS.easePhase(NaN, 4.2, 0.016), 4.2, "first frame: where the window is");
  assert.ok(Math.abs(AS.easePhase(1, 3, 0.5) - 1.015) < 1e-9); assert.ok(Math.abs(AS.easePhase(1, -3, 0.5) - 0.985) < 1e-9);
  assert.equal(AS.easePhase(1, 1.001, 0.5), 1.001, "arrives, never overshoots"); assert.equal(AS.easePhase(1, 3, 0), 1);
  assert.match(fs.readFileSync(path.join(__dirname, "../door-aquarium.js"), "utf8"), /phase = t \* \(0\.07 \+ f\.seed \* 0\.025\) \+ winPhase \+/);
  assert.equal(AS.fpsFor({ hidden: true, fish: 5 }), 0);
  assert.equal(AS.fpsFor({ reduced: true, fish: 5 }), 1);
  assert.equal(AS.fpsFor({ fish: 1 }), 30);
  assert.equal(AS.fpsFor({ fish: 3 }), 60);
  const js = fs.readFileSync(path.join(__dirname, "..", "door-aquarium.js"), "utf8");
  for (const power of ["fetch(", "XMLHttpRequest", "WebSocket", "EventSource", "postMessage", "localStorage", "sessionStorage", "document.cookie", "Missive."]) {
    assert.ok(!js.includes(power), "decorative scene holds no " + power);
  }
  // Reduced motion draws one still frame and does not schedule another.
  assert.match(js, /if \(media\.matches\) \{ draw\(0\); last = 0; return; \}/);
  // Focus: the Mac's near/far rule and its eased change; reduced motion places the fish at once.
  assert.match(js, /A\.focusOf\(f\.key, open\)/);
  assert.match(js, /media\.matches \? A\.focusEase\(null, to, 0\)/);
});

test("the writes: key in the header, the page's own Origin, a JSON body; each reaches lane C's say/answer once", async (t) => {
  const ctx = await setup(t);
  const key = ctx.keys.key();
  const ok = { "X-CR-Key": key, Origin: ORIGIN, "Content-Type": "application/json" };
  const say = { thread: T1.toUpperCase(), text: "  Draft the reply  " };
  const said = () => ctx.calls.filter((c) => c[0] === "say").length;
  assert.equal((await request(ctx.port, "POST", "/missive/api/say", { Origin: ORIGIN, "Content-Type": "application/json" }, say)).status, 401);
  assert.equal((await request(ctx.port, "POST", "/missive/api/say", { ...ok, "X-CR-Key": M.newKey() }, say)).status, 401);
  assert.equal((await request(ctx.port, "POST", `/missive/api/say?key=${key}`, ok, say)).status, 401, "never the query");
  for (const o of [null, "https://evil.example", "https://integrations.missiveapp.com"]) {
    const h = { ...ok }; if (o) h.Origin = o; else delete h.Origin;
    const r = await request(ctx.port, "POST", "/missive/api/say", h, say);
    assert.equal(r.status, 403, String(o));
    assert.match(r.headers["content-security-policy"], /frame-ancestors 'none'/);
  }
  assert.equal((await request(ctx.port, "POST", "/missive/api/say", { ...ok, "Content-Type": "text/plain" }, say)).status, 403, "JSON only");
  assert.equal((await request(ctx.port, "POST", "/missive/api/say", ok, "not json")).status, 400);
  assert.equal(said(), 0, "nothing refused reached lane C");
  // A JSON body the sidebar cannot send: answered, not passed on.
  const bad = await request(ctx.port, "POST", "/missive/api/say", ok, { thread: "nope", text: "x" });
  assert.deepEqual([bad.status, bad.json.ok], [200, false]);
  assert.equal(said(), 0);
  // The real ones.
  const s = await request(ctx.port, "POST", "/missive/api/say", ok, say);
  assert.deepEqual([s.status, s.json.ok], [200, true]);
  assert.equal((await request(ctx.port, "POST", "/missive/api/say", ok, { thread: null, text: "Desk please" })).json.ok, true);
  assert.equal((await request(ctx.port, "POST", "/missive/api/answer", ok, { id: "ask-1", choice: "Yes", skip: [T2, "x"] })).json.ok, true);
  assert.equal((await request(ctx.port, "POST", "/missive/api/stop", ok, { thread: T1.toUpperCase() })).json.ok, true);
  assert.equal((await request(ctx.port, "POST", "/missive/api/stop", ok, { thread: null })).json.ok, true, "the desk");
  assert.equal((await request(ctx.port, "POST", "/missive/api/stop", ok, { thread: "nope" })).json.ok, false, "not passed on");
  assert.deepEqual(ctx.calls, [["say", "Draft the reply", T1], ["clear"], ["say", "Desk please", null], ["clear"],
    ["answer", "ask-1", "Yes", [T2]], ["clear"], ["stop", T1], ["clear"], ["stop", null], ["clear"]]);
  // Writes are POST only, reads GET only.
  assert.equal((await request(ctx.port, "GET", "/missive/api/say", { "X-CR-Key": key })).status, 404);
  assert.equal((await request(ctx.port, "PUT", "/missive/api/say", ok, say)).status, 405);
  assert.equal((await request(ctx.port, "POST", "/missive/api/desk", ok, {})).status, 405);
  assert.ok(ctx.logs.every((l) => !l.includes(key) && !l.includes("Draft the reply")), "never the key or his words in a log");
});

// ---------- the composer's controls (lane C's doors, 2026-11-19) ----------

test("the controls' arguments: files on a say, a model pick, an attached file; anything else refused whole", () => {
  assert.deepEqual(M.sayArgs({ thread: null, text: " Look ", files: ["f_1", "a.b-2"] }), { thread: null, text: "Look", files: ["f_1", "a.b-2"] });
  assert.deepEqual(M.sayArgs({ thread: null, text: "Look", files: [] }), { thread: null, text: "Look" });
  assert.deepEqual(M.sayArgs({ thread: null, text: "Look", files: null }), { thread: null, text: "Look" });
  for (const files of ["f_1", [1], ["a/b"], [""], ["x".repeat(129)], Array(M.MAX_FILES + 1).fill("f")]) assert.equal(M.sayArgs({ thread: null, text: "Look", files }), null, JSON.stringify(files));
  assert.equal(M.sayArgs({ thread: null, text: "  ", files: ["f_1"] }), null, "files alone are not a message");
  assert.deepEqual(M.modelArgs({ thread: null, model: "opus" }), { thread: null, model: "opus" });
  assert.deepEqual(M.modelArgs({ thread: T1.toUpperCase(), model: "sonnet" }), { thread: T1, model: "sonnet" });
  for (const b of [null, { thread: null }, { thread: null, model: "haiku" }, { thread: null, model: "claude-opus-5-5" }, { thread: null, model: ["opus"] }, { thread: "nope", model: "opus" }]) assert.equal(M.modelArgs(b), null, JSON.stringify(b));
  assert.deepEqual(M.uploadArgs({ thread: null, name: "a/b\\..\\Bill.PDF", bytes: 10 }), { thread: null, name: "Bill.PDF", type: "application/pdf" });
  assert.deepEqual(M.uploadArgs({ thread: "", name: "a\u0000b.txt", bytes: 1 }), { thread: null, name: "ab.txt", type: "text/plain" });
  assert.deepEqual(M.uploadArgs({ thread: T1.toUpperCase(), name: "p.JPG", bytes: M.MAX_FILE_BYTES }), { thread: T1, name: "p.JPG", type: "image/jpeg" });
  for (const a of [{ thread: null, name: "x.exe", bytes: 5 }, { thread: null, name: "noending", bytes: 5 }, { thread: null, name: "", bytes: 5 }, { thread: null, name: "a.png", bytes: 0 },
    { thread: null, name: "a.png", bytes: 1.5 }, { thread: null, name: "a.png", bytes: M.MAX_FILE_BYTES + 1 }, { thread: "nope", name: "a.png", bytes: 5 }]) assert.equal(M.uploadArgs(a), null, JSON.stringify(a));
});

test("the controls' routes: key, the page's Origin and the right body; each reaches lane C's door once, a bad one never", async (t) => {
  const ctx = await setup(t);
  const key = ctx.keys.key();
  const ok = { "X-CR-Key": key, Origin: ORIGIN, "Content-Type": "application/json" };
  const up = { "X-CR-Key": key, Origin: ORIGIN, "Content-Type": "application/octet-stream", "X-CR-Name": encodeURIComponent("Röof photo.png") };
  const bytes = Buffer.from("hello");
  const pick = { thread: null, model: "opus" };
  assert.equal((await request(ctx.port, "POST", "/missive/api/model", { Origin: ORIGIN, "Content-Type": "application/json" }, pick)).status, 401);
  assert.equal((await request(ctx.port, "POST", "/missive/api/model", { ...ok, Origin: "https://evil.example" }, pick)).status, 403);
  assert.equal((await request(ctx.port, "POST", "/missive/api/model", { ...ok, "Content-Type": "application/octet-stream" }, "x")).status, 403);
  assert.equal((await request(ctx.port, "GET", "/missive/api/model", { "X-CR-Key": key })).status, 404);
  assert.equal((await request(ctx.port, "POST", "/missive/api/clear", { ...ok, Origin: "https://evil.example" }, { thread: null })).status, 403);
  assert.equal((await request(ctx.port, "POST", "/missive/api/upload", { ...up, "X-CR-Key": M.newKey() }, bytes)).status, 401);
  assert.equal((await request(ctx.port, "POST", `/missive/api/upload?key=${key}`, up, bytes)).status, 401, "never the query");
  assert.equal((await request(ctx.port, "POST", "/missive/api/upload", { ...up, Origin: "https://evil.example" }, bytes)).status, 403);
  assert.equal((await request(ctx.port, "POST", "/missive/api/upload", { ...up, "Content-Type": "application/json" }, bytes)).status, 403, "bytes only");
  assert.equal((await request(ctx.port, "POST", "/missive/api/upload", { ...up, "Content-Type": "multipart/form-data; boundary=x" }, bytes)).status, 403);
  assert.equal((await request(ctx.port, "POST", "/missive/api/upload", up, Buffer.alloc(0))).status, 400, "an empty file");
  const big = await request(ctx.port, "POST", "/missive/api/upload", up, Buffer.alloc((10 << 20) + 1));
  assert.deepEqual([big.status, big.json.ok], [200, false]);
  assert.match(big.json.error, /too big/);
  for (const [p, h] of [["/missive/api/upload?thread=nope", up], ["/missive/api/upload", { ...up, "X-CR-Name": "run.exe" }], ["/missive/api/upload", { ...up, "X-CR-Name": "%E0%A4%A" }],
    ["/missive/api/upload", { "X-CR-Key": key, Origin: ORIGIN, "Content-Type": "application/octet-stream" }]]) {
    const r = await request(ctx.port, "POST", p, h, bytes);
    assert.deepEqual([r.status, r.json.ok], [200, false], p + " " + h["X-CR-Name"]);
  }
  for (const b of [{ thread: null, model: "haiku" }, { thread: "nope", model: "opus" }, { thread: null }]) assert.equal((await request(ctx.port, "POST", "/missive/api/model", ok, b)).json.ok, false);
  assert.equal((await request(ctx.port, "POST", "/missive/api/say", ok, { thread: null, text: "x", files: ["a/b"] })).json.ok, false);
  assert.equal((await request(ctx.port, "POST", "/missive/api/clear", ok, { thread: "nope" })).json.ok, false);
  assert.deepEqual(ctx.calls, [], "nothing refused reached lane C");
  // The real ones.
  const u = await request(ctx.port, "POST", `/missive/api/upload?thread=${T1.toUpperCase()}`, up, bytes);
  assert.deepEqual(u.json, { ok: true, id: "f_1", name: "Röof photo.png", bytes: 5 });
  assert.equal((await request(ctx.port, "POST", "/missive/api/upload", { ...up, "X-CR-Name": "notes.csv" }, bytes)).json.ok, true, "the desk");
  assert.deepEqual((await request(ctx.port, "POST", "/missive/api/model", ok, { thread: T1.toUpperCase(), model: "fable" })).json, { ok: true, model: "fable" });
  assert.equal((await request(ctx.port, "POST", "/missive/api/model", ok, { thread: null, model: "sonnet" })).json.ok, true);
  assert.deepEqual((await request(ctx.port, "POST", "/missive/api/clear", ok, { thread: T1.toUpperCase() })).json, { ok: true });
  assert.equal((await request(ctx.port, "POST", "/missive/api/clear", ok, { thread: null })).json.ok, true, "the desk");
  assert.equal((await request(ctx.port, "POST", "/missive/api/say", ok, { thread: T1, text: "See these", files: ["f_1"] })).json.ok, true);
  assert.deepEqual(ctx.calls, [["upload", T1, "Röof photo.png", "image/png", 5], ["upload", null, "notes.csv", "text/csv", 5], ["model", T1, "fable"], ["model", null, "sonnet"], ["agent-clear", T1], ["agent-clear", null],
    ["say", "See these", T1, ["f_1"]], ["clear"]]);
  assert.ok(ctx.logs.every((l) => !l.includes(key) && !l.includes("See these") && !l.includes("photo")), "never the key, his words or a file's name in a log");
});

test("the + menu's Screenshots and Prompts: two reads with the key, one write that sends a name and never bytes", async (t) => {
  const ctx = await setup(t);
  const key = ctx.keys.key();
  const ok = { "X-CR-Key": key, Origin: ORIGIN, "Content-Type": "application/json" };
  for (const p of ["/missive/api/shots", "/missive/api/prompts"]) {
    assert.equal((await request(ctx.port, "GET", p)).status, 401);
    assert.equal((await request(ctx.port, "GET", `${p}?key=${key}`)).status, 401, "never the query");
  }
  // The newest 8 top-level pictures: never a kept one, one still in iCloud, or a recording.
  const s = (await request(ctx.port, "GET", "/missive/api/shots", { "X-CR-Key": key })).json;
  assert.equal(s.ok, true);
  assert.deepEqual(s.items.map((i) => i.name), ["Screenshot A.png", "S0.png", "S1.png", "S2.png", "S3.png", "S4.png", "S5.png", "S6.png"]);
  assert.deepEqual(Object.keys(s.items[0]), ["name", "when", "thumb"]);
  assert.equal(s.items[0].thumb, "data:image/jpeg;base64,AAAA");
  assert.equal(typeof s.items[0].when, "string");
  assert.equal(s.items[1].thumb, null, "a thumbnail that is not a string is dropped");
  const p = (await request(ctx.port, "GET", "/missive/api/prompts", { "X-CR-Key": key })).json;
  assert.deepEqual(p, { ok: true, items: [{ id: "wrap", label: "Wrap up", hint: "Before a flush or leaving", text: "WRAP-TEXT" }, { id: "hold", label: "Hold", hint: "", text: "HOLD-TEXT" }] });
  // The write: the key, the page's Origin, JSON.
  const one = { thread: null, name: "Screenshot A.png" };
  assert.equal((await request(ctx.port, "POST", "/missive/api/shot", { Origin: ORIGIN, "Content-Type": "application/json" }, one)).status, 401);
  assert.equal((await request(ctx.port, "POST", "/missive/api/shot", { ...ok, Origin: "https://evil.example" }, one)).status, 403);
  assert.equal((await request(ctx.port, "POST", "/missive/api/shot", { ...ok, "Content-Type": "application/octet-stream" }, "x")).status, 403);
  assert.equal((await request(ctx.port, "GET", "/missive/api/shot", { "X-CR-Key": key })).status, 404);
  for (const b of [{ thread: null, name: "Rec.mov" }, { thread: null, name: "../Screenshot A.png" }, { thread: null, name: "Keep/Screenshot A.png" }, { thread: "nope", name: "Screenshot A.png" },
    { thread: null, name: "Gone.png" }, { thread: null }]) assert.equal((await request(ctx.port, "POST", "/missive/api/shot", ok, b)).json.ok, false, JSON.stringify(b));
  assert.deepEqual(ctx.calls, [], "nothing refused reached lane C");
  assert.deepEqual((await request(ctx.port, "POST", "/missive/api/shot", ok, { thread: T1.toUpperCase(), name: "Screenshot A.png" })).json, { ok: true, id: "f_1", name: "Screenshot A.png", bytes: 8 });
  assert.deepEqual(ctx.calls, [["upload", T1, "Screenshot A.png", "image/png", 8]]);
  // With nothing behind them: off, never thrown.
  const off = createMissiveSidebar({ keys: { check: () => true }, origin: ORIGIN, inbox: {}, chat: null, agents: [], itemsOf: () => [] });
  assert.equal((await off.shots()).ok, false);
  assert.equal((await off.shot(one)).ok, false);
  assert.deepEqual(off.prompts(), { ok: true, items: [] });
  const noDoor = createMissiveSidebar({ keys: { check: () => true }, origin: ORIGIN, inbox: {}, chat: null, agents: [], itemsOf: () => [], shots: { list: async () => ({ items: [] }), serve: async () => assert.fail("read with no upload door") } });
  assert.equal((await noDoor.shot(one)).ok, false);
});

test("Note this email: key, the page's Origin and a JSON body; ADD-ONLY, the answer never carries a note", async (t) => {
  const ctx = await setup(t);
  const key = ctx.keys.key();
  const ok = { "X-CR-Key": key, Origin: ORIGIN, "Content-Type": "application/json" };
  const body = { thread: T1.toUpperCase(), subject: "Re: Roof quote" };
  assert.equal((await request(ctx.port, "POST", "/missive/api/note", { Origin: ORIGIN, "Content-Type": "application/json" }, body)).status, 401);
  assert.equal((await request(ctx.port, "POST", `/missive/api/note?key=${key}`, ok, body)).status, 401, "never the query");
  assert.equal((await request(ctx.port, "POST", "/missive/api/note", { ...ok, Origin: "https://evil.example" }, body)).status, 403);
  assert.equal((await request(ctx.port, "POST", "/missive/api/note", { ...ok, "Content-Type": "text/plain" }, body)).status, 403);
  assert.equal((await request(ctx.port, "POST", "/missive/api/note", ok, "not json")).status, 400);
  for (const bad of [{ thread: "nope", subject: "x" }, { subject: "x" }, { thread: null }]) {
    assert.deepEqual((await request(ctx.port, "POST", "/missive/api/note", ok, bad)).json, { ok: false, error: "Not a thread." });
  }
  assert.deepEqual(ctx.noted, [], "nothing refused reached his list");
  const r = await request(ctx.port, "POST", "/missive/api/note", ok, body);
  assert.deepEqual([r.status, r.json], [200, { ok: true }]);
  assert.ok(!r.text.includes("HIS-NOTE-TEXT") && !r.text.includes("n9"), "the answer is ok alone");
  assert.deepEqual((await request(ctx.port, "POST", "/missive/api/note", ok, { thread: T2, subject: 7 })).json, { ok: true });
  assert.deepEqual((await request(ctx.port, "POST", "/missive/api/note", ok, { thread: T2, subject: "full" })).json,
    { ok: false, error: "500 open notes is the most. Tick some off first." });
  assert.deepEqual(ctx.noted, [{ id: T1, subject: "Re: Roof quote" }, { id: T2, subject: "" }, { id: T2, subject: "full" }]);
  // No read of his notes through this door, by any method or name.
  assert.equal((await request(ctx.port, "GET", "/missive/api/note", { "X-CR-Key": key })).status, 404);
  for (const p of ["/missive/api/notes", "/missive/api/note?thread=" + T1]) assert.equal((await request(ctx.port, "GET", p, { "X-CR-Key": key })).status, 404, p);
  assert.equal((await request(ctx.port, "POST", "/missive/api/notes", ok, {})).status, 405);
  const src = fs.readFileSync(path.join(__dirname, "..", "missive.js"), "utf8");
  assert.ok(!/notes\.(view|item|counts)|\.notes\(/.test(src), "main's sidebar holds no read of the notes store");
  const off = createMissiveSidebar({ keys: { check: () => true }, origin: ORIGIN, inbox: {}, chat: null, agents: [], itemsOf: () => [] });
  assert.deepEqual(off.note({ thread: T1, subject: "x" }), { ok: false, error: "Notes are off." });
});

test("a tap or key in the page: POST /missive/api/here marks him looking for 5 minutes, reads nothing", async (t) => {
  let at = 1000;
  const sb = createMissiveSidebar({ keys: { check: () => true }, origin: ORIGIN, inbox: { deskChat: async () => assert.fail("here read the desk") },
    chat: { read: async () => assert.fail("here read a chat") }, agents: [], itemsOf: () => [], now: () => at });
  assert.equal(sb.looking(), false, "never tapped: not looking");
  assert.deepEqual(sb.here(), { ok: true });
  assert.equal(sb.looking(), true);
  at += HERE_MS - 1; assert.equal(sb.looking(), true);
  at += 1; assert.equal(sb.looking(), false, "5 minutes after the last tap: not looking");
  // The route: the key in the header, the page's Origin and a JSON body, like every write.
  const ctx = await setup(t);
  const key = ctx.keys.key();
  const ok = { "X-CR-Key": key, Origin: ORIGIN, "Content-Type": "application/json" };
  assert.equal((await request(ctx.port, "POST", "/missive/api/here", { Origin: ORIGIN, "Content-Type": "application/json" }, {})).status, 401);
  assert.equal((await request(ctx.port, "POST", "/missive/api/here", { ...ok, Origin: "https://evil.example" }, {})).status, 403);
  assert.equal(ctx.sidebar.looking(), false, "a refused call marks nothing");
  assert.deepEqual((await request(ctx.port, "POST", "/missive/api/here", ok, {})).json, { ok: true });
  assert.equal(ctx.sidebar.looking(), true);
  assert.deepEqual(ctx.calls, [], "here reached none of lane C's doors");
  // The page reports a tap at most once a minute, and the first after a quiet spell reads again at once.
  const js = fs.readFileSync(path.join(__dirname, "..", "door-sidebar.js"), "utf8");
  assert.match(js, /\["pointerdown", "keydown"\]\.forEach/);
  assert.match(js, /if \(r && r\.ok && fresh\) tick\(true\)/);
});

test("the controls with no door behind them: answered off, never thrown", async () => {
  const off = createMissiveSidebar({ keys: { check: () => true }, origin: ORIGIN, inbox: {}, chat: null, agents: [], itemsOf: () => [] });
  for (const r of [await off.model({ thread: null, model: "opus" }), await off.upload({ thread: null, name: "a.png", buf: Buffer.from("x") }),
    await off.upload({ thread: null, name: "a.png", buf: "not bytes" }), await off.clear({ thread: null })]) assert.equal(r.ok, false);
});

test("Settings' address and new key: the app window's IPC only, never a phone route", async () => {
  assert.ok(!("mailSidebar" in ROUTES) && !("mailSidebarRotate" in ROUTES));
  const handlers = {};
  const ipc = { handle: (ch, fn) => { handlers[ch] = fn; }, on: () => {} };
  const api = createStateApi({ mailSettings: { status: () => ({ ok: true, url: "u" }), rotate: () => ({ ok: true, url: "v" }) } });
  registerStateIpc(ipc, api, { fromApp: (e) => e === "app" });
  assert.deepEqual(await handlers["cr:mail-sidebar"]("app"), { ok: true, url: "u" });
  assert.deepEqual(await handlers["cr:mail-sidebar-rotate"]("app"), { ok: true, url: "v" });
  assert.equal((await handlers["cr:mail-sidebar"]("other")).ok, false);
  assert.equal((await handlers["cr:mail-sidebar-rotate"]("other")).ok, false);
});

// ---------- the marker ----------

test("the marker: a line of its own, any case; lane replies only, newest first, first line without the marker", () => {
  assert.deepEqual([...M.threadsIn(`a\n  [missive-thread:${T1.toUpperCase()}]  \nb`)], [T1]);
  assert.deepEqual([...M.threadsIn(`see [missive-thread:${T1}] here`)], []);
  assert.deepEqual([...M.threadsIn(`[missive-thread:not-a-uuid]`)], []);
  assert.equal(M.firstLine(`[missive-thread:${T1}]\n\n## **Draft** ready\nmore`), "Draft ready");
  // The marker with its subject after the uuid names the same thread, and is never the reply's first line.
  assert.deepEqual([...M.threadsIn(`a\n[missive-thread:${T1} Re: [EXT] rent]\nb`)], [T1]);
  assert.deepEqual([...M.threadsIn(`[missive-thread:${T1}Subject]`)], []);
  assert.equal(M.firstLine(`[missive-thread:${T1} Onboarding: 123 Main St]\nDraft ready`), "Draft ready");
  const got = M.lanesOnThread(T1, { agents: [{ key: "C", name: "C Mail" }, { key: "Integrator", name: "Integrator" }],
    itemsOf: (k) => items[k] || [], now: Date.parse("2026-11-06T16:00:00Z") });
  assert.deepEqual(got.map((g) => [g.key, g.name, g.line, g.time]), [
    ["Integrator", "Integrator", "Flushed", "9:10 AM"],
    ["C", "C Mail", "Draft is ready for the tenant.", "7:05 AM"],
  ]);
  assert.deepEqual(M.lanesOnThread(T2, { agents: [{ key: "C", name: "C" }], itemsOf: (k) => items[k] || [] }).length, 1);
  assert.deepEqual(M.lanesOnThread("nope", { agents: [{ key: "C", name: "C" }], itemsOf: (k) => items[k] || [] }), []);
  assert.deepEqual(M.lanesOnThread(T1, { agents: [{ key: "D", name: "D" }], itemsOf: () => [] }), [], "none: the quiet state");
  assert.equal(M.centralTime(Date.parse("2026-11-05T15:00:00Z"), Date.parse("2026-11-06T16:00:00Z")), "Nov 5, 9:00 AM");
});

// ---------- Replied ----------

test("Replied: answered = an assistant message after HIS message (found by its words' hash), in the chat's order", () => {
  const e = { id: T1, hash: R.hashOf("  Draft the reply "), at: 0 };
  const u = (body) => ({ author: "user", body }), a = (at) => ({ author: "assistant", body: "ok", createdAt: at });
  assert.deepEqual(R.stateOf(e, []), { state: "working" });
  assert.deepEqual(R.stateOf(e, [u("earlier"), a("2026-11-12T10:00:00Z")]), { state: "working" }, "an older answer before his message shows");
  assert.deepEqual(R.stateOf(e, [u("earlier"), a("x"), u("Draft the reply")]), { state: "working" });
  assert.deepEqual(R.stateOf(e, [u("Draft the reply"), { author: "system", body: "Lane E drafted a reply" }, a("2026-11-12T16:40:00Z")]),
    { state: "replied", at: "2026-11-12T16:40:00Z" });
  assert.deepEqual(R.stateOf(e, [u("Draft the reply"), a("t1"), u("Draft the reply")]), { state: "working" }, "the same words again: the last one counts");
});

test("Replied: kept 24 h, at most 12, one per thread, newest first; a bad file reads as none", () => {
  const now = Date.parse("2026-11-12T16:00:00Z");
  let l = R.track([], T1, "a", now - 1000);
  l = R.track(l, T2, "b", now);
  l = R.track(l, T1, "c", now + 5);
  assert.deepEqual(l.map((x) => x.id), [T1, T2]);
  assert.equal(l[0].hash, R.hashOf("c"));
  assert.ok(!JSON.stringify(l).includes("\"c\""), "never his words");
  assert.deepEqual(R.clean(l, now + R.KEEP_MS + 10), []);
  assert.deepEqual(R.clean("nope", now), []);
  const many = Array.from({ length: 20 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, hash: R.hashOf(String(i)), at: now - i }));
  assert.equal(R.clean(many, now).length, R.MAX_KEEP);
});

test("Replied: his send tracks the thread (0600 file), the list reads only, and opening the thread's chat takes it off", async (t) => {
  const dir = tmpDir(t);
  let now = Date.parse("2026-11-12T16:00:00Z");
  const replies = createMissiveReplies({ dir, now: () => now, log: () => {} });
  const chats = { [T1]: [], [T2]: [] };
  const chat = { read: async (id) => ({ ok: true, messages: chats[id] }), clear: () => {} };
  const inbox = { say: async () => ({ ok: true }) };
  const sb = createMissiveSidebar({ keys: { check: () => true }, origin: ORIGIN, inbox, chat, agents: [], itemsOf: () => [], replies });
  await sb.say({ thread: T1, text: "Draft the reply" });
  await sb.say({ thread: T2, text: "Look at this" });
  await sb.say({ thread: null, text: "Desk" });
  assert.equal(fs.statSync(path.join(dir, "missive-replies.json")).mode & 0o777, 0o600);
  assert.ok(!fs.readFileSync(path.join(dir, "missive-replies.json"), "utf8").includes("Draft the reply"));
  assert.deepEqual(await sb.replied(), { ok: true, replied: [], working: 2 });
  chats[T1] = [{ author: "user", body: "Draft the reply" }, { author: "assistant", body: "Done", createdAt: "2026-11-12T16:05:00Z" }];
  assert.deepEqual(await sb.replied(), { ok: true, replied: [{ id: T1, at: "2026-11-12T16:05:00Z" }], working: 1 });
  assert.equal((await sb.replied()).replied.length, 1, "the list never marks it seen");
  // A restart reads the same file.
  const again = createMissiveSidebar({ keys: { check: () => true }, origin: ORIGIN, inbox, chat, agents: [], itemsOf: () => [],
    replies: createMissiveReplies({ dir, now: () => now, log: () => {} }) });
  assert.equal((await again.replied()).replied.length, 1);
  await again.chat(T2);
  assert.equal((await again.replied()).working, 1, "a working thread stays when he looks");
  await again.chat(T1.toUpperCase());
  assert.deepEqual(await again.replied(), { ok: true, replied: [], working: 1 });
  now += R.KEEP_MS + 1;
  assert.deepEqual(await again.replied(), { ok: true, replied: [], working: 0 }, "a day on, nothing is kept");
});

test("Replied: GET /missive/api/replied needs the key in the header", async (t) => {
  const ctx = await setup(t);
  const key = ctx.keys.key();
  assert.equal((await request(ctx.port, "GET", "/missive/api/replied")).status, 401);
  const r = await request(ctx.port, "GET", "/missive/api/replied", { "X-CR-Key": key });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, replied: [], working: 0 });
});

// ---------- files in chat (SPEC "Files in chat" › The Missive door) ----------

test("files: only ids a desk or chat answer handed out; info with a ticket, bytes only with that ticket, framable by Missive", async (t) => {
  const dir = tmpDir(t), logs = [];
  const keys = createMissiveKey({ dir, log: (m) => logs.push(m) });
  const ID = "a".repeat(32), OTHER = "b".repeat(32), THREAD_ID = "c".repeat(32);
  const file = path.join(dir, "r.txt");
  fs.writeFileSync(file, "hello");
  const served = [];
  const files = {
    info: (id) => ({ ok: true, id, name: "r.txt", ext: "txt", kind: "text", preview: "text", size: 5, where: "~/x", canOpen: true }),
    text: (id) => ({ ok: true, text: "hello", truncated: false, id }),
    serve: (id, opts) => { served.push([id, opts]); return { ok: true, fd: fs.openSync(file, "r"), size: 5, headers: { "Content-Type": "text/plain", "Content-Length": "5" } }; },
  };
  const inbox = { deskChat: async () => ({ ok: true, messages: [{ id: "m1", author: "assistant", body: `Here.\n[cr-file:${ID}]` },
    { id: "m2", author: "assistant", body: `Mid-line [cr-file:${OTHER}] does not count.` }] }) };
  const chat = { read: async (id) => ({ ok: true, id, messages: [{ id: "x", author: "assistant", body: `[cr-file:${THREAD_ID}]`, createdAt: "2026-11-13T17:00:00Z" }] }), clear: () => {} };
  const sidebar = createMissiveSidebar({ keys, origin: ORIGIN, inbox, chat, agents: [], itemsOf: () => [], files });
  const auth = createAuth({ rpID: RP_ID, store: { get: () => undefined, set: () => {} }, webauthn: {}, log: (m) => logs.push(m) });
  const server = createPhoneServer({ api: {}, auth, mailDoor: (req, res) => handleMissive(req, res, sidebar), port: 0, log: (m) => logs.push(m) });
  const { port } = await server.listen();
  t.after(() => server.close());
  const key = keys.key(), H = { "X-CR-Key": key };
  // Before any answer named it, the id is unknown here.
  assert.equal((await request(port, "GET", `/missive/api/fileinfo?id=${ID}`, H)).json.ok, false);
  assert.equal((await request(port, "GET", `/missive/api/fileinfo?id=${ID}`)).status, 401, "info needs the key");
  await request(port, "GET", "/missive/api/desk", H);
  const info = await request(port, "GET", `/missive/api/fileinfo?id=${ID}`, H);
  assert.equal(info.json.ok, true);
  assert.match(info.json.ticket, /^[0-9a-f]{32}$/);
  assert.ok(!info.text.includes(dir), "never a path");
  assert.equal((await request(port, "GET", `/missive/api/fileinfo?id=${OTHER}`, H)).json.ok, false, "a mid-line marker hands out nothing");
  assert.equal((await request(port, "GET", `/missive/api/filetext?id=${ID}`, H)).json.text, "hello");
  assert.equal((await request(port, "GET", `/missive/api/filetext?id=${OTHER}`, H)).json.ok, false);
  // Bytes: no key needed, the ticket stands in; a wrong or missing ticket and an unknown id are 404.
  assert.equal((await request(port, "GET", `/missive/file/${ID}`)).status, 404);
  assert.equal((await request(port, "GET", `/missive/file/${ID}?t=${"0".repeat(32)}`)).status, 404);
  assert.equal((await request(port, "GET", `/missive/file/${OTHER}?t=${info.json.ticket}`)).status, 404, "a ticket opens its own id only");
  const ok = await request(port, "GET", `/missive/file/${ID}?t=${info.json.ticket}&dl=1`);
  assert.deepEqual([ok.status, ok.text], [200, "hello"]);
  assert.equal(served.length, 1);
  assert.equal(served[0][1].download, true);
  assert.match(served[0][1].frameAncestors, /^https:\/\/integrations\.missiveapp\.com /);
  // A thread's chat hands out its own ids.
  assert.equal((await request(port, "GET", `/missive/api/fileinfo?id=${THREAD_ID}`, H)).json.ok, false);
  await request(port, "GET", `/missive/api/chat?thread=${T1}`, H);
  assert.equal((await request(port, "GET", `/missive/api/fileinfo?id=${THREAD_ID}`, H)).json.ok, true);
  assert.equal((await request(port, "POST", `/missive/file/${ID}?t=${info.json.ticket}`)).status, 405);
  assert.ok(logs.every((l) => !l.includes(key) && !l.includes(info.json.ticket)), "never logged");
});

test("the desk answer says whether Screenshots is on, so the + menu's row shows only then", async () => {
  const mk = (shots) => createMissiveSidebar({ keys: { check: () => true }, origin: ORIGIN, inbox: { deskChat: async () => ({ ok: true, messages: [] }) }, chat: null, agents: [], itemsOf: () => [], shots });
  assert.equal((await mk(null).desk()).shots, false);
  assert.equal((await mk({ list: async () => ({ items: [] }) }).desk()).shots, true);
});

test("the page loads central.js before the first file that reads it", () => {
  const page = fs.readFileSync(path.join(__dirname, "..", "phone-missive.js"), "utf8");
  const srcs = [...page.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  const at = srcs.findIndex((s) => s.endsWith("/central.js"));
  assert.ok(at >= 0, "loads central.js");
  const readers = ["state.js", "usage.js", "acctview.js", "inboxview.js", "sidechat.js", "util.js"];
  srcs.forEach((s, i) => { if (readers.some((r) => s.endsWith("/" + r))) assert.ok(i > at, `${s} loads after central.js`); });
  assert.match(page, /"\/missive\/central\.js": \["lib\/central\.js", JS\]/);
});

test("a selection or a field he is in survives the sidebar's redraw", () => {
  const ms = fs.readFileSync(path.join(__dirname, "..", "door-sidebar.js"), "utf8");
  assert.match(ms, /if \(selBusy\(\)\) \{ holdPaint\(\); return; \}/);
  assert.match(ms, /forcing = selBusy\(\); heldSince = 0;/);
});

test("Settings: this add-on words its parts of the shared page (core names neither the page nor a heading)", () => {
  const rd = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8"), S = require("../../../lib/settingsmenu");
  assert.match(rd("page-sidebar.js"), /settingsSection\(\{ id: "mailsidebar", label: "Missive sidebar", page: "Missive", head: "Switchboard in Missive",/);
  assert.match(rd("page-aquarium.js"), /settingsSection\(\{ id: "sidetank", label: "Missive Aquarium", page: "Missive", head: "Aquarium",/);
  assert.deepEqual([S.pageOf("mailsidebar"), S.pageOf("sidetank")], ["mail", "mail"]);
});

// His 12-21 report: a file card in the sidebar opened an empty viewer with no way out. files.js drew its close button
// with util.js's ICON, which this page never loads, so the draw threw before the head and buttons. files.js must stand
// on the scripts this page does load: no bare util.js ICON.
test("Missive sidebar: the file viewer uses no util.js icon (the page has no util.js)", () => {
  const files = fs.readFileSync(path.join(__dirname, "../../../renderer/files.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/(^|[^A-Za-z0-9_$])ICON\./.test(files), "files.js reaches for util.js ICON");
  assert.match(files, /data-fv-close aria-label="Close" title="Close \(Esc\)">\$\{FC_ICON\.close\}/);
});
