"use strict";
// The Mac's Notes sidebar (src/renderer/notes.js, SPEC "Notes") in a sandbox: what the list draws, that store text is
// escaped, that Send to lane's second click sends and a refusal stays under its slip, and the page wiring.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = path.join(__dirname, "..", "src");
const read = (f) => fs.readFileSync(path.join(SRC, f), "utf8");
const AT = Date.parse("2026-11-20T21:10:00Z");

function el(id) {
  return { id, hidden: false, textContent: "", innerHTML: "", value: "", dataset: {}, style: {}, isConnected: true,
    classList: { on: new Set(), toggle(c, v) { v ? this.on.add(c) : this.on.delete(c); } }, focus() {} };
}

function make(view, { send = async () => ({ ok: true }), phone = false, mailOff = false, extra = {} } = {}) {
  const els = Object.fromEntries(["app", "notes", "nt-toggle", "nt-count", "nt-list", "nt-cap-err", "nt-box", "nt-sheet"].map((id) => [id, el(id)]));
  const handlers = {}, calls = [];
  const fire = (name, ev) => { for (const f of handlers[name] || []) f(ev); };
  // A note's words live in a box the script fills after each draw (never in the html): the list hands out one fake box
  // per note in its html. focus() and blur() move document.activeElement and fire focusin / focusout as a page does.
  const doc = { activeElement: null, getElementById: (id) => els[id] || null, addEventListener: (n, f) => { (handlers[n] = handlers[n] || []).push(f); } };
  const boxes = {};
  const newBox = (id) => ({ dataset: { ntTxt: id }, textContent: "", classList: { on: new Set(), toggle(c, v) { v ? this.on.add(c) : this.on.delete(c); } },
    focus() { if (doc.activeElement === this) return; doc.activeElement = this; fire("focusin", { target: this }); },
    blur() { if (doc.activeElement !== this) return; doc.activeElement = null; fire("focusout", { target: this }); } });
  els["nt-list"].querySelectorAll = (sel) => {
    const h = els["nt-list"].innerHTML;
    if (sel.includes("data-nt-word")) return [...h.matchAll(/data-nt-word="(n\d+)"/g)].map((m) => ({ dataset: { ntWord: m[1] }, value: "" }));
    return [...h.matchAll(/data-nt-txt="(n\d+)"/g)].map((m) => (boxes[m[1]] = boxes[m[1]] || newBox(m[1])));
  };
  const cr = {
    notes: async () => view(), setSetting: (k, v) => calls.push(["setSetting", k, v]), copy: (t) => calls.push(["copy", t]),
    noteAdd: async (t) => { calls.push(["add", t]); return { ok: true }; },
    noteTick: async (id) => { calls.push(["tick", id]); return { ok: true }; },
    notePutBack: async (id) => { calls.push(["back", id]); return { ok: true }; },
    noteRemove: async (id) => { calls.push(["del", id]); return { ok: true }; },
    noteDelete: async (id) => { calls.push(["gone", id]); return { ok: true }; },
    noteEdit: async (id, text) => { calls.push(["edit", id, text]); return { ok: true }; },
    noteSend: async (id, key, word) => { calls.push(["send", id, key, ...(word ? [word] : [])]); return send(id, key); },
    noteDone: async (id, word) => { calls.push(["done", id, word]); return extra.doneAnswer || { ok: true }; },
    mailThreadOpen: async (id) => { calls.push(["mail", id]); return extra.mailAnswer || { ok: true }; },
  };
  const open = (url, target, how) => calls.push(["open", url, target, how]);
  const ctx = vm.createContext({
    document: doc,
    window: phone ? { cr, CR_PHONE: true, open } : { cr, open }, groupNames: { one: "lane", many: "lanes" }, ...extra, setInterval: () => 0, setTimeout: () => 0, clearTimeout: () => {}, Date, console,
    esc: (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
    CRState: { rowTime: () => "3:10 PM" }, CRUi: { mark: require("../src/lib/ui.js").mark, sidebarOrder: (r) => r },
    CRFiles: { mailWebUrl: (id) => (mailOff ? null : "https://mail.example/#c/" + id) }, // lib/chatfiles.js: a mail add-on's site link, or none
    CRHold: { busy: () => false, later: () => {}, keepFocus: (el, f) => f() }, // util.js; nothing selected here
    roster: [{ key: "lane-d", letter: "D", name: "Leasing & CRM" }, { key: "desk<1>", name: "Desk \"one\"" }],
    settings: {}, focusedId: null,
  });
  vm.runInContext(read("lib/notes.js"), ctx);
  vm.runInContext(read("renderer/notes.js"), ctx);
  ctx.__handlers = handlers.change || [];
  const click = (attrs) => {
    const b = { dataset: attrs, textContent: "", isConnected: true };
    const target = { closest: (sel) => (sel.includes("[data-nt]") && attrs.nt ? b : sel.includes("#nt-toggle") && attrs.toggle ? b : null) };
    for (const f of handlers.click) f({ target, stopPropagation() {} });
    return b;
  };
  const key = (k, target, more = {}) => { const e = { key: k, target: target || { dataset: {}, closest: () => null }, stopped: 0, preventDefault() { this.stopped++; }, stopPropagation() {}, ...more }; fire("keydown", e); return e; };
  const type = (id, words) => { boxes[id].textContent = words; fire("input", { target: boxes[id] }); };
  return { ctx, els, calls, click, handlers, fire, key, type, doc, box: (id) => boxes[id], run: (code) => vm.runInContext(code, ctx) };
}

const tick = () => new Promise((r) => setImmediate(r));
const VIEW = () => ({
  mine: [{ id: "n1", kind: "mine", text: "<b>Call</b> Dana", at: AT, by: "D", facts: { who: "Dana <x>", number: "901" } },
    { id: "n2", kind: "mine", text: "line\n".repeat(6).trim(), at: AT }],
  lanes: [{ lane: "G", items: [{ id: "n3", kind: "lane", lane: "G", text: "Pick up the lockbox", why: "<i>why</i>", at: AT }] }],
  history: [{ id: "n4", kind: "mine", text: "old one", at: AT, closed: { how: "sent", at: AT, to: "E" } }],
  counts: { mine: 2, lanes: 1 },
});

test("the first state opens the panel from the saved setting and shows one quiet count", async () => {
  const { ctx, els } = make(VIEW);
  ctx.ntTake({ notes: { mine: 2, lanes: 1 }, settings: { notesOpen: true } });
  await tick();
  assert.equal(els.app.classList.on.has("nt-open"), true);
  assert.deepEqual([els.notes.hidden, els["nt-toggle"].hidden, els["nt-toggle"].ariaPressed, els["nt-count"].textContent, els["nt-count"].hidden], [false, false, "true", "", true]);
  assert.equal(els["nt-toggle"].title, "Sidebar · 3 notes open (⌘J)");
  assert.deepEqual([els.app.classList.on.has("nt-shut"), "shut" in els.notes.dataset], [false, false]);
  assert.match(els["nt-list"].innerHTML, />Yours</);
  const closed = make(VIEW);
  closed.ctx.ntTake({ notes: { mine: 0, lanes: 0 }, settings: {} });
  assert.deepEqual([closed.els.notes.hidden, closed.els["nt-toggle"].hidden, closed.els["nt-toggle"].ariaPressed, closed.els["nt-count"].hidden], [false, false, "false", true]);
  // Shut, the sidebar is its own slim strip holding the button: never hidden, never over a pane's header.
  assert.deepEqual([closed.els.app.classList.on.has("nt-shut"), closed.els.app.classList.on.has("nt-open"), closed.els.notes.dataset.shut], [true, false, ""]);
  assert.equal(closed.els["nt-toggle"].title, "Sidebar (⌘J)");
});

test("no lane notes: no \"Yours\" label (the Notes header already says it); finished notes fold as \"Done\"", async () => {
  const { ctx, els } = make(() => ({ ...VIEW(), lanes: [], counts: { mine: 2, lanes: 0 } }));
  ctx.ntTake({ notes: { mine: 2, lanes: 0 }, settings: { notesOpen: true } });
  await tick();
  const h = els["nt-list"].innerHTML;
  assert.ok(!h.includes(">Yours<") && !h.includes("MY NOTES") && !h.includes("HISTORY"));
  assert.ok(h.includes("Done · 1"));
});

test("the list: store text is escaped, long notes clamp, lanes and History stay folded until opened", async () => {
  const { ctx, els, click, box } = make(VIEW);
  ctx.ntTake({ notes: { mine: 2, lanes: 1 }, settings: { notesOpen: true } });
  await tick();
  let h = els["nt-list"].innerHTML;
  assert.ok(!h.includes("Call") && !h.includes("<b>"), "a note's words are never in the html: they are put in its box as text");
  assert.equal(box("n1").textContent, "<b>Call</b> Dana");
  assert.equal((h.match(/class="nt-txt nt-clamp" data-nt-txt="n\d" contenteditable="plaintext-only"/g) || []).length, 2, "each open note is a box he types in");
  assert.ok(!h.includes("Dana &lt;x&gt;") && !h.includes("Added by") && !h.includes("nt-acts"), "his card is the circle, the words and one ⋯: no facts, no button row");
  assert.equal((h.match(/class="nt-more" data-nt="sheet"/g) || []).length, 2);
  assert.ok(h.includes("nt-clamp") && !h.includes("Show more"));
  assert.ok(h.includes("From lanes") && !h.includes("Pick up the lockbox"));
  assert.ok(h.includes("Done · 1") && !h.includes("old one"));
  click({ nt: "lanes" }); click({ nt: "old" });
  h = els["nt-list"].innerHTML;
  assert.ok(h.includes("Pick up the lockbox") && h.includes("&lt;i&gt;why&lt;/i&gt;"));
  assert.ok(h.includes("old one") && h.includes("Sent to E · 3:10 PM") && h.includes("kept 30 days"));
  assert.ok(!/nt-lane[^]*data-nt="tick"[^]*>Yours</.test(h), "a lane item has no tick");
  // The ⋯ opens the sheet: the facts, who wrote it down and when (Central); the veil or the grabber closes it.
  assert.equal(ctx.ntSheetUp(), false);
  click({ nt: "sheet", id: "n1" });
  const s = els["nt-sheet"].innerHTML;
  assert.ok(s.includes("Dana &lt;x&gt;") && s.includes("Added by Lane D · November 20, 2026 · 3:10 PM") && !s.includes("Call"), "the Mac's menu sits beside the words, so it leaves them out");
  assert.equal(els["nt-sheet"].classList.on.has("nt-pop"), true, "on the Mac the sheet is a menu beside its card");
  assert.ok(s.includes(">Send to<") && s.includes("Add due date") && s.includes("Set lane only") && s.includes(">Copy<") && !s.includes("Finished"));
  assert.deepEqual([ctx.ntSheetUp(), els["nt-sheet"].hidden], [true, false]);
  click({ nt: "sheet", id: "n2" });
  assert.ok(els["nt-sheet"].innerHTML.includes("Added by you · November 20, 2026 · 3:10 PM"), "his own note says you");
  click({ nt: "sheet-x" });
  assert.deepEqual([ctx.ntSheetUp(), els["nt-sheet"].hidden, els["nt-sheet"].innerHTML], [false, true, ""]);
  assert.deepEqual([ctx.CRNotes.dueLabel("2026-11-20", "2026-11-20"), ctx.CRNotes.dueLabel("2026-11-21", "2026-11-20"), ctx.CRNotes.dueLabel("2026-11-24", "2026-11-20"), ctx.CRNotes.dueLabel("", "2026-11-20")],
    ["Due today", "Due tomorrow", "Due Tue", ""]);
});

test("Send to: the sheet shows the roster, one tap on a letter sends; a refusal stays in the sheet and under the note", async () => {
  const { ctx, els, click, calls } = make(VIEW, { send: async () => ({ ok: false, error: "That agent is not running." }) });
  ctx.ntTake({ notes: { mine: 2, lanes: 1 }, settings: { notesOpen: true } });
  await tick();
  click({ nt: "sheet", id: "n1" });
  const h = els["nt-sheet"].innerHTML;
  assert.ok(h.includes('data-key="lane-d"') && h.includes('<span class="nt-ag">D</span></button>'));
  assert.ok(h.includes('data-key="desk&lt;1&gt;"') && h.includes("Desk &quot;one&quot;"));
  click({ nt: "to", id: "n1", key: "lane-d" });
  await tick(); await tick();
  assert.deepEqual(calls.filter((c) => c[0] === "send"), [["send", "n1", "lane-d"]]);
  assert.ok(els["nt-list"].innerHTML.includes("That agent is not running.") && els["nt-sheet"].innerHTML.includes("That agent is not running."));
  assert.ok(els["nt-sheet"].innerHTML.includes("nt-send") && !els["nt-sheet"].hidden, "the sheet stays for another try");
  const ok = make(VIEW);
  ok.ctx.ntTake({ notes: { mine: 2, lanes: 1 }, settings: { notesOpen: true } });
  await tick();
  ok.click({ nt: "sheet", id: "n1" }); ok.click({ nt: "to", id: "n1", key: "lane-d" });
  await tick(); await tick();
  assert.equal(ok.els["nt-sheet"].hidden, true, "a send that went closes the sheet");
  const w = make(VIEW);
  w.ctx.ntTake({ notes: { mine: 2, lanes: 1 }, settings: { notesOpen: true } });
  await tick();
  w.click({ nt: "sheet", id: "n1" });
  assert.ok(w.els["nt-sheet"].innerHTML.includes('data-nt-msg="n1"'), "his own words can go with it");
  vm.runInContext('nt.msg.n1 = "Look at <this>"; ntDraw()', w.ctx);
  assert.ok(!w.els["nt-sheet"].innerHTML.includes("Look at"), "his message is never in the html, so typing rebuilds nothing");
  w.click({ nt: "to", id: "n1", key: "lane-d" });
  await tick(); await tick();
  assert.deepEqual(w.calls.filter((c) => c[0] === "send"), [["send", "n1", "lane-d", "Look at <this>"]]);
  assert.equal(vm.runInContext("nt.msg.n1", w.ctx), undefined, "sent: the message goes with it");
});

test("tick, put back, remove and copy call their own door; the toggle saves the setting", async () => {
  const { ctx, els, click, calls } = make(VIEW);
  ctx.ntTake({ notes: { mine: 2, lanes: 1 }, settings: {} });
  click({ toggle: "1" });
  await tick();
  assert.deepEqual(calls[0], ["setSetting", "notesOpen", true]);
  assert.equal(els.notes.hidden, false);
  click({ nt: "tick", id: "n1" }); click({ nt: "back", id: "n4" }); click({ nt: "del", id: "n4" });
  const b = click({ nt: "copy", id: "n1" });
  await tick();
  assert.deepEqual(calls.slice(1).map((c) => c.join(" ")), ["tick n1", "back n4", "del n4", "copy <b>Call</b> Dana\nWho: Dana <x>\nNumber: 901"]);
  assert.equal(b.textContent, "Copied");
});

test("a note made from an email: Open the email goes to the mail app on the Mac, a plain link on the phone", async () => {
  const T = "1a2b3c4d-0000-4000-8000-00000000abcd";
  const view = () => ({ mine: [{ id: "n1", kind: "mine", text: "Email: <b>Roof</b>", at: AT, thread: { id: T, subject: "<b>Roof</b>" } }, { id: "n2", kind: "mine", text: "mine", at: AT }],
    lanes: [], history: [{ id: "n4", kind: "mine", text: "Email: old", at: AT, thread: { id: T, subject: "old" }, closed: { how: "ticked", at: AT } }], counts: { mine: 2, lanes: 0 } });
  const mac = make(view, { extra: { mailAnswer: { ok: false, error: "Could not open Postbox." } } });
  mac.ctx.ntSet(true); await tick();
  const html = mac.els["nt-list"].innerHTML;
  assert.equal(html.split('data-nt="mail"').length - 1, 0, "the card carries no link; History while folded shows none");
  mac.click({ nt: "sheet", id: "n1" });
  assert.match(mac.els["nt-sheet"].innerHTML, /data-nt="mail" data-id="n1">.*Open the email</);
  assert.ok(!html.includes("<b>Roof</b>") && !mac.els["nt-sheet"].innerHTML.includes("<b>Roof</b>"));
  mac.click({ nt: "sheet", id: "n2" });
  assert.ok(!mac.els["nt-sheet"].innerHTML.includes('data-nt="mail"'), "only the email's note");
  mac.click({ nt: "mail", id: "n1" }); mac.click({ nt: "mail", id: "n2" });
  await tick(); await tick();
  assert.deepEqual(mac.calls.filter((c) => c[0] === "mail" || c[0] === "open"), [["mail", T]]);
  assert.match(mac.els["nt-list"].innerHTML, /Could not open Postbox\./, "a refusal reads under its slip");
  mac.click({ nt: "old" });
  assert.equal(mac.els["nt-list"].innerHTML.split('data-nt="mail"').length - 1, 0, "a finished card carries no link either");
  mac.click({ nt: "sheet", id: "n4" });
  assert.match(mac.els["nt-sheet"].innerHTML, /data-nt="mail" data-id="n4">.*Open the email</, "History keeps the link, in its sheet");
  const ph = make(view, { phone: true });
  ph.ctx.ntSet(true); await tick();
  ph.click({ nt: "mail", id: "n1" });
  const opened = ph.calls.filter((c) => c[0] === "mail" || c[0] === "open");
  assert.equal(opened.length, 1);
  assert.equal(opened[0][1], "https://mail.example/#c/" + T);
  const none = make(view, { phone: true, mailOff: true });
  none.ctx.ntSet(true); await tick();
  none.click({ nt: "mail", id: "n1" });
  assert.deepEqual(none.calls.filter((c) => c[0] === "mail" || c[0] === "open"), [], "no mail add-on: nothing to open");
  assert.deepEqual(opened[0].slice(2), ["_blank", "noopener"]);
});

test("the phone: the saved setting never opens it, the button opens the Notes screen, nothing is hidden or saved", async () => {
  const shown = [];
  const { ctx, els, calls, box } = make(VIEW, { phone: true, extra: { showNotes: (h) => shown.push(h) } });
  ctx.ntTake({ notes: { mine: 2, lanes: 1 }, settings: { notesOpen: true } });
  await tick();
  assert.equal(els["nt-list"].innerHTML, "");            // closed at load: the list is not read
  assert.equal(els["nt-count"].hidden, true);            // open notes with no day due: no number on the icon
  ctx.ntToggle();
  assert.deepEqual(shown, [false]);
  ctx.ntSet(true);                                       // what phone.js's showNotes does
  await tick();
  assert.match(els["nt-list"].innerHTML, />Yours</);
  assert.match(box("n1").textContent, /Dana/);
  assert.equal(els.notes.hidden, false);
  assert.equal(els["nt-toggle"].hidden, false);
  assert.ok(!els.app.classList.on.has("nt-open"));
  ctx.ntTake({ notes: { mine: 1, lanes: 1 }, settings: {} }); // a change on the Mac redraws the open screen
  await tick();
  ctx.ntSet(false);
  assert.equal(els.notes.hidden, false);
  assert.deepEqual(calls.filter((c) => c[0] === "setSetting"), []);
});

test("the page: notes.js loads before app.js on both pages, and app.js and keys.js guard their calls", () => {
  const mac = read("renderer/index.html"), phone = read("phone/index.html");
  assert.ok(mac.indexOf('<script src="../lib/notes.js"></script>') < mac.indexOf('<script src="notes.js"></script>'));
  assert.ok(mac.indexOf('<script src="notes.js"></script>') < mac.indexOf('<script src="app.js"></script>'));
  assert.ok(mac.includes('href="notes.css"') && mac.includes('id="nt-toggle"') && mac.includes('id="nt-list"'));
  const bar = mac.slice(mac.indexOf('<div class="titlebar">'), mac.indexOf('</div>', mac.indexOf('<div class="titlebar">')));
  const head = mac.slice(mac.indexOf('<div class="nt-head">'), mac.indexOf('</div>', mac.indexOf('<div class="nt-head">')));
  assert.ok(!bar.includes('id="nt-toggle"') && head.includes('id="nt-toggle"') && head.includes('id="nt-count"'), "the opener sits in the right sidebar's own head, not the left sidebar");
  assert.ok(!mac.includes('id="sh-toggle"') && head.includes('aria-label="Sidebar"'), "ONE button there: the sidebar's (ruled 2026-12-01); no Screenshots icon on the Mac");
  const njs = read("renderer/notes.js");
  assert.match(njs, /closest\?\.\("#nt-toggle"\)\) \{ e\.stopPropagation\(\); ntIcon\("notes"\)/);
  assert.match(njs, /closest\?\.\("#sh-toggle"\)\) \{ e\.stopPropagation\(\); ntIcon\("shots"\)/);
  const foot = mac.slice(mac.indexOf('<div class="railfoot">'), mac.indexOf('<div class="updbar"'));
  assert.ok(foot.includes('id="usage"') && foot.includes('id="settings"') && !bar.includes('id="settings"'), "Settings sits at the rail's foot beside the usage chip");
  assert.ok(!mac.includes("data-nt-close"), "one button opens and shuts it, in one place");
  const css = read("renderer/notes.css");
  assert.match(css, /\.app\.nt-shut \{ grid-template-columns: var\(--rail-w, 272px\) minmax\(0,1fr\) 36px; \}/);
  assert.match(css, /#notes\[data-shut\] > :not\(\.nt-head\) \{ display: none; \}/);
  assert.match(read("renderer/shots.css"), /#notes\[data-shut\] \.sh-swap \{ display: none; \}/);
  const top = phone.slice(phone.indexOf('<header class="ptop">'), phone.indexOf('</header>'));
  assert.ok(!top.includes("nt-toggle") && !top.includes("data-find") && top.includes('id="usage"') && top.includes('id="settings"'), "the phone's header holds the usage chip and the gear, nothing else");
  const tabs = phone.slice(phone.indexOf('<nav class="ptabs"'), phone.indexOf('</nav>'));
  assert.ok(/class="ptab nt-toggle" role="tab" id="nt-toggle" data-ptab="notes"/.test(tabs) && tabs.includes('id="nt-count"'), "the phone's Notes is a tab in the bottom bar and carries the count");
  assert.ok(tabs.indexOf('data-ptab="lanes"') < tabs.indexOf('data-ptab="notes"') && tabs.indexOf('data-ptab="notes"') < tabs.indexOf('data-ptab="shots"'), "Lanes, Notes, Screenshots");
  assert.ok(!phone.includes("data-pv-back") || !phone.slice(phone.indexOf('id="notes"'), phone.indexOf('id="nt-list"')).includes("data-pv-back"), "the Notes screen has no Back button: the Lanes tab goes back");
  assert.ok(phone.indexOf('<script src="/lib/notes.js"></script>') > 0 && phone.indexOf('<script src="/lib/notes.js"></script>') < phone.indexOf('<script src="/notes.js"></script>'));
  assert.ok(phone.indexOf('<script src="/notes.js"></script>') < phone.indexOf('<script src="/app.js"></script>'));
  assert.ok(phone.indexOf('href="/notes.css"') > 0 && phone.indexOf('href="/notes.css"') < phone.indexOf('href="/phone/phone.css"'));
  for (const id of ["nt-toggle", "nt-count", "notes", "nt-list", "nt-box", "nt-cap-err"]) assert.ok(phone.includes(`id="${id}"`), id);
  assert.ok(phone.indexOf('id="nt-list"') < phone.indexOf('id="nt-box"'));   // the jot box at the bottom
  const pjs = read("phone/phone.js"), pcss = read("phone/phone.css");
  assert.match(pjs, /function showNotes\(fromHistory\) \{[^}]*setView\("notes"\)[^}]*ntSet\(true\)/);
  assert.match(pjs, /setView\("agents"\);\n\s*if \(typeof ntSet === "function"\) ntSet\(false\)/);
  assert.match(pcss, /\.phone\[data-pv="notes"\] \.pnotes \{ display: flex; \}/);
  assert.match(read("phone/swipeback.js"), /v !== "notes"/);
  assert.match(read("renderer/app.js"), /typeof ntTake === "function"\) ntTake\(s\)/);
  assert.match(read("renderer/keys.js"), /typeof ntToggle === "function"\) ntToggle\(\)/);
  for (const m of read("renderer/notes.css").replace(/\/\*[^]*?\*\//g, "").matchAll(/(?<![\w-])\.([a-z][\w-]*)/g)) {
    assert.ok(/^(nt-|app$|stage$|pane-head$)/.test(m[1]) || /^\d/.test(m[1]), "class is nt-…: ." + m[1]);
  }
});

test("a lane's item: Done sends with no word; the word box sends its words; a refusal stays under the slip", async () => {
  const { ctx, els, calls, click, run } = make(VIEW);
  ctx.ntTake({ notes: { mine: 2, lanes: 1, rev: 1 }, settings: { notesOpen: true } });
  await tick();
  click({ nt: "lanes" });
  let h = els["nt-list"].innerHTML;
  assert.ok(h.includes('data-nt="done" data-id="n3"') && h.includes(">Reply<") && !h.includes("data-nt-word"));
  click({ nt: "done", id: "n3" });
  await tick(); await tick();
  assert.deepEqual(calls.filter((c) => c[0] === "done"), [["done", "n3", ""]]);
  click({ nt: "word", id: "n3" });
  h = els["nt-list"].innerHTML;
  assert.ok(h.includes('data-nt-word="n3"') && h.includes("Reply to G") && h.includes(">Send<") && h.includes(">Cancel<"));
  assert.ok(!h.includes("got the key"), "the typed word is never in the html");
  click({ nt: "done", id: "n3" });
  await tick(); await tick();
  assert.equal(calls.filter((c) => c[0] === "done").length, 1, "Send with nothing typed sends nothing");
  run('nt.word.n3 = "got the key"');
  click({ nt: "done", id: "n3" });
  await tick(); await tick();
  assert.deepEqual(calls.filter((c) => c[0] === "done")[1], ["done", "n3", "got the key"]);

  const no = make(VIEW, { extra: { doneAnswer: { ok: false, error: "G is not running." } } });
  no.ctx.ntTake({ notes: { mine: 2, lanes: 1 }, settings: { notesOpen: true } });
  await tick();
  no.click({ nt: "lanes" }); no.click({ nt: "done", id: "n3" });
  await tick(); await tick();
  assert.ok(no.els["nt-list"].innerHTML.includes("G is not running."));
});

test("a lane's note says who it is from: the letter, the roster's name, the time, and its due day once", async () => {
  const day = make(VIEW).run("CRNotes.dayOf(Date.now())");
  const item = (n, lane, when) => ({ id: n, kind: "lane", lane, text: "Pick it up", at: AT, ...(when ? { when } : {}) });
  const { ctx, els, click } = make(() => ({ mine: [], lanes: [{ lane: "D", items: [item("n3", "D", day)] }, { lane: "G", items: [item("n4", "G")] }], history: [], counts: { mine: 0, lanes: 2 } }));
  ctx.ntTake({ notes: { mine: 0, lanes: 2 }, settings: { notesOpen: true } });
  await tick();
  click({ nt: "lanes" });
  const h = els["nt-list"].innerHTML;
  assert.ok(h.includes('<span class="nt-disc" aria-hidden="true">D</span><b>Leasing &amp; CRM</b><span class="nt-ago">3:10 PM</span>'));
  assert.ok(h.includes(">G</span><b>Lane G</b>"), "one no longer on the roster is still named");
  assert.equal((h.match(/Due today/g) || []).length, 1);
  assert.ok(h.includes("nt-dayb nt-due") && h.includes("Add due date"));
});

test("a change stamp alone reads the list again: a lane's reword changes no count", async () => {
  let reads = 0;
  const { ctx } = make(VIEW);
  ctx.ntTake({ notes: { mine: 2, lanes: 1, rev: 4 }, settings: { notesOpen: true } });
  await tick();
  ctx.window.cr.notes = async () => { reads++; return VIEW(); };
  ctx.ntTake({ notes: { mine: 2, lanes: 1, rev: 4 }, settings: {} });
  await tick();
  assert.equal(reads, 0);
  ctx.ntTake({ notes: { mine: 2, lanes: 1, rev: 5 }, settings: {} });
  await tick();
  assert.equal(reads, 1);
});

// ---------- "When" ----------

const whenView = (today) => () => ({
  mine: [{ id: "n1", kind: "mine", text: "Send the mockups", at: AT, when: today }, { id: "n2", kind: "mine", text: "Later", at: AT, when: "2099-01-05" }, { id: "n5", kind: "mine", text: "No day", at: AT }],
  lanes: [{ lane: "G", items: [{ id: "n3", kind: "lane", lane: "G", text: "Pick up the lockbox", at: AT, when: today }] }],
  history: [{ id: "n4", kind: "mine", text: "old", at: AT, when: "2026-11-16", closed: { how: "ticked", at: AT } }],
  counts: { mine: 3, lanes: 1, due: 2 },
});

test("When: the count says how many are due, a due day is bold, and the fold says a lane's item is due", async () => {
  const today = make(VIEW).run("CRNotes.dayOf(Date.now())");
  const { ctx, els, click } = make(whenView(today));
  ctx.ntTake({ notes: { mine: 3, lanes: 1, due: 2 }, settings: { notesOpen: true } });
  await tick();
  assert.deepEqual([els["nt-count"].textContent, els["nt-count"].hidden], ["2", false]);   // the icon's badge: only what is due; how many are open is in its label
  assert.equal(els["nt-toggle"].ariaLabel, "Sidebar · 4 notes open, 2 due");
  let h = els["nt-list"].innerHTML;
  assert.ok(h.includes('<div class="nt-when nt-due">Due today</div>') && h.includes('class="nt-tick nt-due"'), "due: orange words and an orange ring");
  assert.ok(h.includes('<div class="nt-when">Due Mon, Jan 5, 2099</div>'), "a later day is plain");
  assert.equal((h.match(/nt-when/g) || []).length, 2, "no day, no line");
  assert.ok(h.includes('From lanes <span class="nt-n">1 · 1 due</span>'));
  assert.equal((h.match(/data-nt="when"/g) || []).length, 0, "no button on his cards: the day changes in the sheet");
  click({ nt: "lanes" }); click({ nt: "old" });
  h = els["nt-list"].innerHTML;
  assert.equal((h.match(/data-nt="when"/g) || []).length, 1, "a lane's slip keeps its button, never a finished one");
  assert.ok(!h.includes("<dt>When</dt><dd>Monday, Nov 16, 2026</dd>"), "a finished card carries no facts");
  click({ nt: "sheet", id: "n4" });
  assert.ok(els["nt-sheet"].innerHTML.includes("<dt>When</dt><dd>Monday, Nov 16, 2026</dd>"), "History names the day in full, never due, in its sheet");
});

test("When: the sheet's row opens the days; a day, the date box and No due date each call noteWhen; a refusal stays", async () => {
  const today = make(VIEW).run("CRNotes.dayOf(Date.now())");
  const whens = [];
  let answer = { ok: true };
  const { ctx, els, click } = make(whenView(today));
  ctx.window.cr.noteWhen = async (id, day) => { whens.push([id, day]); return answer; };
  ctx.ntTake({ notes: { mine: 3, lanes: 1, due: 2 }, settings: { notesOpen: true } });
  await tick();
  const S = () => els["nt-sheet"].innerHTML;
  click({ nt: "sheet", id: "n5" });
  assert.ok(S().includes("Add due date") && !S().includes("nt-days"));
  click({ nt: "when", id: "n5" });
  let h = S();
  assert.equal((h.match(/data-nt="day"/g) || []).length, 7, "today and the six after; no 'No day' on a note without one");
  assert.ok(h.includes(`data-day="${today}"`) && h.includes(">Today</button>") && h.includes(">Tomorrow</button>"));
  assert.ok(h.includes(`<input type="date" class="nt-date" data-nt-date="n5" min="${today}" value=""`));
  click({ nt: "day", id: "n5", day: today });
  await tick(); await tick();
  assert.deepEqual(whens, [["n5", today]]);
  assert.ok(!S().includes("nt-days"), "the row closes once the day is kept");
  click({ nt: "sheet", id: "n1" }); click({ nt: "when", id: "n1" });
  h = S();
  assert.ok(h.includes("Change due date") && h.includes(">No due date</button>") && h.includes('aria-pressed="true"') && h.includes(`value="${today}"`));
  click({ nt: "day", id: "n1", day: "" });
  await tick(); await tick();
  assert.deepEqual(whens[1], ["n1", ""]);
  click({ nt: "sheet", id: "n2" }); click({ nt: "when", id: "n2" });
  answer = { ok: false, error: "That day has passed." };
  const change = (id, value) => { for (const f of ctx.__handlers) f({ target: { dataset: { ntDate: id }, value } }); };
  change("n2", "");
  await tick();
  assert.equal(whens.length, 2, "an emptied date box changes nothing");
  change("n2", "2020-01-01");
  await tick(); await tick();
  assert.deepEqual(whens[2], ["n2", "2020-01-01"]);
  h = S();
  assert.ok(h.includes("That day has passed.") && h.includes("nt-days"), "the row stays for another try");
});

test("the Mac's one sidebar button opens and shuts the sidebar and never folds or unfolds a part", () => {
  const shown = [];
  const { ctx, els } = make(VIEW, { extra: { shFolded: () => true, shShow: (part) => shown.push(part) } });
  ctx.ntTake({ notes: { mine: 1, lanes: 0 }, settings: {} });
  assert.deepEqual([els.app.classList.on.has("nt-shut"), els["nt-toggle"].ariaPressed], [true, "false"]);
  ctx.ntIcon("notes");   // shut → open; pressed even with both parts folded
  assert.deepEqual([els.app.classList.on.has("nt-open"), els["nt-toggle"].ariaPressed], [true, "true"]);
  ctx.ntIcon("notes");   // open → shut
  assert.deepEqual([els.app.classList.on.has("nt-shut"), els["nt-toggle"].ariaPressed, shown.length], [true, "false", 0]);
  assert.ok(!read("renderer/notes.js").includes("ntFolded"));
});

test("For: the lane a note is set for is lit among Send to; Set lane only opens the roster, a click calls noteFor (never a send), No lane clears, a refusal stays", async () => {
  const fors = [];
  let answer = { ok: true };
  const view = () => { const v = VIEW(); v.mine[0].for = "D"; return v; };
  const { ctx, els, click } = make(view);
  ctx.window.cr.noteFor = async (id, key) => { fors.push([id, key]); return answer; };
  ctx.ntTake({ notes: { mine: 2, lanes: 1 }, settings: { notesOpen: true } });
  await tick();
  const S = () => els["nt-sheet"].innerHTML;
  let h = els["nt-list"].innerHTML;
  assert.ok(!h.includes('data-nt="for"') && !h.includes("<dt>For</dt>"), "nothing about lanes on a card");
  click({ nt: "sheet", id: "n1" });
  h = S();
  assert.ok(h.includes('data-nt="to" data-id="n1" data-key="lane-d" title="Leasing &amp; CRM" aria-pressed="true"><span class="nt-ag">D</span></button>'), "the lane it is set for is lit");
  assert.ok(h.includes("Set lane only") && !h.includes("nt-for"));
  click({ nt: "for", id: "n1" });
  h = S();
  assert.ok(h.includes('data-nt="for-to" data-id="n1" data-key="lane-d" title="Leasing &amp; CRM" aria-pressed="true"><span class="nt-ag">D</span></button>'));
  assert.ok(h.includes('data-key="desk&lt;1&gt;" title="Desk &quot;one&quot;"><span class="nt-ag">DO</span><span class="nt-ag-n">Desk &quot;one&quot;</span></button>'), "roster text is escaped");
  assert.ok(h.includes('data-key="">No lane</button>'));
  click({ nt: "for-to", id: "n1", key: "" });
  await tick(); await tick();
  assert.deepEqual(fors, [["n1", ""]]);
  assert.ok(!S().includes("nt-for"), "the row closes once it is kept");
  click({ nt: "sheet", id: "n2" }); click({ nt: "for", id: "n2" });
  assert.ok(S().includes("nt-for") && !S().includes(">No lane<"), "nothing to clear on an untagged note");
  answer = { ok: false, error: "Unknown agent." };
  click({ nt: "for-to", id: "n2", key: "lane-d" });
  await tick(); await tick();
  assert.deepEqual(fors[1], ["n2", "lane-d"]);
  h = S();
  assert.ok(h.includes("Unknown agent.") && h.includes("nt-for") && fors.length === 2, "a refusal reads in the sheet and the row stays");
});

test("History: a finished note is a card with one ⋯; Put back, Copy and Remove wait in its sheet", async () => {
  const { ctx, els, click, calls } = make(VIEW);
  ctx.ntTake({ notes: { mine: 2, lanes: 1 }, settings: { notesOpen: true } });
  await tick();
  click({ nt: "old" });
  let h = els["nt-list"].innerHTML;
  const card = h.slice(h.indexOf("nt-slip nt-mine nt-old"));
  assert.ok(card.includes('<div class="nt-txt nt-clamp">old one</div><div class="nt-when">Sent to E · 3:10 PM</div>'), "the words, then what became of it");
  assert.ok(card.includes('class="nt-more" data-nt="sheet" data-id="n4"'));
  assert.ok(!card.includes("nt-acts") && !card.includes('data-nt="back"') && !card.includes('data-nt="del"'), "no word buttons on the card");
  click({ nt: "sheet", id: "n4" });
  const s = els["nt-sheet"].innerHTML;
  assert.ok(els["nt-sheet"].hidden === false && s.includes('aria-label="Finished note"') && s.includes("Sent to E · 3:10 PM"));
  assert.match(s, /data-nt="back" data-id="n4">.*Put back<.*data-nt="copy" data-id="n4">.*Copy<.*class="nt-red" data-nt="del" data-id="n4">.*Remove</);
  assert.ok(!s.includes("Send to") && !s.includes('data-nt="when"') && !s.includes('data-nt="to"'), "a finished note is never sent or dated from here");
  // Folding History takes its sheet down; so does the note leaving History.
  click({ nt: "old" });
  assert.equal(els["nt-sheet"].hidden, true);
  click({ nt: "old" }); click({ nt: "sheet", id: "n4" });
  assert.equal(els["nt-sheet"].hidden, false);
  click({ nt: "back", id: "n4" });
  await tick(); await tick();
  assert.ok(calls.some((c) => c.join(" ") === "back n4"));
});

// ---------- Type in place ----------

// A store that changes: delete and tick take a note out, put back returns it, an edit keeps its words.
function live(opts) {
  const all = VIEW().mine, out = new Set(), log = [];
  const h = make(() => ({ ...VIEW(), mine: all.filter((m) => !out.has(m.id)).map((m) => ({ ...m })) }), opts);
  const cr = h.ctx.window.cr;
  h.answer = { ok: true }; h.log = log;
  cr.noteEdit = async (id, text) => { log.push("edit " + id + " " + text); if (h.answer.ok) all.find((m) => m.id === id).text = text; return h.answer; };
  cr.noteDelete = async (id) => { log.push("gone " + id); out.add(id); return { ok: true }; };
  cr.noteTick = async (id) => { log.push("tick " + id); out.add(id); return { ok: true }; };
  cr.notePutBack = async (id) => { log.push("back " + id); out.delete(id); return { ok: true }; };
  return h;
}
const settle = async () => { for (let n = 0; n < 4; n++) await tick(); };

test("Type in place: a click in a note is the edit; a pause or leaving saves once, no change saves nothing, a refusal keeps his words", async () => {
  const h = live(), { ctx, els, run, box, type, log } = h;
  ctx.ntTake({ notes: { mine: 2, lanes: 1 }, settings: { notesOpen: true } });
  await tick();
  assert.ok(!els["nt-list"].innerHTML.includes('data-nt="edit"'));
  box("n1").focus();
  assert.equal(run("nt.edit.id"), "n1");
  box("n1").blur();
  await settle();
  assert.deepEqual([log.length, run("nt.edit")], [0, null], "in and out with no change calls nothing");

  box("n1").focus(); type("n1", "Call Dana at 2");
  assert.equal(log.length, 0, "the save waits for a pause");
  run("ntEditSave(nt.edit)");   // what the 600 ms timer does
  await settle();
  assert.deepEqual(log, ["edit n1 Call Dana at 2"]);
  assert.equal(run("nt.edit.id"), "n1", "he is still in it");
  box("n1").blur();
  await settle();
  assert.deepEqual([log.length, run("nt.edit")], [1, null], "leaving with nothing new saves nothing more");
  assert.ok(!els["nt-list"].innerHTML.includes("Call Dana at 2"), "typed words never reach the html");
  assert.equal(box("n1").textContent, "Call Dana at 2");

  h.answer = { ok: false, error: "That note is too long." };
  box("n1").focus(); type("n1", "Call Dana at 3"); box("n1").blur();
  await settle();
  assert.equal(log[1], "edit n1 Call Dana at 3");
  assert.equal(run("nt.edit.id"), "n1", "a refused save keeps the note his");
  assert.equal(box("n1").textContent, "Call Dana at 3");
  assert.ok(els["nt-list"].innerHTML.includes("That note is too long."));
  h.answer = { ok: true };
  box("n1").focus(); box("n1").blur();
  await settle();
  assert.deepEqual([log.length, log[2], run("nt.edit")], [3, "edit n1 Call Dana at 3", null]);
  assert.ok(!els["nt-list"].innerHTML.includes("That note is too long."));

  // the panel shutting saves what he typed
  box("n2").focus(); type("n2", "two");
  ctx.ntSet(false);
  await settle();
  assert.deepEqual([log[3], run("nt.edit")], ["edit n2 two", null]);
});

test("Delete: an emptied note is gone when he leaves it or presses Delete again; the Undo line and ⌘Z put it back; a tick leaves the same line", async () => {
  const { ctx, els, run, box, type, key, click, log } = live();
  ctx.ntTake({ notes: { mine: 2, lanes: 1 }, settings: { notesOpen: true } });
  await tick();
  const L = () => els["nt-list"].innerHTML;
  box("n2").focus(); type("n2", "  ");
  assert.equal(box("n2").classList.on.has("nt-blank"), true, "the empty note says what happens next");
  assert.equal(box("n2").textContent, "");
  box("n2").blur();
  await settle();
  assert.deepEqual(log, ["gone n2"], "never an edit to nothing");
  assert.ok(L().includes('<div class="nt-gone"><span>Note deleted</span><button type="button" data-nt="undo" data-id="n2">Undo</button></div>'));
  assert.ok(!L().includes('data-nt-txt="n2"'));
  click({ nt: "undo", id: "n2" });
  await settle();
  assert.equal(log[1], "back n2");
  assert.ok(L().includes('data-nt-txt="n2"') && !L().includes("nt-gone"));

  // Delete again in the blank note: gone at once, the line sits where the note was
  box("n1").focus(); type("n1", "");
  const e = key("Backspace", box("n1"));
  await settle();
  assert.deepEqual([log[2], e.stopped, run("nt.edit")], ["gone n1", 1, null]);
  assert.ok(L().indexOf("nt-gone") < L().indexOf('data-nt-txt="n2"'), "the line takes the note's place");
  // ⌘Z in a field is the typing undo; outside one it is the newest Undo line
  key("z", { dataset: {}, closest: () => ({}) }, { metaKey: true });
  await settle();
  assert.equal(log.length, 3);
  const z = key("z", null, { metaKey: true });
  await settle();
  assert.deepEqual([log[3], z.stopped], ["back n1", 1]);
  assert.equal(box("n1").textContent, "<b>Call</b> Dana", "back with the words it had");

  click({ nt: "tick", id: "n2" });
  await settle();
  assert.equal(log[4], "tick n2");
  assert.ok(L().includes('<span>Finished</span><button type="button" data-nt="undo" data-id="n2">Undo</button>'));
  click({ nt: "undo", id: "n2" });
  await settle();
  assert.equal(log[5], "back n2");

  // the menu's Delete row
  click({ nt: "sheet", id: "n1" });
  const s = els["nt-sheet"].innerHTML;
  assert.match(s, /class="nt-red" data-nt="gone" data-id="n1">.*Delete</);
  assert.ok(!s.includes('data-nt="edit"') && !s.includes('data-nt="tick"'));
  click({ nt: "gone", id: "n1" });
  await settle();
  assert.equal(log[6], "gone n1");
  assert.equal(els["nt-sheet"].hidden, true, "the menu goes with its note");
});

test("keys and the menu: Return and Escape leave a note on the Mac, Tab goes to the next; a right-click opens the menu at the pointer, a press elsewhere shuts it; the phone keeps its sheet and the words", async () => {
  const { ctx, els, run, box, key, click, fire, doc } = live();
  ctx.ntTake({ notes: { mine: 2, lanes: 1 }, settings: { notesOpen: true } });
  await tick();
  box("n1").focus();
  key("Enter", box("n1"), { shiftKey: true });
  assert.equal(doc.activeElement, box("n1"), "Shift+Return is a new line");
  key("Tab", box("n1"));
  assert.equal(doc.activeElement, box("n2"));
  key("Tab", box("n2"), { shiftKey: true });
  assert.equal(doc.activeElement, box("n1"));
  assert.equal(key("Enter", box("n1")).stopped, 1);
  assert.equal(doc.activeElement, null);
  box("n2").focus(); key("Escape", box("n2"));
  assert.equal(doc.activeElement, null);
  await settle();

  let stopped = 0;
  const at = (slip, inBox) => ({ clientX: 40, clientY: 90, preventDefault() { stopped++; },
    target: { closest: (sel) => (sel.includes("data-nt-slip") ? (slip ? { dataset: { ntSlip: slip } } : null) : inBox || null) } });
  fire("contextmenu", at(null));
  assert.deepEqual([stopped, run("nt.sheet")], [0, null], "a right-click off a card is the page's own");
  fire("contextmenu", at("n2"));
  assert.deepEqual([stopped, run("nt.sheet"), run("nt.pop.x"), run("nt.pop.y"), els["nt-sheet"].hidden], [1, "n2", 40, 90, false]);
  fire("mousedown", { target: { closest: () => ({}) } });
  assert.equal(run("nt.sheet"), "n2", "a press inside the menu keeps it");
  fire("mousedown", { target: { closest: () => null } });
  assert.deepEqual([run("nt.sheet"), els["nt-sheet"].hidden], [null, true]);
  box("n1").focus();
  fire("contextmenu", at("n1", box("n1")));
  assert.deepEqual([stopped, run("nt.sheet")], [1, null], "in the words he is typing, a right-click is the text menu");
  click({ nt: "sheet", id: "n1" });
  fire("scroll", { target: els["nt-list"] });
  assert.equal(run("nt.sheet"), null, "the list scrolling under it shuts it");

  const ph = live({ phone: true });
  ph.ctx.ntSet(true); await tick();
  ph.box("n1").focus(); ph.key("Enter", ph.box("n1"));
  assert.equal(ph.doc.activeElement, ph.box("n1"), "on the phone Return is a new line");
  ph.click({ nt: "sheet", id: "n1" });
  const s = ph.els["nt-sheet"].innerHTML;
  assert.ok(s.includes('<div class="nt-txt">&lt;b&gt;Call&lt;/b&gt; Dana</div>') && !s.includes("<b>Call"), "the phone's sheet leads with the words, escaped");
  assert.ok(s.includes('data-nt="gone" data-id="n1"') && !s.includes('data-nt="edit"'));
  assert.equal(ph.els["nt-sheet"].classList.on.has("nt-pop"), false);
  ph.fire("mousedown", { target: { closest: () => null } });
  assert.equal(ph.run("nt.sheet"), "n1", "the phone's sheet shuts by its veil, not by a press");
  ph.fire("contextmenu", at("n2"));
  assert.equal(ph.run("nt.sheet"), "n1");
});

test("the sidebar button sits in the same place open or shut", () => {
  const css = read("renderer/notes.css");
  assert.match(css, /\.app\.nt-shut \{ grid-template-columns: [^;]+ 36px; \}/);   // strip 36, button 26 (.ghost): 5px each side
  assert.match(css, /\n\.nt-head \{ height: 44px;[^}]*padding: 0 5px 0 14px;/);   // open: the same 5px from the right, (44 - 26) / 2 = 9 from the top
  assert.match(css, /#notes\[data-shut\] > \.nt-head \{[^}]*align-items: flex-end;[^}]*padding: 9px 5px 9px 0;/);   // pinned right, never centred: the half-pixel border
});

test("Notes' word for an agent: config groupNames one / many; unset = agent / agents", async () => {
  const view = () => { const v = VIEW(); v.mine[0].for = "D"; return v; };
  const { ctx, els, click } = make(view, { extra: { groupNames: undefined } });
  ctx.ntTake({ notes: { mine: 2, lanes: 1 }, settings: { notesOpen: true } });
  await tick();
  assert.ok(els["nt-list"].innerHTML.includes("From agents <span") && !els["nt-list"].innerHTML.includes("From lanes"));
  click({ nt: "sheet", id: "n1" });
  assert.ok(els["nt-sheet"].innerHTML.includes("Set agent only"));
  click({ nt: "for", id: "n1" });
  assert.ok(els["nt-sheet"].innerHTML.includes('data-key="">No agent</button>'));
  const own = make(view, { extra: { groupNames: { one: "<b>", many: "helpers" } } });
  own.ctx.ntTake({ notes: { mine: 2, lanes: 1 }, settings: { notesOpen: true } });
  await tick();
  assert.ok(own.els["nt-list"].innerHTML.includes("From helpers <span"));
  own.click({ nt: "sheet", id: "n1" });
  assert.ok(own.els["nt-sheet"].innerHTML.includes("Set &lt;b&gt; only"), "the word is escaped");
  assert.match(read("renderer/picker.js"), /hint: "Send one to this " \+ \(\(typeof groupNames !== "undefined" && groupNames\.one\) \|\| "agent"\)/);
});
