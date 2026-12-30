"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Composer } = require("../src/main/composer");

// A fake tmux holding one Claude Code screen. No real tmux is touched here.
const RULE = "─".repeat(60);
const CYCLE = ["auto", "default", "acceptEdits", "plan"];
const FOOT = { auto: "⏵⏵ auto mode on", default: "⏸ manual mode on", acceptEdits: "⏵⏵ accept edits on", plan: "⏸ plan mode on" };

// height: the pane's rows (display-message answers it; unset: tmux says nothing). cap: the box shows at most this many
// rows, scrolled to the cursor with ❯ on the first row shown, as Claude Code does (prompt.js boxCap). width: rows wrap.
// above: lines drawn above the box (a busy lane's spinner). onKey: after every Backspace. clip: only the box's first
// `clip` rows are on screen, no bottom rule or footer (a tall card above pushed them below the pane).
// arrow: a scrolled box draws as 2.1.337 does: "─── ↑ N more ───" for its top rule and no ❯ on any row.
function fakeTmux({ dialog = false, typed = "", onType = null, onKey = null, height = null, cap = null, width = null, above = [], clip = 0, arrow = false } = {}) {
  // stale: { left, text } shows `text` in the box for the next `left` reads (a screen lagging the keys).
  const s = { dialog, typed, mode: "auto", calls: [], submitted: [], chunks: 0, stale: null, backspaces: 0 };
  const seg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  s.run = async (args) => {
    s.calls.push(args);
    const [cmd] = args;
    if (cmd === "display-message") return args.includes("#{pane_width}") ? (width ? `${width + 2}\n` : "") : height ? `${height}\n` : "";
    if (cmd === "capture-pane") {
      if (s.dialog) return [RULE, " Do you want to proceed?", " ❯ 1. Yes", "   2. No", ""].join("\n");
      const shown = s.stale && s.stale.left-- > 0 ? s.stale.text : s.typed;
      let rows = [];
      for (const line of shown.split("\n")) {
        if (!width || line.length <= width) { rows.push(line); continue; }
        for (let i = 0; i < line.length; i += width) rows.push(line.slice(i, i + width));
      }
      const most = s.squeeze || cap;
      if (most && rows.length > most) {
        const hidden = rows.length - most;
        rows = rows.slice(-most);
        if (arrow) return [...above, `─── ↑ ${hidden} more ${RULE}`, ...rows.map((l) => "  " + l), RULE, "  " + FOOT[s.mode], ""].join("\n");
      }
      if (clip) rows = rows.slice(0, clip);
      const [first, ...more] = rows;
      if (clip) return [...above, RULE, "\x1b[39m❯ " + first, ...more.map((l) => "  " + l), ""].join("\n");
      return [...above, RULE, "\x1b[39m❯ " + first, ...more.map((l) => "  " + l), RULE, "  " + FOOT[s.mode], ""].join("\n");
    }
    if (cmd === "send-keys") {
      const key = args[args.length - 1];
      if (args.includes("-H") && args.slice(args.indexOf("-H") + 1).join(" ") === "1b 5b 32 30 31 7e") { // paste-end: closes a stuck paste, else nothing
        s.pasteEnds = (s.pasteEnds || 0) + 1; if (s.stuck != null) { s.typed += s.stuck; s.stuck = null; }
      }
      else if (s.stuck != null && !s.dialog && (args.includes("-l") || key === "Enter" || key === "C-j")) s.stuck += args.includes("-l") ? key : "\n"; // swallowed by the open paste
      else if (args.includes("-H")) { const hex = args.slice(args.indexOf("-H") + 1).map((h) => String.fromCharCode(parseInt(h, 16))).join(""); if (s.dialog) s.intoDialog = (s.intoDialog || "") + hex; else s.typed += hex; }
      else if (args.includes("-l")) { if (s.dialog) s.intoDialog = (s.intoDialog || "") + key; else s.typed += key; s.chunks++; if (onType) onType(s); }
      else if (key === "C-j") s.typed += "\n";
      else if (key === "BSpace") {
        s.backspaces++;
        if (s.dialog) s.intoDialog = (s.intoDialog || "") + "<BS>";
        else s.typed = Array.from(seg.segment(s.typed), (g) => g.segment).slice(0, -1).join("");
        if (onKey) onKey(s);
      }
      else if (key === "C-u") s.typed = s.typed.slice(0, s.typed.lastIndexOf("\n") + 1);
      else if (key === "C-c") { s.ctrlc = (s.ctrlc || 0) + 1; if (s.dialog) s.intoDialog = (s.intoDialog || "") + "<C-c>"; else s.typed = ""; }
      else if (key === "Enter") { if (s.dropEnter) { /* swallowed */ } else if (s.dialog) s.submitted.push("APPROVED A DIALOG"); else { s.submitted.push(s.typed); s.typed = ""; } }
      else if (key === "BTab") s.mode = CYCLE[(CYCLE.indexOf(s.mode) + 1) % CYCLE.length];
    }
    if (cmd === "set-buffer") s.buffer = args[args.length - 1];
    if (cmd === "paste-buffer") { s.typed += s.buffer; s.buffer = null; if (onType) onType(s); }
    return "";
  };
  return s;
}

// Reads a lagging screen outlasts while typing (composer.js LAG_MS / DRAW_PAUSE_MS reads, + the first).
test("a stopped send leaves one line of lengths in the stop log, never the text", async () => {
  const fs = require("fs"), os = require("os"), path = require("path");
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cr-stops-")), "composer-stops.log");
  const s = fakeTmux({ onType: (st) => { if (st.chunks === 2) st.typed += "zq"; } });
  await assert.rejects(new Composer({ run: s.run, sleep: async () => {}, stopLog: log }).sendText("A", "secret words ".repeat(10)));
  const line = fs.readFileSync(log, "utf8");
  assert.match(line, /^\S+ other rows \d+ hidden 0 cap \S+ tallest \d+ box 70 ours 68 same 68 reads 11\n$/);
  assert.ok(!/secret|zq/.test(line));
  assert.equal((fs.statSync(log).mode & 0o777), 0o600);
});

const PAST_LAG = 101;
const make = (s) => new Composer({ run: s.run, sleep: async () => {} });
const isPasteEnd = (c) => c[0] === "send-keys" && c.includes("-H") && c.slice(c.indexOf("-H") + 1).join(" ") === "1b 5b 32 30 31 7e";
const keysSent = (s) => s.calls.filter((c) => c[0] === "send-keys" && !isPasteEnd(c)); // the paste-end has its own test

// Field report 2026-12-08: a pane left in paste mode swallowed every key, Enter too, and long sends broke.
// Claude Code 2.1.337 pastes the clipboard's picture on a paste-end (2026-12-08 2:11 PM CST): it is never sent; a pane stuck
// in paste mode stops the send instead of having it glued to a picture.
test("no paste-end is ever sent; a pane stuck in paste mode stops the send", async () => {
  const s = fakeTmux();
  s.stuck = "chunk one of an earlier paste";
  await assert.rejects(make(s).sendText("E", "Match October"));
  assert.deepEqual(s.submitted, []);
  const clean = fakeTmux();
  await make(clean).sendText("E", "hi");
  assert.equal(s.pasteEnds || 0, 0);
  assert.equal(clean.pasteEnds || 0, 0);
});

test("an idle prompt gets the literal text, then Enter; panes are named, never %ids", async () => {
  const s = fakeTmux();
  await make(s).sendText("E", "Match October");
  assert.deepEqual(s.submitted, ["Match October"]);
  assert.deepEqual(keysSent(s).map((c) => c.slice(1)), [["-t", "=cc:=E", "-l", "--", "Match October"], ["-t", "=cc:=E", "Enter"]]);
});

test("an Enter that does not take is not a send: the text stays, the error says so and offers Clear", async () => {
  const s = fakeTmux();
  s.dropEnter = true;
  const c = make(s);
  await assert.rejects(c.sendText("E", "Match October"), (e) => /Enter did not take/.test(e.message) && e.clearable === true);
  assert.deepEqual(s.submitted, []);
  assert.deepEqual(await c.clearBox("E"), { ok: true });
  assert.equal(s.typed, "");
});

test("text ending in an emoji shortcode gets one trailing space, so Enter sends instead of picking an emoji", async () => {
  const s = fakeTmux();
  await make(s).sendText("E", "go :et");
  assert.deepEqual(s.submitted, ["go :et "]);
  const t = fakeTmux();
  await make(t).sendText("E", "see :et later\nok 🇪🇹");
  assert.deepEqual(t.submitted, ["see :et later\nok 🇪🇹"]);
  const u = fakeTmux();
  await make(u).sendText("E", "time 12:");
  assert.deepEqual(u.submitted, ["time 12:"]);
});

test("a piece ending in ';' sends its semicolons as hex keys, never as an argument tmux reads as a separator", async () => {
  const s = fakeTmux({ height: 24, width: 76 });
  const line = "      if (!res.ok) throw new Error(`Mail ${res.status}`);";
  assert.deepEqual(await make(s).sendText("G", `${line}\nnext;;`), { ok: true });
  assert.deepEqual(s.submitted, [`${line}\nnext;;`]);
  const typedArgs = keysSent(s).filter((c) => c.includes("-l")).map((c) => c[c.length - 1]);
  assert.ok(typedArgs.every((a) => !a.endsWith(";")));
  assert.deepEqual(keysSent(s).filter((c) => c.includes("-H")).map((c) => c.slice(c.indexOf("-H") + 1)), [["3b"], ["3b", "3b"]]);
});

test("multi-line text uses Ctrl+J between lines; long text is typed in small pieces, never pasted", async () => {
  const s = fakeTmux();
  await make(s).sendText("A", "one\ntwo");
  assert.deepEqual(s.submitted, ["one\ntwo"]);
  const long = "Shouldn't we pay the water bill first? ".repeat(30) + "will be mine";
  const l = fakeTmux();
  await make(l).sendText("A", long);
  assert.deepEqual(l.submitted, [long]);
  assert.equal(l.calls.filter((c) => c[0] === "paste-buffer" || c[0] === "set-buffer").length, 0, "no paste");
  assert.ok(l.calls.filter((c) => c[0] === "send-keys" && c.includes("-l")).every((c) => c[c.length - 1].length <= 40));
});

test("a box clipped at the pane's bottom (a tall card above) still takes a long note, and a stop there leaves nothing", async () => {
  const note = 'Sam ran `cd "/Users/jane/Developer/Control Room" && "/Users/jane/Developer/Work/Acme Maintenance V2/web/scripts/heavy.sh" npm test` from Control Room: OK (exit 0) in 41s.';
  const s = fakeTmux({ height: 24, width: 78, clip: 1 });
  assert.deepEqual(await make(s).sendText("H", note), { ok: true });
  assert.deepEqual(s.submitted, [note]);
  // A dialog opens on the third piece: every typed character comes back out, the hidden row's too.
  const t = fakeTmux({ height: 24, width: 78, clip: 1, onType: (st) => { if (st.chunks === 3) st.dialog = true; } });
  const c = make(t);
  await assert.rejects(c.sendText("H", note), /prompt opened/);
  t.dialog = false;
  await c.clearBox("H");
  assert.equal(t.typed, "");
  // Other text on the row still shown stops it; on a hidden row it cannot be seen (the price of a clipped box).
  const u = fakeTmux({ height: 24, width: 78, clip: 1, onType: (st) => { if (st.chunks === 1) st.typed += "zq"; } });
  await assert.rejects(make(u).sendText("H", note), /input box changed/);
  assert.deepEqual(u.submitted, []);
});

test("refuses, sending no keys at all, when a dialog is open or a working agent's box holds our own leftovers", async () => {
  const mine = fakeTmux({ typed: "left over", above: ["✻ Thinking… (esc to interrupt)"] });
  const c = make(mine);
  c.ours.set("A", "left over");
  await assert.rejects(c.sendText("A", "hello"), (e) => /already has text/.test(e.message) && e.clearable === true);
  const d = fakeTmux({ dialog: true });
  await assert.rejects(make(d).sendText("A", "hello"));
  for (const s of [mine, d]) { assert.equal(keysSent(s).length, 0); assert.deepEqual(s.submitted, []); }
});

// Ruled 2026-11-13 3:48 PM CST: lane A was working, its box had text, the send was refused with no way to clear it.
const WORKING = ["✻ Thinking… (esc to interrupt)"];
test("text Control Room did not type in a WORKING agent's box goes by Backspace alone, then the message is sent", async () => {
  const s = fakeTmux({ typed: "left over  \n\nby someone 👍🏽 else   ", above: WORKING });
  await make(s).sendText("A", "hello");
  assert.deepEqual(s.submitted, ["hello"]);
  assert.ok(s.backspaces > 0);
  assert.ok(!keysSent(s).some((k) => ["Escape", "C-c", "C-u"].includes(k[k.length - 1])), "never a key that stops the turn");
  // text that starts with blank lines: they go too
  const lead = fakeTmux({ typed: "\n\nabc", above: WORKING });
  await make(lead).sendText("A", "hello");
  assert.deepEqual(lead.submitted, ["hello"]);
  // a long scrolled box
  const long = fakeTmux({ typed: Array.from({ length: 30 }, (_, i) => `line ${i} of it`).join("\n"), above: WORKING, height: 24, cap: 7, width: 76 });
  await make(long).sendText("A", "hello");
  assert.deepEqual(long.submitted, ["hello"]);
});

test("backing text out of a working agent's box stops at a prompt, and a box that will not empty is refused with Clear offered", async () => {
  const s = fakeTmux({ typed: "x".repeat(100), above: WORKING, onKey: (st) => { if (st.backspaces === 20) st.dialog = true; } });
  await assert.rejects(make(s).sendText("A", "hello"), /prompt or menu is open/);
  assert.equal(s.backspaces, 20, "not one key after the prompt opened");
  assert.equal(s.intoDialog, undefined);
  assert.deepEqual(s.submitted, []);
  // a screen that never follows: a few batches, then it gives up
  const frozen = fakeTmux({ typed: "stuck text", above: WORKING });
  frozen.stale = { left: 1e6, text: "stuck text" };
  await assert.rejects(make(frozen).sendText("A", "hello"), (e) => /didn't clear/.test(e.message) && e.clearable === true);
  assert.ok(frozen.backspaces <= 40, `gave up (${frozen.backspaces})`);
  assert.ok(!keysSent(frozen).some((k) => k.includes("-l") || k[k.length - 1] === "Enter"), "nothing typed, no Enter");
});

test("text left in an idle agent's box: ONE Ctrl+C empties it, then the message goes; never a second Ctrl+C within the cooldown", async () => {
  const s = fakeTmux({ typed: "left over \ufffd(310)\ufffd" });
  const c = make(s);
  await c.sendText("A", "hello");
  assert.equal(s.ctrlc, 1);
  assert.deepEqual(s.submitted, ["hello"]);
  s.typed = "more left over"; // within 5 s: refused, no second press (two would quit Claude Code)
  await assert.rejects(c.sendText("A", "again"), /didn't clear/);
  assert.equal(s.ctrlc, 1);
  // an empty box never gets Ctrl+C
  const e = fakeTmux();
  await make(e).sendText("A", "hi");
  assert.equal(e.ctrlc, undefined);
});

test("a dialog that appears while typing stops the Enter", async () => {
  const s = fakeTmux({ onType: (st) => { st.dialog = true; } });
  await assert.rejects(make(s).sendText("A", "hello"), /^Error: Not sent: a prompt opened while typing\./);
  assert.ok(!keysSent(s).some((c) => c.includes("Enter")));
  assert.deepEqual(s.submitted, []);
});

test("a dialog opening after chunk N: not one more character is typed, nothing goes into the dialog, no Enter", async () => {
  const long = "Pay 1 2 3 then reply 2 if the water bill is due, 3 if not. ".repeat(8); // every chunk holds digits
  for (const n of [1, 2, 5]) {
    const s = fakeTmux({ onType: (st) => { if (st.chunks === n) st.dialog = true; } });
    await assert.rejects(make(s).sendText("A", long), (e) => e.message.startsWith("Not sent: a prompt opened while typing."));
    assert.equal(s.chunks, n, `stopped right after chunk ${n}`);
    assert.equal(s.intoDialog, undefined, "no character reached the dialog");
    assert.ok(!keysSent(s).some((c) => ["Enter", "C-u", "C-j"].includes(c[c.length - 1])), "no Enter, and no clearing keys into a dialog");
    assert.deepEqual(s.submitted, []);
    // every chunk after the first was preceded by a fresh read of the screen
    const order = s.calls.map((c) => (c[0] === "capture-pane" ? "read" : c.includes("-l") ? "type" : "key"));
    for (let i = 1; i < order.length; i++) if (order[i] === "type" && order.slice(0, i).includes("type")) assert.equal(order[i - 1], "read");
  }
});

test("a dialog between lines stops before the line break", async () => {
  const s = fakeTmux({ onType: (st) => { st.dialog = true; } });
  await assert.rejects(make(s).sendText("A", "first line\nsecond line"), /prompt opened/);
  assert.ok(!keysSent(s).some((c) => c.includes("C-j") || c.includes("Enter")));
});

test("other text in the box mid-typing stops the send and leaves the box alone", async () => {
  const long = "x".repeat(200);
  const s = fakeTmux({ onType: (st) => { if (st.chunks === 2) st.typed += "his own keys"; } });
  await assert.rejects(make(s).sendText("A", long), (e) => /^Not sent: its input box changed while typing\. Part of it may still be in its input box/.test(e.message) && !e.clearable);
  assert.equal(s.chunks, 2);
  assert.ok(!keysSent(s).some((c) => ["Enter", "C-u", "BSpace"].includes(c[c.length - 1])), "his keys in the box: not one key of ours touches it");
});

test("a screen caught mid-redraw (one of our lines shown twice) is re-read, typing nothing meanwhile, and the send goes on", async () => {
  const long = "Flamingo #1 - What is up with that?\n".repeat(6).trim();
  const s = fakeTmux({ onType: (st) => { if (st.chunks === 2) st.stale = { left: 4, text: st.typed + "\n" + st.typed.split("\n").pop() }; } });
  await make(s).sendText("A", long);
  assert.deepEqual(s.submitted, [long]);
  assert.equal(s.backspaces, 0);
});

test("a screen that lags our keys briefly is waited for; one that never catches up is cleared when it shows only ours", async () => {
  const long = "y".repeat(200);
  const lag = fakeTmux({ onType: (st) => { if (st.chunks === 2) st.stale = { left: 3, text: "y".repeat(40) }; } });
  await make(lag).sendText("A", long);
  assert.deepEqual(lag.submitted, [long]);
  // 2026-11-06: a lane drawing ~a second behind (past the old 10 reads) is still waited for.
  const slow = fakeTmux({ onType: (st) => { if (st.chunks === 2) st.stale = { left: 40, text: "y".repeat(40) }; } });
  await make(slow).sendText("A", long);
  assert.deepEqual(slow.submitted, [long]);
  const stuck = fakeTmux({ onType: (st) => { if (st.chunks === 2) st.stale = { left: PAST_LAG, text: "y".repeat(40) }; } });
  await assert.rejects(make(stuck).sendText("A", long), (e) => e.message === "Not sent: its input box changed while typing.");
  assert.equal(stuck.chunks, 2);
  assert.equal(stuck.backspaces, 80, "one Backspace per character our keys typed, once the box showed only ours");
  assert.ok(!keysSent(stuck).some((c) => ["C-u", "Escape", "C-c", "Enter"].includes(c[c.length - 1])));
  assert.equal(stuck.typed, "");
  assert.deepEqual(stuck.submitted, []);
});

test("one typer per pane: a second send, or a dialog answer, during a send is refused and never interleaves", async () => {
  const { PaneLocks } = require("../src/main/panelock");
  const { Answerer } = require("../src/main/answerer");
  const locks = new PaneLocks();
  const s = fakeTmux();
  let release;
  const gate = new Promise((r) => { release = r; });
  const c = new Composer({ run: s.run, sleep: async () => { await gate; }, locks });
  const first = c.sendText("A", "a".repeat(100));
  await new Promise((r) => setImmediate(r));
  await assert.rejects(c.sendText("A", "second"), /Still sending the last message/);
  const a = new Answerer({ run: s.run, sleep: async () => {}, locks });
  await assert.rejects(a.permission("A", "fp", 1), /A message is still being typed there/);
  const b = fakeTmux(); // another pane (its own screen) is not held by A's send
  await new Composer({ run: b.run, sleep: async () => {}, locks }).sendText("B", "other pane is free");
  assert.deepEqual(b.submitted, ["other pane is free"]);
  release();
  await first;
  assert.deepEqual(s.submitted.filter((t) => t.startsWith("a")), ["a".repeat(100)]);
  assert.ok(!s.calls.some((c2) => c2.includes("second") || c2.includes("1")), "the refused send and answer typed nothing");
  // and the other way round: an answer in progress refuses a send
  let rel2; const g2 = new Promise((r) => { rel2 = r; });
  const busyAnswer = locks.with("A", "answer", () => g2, () => new Error("held"));
  await assert.rejects(c.sendText("A", "hi"), /Still answering its prompt/);
  rel2(); await busyAnswer;
});

test("mode: Shift+Tab until the footer shows the wanted mode; refuses on a dialog", async () => {
  const s = fakeTmux();
  assert.deepEqual(await make(s).setMode("A", "acceptEdits"), { ok: true, mode: "acceptEdits" });
  assert.equal(keysSent(s).length, 2);
  assert.deepEqual(await make(s).setMode("A", "auto"), { ok: true, mode: "auto" });
  const d = fakeTmux({ dialog: true });
  await assert.rejects(make(d).setMode("A", "auto"));
  assert.equal(keysSent(d).length, 0);
  await assert.rejects(make(s).setMode("A", "bypassPermissions"));
});

test("empty text is refused", async () => {
  const s = fakeTmux();
  await assert.rejects(make(s).sendText("B", "   "));
});

test("stop-and-send presses Esc only while a turn runs, waits for it to stop, then types", async () => {
  const s = fakeTmux();
  let runningPolls = 2;
  const base = s.run;
  s.run = async (args) => {
    if (args[0] === "capture-pane" && !args.includes("-e")) return runningPolls > 0 ? (runningPolls--, "  ⏵⏵ auto mode on · esc to interrupt") : "  ⏵⏵ auto mode on";
    return base(args);
  };
  await make(s).sendText("E", "Stop and do X", { interrupt: true });
  const keys = keysSent(s).map((c) => c[c.length - 1]);
  assert.deepEqual(keys, ["Escape", "Stop and do X", "Enter"]);
  const idle = fakeTmux();
  await make(idle).sendText("E", "hi", { interrupt: true });
  assert.ok(!keysSent(idle).some((c) => c.includes("Escape")), "no Esc on an idle screen");
});

test("stop answers true only when its Esc ended a running turn", async () => {
  const s = fakeTmux({}), seq = ["busy", "busy", "idle"];
  assert.equal(await new Composer({ run: s.run, sleep: async () => {}, busy: () => seq.shift() || "idle" }).stop("E"), true);
  assert.equal(keysSent(s).filter((c) => c.includes("Escape")).length, 1);
  const idle = fakeTmux({});
  assert.equal(await new Composer({ run: idle.run, sleep: async () => {}, busy: () => "idle" }).stop("E"), false);
  assert.equal(keysSent(idle).length, 0);
});

test("interrupt trusts Claude Code's session status over the screen (a status line hides esc to interrupt)", async () => {
  // busy, busy, then idle: Esc once, wait, type. The screen never shows the hint.
  const s = fakeTmux();
  const seq = ["busy", "busy", "idle"];
  await new Composer({ run: s.run, sleep: async () => {}, busy: () => seq.shift() || "idle" }).sendText("E", "Hold", { interrupt: true });
  assert.deepEqual(keysSent(s).map((c) => c[c.length - 1]), ["Escape", "Hold", "Enter"]);
  // idle (or "shell"): no Esc even if the screen shows the hint; null falls back to the screen.
  const idle = fakeTmux();
  idle.run = ((base) => async (args) => (args[0] === "capture-pane" && !args.includes("-e") ? "esc to interrupt" : base(args)))(idle.run);
  await new Composer({ run: idle.run, sleep: async () => {}, busy: () => "idle" }).sendText("E", "hi", { interrupt: true });
  assert.ok(!keysSent(idle).some((c) => c.includes("Escape")));
  const unknown = fakeTmux();
  await new Composer({ run: unknown.run, sleep: async () => {}, busy: () => null }).sendText("E", "hi", { interrupt: true });
  assert.ok(!keysSent(unknown).some((c) => c.includes("Escape")), "null: the idle screen decides");
});

// ---------- 2026-11-05 7:56 PM CST: a Run card's output left half-typed in a busy lane's box ----------
// Claude Code shows at most max(3, rows/2 - 5) rows of its box (7 on an 80x24 pane) and scrolls to the cursor, so a
// longer message's first rows leave the screen. The re-check read that as "other text in the box" and stopped.
const RUN_REPORT = "Output of the command you gave me to run (in /Users/j/Developer/Work/Acme Maintenance V2; Done; last 150 lines at most):\n\n" +
  "```\n$ node \"/Users/j/Developer/Control Room/scripts/make-signing-cert.mjs\"\n" +
  Array.from({ length: 30 }, (_, i) => `  line ${i + 1} of the output, wrapped when long ${"x".repeat(i * 3)}`).join("\n") + "\n```";
const BUSY = ["✻ Waiting for 2 background agents to finish", "", "  ⎿  Running…"];

test("a long multi-line, fenced message into a busy lane whose box scrolls goes out whole (the 7:56 PM cause)", async () => {
  for (const height of [24, null]) { // tmux says the pane's height, or says nothing (cap unknown: the box's own rows decide)
    const s = fakeTmux({ height, cap: 7, width: 76, above: BUSY });
    await make(s).sendText("Researcher", RUN_REPORT);
    assert.deepEqual(s.submitted, [RUN_REPORT], `height ${height}`);
    assert.equal(s.backspaces, 0);
  }
});

test("a box that lost the start of our text while short is still refused, and nothing of ours is pressed", async () => {
  const s = fakeTmux({ height: 24, cap: 7, onType: (st) => { if (st.chunks === 2) st.typed = st.typed.slice(10); } });
  const words = Array.from({ length: 20 }, (_, i) => "word" + i).join(" ");
  await assert.rejects(make(s).sendText("A", words), (e) => /input box changed while typing\. Part of it may still be/.test(e.message));
  assert.equal(s.chunks, 2);
  assert.equal(s.backspaces, 0, "a box that is not ours (its start is missing and it is not scrolled) gets no key");
  assert.deepEqual(s.submitted, []);
});

test("a stop partway through a scrolled multi-line message takes back exactly what we typed, by Backspace alone", async () => {
  // the screen stops following after chunk 6 (shows an older box for 11 reads), then shows the truth
  let stuckAt = null;
  const s = fakeTmux({ height: 24, cap: 7, width: 76, above: BUSY, onType: (st) => { if (st.chunks === 6) { stuckAt = st.typed; st.stale = { left: PAST_LAG, text: st.typed.slice(0, -40) }; } } });
  const c = make(s);
  await assert.rejects(c.sendText("Researcher", RUN_REPORT), (e) => e.message === "Not sent: its input box changed while typing." && !e.clearable);
  assert.ok(stuckAt && stuckAt.includes("\n"), "stopped on a multi-line, scrolled box");
  assert.equal(s.typed, "", "the box is empty again");
  assert.equal(s.backspaces, [...new Intl.Segmenter().segment(stuckAt)].length, "one Backspace per character typed, not one more");
  assert.ok(!keysSent(s).some((k) => ["Escape", "C-c", "C-u", "Enter"].includes(k[k.length - 1])), "never Esc, Ctrl+C, Ctrl+U or Enter");
  assert.deepEqual(s.submitted, []);
  assert.equal(c.ours.has("Researcher"), false);
  await c.sendText("Researcher", "next message");
  assert.deepEqual(s.submitted, ["next message"]);
});

test("Backspaces count characters as the box does (emoji, accents) and stop when the screen stops following", async () => {
  const text = "Thanks 👍🏽 café — done ✅\nsecond line 🇺🇸";
  const s = fakeTmux({ onType: (st) => { st.stale = { left: PAST_LAG, text: "" }; } });
  await assert.rejects(make(s).sendText("A", text + " and more ".repeat(10)));
  assert.equal(s.typed, "");
  // a screen that never shows our Backspaces: one batch, then not one more key; the page is offered Clear the box
  const frozen = fakeTmux({ onType: (st) => { st.stale = { left: PAST_LAG, text: "" }; }, onKey: (st) => { if (st.backspaces === 1) st.stale = { left: 1000, text: st.typed + "x" }; } });
  const c = make(frozen);
  await assert.rejects(c.sendText("A", "abcdefghij".repeat(6)), (e) => /Part of it may still be in its input box/.test(e.message));
  assert.ok(frozen.backspaces <= 20, `stopped after one batch (${frozen.backspaces})`);
});

test("a prompt opening mid-message: no key into it; the leftovers are offered back, and Clear the box takes only ours", async () => {
  const s = fakeTmux({ height: 24, cap: 7, width: 76, onType: (st) => { if (st.chunks === 4) st.dialog = true; } });
  const c = make(s);
  await assert.rejects(c.sendText("A", RUN_REPORT), (e) => e.message.startsWith("Not sent: a prompt opened while typing.") && /Part of it may still be/.test(e.message));
  assert.equal(s.intoDialog, undefined, "nothing typed into the prompt, not even a Backspace");
  const left = s.typed;
  s.dialog = false; // he answered it in the terminal; our partial text is back on screen
  assert.ok(left.length > 0);
  await c.clearBox("A");
  assert.equal(s.typed, "");
  assert.ok(!keysSent(s).some((k) => ["Escape", "C-c", "C-u", "Enter"].includes(k[k.length - 1])));
  await c.sendText("A", "hello");
  assert.deepEqual(s.submitted, ["hello"]);
});

test("Clear the box on text Control Room did not type: one Ctrl+C on an idle agent, Backspaces on a working one, nothing on a prompt", async () => {
  const other = fakeTmux({ typed: "text not ours" });
  assert.deepEqual(await make(other).clearBox("A"), { ok: true });
  assert.equal(other.ctrlc, 1);
  assert.equal(other.typed, "");
  const busy = fakeTmux({ typed: "text not ours", above: ["✻ Thinking… (esc to interrupt)"] });
  assert.deepEqual(await make(busy).clearBox("A"), { ok: true });
  assert.equal(busy.typed, "");
  assert.equal(busy.ctrlc, undefined, "no Ctrl+C on a working agent");
  assert.ok(keysSent(busy).every((k) => k[k.length - 1] === "BSpace"));
  // a prompt open: refused before reading further, no key
  const d = fakeTmux({ dialog: true });
  await assert.rejects(make(d).clearBox("A"), /prompt or menu is open/);
  assert.equal(keysSent(d).length, 0);
});

test("clearing stops at once when a prompt opens or his keys land mid-way, and keeps a record of what is left", async () => {
  const s = fakeTmux({ onType: (st) => { if (st.chunks === 3) st.dialog = true; } });
  const c = make(s);
  await assert.rejects(c.sendText("A", "r".repeat(200)));
  s.dialog = false;
  const run = s.run;
  let n = 0;
  s.run = async (args) => { const out = await run(args); if (args[args.length - 1] === "BSpace" && ++n === 25) s.dialog = true; return out; };
  c.run = s.run;
  await assert.rejects(c.clearBox("A"), /changed while clearing/);
  assert.ok(n <= 40, `stopped within the batch that was going (${n})`);
  assert.ok(!s.intoDialog || !/[^<BS>]/.test(s.intoDialog.replace(/<BS>/g, "")), "only Backspaces, never a digit or Enter, reached it");
  assert.ok(c.ours.get("A").length > 0, "what is left is still remembered");
  // his keys land between two batches (the box is re-read before every batch): stop, his text stays. Keys he types in
  // the fraction of a second a batch takes are not seen, the same window typing has (SPEC).
  s.dialog = false; s.intoDialog = undefined; n = 0;
  let reads = 0;
  s.run = async (args) => { if (args[0] === "capture-pane" && ++reads === 3) s.typed += "HIS"; return run(args); };
  c.run = s.run;
  await assert.rejects(c.clearBox("A"));
  assert.match(s.typed, /HIS$/);
});

// Claude Code shrinks the box below its cap when a card above takes the room (H's pane 2026-11-11 9:41 AM CST: one row
// of a four-row send showed under a feedback card, and the send stopped and could not take its text back).
// On 2.1.337 the squeezed box counts its hidden rows ("↑ N more"), so it is still all ours. Before 2.1.337 no count is
// drawn, and a squeezed box looks the same as one whose start was sent on its own (wholeIn): that send stops instead.
test("a box squeezed below its cap by a card still counts as ours, so the send goes through", async () => {
  const msg = "When I dropped pellets the fish swam over and stayed blurry and acted like it was trying to eat. " .repeat(3).trim();
  const s = fakeTmux({ height: 24, cap: 7, width: 76, arrow: true, onType: (st) => { if (st.chunks === 2) st.squeeze = 1; } });
  const c = new Composer({ run: s.run, sleep: async () => {} });
  await c.sendText("H", msg);
  assert.deepEqual(s.submitted, [msg]);
});

test("a squeezed box with no hidden-row count (before 2.1.337) stops the send rather than press Enter blind", async () => {
  const msg = "When I dropped pellets the fish swam over and stayed blurry and acted like it was trying to eat. " .repeat(3).trim();
  const s = fakeTmux({ height: 24, cap: 7, width: 76, onType: (st) => { if (st.chunks === 2) st.squeeze = 1; } });
  await assert.rejects(new Composer({ run: s.run, sleep: async () => {} }).sendText("H", msg), /Not sent whole/);
  assert.deepEqual(s.submitted, []);
});

// Field report 2026-12-08 4:06 PM CST (the laptop's keeper): a ~600-character multi-line send arrived cut mid-word and
// no "Not sent" showed. If the box's start leaves it while typing (sent on its own), the tail that stays is a run of our
// text ending at its end, which passed as a scrolled box; Enter then sent the tail too.
for (const arrow of [true, false]) {
  test(`a box whose start was sent on its own while typing stops the send, the tail taken back, no second Enter (arrow ${arrow})`, async () => {
    const msg = ["Hey, here is what the laptop shows after the update this afternoon.",
      "1. The self-check says Claude Code is up to date but the hook check fails.",
      "2. The wheel shows 63% at 126k, which does not match the 1M label next to it.",
      "Can you look at why the hook is missing? I installed it from Settings yesterday."].join("\n");
    const s = fakeTmux({ height: 24, cap: 7, width: 76, arrow, onType: (st) => { if (st.chunks === 5) { st.submitted.push(st.typed); st.typed = ""; } } });
    await assert.rejects(make(s).sendText("K", msg), /^Error: Not sent whole: the start of it left its input box/);
    assert.equal(s.submitted.length, 1, "only the fragment Claude Code sent itself; our Enter never went");
    assert.equal(s.typed, "", "the tail we typed after it is taken back");
    assert.equal(s.ctrlc || 0, 0);
  });
}

test("wholeIn: all shown, counted hidden rows, or a box at its cap; a short tail alone is not whole", () => {
  const { wholeIn } = require("../src/lib/prompt");
  const text = "x".repeat(300);
  assert.ok(wholeIn({ typed: text, rows: 4 }, text, 7, 78));
  assert.ok(wholeIn({ typed: "x".repeat(228), rows: 3, scrolled: true, hidden: 1 }, text, 7, 78));
  assert.ok(!wholeIn({ typed: "x".repeat(76), rows: 1, scrolled: true, hidden: 1 }, text, 7, 78));
  assert.ok(!wholeIn({ typed: "x".repeat(152), rows: 2 }, text, 7, 78));
  assert.ok(wholeIn({ typed: "x".repeat(532), rows: 7 }, "x".repeat(900), 7, 78));
  assert.ok(wholeIn({ typed: "x".repeat(532), rows: 7 }, "x".repeat(900), null, 78, 7), "cap unknown: as tall as it has been");
  assert.ok(!wholeIn({ typed: "x".repeat(76), rows: 1 }, "x".repeat(900), null, 78, 7), "cap unknown: shorter than it was");
});

test("Clear the box takes back all of our own text from a box squeezed to one row", async () => {
  const msg = "When I dropped pellets the fish swam over and stayed blurry and acted like it was trying to eat. " .repeat(3).trim();
  const s = fakeTmux({ height: 24, cap: 7, width: 76, typed: msg });
  s.squeeze = 1;
  const c = new Composer({ run: s.run, sleep: async () => {} });
  c.ours.set("H", msg);
  assert.deepEqual(await c.clearBox("H"), { ok: true });
  assert.equal(s.typed, "");
  assert.deepEqual(s.submitted, []);
});

test("a short box that shows our text's end is still refused when our text fits in the rows shown", async () => {
  const s = fakeTmux({ height: 24, cap: 7, width: 76, onType: (st) => { if (st.chunks === 1) st.typed = "X" + st.typed; } });
  const c = new Composer({ run: s.run, sleep: async () => {} });
  await assert.rejects(c.sendText("H", "short message that fits on one row and gets more text after it, two chunks"), /changed/);
  assert.deepEqual(s.submitted, []);
});

test("a digit card above the box (feedback draft) refuses the send before any key", async () => {
  const s = fakeTmux({ above: ["  Feedback draft ready", "  1 to review · 2 to send · 0 to dismiss"] });
  const c = new Composer({ run: s.run, sleep: async () => {} });
  await assert.rejects(c.sendText("H", "send 2 of them"), /card above its input box/);
  assert.equal(s.calls.filter((a) => a[0] === "send-keys").length, 0);
});

test("a digit card's refusal tells main (onCard), which shows it as the lane's prompt", async () => {
  const s = fakeTmux({ above: ["  Feedback draft ready", "  1 to review · 2 to send · 0 to dismiss"] });
  const seen = [];
  const c = new Composer({ run: s.run, sleep: async () => {}, onCard: (k) => seen.push(k) });
  await assert.rejects(c.sendText("H", "hello"), (e) => /^A prompt or menu is open\./.test(e.message));
  assert.deepEqual(seen, ["H"]);
});

test("a digit card that opens mid-send stops it as a prompt", async () => {
  const s = fakeTmux({ onType: (st) => { if (st.chunks === 1) st.cardUp = true; } });
  const orig = s.run;
  s.run = async (args) => { const out = await orig(args); return args[0] === "capture-pane" && s.cardUp ? "  1 to review · 2 to send · 0 to dismiss\n" + out : out; };
  const c = new Composer({ run: s.run, sleep: async () => {} });
  await assert.rejects(c.sendText("H", "x".repeat(100)), /prompt opened/);
  assert.deepEqual(s.submitted, []);
});

// Ruled 2026-11-13 3:50 PM CST: lane A's window was 200x49; Claude Code drew a side panel and a box that reads as no box.
function stretched({ attached = 0, real = false } = {}) {
  const s = fakeTmux();
  const base = s.run;
  s.size = [200, 49];
  s.run = async (args) => {
    if (args[0] === "display-message" && args[args.length - 1].includes("#{window_width}")) { s.calls.push(args); return `${s.size[0]} ${s.size[1]} ${attached}\n`; }
    if (args[0] === "show-options") { s.calls.push(args); return "80x24\n"; }
    if (args[0] === "resize-window") { s.calls.push(args); s.size = [Number(args[args.indexOf("-x") + 1]), Number(args[args.indexOf("-y") + 1])]; return ""; }
    if (args[0] === "set-option") { s.calls.push(args); return ""; }
    if (args[0] === "capture-pane" && (real || s.size[0] !== 80)) { s.calls.push(args); return ["✻ Worked for 11m", "", "❯ ", "❯ ", "────────── · 6% context", "  ⏵⏵ auto mode on", ""].join("\n"); }
    return base(args);
  };
  return s;
}

test("a stretched lane window with no terminal attached is set back to the default size, then the message is sent; no key before that", async () => {
  const s = stretched();
  await make(s).sendText("A", "hello");
  assert.deepEqual(s.size, [80, 24]);
  assert.deepEqual(s.submitted, ["hello"]);
  const order = s.calls.map((c) => c[0]);
  assert.ok(order.indexOf("resize-window") < order.indexOf("send-keys"));
  assert.deepEqual(s.calls.find((c) => c[0] === "set-option"), ["set-option", "-wu", "-t", "=cc:=A", "window-size"]);
});

test("a window is never resized while a terminal is attached or when tmux gives no size; a box still unreadable after is refused", async () => {
  const att = stretched({ attached: 1 });
  await assert.rejects(make(att).sendText("A", "hello"), /prompt or menu is open/);
  assert.deepEqual(att.size, [200, 49]);
  assert.equal(keysSent(att).length, 0);
  const d = fakeTmux({ dialog: true }); // tmux says nothing about the size: left alone
  await assert.rejects(make(d).sendText("A", "hello"), /prompt or menu is open/);
  assert.ok(!d.calls.some((c) => c[0] === "resize-window"));
  const real = stretched({ real: true }); // resized once, the box still does not read: refused, no key
  await assert.rejects(make(real).sendText("A", "hello"), /prompt or menu is open/);
  assert.equal(real.calls.filter((c) => c[0] === "resize-window").length, 1);
  assert.equal(keysSent(real).length, 0);
});

// Field report 2026-12-08: on 2.1.337 a box past its cap shows "↑ N more" in its top rule and no ❯, and every long send
// stopped there as "a prompt opened" (1,655 characters stopped at ~340; reproduced 3 of 3 on a scratch 80×24 pane).
test("a long message past the box's cap on 2.1.337 (↑ N more, no ❯) is typed whole and sent", async () => {
  const s = fakeTmux({ height: 24, cap: 7, width: 76, arrow: true });
  const long = ("A paragraph long enough to wrap several rows in a narrow pane and push the box past its cap. ".repeat(4) + "\n\n").repeat(4).trim();
  assert.deepEqual(await make(s).sendText("A", long), { ok: true });
  assert.deepEqual(s.submitted, [long]);
});

test("a scrolled 2.1.337 box left by a stopped send is taken back whole by Clear the box", async () => {
  const s = fakeTmux({ height: 24, cap: 7, width: 76, arrow: true });
  s.dropEnter = true;
  const c = make(s), long = "words that wrap across many rows of the box ".repeat(30).trim();
  await assert.rejects(c.sendText("A", long), /Enter did not take/);
  assert.deepEqual(await c.clearBox("A"), { ok: true });
  assert.equal(s.typed, "");
  assert.equal(s.ctrlc || 0, 0, "ours: Backspace only");
});

test("a box missing for one read is re-read, not a prompt; one that stays gone stops the send and logs a prompt line", async () => {
  const s = fakeTmux();
  let blink = 0;
  const real = s.run;
  s.run = async (args) => (args[0] === "capture-pane" && s.chunks === 2 && blink++ < 3 ? "redrawing\n" : real(args));
  const text = "secret words ".repeat(10);
  assert.deepEqual(await make(s).sendText("A", text), { ok: true });
  assert.deepEqual(s.submitted, [text.trim()]);
  const fs = require("fs"), os = require("os"), path = require("path");
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cr-stops-")), "composer-stops.log");
  const g = fakeTmux({ onType: (st) => { if (st.chunks === 2) st.dialog = true; } });
  await assert.rejects(new Composer({ run: g.run, sleep: async () => {}, stopLog: log }).sendText("A", text), /prompt opened/);
  assert.equal(g.intoDialog, undefined, "no key while it waited, none into the prompt");
  assert.match(fs.readFileSync(log, "utf8"), /^\S+ prompt cap \S+ tallest \d+ ours \d+ reads \d+\n$/);
});

test("a box that holds a pasted dialog and reads as no box is still ours: the send goes, nothing reaches a dialog", async () => {
  const msg = Array.from({ length: 6 }, (_, i) => `context line ${i} of the capture`).join("\n") + "\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n/exit";
  const s = fakeTmux({ height: 24, cap: 7 });
  const run = s.run;
  // A box scrolled past its cap drawn with no ❯ and no count: prompt.js inputBox finds no box (the quoted ❯ 1. Yes).
  s.run = async (args) => { const out = await run(args); return args[0] === "capture-pane" && s.typed.split("\n").length > 7 ? out.replace(/\x1b\[39m❯\s/u, "  ") : out; };
  await make(s).sendText("A", msg);
  assert.deepEqual(s.submitted, [msg + " "]); // the space Claude Code trims (prompt.js asWords)
});

// The box as Claude Code 2.1.358 answers these first characters (measured 2026-12-29 on a scratch pane): "?" alone toggles
// the help and types nothing, "!" first makes it a shell line, a lone /word opens the command menu with "  ❯" on its top row.
function liveBox(commands = ["/compact", "/copy", "/usage (cost)"]) {
  const s = fakeTmux(), run = s.run;
  s.ran = [];
  s.run = async (args) => {
    if (args[0] === "send-keys" && args.includes("-l") && s.typed === "" && args[args.length - 1] === "?") return "";
    if (args[0] === "capture-pane" && s.typed.startsWith("!")) return [RULE, "! " + s.typed.slice(1), RULE, "  ! for shell mode"].join("\n");
    const near = /^\/\S*$/.test(s.typed) ? commands.filter((c) => c.includes(s.typed.slice(1))) : [];
    if (args[0] === "capture-pane" && near.length) return [RULE, "\x1b[39m❯ " + s.typed, RULE, ...near.map((c, i) => `  ${i ? " " : "❯"} ${c}      What it does`)].join("\n");
    if (args[0] === "capture-pane" && /^\/[a-z]+$/.test(s.typed)) return [RULE, "\x1b[39m❯ " + s.typed, RULE, `  No commands match "${s.typed}"`].join("\n");
    if (args[0] === "send-keys" && args[args.length - 1] === "Enter") {
      if (s.typed.startsWith("!")) { s.ran.push(s.typed); s.typed = ""; return ""; }
      if (near.length) { s.ran.push(near[0]); s.typed = ""; return ""; }
    }
    return run(args);
  };
  return s;
}

test("any message arrives as his words: ?, !, /, @, a backslash (his 2026-12-29: \"?\" did not send)", async () => {
  const want = { "?": "? ", "??": "??", "? why": "? why", "?\nmore": "? \nmore", "!": " !", "!rm x": " !rm x", "/": " / ", "hey @a": "hey @a ", "@": "@ ", "ends in \\": "ends in \\ ",
    "see /co": "see /co ", "see /co\nmore": "see /co \nmore", "#": "#", "&": "&", "1": "1", "y": "y", ".": ".", "👍": "👍", "/Users/x/a.txt look": "/Users/x/a.txt look" };
  for (const [text, typed] of Object.entries(want)) {
    const s = liveBox();
    await make(s).sendText("E", text);
    assert.deepEqual([s.submitted, s.ran], [[typed], []], JSON.stringify(text));
  }
});

test("a lone /command runs from its menu; a /word no command has is typed as words, never the nearest command", async () => {
  for (const [text, ran] of [["/compact", "/compact"], ["/cost", "/usage (cost)"]]) {
    const s = liveBox();
    assert.deepEqual(await make(s).sendText("E", text), { ok: true });
    assert.deepEqual([s.submitted, s.ran], [[], [ran]]);
  }
  for (const w of ["/compac", "/zzz"]) {
    const s = liveBox();
    assert.deepEqual(await make(s).sendText("E", w), { ok: true, words: true });
    assert.deepEqual([s.submitted, s.ran], [[` ${w} `], []]);
  }
});

test("a box already in shell mode is never sent to", async () => {
  const s = liveBox();
  s.typed = "!";
  await assert.rejects(make(s).sendText("E", "echo hi"));
  assert.deepEqual([s.submitted, s.ran, keysSent(s).length], [[], [], 0]);
});

test("a message that is only a quit word is refused in plain words, no key pressed", async () => {
  for (const w of ["exit", "Exit", " quit ", ":q", ":wq!"]) {
    const s = fakeTmux();
    await assert.rejects(make(s).sendText("E", w), (e) => /^Not sent: ".+" on its own closes the agent\. Add another word/.test(e.message) && !e.clearable);
    assert.equal(s.calls.length, 0);
  }
  const s = fakeTmux();
  await make(s).sendText("E", "exit the lease");
  assert.deepEqual(s.submitted, ["exit the lease"]);
});
