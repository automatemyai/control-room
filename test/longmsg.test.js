"use strict";
// A long message is saved as a file and only a short line naming it is typed (field report 2026-12-20 6:25 AM CST: a
// pasted page of 5,317 characters stopped as "its input box changed while typing").
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const LongMsg = require("../src/lib/longmsg");
const { Composer } = require("../src/main/composer");
const { PaneLocks } = require("../src/main/panelock");

test("short text is typed as it is; long text becomes one pointer line, the label kept as line 1", () => {
  const saved = [];
  const save = (name, bytes) => { saved.push([name, bytes.toString("utf8")]); return "/tmp/u/message.txt"; };
  assert.equal(LongMsg.shorten("hi", save), "hi");
  assert.equal(LongMsg.shorten("x".repeat(LongMsg.LONG_AT), save), "x".repeat(LongMsg.LONG_AT));
  assert.equal(saved.length, 0);
  const long = "y".repeat(2000);
  assert.equal(LongMsg.shorten(long, save), "My message is 2,000 characters, so it is in this file. Read it all:\n/tmp/u/message.txt");
  assert.deepEqual(saved[0], ["message.txt", long]);
  const tagged = "[Switchboard · from Keeper on Laptop: Message]\n" + long;
  assert.equal(LongMsg.shorten(tagged, save), "[Switchboard · from Keeper on Laptop: Message]\nMy message is 2,000 characters, so it is in this file. Read it all:\n/tmp/u/message.txt");
  assert.equal(saved[1][1], long, "the label is not in the file");
});

// A screen with an empty box that takes every key and Enter.
function screen() {
  const RULE = "─".repeat(60);
  const s = { typed: "", sent: [] };
  s.run = async (args) => {
    if (args[0] === "display-message") return "";
    if (args[0] === "capture-pane") return [RULE, "\x1b[39m❯ " + s.typed.split("\n").join("\n  "), RULE, "  ⏵⏵ auto mode on", ""].join("\n");
    if (args[0] === "send-keys") {
      const key = args[args.length - 1];
      if (args.includes("-l")) s.typed += key;
      else if (args.includes("-H")) s.typed += args.slice(args.indexOf("-H") + 1).map((h) => String.fromCharCode(parseInt(h, 16))).join("");
      else if (key === "C-j") s.typed += "\n";
      else if (key === "Enter") { s.sent.push(s.typed); s.typed = ""; }
    }
    return "";
  };
  return s;
}

test("the composer types the pointer, never the long text, and the file holds every character", async () => {
  const s = screen(), dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "longmsg-"));
  const saveLong = (name, bytes) => { const p = path.join(dir, name); fs.writeFileSync(p, bytes); return p; };
  const c = new Composer({ run: s.run, sleep: async () => {}, saveLong });
  const page = "A pasted page. ".repeat(300);
  await c.sendText("N", page);
  assert.equal(s.sent.length, 1);
  assert.match(s.sent[0], /^My message is [\d,]+ characters, so it is in this file\. Read it all:\n/);
  assert.ok(s.sent[0].length < 200);
  assert.equal(fs.readFileSync(path.join(dir, "message.txt"), "utf8"), page.trimEnd());
});

test("a failed save is a refusal that names it; nothing is typed", async () => {
  const s = screen();
  const c = new Composer({ run: s.run, sleep: async () => {}, saveLong: () => { throw new Error("disk full"); } });
  await assert.rejects(c.sendText("N", "z".repeat(3000)), /saving it as a file failed \(disk full\)/);
  assert.equal(s.sent.length, 0);
});

test("his send waits for another agent's message being typed, never refused as 'Still sending'", async () => {
  const locks = new PaneLocks();
  const s = screen();
  let ticks = 0;
  const c = new Composer({ run: s.run, locks, sleep: async () => { if (++ticks === 3) locks.held.delete("N"); } });
  locks.held.set("N", "agent");
  await c.sendText("N", "his words");
  assert.deepEqual(s.sent, ["his words"]);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8"), /sendText\(key, line, \{ agent: true \}\)/);
});

// Field report 2026-12-20 6:35 AM CST: his chat showed the pointer line as words he never typed.
test("his chat shows the message he sent, not the pointer line", () => {
  const long = "z".repeat(1500) + "\n/Users/x/.control-room/uploads/2026-12-20/a.png";
  const ptr = LongMsg.pointer("", long.length, "/u/message.txt");
  assert.equal(LongMsg.expand(ptr, () => long), long);
  const tag = "[Switchboard · from Keeper on Laptop: Message]";
  assert.equal(LongMsg.expand(LongMsg.pointer(tag, long.length, "/u/message.txt"), () => long), `${tag}\n${long}`);
  assert.equal(LongMsg.expand(ptr, () => long + "x"), ptr, "a file of another length is not his message");
  assert.equal(LongMsg.expand(ptr, () => null), ptr, "an unreadable file leaves the line");
  assert.equal(LongMsg.expand(ptr, () => { throw new Error("gone"); }), ptr);
  assert.equal(LongMsg.expand("before\n" + ptr, () => long), "before\n" + ptr, "only a message that IS a pointer");
  assert.equal(LongMsg.label(ptr, () => "[cr-file:x]"), "You sent a long message\n\n[cr-file:x]");
  assert.equal(LongMsg.label(ptr), "You sent a long message");
  assert.equal(LongMsg.label(LongMsg.pointer(tag, long.length, "/u/message.txt")), `${tag}\nA long message`);
  assert.equal(LongMsg.label(long), long, "his own words are never relabelled");
});
