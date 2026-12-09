// src/keeper/whats-new.md: the keeper's "what's new" briefing (README § What's new). Its shape is what the keeper
// filters on, so a release can't ship a line the keeper can't place.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const text = fs.readFileSync(path.join(root, "src/keeper/whats-new.md"), "utf8");
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const addons = fs.readdirSync(path.join(root, "src/addons"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const TAGS = ["everyone", "accounts", "settings", "self-clear", "lean start", "phone", ...addons.map((a) => "addon:" + a)];

const sections = text.split(/^## /m).slice(1).map((s) => {
  const [head, ...rest] = s.split("\n");
  return { v: head.trim(), lines: rest.filter((l) => l.trim()) };
});
const num = (v) => v.split(".").map(Number);
const cmp = (a, b) => { const x = num(a), y = num(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };

test("the running version has its own section, at the top", () => {
  assert.ok(sections.length, "no ## sections");
  assert.equal(sections[0].v, version);
});

test("headings are versions, newest first, none twice", () => {
  for (const s of sections) assert.match(s.v, /^\d+\.\d+\.\d+$/);
  for (let i = 1; i < sections.length; i++) assert.ok(cmp(sections[i - 1].v, sections[i].v) > 0, `${sections[i - 1].v} before ${sections[i].v}`);
});

test("every line is a bullet tagged with a part the keeper knows", () => {
  for (const s of sections) {
    assert.ok(s.lines.length, `${s.v} is empty`);
    for (const l of s.lines) {
      const m = l.match(/^- \[([^\]]+)\] \S/);
      assert.ok(m, `${s.v}: not a tagged bullet: ${l}`);
      assert.ok(TAGS.includes(m[1]), `${s.v}: unknown tag [${m[1]}]`);
    }
  }
});

test("the keeper's guide and config table name the file and its key", () => {
  const readme = fs.readFileSync(path.join(root, "src/keeper/README.md"), "utf8");
  assert.match(readme, /## What's new/);
  assert.match(readme, /`whats-new\.md`/);
  assert.match(readme, /keeperSeen/);
  assert.match(fs.readFileSync(path.join(root, "src/keeper/config.md"), "utf8"), /\| `keeperSeen` \|/);
});
