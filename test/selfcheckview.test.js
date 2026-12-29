"use strict";
// The Self-check panel's look (src/lib/selfcheckview.js): the summary sentence, problems first, the plain name and
// meaning of every check the app can produce, the Central "Checked …" words, and that the raw detail is never shown
// until he opens it. Made-up rows only.
const test = require("node:test");
const assert = require("node:assert/strict");
const V = require("../src/lib/selfcheckview");
const SC = require("../src/lib/selfcheck");
const SG = require("../src/lib/signalcheck");

const Z = (s) => Date.parse(s);
const NOW = Z("2026-11-06T14:40:00Z"); // Fri Nov 6 8:40 AM CST
const pass = (id, reason = `${id} detail 123`) => ({ id, name: id, result: "pass", reason });
const fail = (id, reason = `${id} broke: field_x missing`) => ({ id, name: id, result: "fail", reason });
const details = (checks, extra = {}) => ({ running: false, signalsRunning: false, due: 0,
  result: { at: Z("2026-11-06T14:40:00Z"), version: "2.1.285", checks }, signals: null, ...extra });

test("summary: all pass, one problem, several, running, never run", () => {
  assert.deepEqual(V.summary([pass("a"), pass("b"), { id: "c", result: "unknown" }], false), { tone: "ok", title: "Everything's working" });
  assert.deepEqual(V.summary([pass("a"), fail("b")], false), { tone: "look", title: "1 thing needs a look" });
  assert.deepEqual(V.summary([fail("a"), fail("b"), fail("c"), pass("d")], false), { tone: "look", title: "3 things need a look" });
  assert.deepEqual(V.summary([fail("a")], true), { tone: "running", title: "Checking…" });
  assert.deepEqual(V.summary(null, false), { tone: "none", title: "Not checked yet" });
  assert.equal(V.needsWords(0), "");
  assert.equal(V.needsWords(1), "1 needs a look");
  assert.equal(V.needsWords(2), "2 need a look");
});

test("order: problems first, each group keeping its own order", () => {
  const got = V.order([pass("a"), fail("b"), { id: "c", result: "unknown" }, fail("d"), pass("e")]).map((c) => c.id);
  assert.deepEqual(got, ["b", "d", "a", "c", "e"]);
  const m = V.model(details([pass("version"), fail("hooks"), pass("events")], { signals: { ...fail("signals"), name: "Claude Code signals (version 2.1.285)" } }), NOW);
  assert.deepEqual(m.problems.map((c) => c.id), ["signals", "hooks"]);
  assert.deepEqual(m.rest.map((c) => c.id), ["version", "events"]);
  assert.equal(m.problems[0].name, "Claude Code's warning signals", "the plain name, not the technical one");
  assert.equal(m.problems[0].fixRobot, "control-room.signals");
  assert.equal(m.title, "2 things need a look");
});

test("every check the app produces has a plain name and a meaning in the one table", () => {
  const ids = [SC.versionCheck(null), SC.hookWiringCheck(null), SC.listenWiringCheck(null), SC.agentsWiringCheck(null), SC.clearWiringCheck(null, true), SC.hookActivityCheck([], []), SC.eventShapeCheck([]),
    ...SC.transcriptChecks(SC.newScan()), SC.sessionStatusCheck([]), SG.checkRow(null, false),
    SC.currentCheck(null, null), SC.heldSendsCheck(0), SC.cantReadCheck(0), SC.folderAccessCheck(null), SC.startReadCheck([], 0), SC.setupStepsCheck({ keeper: "K" }), SC.tailnetCheck({ backend: "Running" }), SC.phoneDirectCheck("phoneDirect is set, but the link add-on is off, so it is ignored."), SC.toolsCheck({ installed: "git 1.0\n", outdated: '{"formulae":[]}', listAt: 0, now: 0 }), SC.startCapsCheck({ startCaps: { files: [{ path: "a", cap: 1 }] } }, () => 0), SC.modelReviewCheck({ keeper: "K" }, [])].map((c) => c.id);
  assert.equal(ids.length, 27);
  for (const id of ids) {
    const p = V.PLAIN[id];
    assert.ok(p && p.name && p.bad, `plain words for ${id}`);
    assert.doesNotMatch(p.name + p.bad, /cr-hook|jsonl|agent_id|_|\(version/, `${id} reads as plain language`);
  }
  assert.deepEqual(Object.keys(V.PLAIN).sort(), [...ids].sort(), "no stale rows in the table");
});

test("checked words: Central, today / yesterday / weekday / date", () => {
  assert.equal(V.checkedWords(Z("2026-11-06T14:40:00Z"), NOW), "Checked 8:40 AM");
  assert.equal(V.checkedWords(Z("2026-11-06T06:10:00Z"), NOW), "Checked 12:10 AM", "just after midnight Central is today");
  assert.equal(V.checkedWords(Z("2026-11-06T05:50:00Z"), NOW), "Checked yesterday 11:50 PM", "05:50Z is still Thursday in Chicago");
  assert.equal(V.checkedWords(Z("2026-11-03T15:00:00Z"), NOW), "Checked Tue 9:00 AM");
  assert.equal(V.checkedWords(Z("2026-10-28T15:00:00Z"), NOW), "Checked Oct 28");
  assert.equal(V.checkedWords(NaN, NOW), "");
});

test("the panel: summary, version small, plain words; detail text is never the visible default", () => {
  const checks = [pass("version"), fail("hooks", "cr-hook.mjs not wired on Stop"), pass("events", "6915 events OK; 1909 from sub-agents (agent_id)"),
    { id: "compact", name: "Compact boundaries", result: "unknown", reason: "no compact in 7 days" }];
  const m = V.model(details(checks), NOW, { one: "lane", many: "lanes" });
  const html = V.bodyHtml(m);
  assert.match(V.bodyHtml(V.model(details(checks), NOW)), /Agents report what they&#39;re doing/, "no words given: agents");
  assert.match(html, /1 thing needs a look/);
  assert.match(html, /Checked 8:40 AM/);
  assert.match(html, /Claude Code 2\.1\.285/);
  assert.match(html, /Lanes report what they&#39;re doing/);
  assert.match(html, /Needs a look/);
  assert.doesNotMatch(html, /Changed/);
  assert.match(html, /2 checks passing · 1 with nothing to check yet/);
  assert.match(html, />Check now</);
  assert.doesNotMatch(html, />Check again</, "one Check now for the page, none per card");
  assert.doesNotMatch(html, /sk-foot|Runs Mondays/, "no footnote under the checks");
  for (const c of checks) assert.ok(!html.includes(c.reason), `${c.id}'s detail hidden by default`);
  assert.doesNotMatch(html, /Compacting shows in chats/, "the passing list is folded");

  const unfolded = V.bodyHtml(m, { passOpen: true });
  assert.match(unfolded, /Compacting shows in chats/);
  assert.match(unfolded, /Nothing to check yet/);
  for (const c of checks) assert.ok(!unfolded.includes(c.reason), `${c.id}'s detail still hidden when the list unfolds`);

  const opened = V.bodyHtml(m, { passOpen: true, open: new Set(["hooks", "events"]) });
  assert.ok(opened.includes("cr-hook.mjs not wired on Stop"));
  assert.ok(opened.includes("6915 events OK; 1909 from sub-agents (agent_id)"));
  assert.ok(!opened.includes("no compact in 7 days"), "only the rows he opened");
});

test("the panel while checking: Checking… at the top and both run buttons disabled", () => {
  const html = V.bodyHtml(V.model(details([fail("hooks")], { signalsRunning: true }), NOW));
  assert.match(html, /sk-running/);
  assert.match(html, /<button class="btn primary" data-sc-run disabled>Checking…<\/button>/);
  assert.match(html, /data-sc-run disabled>Checking…<\/button><\/div>/);
  assert.doesNotMatch(html, /Check now|Check again/);
  assert.doesNotMatch(html, /Needs a look/, "last run's problem is not shown as current while a fresh run goes");
});

test("the fix button shows only when Robots offers one, and its busy words replace it", () => {
  const m = V.model(details([], { signals: fail("signals") }), NOW);
  assert.doesNotMatch(V.bodyHtml(m), /data-sk-fix/);
  assert.match(V.bodyHtml(m, { fixes: { "control-room.signals": { busy: false, text: "Have Researcher fix it" } } }),
    /data-sk-fix="control-room.signals">Have Researcher fix it</);
  assert.match(V.bodyHtml(m, { fixes: { "control-room.signals": { busy: true, text: "Researcher is fixing…" } } }), /disabled>Researcher is fixing…</);
  // Every other check's card uses the self-check's own row (ruled 2026-11-12 11:27 AM CST), and a send's note shows on it.
  const e = V.model(details([fail("events")]), NOW);
  const html = V.bodyHtml(e, { fixes: { "control-room.selfcheck": { busy: false, text: "Have H fix it" } }, note: { "control-room.selfcheck": "Not sent: x" } });
  assert.match(html, /data-sk-fix="control-room.selfcheck">Have H fix it</);
  assert.match(html, /Not sent: x/);
});

test("Send to <keeper>: only with no robot fix, never on a card only the user can act on; busy reads Checking… (it measures again first)", () => {
  const e = V.model(details([fail("events"), fail("folders"), { ...fail("version-current"), act: "switch" }]), NOW);
  const btn = (html) => (html.match(/data-sk-keeper="[^"]+"/g) || []);
  assert.deepEqual(btn(V.bodyHtml(e)), []); // no keeper set
  assert.deepEqual(btn(V.bodyHtml(e, { keeper: "H" })), ['data-sk-keeper="events"']);
  assert.match(V.bodyHtml(e, { keeper: "H" }), />Send to H</);
  assert.match(V.bodyHtml(e, { keeper: "H", keeperBusy: "events" }), /data-sk-keeper="events" disabled>Checking…</);
  assert.deepEqual(btn(V.bodyHtml(e, { keeper: "H", fixes: { "control-room.selfcheck": { busy: false, text: "Have H fix it" } } })), []);
  assert.deepEqual(btn(V.bodyHtml(e, { keeper: "H", readOnly: true })), ['data-sk-keeper="events"']); // the phone keeps Send to
  // the phone has the Claude Code card's own button too (field report 2026-12-15), never the folder asks
  assert.match(V.bodyHtml(e, { keeper: "H", readOnly: true }), /data-sk-act="switch"/);
  const up = V.model(details([{ ...fail("version-current"), act: "update" }, { ...fail("folders"), act: "folders" }]), NOW);
  assert.match(V.bodyHtml(up, { readOnly: true }), /data-sk-act="update">Update Claude Code</);
  assert.match(V.bodyHtml(up, { readOnly: true, acting: "update" }), /data-sk-act="update" disabled>Updating…</);
  assert.doesNotMatch(V.bodyHtml(up, { readOnly: true }), /data-sk-act="folders"/);
  assert.match(V.bodyHtml(up), /data-sk-act="folders"/);
  const s = V.model(details([], { signals: fail("signals") }), NOW);
  assert.deepEqual(btn(V.bodyHtml(s, { keeper: "H" })), ['data-sk-keeper="signals"']);
});

test("the keeper's ask: plain name, version, meaning, the raw line, and what to do", () => {
  assert.equal(V.keeperAsk(fail("events", "2 events lack field_x"), "2.1.322", null),
    "Switchboard's self-check found a problem: Status messages read correctly (Claude Code 2.1.322). Status messages changed; some states may show wrong.\n" +
    "Details: 2 events lack field_x\nPlease find the cause, fix it, and tell me what happened. " +
    "Fixed, or already fine? Run `touch ~/.control-room/selfcheck-recheck`: the self-check measures again within a minute and the card clears if it passes.");
  assert.match(V.keeperAsk({ id: "hooks", result: "fail" }, null, { one: "lane", many: "lanes" }), /^Switchboard's self-check found a problem: Lanes report what they're doing\. .*\nDetails: none\n/);
});

test("never run: Not checked yet, no time line", () => {
  const m = V.model({ running: false, result: null, signals: SG.checkRow(null, false), signalsRunning: false }, NOW);
  assert.equal(m.title, "Not checked yet");
  assert.equal(m.checked, "");
  assert.deepEqual([m.rest.length, m.problems.length, m.passing, m.unchecked], [0, 0, 0, 0], "no rows before the first run");
  assert.doesNotMatch(V.bodyHtml(m, {}), /No checks passing|nothing to check yet/);
  assert.equal(V.model({ running: false, result: null, signals: SG.checkRow({ at: NOW - 60000, ok: true, version: "2.1.285", scenarios: [], failures: [], notSeen: [] }), signalsAt: NOW - 60000 }, NOW).title,
    "Everything's working", "a signals run alone counts as a run");
});

test("the table's words for an agent come from config groupNames one / many, with the right article", () => {
  const lane = { one: "lane", many: "lanes" };
  assert.equal(V.worded("{A} may miss {a}; {S} and {s}; one {one}; {One}-idle", lane), "A lane may miss a lane; Lanes and lanes; one lane; Lane-idle");
  assert.equal(V.worded("{A} may miss {a}; {S} and {s}; one {one}; {One}-idle"), "An agent may miss an agent; Agents and agents; one agent; Agent-idle");
  for (const p of Object.values(V.PLAIN)) {
    assert.doesNotMatch(p.name + p.bad, /\blanes?\b/i, "the table itself names no team's word");
    assert.doesNotMatch(V.worded(p.name + p.bad, lane), /[{}]/, "every token is filled");
  }
  const his = Object.fromEntries(Object.entries(V.PLAIN).map(([id, p]) => [id, V.worded(p.name, lane) + " | " + V.worded(p.bad, lane)]));
  assert.equal(his.hooks, "Lanes report what they're doing | Lanes aren't reporting; status may be wrong.");
  assert.equal(his["idle-notice"], "Lane-idle notices | May not say which lane went quiet.");
  assert.equal(his["hook-activity"], "Every busy lane is reporting | A lane that's working isn't reporting.");
});

test("a signals row held for sign-in says so on its row, not 'Nothing to check yet'", () => {
  const V = require("../src/lib/selfcheckview");
  const SG = require("../src/lib/signalcheck");
  const m = V.model({ running: false, result: null, signals: SG.checkRow(null, false, true), signalsRunning: false, signalsAt: null }, 0);
  assert.equal(m.problems.length, 0);
  const html = V.bodyHtml(m, { passOpen: true });
  assert.match(html, /Sign in to Claude Code first/);
  assert.doesNotMatch(html, /Nothing to check yet/);
});

test("a never-set-up Mac: the title, the chip and the row say setup, with what to do", () => {
  const hooks = SC.hookWiringCheck({});
  assert.deepEqual(V.summary([hooks, SC.listenWiringCheck({})], false), { tone: "look", title: "Setup isn't finished" });
  assert.deepEqual(V.summary([hooks, { id: "x", result: "fail" }], false), { tone: "look", title: "2 things need a look" });
  const m = V.model({ result: { at: 1, checks: [hooks, SC.listenWiringCheck({})] } }, 2, { one: "lane", many: "lanes" });
  assert.equal(m.title, "Setup isn't finished");
  assert.equal(m.problems.length, 1);
  assert.match(m.problems[0].bad, /^Hooks not added yet/);
  assert.match(m.problems[0].bad, /Ask your keeper to add them\.$/);
  assert.equal(m.rest.find((c) => c.id === "hooks-listen").note, "Waits on setup");
  const html = V.bodyHtml(m, {});
  assert.match(html, /sk-chip sk-fail">Not set up</);
  assert.doesNotMatch(html, /Needs a look/);
});

test("the up-to-date card draws its own button: switch, or restart idle in the team's word; busy disables it", () => {
  const d = (act) => ({ result: { at: NOW, checks: [{ id: "version-current", name: "x", result: "fail", reason: "r", act }] } });
  const sw = V.bodyHtml(V.model(d("switch"), NOW), {});
  assert.match(sw, /data-sk-act="switch">Switch to the self-updating version</);
  const re = V.bodyHtml(V.model(d("restart"), NOW), { words: { one: "lane", many: "lanes" } });
  assert.match(re, /data-sk-act="restart">Restart lanes</);
  assert.match(V.bodyHtml(V.model(d("restart"), NOW), { acting: "restart" }), /data-sk-act="restart" disabled>Restarting…</);
  assert.doesNotMatch(V.bodyHtml(V.model(d("bogus"), NOW), {}), /data-sk-act/);
});

test("the rail banner's words: a title and one line, setup words when every fail is setup, none when dismissed", () => {
  const v = { runId: 1, failed: 1, setup: 0, version: "2.1.337", dismissed: false, notice: SC.noticeText({ failed: 1, version: "2.1.337" }) };
  assert.deepEqual(V.banner(v), { title: "Self-check: 1 needs a look", sub: "After Claude Code 2.1.337" });
  assert.equal(V.banner({ ...v, failed: 3, notice: "x" }).title, "Self-check: 3 need a look");
  assert.deepEqual(V.banner({ ...v, failed: 2, setup: 2, notice: "x" }), { title: "Setup isn't finished", sub: "Claude Code isn't reporting to this app yet" });
  assert.equal(V.banner({ ...v, dismissed: true }), null);
  assert.equal(V.banner({ ...v, failed: 0, notice: "" }), null);
  assert.equal(V.banner(null), null);
});

test("read only (the phone): the same cards and passing list, Check now (his 2026-12-12), no per-card Check again, no fix or switch button", () => {
  const m = V.model(details([fail("hooks"), fail("version-current"), pass("events")]), NOW);
  const full = V.bodyHtml(m, { fixes: { "control-room.selfcheck": { busy: false, text: "Have H fix it" } } });
  assert.match(full, /data-sc-run/);
  const ro = V.bodyHtml(m, { readOnly: true, fixes: { "control-room.selfcheck": { busy: false, text: "Have H fix it" } } });
  assert.doesNotMatch(ro, /data-sk-fix|data-sk-act/);
  assert.doesNotMatch(ro, />Check again</);
  assert.match(ro, /<button class="btn primary" data-sc-run>Check now<\/button>/);
  assert.match(ro, /data-run-cancel/);
  assert.doesNotMatch(ro, /Self-check on the Mac|shapes and counts/);
  assert.match(ro, /sk-card/);
  assert.match(ro, /data-sk-pass/);
});

test("a failing log check shows Mark reviewed (secondary), busy while marking, none on the phone", () => {
  const checks = [SC.heldSendsCheck(2), SC.cantReadCheck(1)];
  const m = V.model(details(checks), NOW);
  const html = V.bodyHtml(m);
  assert.match(html, /<button type="button" class="rb-act" data-sk-reviewed="held-sends">Mark reviewed<\/button>/);
  assert.doesNotMatch(html, /data-sk-reviewed="cant-read"/, "a passing card has no button");
  assert.match(V.bodyHtml(m, { reviewing: "held-sends" }), /data-sk-reviewed="held-sends" disabled>Marking…</);
  assert.doesNotMatch(V.bodyHtml(m, { readOnly: true }), /data-sk-reviewed/);
});

test("a card's own line (say) replaces the general one; a note from a step that worked is muted, a failed one red", () => {
  const c = { ...fail("version-current"), say: "3 agents still run a version older than 2.1.350." };
  const m = V.model(details([c]), NOW);
  const ok = V.bodyHtml(m, { note: { "version-current": "Updated to 2.1.350." }, noteOk: new Set(["version-current"]) });
  assert.match(ok, /3 agents still run a version older than 2\.1\.350\./);
  assert.match(ok, /class="sk-note sk-note-ok">Updated to 2\.1\.350\./);
  const bad = V.bodyHtml(m, { note: { "version-current": "Not sent: x" } });
  assert.match(bad, /class="sk-note">Not sent: x/);
});

test("a new model's card asks the keeper for a review, not a fix", () => {
  const c = SC.modelReviewCheck({ keeper: "K" }, [{ name: "B", model: "claude-opus-5-7[1m]" }]);
  const ask = V.keeperAsk(c, "2.1.360");
  assert.match(ask, /review it with me, following your guide models\.md/);
  assert.match(ask, /Opus 5\.7 \(claude-opus-5-7\[1m\]\) on B/);
  assert.doesNotMatch(ask, /find the cause/);
});

test("the phone leaves the folders problem out: no card, no count, no banner for it (ruled 2026-12-29)", () => {
  const d = details([fail("events"), { ...fail("folders"), act: "folders" }]);
  assert.deepEqual(V.model(d, NOW).problems.map((c) => c.id), ["events", "folders"]);
  const ph = V.model(d, NOW, null, true);
  assert.deepEqual(ph.problems.map((c) => c.id), ["events"]);
  assert.equal(ph.title, "1 thing needs a look");
  const only = V.model(details([{ id: "version", name: "v", result: "pass", reason: "" }, { ...fail("folders"), act: "fsettings" }]), NOW, null, true);
  assert.equal(only.title, "Everything's working");
  assert.deepEqual(only.problems, []);
  // a passing folders row stays in the list
  assert.equal(V.model(details([{ id: "folders", name: "x", result: "pass", reason: "" }]), NOW, null, true).passing, 1);
  // the banner's numbers
  const v = { runId: 1, failed: 1, setup: 0, folders: true, dismissed: false, notice: "Allow folder access." };
  assert.equal(V.banner(V.phoneView(v)), null);
  assert.equal(V.banner(v).title, "Allow folder access");
  const two = V.phoneView({ ...v, failed: 2, notice: "Self-check: 2 need a look.", version: "2.1.1" });
  assert.deepEqual([two.failed, two.folders, two.notice], [1, false, "Self-check: 1 needs a look."]);
  assert.equal(V.banner(two).title, "Self-check: 1 needs a look");
  const setup = V.phoneView({ ...v, failed: 2, setup: 1, notice: "Self-check: 2 need a look." });
  assert.equal(setup.notice, "Setup isn't finished.");
  assert.equal(V.banner(setup).title, "Setup isn't finished");
  const none = { runId: 1, failed: 2, setup: 0, folders: false, dismissed: false, notice: "n" };
  assert.equal(V.phoneView(none), none);
});
