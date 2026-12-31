"use strict";
// One phone app, every Mac directly, the phone's half (SPEC "One phone, every Mac directly: the design", step 3): the
// pure rules of the phone's own list of Macs (lib/phonemacs.js). Which host the page may call, the Mac in view, the
// per-Mac storage keys, the picker's rows and the home-off screen.
const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../src/lib/phonemacs");
const D = require("../src/main/phone/direct");

const HOME = "desk.example.ts.net", LAP = "laptop.example.ts.net", MINI = "mini.example.ts.net";
const macs = [{ name: "Laptop", host: LAP }];

test("the tailnet's name follows the server's rule exactly", () => {
  for (const h of [HOME, "CR.Example.ts.net", "other-example.ts.net", "ts.net", "cr.example.com", "cr.example.ts.net.evil.com", "", null, "cr..ts.net", "a b.example.ts.net"]) {
    assert.equal(M.tailnetOf(h), D.tailnetOf(h), String(h));
  }
  assert.equal(M.tailnetOf(HOME), "example.ts.net");
});

test("a host is callable only as another Mac of the home Mac's tailnet", () => {
  assert.equal(M.allowed(LAP, HOME), true);
  assert.equal(M.allowed(HOME, HOME), false, "never the home Mac itself");
  assert.equal(M.allowed("laptop.other-example.ts.net", HOME), false);
  assert.equal(M.allowed("laptop.example.com", HOME), false);
  assert.equal(M.allowed(LAP, "localhost"), false, "a home page with no tailnet name calls nobody");
  assert.equal(M.allowed(null, HOME), false);
});

test("the stored list is cleaned: each Mac once, allowed and named; junk reads as empty", () => {
  const text = JSON.stringify([{ name: " Laptop ", host: "LAPTOP.example.ts.net" }, { name: "Again", host: LAP }, { name: "Evil", host: "x.other-example.ts.net" },
    { name: "", host: MINI }, { name: "<b>", host: MINI }, { name: "Home", host: HOME }, null, 4]);
  assert.deepEqual(M.parseMacs(text, HOME), [{ name: "Laptop", host: LAP }]);
  for (const junk of ["", null, "{", "{}", "\"x\""]) assert.deepEqual(M.parseMacs(junk, HOME), [], String(junk));
  assert.deepEqual(M.parseMacs(text, "localhost"), []);
});

test("adding replaces the same host; removing drops it", () => {
  assert.deepEqual(M.withMac(macs, { name: "Mini", host: MINI, extra: 1 }), [{ name: "Laptop", host: LAP }, { name: "Mini", host: MINI }]);
  assert.deepEqual(M.withMac(macs, { name: "Renamed", host: LAP }), [{ name: "Renamed", host: LAP }]);
  assert.deepEqual(M.withoutMac(macs, LAP), []);
  assert.deepEqual(M.withoutMac(macs, MINI), macs);
});

test("the Mac in view is the stored one only in direct mode, only when paired, and never on an opened link", () => {
  assert.equal(M.viewOf({ direct: true, stored: LAP, macs, open: false }), LAP);
  assert.equal(M.viewOf({ direct: false, stored: LAP, macs, open: false }), "");
  assert.equal(M.viewOf({ direct: true, stored: MINI, macs, open: false }), "", "not paired");
  assert.equal(M.viewOf({ direct: true, stored: LAP, macs, open: true }), "", "a deep link, or an alert naming no Mac, is the home Mac's");
  assert.equal(M.viewOf({ direct: true, stored: "", macs, open: true, mac: LAP }), LAP, "an alert opens the Mac that sent it");
  assert.equal(M.viewOf({ direct: true, stored: LAP, macs, open: true, mac: MINI }), "", "a Mac not on this phone: home");
  assert.equal(M.viewOf({ direct: false, stored: "", macs, open: true, mac: LAP }), "");
  for (const stored of ["", null, undefined, 3]) assert.equal(M.viewOf({ direct: true, stored, macs, open: false }), "");
  assert.equal(M.baseOf(LAP), "https://" + LAP);
  assert.equal(M.baseOf(""), "");
});

test("storage keys carry the Mac's host, except the home Mac's, which stay as they were", () => {
  assert.equal(M.keyFor("cr.phone.draft.", ""), "cr.phone.draft.");
  assert.equal(M.keyFor("cr.phone.draft.", LAP), "cr.phone.draft@" + LAP + ".");
  assert.equal(M.keyFor("cr.held.", LAP), "cr.held@" + LAP + ".");
  assert.notEqual(M.keyFor("cr.held.", LAP), M.keyFor("cr.held.", MINI));
  assert.equal(M.scopeKey(""), "cr.phone.scope");
  assert.equal(M.scopeKey(LAP), "cr.phone.scope." + LAP);
});

test("the old marks keep only a host and a hex id; both ids are needed to call two Macs the same", () => {
  assert.deepEqual(M.parseOld(JSON.stringify({ [LAP]: "ab12", "bad host": "ab", [MINI]: "not hex", x: null })), { [LAP]: "ab12" });
  for (const junk of ["", null, "[", "[1]", "3"]) assert.deepEqual(M.parseOld(junk), {}, String(junk));
  assert.equal(M.sameApi("ab", "ab"), true);
  assert.equal(M.sameApi("ab", "cd"), false);
  assert.equal(M.sameApi("", ""), false);
  assert.equal(M.sameApi("ab", undefined), false);
  assert.equal(M.sameApi(undefined, undefined), false);
});

test("Add a Mac offers the home Mac's linked Macs of its tailnet that the phone has not paired", () => {
  const link = { peers: [{ name: "Laptop", host: LAP, online: true }, { name: "Mini", host: "MINI.example.ts.net", online: false },
    { name: "Gone", host: "gone.example.ts.net", gone: true }, { name: "Far", host: "far.other-example.ts.net" }, { name: "NoHost" }, null] };
  assert.deepEqual(M.addChoices(link, macs, HOME), [{ name: "Mini", host: MINI, online: false }]);
  assert.deepEqual(M.addChoices(link, [], HOME).map((c) => c.name), ["Laptop", "Mini"]);
  assert.deepEqual(M.addChoices(null, [], HOME), []);
  assert.deepEqual(M.addChoices({}, [], HOME), []);
});

test("the picker, home in view: the home Mac, each direct Mac, then the linked Macs not yet paired", () => {
  const link = { peers: [{ name: "Laptop", host: LAP, online: true, quiet: 2 }, { name: "Mini", host: MINI, online: true }] };
  const linkRows = [{ mac: null, name: "Desk" }, { mac: "Laptop", name: "Laptop" }, { mac: "Mini", name: "Mini", line: "", dot: "on", on: false }];
  const rows = M.pickerRows({ homeName: "Desk", macs, view: "", linkView: null, link, linkRows, old: {}, online: true });
  assert.deepEqual(rows.map((r) => [r.name, r.go, r.on]), [["Desk", "", true], ["Laptop", "direct:" + LAP, false], ["Mini", "Mini", false]]);
  assert.equal(rows[1].quiet, 2, "a paired Mac's waiting count comes from the home Mac's link while it is in view");
  assert.equal(rows[1].off, false);
  assert.equal(rows[2].mac, "Mini", "a linked Mac's row is the link's own");

  // A linked Mac shown through the home Mac: its row is on, the home row carries what waits here.
  const thru = M.pickerRows({ homeName: "Desk", macs, view: "", linkView: "Mini", link, linkRows: [linkRows[0], linkRows[1], { ...linkRows[2], on: true }], old: {}, online: true, hereQuiet: 3 });
  assert.equal(thru[0].on, false);
  assert.equal(thru[0].quiet, 3);
  assert.equal(thru[2].on, true);

  // The link says a paired Mac is offline.
  const down = M.pickerRows({ homeName: "Desk", macs, view: "", linkView: null, link: { peers: [{ name: "Laptop", host: LAP, online: false, quiet: 4 }] }, linkRows: [linkRows[0], linkRows[1]], old: {}, online: true });
  assert.deepEqual([down[1].off, down[1].line, down[1].quiet, down[1].dot], [true, "Offline", 0, "off"]);
  assert.equal(down.length, 2);
});

test("the picker, a direct Mac in view: only the phone's own list, never that Mac's linked Macs", () => {
  const rows = M.pickerRows({ homeName: "Desk", macs: [...macs, { name: "Mini", host: MINI }], view: LAP, linkView: null, link: null, linkRows: null, old: {}, online: true });
  assert.deepEqual(rows.map((r) => [r.name, r.go, r.on, r.off]), [["Desk", "", false, false], ["Laptop", "direct:" + LAP, true, false], ["Mini", "direct:" + MINI, false, false]]);
  const off = M.pickerRows({ homeName: "", macs, view: LAP, linkView: null, link: null, linkRows: null, old: {}, online: false });
  assert.equal(off[0].name, "This Mac");
  assert.deepEqual([off[1].off, off[1].line], [true, "Offline"]);
});

test("the neutral page has no home Mac: no home row once a Mac is paired, and none is read", () => {
  const rows = M.pickerRows({ homeName: "", macs, view: LAP, linkView: null, link: null, linkRows: null, old: {}, online: true, noHome: true });
  assert.deepEqual(rows.map((r) => [r.name, r.on]), [["Laptop", true]]);
  assert.equal(M.pickerRows({ homeName: "", macs: [], view: "", linkView: null, link: null, linkRows: null, old: {}, online: true, noHome: true }).length, 1);
  assert.deepEqual(M.others({ view: LAP, macs, homeName: "", noHome: true }), []);
  assert.equal(M.others({ view: LAP, macs, homeName: "" }).length, 1);
});

test("a direct Mac on another phone API says so, and its tap goes through the home Mac when it is linked", () => {
  const link = { peers: [{ name: "Laptop", host: LAP, online: true }] };
  const linkRows = [{ mac: null, name: "Desk" }, { mac: "Laptop", name: "Laptop" }];
  const rows = M.pickerRows({ homeName: "Desk", macs, view: "", linkView: null, link, linkRows, old: { [LAP]: "ab" }, online: true });
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[1].go, rows[1].line, rows[1].on], ["Laptop", "Update Switchboard on Laptop", false]);
  const shown = M.pickerRows({ homeName: "Desk", macs, view: "", linkView: "Laptop", link, linkRows, old: { [LAP]: "ab" }, online: true });
  assert.equal(shown[1].on, true);
  const unlinked = M.pickerRows({ homeName: "Desk", macs, view: "", linkView: null, link: { peers: [] }, linkRows: [linkRows[0]], old: { [LAP]: "ab" }, online: true });
  assert.equal(unlinked[1].go, "direct:" + LAP, "not linked: the tap asks it again");
});

const S = require("../src/lib/state");
test("the Macs read in the background: every Mac of the phone but the one in view, home first", () => {
  const two = [...macs, { name: "Mini", host: MINI }];
  assert.deepEqual(M.others({ view: "", macs: two, homeName: "Desk" }), [{ host: LAP, name: "Laptop" }, { host: MINI, name: "Mini" }]);
  assert.deepEqual(M.others({ view: LAP, macs: two, homeName: "" }), [{ host: "", name: "Your Mac" }, { host: MINI, name: "Mini" }]);
});

test("the picker's dots and counts for a Mac not in view come from its own read; any Mac can be picked, offline too", () => {
  const rows = M.pickerRows({ homeName: "Desk", macs, view: LAP, linkView: null, link: null, linkRows: [], old: {}, online: true, asks: { "": "off" }, quiets: { "": 3 } });
  assert.deepEqual(rows.map((r) => [r.name, r.dot, r.line, r.quiet, r.go]), [["Desk", "off", "Offline", 0, ""], ["Laptop", "on", "", 0, "direct:" + LAP]]);
  const home = M.pickerRows({ homeName: "Desk", macs, view: "", linkView: null, link: null, linkRows: [], old: {}, online: false, asks: { [LAP]: "ok" }, quiets: { [LAP]: 2 } });
  assert.deepEqual(home.map((r) => [r.name, r.dot, r.quiet]), [["Desk", "off", 0], ["Laptop", "on", 2]], "the home Mac in view and offline: grey");
  const away = M.pickerRows({ homeName: "Desk", macs, view: LAP, linkView: null, link: null, linkRows: [], old: {}, online: true, asks: { "": "ok" }, quiets: { "": 1 } });
  assert.equal(away[0].quiet, 1);
});

test("a Mac's section rows: names and states from its snapshot; junk keys dropped; kept rows come back plain and expire", () => {
  const snap = { roster: [{ key: "H", name: "Switchboard", letter: "H" }, { key: "x y", name: "bad" }, { key: "B", name: "Platform" }, null],
    agents: { H: { ...S.initialRecord(), running: true, status: "needs" } }, muted: {} };
  const rows = M.sectionRows(snap, S);
  assert.deepEqual(rows.map((r) => [r.key, r.look, r.run, r.line]), [["H", "needs", true, "Needs your OK"], ["B", "read", false, "Offline"]]);
  assert.deepEqual(M.sectionRows(null, S), []);
  const now = 1e12, kept = JSON.stringify({ t: now - 1000, rows: [{ key: "H", name: "Switchboard", letter: "H", line: "secret?" }, { key: "<b>", name: "x" }] });
  assert.deepEqual(M.keptRows(kept, now), [{ key: "H", name: "Switchboard", letter: "H", look: "read", run: false, line: "" }]);
  assert.deepEqual(M.keptRows(kept, now + 15 * 864e5), [], "two weeks on: gone");
  for (const junk of ["", null, "{", "{}"]) assert.deepEqual(M.keptRows(junk, now), []);
});

// The page files that use the Mac in view (their own behaviour is the shim's and the sheet's tests).
const fs = require("fs"), path = require("path");
const src = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");

test("drafts and held messages are kept under the Mac in view's own keys", () => {
  const s = src("phone/drafts.js");
  assert.match(s, /const PREFIX = keyFor\("cr\.phone\.draft\."\), BC = PREFIX \+ "@broadcast";/);
  assert.match(s, /const HELD = keyFor\("cr\.held\."\);/);
  assert.equal(M.keyFor("cr.phone.draft.", "air.other-example.ts.net") + "x", "cr.phone.draft@air.other-example.ts.net.x");
  assert.equal(M.keyFor("cr.phone.draft.", "air.other-example.ts.net").startsWith("cr.phone.draft."), false, "the home Mac's restore loop never reads it");
});

test("files and screenshots come from the Mac in view, with its session", () => {
  const f = src("renderer/files.js"), sh = src("renderer/shots.js");
  assert.match(f, /`\$\{fcBase\(\)\}\/api\/file\/\$\{id\}`/);
  assert.match(f, /\(window\.crGet \|\| fetch\)\(fcUrl\(id\), \{ credentials: fcCred\(\)/); // the neutral page: crGet adds the token
  assert.equal((sh.match(/CRShots\.shotUrl\(/g) || []).length, 1, "every use goes through shUrl");
  assert.match(sh, /\(window\.crGet \|\| fetch\)\(shUrl\(i, "full"\), \{ credentials: shBase\(\) \? "include" : "same-origin"/);
});

test("the signed-in page asks the worker to keep it once per build, only in direct mode; a forgotten phone asks again", () => {
  const r = src("phone/reconnect.js"), si = src("phone/signin.js");
  assert.match(r, /if \(!meta\("cr-phone-api"\)\) return;/);
  assert.match(r, /if \(build && kept === build\) return;\s+r\.active\.postMessage\(\{ type: "cr-ensure-app" \}\);/);
  assert.match(r, /removeItem\("cr\.phone\.kept"\)/);
  assert.match(si, /removeItem\("cr\.phone\.kept"\)/);
  assert.match(si, /if \(s\) b\.scope = s;/);
});

// ---------- the phone's screens (phone/macs.js), run with a stand-in page ----------
const vm = require("node:vm");
function loadScreens({ view = "", list = macs, answer = "ok", direct = true, link = null, offline = false, old = {}, askAnswer = "ok", reads = {}, kept = {}, devices = true, timers = null } = {}) {
  const calls = [], sections = {}, listeners = {}, els = {};
  const el = (id) => ({ id, dataset: {}, classList: { add() {}, remove() {} }, setAttribute() {}, remove() { delete els[this.id]; }, innerHTML: "", textContent: "",
    parentNode: { insertBefore(n) { els[n.id] = n; } } });
  els.rows = el("rows");
  const rootCls = new Set();
  const crMac = { direct, view, home: HOME, macs: () => list, old: () => old, ask: async (h) => { calls.push("ask " + h); await null; if (askAnswer === "ok") delete old[h]; return askAnswer; }, homeName: () => "Desk", everState: () => false,
    read: async (h) => reads[h] || { a: "off", snap: null },
    show: async (h) => { calls.push("show " + h); return answer; }, showHome: () => calls.push("home"), add: (m) => calls.push("add " + m.host), remove: (h) => calls.push("remove " + h) };
  const win = { CR_PHONE: true, crMac, crConn: { offline: () => offline }, addEventListener: (n, f) => { listeners[n] = f; }, crAwayHome: (q, h) => calls.push("away " + q + " " + h) };
  const store = { ...kept };
  const ctx = vm.createContext({ window: win, CRPhoneMacs: M, crAddonSnap: link ? { link } : null, linkView: null,
    addonLoad: (n) => calls.push("addon " + n),
    CRState: S, CRUi: require("../src/lib/ui"), localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } },
    lkHereQuiet: () => 0, lkPick: (n) => calls.push("link " + n), esc: (t) => String(t), setTimeout: (f, ms) => { if (timers) timers.push(ms); return 0; }, clearTimeout() {}, module: { exports: {} },
    document: { getElementById: (id) => els[id] || null, createElement: () => el(""), addEventListener() {}, body: { appendChild(n) { els[n.id] = n; } },
      documentElement: { classList: { add: (c) => rootCls.add(c), remove: (c) => rootCls.delete(c) } } },
    settingsSection: (s) => { sections[s.id] = s; }, smAct: (attrs, label, btn) => `[${label}|${btn}|${attrs}]`, smRow: (attrs, label) => `[${label}|${attrs}]` });
  if (devices) ctx.CRLinkDevices = require("../src/addons/link/lib-devices");
  vm.runInContext(src("phone/macs.js"), ctx);
  const loaded = calls.splice(0).filter((c) => c.startsWith("addon "));
  return { pm: ctx.module.exports, calls, sections, listeners, els, rootCls, loaded, ctx };
}
const LINK = { me: "Desk", peers: [{ name: "Laptop", host: LAP, online: true }, { name: "Mini", host: MINI, online: true }] };

test("the picker is the phone's own list only in direct mode and once it holds a Mac", () => {
  assert.equal(loadScreens().pm.pmOn(), true);
  assert.equal(loadScreens({ list: [] }).pm.pmOn(), false);
  assert.equal(loadScreens({ direct: false }).pm.pmOn(), false);
  const rows = loadScreens({ link: LINK }).pm.pmPickRows();
  assert.deepEqual(rows.map((r) => [r.name, r.go, r.on]), [["Desk", "", true], ["Laptop", "direct:" + LAP, false], ["Mini", "Mini", false]]);
  assert.deepEqual(loadScreens({ view: LAP, link: LINK }).pm.pmPickRows().map((r) => [r.name, r.go, r.on]), [["Desk", "", false], ["Laptop", "direct:" + LAP, true]],
    "with a direct Mac in view the snapshot is that Mac's: none of its linked Macs is offered");
});

test("a picker tap: a direct Mac is shown directly, the way home leaves a direct Mac, the rest is the link's own pick", async () => {
  let s = loadScreens({ link: LINK });
  assert.equal(s.pm.pmGo("direct:" + LAP), true);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(s.calls, ["show " + LAP]);
  assert.equal(s.pm.pmGo(""), false, "the home Mac is in view: back from a linked Mac's view is lkPick's");
  assert.equal(s.pm.pmGo("Mini"), false);
  s = loadScreens({ view: LAP });
  assert.equal(s.pm.pmGo(""), true);
  assert.equal(s.pm.pmGo("direct:" + LAP), true, "the Mac already in view: nothing to do");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(s.calls, ["home"]);
  assert.equal(loadScreens({ list: [] }).pm.pmGo("direct:" + LAP), false);
});

test("a Mac that does not answer is still shown (its kept rows, greyed); one on another version opens through the home Mac", async () => {
  let s = loadScreens({ answer: "off", link: LINK });
  assert.equal(await s.pm.pmShow(LAP), "off");
  assert.equal(s.els["poff-toast"], undefined, "no refusal: crMac.show moved the page");
  assert.deepEqual(s.calls, ["show " + LAP]);
  assert.ok(s.rootCls.has("mac-leave"), "the tap answers at once: this Mac's list fades while the page moves");
  s = loadScreens({ answer: "old", link: LINK });
  await s.pm.pmShow(LAP);
  assert.equal(s.els["poff-toast"].textContent, "Update Switchboard on Laptop");
  assert.ok(!s.rootCls.has("mac-leave"), "staying on this Mac: its list comes back");
  assert.deepEqual(s.calls, ["show " + LAP, "link Laptop"]);
});

test("a Mac marked for update is asked again when the picker draws, at most once a minute, and loses the mark once it answers", async () => {
  const old = { [LAP]: "ab" };
  const s = loadScreens({ link: LINK, old });
  assert.equal(s.pm.pmPickRows()[1].line, "Update Switchboard on Laptop", "this draw still shows the mark");
  s.pm.pmPickRows();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(s.calls, ["ask " + LAP], "asked once, not on every draw");
  assert.equal(s.pm.pmPickRows()[1].line, "", "updated: the mark is gone");
  const none = loadScreens({ link: LINK });
  none.pm.pmPickRows();
  assert.deepEqual(none.calls, [], "no marked Mac: nothing is asked");
});

test("the Mac in view never answered and is offline: its kept rows greyed, a tap says so; other Macs feed the picker", async () => {
  const snapLap = { roster: [{ key: "H", name: "Switchboard", letter: "H" }], agents: { H: { ...S.initialRecord(), running: true, status: "needs" } }, muted: {} };
  const s = loadScreens({ offline: true, reads: { [LAP]: { a: "ok", snap: snapLap } }, kept: { "cr.phone.xrows.": JSON.stringify({ t: Date.now(), rows: [{ key: "B", name: "Platform", letter: "B" }] }) } });
  await s.pm.pmxPoll();
  assert.match(s.els.pmxh.innerHTML, /^<button type="button" class="row pmx pmx-off has-letter offline" data-pmx="" data-pmx-key="B"/);
  assert.deepEqual(s.calls, [], "never moves itself: he picks");
  assert.deepEqual(s.pm.pmPickRows().map((r) => [r.name, r.dot, r.quiet]), [["Desk", "off", 0], ["Laptop", "on", 1]]);
  const on = loadScreens({ reads: { [LAP]: { a: "off" } } });
  await on.pm.pmxPoll();
  assert.equal(on.els.pmxh, undefined, "the Mac in view online: its live rows alone, no other Mac's rows");
  assert.deepEqual(on.pm.pmPickRows().map((r) => [r.name, r.dot, r.line]), [["Desk", "on", ""], ["Laptop", "off", "Offline"]]);
});

test("the picker loads at start in direct mode, so a Mac in view that never answers still offers the others (his 12-22 report)", async () => {
  assert.deepEqual(loadScreens({ view: LAP, offline: true, devices: false }).loaded, ["addon link"], "no snapshot needed: the link add-on loads at once");
  assert.deepEqual(loadScreens({ list: [] }).loaded, [], "no other Mac on this phone: nothing to pick");
  assert.deepEqual(loadScreens({ direct: false }).loaded, [], "direct mode off: the snapshot loads add-ons, as before");
  const timers = [];
  const s = loadScreens({ view: LAP, offline: true, devices: false, timers });
  timers.length = 0;
  await s.pm.pmxPoll();
  assert.deepEqual(timers, [2500], "the picker's words not loaded yet: asked again soon, never dropped");
  s.ctx.CRLinkDevices = require("../src/addons/link/lib-devices");
  assert.equal(s.pm.pmOn(), true);
  assert.deepEqual(s.pm.pmPickRows().map((r) => [r.name, r.on]), [["Desk", false], ["Laptop", true]], "the way to the home Mac is there");
});

test("Settings › Macs: a row per Mac with Remove, Add a Mac whenever the home Mac is in view (no link needed)", () => {
  const home = loadScreens({ link: LINK }).sections.macs;
  assert.equal(home.html(), `[Laptop|Remove…|data-pm-remove="${LAP}"][Add a Mac…|data-pm="add"]`);
  assert.equal(home.value(), "1");
  assert.equal(loadScreens({ view: LAP, link: LINK }).sections.macs.html(), `[Laptop|Remove…|data-pm-remove="${LAP}"]`);
  assert.equal(loadScreens({ list: [], link: LINK }).sections.macs.html(), `[Add a Mac…|data-pm="add"]`);
  assert.equal(loadScreens({ list: [] }).sections.macs.html(), `[Add a Mac…|data-pm="add"]`, "no linked Mac: Add a Mac by name");
  assert.equal(loadScreens({ direct: false, link: LINK }).sections.macs.html(), "");
});

test("the screens are wired: the script tag, the Settings group and icon, the picker's rows and taps, pairing with the Mac's own session", () => {
  const html = src("phone/index.html"), lk = src("addons/link/renderer.js"), pm = src("phone/macs.js");
  assert.match(lk, /if \(typeof pmxDraw === "function"\) pmxDraw\(\);\n  const rows = lkPickRows\(\);/, "one Mac per view: the picker always");
  assert.match(html, /<script src="\/phone\/reconnect\.js"><\/script>\n<script src="\/phone\/macs\.js"><\/script>\n<script src="\/phone\/flip\.js"><\/script>\n<script src="\/phone\/phone\.js">/);
  assert.ok(require("../src/lib/settingsmenu").layout(["macs"]).length === 1, "a section outside the groups never lists");
  assert.match(src("renderer/settings-menu.js"), /\n  macs: '</);
  assert.match(lk, /typeof pmOn === "function" && pmOn\(\) \? pmPickRows\(\) :/);
  assert.match(lk, /data-lk-go="\$\{esc\(r\.go \?\? r\.mac \?\? ""\)\}"/);
  assert.match(lk, /if \(typeof pmGo === "function" && pmGo\(go\)\) return;/);
  assert.match(pm, /fetch\("https:\/\/" \+ host \+ "\/auth\/register", \{ method: "POST", credentials: "include"/);
  assert.match(pm, /if \(!CRPhoneMacs\.allowed\(host, pmMac\(\)\.home\)\) throw/);
  assert.match(pm, /localStorage\.setItem\(CRPhoneMacs\.scopeKey\(mac\.host\), "tailnet"\)/);
});

test("Add a Mac's code field takes the phone pairing code (letters and digits, as the sign-in page), at 16px so iOS never zooms", () => {
  const fsx = require("fs"), px = require("path");
  const macs = fsx.readFileSync(px.join(__dirname, "../src/phone/macs.js"), "utf8");
  const field = /<input[^>]*data-pm-code[^>]*>/.exec(macs)[0];
  assert.ok(!/numeric/.test(field), field);
  for (const a of ['inputmode="text"', 'autocapitalize="characters"', 'maxlength="9"']) assert.ok(field.includes(a), a);
  assert.match(fsx.readFileSync(px.join(__dirname, "../src/phone/extras.css"), "utf8"), /\.phone \.lk-in \{ font-size: 16px; \}/);
});

// ---------- a switch to another Mac (phone/flip.js): the tank crosses the reload ----------
test("the hand-over counts only fresh, once, and keeps only a scene object", () => {
  const now = 1_000_000;
  assert.deepEqual(M.flipTaken(JSON.stringify({ t: now - 2000, scene: { theme: "aquarium", state: {} } }), now), { scene: { theme: "aquarium", state: {} } });
  assert.deepEqual(M.flipTaken(JSON.stringify({ t: now, scene: "x" }), now), { scene: null });
  assert.equal(M.flipTaken(JSON.stringify({ t: now - M.FLIP_MS - 1 }), now), null, "a switch that never loaded hides no later page");
  assert.equal(M.flipTaken(JSON.stringify({ t: now + 5 }), now), null);
  for (const bad of [null, "", "{", "[]", JSON.stringify({ scene: {} })]) assert.equal(M.flipTaken(bad, now), null, String(bad));
});

function loadFlip({ stash = true, roster = [], ls = null, dom = null } = {}) {
  const store = {}, cls = new Set(), listeners = {}, timers = [];
  let obsFn = null;
  if (stash) store["cr.macFlip"] = JSON.stringify({ t: Date.now(), scene: { theme: "aquarium", state: { n: 1 } } });
  const restored = [];
  const ctx = vm.createContext({
    window: { CR_PHONE: true, addEventListener: (n, f) => { listeners[n] = f; }, removeEventListener: (n) => { delete listeners[n]; } },
    CRPhoneMacs: M, roster, Themer: { sceneRestore: (s) => restored.push(s), sceneSnapshot: () => ({ theme: "aquarium", state: { n: 2 } }) },
    sessionStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
    setTimeout: (f, ms) => { timers.push({ f, ms, on: true }); return timers.length; }, clearTimeout: (i) => { if (timers[i - 1]) timers[i - 1].on = false; },
    MutationObserver: function (f) { obsFn = f; this.observe = () => {}; this.disconnect = () => { obsFn = null; }; },
    document: { readyState: "complete", documentElement: { classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c) } }, querySelector: () => ({}), ...(dom || {}) },
    Date, JSON, Array,
  });
  if (ls) { ctx.localStorage = { getItem: (k) => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; } }; ctx.window.crMac = { view: "mini.tail1234.ts.net", home: "desk.tail1234.ts.net" }; }
  ctx.globalThis = ctx;
  vm.runInContext(src("phone/flip.js"), ctx);
  const fire = (ms) => timers.filter((t) => t.on && t.ms === ms).forEach((t) => { t.on = false; t.f(); });
  return { ctx, store, cls, listeners, restored, fire, mutate: () => obsFn && obsFn() };
}

test("after a switch the app stays hidden over the tank until the new Mac's list is drawn and quiet, then fades in", () => {
  const roster = [];
  const f = loadFlip({ roster });
  assert.ok(f.cls.has("mac-flip"));
  assert.equal(f.store["cr.macFlip"], undefined, "read once");
  assert.deepEqual(f.restored, [{ theme: "aquarium", state: { n: 1 } }], "the fish carry over");
  f.fire(300);
  assert.ok(f.cls.has("mac-flip"), "no rows yet: still hidden");
  roster.push({ key: "a" }); f.mutate(); f.mutate();
  f.fire(300);
  assert.ok(!f.cls.has("mac-flip") && f.cls.has("mac-flip-in"));
  f.fire(450);
  assert.ok(!f.cls.has("mac-flip-in"));
});

test("a dropped connection or a sign-in shows the page at once; the cap shows it whatever happens; no hand-over, no veil", () => {
  let f = loadFlip();
  f.listeners["cr-conn"]({ detail: { mode: "online" } });
  assert.ok(f.cls.has("mac-flip"));
  f.listeners["cr-conn"]({ detail: { mode: "signedout" } });
  assert.ok(!f.cls.has("mac-flip"));
  f = loadFlip(); f.fire(5000); assert.ok(!f.cls.has("mac-flip"));
  f = loadFlip({ stash: false }); assert.ok(!f.cls.has("mac-flip"));
  f.ctx.window.crFlipStash();
  assert.deepEqual(JSON.parse(f.store["cr.macFlip"]).scene, { theme: "aquarium", state: { n: 2 } });
});

test("leaving keeps a picture of this Mac's list and its stylesheets; landing on it lays the picture (styled, ids stripped, untappable) over the list area until the live list takes its place", async () => {
  const ls = {};
  const mkEl = (tag) => {
    const el = { tag, cls: new Set(), attrs: {}, style: {}, kids: [], parentNode: null, innerHTML: "", offsetTop: 0, offsetHeight: 0,
      classList: { add: (c) => el.cls.add(c) }, set className(v) { v.split(" ").forEach((c) => el.cls.add(c)); },
      getAttribute: (k) => (k === "href" ? el.href : el.attrs[k]), set rel(v) { el.attrs.rel = v; },
      setAttribute: (k, v) => { el.attrs[k] = v; }, removeAttribute: (k) => { delete el.attrs[k]; },
      querySelectorAll: () => (el.innerHTML.includes("id=") ? [{ removeAttribute: () => { el.stripped = true; } }] : []),
      insertBefore: (n) => { n.parentNode = el; el.kids.push(n); }, removeChild: (n) => { el.kids = el.kids.filter((k) => k !== n); n.parentNode = null; } };
    return el;
  };
  const rail = mkEl("aside"), list = mkEl("div"), head = mkEl("head");
  list.parentNode = rail; list.innerHTML = '<div id="rows">Lee</div>'; list.offsetTop = 60; list.offsetHeight = 700;
  rail.querySelector = () => list;
  const sheet = (href) => { const l = mkEl("link"); l.href = href; l.parentNode = head; return l; };
  let links = [sheet("/styles.css"), sheet("/addons/desk/desk.css"), sheet("/account.css"), sheet("/addons/link/link.css")];
  const dom = { querySelector: (q) => (q === ".rail" ? rail : q.includes("pscroll") ? list : null), createElement: mkEl, head,
    querySelectorAll: (q) => (q.includes("stylesheet") ? links : []) };
  head.insertBefore = (n, at) => { n.parentNode = head; links.splice(links.indexOf(at), 0, n); };
  head.appendChild = (n) => { n.parentNode = head; links.push(n); };
  let f = loadFlip({ stash: false, ls, dom });
  f.ctx.window.crFlipStash();
  const kept = JSON.parse(ls["cr.phone.ghost@mini.tail1234.ts.net.list"]);
  assert.equal(kept.html, '<div id="rows">Lee</div>', "keyed @host. so removing that Mac clears it");
  assert.deepEqual(kept.css, ["/styles.css", "/addons/desk/desk.css", "/account.css", "/addons/link/link.css"], "the picture keeps its page's stylesheets");
  // The new page has only its own sheets: the add-ons' come with the first snapshot, after the picture is up.
  links = [sheet("/styles.css"), sheet("/account.css")];
  ls["cr.phone.ghost@mini.tail1234.ts.net.list"] = JSON.stringify({ ...kept, css: [...kept.css, "https://evil.example/x.css", "/addons/../x.css"] });
  const roster = [];
  f = loadFlip({ roster, ls, dom });
  const g = rail.kids[0];
  assert.ok(g && g.cls.has("pf-ghost") && g.cls.has("pscroll"));
  assert.equal(g.innerHTML, kept.html);
  assert.ok(g.stripped, "no script finds the copy by id");
  assert.equal(g.attrs["aria-hidden"], "true");
  assert.deepEqual([g.style.top, g.style.height], ["60px", "700px"]);
  assert.deepEqual(links.map((l) => l.href), ["/styles.css", "/addons/desk/desk.css", "/account.css", "/addons/link/link.css"],
    "the add-on sheets go back where they were; nothing off-site or outside /addons/");
  assert.equal(g.style.visibility, "hidden", "never painted unstyled");
  links.filter((l) => l.onload).forEach((l) => l.onload());
  await new Promise((r) => setImmediate(r));
  assert.equal(g.style.visibility, "", "shown once its sheets are in");
  roster.push({ key: "a" }); f.mutate(); f.fire(300);
  assert.ok(!f.cls.has("mac-flip") && !f.cls.has("mac-flip-in"), "over a picture: one-frame swap, no cross-fade");
  assert.equal(rail.kids.length, 0, "the picture is gone once the live list is in");
  ls["cr.phone.ghost@mini.tail1234.ts.net.list"] = JSON.stringify({ t: Date.now(), html: "<b>no sheets</b>" });
  loadFlip({ ls, dom });
  assert.equal(rail.kids.length, 0, "a picture kept before it carried its sheets is not shown");
  ls["cr.phone.ghost@mini.tail1234.ts.net.list"] = JSON.stringify({ t: Date.now() - 15 * 864e5, html: "<b>old</b>", css: [] });
  loadFlip({ ls, dom });
  assert.equal(rail.kids.length, 0, "a picture over 14 days old is not shown");
});

test("every way onto another Mac hands the tank over; the page loads flip.js; the phone paints its own theme first", () => {
  const sh = src("phone/shim.js");
  assert.match(sh, /keep\(M\.K\.mac, host\); flipStash\(\); location\.replace\(ROOT\);/);
  assert.match(sh, /const showHome = \(\) => \{ if \(DIRECT\) keep\(M\.K\.mac, null\); if \(VIEW\) flipStash\(\); location\.replace\(ROOT\); \};/);
  assert.match(sh, /keep\(M\.K\.mac, null\); conn\.stop\(\); flipStash\(\);\n    location\.replace/);
  assert.match(src("phone/index.html"), /<script src="\/phone\/macs\.js"><\/script>\n<script src="\/phone\/flip\.js"><\/script>\n<script src="\/phone\/phone\.js">/);
  const css = src("phone/extras.css");
  assert.match(css, /html\.mac-flip \.rail > :not\(\.ptop\):not\(\.pf-ghost\):not\(\.pfab-at\) \{ opacity: 0; pointer-events: none; \}/, "the frame stays; the list waits");
  assert.match(css, /\.rail > \.pf-ghost \{ position: absolute;[^}]*pointer-events: none; \}/, "the picture is never tapped");
  assert.match(src("renderer/themer.js"), /apply\(new URLSearchParams\(location\.search\)\.get\("skin"\) \|\| phoneSkin\(\) \|\| T\.DEFAULT\);/);
});
