"use strict";
// Missive (b) step (6): the missive-inbox add-on's Clear and Snooze. A button only for an action
// config names AND whose code word is saved; the code word posted under the rules' username (organization only on a shared
// thread), the post deleted whatever happens, a closed thread re-closed, the Inbox read again; a code word never leaves
// main; core's inboxAct falls through to it and the /missive/ door has no route to it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const R = require("../rules");

const TOKEN = "missive_pat-AbCdEf0123456789_xyz";
const CODE = "zebra-lantern-42";
const ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

function harness({ conv, post = () => reply(201, { posts: { id: "post-1" } }), del = () => reply(204), names = ["clear", "snooze-fri"], name,
  me = "u-me", inbox = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-rules-"));
  const calls = [], logs = [];
  let rereads = 0;
  const fetch = async (url, o = {}) => {
    const u = new URL(url), m = o.method || "GET";
    calls.push({ m, path: u.pathname + u.search, body: o.body ? JSON.parse(o.body) : null, auth: o.headers.authorization });
    if (m === "GET" && u.pathname === "/v1/users") return reply(200, { users: [{ id: "u-other" }, { id: me, me: true }] });
    if (m === "GET") return reply(200, { conversations: [conv] });
    if (m === "POST") return post();
    if (m === "DELETE") return del();
    return reply(200, {});
  };
  const rules = R.createMissiveRules({ dir, token: { peek: () => TOKEN }, names: () => names, name: () => name, fetch, sleep: async () => {},
    reread: async () => { rereads++; }, inInbox: () => inbox, log: (l) => logs.push(l) });
  return { rules, calls, logs, dir, rereads: () => rereads };
}
const shared = (closed = false) => ({ id: ID, organization: { id: "org-1" }, users: [{ id: "u-me", closed }, { id: "u-other", closed: false }] });
const priv = (closed = false) => ({ id: ID, organization: null, users: [{ id: "u-me", closed }] });

test("rules: a button only for an action config names AND whose code word is saved; bad names dropped", () => {
  const { rules } = harness({ conv: priv(), names: ["clear", "snooze-fri", "delete-all", 7] });
  assert.deepEqual(rules.ready(), []);
  assert.equal(rules.set("clear", "  " + CODE + "  ").ok, true);
  assert.equal(rules.set("snooze-mon", CODE).ok, true); // saved but not named in config
  assert.deepEqual(rules.ready(), ["clear"]);
  assert.deepEqual(R.namedRules(["snooze-fri", "clear", "clear", "x"]), ["clear", "snooze-fri"]);
  assert.deepEqual(R.namedRules(undefined), []);
});

test("rules: a code word is saved 0600, never returned, and a bad one refused without quoting it", () => {
  const { rules, dir } = harness({ conv: priv() });
  assert.equal(rules.set("clear", "ab").ok, false);
  assert.equal(rules.set("clear", "two\nlines").ok, false);
  assert.ok(!JSON.stringify(rules.set("clear", "ab")).includes("ab\""));
  const r = rules.set("clear", CODE);
  assert.deepEqual(r, { ok: true, masked: R.MASK });
  const st = fs.statSync(path.join(dir, R.fileOf("clear")));
  assert.equal(st.mode & 0o777, 0o600);
  assert.ok(!JSON.stringify(rules.status()).includes(CODE));
  assert.equal(rules.status().rules.find((x) => x.action === "clear").set, true);
  assert.equal(rules.clear("clear").ok, true);
  assert.equal(rules.status().rules.find((x) => x.action === "clear").set, false);
  assert.equal(rules.set("not-an-action", CODE).ok, false);
});

test("rules: a private thread posts without organization, deletes the post, re-reads, and says it landed", async () => {
  const h = harness({ conv: priv() });
  h.rules.set("clear", CODE);
  const r = await h.rules.act(ID, "clear");
  assert.deepEqual(r, { ok: true, instant: { ran: true, landed: true, line: "Cleared." } });
  const post = h.calls.find((c) => c.m === "POST");
  assert.equal(post.path, "/v1/posts");
  assert.deepEqual(post.body, R.postBody(ID, null, CODE));
  assert.equal(post.body.posts.username, "Control Room");
  assert.ok(!("organization" in post.body.posts));
  assert.ok(post.body.posts.notification.title);
  assert.ok(h.calls.some((c) => c.m === "DELETE" && c.path === "/v1/posts/post-1"));
  assert.ok(!h.calls.some((c) => c.m === "PATCH"), "an open thread is not closed");
  assert.equal(h.rereads(), 1);
  assert.ok(h.calls.every((c) => c.auth === `Bearer ${TOKEN}`));
  assert.ok(!h.logs.join("\n").includes(CODE) && !h.logs.join("\n").includes(TOKEN));
});

test("rules: a shared, closed thread passes organization and is re-closed before the delete", async () => {
  const h = harness({ conv: shared(true) });
  h.rules.set("snooze-fri", CODE);
  const r = await h.rules.act(ID, "snooze-fri");
  assert.equal(r.ok, true);
  assert.equal(r.instant.line, "Snoozed to Friday.");
  assert.equal(h.calls.find((c) => c.m === "POST").body.posts.organization, "org-1");
  const order = h.calls.map((c) => c.m);
  assert.ok(order.indexOf("PATCH") < order.indexOf("DELETE"));
  assert.deepEqual(h.calls.find((c) => c.m === "PATCH").body, { conversations: [{ id: ID, organization: "org-1", close: true }] });
});

test("rules: the thread still in the Inbox after the re-read is ok but not landed", async () => {
  const h = harness({ conv: priv(), inbox: true });
  h.rules.set("clear", CODE);
  const r = await h.rules.act(ID, "clear");
  assert.equal(r.ok, true);
  assert.equal(r.instant.landed, false);
});

test("rules: a delete that keeps failing is tried 3 times and says loudly the code word is on the thread", async () => {
  const h = harness({ conv: priv(), del: () => reply(500, {}) });
  h.rules.set("clear", CODE);
  const r = await h.rules.act(ID, "clear");
  assert.equal(r.ok, false);
  assert.equal(r.stuck, true);
  assert.match(r.error, /by hand/);
  assert.equal(h.calls.filter((c) => c.m === "DELETE").length, 3);
  assert.equal(h.rereads(), 0);
});

test("rules: a post taken with no id to delete it by is reported stuck; a refused post is not", async () => {
  let h = harness({ conv: priv(), post: () => reply(201, {}) });
  h.rules.set("clear", CODE);
  assert.equal((await h.rules.act(ID, "clear")).stuck, true);
  h = harness({ conv: priv(), post: () => reply(401, {}) });
  h.rules.set("clear", CODE);
  const r = await h.rules.act(ID, "clear");
  assert.equal(r.ok, false);
  assert.ok(!r.stuck);
  assert.match(r.error, /refused the token/);
});

test("rules: refused without a button set up, a bad id, or a guest thread", async () => {
  const h = harness({ conv: { id: ID } });
  assert.equal((await h.rules.act(ID, "clear")).ok, false); // no code word yet
  h.rules.set("clear", CODE);
  assert.equal((await h.rules.act("not-a-uuid", "clear")).ok, false);
  assert.equal((await h.rules.act(ID, "snooze-mon")).ok, false); // not named
  assert.match((await h.rules.act(ID, "clear")).error, /guest/);
  assert.ok(!h.calls.some((c) => c.m === "POST"));
});

test("rules: core inboxAct falls through to the add-on; Settings calls are the Mac's only; /missive/ has no act route", () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, "..", "..", "..", "..", p), "utf8");
  const api = read("src/main/state-api.js");
  assert.match(api, /d\.inboxRules \? d\.inboxRules\.act\(/);
  for (const ch of ["cr:inbox-rule-status", "cr:inbox-rule-set", "cr:inbox-rule-clear"]) {
    assert.match(api, new RegExp(`ipc\\.handle\\("${ch}", \\(e[^)]*\\) => \\(app\\(e\\)`));
    assert.ok(!read("src/main/phone/routes.js").includes(ch), `${ch} is never a phone route`);
  }
  assert.ok(!/inboxAct|inbox-act/.test(read("src/addons/missive/phone-missive.js")));
  assert.match(read("src/addons/missive-inbox/main.js"), /rules: rules \? rules\.ready\(\) : \[\]/);
  assert.match(read("src/main/main.js"), /inboxRules = own\.rules;/);
});

test("rules: the post's username is the old name unless config says Switchboard, and the dialog is told which", async () => {
  assert.equal(R.ruleName(undefined), "Control Room");
  assert.equal(R.ruleName("Switchboard"), "Switchboard");
  for (const v of ["switchboard", " Switchboard", "JG Assistant", "", null, 7, ["Switchboard"]]) assert.equal(R.ruleName(v), "Control Room");
  assert.equal(R.postBody(ID, null, CODE).posts.username, "Control Room");
  assert.equal(R.postBody(ID, null, CODE, "Switchboard").posts.username, "Switchboard");
  const old = harness({ conv: priv() });
  assert.equal(old.rules.status().name, "Control Room");
  const h = harness({ conv: priv(), name: "Switchboard" });
  assert.equal(h.rules.status().name, "Switchboard");
  h.rules.set("clear", CODE);
  assert.equal((await h.rules.act(ID, "clear")).ok, true);
  assert.equal(h.calls.find((c) => c.m === "POST").body.posts.username, "Switchboard");
});
