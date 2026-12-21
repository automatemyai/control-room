"use strict";
// Page comments (SPEC "Files in chat" › Comments on a page): the bounds on what a page's frame says, the Mac's picture
// rect, the one message, and the helper main appends to a Page view (only there).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const PN = require("../src/lib/pagenotes");
const { createChatFiles } = require("../src/main/chatfiles");
const src = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");

test("cleanAnchor: only bounded numbers and short plain text get through", () => {
  const a = PN.cleanAnchor({ p: [0, 3, 1], fx: 2, fy: -1, dx: 1e12, dy: 1210.6, w: 1180, h: 4000, t: "Inbox\n\u0007 12   unread" + "x".repeat(300), g: "h2", evil: 1 });
  assert.deepEqual(Object.keys(a).sort(), ["dx", "dy", "fx", "fy", "g", "h", "p", "t", "w"]);
  assert.equal(a.fx, 1); assert.equal(a.fy, 0); assert.equal(a.dx, 1e7); assert.equal(a.dy, 1211);
  assert.ok(a.t.startsWith("Inbox 12 unread") && a.t.length === 100 && a.t.endsWith("…"));
  assert.equal(PN.cleanAnchor({ p: [], g: "<img onerror>" }).g, "");
  for (const bad of [null, "x", {}, { p: "0" }, { p: [-1] }, { p: [1.5] }, { p: Array(65).fill(0) }]) assert.equal(PN.cleanAnchor(bad), null);
});

test("shotRect: 560×360 around the spot, slid inside the frame, never bigger than it", () => {
  const f = { left: 100, top: 50, width: 900, height: 700 };
  assert.deepEqual(PN.shotRect(f, 450, 350), { x: 270, y: 220, width: 560, height: 360 });
  assert.deepEqual(PN.shotRect(f, 5, 5), { x: 100, y: 50, width: 560, height: 360 });
  assert.deepEqual(PN.shotRect(f, 899, 699), { x: 440, y: 390, width: 560, height: 360 });
  assert.deepEqual(PN.shotRect({ left: 0, top: 0, width: 300, height: 200 }, 150, 100), { x: 0, y: 0, width: 300, height: 200 });
});

test("message: one message, numbered notes with their spot and picture, then the whole page", () => {
  const a = (t, g, dy) => PN.cleanAnchor({ p: [1], dy, w: 1180, t, g });
  const notes = [
    { n: 1, a: a("Inbox · 12 unread", "h2", 1210), text: "Make this bolder", shot: new Uint8Array([1]) },
    { n: 2, a: a("", "div", 40), text: "  " },                       // no words: left out
    { n: 3, a: a("", "div", 3000), text: "Too much space\nhere" },
  ];
  const m = PN.message({ name: "mockup-v2.html", where: "~/…/sidebar-redesign" }, notes, "Love the colours");
  assert.equal(m, [
    "Comments on mockup-v2.html (~/…/sidebar-redesign), viewed 1,180px wide:",
    "1. At \"Inbox · 12 unread\" (heading), 1,210px down the page, picture 1:\n   Make this bolder\n\n" +
    "2. At a spot, 3,000px down the page:\n   Too much space\n   here",
    "On the whole page:\nLove the colours",
  ].join("\n\n"));
  assert.equal(PN.message({ name: "a.html" }, [], "  "), "");
  assert.equal(PN.message({ name: "a.html" }, [], "Only this"), "Comments on a.html:\n\nOn the whole page:\nOnly this");
});

test("sent as a file: each picture named by its saved path in the message, and one short pointer line for the lane", () => {
  const a = (t, g, dy) => PN.cleanAnchor({ p: [1], dy, w: 1180, t, g });
  const notes = [
    { n: 1, a: a("Busy", "p", 900), text: "Two-way sync", shot: new Uint8Array([1]), pic: "/u/comment-1.png" },
    { n: 2, a: a("", "div", 40), text: "  ", shot: new Uint8Array([1]) }, // no words: left out
    { n: 3, a: a("", "div", 3000), text: "More room" },
  ];
  const m = PN.message({ name: "mockup.html" }, notes, "");
  assert.match(m, /1\. At "Busy" \(paragraph\), 900px down the page, picture \/u\/comment-1\.png:\n   Two-way sync/);
  assert.match(m, /2\. At a spot, 3,000px down the page:\n   More room/);
  assert.equal(PN.pointer({ name: "mockup.html" }, notes, "Great"),
    "My comments on mockup.html (2 notes and one on the whole page) are in this file. Read it, and each picture it names:");
  assert.equal(PN.pointer({ name: "a.html" }, [notes[0]], ""), "My comments on a.html (1 note) are in this file. Read it, and each picture it names:");
  assert.equal(PN.pointer({ name: "a.html" }, [], "x"), "My comments on a.html (one on the whole page) are in this file. Read it, and each picture it names:");
  assert.equal(PN.pointer({ name: "a.html" }, [notes[1]], " "), "");
});

test("the helper rides only on a Page view with scripts on, at the page's end, with its length counted", (t) => {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "cr-notes-")));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const p = path.join(home, "m.html"); fs.writeFileSync(p, "<h1>Hi</h1>");
  const files = createChatFiles({ home });
  const id = /\[cr-file:([0-9a-f]{32})\]$/.exec(files.rewrite(`x\n[file:${p}]`))[1];
  const s = files.serve(id, { page: true });
  assert.equal(s.fd, undefined);
  const body = s.body.toString("utf8");
  assert.ok(body.startsWith("<h1>Hi</h1>\n<script>") && body.endsWith("</script>\n"));
  assert.equal(s.headers["Content-Length"], String(s.body.length));
  for (const opts of [{ page: true, scripts: false }, { page: true, download: true }, {}]) {
    const o = files.serve(id, opts);
    assert.equal(o.body, undefined, JSON.stringify(opts));
    assert.equal(fs.readFileSync(o.fd, "utf8"), "<h1>Hi</h1>");
    fs.closeSync(o.fd);
  }
});

test("the helper never ends its own script tag, talks only to its parent, and holds back clicks only in the mode", () => {
  const h = src("lib/pagenotes-frame.js");
  assert.doesNotMatch(h, /<\/script/i);
  assert.match(h, /e\.source !== P/);
  assert.match(h, /if \(!on \|\| e\.target === host\) return;/);
  assert.doesNotMatch(h, /touchstart|touchmove|"wheel"/); // scrolling is never held back
  assert.match(h, /attachShadow\(\{ mode: "closed" \}\)/);
});

test("the viewer takes the frame's word only from that frame, and both pages load the comments", () => {
  const r = src("renderer/pagenotes.js");
  assert.match(r, /e\.source !== f\.contentWindow/);
  assert.match(r, /PN\.cleanAnchor\(m\.a\)/);
  for (const [page, lib, view] of [["renderer/index.html", "../lib/pagenotes.js", "pagenotes.js"], ["phone/index.html", "/lib/pagenotes.js", "/pagenotes.js"]]) {
    const html = src(page);
    assert.ok(html.indexOf(`src="${lib}"`) > 0 && html.indexOf(`src="${view}"`) > html.indexOf("files.js\""), page);
  }
});

test("his sent pointer line reads back as one card; anything he typed above it stays his words", () => {
  const notes = [{ n: 1, a: { p: [0], dy: 10 }, text: "a" }, { n: 2, a: { p: [1], dy: 20 }, text: "b" }];
  const line = PN.pointer({ name: "mockup-v2.html" }, notes, "all good");
  assert.deepEqual(PN.sentCard(line), { before: "", name: "mockup-v2.html", what: "2 notes and one on the whole page" });
  assert.deepEqual(PN.sentCard(`Also this\n\n${line}\n`), { before: "Also this", name: "mockup-v2.html", what: "2 notes and one on the whole page" });
  assert.equal(PN.sentCard(PN.pointer({ name: "a (1).html" }, [], "x")).name, "a (1).html");
  assert.equal(PN.sentCard(`x ${line}`), null); // not its own paragraph
  assert.equal(PN.sentCard(`${line} more`), null);
  assert.equal(PN.sentCard("My comments on a.html (lots) are in this file. Read it, and each picture it names:"), null);
});

test("cleanDraft: unsent notes read back after a reload, bounded, renumbered; stale or empty → null", () => {
  const now = 1_800_000_000_000, a = { p: [0, 1], fx: 0.5, fy: 0.5 };
  const d = PN.cleanDraft({ at: now - 1000, whole: "all good", notes: [
    { a, text: " first ", shot: new Uint8Array([1, 2]) }, { a: { p: "bad" }, text: "dropped" }, { a, text: "   " }, null,
    { a, text: "x".repeat(5000), shot: "not bytes" },
  ] }, now);
  assert.equal(d.notes.length, 2);
  assert.deepEqual(d.notes.map((x) => x.n), [1, 2]);
  assert.equal(d.notes[0].text, "first");
  assert.ok(d.notes[0].shot instanceof Uint8Array);
  assert.equal(d.notes[1].shot, null);
  assert.equal(d.notes[1].text.length, PN.NOTE_MAX);
  assert.equal(d.next, 3);
  assert.equal(d.whole, "all good");
  assert.equal(PN.cleanDraft({ at: now - 31 * 864e5, notes: [{ a, text: "old" }] }, now), null);
  assert.equal(PN.cleanDraft({ at: now, notes: [], whole: "  " }, now), null);
  for (const bad of [null, "x", {}, { notes: [] }, { at: "soon", notes: [{ a, text: "t" }] }]) assert.equal(PN.cleanDraft(bad, now), null);
});

test("renderer keeps unsent notes across a reload and keeps a half-typed note when the viewer closes", () => {
  const r = src("renderer/pagenotes.js"), f = src("renderer/files.js");
  assert.ok(r.includes("indexedDB.open(PN_DB") && r.includes("PN.cleanDraft(c.value)"), "drafts read back from IndexedDB");
  for (const at of ["pnRenumber(st);\n  pnPut(v.id);", "pnStore.delete(v.id);\n  pnPut(v.id);", "pnPutSoon(v.id);"]) assert.ok(r.includes(at), at);
  assert.equal((f.match(/pnLeave\(v\)/g) || []).length, 2, "close and switch both keep the open note");
});

test("a failed bubble has a plain Dismiss beside Retry that drops it without refilling the draft", () => {
  const chat = src("renderer/chat.js"), comp = src("renderer/compose.js");
  assert.ok(chat.includes('h && h.failed ? `<button class="held-now" data-dismiss-held='), "Dismiss only on a failed one");
  assert.ok(chat.includes("dismissHeld(offK, offB.dataset.dismissHeld)"), "wired to the click");
  const fn = comp.slice(comp.indexOf("function dismissHeld"), comp.indexOf("// Send now on a waiting bubble"));
  assert.ok(fn.includes("CRHeld.cancel(") && !fn.includes("setDraftText") && !fn.includes("restore"), "nothing goes back in the draft");
});

test("a picture or a PDF opens inside a page of ours on the Mac (wrap), with the helper; never on the phone or as a download", async (t) => {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "cr-notes-")));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const CF = require("../src/lib/chatfiles");
  const asked = [];
  const pdfPages = { pages: async (key, bytes) => { asked.push(bytes.toString()); return bytes.toString() === "%PDF bad" ? { ok: false } : { ok: true, images: ["AAAA", "BBBB"], pages: 75 }; } };
  const files = createChatFiles({ home, pdfPages });
  const put = (n, b) => { const p = path.join(home, n); fs.writeFileSync(p, b); return /\[cr-file:([0-9a-f]{32})\]$/.exec(files.rewrite(`x\n[file:${p}]`))[1]; };
  const close = (s) => { if (s.fd != null) fs.closeSync(s.fd); return s; };
  const png = put("shot.png", Buffer.from([1, 2, 3]));
  const s = await files.servePage(png, { page: true, wrap: true });
  const body = s.body.toString("utf8");
  assert.equal(s.headers["Content-Type"], "text/html; charset=utf-8");
  assert.equal(s.headers["Content-Security-Policy"], CF.PAGE_CSP);
  assert.equal(s.headers["Content-Length"], String(s.body.length));
  assert.match(body, /<body>\n<img src="data:image\/png;base64,AQID" alt="shot.png" aria-label="shot.png" draggable="false">\n<\/body><\/html>\n<script>/);
  const pdf = await files.servePage(put("Q3 <b>.pdf", "%PDF ok"), { page: true, wrap: true });
  const pb = pdf.body.toString("utf8");
  assert.match(pb, /aria-label="Page 1 of 75"[^]*aria-label="Page 2 of 75"/);
  assert.match(pb, /The first 2 of 75 pages are shown/);
  assert.match(pb, /<title>Q3 &lt;b&gt;.pdf<\/title>/);
  // macOS could not read it, scripts off, a download, no wrap (the phone), an HTML file: serve()'s own answer.
  assert.equal(close(await files.servePage(put("bad.pdf", "%PDF bad"), { page: true, wrap: true })).headers["Content-Type"], "application/pdf");
  for (const o of [{ page: true, wrap: true, scripts: false }, { page: true, wrap: true, download: true }, { page: true }]) {
    const r = close(await files.servePage(png, o));
    assert.equal(r.headers["Content-Type"], "image/png", JSON.stringify(o));
  }
  const html = await files.servePage(put("m.html", "<h1>Hi</h1>"), { page: true, wrap: true });
  assert.ok(html.body.toString("utf8").startsWith("<h1>Hi</h1>\n<script>"));
  // The phone's PDF (still, his yes 2026-12-21): its pages as pictures, no helper, scripts off; a picture or HTML file
  // asked that way gets serve()'s own answer.
  const ph = await files.servePage(put("p.pdf", "%PDF ok"), { page: true, still: true, frameAncestors: "'none'", pageAncestors: "'self'" });
  assert.match(ph.body.toString("utf8"), /aria-label="Page 2 of 75"/);
  assert.equal(ph.body.toString("utf8").includes("<script"), false);
  assert.equal(ph.headers["Content-Security-Policy"], `${CF.PAGE_CSP_STILL}; frame-ancestors 'self'`);
  assert.equal(close(await files.servePage(png, { page: true, still: true })).headers["Content-Type"], "image/png");
  assert.equal(close(await files.servePage(put("bad2.pdf", "%PDF bad"), { page: true, still: true })).headers["Content-Type"], "application/pdf");
  // Without wrap the headers never make a picture a page.
  assert.equal(CF.headersFor({ name: "a.png", size: 1 }, { page: true })["Content-Type"], "image/png");
  assert.equal(CF.headersFor({ name: "a.svg", size: 1 }, { page: true, wrapped: true })["Content-Type"], "text/plain; charset=utf-8");
  assert.equal(CF.notesPage({ name: "x", kind: "image", mime: "image/png", images: ["<script>"] }).includes("<script>"), false);
});

test("notes on a PDF or a picture say where in words: the page and how far down, never pixels", () => {
  const a = (t, fx, fy, g = "img") => ({ p: [0], fx, fy, dx: 5, dy: 900, w: 1200, h: 9000, t, g });
  const pdf = PN.message({ name: "lease.pdf", preview: "pdf" }, [{ n: 1, a: a("Page 3 of 12", 0.5, 0.25), text: "Wrong date" }, { n: 2, a: a("", 0, 0, "body"), text: "x" }], "");
  assert.match(pdf, /^Comments on lease\.pdf:\n\n1\. At page 3, 25% down and 50% across:\n   Wrong date\n\n2\. At a spot, 900px down the page:/);
  const img = PN.message({ name: "s.png", preview: "image" }, [{ n: 1, a: a("s.png", 0.1, 0.9), text: "Crop" }], "");
  assert.equal(img, "Comments on s.png:\n\n1. At 10% across and 90% down the image:\n   Crop");
});

test("Send counts a new note still being typed, and follows the note box as he types", () => {
  const r = src("renderer/pagenotes.js");
  assert.match(r, /pnEdit && !pnEdit\.n \? v\.el\.querySelector\("\.pn-pop textarea"\)/);
  assert.match(r, /send\.disabled = !sn;/);
  assert.match(r, /e\.target\.closest\("\.pn-pop"\)\) \{ pnSync\(v\); return; \}/);
});
