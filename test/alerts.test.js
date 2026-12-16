"use strict";
// Lock-screen alerts (SPEC "Phone · Lock-screen alerts"): what makes an alert (a lane newly needs him, a running flush
// is done, a flush lane waited 15 minutes: delayed), each kind's on/off in Settings → Alerts, that nothing goes out while he is at the Mac (idle
// under 5 minutes and unlocked), that alerts carry no message text, and the push subscription's lifecycle (accepted
// only from a push service, VAPID keys made once at 0600, dropped on 404/410, on sign-out and on Forget phones).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");
const { nextAlerts, stuckKeys, allowed, isAway, openTarget, KINDS, WAIT_MS, WAITING_MS, waitingKeys, AWAY_IDLE_S, noticeAlert, noticeIsNew, FRESH_MS } = require("../src/lib/alerts");
const { createAlertWatch } = require("../src/main/alertwatch");
const { createPush, cleanSub } = require("../src/main/phone/push");

const names = { A: "A Data Ingest", G: "G Field Ops" };
const running = { n: 1200, phase: "running" };

test("the delayed clock: 15 minutes, restarted by his click", () => {
  assert.equal(WAIT_MS, 15 * 60_000);
  const ep = { A: { start: 0 }, G: { start: 10 * 60_000 } };
  assert.deepEqual(stuckKeys(ep, 0, WAIT_MS - 1), []);
  assert.deepEqual(stuckKeys(ep, 0, WAIT_MS), ["A"]);
  assert.deepEqual(stuckKeys(ep, 5 * 60_000, WAIT_MS), [], "a click 5 minutes in restarts it");
  assert.deepEqual(stuckKeys(ep, 0, 25 * 60_000), ["A", "G"]);
});

test("away = screen locked, or 5 minutes without keyboard or mouse", () => {
  assert.equal(AWAY_IDLE_S, 300);
  assert.equal(isAway(0, false), false);
  assert.equal(isAway(299, false), false);
  assert.equal(isAway(300, false), true);
  assert.equal(isAway(0, true), true);
});

test("the first look makes no alerts: an app start never alerts on what was already true", () => {
  const r = nextAlerts(null, { needs: ["A"], flush: { n: 1200, phase: "done" }, stuck: ["A"] }, true, names);
  assert.deepEqual(r.alerts, []);
});

test("a lane newly in needs-you alerts once, by name, opening its chat; no message text", () => {
  let st = nextAlerts(null, { needs: [] }, true, names).state;
  let r = nextAlerts(st, { needs: ["A"] }, true, names);
  assert.deepEqual(r.alerts, [{ tag: "needs-A", title: "A Data Ingest", body: "needs you", open: "chat:A" }]);
  r = nextAlerts(r.state, { needs: ["A"] }, true, names);
  assert.deepEqual(r.alerts, [], "still waiting is not new");
  r = nextAlerts(r.state, { needs: [] }, true, names);
  r = nextAlerts(r.state, { needs: ["A"] }, true, names);
  assert.equal(r.alerts.length, 1, "a new episode alerts again");
  for (const a of r.alerts) assert.deepEqual(Object.keys(a).sort(), ["body", "open", "tag", "title"]);
});

test("nothing goes out while he is at the Mac, and it is not sent later when he leaves", () => {
  let st = nextAlerts(null, { needs: [], flush: running }, false).state;
  let r = nextAlerts(st, { needs: ["A"], flush: running }, false, names);
  assert.deepEqual(r.alerts, [], "at the desk");
  r = nextAlerts(r.state, { needs: ["A"], flush: running }, true, names);
  assert.deepEqual(r.alerts, [], "leaving later sends nothing for what he already saw");
  r = nextAlerts(r.state, { needs: ["A"], flush: { n: 1200, phase: "done" } }, false, names);
  assert.deepEqual(r.alerts, []);
});

test("a flush he saw running alerts when it is done (once), opening the Flush screen", () => {
  let st = nextAlerts(null, { needs: [], flush: running }, true).state;
  let r = nextAlerts(st, { needs: [], flush: { n: 1200, phase: "done" } }, true, names);
  assert.deepEqual(r.alerts, [{ tag: "flush-1200", title: "Flush 1200 done", body: "Every lane in it is through.", open: "flush" }]);
  assert.deepEqual(nextAlerts(r.state, { needs: [], flush: { n: 1200, phase: "done" } }, true).alerts, []);
  // A done flush seen first (a restart after it finished), or a different number, is not "now done".
  st = nextAlerts(null, { needs: [], flush: { n: 1199, phase: "running" } }, true).state;
  assert.deepEqual(nextAlerts(st, { needs: [], flush: { n: 1200, phase: "done" } }, true).alerts, []);
});

test("a delayed flush alerts once per lane episode, in plain words, only while the flush runs", () => {
  let st = nextAlerts(null, { needs: ["G"], flush: running, stuck: [] }, true).state;
  let r = nextAlerts(st, { needs: ["G"], flush: running, stuck: ["G"] }, true, names);
  assert.deepEqual(r.alerts, [{ tag: "stuck-1200-G", title: "Flush 1200 is waiting on you", body: "G Field Ops has waited 15 min", open: "chat:G" }]);
  assert.deepEqual(nextAlerts(r.state, { needs: ["G"], flush: running, stuck: ["G"] }, true).alerts, []);
  st = nextAlerts(null, { needs: [], flush: null, stuck: [] }, true).state;
  assert.deepEqual(nextAlerts(st, { needs: [], flush: null, stuck: ["G"] }, true).alerts, []);
});

test("each kind has its own switch (absent = on); an unknown kind never goes", () => {
  assert.deepEqual(KINDS.map((k) => [k.setting, k.label]),
    [["alertStuck", "Flush delayed"], ["alertDone", "Flush done"], ["alertNeeds", "A lane needs you"], ["alertWaiting", "A lane waits an hour"], ["alertNotify", "A lane notifies you"], ["alertProposal", "A thread agent asks you"], ["alertSignedOut", "Signed out"]]);
  assert.deepEqual(allowed([{ tag: "proposal-x" }], { alertProposal: false }), []);
  assert.equal(allowed([{ tag: "proposal-x" }], {}).length, 1);
  const all = [{ tag: "stuck-7-G" }, { tag: "flush-7" }, { tag: "needs-A" }, { tag: "other-1" }];
  assert.deepEqual(allowed(all, {}).map((a) => a.tag), ["stuck-7-G", "flush-7", "needs-A"]);
  assert.deepEqual(allowed(all, null).map((a) => a.tag), ["stuck-7-G", "flush-7", "needs-A"]);
  assert.deepEqual(allowed(all, { alertNeeds: false, alertDone: false }).map((a) => a.tag), ["stuck-7-G"]);
  assert.deepEqual(allowed(all, { alertStuck: false }).map((a) => a.tag), ["flush-7", "needs-A"]);
  assert.deepEqual(allowed(all, { alertStuck: false, alertDone: false, alertNeeds: false }), []);
  assert.deepEqual(allowed(all, { alertStuck: true, alertDone: true, alertNeeds: true }).length, 3);
});

test("an alert's tap target is only the Flush screen or a known lane's chat", () => {
  const ok = (k) => k === "A";
  assert.equal(openTarget("flush", ok), "flush");
  assert.equal(openTarget("inbox", ok), "inbox");
  assert.equal(openTarget("chat:A", ok), "chat:A");
  assert.equal(openTarget("chat:Z", ok), null);
  assert.equal(openTarget("https://evil", ok), null);
  assert.equal(openTarget("chat:A/../x", ok), null);
});

// ---------- the watch in main ----------

function watchSetup({ idle = 0, mac = false } = {}) {
  const pm = new EventEmitter();
  pm.idle = idle;
  pm.getSystemIdleTime = () => pm.idle;
  const sent = [];
  const push = { send: async (a) => { sent.push(a); return { sent: 1 }; } };
  const records = { A: { status: "read" }, G: { status: "read" } };
  const clock = { now: 1_800_000_000_000 };
  const tx = { episodes: {}, clickAt: 0 };
  const settings = {};
  const props = [];
  let view = null;
  const shown = [], front = { on: false };
  const w = createAlertWatch({ ...(mac ? { notify: (x) => shown.push(x), focused: () => front.on } : {}), powerMonitor: pm, push, clock: tx, settings: () => settings, flushView: () => view, records, isRunning: () => true,
    nameOf: (k) => names[k], keys: ["A", "G"], now: () => clock.now, log: () => {}, proposals: () => props });
  return { shown, front, pm, sent, records, clock, tx, settings, w, props, setView: (v) => { view = v; } };
}

test("main sends alerts only while the Mac is idle 5 minutes or locked", () => {
  const s = watchSetup({ idle: 10 });
  s.w.tick();
  s.records.A = { status: "needs" };
  s.w.tick();
  assert.equal(s.sent.length, 0, "at the desk: no alert");
  s.records.A = { status: "read" }; s.w.tick();
  s.pm.idle = 300;
  s.records.A = { status: "needs" }; s.w.tick();
  assert.deepEqual(s.sent.map((a) => a.tag), ["needs-A"]);
  s.pm.idle = 0; s.pm.emit("lock-screen");
  s.records.G = { status: "needs" }; s.w.tick();
  assert.deepEqual(s.sent.map((a) => a.tag), ["needs-A", "needs-G"], "locked counts as away");
  s.pm.emit("unlock-screen");
  assert.equal(s.w.away(), false);
});

test("main's delayed alert uses the wait clock's episodes, for lanes in the running flush only", () => {
  const s = watchSetup({ idle: 600 });
  s.setView({ n: 7, phase: "running", lanes: { G: { group: "flush" }, A: { group: "free" } } });
  s.records.G = { status: "needs" }; s.records.A = { status: "needs" };
  s.w.tick();
  s.tx.episodes = { G: { start: s.clock.now }, A: { start: s.clock.now } };
  s.clock.now += WAIT_MS;
  s.w.tick();
  assert.deepEqual(s.sent.map((a) => a.tag), ["stuck-7-G"]);
});

test("main drops a kind he turned off before the send, and never sends it late when he turns it back on", () => {
  const s = watchSetup({ idle: 600 });
  s.setView({ n: 7, phase: "running", lanes: { G: { group: "flush" } } });
  s.w.tick();
  s.settings.alertNeeds = false;
  s.records.G = { status: "needs" };
  s.tx.episodes = { G: { start: s.clock.now } };
  assert.deepEqual(s.w.tick(), []);
  assert.equal(s.sent.length, 0, "A lane needs you is off");
  s.settings.alertNeeds = true;
  s.w.tick();
  assert.equal(s.sent.length, 0, "turned back on: the earlier needs-you is old news");
  s.clock.now += WAIT_MS;
  s.w.tick();
  assert.deepEqual(s.sent.map((a) => a.tag), ["stuck-7-G"], "Flush delayed is on by default");
  s.setView({ n: 7, phase: "done", lanes: {} });
  s.settings.alertDone = false;
  s.w.tick();
  assert.deepEqual(s.sent.map((a) => a.tag), ["stuck-7-G"], "Flush done is off");
});

test("an agent's own notification: one alert per call, never its words, only read live and fresh", () => {
  const a = noticeAlert("G", "msg_01-abc:3", "G Field Ops");
  assert.deepEqual(a, { tag: "notify-G-msg01abc3", title: "G Field Ops", body: "sent you a notification", open: "chat:G" });
  assert.equal(noticeAlert("G", "msg_01-abc:3", "x").tag, a.tag, "the same call, the same tag");
  assert.notEqual(noticeAlert("G", "msg_01-abc:4").tag, a.tag);
  assert.deepEqual(noticeAlert("G", null), { tag: "notify-G", title: "G", body: "sent you a notification", open: "chat:G" });
  assert.deepEqual(allowed([a], {}), [a]);
  assert.deepEqual(allowed([a], { alertNotify: false }), []);
  assert.deepEqual(allowed([a], { alertNeeds: false }), [a], "its own switch, not A lane needs you");
  const now = 1_800_000_000_000, n = { kind: "notice", text: "Build is done", ts: now - 1000 };
  assert.equal(noticeIsNew(n, { live: true, now }), true);
  assert.equal(noticeIsNew(n, { live: false, now }), false, "a transcript's first read or a re-read");
  assert.equal(noticeIsNew(n, { live: undefined, now }), false);
  assert.equal(noticeIsNew({ ...n, ts: now - FRESH_MS }, { live: true, now }), false, "an old row");
  assert.equal(noticeIsNew({ ...n, ts: now + FRESH_MS }, { live: true, now }), false);
  assert.equal(noticeIsNew({ ...n, ts: undefined }, { live: true, now }), false);
  assert.equal(noticeIsNew({ ...n, kind: "assistant" }, { live: true, now }), false);
  assert.equal(noticeIsNew(null, { live: true, now }), false);
  // main feeds it from the transcript poll, never on a first read or a reset
  const main = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
  assert.match(main, /noticeIsNew\(item, \{ live: t\.polled && !reset, now: Date\.now\(\) \}\)\) alertWatch\.event\(noticeAlert\(key, item\.id, /);
  assert.match(main, /alertNotify: \[true, false\]/);
  for (const [f, list] of [["main/phone/routes.js", "PHONE_SETTINGS"], ["renderer/settings-menu.js", "ALERT_KEYS"]])
    assert.match(fs.readFileSync(path.join(__dirname, "../src", f), "utf8"), new RegExp(list + " = \\[[^\\]]*\"alertNotify\""), f);
});

test("main sends a thing that happened once, on the next tick, by the same rules as the rest; never late", () => {
  const s = watchSetup({ idle: 600 });
  const a = noticeAlert("G", "n1", "G Field Ops");
  s.w.tick();
  assert.equal(s.w.event(a), true);
  assert.equal(s.sent.length, 0, "it waits for the tick");
  s.w.tick();
  assert.deepEqual(s.sent, [a]);
  assert.equal(s.w.event(a), false, "the same tag is taken once");
  s.w.tick();
  assert.equal(s.sent.length, 1);
  assert.equal(s.w.event(null), false);
  assert.equal(s.w.event({ title: "no tag" }), false);
  // its switch off: dropped, and turning it back on sends nothing old
  s.settings.alertNotify = false;
  s.w.event(noticeAlert("G", "n2", "G Field Ops")); s.w.tick();
  s.settings.alertNotify = true; s.w.tick();
  assert.equal(s.sent.length, 1);
  // at the desk: dropped, never sent when the user walks away later
  s.pm.idle = 0;
  s.w.event(noticeAlert("A", "n3", "A Data Ingest")); s.w.tick();
  s.pm.idle = 600; s.w.tick();
  assert.equal(s.sent.length, 1);
  s.w.event(noticeAlert("A", "n4", "A Data Ingest")); s.w.tick();
  assert.deepEqual(s.sent.map((x) => x.tag), ["notify-G-n1", "notify-A-n4"]);
});

// ---------- push subscriptions ----------

const SUB = { endpoint: "https://web.push.apple.com/QGuH-abc", keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } };

function pushSetup(t, behave = () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-push-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const calls = [], made = { n: 0 };
  const wp = {
    generateVAPIDKeys: () => { made.n++; return { publicKey: "PUB" + made.n, privateKey: "PRIV" + made.n }; },
    sendNotification: async (sub, body, opts) => { calls.push({ sub, body: JSON.parse(body), opts }); behave(sub); return {}; },
  };
  const logs = [];
  return { dir, calls, made, push: createPush({ dir, subject: "https://cr.example.ts.net", webpush: wp, log: (m) => logs.push(m) }), logs, wp };
}

test("only a real push service's https endpoint with both keys is kept", () => {
  assert.ok(cleanSub(SUB));
  for (const bad of [null, {}, { ...SUB, endpoint: "http://web.push.apple.com/x" }, { ...SUB, endpoint: "https://evil.example/x" },
    { ...SUB, endpoint: "https://127.0.0.1/x" }, { ...SUB, endpoint: "https://web.push.apple.com:8443/x" }, { ...SUB, keys: { auth: "x" } },
    { ...SUB, endpoint: "https://user:pw@web.push.apple.com/x" }]) assert.equal(cleanSub(bad), null, JSON.stringify(bad));
  assert.ok(cleanSub({ ...SUB, endpoint: "https://fcm.googleapis.com/fcm/send/x" }));
});

test("VAPID keys are made once and kept at 0600 in the data dir; subscriptions too", (t) => {
  const p = pushSetup(t);
  assert.equal(p.push.publicKey(), "PUB1");
  assert.equal(p.push.publicKey(), "PUB1");
  const file = path.join(p.dir, "push-vapid.json");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(createPush({ dir: p.dir, webpush: p.wp, log: () => {} }).publicKey(), "PUB1", "a restart reads them back");
  assert.equal(p.made.n, 1);
  assert.deepEqual(p.push.subscribe(SUB), { ok: true, count: 1 });
  assert.equal(fs.statSync(path.join(p.dir, "push-subs.json")).mode & 0o777, 0o600);
  assert.equal(p.push.has(SUB.endpoint), true);
  assert.deepEqual(p.push.subscribe({ endpoint: "https://evil.example/x", keys: SUB.keys }).ok, false);
});

test("subscribe, send, unsubscribe; the same phone twice is one subscription", async (t) => {
  const p = pushSetup(t);
  p.push.subscribe(SUB); p.push.subscribe(SUB);
  assert.equal(p.push.count(), 1);
  const r = await p.push.send({ tag: "needs-A", title: "A Data Ingest", body: "needs you", open: "chat:A" });
  assert.deepEqual(r, { sent: 1, dropped: 0 });
  assert.deepEqual(p.calls[0].body, { tag: "cr-needs-A", title: "A Data Ingest", body: "needs you", open: "chat:A", mac: "cr.example.ts.net" }, "the sender's host, and its first label on the tag");
  assert.equal(p.calls[0].opts.topic, "crneedsA");
  assert.equal(p.calls[0].opts.vapidDetails.privateKey, "PRIV1");
  assert.equal(p.calls[0].opts.vapidDetails.subject, "https://cr.example.ts.net");
  p.push.unsubscribe(SUB.endpoint);
  assert.equal(p.push.count(), 0);
  assert.deepEqual(await p.push.send({ tag: "x" }), { sent: 0, dropped: 0 });
});

test("a 404 or 410 from the push service drops that subscription; other errors keep it; nothing is logged but the code", async (t) => {
  const two = { endpoint: "https://web.push.apple.com/second", keys: SUB.keys };
  const p = pushSetup(t, (sub) => { if (sub.endpoint === SUB.endpoint) throw Object.assign(new Error("gone"), { statusCode: 410 }); });
  p.push.subscribe(SUB); p.push.subscribe(two);
  assert.deepEqual(await p.push.send({ tag: "t" }), { sent: 1, dropped: 1 });
  assert.equal(p.push.has(SUB.endpoint), false);
  assert.equal(p.push.has(two.endpoint), true);
  const q = pushSetup(t, () => { throw Object.assign(new Error("busy"), { statusCode: 503 }); });
  q.push.subscribe(SUB);
  await q.push.send({ tag: "t" });
  assert.equal(q.push.count(), 1);
  for (const l of [...p.logs, ...q.logs]) assert.ok(!l.includes("push.apple.com") && !l.includes(SUB.keys.auth), l);
});

// ---------- each Mac sends its own alerts (a direct Mac signs with the phone's home Mac's pair) ----------

const HOME_PAIR = { publicKey: "B" + "h".repeat(86), privateKey: "k".repeat(43) };
function homeSetup(t, { trusted = ["home.example.ts.net"], key = HOME_PAIR } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-push-home-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const calls = [], asked = [], logs = [];
  const wp = { generateVAPIDKeys: () => ({ publicKey: "PUBOWN", privateKey: "PRIVOWN" }), sendNotification: async (sub, body, opts) => { calls.push({ sub, body: JSON.parse(body), opts }); return {}; } };
  const homes = { trusted: (h) => trusted.includes(h), fetchKey: async (h) => { asked.push(h); return key; } };
  const mk = () => createPush({ dir, subject: "https://laptop.example.ts.net", webpush: wp, homes, log: (m) => logs.push(m) });
  return { dir, calls, asked, logs, push: mk(), mk };
}

test("a phone whose home is another Mac: its subscription is kept with home, signed with that Mac's pair, fetched once and kept 0600", async (t) => {
  const p = homeSetup(t);
  assert.deepEqual(await p.push.subscribe(SUB, null, "Home.example.ts.net"), { ok: true, count: 1 });
  assert.deepEqual(p.asked, ["home.example.ts.net"]);
  const file = path.join(p.dir, "push-vapid-homes.json");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  await p.push.send({ tag: "needs-A", title: "A", body: "needs you", open: "chat:A" });
  assert.equal(p.calls[0].opts.vapidDetails.publicKey, HOME_PAIR.publicKey);
  assert.equal(p.calls[0].opts.vapidDetails.privateKey, HOME_PAIR.privateKey);
  assert.equal(p.calls[0].opts.vapidDetails.subject, "https://laptop.example.ts.net");
  assert.equal(p.calls[0].body.mac, "laptop.example.ts.net");
  assert.equal(p.calls[0].body.tag, "laptop-needs-A");
  await p.mk().send({ tag: "x" });
  assert.deepEqual(p.asked, ["home.example.ts.net"], "a restart reads the kept pair; not asked again");
  for (const l of p.logs) assert.ok(!l.includes(HOME_PAIR.privateKey) && !l.includes("push.apple.com"), l);
});

test("a home that is not a trusted linked Mac, or that gives no key, is refused; this Mac's own host means its own key", async (t) => {
  const p = homeSetup(t);
  assert.equal((await p.push.subscribe(SUB, null, "evil.example.ts.net")).ok, false);
  assert.equal((await p.push.subscribe(SUB, null, "not a host")).ok, false);
  assert.deepEqual(p.asked, []);
  const q = homeSetup(t, { key: null });
  const r = await q.push.subscribe(SUB, null, "home.example.ts.net");
  assert.equal(r.ok, false); assert.match(r.error, /alert key/);
  assert.equal(q.push.count(), 0);
  const own = homeSetup(t);
  assert.deepEqual(own.push.subscribe(SUB, null, "laptop.example.ts.net"), { ok: true, count: 1 });
  await own.push.send({ tag: "t" });
  assert.equal(own.calls[0].opts.vapidDetails.privateKey, "PRIVOWN");
  const none = createPush({ dir: own.dir, subject: "https://laptop.example.ts.net", webpush: { generateVAPIDKeys: () => ({}) }, log: () => {} });
  assert.equal((await none.subscribe(SUB, null, "home.example.ts.net")).ok, false, "no homes dep: no home is taken");
});

test("sign-out and Forget phones drop every alert subscription (the phone door wires it)", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-door-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { createPhoneDoor } = require("../src/main/phone/door");
  const handlers = {};
  const store = { data: {}, get(k) { return this.data[k]; }, set(k, v) { this.data[k] = v; } };
  const door = createPhoneDoor({ ipc: { handle: (c, f) => { handlers[c] = f; } }, fromApp: () => true, store, api: {}, off: false, dir, host: "cr.example.ts.net" });
  assert.ok(door.alerts);
  door.alerts.subscribe(SUB);
  door.stop(); // switching phone access off signs every phone out
  assert.equal(door.alerts.count(), 0);
  door.alerts.subscribe(SUB);
  assert.equal(handlers["cr:forget-phones"]({}).ok, true);
  assert.equal(door.alerts.count(), 0);
});

test("main pushes nothing to the phone in his hand: the alert waits as an in-app note for its next report", () => {
  const s = watchSetup({ idle: 1800 });
  s.w.tick();
  assert.deepEqual(s.w.phoneBeat(true, 5_000), []);
  assert.equal(s.w.away(), false, "on the phone, Mac idle 30 min: not away");
  assert.equal(s.w.macAway(), true, "the desktop's focused pane still stops counting as looked at");
  s.records.A = { status: "needs" };
  assert.deepEqual(s.w.tick(), []);
  assert.equal(s.sent.length, 0, "no push");
  assert.deepEqual(s.w.phoneBeat(true, 1_000), [{ title: "A Data Ingest", body: "needs you", open: "chat:A" }]);
  assert.deepEqual(s.w.phoneBeat(true, 1_000), [], "each note once");
  // He puts the phone down (page hidden): now the next one pushes.
  s.w.phoneBeat(false, 0);
  s.records.G = { status: "needs" };
  s.w.tick();
  assert.deepEqual(s.sent.map((a) => a.tag), ["needs-G"]);
});

test("a thread agent's new proposal: one generic alert that opens Drafts, never its title or detail", () => {
  let st = nextAlerts(null, { needs: [], proposals: ["p1"] }, true).state;
  assert.deepEqual(nextAlerts(st, { needs: [], proposals: ["p1"] }, true).alerts, [], "there at start: not new");
  const r = nextAlerts(st, { needs: [], proposals: ["p1", "p2"] }, true);
  assert.deepEqual(r.alerts, [{ tag: "proposal-p2", title: "Thread agent", body: "A thread agent is asking you to confirm something", open: "inbox" }]);
  assert.deepEqual(nextAlerts(r.state, { needs: [], proposals: ["p1", "p2"] }, true).alerts, []);
  assert.deepEqual(nextAlerts(r.state, { needs: [], proposals: ["p1", "p2", "p3"] }, false).alerts, [], "at the desk: never sent");
  assert.deepEqual(nextAlerts({ needs: [], stuck: [], flush: null }, { needs: [], proposals: ["p4"] }, true).alerts.map((a) => a.tag), ["proposal-p4"], "an older state without proposals");
});

test("main sends a new proposal's alert while he is away, unless he turned that kind off", () => {
  const s = watchSetup({ idle: 600 });
  s.w.tick();
  s.props.push("p1"); s.w.tick();
  assert.deepEqual(s.sent.map((a) => [a.tag, a.open]), [["proposal-p1", "inbox"]]);
  s.settings.alertProposal = false;
  s.props.push("p2"); s.w.tick();
  assert.equal(s.sent.length, 1, "off: not sent");
});

test("no phone host (config phoneHost unset): no phone door, no alerts, pairing refused", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-door-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { createPhoneDoor } = require("../src/main/phone/door");
  const handlers = {};
  const store = { data: {}, get(k) { return this.data[k]; }, set(k, v) { this.data[k] = v; } };
  const door = createPhoneDoor({ ipc: { handle: (c, f) => { handlers[c] = f; } }, fromApp: () => true, store, api: {}, off: false, dir });
  assert.equal(door.auth, null);
  assert.equal(door.alerts, null);
  door.start();
  assert.equal(door.watching(), false);
  assert.equal(handlers["cr:pair-phone"]({}).ok, false);
});

test("needs-you alerts only once the episode is 2 s old: a prompt Control Room answers itself never alerts", () => {
  const { settledNeeds, NEEDS_SETTLE_MS } = require("../src/lib/alerts");
  const now = 1_000_000, on = () => true;
  const recs = { A: { status: "needs", since: now - 300 }, B: { status: "needs", since: now - NEEDS_SETTLE_MS }, C: { status: "working", since: 0 } };
  assert.deepEqual(settledNeeds(["A", "B", "C", "D"], recs, on, now), ["B"]);
  assert.deepEqual(settledNeeds(["B"], recs, () => false, now), [], "a lane not running never alerts");
});

test("signed out: one alert per watchdog outage (its alertedAt), only while away, never at app start", () => {
  let r = nextAlerts(null, { needs: [], signedOut: "2026-12-04T13:34:00.000Z" }, true);
  assert.deepEqual(r.alerts, [], "already signed out when the app started: the watchdog told the Mac");
  r = nextAlerts(r.state, { needs: [], signedOut: "2026-12-04T13:34:00.000Z" }, true);
  assert.deepEqual(r.alerts, [], "same outage: never twice");
  r = nextAlerts(r.state, { needs: [], signedOut: "" }, true);
  assert.deepEqual(r.alerts, [], "cleared: no alert");
  r = nextAlerts(r.state, { needs: [], signedOut: "2026-12-04T15:00:00.000Z" }, true);
  assert.deepEqual(r.alerts.map((a) => [a.tag, a.title, a.open]), [["signedout-2026-12-04T15:00:00.000Z", "Signed out", ""]]);
  assert.doesNotMatch(r.alerts[0].body, /@/, "no email on a lock screen");
  r = nextAlerts(r.state, { needs: [], signedOut: "" }, true);
  assert.deepEqual(nextAlerts(r.state, { needs: [], signedOut: "2026-12-04T16:00:00.000Z" }, false).alerts, [], "at the desk: the watchdog's Mac notice is enough");
  assert.deepEqual(allowed([{ tag: "signedout-x" }], { alertSignedOut: false }), []);
  assert.equal(allowed([{ tag: "signedout-x" }], {}).length, 1);
});

test("main sends the signed-out alert through push once per outage while he is away", () => {
  let out = "";
  const pm = new EventEmitter(); pm.getSystemIdleTime = () => 600;
  const sent = [];
  const w = createAlertWatch({ powerMonitor: pm, push: { send: async (a) => { sent.push(a); return { sent: 1 }; } }, clock: { episodes: {}, clickAt: 0 },
    settings: () => ({}), flushView: () => null, records: {}, isRunning: () => true, nameOf: (k) => k, keys: [], now: () => 1_800_000_000_000,
    log: () => {}, signedOut: () => out });
  w.tick();
  out = "2026-12-04T15:00:00.000Z"; w.tick(); w.tick();
  assert.deepEqual(sent.map((a) => a.tag), ["signedout-2026-12-04T15:00:00.000Z"]);
});

test("sign-in ending: one alert per account and date, under the Signed out setting", () => {
  let st = nextAlerts(null, { needs: [] }, true).state;
  const e = { tag: "b@1", title: "b@'s sign-in ends Sun 3:15 AM" };
  let r = nextAlerts(st, { needs: [], ending: e }, true);
  assert.deepEqual(r.alerts, [{ tag: "signedout-ends-b@1", title: "Sign-in ending", body: "b@'s sign-in ends Sun 3:15 AM", open: "" }]);
  r = nextAlerts(r.state, { needs: [], ending: e }, true);
  assert.deepEqual(r.alerts, [], "same date: never twice");
  r = nextAlerts(r.state, { needs: [], ending: { tag: "b@2", title: "x" } }, true);
  assert.equal(r.alerts.length, 1, "a new date alerts again");
  assert.deepEqual(allowed(r.alerts, { alertSignedOut: false }), []);
});

// ---------- this Mac's own notifications, and quiet hours ----------

test("quiet hours: off unless turned on; 22:00 to 07:00 unless set; From inside, To outside; wraps midnight", () => {
  const { quietNow, quietSpan, validClock } = require("../src/lib/quiet");
  const at = (h, m) => new Date(2026, 0, 5, h, m);
  assert.deepEqual(quietSpan({}), { on: false, from: "22:00", to: "07:00" });
  assert.deepEqual(quietSpan({ quietHours: true, quietFrom: "25:00", quietTo: 7 }), { on: true, from: "22:00", to: "07:00" });
  assert.equal(quietNow({}, at(23, 0)), false, "never turned on");
  const on = { quietHours: true };
  assert.equal(quietNow(on, at(21, 59)), false);
  assert.equal(quietNow(on, at(22, 0)), true);
  assert.equal(quietNow(on, at(3, 0)), true);
  assert.equal(quietNow(on, at(6, 59)), true);
  assert.equal(quietNow(on, at(7, 0)), false);
  const day = { quietHours: true, quietFrom: "09:00", quietTo: "17:30" };
  assert.equal(quietNow(day, at(8, 59)), false);
  assert.equal(quietNow(day, at(17, 29)), true);
  assert.equal(quietNow(day, at(17, 30)), false);
  assert.equal(quietNow({ quietHours: true, quietFrom: "09:00", quietTo: "09:00" }, at(9, 0)), false, "no span");
  for (const v of ["00:00", "23:59", "07:05"]) assert.equal(validClock(v), true);
  for (const v of ["24:00", "7:05", "07:60", "", null, 700, "07:05:00"]) assert.equal(validClock(v), false);
});

test("where an alert goes: nowhere in quiet hours; the phone while away; this Mac only when on and Control Room is behind", () => {
  const { routeOf } = require("../src/lib/alerts");
  assert.equal(routeOf({ quiet: true, macAway: true, focused: false, macNotify: true }), "none");
  assert.equal(routeOf({ quiet: false, macAway: true, focused: false, macNotify: true }), "phone");
  assert.equal(routeOf({ quiet: false, macAway: false, focused: false, macNotify: true }), "mac");
  assert.equal(routeOf({ quiet: false, macAway: false, focused: true, macNotify: true }), "none");
  assert.equal(routeOf({ quiet: false, macAway: false, focused: false, macNotify: false }), "none");
});

test("main shows a Mac notification only at the Mac, with the switch on and the window behind; never the phone's push too", () => {
  const s = watchSetup({ idle: 10, mac: true });
  s.w.tick();
  s.records.A = { status: "needs" }; s.w.tick();
  assert.equal(s.shown.length, 0, "the switch was never turned on");
  s.settings.macNotify = true;
  s.records.A = { status: "read" }; s.w.tick();
  s.front.on = true;
  s.records.A = { status: "needs" }; s.w.tick();
  assert.equal(s.shown.length, 0, "Control Room is in front");
  s.front.on = false; s.w.tick();
  assert.equal(s.shown.length, 0, "not shown late once the window goes behind");
  s.records.G = { status: "needs" }; s.w.tick();
  assert.deepEqual(s.shown.map((a) => [a.title, a.body, a.open]), [["G Field Ops", "needs you", "chat:G"]]);
  assert.equal(s.sent.length, 0, "nothing pushed to the phone while at the Mac");
  s.settings.alertNeeds = false;
  s.records.G = { status: "read" }; s.w.tick(); s.records.G = { status: "needs" }; s.w.tick();
  assert.equal(s.shown.length, 1, "a kind turned off goes nowhere");
  s.settings.alertNeeds = true;
  s.pm.idle = 300;
  s.records.A = { status: "read" }; s.w.tick(); s.records.A = { status: "needs" }; s.w.tick();
  assert.equal(s.shown.length, 1, "away from the Mac: the phone's, not the Mac's");
  assert.deepEqual(s.sent.map((a) => a.tag), ["needs-A"]);
});

test("Signed out never shows as this Mac's notification: whatever confirmed the outage raised its own", () => {
  const { macKinds } = require("../src/lib/alerts");
  assert.deepEqual(macKinds([{ tag: "needs-A" }, { tag: "signedout-x" }, { tag: "signedout-ends-y" }, { tag: "flush-12" }, { tag: "other" }]).map((a) => a.tag), ["needs-A", "flush-12"]);
});

test("quiet hours: main sends nothing to either door, and nothing from them goes out afterwards", () => {
  const s = watchSetup({ idle: 300, mac: true });
  const d = new Date(s.clock.now), hh = String(d.getHours()).padStart(2, "0"), next = String((d.getHours() + 1) % 24).padStart(2, "0");
  Object.assign(s.settings, { macNotify: true, quietHours: true, quietFrom: `${hh}:00`, quietTo: `${next}:00` });
  s.w.tick();
  s.records.A = { status: "needs" }; s.w.tick();
  assert.equal(s.sent.length, 0, "away, in quiet hours");
  s.pm.idle = 10;
  s.records.G = { status: "needs" }; s.w.tick();
  assert.equal(s.shown.length, 0, "at the Mac, in quiet hours");
  s.settings.quietHours = false; s.pm.idle = 300; s.w.tick();
  assert.deepEqual([s.sent.length, s.shown.length], [0, 0], "what happened in quiet hours is never sent later");
});

test("the Mac notifier: title and body only, a click opens the alert's target, an unsupported Mac says so", () => {
  const { createMacNotify } = require("../src/main/macnotify");
  const made = [], opened = [];
  class N extends EventEmitter { constructor(o) { super(); this.o = o; made.push(this); } show() { this.shown = true; } static isSupported() { return N.ok; } }
  N.ok = true;
  const m = createMacNotify({ Notification: N, open: (t) => opened.push(t), log: () => {} });
  assert.deepEqual(m.send({ tag: "needs-A", title: "A Data Ingest", body: "needs you", open: "chat:A" }), { ok: true });
  assert.deepEqual(made[0].o, { title: "A Data Ingest", body: "needs you" });
  assert.equal(made[0].shown, true);
  made[0].emit("click");
  assert.deepEqual(opened, ["chat:A"]);
  assert.deepEqual(m.hello(), { ok: true });
  assert.deepEqual(made[1].o, { title: "Control Room", body: "Notifications are on." });
  N.ok = false;
  assert.equal(m.hello().ok, false);
  assert.equal(made.length, 2, "nothing made on a Mac that shows none");
  assert.equal(createMacNotify({ Notification: null, open() {} }).send({ title: "x" }).ok, false);
});

test("the new settings: the Mac's own switch never from the phone; quiet hours from both doors, a time checked as HH:MM", () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, "../src", f), "utf8");
  const main = read("main/main.js"), routes = read("main/phone/routes.js"), api = read("main/state-api.js");
  assert.match(main, /macNotify: \[true, false\], quietHours: \[true, false\], quietFrom: null, quietTo: null/);
  const allow = /const PHONE_SETTINGS = \[([^\]]*)\]/.exec(routes)[1];
  assert.doesNotMatch(allow, /macNotify/);
  for (const k of ["quietHours", "quietFrom", "quietTo"]) assert.match(allow, new RegExp(`"${k}"`));
  assert.match(api, /\(name === "quietFrom" \|\| name === "quietTo"\) && !require\("\.\.\/lib\/alerts"\)\.validClock\(value\)\) return;/);
  assert.match(main, /if \(!devSnapshot\.snapshotMode\(\) && !DEVICE_ONLY\) macNotify = /, "never from the dev snapshot or a Mac with no window");
  assert.match(main, /if \(!r\.ok\) \{ store\.set\("settings", \{ \.\.\.\(store\.get\("settings"\) \|\| \{\}\), macNotify: false \}\); notifyError = /);
});

test("a lane waiting on him an hour: needs-you or an unread finished turn, never his own reminder or a muted finish", () => {
  const now = 10 * WAITING_MS, old = now - WAITING_MS, fresh = now - WAITING_MS + 1;
  const on = () => true;
  const recs = {
    A: { status: "needs", since: old }, // asking an hour
    B: { status: "unread", since: old }, // finished an hour ago, unseen
    C: { status: "unread", since: fresh }, // not an hour yet
    D: { status: "unread", since: old, markedUnread: true }, // he marked it himself
    E: { status: "unread", since: old }, // muted lane's finish
    F: { status: "needs", since: old }, // muted, but asking: still waits on him
    G: { status: "read", since: old }, H: { status: "working", since: old },
  };
  const keys = Object.keys(recs);
  assert.deepEqual(waitingKeys(keys, recs, { E: true, F: true }, on, now), ["A", "B", "F"]);
  assert.deepEqual(waitingKeys(keys, recs, {}, (k) => k !== "A", now), ["B", "E", "F"], "a needs-you lane that is not running never alerts");
  assert.deepEqual(waitingKeys(["Z"], {}, {}, on, now), []);
  assert.deepEqual(waitingKeys(["A"], { A: { status: "needs" } }, {}, on, now), [], "no since: no clock");
});

test("a waited-an-hour alert goes once per episode, by name, opening the chat; no message text", () => {
  let st = nextAlerts(null, { needs: [], waiting: [] }, true, names).state;
  let r = nextAlerts(st, { needs: [], waiting: ["G"] }, true, names);
  assert.deepEqual(r.alerts, [{ tag: "waiting-G", title: "G Field Ops", body: "has waited on you 1 h", open: "chat:G" }]);
  r = nextAlerts(r.state, { needs: [], waiting: ["G"] }, true, names);
  assert.deepEqual(r.alerts, [], "still waiting is not new");
  r = nextAlerts(r.state, { needs: [], waiting: [] }, true, names);
  r = nextAlerts(r.state, { needs: [], waiting: ["G"] }, true, names);
  assert.equal(r.alerts.length, 1, "a new episode alerts again");
  assert.deepEqual(allowed(r.alerts, { alertWaiting: false }), [], "its own switch");
  assert.equal(nextAlerts(null, { needs: [], waiting: ["G"] }, true, names).alerts.length, 0, "an app start never alerts");
});
