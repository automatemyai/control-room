"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { StatusReader, parseStatus, latestUsage, sessionIdOf } = require("../src/lib/status");
const U = require("../src/lib/usage");

const SCRIPT = path.join(__dirname, "..", "hooks", "cr-status.mjs");
const SID = "cfd7b554-c0bb-4324-8e6a-b52d5c929c54";

// Field names as Claude Code 2.1.285 sent them live (values made up; paths are fake).
const PAYLOAD = {
  session_id: SID, transcript_path: "/x/t.jsonl", cwd: "/x", version: "2.1.285",
  model: { id: "claude-haiku-4-5", display_name: "Haiku 4.5" },
  workspace: { current_dir: "/x", project_dir: "/x" },
  cost: { total_cost_usd: 0.01 },
  context_window: { total_input_tokens: 44098, total_output_tokens: 43, context_window_size: 200000,
    current_usage: { input_tokens: 10 }, used_percentage: 22, remaining_percentage: 78 },
  rate_limits: { five_hour: { used_percentage: 42, resets_at: 1793836200 }, seven_day: { used_percentage: 59, resets_at: 1794312000 } },
};

function run(stdin) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cr-status-")), "status");
  const r = spawnSync(process.execPath, [SCRIPT], { input: stdin, env: { ...process.env, CR_STATUS_DIR: dir }, timeout: 5000 });
  const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  return { r, dir, files, out: r.stdout.toString() };
}

test("status script saves only the numbers, model name and session id, and prints one line", () => {
  const { r, dir, files, out } = run(JSON.stringify(PAYLOAD));
  assert.equal(r.status, 0);
  assert.equal(out, "Haiku 4.5 · 22% context\n");
  assert.equal(r.stderr.length, 0);
  assert.deepEqual(files, [`${SID}.json`]);
  const file = path.join(dir, files[0]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  const s = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(Object.keys(s).sort(), ["ctx", "model", "model_id", "rate_limits", "session_id", "ts"]);
  assert.deepEqual(s.ctx, { used_pct: 22, size: 200000, input_tokens: 44098 });
  assert.deepEqual(s.rate_limits, { five_hour: { used_pct: 42, resets_at: 1793836200 }, seven_day: { used_pct: 59, resets_at: 1794312000 } });
  assert.ok(!JSON.stringify(s).includes("/x"), "no paths stored");
});

test("early session (nulls, no rate_limits) and unsafe session ids", () => {
  const early = { ...PAYLOAD, context_window: { used_percentage: null, context_window_size: 200000, total_input_tokens: 0 } };
  delete early.rate_limits;
  const a = run(JSON.stringify(early));
  assert.equal(a.out, "Haiku 4.5\n");
  const s = JSON.parse(fs.readFileSync(path.join(a.dir, a.files[0]), "utf8"));
  assert.equal(s.ctx.used_pct, null);
  assert.equal(s.rate_limits, null);
  for (const bad of ["../../etc/x", "", 7, "a/b"]) {
    const b = run(JSON.stringify({ ...PAYLOAD, session_id: bad }));
    assert.equal(b.r.status, 0);
    assert.deepEqual(b.files, []);
  }
});

test("garbage stdin: exit 0, nothing written", () => {
  for (const junk of ["", "not json", "{", "[1,2]", "null", "{\"model\":5,\"context_window\":\"x\",\"rate_limits\":[1]}", Buffer.from([0xff, 0xfe, 0x00])]) {
    const { r, files } = run(junk);
    assert.equal(r.status, 0, String(junk));
    assert.deepEqual(files, []);
  }
});

test("reader: parses, caches by mtime, rejects bad ids and junk", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-status-r-"));
  const file = path.join(dir, `${SID}.json`);
  const rec = { session_id: SID, model: "Opus 5.5", ctx: { used_pct: 64, size: 200000, input_tokens: 128000 },
    rate_limits: { five_hour: { used_pct: 42, resets_at: 1793836200 }, seven_day: null }, ts: 5 };
  fs.writeFileSync(file, JSON.stringify(rec));
  const reader = new StatusReader(dir);
  const s = reader.get(SID);
  assert.deepEqual(s, { ctx: { pct: 64, size: 200000, tokens: 128000 }, usage: { five_hour: { pct: 42, resetsAt: 1793836200 }, seven_day: null }, ts: 5, modelId: null });
  assert.equal(reader.get(SID), s, "same object while mtime is unchanged");
  fs.writeFileSync(file, JSON.stringify({ ...rec, ctx: { used_pct: 70 } }));
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
  assert.equal(reader.get(SID).ctx.pct, 70);
  assert.equal(reader.get("../" + SID), null);
  assert.equal(reader.get("missing"), null);
  assert.equal(parseStatus("{oops"), null);
  assert.deepEqual(parseStatus(JSON.stringify({ ctx: { used_pct: null }, rate_limits: {} })), { ctx: null, usage: null, ts: 0, modelId: null });
  assert.equal(sessionIdOf(`/p/proj/${SID}.jsonl`), SID);
});

test("latestUsage takes the newest status and drops passed windows", () => {
  const now = 1793830000 * 1000;
  const old = { usage: { five_hour: { pct: 10, resetsAt: 1793836200 }, seven_day: null }, ts: 1 };
  const nu = { usage: { five_hour: { pct: 42, resetsAt: 1793836200 }, seven_day: { pct: 59, resetsAt: 1793820000 } }, ts: 2 };
  // The week window has passed: it stays on screen at 0%, "just reset", instead of vanishing.
  assert.deepEqual(latestUsage([old, null, nu, { usage: null, ts: 9 }], now),
    { five_hour: { pct: 42, resetsAt: 1793836200 }, seven_day: { pct: 0, resetsAt: null, justReset: true }, ts: 2 });
  assert.equal(latestUsage([{ usage: null, ts: 3 }], now), null);
  assert.deepEqual(latestUsage([{ usage: { five_hour: { pct: 1, resetsAt: 1 }, seven_day: null }, ts: 3 }], now).five_hour,
    { pct: 0, resetsAt: null, justReset: true });
});

test("latestUsage at a reset: the newest window wins per meter, whichever file is newest (2026-11-05 flicker)", () => {
  const now = 1793830000 * 1000;
  // Lane X wrote last but still holds the OLD 5-hour window; lane Y is on the new one. The week is per its own.
  const x = { usage: { five_hour: { pct: 97, resetsAt: 1793830100 }, seven_day: { pct: 60, resetsAt: 1794000000 } }, ts: 9 };
  const y = { usage: { five_hour: { pct: 2, resetsAt: 1793848000 }, seven_day: { pct: 59, resetsAt: 1794000000 } }, ts: 5 };
  for (const list of [[x, y], [y, x]]) {
    const u = latestUsage(list, now);
    assert.equal(u.five_hour.pct, 2);
    assert.equal(u.seven_day.pct, 59, "same week window: the reading on the later 5-hour window");
  }
  assert.equal(U.meters(latestUsage([{ usage: { five_hour: { pct: 99, resetsAt: 1 }, seven_day: null }, ts: 1 }], now), now)[0].reset, "just reset");
});

test("latestUsage picks the newest file by ts whatever the order; asOf shows its age past 30 minutes", () => {
  const now = Date.UTC(2026, 10, 4, 21, 40); // 3:40 PM Central
  const w = (pct) => ({ five_hour: { pct, resetsAt: null }, seven_day: null });
  const a = { usage: w(10), ts: now - 90 * 60000 }, b = { usage: w(30), ts: now - 46 * 60000 }, c = { usage: w(20), ts: now - 60 * 60000 };
  for (const list of [[a, b, c], [c, b, a], [b, a, c]]) assert.equal(latestUsage(list, now).five_hour.pct, 30);
  assert.equal(U.asOf(latestUsage([a, b, c], now), now), "as of 2:54 PM");
  assert.equal(U.asOf({ ...w(1), ts: now - 29 * 60000 }, now), "");
  assert.equal(U.asOf({ ...w(1), ts: now - 24 * 3600000 }, now), "as of Nov 3, 3:40 PM");
  assert.equal(U.asOf({ ...w(1), ts: 0 }, now), "");
  assert.equal(U.asOf(null, now), "");
});

test("usage labels: thresholds, tokens, tooltip, Central reset times, meters", () => {
  assert.equal(U.ctxLevel(59), "");
  assert.equal(U.ctxLevel(60), "amber");
  assert.equal(U.ctxLevel(84.9), "amber");
  assert.equal(U.ctxLevel(85), "red");
  assert.equal(U.ctxLevel(null), "");
  assert.equal(U.tokens(44098), "44k");
  assert.equal(U.tokens(1250000), "1.3M");
  assert.equal(U.tokens(1000000), "1M");
  assert.equal(U.ctxTip({ pct: 22, size: 200000, tokens: 44098 }), "22% of context used (44k of 200k tokens)");
  assert.equal(U.ctxTip(null), "");
  // 2026-11-04 2:40 PM CST; 1793836200 = 5:50 PM CST the same day; 1794312000 = Tue Nov 10 6:00 AM CST.
  const now = Date.parse("2026-11-04T20:40:00Z");
  assert.equal(U.resetLabel(1793836200, now), "resets 5:50 PM");
  assert.equal(U.resetLabel(1794312000, now), "resets Tue 6:00 AM");
  assert.equal(U.resetLabel(null, now), "");
  assert.deepEqual(U.meters(null), []);
  assert.deepEqual(U.meters({ five_hour: null, seven_day: { pct: 59, resetsAt: 1794312000 } }, now),
    [{ label: "Session · 5 hr", pct: 0, reset: "no use yet" }, { label: "Week", pct: 59, reset: "resets Tue 6:00 AM" }]);
  // After the week rolls over the status line sends the week as null until first use: the chip keeps a 0% week.
  assert.deepEqual(U.meters({ five_hour: { pct: 10, resetsAt: 1793836200 }, seven_day: null }, now)[1], { label: "Week", pct: 0, reset: "no use yet" });
  assert.deepEqual(U.meters({ five_hour: null, seven_day: null }, now), []);
});

test("latestUsage: inside one window the highest reading wins, whichever lane wrote last (1% / 7% flicker)", () => {
  const now = 1793830000 * 1000, w = (pct) => ({ five_hour: { pct, resetsAt: 1793848000 }, seven_day: null });
  for (const list of [[{ usage: w(7), ts: 1 }, { usage: w(1), ts: 2 }], [{ usage: w(1), ts: 2 }, { usage: w(7), ts: 1 }]]) {
    assert.equal(latestUsage(list, now).five_hour.pct, 7);
  }
});

test("latestUsage after a bought reset: the week drops inside its window; idle sessions' old numbers lose (2026-12-11, 94% over 44%)", () => {
  const now = 1797003000 * 1000, week = 1797336000;
  const fresh = { usage: { five_hour: { pct: 2, resetsAt: 1797020400 }, seven_day: { pct: 44, resetsAt: week } }, ts: 5 };
  const held = { usage: { five_hour: { pct: 13, resetsAt: 1797017400 }, seven_day: { pct: 94, resetsAt: week } }, ts: 3 };
  const idle = { usage: { five_hour: null, seven_day: { pct: 90, resetsAt: week } }, ts: 9 }; // re-written last, old number
  const gone = { usage: { five_hour: { pct: 80, resetsAt: 1797000000 }, seven_day: { pct: 92, resetsAt: week } }, ts: 8 }; // its 5-hour window has passed
  for (const list of [[fresh, held, idle, gone], [gone, idle, held, fresh], [idle, fresh, gone, held]]) {
    const u = latestUsage(list, now);
    assert.equal(u.seven_day.pct, 44);
    assert.equal(u.five_hour.pct, 2);
  }
  // No file has a live 5-hour window: nothing says which is later, so the highest still wins.
  assert.equal(latestUsage([idle, gone], now).seven_day.pct, 92);
});

test("compact confirm bar: tokens of size, %, marks at the hook's lines inside the window", () => {
  const b = U.ctxBar({ pct: 7.2, size: 1000000, tokens: 72000 });
  assert.equal(b.text, "72k of 1M tokens");
  assert.equal(b.pct, 7.2);
  assert.deepEqual(b.marks.map((m) => m.at), [10, 15, 20, 25]);
  // A 200k window shows only the lines it can reach.
  assert.deepEqual(U.ctxBar({ pct: 50, size: 200000, tokens: 100000 }).marks.map((m) => m.at), [50, 75]);
  // Self-clear on: the bar is the clear point and the marks scale to it (500k: 200k/300k/400k; the clear point is the end).
  const on = U.ctxBar({ pct: 40, size: 500000, tokens: 200000, clearAt: 500000 });
  assert.deepEqual(on.marks.map((m) => m.at), [40, 60, 80]);
  assert.match(on.marks[0].label, /^200k: /);
  assert.deepEqual(U.ctxBar({ pct: 50, size: 250000, tokens: 125000, clearAt: 250000 }).marks.map((m) => m.at), [40, 60, 80]);
  assert.equal(U.ctxBar({ pct: 7 }), null);
  assert.equal(U.ctxBar(null), null);
});

test("usage chip mark (tidy-up 3+4): two-part names give two letters, short names whole, a long one-word name one letter", () => {
  const { initials } = require("../src/lib/usage.js");
  assert.equal(initials("jane.doe@example.com"), "JD");
  assert.equal(initials("ab@example.com"), "AB");
  assert.equal(initials("alexander@example.org"), "A");
  assert.equal(initials(""), "");
  assert.equal(initials(null), "");
});

test("usage chip, both doors: the chip and its box, hover or pin on the Mac, tap on the phone; the foot meters are gone from the phone", () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");
  const app = read("renderer/app.js");
  assert.match(app, /class="uchip" data-u-chip aria-expanded=/);
  assert.match(app, /<div class="upop"/);
  assert.match(app, /function usagePin\(/);
  assert.match(app, /if \(!window\.CR_PHONE && typeof acctOpen === "function" && acctView\) \{ usagePin\(false\); acctOpen\(""\); return; \}/, "the Mac's click opens the account screen");
  const css = read("renderer/styles.css");
  assert.match(css, /\.usage\.pin \.upop \{ display: flex; \}/);
  assert.match(css, /@media \(hover: hover\) \{ \.usage:hover \.upop \{ display: flex; \} \}/);
  assert.match(read("phone/phone.css"), /\.phone \.upop \{[^}]*top: calc\(100% \+ 8px\)/, "the phone's box drops below the chip");
});
