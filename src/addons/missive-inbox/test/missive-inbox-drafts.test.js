"use strict";
// Missive (b) step (5): the missive-inbox add-on's Drafts. The Drafts mailbox, then each
// conversation's newest draft (read again only when it moves), at most every 2 min, 3 at once; a 429 or a refused token
// stops the read; the token rides only in the header; the page's Drafts tab and inboxPick.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const D = require("../lib-drafts");
const { createMissiveDrafts, EVERY_MS, AT_ONCE } = require("../drafts");
const A = require("../../../main/addons");

const TOKEN = "missive_pat-AbCdEf0123456789_xyz";
const tokens = (t = TOKEN) => { let tok = t; return { exists: () => !!tok, peek: () => tok, set: (v) => { tok = v; } }; };
const reply = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null } });
const draft = (subject, extra = {}) => ({ drafts: [{ id: "d", subject, preview: "  Hi   there ", updated_at: 200,
  to_fields: [{ name: "Dana", address: "d@x" }, { name: "", address: "sam@x" }], ...extra }] });
const settle = () => new Promise((r) => setTimeout(r, 0));
async function until(dr) { for (let i = 0; i < 50 && dr.read().reading; i++) await settle(); return dr.read(); }

function harness(route, { tok = tokens(), clock = { t: 1_000_000 } } = {}) {
  const calls = [], lines = [];
  let open = 0, most = 0;
  const fetch = async (url, opts) => {
    calls.push({ url, opts }); open++; most = Math.max(most, open);
    await settle();
    open--;
    return route(new URL(url));
  };
  const dr = createMissiveDrafts({ tokens: tok, fetch, now: () => clock.t, log: (m) => lines.push(m) });
  return { dr, calls, lines, clock, most: () => most };
}

test("lib-drafts: the two addresses, the list, a draft's subject/to/preview, and a row", () => {
  const l = new URL(D.listUrl());
  assert.equal(l.searchParams.get("drafts"), "true");
  assert.equal(l.searchParams.get("limit"), "50");
  const d = new URL(D.draftUrl("c/1"));
  assert.match(d.pathname, /\/v1\/conversations\/c%2F1\/drafts$/);
  assert.equal(d.searchParams.get("limit"), "1");
  assert.deepEqual(D.parseList({ conversations: [{ id: "c1", subject: "", latest_message_subject: "Re: x", last_activity_at: 10 }, { nope: 1 }] }),
    [{ id: "c1", subject: "Re: x", at: 10000, stamp: 10 }]);
  assert.equal(D.parseList({}), null);
  assert.deepEqual(D.parseDraft(draft("Quote")), { subject: "Quote", to: "Dana, sam@x", preview: "Hi there", at: 200000 });
  assert.equal(D.parseDraft({ drafts: [] }), null);
  assert.equal(D.parseDraft(draft("x", { preview: "y".repeat(500) })).preview.length, D.PREVIEW_MAX);
  assert.deepEqual(D.row({ id: "c1", subject: "Conv", at: 5 }, null), { id: "c1", subject: "Conv", to: "", preview: "", at: 5 });
});

test("drafts: reads the list then each draft, 3 at once; a moved conversation only is read again; at most every 2 min", async () => {
  let stamps = [10, 20, 30, 40, 50];
  const h = harness((u) => (u.searchParams.get("drafts") === "true"
    ? reply(200, { conversations: stamps.map((s, i) => ({ id: `c${i}`, subject: `C${i}`, last_activity_at: s })) })
    : reply(200, draft(`D ${u.pathname.split("/")[3]}`))));
  assert.equal(h.dr.read().drafts, null, "first ask starts the read");
  const r = await until(h.dr);
  assert.equal(r.ok, true);
  assert.equal(r.drafts.length, 5);
  assert.deepEqual(r.drafts[0], { id: "c0", subject: "D c0", to: "Dana, sam@x", preview: "Hi there", at: 200000 });
  assert.equal(h.calls.length, 6);
  assert.ok(h.most() <= AT_ONCE + 0, `at most ${AT_ONCE} at once (saw ${h.most()})`);
  for (const c of h.calls) {
    assert.equal(c.opts.headers.authorization, `Bearer ${TOKEN}`);
    assert.ok(!c.url.includes(TOKEN));
  }
  h.dr.read(); await settle();
  assert.equal(h.calls.length, 6, "inside 2 min: no read");
  stamps = [10, 21, 30, 40, 50];
  h.clock.t += EVERY_MS;
  h.dr.read(); await until(h.dr);
  assert.equal(h.calls.length, 8, "the list plus the one moved conversation");
  assert.ok(h.calls[7].url.includes("/c1/drafts"));
  assert.ok(!JSON.stringify(h.dr.read()).includes(TOKEN));
});

test("drafts: a refused token or a 429 stops the read and says so; a 429 holds; the log never holds the token", async () => {
  let status = 401;
  const h = harness(() => reply(status, {}, { "retry-after": "600" }));
  h.dr.read();
  let r = await until(h.dr);
  assert.equal(r.drafts, null);
  assert.match(r.error, /refused the token/);
  status = 429;
  h.clock.t += EVERY_MS;
  h.dr.read(); r = await until(h.dr);
  assert.match(r.error, /slow down/);
  const n = h.calls.length;
  h.clock.t += EVERY_MS; // past 2 min, still inside the 10 min Retry-After
  h.dr.read(); await settle();
  assert.equal(h.calls.length, n, "held");
  h.clock.t += 10 * 60 * 1000;
  h.dr.read(); await until(h.dr);
  assert.ok(h.calls.length > n, "the hold ends");
  assert.ok(h.lines.every((l) => !l.includes(TOKEN)));
});

test("drafts: one draft's failure keeps its conversation row; a token removed meanwhile drops the read; fake needs no network", async () => {
  const tok = tokens();
  const h = harness((u) => (u.searchParams.get("drafts") === "true"
    ? reply(200, { conversations: [{ id: "c1", subject: "Conv one", last_activity_at: 9 }] })
    : reply(500, {})), { tok });
  h.dr.read();
  const r = await until(h.dr);
  assert.deepEqual(r.drafts, [{ id: "c1", subject: "Conv one", to: "", preview: "", at: 9000 }]);
  tok.set(null);
  assert.equal(h.dr.read().ok, false, "no token: the not-set-up answer");
  const f = createMissiveDrafts({ tokens: tokens(null), fetch: () => { throw new Error("no network"); }, fake: true });
  assert.equal(f.read().drafts.length, 2);
});

test("inboxDrafts: desk's when it is on, else the add-on's, else not set up", async () => {
  const { createStateApi } = require("../../../main/state-api");
  const mine = { ok: true, drafts: [], reading: false, error: "", at: 1 };
  assert.deepEqual(await createStateApi({ inboxDraftList: () => mine }).inboxDrafts(), mine);
  assert.equal((await createStateApi({ inboxApi: { drafts: () => "desk" }, inboxDraftList: () => mine }).inboxDrafts()), "desk");
  assert.equal((await createStateApi({}).inboxDrafts()).ok, false);
});

test("page-inbox: tabs show with a token; inboxPick('drafts') opens Drafts; draft rows show To and the preview", () => {
  const vm = require("vm");
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const ctx = { esc, panes: [], focusedId: null, ICON: { close: "x" }, P_ICON: { back: "<" }, INBOX: null, CSS: { escape: (s) => s },
    document: { addEventListener() {}, querySelector: () => null }, window: { cr: {} }, Date, Math, Number, String, Array, JSON, encodeURIComponent,
    setTimeout, clearTimeout };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(A.DIR, "missive-inbox", "page-inbox.js"), "utf8") +
    "\n;this.api={deskTake,inboxPick,miTabsHtml,miListHtml,inboxPaneHtml,setDrafts:(r)=>{miDrafts=r;}};", ctx);
  const p = ctx.api;
  assert.match(p.miTabsHtml(), / hidden>/, "no token: no tabs");
  p.deskTake({ desk: { set: true }, inbox: { count: 1, more: false, subtitle: "Next: x", at: 5 } });
  assert.doesNotMatch(p.miTabsHtml(), /hidden/);
  assert.match(p.inboxPaneHtml(), /data-mi-tabs/);
  p.inboxPick("drafts");
  assert.match(p.miTabsHtml(), /data-mi-tab="drafts" aria-selected="true" class="on"/);
  assert.match(p.miListHtml(), /Reading your drafts/);
  p.setDrafts([{ id: "c9", subject: "Quote", to: "Dana", preview: "Thanks", at: Date.now() }]);
  assert.match(p.miListHtml(), /To Dana · Thanks/);
  assert.match(p.miListHtml(), /data-mi-open="c9"/);
  p.setDrafts([]);
  assert.match(p.miListHtml(), /No drafts\./);
  p.inboxPick(undefined);
  assert.match(p.miTabsHtml(), /data-mi-tab="inbox" aria-selected="true"/);
});
