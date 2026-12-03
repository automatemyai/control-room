"use strict";
// What a write to a chat about one mail thread may carry: the pure checks (the Inbox calls in main/state-api.js, and
// any add-on door that takes the same writes). Node only. A thread is a conversation's uuid, lower-cased; null means
// the desk (no thread). A value that fails a check refuses the write whole; nothing here acts.

const { UUID_RE } = require("./deeplink");

// The composer's controls.
const MODELS = ["opus", "fable", "sonnet"];
const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 << 20;
const FILE_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const FILE_TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", heic: "image/heic", webp: "image/webp", pdf: "application/pdf",
  txt: "text/plain", csv: "text/csv" };

const threadId = (s) => (typeof s === "string" && UUID_RE.test(s) ? s.toLowerCase() : null);

// say: { thread: <uuid> | null (the desk), text: 1–4000 characters once trimmed } → the arguments for main, or null.
function sayArgs(b) {
  if (!b || typeof b !== "object" || typeof b.text !== "string" || b.text.length > 8000) return null;
  const thread = b.thread === null || b.thread === undefined ? null : threadId(b.thread);
  if (b.thread != null && !thread) return null;
  const text = b.text.trim();
  if (!text || text.length > 4000) return null;
  // files: the ids the upload door answered with for this message (at most MAX_FILES); a bad list refuses it whole.
  if (b.files !== undefined && b.files !== null) {
    if (!Array.isArray(b.files) || b.files.length > MAX_FILES || !b.files.every((x) => typeof x === "string" && FILE_ID_RE.test(x))) return null;
    if (b.files.length) return { thread, text, files: b.files.slice() };
  }
  return { thread, text };
}
// stop: { thread: <uuid> | null (the desk) }.
function stopArgs(b) {
  if (!b || typeof b !== "object") return null;
  const thread = b.thread === null || b.thread === undefined ? null : threadId(b.thread);
  return b.thread != null && !thread ? null : { thread };
}
// model: { thread: <uuid> | null (the desk), model: one of MODELS }.
function modelArgs(b) {
  const a = stopArgs(b);
  return a && typeof b.model === "string" && MODELS.includes(b.model) ? { thread: a.thread, model: b.model } : null;
}
// An attached file (the upload door: 10 MB, these types only). name: the file's own, path parts and control
// characters dropped; the type is told from its ending, never from what the page claims. → { thread, name, type } or null.
function uploadArgs({ thread, name, bytes }) {
  const t = thread === null || thread === undefined || thread === "" ? null : threadId(thread);
  if (thread != null && thread !== "" && !t) return null;
  const n = String(name ?? "").replace(/[\u0000-\u001f\u007f]/g, "").split(/[\\/]/).pop().trim().slice(-120);
  const ext = (/\.([A-Za-z0-9]{1,5})$/.exec(n) || [])[1];
  const type = ext ? FILE_TYPES[ext.toLowerCase()] : null;
  if (!n || !type || !Number.isInteger(bytes) || bytes < 1 || bytes > MAX_FILE_BYTES) return null;
  return { thread: t, name: n, type };
}

module.exports = { MODELS, MAX_FILES, MAX_FILE_BYTES, threadId, sayArgs, stopArgs, modelArgs, uploadArgs };
