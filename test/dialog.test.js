"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { parseDialog, fingerprint, askFromInput, planAnswers, planRefusal, reviewMatches, cardFor, cardNote, screenShows, permissionView, promptWatch, phantomHold, phantomHead, cantReadEntry, PHANTOM_MS, stampBlock, blockSeconds } = require("../src/lib/dialog");
const { Answerer, CHANGED, MISSED } = require("../src/main/answerer");
const { fromAppWindow } = require("../src/main/guard");

// Real Claude Code 2.1.285 screens from a throwaway session (`tmux capture-pane -p`), test content only.
const fx = (name) => fs.readFileSync(path.join(__dirname, "fixtures", name + ".txt"), "utf8");
const RULE = "─".repeat(120);
const IDLE = ["⏺ Done.", "", RULE, "❯ ", RULE, "  ⏸ manual mode on · ? for shortcuts", ""].join("\n");

const FRUIT = askFromInput({ questions: [{ question: "Which fruit for the test?", header: "Fruit", multiSelect: false,
  options: [{ label: "Apple", description: "A red fruit" }, { label: "Banana", description: "A yellow fruit" }, { label: "Cherry", description: "A small fruit" }] }] });
const COLORS = askFromInput({ questions: [{ question: "Which colors for the test?", header: "Colors", multiSelect: true,
  options: [{ label: "Red", description: "Warm color" }, { label: "Green", description: "Plant color" }, { label: "Blue", description: "Sky color" }] }] });
const TWO = askFromInput({ questions: [
  { question: "Which fruit for the test?", header: "Fruit", options: [{ label: "Apple", description: "A red fruit" }, { label: "Banana", description: "A yellow fruit" }] },
  { question: "Which size for the test?", header: "Size", options: [{ label: "Small", description: "A little one" }, { label: "Large", description: "A big one" }] }] });

// ---------- parser ----------

test("permission dialog: title, body, question and numbered options; footer is not an option", () => {
  const d = parseDialog(fx("permission-bash"));
  assert.equal(d.kind, "permission");
  assert.equal(d.title, "Bash command");
  assert.deepEqual(d.body, ["echo crtest-hello > crtest-out.txt", "Create file with test output"]);
  assert.equal(d.prompt, "Do you want to proceed?");
  assert.deepEqual(d.options.map((o) => o.n + ". " + o.label), ["1. Yes",
    "2. Yes, and always allow access to /private/tmp/claude-501/crtest-scratch from this project", "3. No"]);
  const w = parseDialog(fx("permission-write"));
  assert.equal(w.title, "Create file");
  assert.equal(w.prompt, "Do you want to create notes.txt?");
  assert.equal(w.options.length, 3);
});

test("question dialogs: single, multiSelect (ticks), tabs, typed own answer, review", () => {
  const s = parseDialog(fx("question-single"));
  assert.equal(s.kind, "question"); assert.equal(s.tabs, null); assert.equal(s.multi, false);
  assert.equal(s.question, "Which fruit for the test?");
  assert.deepEqual(s.options.map((o) => [o.label, o.description]), [["Apple", "A red fruit"], ["Banana", "A yellow fruit"], ["Cherry", "A small fruit"], ["Type something.", ""]]);
  const m = parseDialog(fx("question-multi-checked"));
  assert.equal(m.multi, true);
  assert.deepEqual(m.options.slice(0, 3).map((o) => o.checked), [true, false, true]);
  assert.deepEqual(parseDialog(fx("question-two-q1")).tabs, ["☐ Fruit", "☐ Size", "✔ Submit"]);
  assert.equal(parseDialog(fx("question-other-typed")).options[3].label, "Mango please");
  const r = parseDialog(fx("question-two-review"));
  assert.equal(r.kind, "review");
  assert.deepEqual(r.answers, [{ question: "Which fruit for the test?", answer: "Banana" }, { question: "Which size for the test?", answer: "Small" }]);
  assert.deepEqual(r.options.map((o) => o.label), ["Submit answers", "Cancel"]);
});

test("no dialog at the input box; an unreadable dialog is 'unknown'; numbered history lines are ignored", () => {
  assert.equal(parseDialog(IDLE), null);
  const odd = [RULE, " Accessing workspace:", "", " No, exit", "   Yes, I trust this folder", "", " Enter to confirm · Esc to cancel"].join("\n");
  assert.equal(parseDialog(odd).kind, "unknown", "no numbers and no ❯");
  const history = ["⏺ Plan:", "  1. drop the table", "  2. recreate it", ""].join("\n");
  const d = parseDialog(history + fx("permission-bash"));
  assert.equal(d.title, "Bash command");
  assert.equal(d.options.length, 3);
});

test("a --remote-control session: its named rule under the dialog is not the footer; the auto-block warning becomes blockIn", () => {
  // Lane E, 2026-11-12: read as "unknown" ("Answer it in the terminal") until the named rule was dropped.
  const d = parseDialog(fx("permission-bash-remote"));
  assert.equal(d.kind, "permission");
  assert.equal(d.title, "Bash command");
  assert.equal(d.prompt, "Do you want to proceed?");
  assert.deepEqual(d.options.map((o) => o.label), ["Yes", "No"]);
  assert.ok(!d.body.some((l) => /automatically block|unattended session/.test(l)));
  assert.ok(d.body.some((l) => /Dangerous rm operation/.test(l)));
  assert.equal(d.blockIn, 29);
  const c = cardFor(d);
  assert.equal(c.answerable, true);
  assert.equal(c.blockIn, 29);
  // The countdown ticking does not change the fingerprint his click is checked against.
  const later = parseDialog(fx("permission-bash-remote").replace("in 0:29,", "in 0:12,"));
  assert.equal(later.blockIn, 12);
  assert.equal(fingerprint(later), fingerprint(d));
});

test("blockSeconds reads both wordings; anything else is null", () => {
  const s = (t) => blockSeconds(`⚠ Claude Code will automatically block this request in ${t}, to avoid holding up an unattended session`);
  assert.equal(s("0:29"), 29);
  assert.equal(s("1:05"), 65);
  assert.equal(s("about 2 minutes"), 120);
  assert.equal(s("about 1 minute"), 60);
  assert.equal(s("about 45 seconds"), 45);
  assert.equal(s("a while"), null);
});

test("stampBlock: seconds become a deadline, kept steady across reads so the card does not change every second", () => {
  const card = { kind: "permission", fp: "P1", blockIn: 29 };
  const first = stampBlock(card, null, 1000);
  assert.equal(first.blockAt, 30000);
  assert.ok(!("blockIn" in first));
  assert.equal(stampBlock({ ...card, blockIn: 28 }, first, 2400).blockAt, 30000); // same deadline, a read later
  assert.equal(stampBlock({ ...card, blockIn: 28 }, first, 9000).blockAt, 37000); // reset (a new prompt's timer)
  assert.equal(stampBlock({ ...card, fp: "P2", blockIn: 28 }, first, 2400).blockAt, 30400); // another prompt
  const plain = { kind: "permission", fp: "P1" };
  assert.equal(stampBlock(plain, first, 2400), plain);
  assert.equal(stampBlock(null, first, 2400), null);
});

test("a cut permission with \"↑ N more lines\" under its options still becomes a card", () => {
  // Lane A, 2026-12-09 9:30 AM CST: an 80x24 pane, a heredoc whose top scrolled off, the dangerous-removal warning,
  // the auto-block timer, and the new footer tail "ctrl+x r to report unwanted prompt". It read as unknown.
  const d = parseDialog(fx("permission-bash-more-lines"));
  assert.equal(d.kind, "permission");
  assert.equal(d.cut, true);
  assert.equal(d.prompt, "Do you want to proceed?");
  assert.deepEqual(d.options, [{ n: 1, label: "Yes" }, { n: 2, label: "No" }]);
  assert.equal(cardFor(d).answerable, true);
  const v = permissionView(d);
  assert.ok(v.code.some((l) => /scripts\/_a-probe-ar\.ts/.test(l)));
  // Claude Code's warning box is the card's warning line: the whole sentence, never a line of the command, and never
  // its first row alone as the description (a report of 2026-12-14: "…the way the shell will, so it").
  assert.match(v.warn, /^Claude Code can't be sure .* so it can't rule out a dangerous removal\. .* what it does\.$/, "the warning reaches the card whole");
  assert.ok(!v.code.some((l) => /dangerous removal|can't be sure/.test(l)), "the warning is not in the command");
  assert.equal(v.desc, "", "a cut warning row is not the description");
  // Options hidden BELOW the fold are never guessed at.
  const down = fx("permission-bash-more-lines").replace("↑ 28 more lines", "↓ 2 more lines");
  assert.equal(parseDialog(down).kind, "unknown");
});

test("2.1.341's lowercase footers: a question and a headed permission scrolled by one line still become cards", () => {
  // Field report 2026-12-10 (pane 80x24, Claude Code 2.1.341): the dialog's top rule scrolled off (" ↑ 1 more line" under
  // the options) and the footer read "esc to cancel", which the cut-off-top check wanted capitalised. Both read unknown.
  const q = parseDialog(fx("question-ask-multi-more-lines"));
  assert.equal(q.kind, "question"); assert.equal(q.layout, "ask"); assert.equal(q.multi, true);
  assert.match(q.question, /^Which start-up trims .* duplicate CLAUDE\.md\.$/);
  assert.deepEqual(q.options.map((o) => o.label), ["1 Split plan doc", "2 Shrink read-first table", "3 Move 2 long paragraphs", "4 Delete 3 dup memories", "Type something else"]);
  const ask = askFromInput({ questions: [{ question: q.question, header: "Trims", multiSelect: true,
    options: q.options.slice(0, 4).map((o) => ({ label: o.label, description: o.description })) }] });
  assert.equal(cardFor(q, { questions: ask }).answerable, true);
  const onRow = fx("question-ask-multi-more-lines").replace("  ❯ 1. [ ]", "    1. [ ]").replace("       Submit", "  ❯    Submit");
  assert.equal(parseDialog(onRow).onSubmit, true);
  // The second screen's command was not kept (one stand-in line); everything else is as captured.
  const p = parseDialog(fx("permission-bash-headed-more-lines"));
  assert.equal(p.kind, "permission"); assert.equal(p.title, "Bash command"); assert.equal(p.cut, undefined);
  assert.equal(p.blockIn, 120);
  assert.deepEqual(p.options, [{ n: 1, label: "Yes" }, { n: 2, label: "No" }]);
  assert.equal(cardFor(p).answerable, true);
  // Rows hidden BELOW the fold are never guessed at, in either kind.
  for (const name of ["question-ask-multi-more-lines", "permission-bash-headed-more-lines"])
    assert.equal(parseDialog(fx(name).replace("↑ 1 more line", "↓ 1 more line")).kind, "unknown");
});

test("a permission taller than the pane: top rule cut off, wrapped option, auto-mode option, Tab to amend", () => {
  // Lane A, 2026-11-05: a 24-row pane, Claude Code in the alternate screen; the command's arguments redacted.
  const d = parseDialog(fx("permission-bash-clipped"));
  assert.equal(d.kind, "permission");
  assert.equal(d.title, "Bash command");
  assert.equal(d.prompt, "Do you want to proceed?");
  assert.ok(d.body.some((l) => /│ Q="Example Co"/.test(l)) && d.body.includes("This command requires approval"));
  assert.deepEqual(d.options.map((o) => o.n), [1, 2, 3, 4]);
  assert.match(d.options[1].label, /^Yes, and don’t ask again for: Q="Example Co" .* --mode test --check-twice 2>&1 \| tail -n "@" \| head -40$/);
  assert.equal(d.options[2].label, "Yes, and switch to auto mode · auto mode handles these prompts for you");
  assert.equal(d.options[3].label, "No");
  assert.equal(cardFor(d).answerable, true);
  const v = permissionView(d);
  assert.equal(v.verb, "run a command");
  assert.equal(v.desc, "Run the redacted example script and check its total");
  assert.equal(v.code.length, 5); assert.match(v.code[0], /^Q="Example Co"/);
  assert.deepEqual(v.choices.map((c) => [c.n, c.role, c.text]), [[1, "allow", "Allow"], [2, "always", "Allow and stop asking"],
    [3, "more", "Switch to auto mode"], [4, "deny", "Deny"]]);
  assert.equal(v.choices[1].full, d.options[1].label, "the whole label stays on the button's tooltip");
});

test("header and the command's start cut off too: read from the bottom, flagged cut, title = the description", () => {
  // Lane A, 2026-11-05 3:28 PM CST; arguments redacted.
  const d = parseDialog(fx("permission-bash-cut"));
  assert.equal(d.kind, "permission"); assert.equal(d.cut, true);
  assert.equal(d.title, "Retry the example run with the pop-up cleared");
  assert.equal(d.prompt, "Do you want to proceed?");
  assert.deepEqual(d.options.map((o) => o.n + ". " + o.label), ["1. Yes", "2. Yes, and switch to auto mode · auto mode handles these prompts for you", "3. No"]);
  const c = cardFor(d);
  assert.equal(c.answerable, true); assert.equal(c.cut, true);
  assert.equal(c.view.verb, "run a command"); assert.equal(c.view.desc, d.title); assert.equal(c.view.cut, true);
  assert.match(c.view.code[c.view.code.length - 1], /^head -40$/, "the visible tail of the command");
  assert.notEqual(fingerprint(d), fingerprint({ ...d, cut: false }));
  // Only options that are themselves cut, or no "Do you want …?" above them, stay unreadable.
  const lines = fx("permission-bash-cut").split("\n");
  const noFooter = lines.slice(0, lines.indexOf(" Esc to cancel · Tab to amend")).join("\n");
  assert.notEqual(parseDialog(noFooter)?.kind, "permission");
  const optsCut = lines.slice(lines.findIndex((l) => /2\. Yes/.test(l))).join("\n");
  assert.equal(parseDialog(optsCut).kind, "unknown");
  const noAsk = lines.filter((l) => !/Do you want/.test(l)).join("\n");
  assert.equal(parseDialog(noAsk).kind, "unknown");
});

test("permission view: the older Bash screen and a Create file screen", () => {
  const b = permissionView(parseDialog(fx("permission-bash")));
  assert.deepEqual([b.verb, b.desc, b.code], ["run a command", "Create file with test output", ["echo crtest-hello > crtest-out.txt"]]);
  const w = permissionView(parseDialog(fx("permission-write")));
  assert.deepEqual([w.verb, w.code], ["create notes.txt", ["1 hello from crtest"]]);
  assert.deepEqual(w.choices.map((c) => c.role), ["allow", "always", "deny"]);
});

test("2.1.322 screens: one-line tip, the description above the fenced command, short and boxed", () => {
  // H's scratch pane 2026-12-07: the one-line tip once swallowed the whole body, so the card showed no description.
  const s = permissionView(parseDialog(fx("permission-bash-2322")));
  assert.deepEqual([s.verb, s.desc, s.code], ["run a command", "Write a greeting to a test file", ["echo crtest-hello > crtest-out.txt"]]);
  assert.deepEqual(s.choices.map((c) => c.role), ["allow", "always", "more", "deny"]);
  const b = permissionView(parseDialog(fx("permission-bash-2322-boxed")));
  assert.equal(b.desc, "Make two files and list them");
  assert.equal(b.code.length, 2); assert.match(b.code[0], /^printf "a\\n" > crtest-a\.txt/); assert.match(b.code[1], /^\\\$9\}"/);
  assert.ok(b.code.every((l) => !/requires approval|Tip:|╌/.test(l)));
  assert.equal(b.choices[1].scope, 'awk "{print \\$5, \\$9}"');
});

test("a heredoc command reads as a card: blank lines and the Python's own indentation are kept", () => {
  const v = permissionView(parseDialog(fx("permission-bash-heredoc")));
  assert.equal(v.desc, "Run the Python loop that prints JSON rows from build/s342");
  assert.deepEqual(v.code.slice(0, 7), ["cd build/s342 && python3 - <<'E'", "import json", "rows = [1, 2, 3]", "", "for r in rows:", "    print(json.dumps({'r': r}))", "E"]);
  const n = parseDialog(fx("permission-bash-heredoc-nasty"));
  assert.equal(n.kind, "permission"); assert.equal(n.options.length, 4);
  assert.ok(permissionView(n).code.includes("1. not code"), "digit-dot lines inside the command are command, not options");
});

test("text drawn under the footer: the Bash dialog above it still reads (his 12-08 report); other shapes stay unknown", () => {
  const d = parseDialog(fx("permission-bash-heredoc-under"));
  assert.equal(d.kind, "permission"); assert.equal(d.title, "Bash command");
  assert.deepEqual(d.options.map((o) => o.n), [1, 2, 3]);
  const v = permissionView(d);
  assert.equal(v.code[0], "cd build/s342 && python3 - <<'E'"); assert.ok(v.code.includes("    print(json.dumps({'r': r}))"));
  assert.ok(!v.code.some((l) => /queued/.test(l)));
  const base = fx("permission-bash-heredoc-under");
  assert.equal(parseDialog(base.replace(" Bash command\n", " Some other tool\n")).kind, "unknown", "only a Bash header");
  assert.equal(parseDialog(base.replace(" Esc to cancel · Tab to amend", " Something else")).kind, "unknown", "the footer must follow the options");
  assert.equal(parseDialog(base.replace("   2. Yes, and switch", "   5. Yes, and switch")).kind, "unknown", "options run 1, 2, …");
});

test("the auto-mode tip under the header is left out; a broad stop-asking rule shows its scope", () => {
  const d = parseDialog(fx("permission-bash-tip"));
  assert.equal(d.kind, "permission"); assert.equal(d.title, "Bash command"); assert.ok(!d.cut);
  const v = permissionView(d);
  assert.equal(v.desc, "Run the redacted example step");
  assert.ok(v.code.every((l) => !/Tip:|below/.test(l)) && v.code.length === 2);
  assert.deepEqual(v.choices.map((c) => [c.role, c.text, c.scope]), [["allow", "Allow", ""], ["always", "Allow and stop asking", "node *"],
    ["more", "Switch to auto mode", ""], ["deny", "Deny", ""]]);
  assert.equal(permissionView(parseDialog(fx("permission-bash"))).choices[1].scope, "/private/tmp/claude-501/crtest-scratch");
  assert.equal(permissionView(parseDialog(fx("permission-write"))).choices[1].scope, "file edits, this session");
});

test("needs-you is cleared once the input box has shown for a second, never sooner, never with a prompt up", () => {
  const needsAt = 0;
  let w = promptWatch(null, { needsAt, box: true, now: 5000 });
  assert.deepEqual(w, { since: 5000, clear: false });
  assert.equal(promptWatch(w.since, { needsAt, box: true, now: 5600 }).clear, false);
  assert.equal(promptWatch(w.since, { needsAt, box: true, now: 6000 }).clear, true);
  assert.deepEqual(promptWatch(w.since, { needsAt, box: false, now: 5600 }), { since: null, clear: false }, "a prompt (or an unreadable screen) resets it");
  // A question's dialog draws just after its PreToolUse: a box seen in needs-you's first 2.5 s does not clear it yet.
  w = promptWatch(null, { needsAt: 10000, box: true, now: 10100 });
  assert.equal(promptWatch(w.since, { needsAt: 10000, box: true, now: 11200 }).clear, false);
  assert.equal(promptWatch(w.since, { needsAt: 10000, box: true, now: 12500 }).clear, true);
});

// ---------- fingerprint ----------

test("fingerprint: same when only the cursor moves, different when the command differs", () => {
  const screen = fx("permission-bash");
  const moved = screen.replace(" ❯ 1. Yes", "   1. Yes").replace("   3. No", " ❯ 3. No");
  assert.equal(fingerprint(parseDialog(moved)), fingerprint(parseDialog(screen)));
  const other = screen.replace(/echo crtest-hello > crtest-out.txt\n(\s+Create)/, "rm -rf crtest-out.txt\n$1");
  assert.notEqual(fingerprint(parseDialog(other)), fingerprint(parseDialog(screen)));
  assert.notEqual(fingerprint(parseDialog(fx("question-multi"))), fingerprint(parseDialog(fx("question-multi-checked"))));
});

// ---------- key plans ----------

test("plans: a digit per pick; own text = digit, text, Enter; multiSelect ends with Right and a review", () => {
  const one = planAnswers(FRUIT, [{ pick: [2] }]);
  assert.deepEqual(one.steps[0].keys, [{ literal: "3" }]); assert.equal(one.review, false);
  const own = planAnswers(FRUIT, [{ other: "  2 kiwis,\n sliced " }]);
  assert.deepEqual(own.steps[0].keys, [{ literal: "4" }, { literal: "2 kiwis, sliced" }]);
  assert.equal(own.steps[0].then, "Enter"); assert.deepEqual(own.steps[0].confirm, { n: 4, text: "2 kiwis, sliced" });
  const multi = planAnswers(COLORS, [{ pick: [2, 0] }]);
  assert.deepEqual(multi.steps[0].keys, [{ literal: "1" }, { literal: "3" }]);
  assert.equal(multi.steps[0].then, "Right"); assert.equal(multi.steps[0].answer, "Red, Blue"); assert.equal(multi.review, true);
  assert.equal(planAnswers(TWO, [{ pick: [1] }, { pick: [0] }]).review, true);
});

test("plans refuse answers that do not fit", () => {
  for (const bad of [[], [{}], [{ pick: [] }], [{ pick: [3] }], [{ pick: [0, 1] }], [{ pick: [-1] }], [{ pick: ["1"] }], [{ other: "   " }], [{ pick: [0] }, { pick: [0] }]]) {
    assert.equal(planAnswers(FRUIT, bad), null, JSON.stringify(bad));
  }
  assert.equal(planAnswers(COLORS, [{ other: "Purple" }]), null);
  assert.equal(planAnswers(COLORS, [{ pick: [0, 0] }]), null);
  assert.equal(planAnswers(TWO, [{ pick: [0] }]), null);
  assert.equal(planAnswers(null, [{ pick: [0] }]), null);
});

test("a menu with no numbers (Claude wants to use your browser): title, body, options with hints, where ❯ is", () => {
  const d = parseDialog(fx("menu-chrome"));
  assert.equal(d.kind, "menu");
  assert.equal(d.title, "Claude wants to use your browser");
  assert.match(d.body.join(" "), /^This task could use your Chrome browser\..*session\.$/);
  assert.deepEqual(d.options, [{ label: "Install extension", hint: "Opens the install page in Chrome" },
    { label: "Not now", hint: "Continue without browser tools" }, { label: "Don't ask again", hint: "Revisit anytime with /chrome" }]);
  assert.equal(d.cursor, 1);
  const c = cardFor(d);
  assert.equal(c.kind, "menu"); assert.equal(c.answerable, true); assert.equal(c.fp, fingerprint(d));
  const moved = fx("menu-chrome").replace("    Install extension", "  ❯ Install extension").replace("  ❯ Not now", "    Not now");
  assert.equal(parseDialog(moved).cursor, 0);
  assert.equal(fingerprint(parseDialog(moved)), fingerprint(d), "the cursor is not part of what is asked");
  const trust = [RULE, " Accessing workspace:", "", " ❯ No, exit", "   Yes, I trust this folder", "", " Enter to confirm · Esc to cancel"].join("\n");
  assert.deepEqual(parseDialog(trust).options.map((o) => o.label), ["No, exit", "Yes, I trust this folder"], "the footer is not an option");
});

test("a one-row menu (an MCP server's input request): ❯ Accept    Decline, the cursor on either", async () => {
  const d = parseDialog(fx("menu-row-mcp"));
  assert.equal(d.kind, "menu");
  assert.equal(d.title, "MCP server “claude.ai Supabase” requests your input");
  assert.match(d.body.join(" "), /^Preview branch: .*exemptions\.$/);
  assert.deepEqual(d.options, [{ label: "Accept", hint: "" }, { label: "Decline", hint: "" }]);
  assert.equal(d.cursor, 0);
  const on2 = fx("menu-row-mcp").replace("❯ Accept    Decline", "  Accept    ❯ Decline");
  assert.equal(parseDialog(on2).cursor, 1);
  assert.equal(fingerprint(parseDialog(on2)), fingerprint(d), "the cursor is not part of what is asked");
  assert.equal(cardFor(d).answerable, true);
  const s = scripted([fx("menu-row-mcp"), on2, IDLE]);
  await make(s).menu("F", fingerprint(d), 1);
  assert.deepEqual(s.keys, ["Down", "Enter"], "↓ to Decline, Enter once ❯ is on it");
  const stuck = scripted([fx("menu-row-mcp"), fx("menu-row-mcp")]);
  await assert.rejects(make(stuck).menu("F", fingerprint(d), 1), /did not move as expected/);
  assert.deepEqual(stuck.keys, ["Down"], "no Enter when ❯ did not land");
  const lone = fx("menu-row-mcp").replace("❯ Accept    Decline", "❯ Accept");
  assert.equal(parseDialog(lone).kind, "unknown", "one option on its row is no menu");
});

// ---------- answerer against scripted screens ----------

// Each capture returns the next screen in the list (the last one repeats); keys are recorded, never run.
function scripted(screens) {
  const s = { keys: [], captures: 0 };
  s.run = async (args) => {
    if (args[0] === "capture-pane") return screens[Math.min(s.captures++, screens.length - 1)];
    if (args[0] === "send-keys") s.keys.push(args.slice(args.includes("-l") ? 5 : 3).join(" "));
    return "";
  };
  return s;
}
const make = (s) => new Answerer({ run: s.run, session: "cc", sleep: async () => {} });
const fpOf = (name) => fingerprint(parseDialog(fx(name)));

test("menu: arrows to the pick, Enter only once ❯ sits on it; a changed screen gets no key", async () => {
  const at = (i) => { const labels = ["Install extension", "Not now", "Don't ask again"];
    let t = fx("menu-chrome").replace("  ❯ Not now", "    Not now"); return t.replace("    " + labels[i], "  ❯ " + labels[i]); };
  const fp = fpOf("menu-chrome");
  const up = scripted([at(1), at(0), IDLE]);
  assert.deepEqual(await make(up).menu("B", fp, 0), { moved: true, declined: false });
  assert.deepEqual(up.keys, ["Up", "Enter"]);
  const down = scripted([at(1), at(2), IDLE]);
  await make(down).menu("B", fp, 2);
  assert.deepEqual(down.keys, ["Down", "Enter"]);
  const here = scripted([at(1), at(1), IDLE]);
  await make(here).menu("B", fp, 1);
  assert.deepEqual(here.keys, ["Enter"]);
  const stuck = scripted([at(1), at(1)]);
  await assert.rejects(make(stuck).menu("B", fp, 0), /did not move as expected/);
  assert.deepEqual(stuck.keys, ["Up"], "no Enter when ❯ did not land");
  for (const [screens, i] of [[[IDLE], 0], [[fx("permission-bash")], 0], [[at(1)], 3]]) {
    const s = scripted(screens);
    await assert.rejects(make(s).menu("B", fp, i), { message: CHANGED });
    assert.deepEqual(s.keys, []);
  }
});

test("permission: the digit only when the same dialog is still showing", async () => {
  const ok = scripted([fx("permission-bash"), IDLE]);
  assert.deepEqual(await make(ok).permission("E", fpOf("permission-bash"), 1), { moved: true, declined: false });
  assert.deepEqual(ok.keys, ["1"]);
  const no = scripted([fx("permission-bash"), IDLE]);
  assert.deepEqual(await make(no).permission("E", fpOf("permission-bash"), 3), { moved: true, declined: true });
  for (const [screens, fp, n] of [[[fx("permission-write")], fpOf("permission-bash"), 1], [[IDLE], fpOf("permission-bash"), 1],
    [[fx("permission-bash")], fpOf("permission-bash"), 4], [[fx("question-single")], fpOf("question-single"), 1]]) {
    const s = scripted(screens);
    await assert.rejects(make(s).permission("E", fp, n), { message: CHANGED });
    assert.deepEqual(s.keys, []);
  }
});

test("a key that did not land: once more only on an unchanged pane, then Didn't land", async () => {
  const P = fx("permission-bash"), fp = fpOf("permission-bash");
  // Slow redraw: still there right after the key, gone after the beat. One digit.
  const slow = scripted([P, P, IDLE]);
  assert.deepEqual(await make(slow).permission("E", fp, 1), { moved: true, declined: false });
  assert.deepEqual(slow.keys, ["1"]);
  // The pane never moved: the digit once more, and it lands.
  const retry = scripted([P, P, P, IDLE]);
  assert.deepEqual(await make(retry).permission("E", fp, 1), { moved: true, declined: false });
  assert.deepEqual(retry.keys, ["1", "1"]);
  // Still there after the second: an error, never an answered card; no third key.
  const stuck = scripted([P]);
  await assert.rejects(make(stuck).permission("E", fp, 1), { message: MISSED });
  assert.deepEqual(stuck.keys, ["1", "1"]);
  // The same prompt but the pane changed around it (perhaps a new, identical prompt): no second key.
  const twin = scripted([P, P, "● Bash(ls)\n" + P]);
  await assert.rejects(make(twin).permission("E", fp, 1), { message: MISSED });
  assert.deepEqual(twin.keys, ["1"]);
  // A menu's Enter the same way.
  const at = (i) => { const labels = ["Install extension", "Not now", "Don't ask again"];
    let t = fx("menu-chrome").replace("  ❯ Not now", "    Not now"); return t.replace("    " + labels[i], "  ❯ " + labels[i]); };
  const m = scripted([at(1)]);
  await assert.rejects(make(m).menu("B", fpOf("menu-chrome"), 1), { message: MISSED });
  assert.deepEqual(m.keys, ["Enter", "Enter"]);
});

test("question: one single-select pick is one digit", async () => {
  const s = scripted([fx("question-single"), IDLE]);
  assert.deepEqual(await make(s).question("A", fpOf("question-single"), FRUIT, [{ pick: [1] }]), { moved: true });
  assert.deepEqual(s.keys, ["2"]);
});

test("question: own text is typed, checked on screen, then Enter", async () => {
  const s = scripted([fx("question-single"), fx("question-other-typed"), IDLE]);
  await make(s).question("A", fpOf("question-single"), FRUIT, [{ other: "Mango please" }]);
  assert.deepEqual(s.keys, ["4", "Mango please", "Enter"]);
  const wrong = scripted([fx("question-single"), fx("question-other-typed")]);
  await assert.rejects(make(wrong).question("A", fpOf("question-single"), FRUIT, [{ other: "Kiwi" }]));
  assert.deepEqual(wrong.keys, ["4", "Kiwi"]); // no Enter
});

test("question: multiSelect ticks, checks the ticks, Right, checks the review, then 1", async () => {
  const s = scripted([fx("question-multi"), fx("question-multi-checked"), fx("question-submit-review"), IDLE]);
  await make(s).question("A", fpOf("question-multi"), COLORS, [{ pick: [0, 2] }]);
  assert.deepEqual(s.keys, ["1", "3", "Right", "1"]);
  const off = scripted([fx("question-multi"), fx("question-multi-checked")]);
  await assert.rejects(make(off).question("A", fpOf("question-multi"), COLORS, [{ pick: [0] }]));
  assert.deepEqual(off.keys, ["1"]); // ticks did not match: no Right, no submit
});

test("question: two questions, then the review must list exactly those answers before 1", async () => {
  const s = scripted([fx("question-two-q1"), fx("question-two-q2"), fx("question-two-review"), IDLE]);
  await make(s).question("A", fpOf("question-two-q1"), TWO, [{ pick: [1] }, { pick: [0] }]);
  assert.deepEqual(s.keys, ["2", "1", "1"]);
  const r = scripted([fx("question-two-q1"), fx("question-two-q2"), fx("question-two-review")]);
  await assert.rejects(make(r).question("A", fpOf("question-two-q1"), TWO, [{ pick: [1] }, { pick: [1] }]));
  assert.deepEqual(r.keys, ["2", "2"]); // review says Small, plan says Large: not submitted
  const stuck = scripted([fx("question-two-q1"), fx("question-two-q1")]);
  await assert.rejects(make(stuck).question("A", fpOf("question-two-q1"), TWO, [{ pick: [1] }, { pick: [0] }]));
  assert.deepEqual(stuck.keys, ["2"]);
});

// ---------- 2.1.339's "Ask" layout (H's scratch pane 2026-12-09, 80x23; the keeper's can't-read report) ----------

const THREE = askFromInput({ questions: [
  { question: "Which fruit?", header: "Fruit", options: [{ label: "Apple", description: "A red fruit" }, { label: "Banana", description: "A yellow fruit" }] },
  { question: "Which colors?", header: "Colors", multiSelect: true, options: [{ label: "Red", description: "Warm" }, { label: "Green", description: "Plant" }, { label: "Blue", description: "Sky" }] },
  { question: "Which size?", header: "Size", options: [{ label: "Small", description: "Little" }, { label: "Large", description: "Big" }] }] });
const PICK = askFromInput({ questions: [{ question: "Which colors for the test?", header: "Colors", multiSelect: true,
  options: [{ label: "Red", description: "Warm color" }, { label: "Green", description: "Plant color" }, { label: "Blue", description: "Sky color" }] }] });
const ONE = askFromInput({ questions: [{ question: "Which fruit for the test?", header: "Fruit",
  options: [{ label: "Apple", description: "A red fruit" }, { label: "Banana", description: "A yellow fruit" }] }] });
const COLOR2 = askFromInput({ questions: [
  { question: "Which color do you prefer for this test?", header: "Color", options: [{ label: "Red", description: "Choose red." }, { label: "Blue", description: "Choose blue." }, { label: "Green", description: "Choose green." }] },
  { question: "Which size?", header: "Size", options: [{ label: "Small", description: "Choose small." }, { label: "Large", description: "Choose large." }] }] });

test("Ask layout: tabs, one question, ticks, typed text and the header review all read", () => {
  const q = parseDialog(fx("question-ask-two-80x23"));
  assert.equal(q.kind, "question"); assert.deepEqual(q.tabs, ["Color", "Size", "Submit"]);
  assert.equal(q.question, "Which color do you prefer for this test?");
  assert.equal(cardFor(q, { questions: COLOR2 }).answerable, true, "the keeper's 80x23 two-question ask is a card");
  assert.deepEqual(parseDialog(fx("question-ask-three-q2")).tabs, ["Fruit ✔", "Colors", "Size", "Submit"]);
  const s = parseDialog(fx("question-ask-single"));
  assert.equal(s.tabs, null); assert.equal(s.options[2].label, "Type something else");
  assert.equal(cardFor(s, { questions: ONE }).answerable, true);
  const m = parseDialog(fx("question-ask-multi-checked"));
  assert.equal(m.tabs, null); assert.equal(m.multi, true); assert.deepEqual(m.options.map((o) => o.checked), [true, false, false, false]);
  assert.equal(cardFor(parseDialog(fx("question-ask-multi")), { questions: PICK }).answerable, true);
  assert.equal(parseDialog(fx("question-ask-multi-submit")).onSubmit, true);
  assert.equal(parseDialog(fx("question-ask-multi-checked")).onSubmit, undefined);
  assert.equal(parseDialog(fx("question-ask-three-q1-typed")).options[2].label, "Mango please");
  const r = parseDialog(fx("question-ask-three-review"));
  assert.equal(r.kind, "review");
  assert.deepEqual(r.answers, [{ header: "Fruit", answer: "Mango please" }, { header: "Colors", answer: "Red, Blue" }, { header: "Size", answer: "Large" }]);
  assert.deepEqual(cardFor(r, null).body, ["Fruit", "→ Mango please", "Colors", "→ Red, Blue", "Size", "→ Large"]);
});

test("Ask layout: three questions answered by the measured keys; the review must match before 1", async () => {
  const seq = ["question-ask-three-q1", "question-ask-three-q1-typed", "question-ask-three-q2", "question-ask-three-q2-ticked", "question-ask-three-q3", "question-ask-three-review"].map(fx);
  const s = scripted([...seq, IDLE]);
  assert.deepEqual(await make(s).question("H", fpOf("question-ask-three-q1"), THREE, [{ other: "Mango please" }, { pick: [0, 2] }, { pick: [1] }]), { moved: true });
  assert.deepEqual(s.keys, ["3", "Mango please", "Enter", "1", "3", "Right", "2", "1"]);
  const wrong = scripted(seq);
  await assert.rejects(make(wrong).question("H", fpOf("question-ask-three-q1"), THREE, [{ other: "Mango please" }, { pick: [0, 2] }, { pick: [0] }]));
  assert.deepEqual(wrong.keys, ["3", "Mango please", "Enter", "1", "3", "Right", "1"], "review says Large, plan says Small: not submitted");
});

test("Ask layout: a lone multiSelect question ticks, Right, then Enter on Submit only with the same ticks", async () => {
  const s = scripted([fx("question-ask-multi"), fx("question-ask-multi-checked"), fx("question-ask-multi-submit").replace("2. [✔] Green", "2. [ ] Green").replace("1. [ ] Red", "1. [✔] Red"), IDLE]);
  assert.deepEqual(await make(s).question("H", fpOf("question-ask-multi"), PICK, [{ pick: [0] }]), { moved: true });
  assert.deepEqual(s.keys, ["1", "Right", "Enter"]);
  const off = scripted([fx("question-ask-multi"), fx("question-ask-multi-checked"), fx("question-ask-multi-submit")]);
  await assert.rejects(make(off).question("H", fpOf("question-ask-multi"), PICK, [{ pick: [0] }]));
  assert.deepEqual(off.keys, ["1", "Right"], "Green ticked on the Submit screen: no Enter");
});

test("question: a stale card, a ticked dialog or another question sends nothing", async () => {
  for (const [screens, fp, ask] of [[[fx("question-two-q2")], fpOf("question-two-q1"), TWO], [[fx("question-multi-checked")], fpOf("question-multi-checked"), COLORS],
    [[fx("question-single")], fpOf("question-single"), TWO], [[IDLE], fpOf("question-single"), FRUIT]]) {
    const s = scripted(screens);
    await assert.rejects(make(s).question("A", fp, ask, ask.map(() => ({ pick: [0] }))), { message: CHANGED });
    assert.deepEqual(s.keys, []);
  }
});

// ---------- a question taller than the pane (2.1.285 at 80x24, 2026-11-11) ----------

const TALL = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "question-tall-ask.json"), "utf8"));
const TALL1 = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "question-tall-single-ask.json"), "utf8"));

test("a long question behind its │ bar reads whole, on the dialog and on the review", () => {
  const d = parseDialog(fx("question-long"));
  assert.equal(d.question, "Which fruit should we use for the layout test, given that the card has to show every option on a short pane?");
  const ask = askFromInput(TALL);
  const fits = { questions: [{ ...TALL.questions[0], options: ask[0].options.map((o) => ({ ...o, description: o.description.replace(/, which is why.*$/, "") })) }, TALL.questions[1]] };
  assert.equal(cardFor(d, fits).answerable, true);
  assert.deepEqual(parseDialog(fx("question-tall-review")).answers, [{ question: TALL.questions[0].question, answer: "Apple" }, { question: "Which size for the test?", answer: "Large" }]);
});

test("cut question: tabs row gone, read from the bottom; a cut first option is matched by its end", () => {
  const d = parseDialog(fx("question-tall-q1"));
  assert.equal(d.kind, "question"); assert.equal(d.cut, true); assert.equal(d.tabbed, true); assert.equal(d.lead, "");
  assert.equal(d.question, TALL.questions[0].question);
  assert.deepEqual(d.options.map((o) => o.n), [1, 2, 3, 4, 5]);
  const c = cardFor(d, TALL);
  assert.equal(c.answerable, true); assert.equal(c.questions[0].question, TALL.questions[0].question);
  const s = parseDialog(fx("question-tall-single"));
  assert.equal(s.cut, true); assert.equal(s.tabbed, false); assert.equal(s.question, "");
  assert.match(s.lead, /^A red fruit that grows/); assert.equal(s.options[0].n, 2);
  assert.equal(cardFor(s, TALL1).answerable, true);
  // Another ask, a two-question ask on a one-question screen, or no ask: read-only.
  assert.equal(cardFor(s, TALL).answerable, false);
  assert.equal(cardFor(d, TALL1).answerable, false);
  assert.equal(cardFor(s, null).answerable, false);
  const other = askFromInput(TALL1); other[0].options[0].description = "A green fruit";
  assert.equal(screenShows(s, other[0]), false, "the cut option's visible end must be its own");
  const twin = askFromInput(TALL); twin[1] = twin[0];
  assert.equal(screenShows(d, twin[0], { ask: twin }), false, "two questions fit the cut screen: neither is assumed");
});

test("question: a cut first screen, then the second question and the review are checked before 1", async () => {
  const ask = askFromInput(TALL);
  const s = scripted([fx("question-tall-q1"), fx("question-tall-q2"), fx("question-tall-review"), IDLE]);
  await make(s).question("A", fpOf("question-tall-q1"), ask, [{ pick: [0] }, { pick: [1] }]);
  assert.deepEqual(s.keys, ["1", "2", "1"]);
  const one = scripted([fx("question-tall-single"), IDLE]);
  await make(one).question("A", fpOf("question-tall-single"), askFromInput(TALL1), [{ pick: [3] }]);
  assert.deepEqual(one.keys, ["4"]);
});

// ---------- card and sender ----------

test("card: permission and a matching question are answerable; a mismatch is read-only", () => {
  const p = cardFor(parseDialog(fx("permission-bash")), null);
  assert.equal(p.kind, "permission"); assert.equal(p.answerable, true); assert.equal(p.fp, fpOf("permission-bash"));
  const raw = { questions: FRUIT };
  assert.equal(cardFor(parseDialog(fx("question-single")), raw).answerable, true);
  assert.equal(cardFor(parseDialog(fx("question-single")), { questions: COLORS }).answerable, false);
  assert.equal(cardFor(parseDialog(fx("question-single")), null).answerable, false);
  assert.equal(cardFor(parseDialog(fx("question-two-q2")), { questions: TWO }).answerable, false); // half answered in the terminal
  assert.equal(cardFor(parseDialog(fx("question-multi-checked")), { questions: COLORS }).answerable, false);
  assert.equal(cardFor(null, raw), null);
  assert.ok(screenShows(parseDialog(fx("question-mixed-q1")), { question: "Which colors for the test?", multiSelect: true, options: COLORS[0].options }));
});

test("sender check: only the app window's own top frame", () => {
  const mainFrame = {};
  const wc = { mainFrame };
  const win = { webContents: wc, isDestroyed: () => false };
  assert.equal(fromAppWindow({ sender: wc, senderFrame: mainFrame }, win), true);
  assert.equal(fromAppWindow({ sender: wc, senderFrame: {} }, win), false);
  assert.equal(fromAppWindow({ sender: {}, senderFrame: mainFrame }, win), false);
  assert.equal(fromAppWindow({ sender: wc }, null), false);
  assert.equal(fromAppWindow({ sender: wc, senderFrame: mainFrame }, { webContents: wc, isDestroyed: () => true }), false);
  assert.equal(fromAppWindow(null, win), false);
});

// The feedback-draft card (H's pane 2026-11-11): no hook marks it, so main makes it needs-you on a refused send and
// this card answers it. Review is left out (its screen is read nowhere here).
const FEEDBACK = ["✻ Brewed for 18s", "", "╭" + "─".repeat(78) + "╮", "│ ✻ Bug report drafted: composer holds" + " ".repeat(41) + "│",
  "│ 1 to review · 2 to send · 0 to dismiss" + " ".repeat(39) + "│", "╰" + "─".repeat(78) + "╯", "", RULE, "❯ ", RULE, "  ⏵⏵ auto mode on", ""].join("\n");

test("feedback card: a permission with Send (2) and Dismiss (0), the card's text as its body", () => {
  const d = parseDialog(FEEDBACK);
  assert.equal(d.kind, "permission");
  assert.deepEqual(d.body, ["Bug report drafted: composer holds"]);
  assert.deepEqual(d.options, [{ n: 2, label: "Send" }, { n: 0, label: "Dismiss" }]);
  const v = cardFor(d).view;
  assert.equal(v.verb, "send a bug report it drafted");
  assert.deepEqual(v.choices.map((c) => [c.n, c.role]), [[2, "allow"], [0, "deny"]]);
});

test("feedback card: Dismiss types 0; a card gone before the click gets no key", async () => {
  const fp = fingerprint(parseDialog(FEEDBACK));
  const s = scripted([FEEDBACK, IDLE]);
  assert.deepEqual(await make(s).permission("H", fp, 0), { moved: true, declined: false, card: "Dismiss" });
  assert.deepEqual(s.keys, ["0"]);
  const gone = scripted([IDLE]);
  await assert.rejects(make(gone).permission("H", fp, 0), (e) => e.message === CHANGED);
  assert.deepEqual(gone.keys, []);
});

// 2.1.322's first state (H's 80x24 pane 2026-12-04 10:03 PM CST): "2 to send · Esc to" / "back" wraps, and the card
// pushes the box below the pane, so the screen ends in the box's named top rule with no ❯. Read before, a send was held
// behind it with no card to answer.
test("feedback card, 2.1.322 first state: Send (2) and Dismiss (Esc, then 0)", () => {
  const d = parseDialog(fx("feedback-card-first"));
  assert.equal(d.kind, "permission");
  assert.equal(d.card, true);
  assert.equal(d.body[0], "Feature request drafted: Can't background just one of several parallel Ba…");
  assert.ok(!d.body.some((l) => /Send without reviewing/.test(l)));
  assert.deepEqual(d.options, [{ n: 2, label: "Send" }, { n: 0, label: "Dismiss", via: "Escape" }]);
  assert.equal(fingerprint(d), fingerprint(parseDialog(fx("feedback-card-back"))));
});

test("feedback card, first state: Dismiss presses Esc, then 0 only once the card offers it", async () => {
  const first = fx("feedback-card-first"), back = fx("feedback-card-back");
  const fp = fingerprint(parseDialog(first));
  const s = scripted([first, back, IDLE]);
  assert.deepEqual(await make(s).permission("H", fp, 0), { moved: true, declined: false, card: "Dismiss" });
  assert.deepEqual(s.keys, ["Escape", "0"]);
  const stuck = scripted([first, IDLE]);
  await assert.rejects(make(stuck).permission("H", fp, 0), (e) => e.message === CHANGED);
  assert.deepEqual(stuck.keys, ["Escape"]);
  const send = scripted([first, IDLE]);
  assert.deepEqual(await make(send).permission("H", fp, 2), { moved: true, declined: false, card: "Send" });
  assert.deepEqual(send.keys, ["2"]);
});

test("feedback card: the lane is told what he did with its draft", () => {
  assert.match(cardNote("Send"), /^The user sent your feedback draft/);
  assert.match(cardNote("Dismiss"), /dismissed .* It was not sent\.$/);
  assert.match(cardNote("Send", "Sam"), /^Sam sent your feedback draft/);
});

test("stale right-hand column: the dialog is cut at its own rule's │ and reads, countdown and all", () => {
  // A's pane 2026-11-13 (2.1.322): a wider second client left the old frame right of the dialog on every line.
  const d = parseDialog(fx("permission-stale-column"));
  assert.equal(d.kind, "permission");
  assert.match(d.title, /^Dangerous rm operation not ruled out/);
  assert.equal(d.prompt, "Do you want to proceed?");
  assert.deepEqual(d.options.map((o) => o.label), ["Yes", "No"]);
  assert.equal(d.blockIn, 54);
  assert.ok(d.body.every((l) => !/ │ \d+ [+-]? /.test(l)), "no line keeps the stale column");
});

test("stale column: a screen with no such rule is left as it reads", () => {
  assert.equal(parseDialog(fx("permission-bash")).kind, "permission");
  assert.equal(parseDialog(["some text │ more", "", "Esc to cancel"].join("\n")).kind, "unknown");
});

test("the Claude in Chrome offer is refused by Control Room: Don't ask again (else Not now), never Install; other menus untouched", async () => {
  const D = require("../src/lib/dialog");
  const d = parseDialog(fx("menu-chrome"));
  assert.equal(D.chromeRefusal(d), 2, "Don't ask again");
  const curly = { ...d, options: d.options.map((o) => ({ ...o, label: o.label.replace("'", "’") })) };
  assert.equal(D.chromeRefusal(curly), 2, "a curly apostrophe still reads as Don't ask again");
  assert.equal(D.chromeRefusal({ ...d, options: d.options.slice(0, 2) }), 1, "no Don't ask again → Not now");
  assert.equal(D.chromeRefusal({ ...d, options: d.options.slice(0, 1) }), -1, "only Install → nothing is picked");
  assert.equal(D.chromeRefusal(parseDialog(fx("menu-row-mcp"))), -1, "an MCP Accept/Decline is not this offer");
  assert.equal(D.chromeRefusal(null), -1);
  assert.equal(D.CHROME_REFUSED, "Chrome extension refused; use launchInBackground (crawler-standard § Our own app).");
  const at = (i) => { const labels = ["Install extension", "Not now", "Don't ask again"];
    const t = fx("menu-chrome").replace("  ❯ Not now", "    Not now"); return t.replace("    " + labels[i], "  ❯ " + labels[i]); };
  const s = scripted([at(1), at(2), IDLE]);
  assert.deepEqual(await make(s).menu("B", fingerprint(d), D.chromeRefusal(d)), { moved: true, declined: false });
  assert.deepEqual(s.keys, ["Down", "Enter"], "↓ to Don't ask again, Enter once ❯ is on it");
});

test("a typed answer past the limit is refused by name, never as 'unanswered'", () => {
  const { OTHER_MAX, tooLongText } = require("../src/lib/askfreeze");
  const ask = [{ question: "Fruit?", header: "Fruit", multiSelect: false, options: [{ label: "Apple" }, { label: "Pear" }] },
    { question: "Call?", header: "Card Call", multiSelect: false, options: [{ label: "Add it" }, { label: "No" }] }];
  const fits = [{ pick: [0] }, { other: "x".repeat(OTHER_MAX) }], long = [{ pick: [0] }, { other: "x".repeat(OTHER_MAX + 140) }];
  assert.ok(planAnswers(ask, fits), "exactly the limit still goes");
  assert.equal(planAnswers(ask, long), null);
  assert.equal(planRefusal(ask, long), tooLongText("Card Call", long[1].other));
  assert.match(planRefusal(ask, long), /^Too long \(640\/500\)\./);
  assert.equal(planRefusal(ask, [{ pick: [0] }, { pick: [] }]), "Pick an answer for every question first.");
  assert.equal(tooLongText("Card Call", "  short \n answer "), "");
});

test("Dismiss: Esc only on the same question the card showed; a stale card gets no key", async () => {
  // Measured 2.1.322, 2026-12-01: Esc on a two-question dialog leaves "User declined to answer questions" and the input box.
  const s = scripted([fx("question-two-q1"), IDLE]);
  assert.deepEqual(await make(s).dismiss("A", fpOf("question-two-q1")), { moved: true, declined: true });
  assert.deepEqual(s.keys, ["Escape"]);
  const still = scripted([fx("question-two-q1")]);
  assert.deepEqual(await make(still).dismiss("A", fpOf("question-two-q1")), { moved: false, declined: false });
  for (const screens of [[fx("question-two-q2")], [IDLE], [fx("permission-bash-tip")]]) {
    const t = scripted(screens);
    await assert.rejects(make(t).dismiss("A", fpOf("question-two-q1")), { message: CHANGED });
    assert.deepEqual(t.keys, []);
  }
});

// The screen that stranded G's four typed answers (2026-12-01): a review taller than an 80x24 pane.
const FOUR = { questions: [
  { header: "Scope", question: "Which houses should the first rollout of the door code text cover, given that the long term rentals and the short term rentals use different lock brands and different message templates today?", options: [{ label: "All houses", description: "Every managed house at once" }, { label: "Long term only", description: "Only the long term rentals" }] },
  { header: "Timing", question: "When should the text go out relative to the scheduled visit, keeping in mind that techs often arrive early and tenants have asked for at least a full day of notice?", options: [{ label: "Day before", description: "At 5 PM the day before" }, { label: "Morning of", description: "At 7 AM the same day" }] },
  { header: "Wording", question: "Which wording should the text use?", options: [{ label: "Short", description: "One line" }, { label: "Long", description: "Three lines" }] },
  { header: "Fallback", question: "What should happen when a house has no code on file?", options: [{ label: "Skip", description: "Send nothing" }, { label: "Ask office", description: "Tell the office" }] }] };
const FOUR_ANS = [{ other: "See my note above: start with the long term rentals on Schlage locks only, then add the short term houses after two clean weeks of sends, and leave the Kimball house out entirely" },
  { other: "see above" }, { other: "Short for tenants, long for owners who ask, and never include the code itself in the preview line" }, { other: "see above" }];

test("review with its top rule cut off reads whole; wrapped typed answers join; cut further, only the last pairs", () => {
  const plan = planAnswers(askFromInput(FOUR), FOUR_ANS);
  const d = parseDialog(fx("question-four-review"));
  assert.equal(d.kind, "review"); assert.equal(d.cut, undefined);
  assert.deepEqual(d.tabs, ["☒ Scope", "☒ Timing", "☒ Wording", "☒ Fallback", "✔ Submit"]);
  assert.deepEqual(d.answers.map((a) => a.answer), FOUR_ANS.map((a) => a.other));
  assert.deepEqual(d.answers.map((a) => a.question), FOUR.questions.map((q) => q.question));
  assert.equal(reviewMatches(d, plan), true);
  const c = parseDialog(fx("question-four-review-cut"));
  assert.equal(c.cut, true); assert.equal(c.answers.length, 3); assert.equal(reviewMatches(c, plan), true);
  const c8 = parseDialog(fx("question-four-review-cut8"));
  assert.equal(c8.cut, true); assert.deepEqual(c8.answers, [{ question: FOUR.questions[3].question, answer: "see above" }]);
  assert.equal(reviewMatches(c8, plan), true);
  const other = planAnswers(askFromInput(FOUR), [...FOUR_ANS.slice(0, 3), { pick: [0] }]);
  assert.equal(reviewMatches(d, other), false); assert.equal(reviewMatches(c, other), false); assert.equal(reviewMatches(c8, other), false);
  assert.equal(reviewMatches({ ...c8, answers: [] }, plan), false, "nothing whole on screen: never submitted unseen");
});

test("review card: Submit answers and Dismiss, answered by its digit like a permission", async () => {
  const card = cardFor(parseDialog(fx("question-four-review")), FOUR);
  assert.equal(card.kind, "permission"); assert.equal(card.answerable, true); assert.equal(card.fp, fpOf("question-four-review"));
  assert.deepEqual(card.view.choices.map((x) => [x.n, x.role, x.text]), [[1, "allow", "Submit answers"], [2, "deny", "Dismiss"]]);
  assert.equal(card.view.code.length, 8); assert.match(card.view.code[1], /^→ See my note above.*out entirely$/);
  assert.match(cardFor(parseDialog(fx("question-four-review-cut")), FOUR).view.desc, /off the top/);
  assert.equal(cardFor(parseDialog(fx("question-two-review")), null).view.choices[0].text, "Submit answers");
  const yes = scripted([fx("question-four-review"), IDLE]);
  assert.deepEqual(await make(yes).permission("G", fpOf("question-four-review"), 1), { moved: true, declined: false });
  assert.deepEqual(yes.keys, ["1"]);
  const no = scripted([fx("question-four-review"), IDLE]);
  assert.deepEqual(await make(no).permission("G", fpOf("question-four-review"), 2), { moved: true, declined: true });
  const stale = scripted([fx("question-four-review-cut")]);
  await assert.rejects(make(stale).permission("G", fpOf("question-four-review"), 1), { message: CHANGED });
  assert.deepEqual(stale.keys, []);
});

test("a needs-you with no card for 3 minutes is logged once as a phantom hold; a card or a short wait is not", () => {
  const needsAt = 10000;
  assert.equal(phantomHold({ needsAt, now: needsAt + PHANTOM_MS - 1, card: null, loggedAt: undefined }), false);
  assert.equal(phantomHold({ needsAt, now: needsAt + PHANTOM_MS, card: null, loggedAt: undefined }), true);
  assert.equal(phantomHold({ needsAt, now: needsAt + PHANTOM_MS, card: { kind: "permission" }, loggedAt: undefined }), false);
  assert.equal(phantomHold({ needsAt, now: needsAt + PHANTOM_MS * 2, card: null, loggedAt: needsAt }), false);
  assert.equal(phantomHold({ needsAt: needsAt + 1, now: needsAt + PHANTOM_MS * 2, card: null, loggedAt: needsAt }), true);
  // A card drawn until a moment ago (a question open 800 s, then answered in the terminal) is not a hold; one whose
  // card has been gone PHANTOM_MS is; a card time from before this needs-you does not shorten the wait.
  assert.equal(phantomHold({ needsAt, now: needsAt + 800000, card: null, loggedAt: undefined, cardAt: needsAt + 799700 }), false);
  assert.equal(phantomHold({ needsAt, now: needsAt + 800000 + PHANTOM_MS, card: null, loggedAt: undefined, cardAt: needsAt + 800000 }), true);
  assert.equal(phantomHold({ needsAt, now: needsAt + PHANTOM_MS - 1, card: null, loggedAt: undefined, cardAt: needsAt - 5000 }), false);
  assert.equal(phantomHold({ needsAt, now: needsAt + PHANTOM_MS, card: null, loggedAt: undefined, cardAt: needsAt - 5000 }), true);
});

test("a phantom hold's head line names its trigger and still counts as one dated entry", () => {
  const { countSince } = require("../src/lib/selfcheck");
  const at = Date.parse("2026-12-08T22:00:00Z");
  const sub = phantomHead({ at, key: "K", now: at, box: false, r: { since: at - 200000, needsKind: "permission", needsAgent: "a1b2", needsTool: "Bash", ask: null, lastTool: "Bash: npm test" } });
  assert.equal(sub, "2026-12-08T22:00:00.000Z K needs-you 200s, no card, box false, kind permission, agent a1b2, tool Bash, ask no, last Bash:_npm_test");
  const note = phantomHead({ at, key: "K", now: at, box: true, r: { since: at - 181000, needsKind: "permission" } });
  assert.match(note, /kind permission, agent -, tool -, ask no, last -$/);
  assert.equal(countSince([sub, "screen line", note], at - 1), 2);
});

test("cantReadEntry: head names lane, pane size and version; the whole screen follows; one count-shaped line only", () => {
  const at = Date.parse("2026-12-09T15:51:33.000Z");
  const e = cantReadEntry({ at, key: "Hymnal", size: "80x24", version: "2.1.337", screen: "────────\n ←  ☐ A  ✔ Submit  →\n2026-12-09T15:00:00Z X looks like a stamp\n\n" });
  const lines = e.split("\n");
  assert.equal(lines[0], "2026-12-09T15:51:33.000Z Hymnal can't read, pane 80x24, claude 2.1.337");
  assert.equal(lines[1], "────────");
  assert.equal(lines[lines.length - 2], "---");
  assert.equal(lines[lines.length - 1], "");
  const none = cantReadEntry({ at, key: "B", size: null, version: "", screen: null });
  assert.match(none, /pane -, claude -\n\n---\n$/);
});

test("the account-moved menu (2.1.341): a ▔ rule over it, its wrapped last option one option, ❯ anywhere", () => {
  const d = parseDialog(fx("menu-account-moved"));
  assert.equal(d.kind, "menu");
  assert.equal(d.title, "This session belongs to another account");
  assert.deepEqual(d.body, ["Started as    b@example.com (Org)", "Logged in as  a@example.com (Org)"]);
  assert.deepEqual(d.options.map((o) => o.label), ["Exit Claude Code", "Change login", "Copy to a@example.com (Org) and continue",
    "Continue, and don't ask again for b@example.com (Org) → a@example.com (Org)"]);
  assert.equal(d.cursor, 0);
  assert.equal(cardFor(d).answerable, true);
  const on4 = fx("menu-account-moved").replace("  ❯ Exit Claude Code", "    Exit Claude Code").replace("    Continue, and", "  ❯ Continue, and");
  assert.equal(parseDialog(on4).cursor, 3);
  assert.equal(fingerprint(parseDialog(on4)), fingerprint(d), "the cursor is not part of what is asked");
});
