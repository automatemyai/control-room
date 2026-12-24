const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, execFile } = require("node:child_process");
const D = require("../src/lib/dictate");
const { makeDictate } = require("../src/main/dictate");
const { bundledDictate } = require("../src/lib/bundled");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

test("a recording comes down to 16 kHz, each sample the mean of what it covers", () => {
  const a = new Float32Array(48000).fill(0.5), b = new Float32Array(48000).fill(-0.5);
  const out = D.resample([a, b], 48000);
  assert.equal(out.length, 32000);
  assert.ok(Math.abs(out[0] - 0.5) < 1e-6 && Math.abs(out[31999] + 0.5) < 1e-6);
  const ramp = D.resample([Float32Array.from([0, 0.3, 0.6, 1, 1, 1])], 48000);
  assert.equal(ramp.length, 2);
  assert.ok(Math.abs(ramp[0] - 0.3) < 1e-6 && Math.abs(ramp[1] - 1) < 1e-6);
  assert.equal(D.resample([new Float32Array(160)], 16000).length, 160, "already 16 kHz: left as it is");
  assert.equal(D.resample([], 48000).length, 0);
});

test("the WAV is mono 16-bit at 16 kHz, clipped, and only such a file passes isWav", () => {
  const w = D.wavOf(Float32Array.from([0, 1, -1, 2, -2]));
  const v = new DataView(w.buffer);
  assert.equal(Buffer.from(w.slice(0, 4)).toString(), "RIFF");
  assert.equal(Buffer.from(w.slice(8, 16)).toString(), "WAVEfmt ");
  assert.equal(v.getUint16(22, true), 1, "one channel");
  assert.equal(v.getUint32(24, true), 16000);
  assert.equal(v.getUint16(34, true), 16);
  assert.equal(v.getUint32(40, true), 10);
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => v.getInt16(44 + i * 2, true)), [0, 32767, -32768, 32767, -32768]);
  assert.equal(D.isWav(w), true);
  assert.equal(D.isWav(w.slice(0, 44)), false, "a header with no sound");
  assert.equal(D.isWav(Buffer.from("not a recording at all, though it is long enough to hold a header")), false);
  assert.equal(D.isWav({ length: D.MAX_WAV + 1, 0: 82, 1: 73, 2: 70, 3: 70, 8: 87, 9: 65, 10: 86, 11: 69 }), false, "over five minutes");
  assert.ok(D.MAX_WAV > 5 * 60 * 16000 * 2 && D.MAX_WAV < (16 << 20) * 0.74, "five minutes fits, and its base64 fits the phone door's limit");
});

test("the clock and the caret", () => {
  assert.equal(D.clock(0), "0:00");
  assert.equal(D.clock(7400), "0:07");
  assert.equal(D.clock(125000), "2:05");
  assert.deepEqual(D.insertAt("", 0, 0, " Hello there. "), { text: "Hello there.", caret: 12 });
  assert.deepEqual(D.insertAt("Tell Robin", 10, 10, "the heater is fixed."), { text: "Tell Robin the heater is fixed.", caret: 31 });
  assert.deepEqual(D.insertAt("one three", 4, 4, "two"), { text: "one two three", caret: 7 });
  assert.deepEqual(D.insertAt("keep THIS word", 5, 9, "that"), { text: "keep that word", caret: 9 });
  assert.deepEqual(D.insertAt("line\n", 5, 5, "next"), { text: "line\nnext", caret: 9 });
  assert.deepEqual(D.insertAt("abc", null, null, "d"), { text: "abc d", caret: 5 }, "no caret known: at the end");
  assert.deepEqual(D.insertAt("abc", 1, 1, "  "), { text: "abc", caret: 1 }, "no words: nothing changes");
});

test("why the microphone did not open, in one sentence each", () => {
  assert.match(D.micError({ name: "NotAllowedError" }), /not allowed/);
  assert.match(D.micError({ name: "NotFoundError" }), /No microphone/);
  assert.match(D.micError({ name: "NotReadableError" }), /busy/);
  assert.match(D.micError(new Error("x")), /did not open/);
});

// A fake helper: main's half never runs the real one here, and nothing in this file opens a microphone.
function fakes(answer) {
  const files = new Map(), ran = [];
  const fsFake = {
    statSync: (p) => ({ isFile: () => p === "/app/Contents/Helpers/dictate" }),
    writeFileSync: (p, b, o) => { assert.equal(o.mode, 0o600); assert.equal(o.flag, "wx"); files.set(p, b); },
    unlinkSync: (p) => { if (!files.delete(p)) throw new Error("gone"); },
  };
  const execFileFake = (cmd, args, opts, cb) => { ran.push({ cmd, args, had: files.has(args[0]), timeout: opts.timeout }); const a = answer(); cb(a.err || null, a.stdout || ""); };
  return { files, ran, deps: { helper: "/app/Contents/Helpers/dictate", fs: fsFake, tmpDir: "/tmp/x", execFile: execFileFake, random: () => "abc123" } };
}
const WAV = Buffer.from(D.wavOf(new Float32Array(8000)));

test("main hands the recording to the helper as a temp file and deletes it, words or not", async () => {
  const ok = fakes(() => ({ stdout: '{"ok":true,"text":"The water heater is fixed."}\n' }));
  const d = makeDictate(ok.deps);
  assert.equal(d.on, true);
  assert.equal(await d.transcribe(WAV), "The water heater is fixed.");
  assert.deepEqual(ok.ran.map((r) => [r.cmd, r.args, r.had]), [["/app/Contents/Helpers/dictate", ["/tmp/x/cr-dictate-abc123.wav"], true]]);
  assert.ok(ok.ran[0].timeout > 0, "the helper cannot run forever");
  assert.equal(ok.files.size, 0, "deleted after the words came");
  assert.equal(await d.transcribe(new Uint8Array(WAV)), "The water heater is fixed.", "the app window's bytes arrive as a Uint8Array");

  const bad = fakes(() => ({ err: Object.assign(new Error("exit 1"), { code: 1 }), stdout: '{"ok":false,"error":"Dictation failed: no model."}\n' }));
  await assert.rejects(makeDictate(bad.deps).transcribe(WAV), /Dictation failed: no model\./);
  assert.equal(bad.files.size, 0, "deleted after a failure too");

  const slow = fakes(() => ({ err: Object.assign(new Error("killed"), { killed: true }), stdout: "" }));
  await assert.rejects(makeDictate(slow.deps).transcribe(WAV), /took too long/);
  const mute = fakes(() => ({ stdout: "garbage" }));
  await assert.rejects(makeDictate(mute.deps).transcribe(WAV), /did not answer/);
  assert.equal(slow.files.size + mute.files.size, 0);
});

test("what is not a recording is refused before anything is written; no helper means off", async () => {
  const f = fakes(() => ({ stdout: '{"ok":true,"text":"x"}' }));
  const d = makeDictate(f.deps);
  for (const junk of [null, "RIFF....WAVE", Buffer.from("hello"), Buffer.alloc(100)]) await assert.rejects(d.transcribe(junk), /could not be read/);
  assert.equal(f.ran.length, 0);
  assert.equal(f.files.size, 0);
  const off = makeDictate({ ...f.deps, helper: "/nowhere/dictate" });
  assert.equal(off.on, false);
  await assert.rejects(off.transcribe(WAV), /Dictation is off/);
  assert.equal(makeDictate({ ...f.deps, helper: null }).on, false);
});

test("the action answers { ok, text } and says so when this Mac has no helper", async () => {
  const { registerActions } = require("../src/main/actions");
  const handlers = {}, ipc = { handle: (c, f) => { handlers[c] = f; }, on: () => {} };
  const base = { composer: {}, answerer: {}, fromApp: () => true, validKey: () => true, records: {}, isRunning: () => true, transcripts: {}, store: { get: () => null, set: () => {} }, ipc };
  const api = registerActions({ ...base, dictate: { on: true, transcribe: async (b) => `heard ${b.length}` } });
  assert.deepEqual(await api.transcribe(new Uint8Array(3)), { ok: true, text: "heard 3" });
  assert.deepEqual(await handlers["cr:transcribe"]({}, new Uint8Array(5)), { ok: true, text: "heard 5" });
  assert.deepEqual(await registerActions({ ...base }).transcribe(new Uint8Array(3)), { ok: false, error: "Dictation is off on this Mac." });
  assert.deepEqual(await registerActions({ ...base, dictate: { on: true, transcribe: async () => { throw new Error("No words."); } } }).transcribe(WAV), { ok: false, error: "No words." });
});

test("the helper lives beside tmux in the app, is built with it, and both pages load the mic after the composer", () => {
  assert.equal(bundledDictate("/Applications/Control Room.app/Contents/MacOS/Electron"), "/Applications/Control Room.app/Contents/Helpers/dictate");
  const build = read("scripts", "build-app.mjs");
  assert.match(build, /build\/dictate\.swift/);
  assert.match(build, /Contents\/Helpers\/dictate/);
  assert.match(build, /NSMicrophoneUsageDescription/);
  assert.ok(build.indexOf("Contents/Helpers/dictate") < build.indexOf('"--deep"'), "compiled before the bundle is signed");
  for (const [page, lib, own, comp] of [["renderer", '<script src="../lib/dictate.js"></script>', '<script src="dictate.js"></script>', '<script src="compose.js"></script>'],
    ["phone", '<script src="/lib/dictate.js"></script>', '<script src="/dictate.js"></script>', '<script src="/compose.js"></script>']]) {
    const html = read("src", page, "index.html");
    assert.ok(html.indexOf(comp) > 0 && html.indexOf(comp) < html.indexOf(lib) && html.indexOf(lib) < html.indexOf(own), page);
  }
  assert.match(read("src", "main", "preload.js"), /transcribe: \(bytes\) => ipcRenderer\.invoke\("cr:transcribe", bytes\)/);
  assert.match(read("src", "phone", "shim.js"), /call\("transcribe", \[b64\]\)/);
  assert.match(read("src", "renderer", "compose.js"), /dictBtnHtml\(k\)/);
  assert.match(read("src", "main", "main.js"), /dictate: dictate\.on,/);
  // The page never sends what it heard: the words only ever go into the draft.
  const page = read("src", "renderer", "dictate.js");
  assert.doesNotMatch(page, /sendDraft|pressSend|window\.cr\.send\b/);
});

test("the Inbox page's box has the same mic: a host with its own names, its own message row and its own draft", () => {
  const page = read("src", "renderer", "dictate.js"), inbox = read("src", "addons", "desk", "page-inboxview.js");
  // Every line the mic says goes through the host's door, never straight to a lane chat's say().
  assert.equal((page.match(/[^.\w]say\(k,/g) || []).length, 1, "only dictSay itself calls say(k, …)");
  assert.match(page, /const h = dictHostOf\(k\); if \(h\) \{ h\.insert\(k, words\); return; \}/);
  assert.match(inbox, /dictHost\(IV_MIC, \{ say: .*insert: ivMicInsert \}\)/);
  assert.match(inbox, /send\.insertAdjacentHTML\("beforebegin", dictBtnHtml\(mk\)\)/);
  assert.match(inbox, /if \(have === sig\) return;/); // never swapped under a press
  assert.match(inbox, /if \(dictRec\.k !== IV_MIC \+ \(k \|\| ""\)\) dictCancel\(\);/); // the box moved on: dropped unread
  // The words only ever go into the draft: the mic's code never reaches the Inbox's send.
  const mic = inbox.slice(inbox.indexOf("const IV_MIC"), inbox.indexOf("function ivDrawComp()"));
  assert.ok(mic.length > 200); assert.doesNotMatch(mic, /ivSend|inboxSay/);
});

// The real helper on a spoken file the Mac makes itself (`say`): no microphone. Skipped where Xcode's compiler, `say`
// or the on-device model is missing.
test("the real helper reads a spoken file", { timeout: 180000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-dictate-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "dictate"), wav = path.join(dir, "said.wav");
  try {
    execFileSync("xcrun", ["swiftc", "-O", "-parse-as-library", "-target", "arm64-apple-macos26.0", path.join(ROOT, "build", "dictate.swift"), "-o", bin], { stdio: "ignore" });
    execFileSync("/usr/bin/say", ["-o", wav, "--data-format=LEI16@16000", "Please tell Robin the water heater is fixed."], { stdio: "ignore" });
  } catch { t.skip("no Swift compiler or no say on this Mac"); return; }
  const d = makeDictate({ helper: bin, fs, tmpDir: dir, execFile, random: () => "real" });
  let text;
  try { text = await d.transcribe(fs.readFileSync(wav)); } catch (e) { t.skip("the speech engine is not ready here: " + e.message); return; }
  assert.match(text, /water heater/i);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["dictate", "said.wav"], "the temp copy is gone");
});
