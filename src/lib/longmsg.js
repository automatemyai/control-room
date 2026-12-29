"use strict";
// A long message is never typed (field report 2026-12-20 6:25 AM CST, the Laptop: a pasted web page, 5,317 characters,
// stopped as "its input box changed while typing" with the box showing 250 of them; on the desk 12-19 11:40 PM a keeper's
// 3,440-byte message was refused four times). Typing is measured whole only up to 1,200 characters (composer.js
// TYPE_CHUNK note), so a longer one is saved as a file and the lane is typed one short line naming it, as page notes
// do (pagenotes.js pointer). A leading "[Switchboard · …]" label stays typed as line 1: the project's hooks read it there.

const LONG_AT = 1200;
const LABEL = /^(\[(?:Control Room|Switchboard) · [^\]\n]*\]|\[button:[^\]\n]*\])\r?\n/;

// text: what would be typed (tag line included). → null (short: type it as it is) or { head, body }: head, the label line
// to keep typed ("" when none); body, what goes in the file.
function split(text, at = LONG_AT) {
  const t = String(text ?? "");
  if (t.length <= at) return null;
  const m = LABEL.exec(t);
  const head = m ? m[1] : "";
  const body = (m ? t.slice(m[0].length) : t).replace(/^\s+/, "");
  return body ? { head, body } : null;
}

// The line typed in its place. path: as typed (uploads.promptPath).
function pointer(head, chars, path) {
  const line = `My message is ${Number(chars).toLocaleString("en-US")} characters, so it is in this file. Read it all:\n${path}`;
  return head ? `${head}\n${line}` : line;
}

// text → what to type: text itself when short, else the pointer after save(name, bytes) → path wrote the body.
function shorten(text, save, at = LONG_AT) {
  const s = split(text, at);
  if (!s) return text;
  const path = save("message.txt", Buffer.from(s.body, "utf8"));
  return pointer(s.head, s.body.length, path);
}

// The other way, for his chat only (field report 2026-12-20 6:35 AM CST: the pointer line read as words he never typed):
// a message that is exactly a pointer → the label line kept, then the file's text, when read(path) gives text of the
// length the pointer states. Anything else, or a file that cannot be read, → text unchanged.
const POINTER = /^(?:(\[(?:Control Room|Switchboard) · [^\]\n]*\]|\[button:[^\]\n]*\])\r?\n)?My message is ([\d,]{1,12}) characters, so it is in this file\. Read it all:\r?\n(\/[^\r\n\0]{1,4095})\s*$/;
function expand(text, read) {
  const m = typeof text === "string" ? POINTER.exec(text) : null;
  if (!m) return text;
  let body = null;
  try { body = read(m[3]); } catch { body = null; }
  if (typeof body !== "string" || !body || body.length !== Number(m[2].replace(/,/g, ""))) return text;
  return m[1] ? `${m[1]}\n${body}` : body;
}

// A pointer still standing after expand (its file is gone, or is on another Mac): never shown as his words (his 2026-12-29
// report: he took the line for another agent writing as him). ref(path) → a line that draws the file's card, or null.
function label(text, ref = () => null) {
  const m = typeof text === "string" ? POINTER.exec(text) : null;
  if (!m) return text;
  const card = ref(m[3]);
  return (m[1] ? `${m[1]}\nA long message` : "You sent a long message") + (card ? `\n\n${card}` : "");
}

module.exports = { LONG_AT, split, pointer, shorten, expand, label };
