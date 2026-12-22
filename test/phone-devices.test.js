"use strict";
// Paired phones one by one (SPEC "Menu bar icon" › Devices): the list a Mac shows, one phone removed without the
// others, a pairing code closed by its own opener only, and a removed phone's lock-screen alerts.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createAuth, deviceWord } = require("../src/main/phone/auth");
const { createPush } = require("../src/main/phone/push");

const RP_ID = "mac.example.ts.net";
function fakeStore(data = {}) { return { data, get: (k) => data[k], set: (k, v) => { data[k] = v; } }; }
function fakeWebauthn() {
  const ch = () => crypto.randomBytes(16).toString("base64url");
  return {
    generateRegistrationOptions: async () => ({ challenge: ch() }),
    generateAuthenticationOptions: async (o) => ({ challenge: ch(), allowCredentials: o.allowCredentials }),
    async verifyRegistrationResponse(o) {
      if (!(await o.expectedChallenge(o.response.challenge))) throw new Error("bad");
      return { verified: true, registrationInfo: { credential: { id: o.response.id, publicKey: new Uint8Array([1]), counter: 0 } } };
    },
    async verifyAuthenticationResponse(o) {
      if (!(await o.expectedChallenge(o.response.challenge))) throw new Error("bad");
      return { verified: true, authenticationInfo: { newCounter: 1 } };
    },
  };
}
function rig(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-dev-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = { now: Date.parse("2027-01-15T15:00:00Z") }, store = fakeStore(), logs = [];
  const auth = createAuth({ rpID: RP_ID, store, webauthn: fakeWebauthn(), now: () => clock.now, log: (m) => logs.push(m), sessionsFile: path.join(dir, "s.json") });
  const pair = async (id, device) => {
    const { code } = auth.openPairing();
    const o = await auth.registerOptions({ code });
    return auth.registerVerify({ response: { id, challenge: o.challenge } }, device === undefined ? undefined : { device });
  };
  return { auth, store, clock, logs, pair, dir };
}

test("the kind of device is one fixed word from the pairing request, never the header", () => {
  assert.equal(deviceWord("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15"), "iPhone");
  assert.equal(deviceWord("Mozilla/5.0 (iPad; CPU OS 26_0 like Mac OS X)"), "iPad");
  assert.equal(deviceWord("Mozilla/5.0 (Linux; Android 16; Pixel 10)"), "Android phone");
  assert.equal(deviceWord("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"), "Mac browser");
  for (const ua of [undefined, "", "curl/8", "<script>"]) assert.equal(deviceWord(ua), "Phone");
});

test("the list of paired phones: each with its device and day, never a key; listeners hear a pairing", async (t) => {
  const r = rig(t);
  let heard = 0;
  r.auth.onPhones(() => heard++);
  assert.deepEqual(r.auth.phones(), []);
  await r.pair("cred-1", "iPhone");
  r.clock.now += 1000;
  await r.pair("cred-2"); // one paired before the device was kept
  assert.equal(heard, 2);
  assert.deepEqual(r.auth.phones(), [
    { id: "cred-1", device: "iPhone", addedAt: Date.parse("2027-01-15T15:00:00Z"), usedAt: null },
    { id: "cred-2", device: "Phone", addedAt: Date.parse("2027-01-15T15:00:01Z"), usedAt: null }]);
  assert.ok(!JSON.stringify(r.auth.phones()).includes("publicKey"));
  assert.equal(r.store.data.phoneCredentials[0].device, "iPhone");
  await r.pair("cred-3", "x".repeat(200));
  assert.equal(r.auth.phones()[2].device.length, 24, "a device word is kept short");
});

test("one phone removed: its passkey and its sessions go, every other phone stays signed in", async (t) => {
  const r = rig(t);
  const a = await r.pair("cred-1", "iPhone"), b = await r.pair("cred-2", "iPad");
  const out = [];
  r.auth.onSignOut((one) => out.push(one));
  let heard = 0;
  r.auth.onPhones(() => heard++);
  assert.equal(r.auth.forget("nobody"), false);
  assert.equal(r.auth.forget(undefined), false);
  assert.deepEqual([out.length, heard], [0, 0], "nothing removed: nobody is told");
  assert.equal(r.auth.forget("cred-1"), true);
  assert.deepEqual(out, ["cred-1"], "the sign-out listeners are handed the removed phone's id");
  assert.equal(heard, 1);
  assert.equal(r.auth.session(a.id), null);
  assert.ok(r.auth.session(b.id), "the other phone is still signed in");
  assert.deepEqual(r.auth.phones().map((p) => p.id), ["cred-2"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(r.dir, "s.json"), "utf8")).map((s) => s.cred), ["cred-2"], "and on disk");
  // The removed phone cannot sign in again; the other can.
  await assert.rejects(r.auth.loginVerify({ response: { id: "cred-1", challenge: "x" } }), /not known here/);
  const o = await r.auth.loginOptions();
  assert.deepEqual(o.allowCredentials.map((c) => c.id), ["cred-2"]);
  assert.equal(r.auth.forget("cred-1"), false, "once");
  assert.ok(r.logs.includes("forgot 1 phone"));
});

test("a pairing code is closed by its own opener only", async (t) => {
  const r = rig(t);
  const first = r.auth.openPairing().code;
  assert.equal(r.auth.pairingHolds(first), true);
  const second = r.auth.openPairing().code; // another door opened one since
  assert.equal(r.auth.pairingHolds(first), false);
  r.auth.closePairing(first);
  assert.equal(r.auth.pairingHolds(second), true, "the first door's close leaves the second's code open");
  r.auth.closePairing(second);
  assert.equal(r.auth.pairingOpen(), false);
  await assert.rejects(r.auth.registerOptions({ code: second }), /Pairing is closed/);
  // The 5 minutes still end it.
  const third = r.auth.openPairing().code;
  r.clock.now += 5 * 60 * 1000;
  assert.equal(r.auth.pairingHolds(third), false);
});

test("lock-screen alerts: a removed phone's subscriptions go with it, and any with no owner written down", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-dev-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const push = createPush({ dir, subject: "https://" + RP_ID, webpush: { generateVAPIDKeys: () => ({ publicKey: "p", privateKey: "k" }) }, log: () => {} });
  const sub = (n) => ({ endpoint: `https://web.push.apple.com/${n}`, keys: { p256dh: "A".repeat(20), auth: "B".repeat(20) } });
  assert.equal(push.subscribe(sub("one"), "cred-1").ok, true);
  push.subscribe(sub("two"), "cred-2");
  push.subscribe(sub("old")); // made before owners were kept
  assert.equal(push.count(), 3);
  push.dropFor("cred-1");
  const left = JSON.parse(fs.readFileSync(path.join(dir, "push-subs.json"), "utf8"));
  assert.deepEqual(left.map((s) => [s.endpoint.split("/").pop(), s.cred]), [["two", "cred-2"]]);
});

test("the phone door keeps each subscription's phone, and tells one removal (or one session's sign-out) from a sign-out of all", () => {
  const src = fs.readFileSync(path.join(__dirname, "../src/main/phone/door.js"), "utf8");
  assert.match(src, /alerts\.subscribe = \(raw, home, key\) =>/);
  assert.match(src, /subscribe\(raw, auth\.currentCred\(\), null, key\)/);
  assert.match(src, /: subscribe\(raw, auth\.currentCred\(\), home\)\)/);
  assert.match(src, /auth\.onSignOut\(\(one\) => \{ if \(typeof one === "string"\) alerts\.dropFor\(one\); else if \(one === undefined\) alerts\.clear\(\); \}\)/);
  const srv = fs.readFileSync(path.join(__dirname, "../src/main/phone/server.js"), "utf8");
  assert.match(srv, /auth\.onSignOut\(\(\) => \{ for \(const c of \[\.\.\.clients\]\) if \(!auth\.session\(c\.sid\)\) drop\(/);
  assert.match(srv, /auth\.registerVerify\(body, \{ device: require\("\.\/auth"\)\.deviceWord\(req\.headers\["user-agent"\]\), from: /);
});

// ---------- Settings › Devices on a Mac with a window (ruled 2026-12-13) ----------
test("Settings › Devices: one page holds the linked Macs and the paired phones; with the link add-on off, the phones alone", () => {
  const S = require("../src/lib/settingsmenu.js");
  assert.equal(S.pageOf("phone"), "devices");
  assert.deepEqual(S.PAGES.devices, { label: "Devices", parts: ["devices", "phone"], heads: { devices: "Macs", phone: "Phones" } });
  assert.deepEqual(S.partsOf("devices", ["phone", "account"]), ["phone"]);
  assert.deepEqual(S.layout(["phone"]), [{ label: "Devices", ids: ["devices"] }]);
  assert.deepEqual(S.layout(["devices", "phone", "laptop"]), [{ label: "Devices", ids: ["devices", "laptop"] }]);
});

test("the phone list and one phone's removal answer the app window only, and removal is auth.forget", async () => {
  const { createPhoneDoor } = require("../src/main/phone/door.js");
  const handlers = {};
  let app = true;
  createPhoneDoor({ ipc: { handle: (n, fn) => { handlers[n] = fn; } }, fromApp: () => app, store: null, api: {}, off: true, dir: null, build: () => "", host: "" });
  assert.deepEqual(handlers["cr:phones"]({}), { ok: true, phones: [] }); // no phone door on this Mac: an empty list
  assert.deepEqual(handlers["cr:forget-phone"]({}, "x"), { ok: false, error: "Phone access is not set up." });
  app = false;
  assert.equal(handlers["cr:phones"]({}).ok, false);
  assert.equal(handlers["cr:forget-phone"]({}, "x").ok, false);
  const src = fs.readFileSync(path.join(__dirname, "../src/main/phone/door.js"), "utf8");
  assert.match(src, /auth\.forget\(String\(id \|\| ""\)\)/);
});

test("the Settings confirm for one phone says what the menu bar's says", () => {
  const { forgetPhoneConfirm } = require("../src/lib/menubar.js");
  const page = fs.readFileSync(path.join(__dirname, "../src/renderer/pairing.js"), "utf8");
  assert.ok(page.includes(forgetPhoneConfirm("x").detail));
  assert.match(page, /data-phone-remove=/);
  assert.match(page, /list\.length > 1 \? smNav\('data-phone="forget"'/);
});
