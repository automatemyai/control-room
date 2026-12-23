"use strict";
// Deep links (SPEC "Deep links"): the parser's allowlist, the navigation-only rule, main's hand-over to the page, the
// phone's /phone/ address and the built app's URL scheme.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const DL = require("../src/lib/deeplink");
const { AGENTS } = require("./fixtures/roster");
const { createDeepLinks, isBuiltApp } = require("../src/main/deeplinks");

const SRC = path.join(__dirname, "..", "src");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
const KEYS = AGENTS.map((a) => a.key);
const ID = "5f0c2a9e-1b3d-4c5e-8f70-9a1b2c3d4e5f"; // made up, the mail app's shape (a UUID)

test("the three targets parse, in both shapes; lane keys come back in the roster's spelling", () => {
  for (const [t, want] of [
    ["inbox", { kind: "inbox" }], ["Inbox", { kind: "inbox" }], ["inbox/", { kind: "inbox" }],
    [`thread/${ID}`, { kind: "thread", id: ID }], [`thread/${ID.toUpperCase()}`, { kind: "thread", id: ID }],
    ["lane/C", { kind: "lane", key: "C" }], ["lane/c", { kind: "lane", key: "C" }], ["lane/integrator", { kind: "lane", key: "Integrator" }],
    ["lane/Assistant/", { kind: "lane", key: "Assistant" }],
    [`proposal/${ID}`, { kind: "proposal", id: ID }], [`Proposal/${ID.toUpperCase()}/`, { kind: "proposal", id: ID }],
  ]) {
    assert.deepEqual(DL.parseTarget(t, KEYS), want, t);
    assert.deepEqual(DL.fromUrl(`controlroom://${t}`, KEYS), want, "mac " + t);
    assert.deepEqual(DL.fromUrl(`ControlRoom://${t}`, KEYS), want, "scheme case " + t);
    assert.deepEqual(DL.fromHash(`#open=${t}`, KEYS), want, "phone " + t);
    assert.deepEqual(DL.fromHash(`#open=${encodeURIComponent(t)}`, KEYS), want, "phone encoded " + t);
  }
});

test("anything off the allowlist is null: unknown kinds, bad ids, keys not on the roster, extra parts, junk", () => {
  const bad = [
    "", "/", "inbox/x", "INBOXX", "lane", "lane/", "lane/Z", "lane/Inbox", "lane/C/send", "lane/C?text=hi", "lane/C#x",
    "thread", "thread/", "thread/123", `thread/${ID}x`, `thread/${ID}/archive`, `thread/${ID}?send=1`, "thread/../../etc",
    "proposal", "proposal/", "proposal/123", `proposal/${ID}/confirm`, `proposal/${ID}?confirm=1`, `proposal/${ID}x`,
    "send/C", "run/ls", "answer/C/1", "approve/C", "switch/a@example.com", "broadcast/hi", "stop/C",
    "lane/C%2Fsend", "lane/ C", "lane/C ", "lane/C\n", "javascript:alert(1)", "x".repeat(300), `lane/${"A".repeat(250)}`,
    "lane/__proto__", "lane/constructor", "lane/toString",
  ];
  for (const t of bad) {
    assert.equal(DL.parseTarget(t, KEYS), null, JSON.stringify(t));
    assert.equal(DL.fromUrl(`controlroom://${t}`, KEYS), null, "mac " + JSON.stringify(t));
  }
  for (const u of ["controlroom:inbox", "controlroom:/inbox", "https://controlroom/inbox", "mailapp://inbox", "controlroom://inbox?x=1",
    "controlroom://user@inbox", "controlroom://lane/C?text=approve", null, undefined, 42, {}]) {
    assert.equal(DL.fromUrl(u, KEYS), null, String(u));
  }
  for (const h of ["", "#", "#open=", "open=inbox", "#open=inbox&send=1", "#open=lane/C&text=yes", "#x=inbox", "#open=%E0%A4%A",
    "#open=lane%2FC%3Ftext%3Dhi", "#open=thread/123"]) {
    assert.equal(DL.fromHash(h, KEYS), null, h);
  }
  assert.equal(DL.parseTarget("lane/C", []), null, "no roster: no lane");
  assert.equal(DL.parseTarget("lane/C", null), null);
});

test("an add-on's action link: Mac only, only a name the turned-on add-ons own, never a navigation target", () => {
  const OWN = ["side-tank"];
  assert.deepEqual(DL.fromUrl("controlroom://side-tank", KEYS, OWN), { kind: "action", name: "side-tank" });
  assert.deepEqual(DL.fromUrl("CONTROLROOM://Side-Tank/", KEYS, OWN), { kind: "action", name: "side-tank" });
  assert.equal(DL.fromUrl("controlroom://side-tank", KEYS), null, "no add-on owns it");
  assert.equal(DL.fromUrl("controlroom://side-tank", KEYS, []), null);
  assert.equal(DL.fromUrl("controlroom://other-tank", KEYS, OWN), null);
  assert.equal(DL.fromUrl("controlroom://side-tank/x", KEYS, OWN), null, "it carries no data");
  assert.equal(DL.fromUrl("controlroom://side-tank?x=1", KEYS, OWN), null);
  assert.deepEqual(DL.fromUrl("controlroom://inbox", KEYS, ["inbox"]), { kind: "inbox" }, "an add-on cannot take a navigation target");
  assert.equal(DL.fromHash("#open=side-tank", KEYS), null);
  assert.equal(DL.parseTarget("side-tank", KEYS), null, "not a general navigation target");
  assert.deepEqual(DL.plan({ kind: "action", name: "side-tank" }), { open: null }, "the page does nothing for it");
  const { createDeepLinks } = require("../src/main/deeplinks");
  const got = [];
  const dl = createDeepLinks({ keys: KEYS, show: () => {}, deliver: (l) => got.push(l), actions: OWN });
  dl.ready();
  dl.handle("controlroom://side-tank");
  dl.handle("controlroom://other-tank");
  assert.deepEqual(got, [{ kind: "action", name: "side-tank" }]);
});

test("navigation only: apply calls openInbox or openLane and nothing else in the page's toolbox, for any input", () => {
  const FORBIDDEN = ["send", "answer", "stop", "setMode", "broadcast", "runPrepare", "runStart", "emailSend", "emailDiscard",
    "accountPrepare", "accountSwitch", "robotFix", "deskSetLink", "deskClear", "clearBox", "clearLane", "restartAgent", "setSetting", "setMuted", "markRead"];
  const make = () => {
    const calls = [];
    const nav = Object.fromEntries(FORBIDDEN.map((n) => [n, () => calls.push(n)]));
    nav.openInbox = (view, thread) => calls.push(["openInbox", view, thread]);
    nav.openLane = (k) => calls.push(["openLane", k]);
    return { nav, calls };
  };
  let n = make();
  assert.deepEqual(DL.apply(DL.parseTarget("inbox", KEYS), n.nav), { open: "Inbox", view: "desk", thread: null });
  assert.deepEqual(n.calls, [["openInbox", "desk", null]]);
  n = make();
  assert.deepEqual(DL.apply(DL.parseTarget(`thread/${ID}`, KEYS), n.nav), { open: "Inbox", view: "next", thread: ID });
  assert.deepEqual(n.calls, [["openInbox", "next", ID]]);
  n = make();
  assert.deepEqual(DL.apply(DL.parseTarget(`proposal/${ID}`, KEYS), n.nav), { open: "Inbox", view: "drafts", thread: null, proposal: ID });
  assert.deepEqual(n.calls, [["openInbox", "drafts", null]], "a proposal link only opens Drafts");
  n = make();
  DL.apply(DL.parseTarget("lane/E", KEYS), n.nav);
  assert.deepEqual(n.calls, [["openLane", "E"]]);
  // Unknown or forged: nothing at all.
  for (const link of [null, undefined, {}, { kind: "send", key: "C" }, { kind: "run" }, { kind: "approve", key: "C" }, DL.parseTarget("send/C", KEYS)]) {
    n = make();
    assert.deepEqual(DL.apply(link, n.nav), { open: null });
    assert.deepEqual(n.calls, [], JSON.stringify(link));
  }
  // A fuzz of strings through both doors never reaches a forbidden function.
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFG0123456789/-?#&=%:. ";
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 3000; i++) {
    const len = Math.floor(rnd() * 50);
    let s = ["lane/", "thread/", "proposal/", "inbox", "send/", ""][Math.floor(rnd() * 6)];
    for (let j = 0; j < len; j++) s += alphabet[Math.floor(rnd() * alphabet.length)];
    for (const link of [DL.fromUrl("controlroom://" + s, KEYS), DL.fromHash("#open=" + s, KEYS)]) {
      n = make();
      DL.apply(link, n.nav);
      assert.ok(n.calls.every((c) => Array.isArray(c) && (c[0] === "openInbox" || c[0] === "openLane")), s);
    }
  }
});

test("the page code that carries a link out only navigates (links.js)", () => {
  const links = fs.readFileSync(path.join(SRC, "renderer/links.js"), "utf8");
  const code = links.split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  assert.doesNotMatch(code, /window\.cr\.(?!onDeepLink)\w+/, "links.js calls no window.cr function but onDeepLink");
  assert.doesNotMatch(code, /\b(send|answer|broadcast|runPrepare|runStart|emailSend|accountSwitch|setSetting|stop)\(/);
});

test("main: each link brings the window forward; a valid one goes to the page as a parsed target (never the URL), held until it loads", () => {
  const shown = [], delivered = [];
  const dl = createDeepLinks({ keys: KEYS, show: () => shown.push(1), deliver: (l) => delivered.push(l) });
  assert.deepEqual(dl.handle(`controlroom://thread/${ID}`), { kind: "thread", id: ID });
  assert.equal(shown.length, 1);
  assert.deepEqual(delivered, [], "the page is not loaded yet");
  dl.handle("controlroom://lane/C"); // the newest waiting link wins
  dl.ready();
  assert.deepEqual(delivered, [{ kind: "lane", key: "C" }]);
  dl.handle("controlroom://inbox");
  assert.deepEqual(delivered.at(-1), { kind: "inbox" });
  // Unknown: the window comes forward, the page gets nothing.
  const before = delivered.length;
  assert.equal(dl.handle("controlroom://send/C?text=yes"), null);
  assert.equal(dl.handle("controlroom://lane/Z"), null);
  assert.equal(delivered.length, before);
  assert.equal(shown.length, 5);
  for (const l of delivered) assert.doesNotMatch(JSON.stringify(l), /controlroom:|:\/\//);
  // A reload holds the next link again.
  dl.notReady();
  dl.handle("controlroom://lane/E");
  assert.equal(delivered.length, before);
  dl.ready();
  assert.deepEqual(delivered.at(-1), { kind: "lane", key: "E" });
  // A second launch's argv.
  assert.deepEqual(dl.fromArgv(["/Applications/Control Room.app/Contents/MacOS/Electron", "--x", "controlroom://lane/A"]), { kind: "lane", key: "A" });
  assert.equal(dl.fromArgv(["/x/Electron"]), null);
  assert.equal(shown.length, 8);
});

test("the built app only registers its two link schemes and takes the single-instance lock; open-url is wired before ready", () => {
  assert.equal(isBuiltApp("/Applications/Control Room.app/Contents/Resources/app/src/main/deeplinks.js"), true);
  assert.equal(isBuiltApp("/Users/x/Developer/Control Room/src/main/deeplinks.js"), false);
  const main = read("src/main/main.js");
  const at = (s) => { const i = main.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at(`app.on("open-url"`) < at("app.whenReady()"), "open-url is registered before ready (a link can launch the app)");
  assert.match(main, /if \(isBuiltApp\(\) && !devSnapshot\.snapshotMode\(\)\) \{[\s\S]*?requestSingleInstanceLock[\s\S]*?second-instance[\s\S]*?for \(const scheme of SCHEMES\) if \(!app\.isDefaultProtocolClient\(scheme\)\) app\.setAsDefaultProtocolClient\(scheme\)/);
  const build = read("scripts/build-app.mjs");
  assert.match(build, /CFBundleURLSchemes: \["controlroom", "switchboard"\]/);
  assert.ok(build.indexOf("CFBundleURLTypes") < build.indexOf(`run("codesign"`), "the plist is final before signing");
});

test("the phone: /phone/ serves the page, the sign-in carries #open= across, and links.js loads on both pages", () => {
  const server = read("src/main/phone/server.js");
  assert.match(server, /p === "\/" \|\| p === "\/phone" \|\| p === "\/phone\/"/);
  const signin = read("src/phone/signin.js");
  assert.equal((signin.match(/location\.replace\("\/" \+ keepOpen\(\)\)/g) || []).length, 2);
  assert.match(read("src/phone/index.html"), /<script src="\/app\.js"><\/script>\n<script src="\/links\.js"><\/script>/);
  assert.match(read("src/renderer/index.html"), /<script src="links\.js"><\/script>/);
  for (const page of ["src/phone/index.html", "src/renderer/index.html"]) {
    const html = read(page);
    assert.ok(html.indexOf("deeplink.js") < html.indexOf("links.js"), page);
  }
  assert.deepEqual(DL.links("lane/C", "https://mac.example.ts.net"), { mac: "controlroom://lane/C", phone: "https://mac.example.ts.net/phone/#open=lane/C" });
  assert.deepEqual(DL.links("lane/C", ""), { mac: "controlroom://lane/C", phone: null }, "no phone host: no phone link");
});
