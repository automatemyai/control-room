"use strict";
// Value boxes (SPEC "Run and Copy", Values to copy), both doors: which markdown paragraphs and list items are only
// one inline code span, the value an agent hands the user to paste (an address, a key, an ID). md.js draws those as a
// box with Copy; any other inline code copies on a click (run.js). Works on marked's tokens; test/codevalue.test.js.

{
// A whitespace-only text token (a soft space around the span) doesn't count as other content.
const blank = (t) => t && (t.type === "text" || t.type === "space") && !String(t.raw ?? t.text ?? "").trim();

// Inline tokens → the code span's text when it is the only content, else null. Never an empty value.
function loneCode(tokens) {
  if (!Array.isArray(tokens)) return null;
  const real = tokens.filter((t) => !blank(t));
  if (real.length !== 1 || real[0].type !== "codespan") return null;
  const v = String(real[0].text ?? "");
  return v.trim() ? v : null;
}

// A list item whose only content is one code span (a tight item's text, or a loose item's one paragraph). A task item
// (its checkbox) or an item with a nested list is never a value.
function loneItemCode(item) {
  if (!item || item.task || !Array.isArray(item.tokens)) return null;
  const real = item.tokens.filter((t) => !blank(t));
  if (real.length !== 1 || (real[0].type !== "text" && real[0].type !== "paragraph")) return null;
  return loneCode(real[0].tokens);
}

const api = { loneCode, loneItemCode };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRCodeValue = api;
}
