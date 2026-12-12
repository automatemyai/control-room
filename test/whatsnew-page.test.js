"use strict";
// Settings › About's "What's new" (src/lib/whatsnew.js): whats-new.md read for this Mac's user, and the page's wiring.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const W = require("../src/lib/whatsnew");

const read = (p) => fs.readFileSync(path.join(__dirname, "..", "src", p), "utf8");
const FILE = `# What's new

Words for the keeper, with a \`## heading\` named in them.

## 0.3.0
- [everyone] Newer than the app that runs.

## 0.2.10
- [addon:link] A linked Mac line with \`code <b>\`.
- [phone] A phone line.

## 0.2.9
- [everyone] Fixes only.

## 0.2.2
- [everyone] Everyone's line.
- [settings] A settings line.
not a bullet
- [addon:robots] A robots line.
`;

test("parse: versions in the file's order, tagged bullets only", () => {
  const p = W.parse(FILE);
  assert.deepEqual(p.map((s) => s.v), ["0.3.0", "0.2.10", "0.2.9", "0.2.2"]);
  assert.deepEqual(p[3].lines, [{ tag: "everyone", text: "Everyone's line." }, { tag: "settings", text: "A settings line." }, { tag: "addon:robots", text: "A robots line." }]);
  assert.deepEqual(W.parse(""), []);
  assert.deepEqual(W.parse(null), []);
});

test("news: up to the running version, only what touches this user, an emptied version dropped", () => {
  // No add-on, no phone: the link and phone lines go, and with them 0.2.10; "Fixes only." is no news.
  assert.deepEqual(W.news(FILE, { version: "0.2.10" }), [{ v: "0.2.2", lines: ["Everyone's line.", "A settings line."] }]);
  assert.deepEqual(W.news(FILE, { version: "0.2.10", addons: ["link"], phone: true }).map((s) => [s.v, s.lines.length]), [["0.2.10", 2], ["0.2.2", 2]]);
  assert.deepEqual(W.news(FILE, { version: "0.2.10", addons: ["robots"] })[0].lines, ["Everyone's line.", "A settings line.", "A robots line."]);
  // 0.2.10 is newer than 0.2.9 (numbers, not text), and a file ahead of the running app shows nothing of what is ahead.
  assert.deepEqual(W.news(FILE, { version: "0.2.9", addons: ["link"], phone: true }).map((s) => s.v), ["0.2.2"]);
  assert.deepEqual(W.news(FILE, { version: "0.3.0" }).map((s) => s.v), ["0.3.0", "0.2.2"]);
  // An unknown version: the whole file. max caps the versions.
  assert.deepEqual(W.news(FILE, { version: "" }).map((s) => s.v), ["0.3.0", "0.2.2"]);
  assert.deepEqual(W.news(FILE, { version: "0.3.0", max: 1 }).map((s) => s.v), ["0.3.0"]);
  assert.deepEqual(W.news("", { version: "0.3.0" }), []);
  assert.ok(W.cmp("0.2.10", "0.2.9") > 0); assert.equal(W.cmp("1.0.0", "1.0.0"), 0);
});

test("the shipped file reads: the running version's lines for a Mac with every add-on", () => {
  const version = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")).version;
  const addons = fs.readdirSync(path.join(__dirname, "..", "src", "addons"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  const n = W.news(read("keeper/whats-new.md"), { version, addons, phone: true });
  assert.ok(n.length > 1);
  for (const s of n) { assert.ok(W.cmp(s.v, version) <= 0); assert.ok(s.lines.length); for (const l of s.lines) assert.doesNotMatch(l, /^\[/); }
});

test("a line's html: code spans kept, everything else escaped", () => {
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  assert.equal(W.lineHtml("A <b> with `code <b>` & more", esc), "A &lt;b&gt; with <code>code &lt;b&gt;</code> &amp; more");
  assert.equal(W.lineHtml("plain", esc), "plain");
});

test("a line folds to its first sentence; a code span or a lone sentence is never cut", () => {
  assert.deepEqual(W.split('Devices has a switch: "Agents can message". Turn it on at both Macs; no restart. A Mac sets `x` too.'),
    ['Devices has a switch: "Agents can message".', "Turn it on at both Macs; no restart. A Mac sets `x` too."]);
  assert.deepEqual(W.split("One sentence, with 0.1.27 and a.b in it."), ["One sentence, with 0.1.27 and a.b in it.", ""]);
  assert.deepEqual(W.split("Run `a. B c` first. Then stop."), ["Run `a. B c` first.", "Then stop."]);
  assert.deepEqual(W.split('He said "stop." Then it stopped.'), ['He said "stop."', "Then it stopped."]);
  assert.deepEqual(W.split("Ends here. `code` starts the next."), ["Ends here.", "`code` starts the next."]);
  assert.deepEqual(W.split(""), ["", ""]);
  // Every shipped line: the two halves are the whole line again.
  for (const s of W.news(read("keeper/whats-new.md"), { version: "99.0.0", addons: [], phone: true })) for (const l of s.lines) {
    const [a, b] = W.split(l);
    assert.ok(a && (b ? `${a} ${b}` === l : a === l), l);
  }
});

test("wiring: one read on both doors, the page in General, the library loaded before the menu", () => {
  assert.match(read("main/state-api.js"), /whatsNew: \(\) => \(d\.whatsNew \? d\.whatsNew\(\) : \{ version: "", news: \[\] \}\)/);
  assert.match(read("main/state-api.js"), /ipc\.handle\("cr:whats-new", \(\) => api\.whatsNew\(\)\)/);
  assert.match(read("main/preload.js"), /whatsNew: \(\) => ipcRenderer\.invoke\("cr:whats-new"\)/);
  assert.match(read("phone/shim.js"), /whatsNew: \(\) => call\("whatsNew", \[\]\)/);
  assert.match(read("main/main.js"), /require\("\.\.\/lib\/whatsnew"\)\.news\(text, \{ version, addons: \[\.\.\.ADDON_ON\], phone: !!CONFIG\.phoneHost\(\) \}\)/);
  for (const [page, lib, menu] of [["renderer/index.html", "../lib/whatsnew.js", "settings-menu.js"], ["phone/index.html", "/lib/whatsnew.js", "/settings-menu.js"]]) {
    const h = read(page), a = h.indexOf(`<script src="${lib}"></script>`), b = h.indexOf(`<script src="${menu}"></script>`);
    assert.ok(a > 0 && a < b, page);
  }
  const sm = read("renderer/settings-menu.js");
  assert.match(sm, /settingsSection\(\{\n  id: "about", label: "About",/);
  assert.equal((sm.match(/CRWhatsNew\.lineHtml\((lead|more), esc\)/g) || []).length, 2, "a line is never drawn unescaped");
  assert.match(sm, /if \(b\.querySelector\("\.ab-more"\) \|\| lead\.scrollHeight > lead\.clientHeight \+ 1\) continue;\s*b\.classList\.remove\("ab-fold"\); b\.classList\.add\("ab-flat"\);/, "nothing folded: plain words, no chevron");
  assert.match(read("renderer/themer.css"), /\.ab-line\[aria-expanded="false"\] \.ab-lead \{ display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; \}/);
  assert.match(sm, /<button type="button" class="ab-line ab-fold" data-abt-line aria-expanded="false">/);
  assert.match(sm, /<span class="ab-more" hidden>/, "the rest stays folded until the line is tapped");
  assert.match(sm, /ln\.setAttribute\("aria-expanded", String\(open\)\); const more = ln\.querySelector\("\.ab-more"\); if \(more\) more\.hidden = !open; return "keep";/);
  assert.ok(require("../src/lib/settingsmenu").GROUPS.find((g) => g.label === "General").ids.includes("about"));
});
