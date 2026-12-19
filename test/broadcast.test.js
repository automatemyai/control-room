"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { SAVED, savedFor, defaultRecipients, isClear, parseBack, replyFor, rollUp } = require("../src/lib/broadcast");
const { AGENTS } = require("./fixtures/roster");

const byId = Object.fromEntries(SAVED.map((m) => [m.id, m]));

test("saved messages are short", () => {
  for (const m of savedFor("Boss", "email, texts, payments, pushes")) {
    assert.ok(m.text.length <= 420, `${m.label} is ${m.text.length} chars; rules belong in the lane docs`);
  }
  assert.ok(byId.wrap.text.includes("'Ready to clear.'"));
  assert.ok(!byId.wrap.text.includes("compact"), "the Wrap-up asks for the clear line only");
  assert.deepEqual(SAVED.map((m) => m.label), ["Wrap up", "Back at the desk", "Tidy up", "Hold", "Context check"]);
});

test("recipients: unmuted ticked by default, Hold ticks everyone, Wrap up skips a working Integrator", () => {
  const muted = { Researcher: true, Assistant: true, Fixer: true };
  const d = defaultRecipients(null, AGENTS, muted, {});
  assert.equal(d.length, 9);
  assert.ok(!d.includes("Fixer"));
  assert.equal(defaultRecipients("hold", AGENTS, muted, {}).length, 12);
  assert.ok(!defaultRecipients("wrap", AGENTS, muted, { Integrator: "working" }, "Integrator").includes("Integrator"));
  assert.ok(defaultRecipients("wrap", AGENTS, muted, { Integrator: "read" }, "Integrator").includes("Integrator"));
  assert.ok(defaultRecipients("wrap", AGENTS, muted, { Integrator: "working" }).includes("Integrator"), "no lead: nobody skipped");
});

test("clear-style replies", () => {
  for (const t of ["Ready to compact.", "Ready to clear.", "clear", "**Clear.**", "All clear — nothing needs you.", "Nothing needs you.",
    "Ready for flush.", "Ready for the flush", "Ready for flush.\n\nUp next:\n• Fix the card defect\n• Build the clickable live view",
    "clear\n" + "x".repeat(200),
    "I re-read my lane notes against this session's work: nothing in them needs changing.\nReady to clear.",
    "My lane notes don't need changes; I only updated the handoff note.\n\nReady to clear."]) assert.ok(isClear(t), t);
  for (const t of ["- Decide the Alder split before I post it", "", "Clearing the cache needs your yes on 3 rows",
    "Ready for flush.\nFor you:\n• Rename this session?", "Ready for flush.\nShould I push the Alder rows?",
    "Ready for flush, but blocked on lane E's split", "Ready for flush.\nBlocked: E's answer on the split",
    "The tenant move is still stopped on one question from you:\nMay I start each house's Move In?",
    "Done: notes.\nFor you:\n• Push it? (yes / no)\nReady to clear."]) assert.ok(!isClear(t), t);
});

test("Back at the desk replies parse into Next, Could also and Blocked", () => {
  const r = parseBack("**Next:** finish the October rec (half-done)\nCould also:\n- tidy the matcher\n- answer F\nBlocked: none");
  assert.deepEqual(r, { next: "finish the October rec (half-done)", could: ["tidy the matcher", "answer F"], blocked: [] });
  assert.equal(parseBack("Just one line").next, "Just one line");
});

test("the reply is the last text of the turn the broadcast started; waiting until that turn ends", () => {
  const sent = { text: "Context check. If most of what you're carrying", at: 1000 };
  const items = [
    { kind: "assistant", text: "old", ts: 500 },
    { kind: "user", text: "Context check. If most of what you're carrying is old…", ts: 1200 },
    { kind: "tool", name: "Read" },
    { kind: "assistant", text: "Checking." },
    { kind: "assistant", text: "clear" },
  ];
  assert.deepEqual(replyFor(items, sent, { status: "working", since: 1200 }), { arrived: true, done: false, text: "clear" });
  assert.equal(replyFor(items, sent, { status: "unread", since: 1300 }).done, true);
  assert.equal(replyFor(items, sent, { status: "unread", since: 900 }).done, false, "a stop before it arrived is not the answer");
  assert.equal(replyFor([...items, { kind: "note", peer: true, text: "Message from E" }], sent, { status: "working", since: 2000 }).done, true);
  assert.deepEqual(replyFor(items.slice(0, 1), sent, null), { arrived: false, done: false, text: "" });
});

test("roll-up: clear collapses to a count, needs bullets listed, waiting and failures kept apart", () => {
  const r = rollUp("wrap", [
    { key: "A", done: true, text: "Ready to compact." },
    { key: "B", done: true, text: "- Decide the Alder split\n- Approve the bill run" },
    { key: "C", done: false },
    { key: "D", done: true, text: "clear" },
    { key: "E", error: "Prompt has text in it" },
  ]);
  assert.deepEqual(r.clear, ["A", "D"]);
  assert.deepEqual(r.waiting, ["C"]);
  assert.deepEqual(r.failed, [{ key: "E", error: "Prompt has text in it" }]);
  assert.deepEqual(r.items, [{ key: "B", first: "Decide the Alder split", rest: ["Approve the bill run"] }]);
  const back = rollUp("back", [{ key: "A", done: true, text: "Next: rec\nBlocked: F owes me the export" }]);
  assert.equal(back.items[0].next, "rec");
  assert.deepEqual(back.items[0].blocked, ["F owes me the export"]);
  assert.equal(rollUp("hold", [{ key: "A", done: true, text: "clear" }]).items.length, 1, "Hold never collapses");
});

test("the sheet's five cards: SPEC's labels, ⌘1–⌘5, Hold last", () => {
  const { cardsFor, savedFor, recipNote } = require("../src/lib/broadcast");
  const CARDS = cardsFor("Integrator");
  assert.deepEqual(CARDS.map((c) => c.id), ["wrap", "back", "tidy", "context", "hold"]);
  assert.deepEqual(CARDS.map((c) => c.kbd), ["⌘1", "⌘2", "⌘3", "⌘4", "⌘5"]);
  assert.equal(CARDS[4].hint, "Stop everything now");
  assert.deepEqual(cardsFor(null).map((c) => c.kbd + c.id), ["⌘1wrap", "⌘2back", "⌘3tidy", "⌘4hold"], "no lead: no Context check");
  // The + menu's Prompts level: the same messages in the cards' order, each with its card's hint and its saved text.
  const { promptsFor } = require("../src/lib/broadcast");
  assert.deepEqual(promptsFor("Integrator").map((m) => m.id), ["wrap", "back", "tidy", "context", "hold"]);
  assert.deepEqual(promptsFor(null).map((m) => m.id), ["wrap", "back", "tidy", "hold"]);
  for (const m of promptsFor("Integrator", "email")) {
    assert.deepEqual(Object.keys(m), ["id", "label", "hint", "text"]);
    assert.equal(m.text, savedFor("Integrator", "email").find((x) => x.id === m.id).text);
    assert.equal(m.hint, CARDS.find((c) => c.id === m.id).hint);
  }
  assert.match(savedFor("Boss").find((m) => m.id === "context").text, /message the Boss 'compact me'/);
  assert.ok(!savedFor(null).some((m) => m.id === "context"));
  assert.match(savedFor(null).find((m) => m.id === "hold").text, /no live sends \(email, texts, payments, pushes\), no new/, "holdSends unset: the plain list");
  assert.equal(recipNote("wrap", "Boss"), "Boss skipped while it works");
  assert.equal(recipNote("wrap", null), "Muted agents left off");
  for (const c of CARDS) assert.equal(c.label, byId[c.id].label);
  assert.equal(recipNote("wrap", "Integrator"), "Integrator skipped while it works");
  assert.equal(recipNote("hold"), "Hold goes to everyone, muted too");
});

test("undo: 3 s for every send but Hold", () => {
  const { UNDO_MS, undoLeft, waitsForUndo } = require("../src/lib/broadcast");
  assert.equal(UNDO_MS, 3000);
  assert.equal(undoLeft(1000, 1000), 3000);
  assert.equal(undoLeft(1000, 2500), 1500);
  assert.equal(undoLeft(1000, 9000), 0);
  assert.equal(waitsForUndo("hold"), false);
  for (const k of ["wrap", "back", "tidy", "context", "free"]) assert.equal(waitsForUndo(k), true, k);
});

test("one lock line names the held lanes by stage", () => {
  const { lockLine } = require("../src/lib/broadcast");
  assert.equal(lockLine([]), "");
  assert.equal(lockLine([{ name: "A", stage: "Waiting on commit" }, { name: "C", stage: "Waiting on commit" }]),
    "A and C are waiting on the commit. “Send when free” gives it to them after; the rest get it now.");
  assert.match(lockLine([{ name: "A", stage: "Waiting on commit" }, { name: "B", stage: "Signed off" }]), /^A is waiting on the commit; B is signed off/);
});

test("pill: n of m replied, need-you count, failures out of the total; sidebar marks", () => {
  const { pillSummary, rowMarks } = require("../src/lib/broadcast");
  const rollup = rollUp("wrap", [
    { key: "A", done: true, text: "Ready to compact." }, { key: "B", done: true, text: "- Decide the Alder split" },
    { key: "C", done: false }, { key: "D", done: true, text: "clear" }, { key: "E", error: "Prompt has text in it" }]);
  const s = pillSummary({ kind: "wrap", keys: ["A", "B", "C", "D", "E"], rollup });
  assert.deepEqual([s.label, s.total, s.replied, s.need, s.clear, s.waiting, s.failed], ["Wrap up", 4, 3, 1, 2, 1, 1]);
  assert.equal(s.pct, 0.75);
  assert.equal(s.text + s.needText, "3 of 4 replied · 1 need you");
  assert.deepEqual(rowMarks({ rollup }), { A: "clear", D: "clear", B: "need" });
  const none = pillSummary({ kind: "free", keys: ["A"], rollup: rollUp("free", [{ key: "A", error: "x" }]) });
  assert.deepEqual([none.label, none.total, none.pct, none.needText], ["Message", 0, 0, ""]);
  assert.equal(none.text, "Not sent", "nobody got it: never 0 of 0 replied");
  const back = pillSummary({ kind: "back", keys: ["A"], rollup: rollUp("back", [{ key: "A", done: true, text: "Next: rec" }]) });
  assert.equal(back.need, 1, "Back at the desk replies are questions for him");
});

test("a broadcast's pill ages out: 2 hours after sending, or 15 minutes once every reply is clear", () => {
  const { pillLive, PILL_MS, PILL_CLEAR_MS } = require("../src/lib/broadcast");
  const at = 1_800_000_000_000, keys = ["A", "B"];
  const waiting = { kind: "wrap", at, keys, rollup: rollUp("wrap", [{ key: "A", done: false }, { key: "B", done: false }]) };
  assert.equal(pillLive(waiting, at + 60000), true);
  assert.equal(pillLive(waiting, at + PILL_MS - 1), true);
  assert.equal(pillLive(waiting, at + PILL_MS), false, "0 of 2 replied after 2 hours: stale");
  const clear = { kind: "wrap", at, keys, rollup: rollUp("wrap", [{ key: "A", done: true, text: "Ready to compact." }, { key: "B", done: true, text: "clear" }]) };
  assert.equal(pillLive(clear, at + PILL_CLEAR_MS - 1), true, "all clear: still shown for a while");
  assert.equal(pillLive(clear, at + PILL_CLEAR_MS), false);
  const need = { kind: "wrap", at, keys, rollup: rollUp("wrap", [{ key: "A", done: true, text: "clear" }, { key: "B", done: true, text: "- I need a decision on X" }]) };
  assert.equal(pillLive(need, at + PILL_CLEAR_MS + 60000), true, "a reply that needs him keeps it up");
  assert.equal(pillLive(need, at + PILL_MS), false);
  assert.equal(pillLive({ local: true, at: 0, keys, rollup: waiting.rollup }, at), true, "a send in its undo window always shows");
  assert.equal(pillLive(null, at), false);
});

test("freshness: just-cleared lanes read Cleared, the rest their context fill", () => {
  const { freshness } = require("../src/lib/broadcast");
  const now = 10 * 60 * 60 * 1000, m = 60000;
  assert.deepEqual(freshness({ clearStart: { at: now - 9 * m }, ctx: { pct: 11.6 } }, now), { fresh: true, text: "Cleared 9m", tone: "fresh", pct: 12 });
  assert.equal(freshness({ lastStart: { at: now - 30 * 1000, fresh: true } }, now).text, "Cleared now", "a new session counts, context not read yet");
  assert.equal(freshness({ lastStart: { at: now - 5 * m, fresh: false }, ctx: { pct: 20 } }, now).text, "20%", "a resume is not a clear");
  assert.equal(freshness({ clearStart: { at: now - 2 * 60 * m }, ctx: { pct: 45 } }, now).text, "45%", "cleared but filled up since");
  assert.equal(freshness({ clearStart: { at: now - 4 * 60 * m }, ctx: { pct: 10 } }, now).text, "10%", "older than 3 hours");
  assert.equal(freshness({ clearStart: { at: now - 20 * m }, hookCompactedAt: now - 5 * m, ctx: { pct: 15 } }, now).fresh, false, "compacted since");
  assert.deepEqual(freshness({ ctx: { pct: 72 } }, now), { fresh: false, text: "72%", tone: "high", pct: 72 });
  assert.equal(freshness({ running: false, clearStart: { at: now - m } }, now).text, "", "offline shows nothing");
  assert.equal(freshness(null, now).text, "");
});

test("withRecipients: two or more recipients add a last line naming all; one adds nothing; the first 60 chars stay", () => {
  const { withRecipients } = require("../src/lib/broadcast");
  assert.equal(withRecipients("Wrap-up: finish.", ["A", "G", "Integrator"]), "Wrap-up: finish.\n\nSent to: A, G, Integrator.");
  assert.equal(withRecipients("Hi", ["A"]), "Hi");
  assert.equal(withRecipients("Hi", []), "Hi");
  const long = "x".repeat(80);
  assert.ok(withRecipients(long, ["A", "B"]).startsWith(long));
});

test("config prompts: a team's own text or hint by id; anything bad falls back to the built-in wording", () => {
  const { promptsFrom, savedFor, cardsFor, promptsFor } = require("../src/lib/broadcast");
  const over = promptsFrom({ wrap: { text: "  Wrap it up, {lead}.  ", hint: "Before lunch" }, hold: { text: "Stop ({sends})." },
    tidy: { hint: "x".repeat(41), text: "two\nlines" }, back: "no", nope: { text: "unknown id" }, context: { text: "y".repeat(701) } });
  assert.deepEqual(over, { wrap: { text: "Wrap it up, {lead}.", hint: "Before lunch" }, hold: { text: "Stop ({sends})." } });
  for (const bad of [null, undefined, [], "x", 3]) assert.deepEqual(promptsFrom(bad), {});
  const saved = savedFor("Boss", "email", over);
  assert.equal(saved.find((m) => m.id === "wrap").text, "Wrap it up, Boss.");
  assert.equal(saved.find((m) => m.id === "hold").text, "Stop (email).");
  assert.equal(saved.find((m) => m.id === "tidy").text, byId.tidy.text, "no override: the built-in text");
  assert.equal(cardsFor("Boss", over)[0].hint, "Before lunch");
  assert.equal(cardsFor("Boss", over)[1].hint, "Get ready, start nothing");
  const p = promptsFor("Boss", "email", over).find((m) => m.id === "wrap");
  assert.deepEqual([p.hint, p.text], ["Before lunch", "Wrap it up, Boss."]);
  assert.deepEqual(savedFor("Boss", "email", undefined), savedFor("Boss", "email"));
  assert.deepEqual(promptsFor("Boss", "email", {}), promptsFor("Boss", "email"));
});

test("the built-in wording names no one team's ways of working", () => {
  const { cardsFor } = require("../src/lib/broadcast");
  const all = SAVED.map((m) => m.text).concat(cardsFor("Boss").map((c) => c.hint)).join(" ");
  assert.doesNotMatch(all, /\blanes?\b|flush|queue|context doc|production/i);
});

test("every reader of the saved messages passes the config override", () => {
  const fs = require("node:fs"), path = require("node:path");
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");
  for (const f of ["renderer/bcast.js", "renderer/bcast-replies.js", "renderer/picker.js", "renderer/compose.js"]) {
    const calls = read(f).match(/\b(?:savedFor|cardsFor|promptsFor)\([^)]*\)/g) || [];
    assert.ok(calls.length, f);
    for (const c of calls) assert.match(c, /promptOver\)$/, f + ": " + c);
    assert.doesNotMatch(read(f), /CRBroadcast\.SAVED|\bB\.SAVED/, f + " reads the built-in list directly");
  }
  assert.match(read("renderer/app.js"), /promptOver = s\.prompts \|\| \{\};/);
  assert.match(read("main/main.js"), /prompts: CONFIG\.prompts\(\), /);
  assert.match(read("main/main.js"), /promptsFor\(LEAD, CONFIG\.holdSends\(\), CONFIG\.prompts\(\)\)/);
});

test("a broadcast some agents never got: the toast names them and says why in plain words", () => {
  const fs = require("node:fs"), path = require("node:path");
  const B = require("../src/lib/broadcast");
  const name = (k) => ({ main: "Main", desk: "Desk", c: "C" })[k];
  const off = B.NOT_RUNNING;
  assert.equal(B.notSentText([], name), "");
  assert.equal(B.notSentText(undefined, name), "");
  assert.equal(B.notSentText([{ key: "main", error: off }], name), "Not sent to Main: it isn't running.");
  assert.equal(B.notSentText([{ key: "main", error: off }, { key: "desk", error: off }], name), "Not sent to Main, Desk: they aren't running.");
  assert.equal(B.notSentText([{ key: "c", error: "Prompt has text in it" }], name), "Not sent to C: Prompt has text in it.");
  assert.equal(B.notSentText([{ key: "c", error: "Waiting on a prompt." }], name), "Not sent to C: Waiting on a prompt.");
  assert.equal(B.notSentText([{ key: "main", error: off }, { key: "c", error: "Prompt has text in it" }], name), "Not sent to Main, C. Click the Broadcast pill to see why.");
  assert.equal(B.failWhy(""), "Not sent");
  const src = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");
  assert.ok(src("main/actions.js").includes(`throw new Error("${off}")`), "main still refuses in the words the page translates");
  assert.equal(require("../src/lib/ui").NOT_RUNNING, off, "one wording for both the composer and Broadcast");
  const page = src("renderer/bcast-replies.js");
  assert.match(page, /showToast\(B\.notSentText\(miss, shortName\), none \? reopen : null/, "the page says who never got it");
  assert.match(page, /r\.ok && !none && window\.CRDraftsBroadcastSent/, "a broadcast nobody got keeps the draft");
});

test("Clear when done: due once the answer ends unless Not ready, under 2 hours; the switch alone decides", () => {
  const { wrapClearsDue, signsOffClear } = require("../src/lib/broadcast");
  const b = { kind: "wrap", clear: true, at: 1000, keys: ["A", "B", "C", "D"], results: { A: "sent", B: "sent", C: "sent", D: "x" } };
  const replies = { A: { done: true, text: "Notes done.\nReady to clear." }, B: { done: false, text: "Ready to clear." },
    C: { done: true, text: "Not ready: mid-migration" }, D: { done: true, text: "Ready to clear." } };
  assert.deepEqual(wrapClearsDue(b, (k) => replies[k], 2000), ["A"]);
  const plain = { A: { done: true, text: "Lane A is stopped. Notes saved." }, B: { done: true, text: "**Not ready:** a migration runs" } };
  assert.deepEqual(wrapClearsDue({ ...b, keys: ["A", "B"] }, (k) => plain[k], 2000), ["A"], "no sign-off needed");
  assert.deepEqual(wrapClearsDue({ ...b, clear: false }, (k) => replies[k], 2000), [], "switch off: never");
  assert.deepEqual(wrapClearsDue({ ...b, clear: undefined }, (k) => replies[k], 2000), ["A"], "stored before the switch");
  assert.deepEqual(wrapClearsDue({ ...b, clears: { A: { state: "running" } } }, (k) => replies[k], 2000), []);
  assert.deepEqual(wrapClearsDue(b, (k) => replies[k], 1000 + 2 * 60 * 60 * 1000), []);
  assert.deepEqual(wrapClearsDue({ ...b, kind: "tidy", clear: undefined }, (k) => replies[k], 2000), []);
  const why = "Didn't clear A: handoff note line 1 does not start CURRENT TASK:.";
  const refused = { ...b, clears: { A: { state: "refused", at: 3000, why } } };
  assert.deepEqual(wrapClearsDue(refused, (k) => replies[k], 4000, () => ({ status: "idle", since: 2500 })), [], "no turn since the refusal");
  assert.deepEqual(wrapClearsDue(refused, (k) => replies[k], 4000, () => ({ status: "working", since: 3500 })), [], "still working");
  assert.deepEqual(wrapClearsDue(refused, (k) => replies[k], 4000, () => ({ status: "idle", since: 3500 })), ["A"], "note fixed: try again");
  assert.deepEqual(wrapClearsDue({ ...b, clears: { A: { state: "refused", at: 3000, why, tries: 3 } } }, (k) => replies[k], 4000, () => ({ status: "idle", since: 3500 })), [], "3 tries in all");
  assert.deepEqual(wrapClearsDue({ ...b, clears: { A: { state: "refused", at: 3000, why: "Didn't clear A: not running" } } }, (k) => replies[k], 4000, () => ({ status: "idle", since: 3500 })), [], "only a note refusal retries");
  assert.ok(!signsOffClear("Ready to clear.\nmore"));
  assert.ok(!signsOffClear("Not ready: x\nReady to clear."));
});

test("a refused Wrap up clear reads its refusal, never Not ready (the lane said Ready)", () => {
  const r = rollUp("wrap", [{ key: "A", done: true, text: "Ready to clear.", clear: { state: "refused", why: "Didn't clear A: note too old." } },
    { key: "B", done: true, text: "Ready to clear.", clear: { state: "cleared" } }]);
  assert.deepEqual(r.clear, ["B"]);
  assert.equal(r.items[0].first, "Didn't clear A: note too old.");
});

test("Clear when done: any non-Hold broadcast with clear clears its signed-off lanes; Hold never", () => {
  const { wrapClearsDue, withClearLine, clearsByDefault, CLEAR_LINE } = require("../src/lib/broadcast");
  const replies = { A: { done: true, text: "Notes saved.\n\nReady to clear." }, B: { done: false, text: "Lane B is stopped." } };
  const base = { at: 1000, keys: ["A", "B"], results: { A: "sent", B: "sent" } };
  assert.deepEqual(wrapClearsDue({ ...base, kind: "free" }, (k) => replies[k], 2000), []);
  assert.deepEqual(wrapClearsDue({ ...base, kind: "free", clear: true }, (k) => replies[k], 2000), ["A"]);
  assert.deepEqual(wrapClearsDue({ ...base, kind: "tidy", clear: true }, (k) => replies[k], 2000), ["A"]);
  assert.deepEqual(wrapClearsDue({ ...base, kind: "hold", clear: true }, (k) => replies[k], 2000), []);
  assert.equal(clearsByDefault("wrap"), true); assert.equal(clearsByDefault("free"), false);
  assert.equal(withClearLine("Go idle", "free", true), "Go idle\n\n" + CLEAR_LINE);
  assert.equal(withClearLine("Go idle", "free", false), "Go idle");
  assert.equal(withClearLine("Wrap", "wrap", true), "Wrap"); // Wrap up's own text already asks for the sign-off
  assert.equal(withClearLine("HOLD", "hold", true), "HOLD");
});
