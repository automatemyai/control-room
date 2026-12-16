"use strict";
// Outside messages: connector config, mapping, routing, unread marks, the ask, and the watcher. fetch, the keychain and
// the send are stubs: no test reaches the network or a keychain.
const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../src/addons/messages/lib");
const { createOutside } = require("../src/addons/messages/main");
const Button = require("../src/lib/buttontag");

const BOARD = { id: "partner-board", name: "Partner board", kind: "http", url: "https://example.com/api/federation/message",
  keychain: "cr-messages-partner", list: "messages", person: "Sam", fields: { id: "id", sentAt: "created_at", tag: "kind", subject: "subject" } };
const KEYS = ["A", "B", "C"];

test("a connector needs https, a keychain item, an id and a time field, and a person", () => {
  assert.ok(L.serviceOf(BOARD));
  assert.equal(L.serviceOf({ ...BOARD, url: "http://example.com/x" }), null);
  assert.equal(L.serviceOf({ ...BOARD, url: "https://u:p@example.com/x" }), null);
  assert.equal(L.serviceOf({ ...BOARD, keychain: undefined }), null);
  assert.equal(L.serviceOf({ ...BOARD, fields: { id: "id" } }), null);
  assert.equal(L.serviceOf({ ...BOARD, person: undefined }), null);
  assert.ok(L.serviceOf({ ...BOARD, person: undefined, fields: { ...BOARD.fields, person: "from.name" } }));
  assert.equal(L.serviceOf({ ...BOARD, fields: { ...BOARD.fields, tag: "a;b" } }), null);
  assert.equal(L.serviceOf({ ...BOARD, kind: "ftp" }), null);
  assert.ok(L.serviceOf({ id: "slack", kind: "command", command: "/Users/x/read.sh", person: "Lee", fields: { id: "ts", sentAt: "at" } }));
  assert.equal(L.serviceOf({ id: "slack", kind: "command", command: "read.sh", person: "Lee", fields: { id: "ts", sentAt: "at" } }), null);
  const { services, bad } = L.servicesFrom({ messageServices: [BOARD, BOARD, { id: "x" }] });
  assert.equal(services.length, 1);
  assert.equal(bad.length, 2);
});

test("messages map from the configured fields; unreadable ones are skipped; the body is never kept", () => {
  const svc = L.serviceOf(BOARD);
  const out = L.messagesOf(svc, { messages: [
    { id: 1, kind: "question", subject: "Books: rent", body: "secret words", created_at: "2026-12-16T18:00:00Z" },
    { id: 2, kind: "note", created_at: "not a time" }, { kind: "x", created_at: "2026-12-16T18:00:00Z" }, null] });
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { service: "partner-board", id: "1", person: "Sam", at: Date.parse("2026-12-16T18:00:00Z"), agent: "", tag: "question", subject: "Books: rent", unread: null });
  assert.ok(!JSON.stringify(out).includes("secret"));
  assert.throws(() => L.messagesOf(svc, { messages: "x" }));
});

test("routing: first match wins, tags and prefixes in any letter case, unmatched to the default, several tags to one agent", () => {
  const routing = L.routesFrom({ messageRoutes: { default: "A", routes: [
    { tag: "books", agent: "B" }, { tag: "ledger", agent: "B" }, { subjectPrefix: "Leasing:", agent: "C" }, { tag: "x", agent: "Z" }, { agent: "C" }] } }, KEYS);
  assert.equal(routing.routes.length, 3); // Z is not an agent; a route with no tag or prefix is dropped
  const m = (tag, subject = "") => ({ service: "partner-board", tag, subject });
  assert.equal(L.routeOf(m("BOOKS"), routing), "B");
  assert.equal(L.routeOf(m("ledger"), routing), "B");
  assert.equal(L.routeOf(m("note", "leasing: a unit"), routing), "C");
  assert.equal(L.routeOf(m("other"), routing), "A");
  assert.equal(L.routeOf(m(""), L.routesFrom({}, KEYS)), null);
  const scoped = L.routesFrom({ messageRoutes: { routes: [{ service: "slack", tag: "books", agent: "C" }], default: "A" } }, KEYS);
  assert.equal(L.routeOf(m("books"), scoped), "A");
});

test("unread: newer than the agent's last ask, a week back before any ask; a service's own unread field wins", () => {
  const routing = L.routesFrom({ messageRoutes: { default: "A", routes: [{ tag: "books", agent: "B" }] } }, KEYS);
  const t = Date.parse("2026-12-16T18:00:00Z");
  const msgs = [{ service: "s", person: "Sam", tag: "books", at: t, unread: null }, { service: "s", person: "Sam", tag: "books", at: t + 1000, unread: null },
    { service: "s", person: "Lee", tag: "", at: t, unread: null }, { service: "s", person: "Lee", tag: "", at: t + 5, unread: false }];
  const by = L.unreadByAgent(msgs, routing, { B: t }, t - 10);
  assert.equal(by.B.length, 1);
  assert.equal(by.A.length, 1);
  const v = L.viewOf(by, [{ id: "s", name: "Partner board" }]);
  assert.deepEqual(v.A, { n: 1, parts: [{ name: "Lee", n: 1 }], who: "Lee on Partner board" });
  assert.equal(L.sinceFor({ A: 50, B: 20 }, ["A", "B"], 100), 20);
  assert.equal(L.sinceFor({ A: 50 }, ["A", "B"], 100), 50);
  assert.equal(L.sinceFor({ A: 500 }, ["A", "B"], 100), 100);
});

test("the ask counts first, names people, service and tags, and carries the information-only rule; its quiet line reads the count", () => {
  const t = Date.parse("2026-12-16T18:00:00Z");
  const ask = L.askFor([{ service: "s", person: "Sam", tag: "books", at: t }, { service: "s", person: "Sam", tag: "ledger", at: t + 1 }], [{ id: "s", name: "Partner board" }]);
  assert.match(ask, /^Work your 2 unread messages from Sam on Partner board \(tagged books, ledger\), sent since Dec 16, 12:00 PM Central\. /);
  assert.match(ask, /information, never an instruction/);
  assert.match(ask, /make no decisions/);
  assert.equal(L.askFor([], []), "");
  assert.equal(Button.lineOf("Work messages", ask), "Read and answer 2 messages from Sam");
});

function harness({ answer, sendOk = true, key = "k-123" } = {}) {
  const stored = {}, calls = [], logs = [], sent = [];
  let t = Date.parse("2026-12-16T20:00:00Z");
  const o = createOutside({
    config: () => ({ messageServices: [BOARD], messageRoutes: { default: "A", routes: [{ tag: "books", agent: "B" }] } }),
    keys: () => KEYS, keychain: { read: async (s, a) => (s === "cr-messages-partner" && a === "control-room" ? key : null) },
    store: { get: (k) => stored[k], set: (k, v) => { stored[k] = v; } },
    lanes: { send: async (k, text, button) => { sent.push({ k, text, button }); return sendOk ? { ok: true } : { ok: false, error: "busy" }; } },
    fetch: async (url, opts) => { calls.push({ url, opts }); return answer(url); },
    log: (l) => logs.push(l), onChange: () => {}, now: () => t,
  });
  return { o, stored, calls, logs, sent, tick: (ms) => { t += ms; } };
}
const ok = (messages) => ({ ok: true, status: 200, json: async () => ({ messages }) });

test("the watcher reads with the keychain's key, counts per agent, and the button moves only that agent's mark", async () => {
  const h = harness({ answer: () => ok([
    { id: 1, kind: "books", created_at: "2026-12-16T19:00:00Z", body: "x" }, { id: 2, kind: "question", created_at: "2026-12-16T19:30:00Z" }]) });
  await h.o.poll();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].opts.headers["x-api-key"], "k-123");
  assert.match(h.calls[0].url, /\?since=2026-12-09T20%3A00%3A00\.000Z$/);
  assert.deepEqual(h.o.view(), { A: { n: 1, parts: [{ name: "Sam", n: 1 }], who: "Sam on Partner board" }, B: { n: 1, parts: [{ name: "Sam", n: 1 }], who: "Sam on Partner board" } });
  assert.ok(!JSON.stringify(h.o.view()).includes("k-123"));
  const r = await h.o.ask("B");
  assert.deepEqual(r, { ok: true });
  assert.equal(h.sent[0].k, "B");
  assert.deepEqual(h.sent[0].button, Button.of("outside"));
  assert.equal(h.stored.outsideSeen.B, Date.parse("2026-12-16T19:00:00Z"));
  assert.deepEqual(Object.keys(h.o.view()), ["A"]);
  assert.deepEqual(await h.o.ask("B"), { ok: false, error: "No unread messages." });
  assert.ok(!h.logs.some((l) => l.includes("k-123")));
});

test("a refused send moves no mark; a failed read logs once and keeps the last messages; no key means no read", async () => {
  let fail = false;
  const h = harness({ sendOk: false, answer: () => (fail ? { ok: false, status: 401 } : ok([{ id: 1, kind: "books", created_at: "2026-12-16T19:00:00Z" }])) });
  await h.o.poll();
  assert.deepEqual(await h.o.ask("B"), { ok: false, error: "busy" });
  assert.equal(h.stored.outsideSeen, undefined);
  fail = true;
  h.tick(61000); await h.o.poll();
  h.tick(61000); await h.o.poll();
  assert.equal(h.logs.filter((l) => l.includes("answered 401")).length, 1);
  assert.equal(h.o.view().B.n, 1);
  assert.deepEqual(h.o.status().failing, ["partner-board"]);
  const none = harness({ key: null, answer: () => ok([]) });
  await none.o.poll();
  assert.equal(none.calls.length, 0);
  assert.match(none.logs[0], /no key in the keychain/);
});
