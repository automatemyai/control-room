"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { inputBox, tailOurs, modeFromScreen, keystrokesFor, dropInvisible, boxCap, mayScroll, ourPart } = require("../src/lib/prompt");

// Shapes measured from real Claude Code 2.1.285 screens via `tmux capture-pane -p -e` (text invented).
const RULE = "─".repeat(80);
const E = "\x1b";
const screen = (...lines) => lines.join("\n") + "\n\n\n";
const idleLane = screen("✻ Worked for 2m", "", `──── A ${"─".repeat(60)}`, `${E}[39m❯ `, RULE, "  ⏵⏵ auto mode on (shift+tab to cycle)");
const placeholder = screen("", RULE, `${E}[39m❯ ${E}[2mTry "create a util logging.py that..."${E}[0m`, RULE, "  ⏵⏵ auto mode on (shift+tab to cycle) · ← for agents");
const typed = screen(RULE, `${E}[39m❯ hello world`, "  second line", RULE, "  ⏸ plan mode on (shift+tab to cycle)");
const dialog = screen(RULE, " Accessing workspace:", "", " Quick safety check: Is this a project you trust?", "", " ❯ No, exit", "   Yes, I trust this folder", "", " Enter to confirm · Esc to cancel");
const permission = screen("❯ earlier prompt echoed in history", "  ⎿  ok", RULE, " Bash command", "   rm -rf build", " Do you want to proceed?", " ❯ 1. Yes", "   2. Yes, and don't ask again", "   3. No");

test("idle box: empty ❯ line ending in a non-breaking space", () => {
  assert.deepEqual(inputBox(idleLane), { found: true, empty: true, text: "", typed: "", rows: 1 });
});

// The card answers digits and takes the keys while it is up (2026-11-11 9:52 AM CST: 101 reads of an empty box), so
// its box is no box to type into.
test("a box under the digit card (Bug report drafted) is refused as a card", () => {
  const card = screen("✻ Brewed for 18s", "", "╭" + "─".repeat(78) + "╮", "│ ✻ Bug report drafted: …" + " ".repeat(54) + "│", "│ 1 to review · 2 to send · 0 to dismiss" + " ".repeat(39) + "│", "╰" + "─".repeat(78) + "╯", "", "", RULE, `${E}[39m❯ `);
  assert.deepEqual(inputBox(card), { found: false, empty: false, text: "", typed: "", rows: 0, card: true });
  assert.equal(inputBox(screen(RULE, `${E}[39m❯ hello`, "  more")).text, "hello\nmore");
});

test("a card that pushed the box below the pane (2.1.322, screen ends in the box's named rule) is refused as a card", () => {
  const fs = require("fs"), path = require("path");
  const first = fs.readFileSync(path.join(__dirname, "fixtures", "feedback-card-first.txt"), "utf8");
  assert.equal(inputBox(first).card, true);
  assert.equal(inputBox(first).found, false);
  assert.equal(inputBox(screen("some chat", "", `──── H: Control Room ${"─".repeat(40)}`)).card, undefined);
});

// Field report 2026-12-08: an idle lane whose last reply only MENTIONED prompt words held a send indefinitely. Prompt words,
// a quoted "❯ 1. Yes", and a sentence holding digit keys above an empty box are never a card or a dialog.
test("a reply that only mentions prompt words leaves the empty box found (no phantom card)", () => {
  const phantom = screen(
    "⏺ Restarting now. If a 'Switch model?' question appears, answer Yes. It looks like:",
    "  Do you want to proceed?",
    "  ❯ 1. Yes",
    "    2. No",
    "  and the feedback card says 1 to review · 2 to send · 0 to dismiss when it comes up.",
    "",
    "✻ Worked for 12s",
    "",
    RULE, `${E}[39m❯ `, RULE, "  ⏵⏵ auto mode on (shift+tab to cycle)");
  assert.deepEqual(inputBox(phantom), { found: true, empty: true, text: "", typed: "", rows: 1 });
  const keysLast = screen("⏺ Pick one: 1 to review · 2 to send · 0 to dismiss", "", RULE, `${E}[39m❯ `, RULE);
  assert.equal(inputBox(keysLast).found, true);
});

test("a dim placeholder counts as empty", () => {
  assert.equal(inputBox(placeholder).empty, true);
  assert.equal(inputBox(placeholder).found, true);
});

test("typed text (one or more lines) is not empty", () => {
  const b = inputBox(typed);
  assert.equal(b.found, true);
  assert.equal(b.empty, false);
  assert.equal(b.text, "hello world\nsecond line");
});

test("dialogs and permission prompts are never an input box", () => {
  assert.equal(inputBox(dialog).found, false);
  assert.equal(inputBox(permission).found, false);
  assert.equal(inputBox("").found, false);
  assert.equal(inputBox(null).found, false);
});

test("a box far above the bottom (old echo, something else below) is not the live box", () => {
  const lots = Array.from({ length: 20 }, (_, i) => "line " + i);
  assert.equal(inputBox(screen(RULE, "❯ ", RULE, ...lots)).found, false);
});

test("colour codes with a 2 inside them are not mistaken for dim", () => {
  assert.equal(inputBox(screen(RULE, `${E}[38;2;2;2;2m❯ x${E}[0m`, RULE, "footer")).empty, false);
  assert.equal(inputBox(screen(RULE, `❯ ${E}[38;5;2mhi`, RULE)).empty, false);
});

test("mode from the footer", () => {
  assert.equal(modeFromScreen(idleLane), "auto");
  assert.equal(modeFromScreen(typed), "plan");
  assert.equal(modeFromScreen(screen(RULE, "❯ ", RULE, "  ⏵⏵ accept edits on (shift+tab to cycle)")), "acceptEdits");
  assert.equal(modeFromScreen(screen(RULE, "❯ ", RULE, "  ⏸ manual mode on")), "default");
  assert.equal(modeFromScreen(screen(RULE, "❯ ", RULE)), null);
});

test("multi-line text becomes literal chunks joined by Ctrl+J, never Enter", () => {
  assert.deepEqual(keystrokesFor("a\n\nb"), [{ literal: "a" }, { key: "C-j" }, { key: "C-j" }, { literal: "b" }]);
  assert.deepEqual(keystrokesFor("one"), [{ literal: "one" }]);
  assert.ok(!keystrokesFor("x\r\ny").some((s) => s.key === "Enter"));
});


// The 2026-11-05 7:56 PM CST shape (Researcher, 80x24, mid-turn; text invented): a Run card's output, 8 rows of box,
// shown as its last 7 with ❯ moved onto the first row still on screen, the first row ("Output of … (in") off the top.
const scrolled = screen(
  "✻ Waiting for 2 background agents to finish", "",
  `${"─".repeat(60)} Researcher ─`,
  `${E}[39m❯ /Users/j/Developer/Work/Acme Maintenance V2; Done; last 150`,
  "  lines at most):", "", "  ```", '  $ node "/Users/j/Developer/Control', '  Room/scripts/make-signing-cert.mjs"', "",
  `${E}[38;5;244m${RULE}`, "  Opus 5.5 · 16% context", "  ⏵⏵ auto mode on (shift+tab to cycle) · ⧉ Phone.dc");
const sent = 'Output of the command you gave me to run (in /Users/j/Developer/Work/Acme Maintenance V2; Done; last 150 lines at most):\n\n```\n$ node "/Users/j/Developer/Control Room/scripts/make-signing-cert.mjs"\n';

test("a box at its height cap shows only its last rows: rows counts them, boxCap is Claude Code's cap", () => {
  const b = inputBox(scrolled);
  assert.equal(b.found, true);
  assert.equal(b.rows, 7);
  assert.equal(boxCap(24), 7);
  assert.equal(boxCap(29), 9);
  assert.equal(boxCap(12), 3);
  assert.equal(boxCap(""), null);
  assert.equal(boxCap(NaN), null);
});

test("ourPart: the scrolled box is the end of what we typed; it was refused as other text before (the cause)", () => {
  const b = inputBox(scrolled);
  // the old check: exactly what we typed, or a prefix of it: the scrolled box is neither
  const want = sent.replace(/\s+/g, "");
  assert.ok(!want.startsWith(b.typed) && want !== b.typed);
  assert.equal(ourPart(b.typed, sent, false), null, "not scrolled: the start is missing, so it is not ours");
  assert.ok(mayScroll(b, boxCap(24)));
  assert.deepEqual(ourPart(b.typed, sent, true), { m: want.length, k: sent.length }, "scrolled: all of it is there");
  assert.ok(!mayScroll(b, boxCap(40)), "a box under its cap is not scrolled");
  // cap unknown: a box of 3+ rows no shorter than it has been this send
  assert.ok(mayScroll(b, null, 7) && !mayScroll(b, null, 8));
  assert.ok(!mayScroll({ found: true, rows: 2 }, null, 0));
});

test("ourPart: exact, prefix (screen still drawing), other text, and k through the blank space after", () => {
  assert.deepEqual(ourPart("abcd", "ab cd", false), { m: 4, k: 5 });
  assert.deepEqual(ourPart("ab", "ab cd", false), { m: 2, k: 3 });
  assert.deepEqual(ourPart("abcd", "ab cd\n\n", false), { m: 4, k: 7 });
  assert.deepEqual(ourPart("", "  ab", false), { m: 0, k: 2 });
  assert.equal(ourPart("abX", "ab cd", false), null);
  assert.equal(ourPart("cd", "ab cd", false), null);
  assert.deepEqual(ourPart("cd", "ab cd", true), { m: 4, k: 5 });
  assert.equal(ourPart("zz", "ab cd", true), null);
  assert.deepEqual(ourPart("aa", "aaaa", true, 3), { m: 3, k: 3 }, "never past upTo");
  // A scrolled box showing only blank rows (his 11:06 AM CST paste to F): ours when our text ends in that many blank lines.
  const blanks = "x".repeat(22) + "\n".repeat(7);
  assert.deepEqual(ourPart("", blanks, true, Infinity, 7), { m: 22, k: blanks.length });
  assert.deepEqual(ourPart("", blanks, false, Infinity, 7), { m: 0, k: 0 }, "not scrolled: an empty box is only the start");
  assert.deepEqual(ourPart("", "x".repeat(22) + "\n\n", true, Infinity, 7), { m: 0, k: 0 }, "too few blank lines: the screen lags");
});

test("dropInvisible strips direction marks around a copied phone number, keeps emoji joiners", () => {
  assert.equal(dropInvisible("call \u202a(212) 555-0142\u202c now"), "call (212) 555-0142 now");
  assert.equal(dropInvisible("a\u200bb\ufeffc\u2066d\u2069"), "abcd");
  assert.equal(dropInvisible("\u{1F468}\u200d\u{1F469}"), "\u{1F468}\u200d\u{1F469}");
  assert.equal(dropInvisible(null), "");
});

// Measured 2026-12-19, Claude Code 2.1.352 on a scratch 80×24 pane: typed "cafe" + U+0301, the box drew "café" (U+00E9).
// Mixed Cyrillic, Devanagari, Hebrew, Arabic and Thai marks drew as typed.
test("dropInvisible composes accent marks the way Claude Code's box draws them", () => {
  const typed = "Sпoнсоpеd पृथ्वी שָׁלוֹם مَرْحَبًا สวัสดี cafe\u0301 na\u0303o";
  const drawn = "Sпoнсоpеdपृथ्वीשָׁלוֹםمَرْحَبًاสวัสดีcaf\u00e9n\u00e3o";
  assert.equal(dropInvisible(typed).replace(/\s+/g, ""), drawn);
  assert.deepEqual(ourPart(drawn, dropInvisible(typed), false), { m: drawn.length, k: dropInvisible(typed).length });
});

// Measured 2026-12-08, Claude Code 2.1.337 on a scratch 80×24 pane: past its cap the box's top rule reads "↑ N more" and
// no row has the ❯. Read as no box, every long send stopped as "a prompt opened".
test("a 2.1.337 box scrolled past its cap (↑ N more, no ❯) is found, scrolled, and its rows counted", () => {
  const arrowBox = screen("                                                         ctrl+g to edit in Vim",
    `─── ↑ 1 more ${"─".repeat(67)}`,
    "  musically and patiently into a small pane, wrapping over several rows so the",
    "  box grows to its cap and starts to scroll. This is a long paragraph written",
    "  to test how the composer types", "", "", RULE, "  Opus 5.5", "  ⏵⏵ auto mode on (shift+tab to cycle)");
  const b = inputBox(arrowBox);
  assert.equal(b.found, true);
  assert.equal(b.scrolled, true);
  assert.equal(b.rows, 5);
  assert.equal(b.typed, "musicallyandpatientlyintoasmallpane,wrappingoverseveralrowssotheboxgrowstoitscapandstartstoscroll.Thisisalongparagraphwrittentotesthowthecomposertypes");
  assert.ok(mayScroll(b, null), "scrolled whatever the cap");
  assert.ok(ourPart(b.typed, "A long paragraph typed musically and patiently into a small pane, wrapping over several rows so the box grows to its cap and starts to scroll. This is a long paragraph written to test how the composer types", true));
  // an old transcript ❯ above does not win over the scrolled box below it
  const withHistory = arrowBox.replace("ctrl+g", "❯ an earlier message\n ctrl+g");
  assert.equal(inputBox(withHistory).typed, b.typed);
  // the ❯ row under a scrolled rule (cursor moved up) is still the box
  assert.equal(inputBox(screen(`─── ↑ 2 more ${"─".repeat(60)}`, `${E}[39m❯ hello`, RULE, "  footer")).typed, "hello");
});

// H's pane 2026-12-09 10:23 AM CST: a pasted capture carried a "  ❯ /rename …" line. Typed text, not the box's ❯: the box
// must still be found (scrolled or not), or every send of it stops as "a prompt".
test("a typed line starting with ❯ is the box's text, not its prompt marker", () => {
  const scrolled = screen("some reply text",
    `─── ↑ 14 more ${"─".repeat(66)}`,
    "  The hand capture, taken before the dialog was touched:", "",
    "  ❯ /rename Lucy Baptist Website", RULE, "  Opus 5.5 · 27% context", "  ⏵⏵ auto mode on (shift+tab to cycle)");
  const b = inputBox(scrolled);
  assert.equal(b.found, true);
  assert.equal(b.scrolled, true);
  assert.equal(b.typed, "Thehandcapture,takenbeforethedialogwastouched:❯/renameLucyBaptistWebsite");
  const plainBox = screen("", RULE, `${E}[39m❯ look at this:`, "  ❯ /rename X", RULE, "  footer");
  assert.equal(inputBox(plainBox).typed, "lookatthis:❯/renameX");
  // a pasted dialog (indented rule, tabs, "❯ 1." option) inside a scrolled box is still the box's text
  const pasted = inputBox(screen(`─── ↑ 9 more ${"─".repeat(60)}`, "  " + "─".repeat(76), "    Ask  Color   Size   Submit", "",
    "    Which color?", "    ❯ 1. Blue", RULE, "  footer"));
  assert.equal(pasted.found, true);
  assert.ok(pasted.typed.endsWith("Whichcolor?❯1.Blue"));
  // a ❯ row with no rule above it and a full rule further up (a dialog's option) is still no box
  assert.equal(inputBox(screen(RULE, " Bash command", "  ls", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", " Esc to cancel")).found, false);
});

test("an indented rule typed into the box is text, not the box's bottom", () => {
  const b = inputBox(screen(`─── ↑ 24 more ${"─".repeat(40)} H ─`, "    any simple content.", "    ⎿  3 skills available", "",
    "  ──────────────────", "  /exit", RULE, "  Opus 5.5 · 44% context", "  ⏵⏵ auto mode on (shift+tab to cycle)"));
  assert.equal(b.found, true);
  assert.equal(b.rows, 5);
  assert.ok(b.typed.endsWith("──────────────────/exit"));
});

// Claude Code 2.1.337 adds "[Image #1]" at the box's start once an image path is typed (scratch pane, 2026-12-08): not ours,
// so left out of typed, but a box holding only the chip is not empty.
test("inputBox leaves Claude Code's image chips out of typed", () => {
  const withPath = screen("", RULE, `${E}[39m❯ [Image #1] Testing`, "  /tmp/x.png", RULE, "  ⏵⏵ auto mode on (shift+tab to cycle)");
  const b = inputBox(withPath);
  assert.equal(b.typed, "Testing/tmp/x.png");
  assert.equal(b.empty, false);
  assert.equal(b.chips, true);
  const only = inputBox(screen("", RULE, `${E}[39m❯ [Image #2]`, RULE, "  ⏵⏵ auto mode on (shift+tab to cycle)"));
  assert.equal(only.typed, "");
  assert.equal(only.empty, false);
  assert.ok(ourPart(b.typed, "Testing\n\n/tmp/x.png", false));
});

test("#4 (watchdog twin): a colour code after the ❯ is not part of the text", () => {
  assert.equal(inputBox(screen(RULE, `${E}[39m❯ ${E}[39mhalf-typed line`, RULE, "  ⏵⏵ auto mode on")).text, "half-typed line");
});

test("text we typed is our box whatever it quotes: a pasted dialog under the box's rules reads as ours (tailOurs)", () => {
  const typed = "Look at this:\n  Do you want to proceed?\n  ❯ 1. Yes\n    2. No\n/exit";
  // A scrolled box drawn with no ❯ and no count: inputBox finds no box, the quoted "❯ 1. Yes" looks like a dialog.
  const s = screen("history", RULE, "    Do you want to proceed?", "    ❯ 1. Yes", "      2. No", "  /exit", RULE, "  ⏵⏵ auto mode on");
  assert.equal(inputBox(s).found, false);
  assert.deepEqual(tailOurs(s, typed), { rows: 4, m: "Doyouwanttoproceed?❯1.Yes2.No/exit".length });
  // A real dialog draws no bottom rule under its rows: never ours, even when our text ends with its words.
  const dialog = screen(RULE, " Do you want to proceed?", " ❯ 1. Yes", "   2. No");
  assert.equal(tailOurs(dialog, "Do you want to proceed?\n❯ 1. Yes\n2. No"), null);
  // Other text at the end, a short match, or nothing typed: not ours.
  assert.equal(tailOurs(s, typed + " more"), null);
  assert.equal(tailOurs(screen(RULE, "  /exit", RULE, "  ⏵⏵ auto mode on"), "a long message that ends in /exit"), null);
  assert.equal(tailOurs(s, ""), null);
});

test("a menu under the box is not the box; pieces never end inside a word that opens one", () => {
  const P = require("../src/lib/prompt"), R = "─".repeat(60);
  const at = (typed, ...menu) => [R, "❯ " + typed, R, ...menu].join("\n");
  const b = P.inputBox(at("/compact", "  ❯ /compact        Free up context", "    /autocompact    Set how full"));
  assert.deepEqual([b.found, b.typed, b.rows], [true, "/compact", 1]);
  assert.equal(P.inputBox(at("hey @a", '  ❯ @"A: Data Ingest"   message session')).typed, "hey@a");
  assert.equal(P.tailOurs([R, "! echo hi", R, "  ! for shell mode"].join("\n"), "!echo hi"), null);
  assert.equal(P.menuPick(at("hi", "  ⏵⏵ auto mode on")), null);
  const line = "please look at the house on the corner /compact and @someone there, then the rest of it all";
  const got = P.piecesOf(line, 40);
  assert.equal(got.join(""), line);
  assert.ok(got.every((x) => x.length <= 40 && !/\s[@/:]\S*$/.test(x)), JSON.stringify(got));
});
