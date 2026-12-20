"use strict";
// A long message is never typed (field report 2026-12-20 6:25 AM CST, the Laptop: a pasted web page, 5,317 characters,
// stopped as "its input box changed while typing" with the box showing 250 of them; on the desk 12-19 11:40 PM a keeper's
// 3,440-byte message was refused four times). Typing is measured whole only up to 1,200 characters (composer.js
// TYPE_CHUNK note), so a longer one is saved as a file and the lane is typed one short line naming it, as page notes
// do (pagenotes.js pointer). A leading "[Control Room · …]" label stays typed as line 1: the project's hooks read it there.

const LONG_AT = 1200;
const LABEL = /^(\[Control Room · [^\]\n]*\]|\[button:[^\]\n]*\])\r?\n/;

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

module.exports = { LONG_AT, split, pointer, shorten };
