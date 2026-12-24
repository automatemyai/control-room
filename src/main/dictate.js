"use strict";
// Voice dictation on the Mac (SPEC "Voice dictation"): a recording from any view (the app window, the phone) is
// written to a temp file, read by the app's own speech helper (build/dictate.swift → Contents/Helpers/dictate:
// Apple's on-device engine, nothing leaves the Mac) and deleted whether or not words came back. Never opens the
// microphone: the page records. No helper (a copy run from source, a build without Xcode's compiler) = dictation is
// off: the state says so and no view draws the button.
// deps (tests pass fakes): { helper: its path or null, fs, tmpDir, execFile(cmd, args, opts, cb), random() → hex }
const path = require("path");
const D = require("../lib/dictate");

const TIMEOUT_MS = 180000; // the longest recording takes seconds; the rest is room for a first run's model download

function makeDictate(deps) {
  const { fs, execFile } = deps;
  const helper = deps.helper && (() => { try { return fs.statSync(deps.helper).isFile(); } catch { return false; } })() ? deps.helper : null;

  // bytes (a WAV, lib/dictate.js wavOf) → its words ("" when none were heard); throws one sentence of why not.
  async function transcribe(bytes) {
    if (!helper) throw new Error("Dictation is off on this Mac.");
    const buf = Buffer.isBuffer(bytes) ? bytes : (bytes instanceof Uint8Array ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null);
    if (!buf || !D.isWav(buf)) throw new Error("That recording could not be read.");
    const file = path.join(deps.tmpDir, `cr-dictate-${deps.random()}.wav`);
    fs.writeFileSync(file, buf, { mode: 0o600, flag: "wx" });
    try {
      const out = await new Promise((resolve) => {
        execFile(helper, [file], { timeout: TIMEOUT_MS, maxBuffer: 4 << 20, encoding: "utf8" },
          (err, stdout) => resolve({ err, stdout: String(stdout || "") }));
      });
      let r = null;
      try { r = JSON.parse(out.stdout.trim().split("\n").pop() || "null"); } catch { /* no answer line */ }
      if (r && r.ok === true && typeof r.text === "string") return r.text;
      if (r && typeof r.error === "string" && r.error) throw new Error(r.error.slice(0, 300));
      throw new Error(out.err && out.err.killed ? "Dictation took too long and was stopped." : "Dictation did not answer.");
    } finally {
      try { fs.unlinkSync(file); } catch { /* already gone */ }
    }
  }

  return { on: !!helper, transcribe };
}

module.exports = { makeDictate, TIMEOUT_MS };
