"use strict";
// Voice dictation's pure half (SPEC "Voice dictation"): the recording the page makes becomes one 16 kHz mono 16-bit
// WAV (the one sound file the Mac's speech engine reads from every view), and the words come back into the draft at
// the caret. The page loads it as a plain script (renderer/dictate.js); main reads the limits (main/dictate.js).

{ // block scope: the renderer loads several lib files as plain scripts in one global scope
const RATE = 16000;
const MAX_MS = 5 * 60 * 1000;                  // one dictation's longest recording
const MIN_MS = 300;                            // shorter is a slip of the finger: dropped, nothing said
const MAX_WAV = 44 + (MAX_MS / 1000) * RATE * 2 + (1 << 16); // 5 minutes of sound plus room, in bytes

// Float32 chunks at the microphone's own rate → one Float32Array at 16 kHz. Going down, each output sample is the
// mean of the input samples it covers (a plain box filter: speech, not music); never up-samples past the input.
function resample(chunks, fromRate, toRate = RATE) {
  let n = 0; for (const c of chunks) n += c.length;
  const all = new Float32Array(n); let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  if (!(fromRate > 0) || fromRate === toRate || !n) return all;
  const step = fromRate / toRate, out = new Float32Array(Math.floor(n / step));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * step), b = Math.max(a + 1, Math.min(n, Math.floor((i + 1) * step)));
    let sum = 0; for (let j = a; j < b; j++) sum += all[j];
    out[i] = sum / (b - a);
  }
  return out;
}

// Samples (−1..1) → the bytes of a mono 16-bit PCM WAV at `rate`.
function wavOf(samples, rate = RATE) {
  const n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const put = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  put(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); put(8, "WAVE"); put(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  put(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] || 0));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

// Is this a WAV the engine may be handed? (main checks before anything is written.)
function isWav(bytes) {
  if (!bytes || typeof bytes.length !== "number" || bytes.length <= 44 || bytes.length > MAX_WAV) return false;
  const tag = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  return tag(0) === "RIFF" && tag(8) === "WAVE";
}

// The recording's clock: 7000 → "0:07".
function recClock(ms) {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// The words into the draft where the caret is (a selection is replaced), with one space on a side that needs it.
// → { text, caret }: the new draft and where the caret sits after the words.
function insertAt(text, start, end, words) {
  const t = String(text ?? ""), w = String(words ?? "").trim();
  let a = Number.isInteger(start) ? Math.max(0, Math.min(t.length, start)) : t.length;
  let b = Number.isInteger(end) ? Math.max(a, Math.min(t.length, end)) : a;
  if (!w) return { text: t, caret: b };
  const before = t.slice(0, a), after = t.slice(b);
  const lead = before && !/\s$/.test(before) ? " " : "", trail = after && !/^\s/.test(after) ? " " : "";
  const put = lead + w + trail;
  return { text: before + put + after, caret: before.length + lead.length + w.length };
}

// Why the microphone did not open (getUserMedia's error), in one sentence.
function micError(e) {
  const name = String((e && e.name) || "");
  if (name === "NotAllowedError" || name === "SecurityError") return "The microphone is not allowed here. Allow it in Settings, then try again.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No microphone was found.";
  if (name === "NotReadableError" || name === "AbortError") return "The microphone is busy in another app.";
  return "The microphone did not open.";
}

const api = { RATE, MAX_MS, MIN_MS, MAX_WAV, resample, wavOf, isWav, clock: recClock, insertAt, micError };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRDictate = api;
}
