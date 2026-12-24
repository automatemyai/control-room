// Voice dictation (SPEC "Voice dictation"): the mic beside Send, on the Mac's window and the phone alike (compose.js
// composerHtml; a linked Mac's chat too, addons/link/renderer.js lkFootInner). The user's tap starts a recording here
// in the page; the next tap stops it, the Mac's speech helper reads it (window.cr.transcribe), and the words go into
// the draft at the caret for the user to edit. Nothing is ever sent by it. Esc drops a recording unread. One recording
// at a time. The button is drawn only when this Mac has the helper (state.dictate) and the view has a microphone API.
// A box that is not a lane chat's (an add-on's own composer) is a host: it names its mics with
// its own prefix and brings where a line is said and where the words go (dictHost).

const DICT_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
let dictHas = false;  // main's word: this Mac can read a recording
let dictRec = null;   // the one recording: { k, phase: "ask" | "rec" | "busy", ctx, stream, src, node, chunks, rate, t0, timer }

const dictCan = () => dictHas && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)
  && !!(window.AudioContext || window.webkitAudioContext) && !!window.cr && typeof window.cr.transcribe === "function";
const dictHosts = [];
function dictHost(prefix, h) { dictHosts.push({ prefix, h }); }
const dictHostOf = (k) => { const x = dictHosts.find((y) => String(k).startsWith(y.prefix)); return x ? x.h : null; };
const dictSay = (k, m) => { const h = dictHostOf(k); if (h) h.say(k, m); else say(k, m); };
// What chat k's mic shows now, in one word ("" = no mic): a host redraws its button only when this changes.
const dictSig = (k) => (!dictCan() ? "" : !dictRec ? "idle" : dictRec.k !== k || dictRec.phase === "ask" ? "other" : dictRec.phase);
// app.js takeState.
function dictTake(s) { dictHas = !!(s && s.dictate); }

function dictBtnHtml(k) {
  if (!dictCan()) return "";
  const r = dictRec && dictRec.k === k ? dictRec : null, key = esc(k);
  if (r && r.phase === "busy") return `<button class="mic is-busy" data-mic="${key}" aria-label="Transcribing" aria-busy="true" title="Transcribing…" disabled><span class="spin" aria-hidden="true"></span></button>`;
  if (r && r.phase === "rec") return `<button class="mic is-rec" data-mic="${key}" aria-label="Stop dictation" title="Stop and add the words${window.CR_PHONE ? "" : " · Esc cancels"}"><span class="mic-dot" aria-hidden="true"></span><span class="mic-t" data-mic-t>${CRDictate.clock(Date.now() - r.t0)}</span>${ICON.stop}</button>`;
  return `<button class="mic" data-mic="${key}" aria-label="Dictate" title="Dictate"${dictRec ? " disabled" : ""}>${DICT_ICON}</button>`;
}
// Every mic on screen follows the recording (another chat's is off while one records).
function dictDraw() {
  document.querySelectorAll("[data-mic]").forEach((b) => {
    const h = dictBtnHtml(b.dataset.mic);
    if (h) b.outerHTML = h; else b.remove();
  });
}

function dictRelease(r) {
  clearInterval(r.timer);
  try { if (r.node) { r.node.onaudioprocess = null; r.node.disconnect(); } } catch { /* already apart */ }
  try { if (r.src) r.src.disconnect(); } catch { /* already apart */ }
  try { if (r.stream) r.stream.getTracks().forEach((t) => t.stop()); } catch { /* already stopped */ }
  try { if (r.ctx) r.ctx.close(); } catch { /* already closed */ }
}

async function dictStart(k) {
  if (dictRec || !dictCan()) return;
  const r = dictRec = { k, phase: "ask", chunks: [] };
  // Made inside the tap, before anything awaits: iOS starts a sound context only from the user's gesture.
  try { r.ctx = new (window.AudioContext || window.webkitAudioContext)(); if (r.ctx.resume) r.ctx.resume().catch(() => {}); } catch { r.ctx = null; }
  dictDraw();
  try {
    if (!r.ctx) throw new Error("no sound context");
    r.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false });
  } catch (e) {
    if (dictRec === r) { dictRec = null; dictDraw(); dictSay(k, CRDictate.micError(e)); }
    dictRelease(r);
    return;
  }
  if (dictRec !== r) { dictRelease(r); return; } // dropped while the microphone was opening
  r.rate = r.ctx.sampleRate;
  r.src = r.ctx.createMediaStreamSource(r.stream);
  r.node = r.ctx.createScriptProcessor(4096, 1, 1);
  r.node.onaudioprocess = (e) => { r.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
  r.src.connect(r.node); r.node.connect(r.ctx.destination); // it must reach an output to run; it writes none, so nothing plays
  r.phase = "rec"; r.t0 = Date.now();
  r.timer = setInterval(() => {
    if (Date.now() - r.t0 >= CRDictate.MAX_MS) { dictStop(); return; }
    const t = document.querySelector(`[data-mic="${CSS.escape(k)}"] [data-mic-t]`); if (t) t.textContent = CRDictate.clock(Date.now() - r.t0);
  }, 500);
  dictSay(k, "");
  dictDraw();
}

// Esc, or the chat going away: the recording is dropped unread.
function dictCancel() {
  const r = dictRec; if (!r || r.phase === "busy") return;
  dictRec = null; dictRelease(r); dictDraw();
}

async function dictStop() {
  const r = dictRec; if (!r || r.phase !== "rec") return;
  const ms = Date.now() - r.t0, k = r.k;
  dictRelease(r);
  if (ms < CRDictate.MIN_MS || !r.chunks.length) { dictRec = null; dictDraw(); return; }
  r.phase = "busy"; dictDraw();
  let res;
  try { res = await window.cr.transcribe(CRDictate.wavOf(CRDictate.resample(r.chunks, r.rate))); }
  catch (e) { res = { ok: false, error: String((e && e.message) || e) }; }
  r.chunks = [];
  dictRec = null; dictDraw();
  if (!res || !res.ok) { dictSay(k, (res && res.error) || "Dictation did not answer."); return; }
  if (!String(res.text || "").trim()) { dictSay(k, "No words were heard."); return; }
  dictInsert(k, res.text);
}

// The words into the draft where the caret is; the box keeps focus on the Mac. Never sends.
function dictInsert(k, words) {
  const h = dictHostOf(k); if (h) { h.insert(k, words); return; }
  const d = draft(k), ta = document.querySelector(`[data-ta="${CSS.escape(k)}"]`);
  const live = ta && ta.value === d.text;
  const out = CRDictate.insertAt(d.text, live ? ta.selectionStart : null, live ? ta.selectionEnd : null, words);
  d.text = out.text; d.msg = ""; d.fill = null;
  if (ta) {
    ta.value = out.text;
    if (!window.CR_PHONE || document.activeElement === ta) ta.focus({ preventScroll: true });
    ta.selectionStart = ta.selectionEnd = out.caret;
    ta.dispatchEvent(new Event("input", { bubbles: true })); // the page's own input path: the draft is kept, the box grows
  } else syncComposer(k);
}

document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-mic]"); if (!b) return;
  e.stopPropagation();
  const k = b.dataset.mic;
  if (typeof paneFocus === "function" && !window.CR_PHONE && !dictHostOf(k)) paneFocus(k);
  if (dictRec && dictRec.k === k && dictRec.phase === "rec") dictStop(); else if (!dictRec) dictStart(k);
}, true);
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !dictRec || dictRec.phase === "busy") return;
  e.stopImmediatePropagation(); e.preventDefault(); dictCancel();
}, true);
