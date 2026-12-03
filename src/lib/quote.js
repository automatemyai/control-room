"use strict";
// Quote-to-ask (ruled 2026-11-21 7:18 AM CST): text the user selects in a lane's chat becomes a quote in that lane's
// composer, ready for the user's question; the user's tap sends. Pure; the renderer loads it as a plain script (quoteask.js).

{ // block scope: the renderer loads several lib files as plain scripts in one global scope
const MAX_CHARS = 4000; // a whole-chat select-all stays a quote, not a wall

// The selected text as Markdown quote lines: blank runs fold to one empty quote line, trailing spaces go.
function quoteLines(sel) {
  let t = String(sel || "").replace(/\r\n?/g, "\n").replace(/ /g, " ").trim();
  if (!t) return "";
  if (t.length > MAX_CHARS) t = t.slice(0, MAX_CHARS).trimEnd() + " …";
  return t.split("\n").map((l) => l.trimEnd()).join("\n").replace(/\n{2,}/g, "\n\n")
    .split("\n").map((l) => (l ? "> " + l : ">")).join("\n");
}

// The draft after "Ask about this": the quote under anything the user had already typed, then a blank line for the user's question.
function withQuote(cur, sel) {
  const q = quoteLines(sel); if (!q) return null;
  const before = String(cur || "").replace(/\s+$/, "");
  return (before ? before + "\n\n" : "") + q + "\n\n";
}

// Where the button sits (fixed, page px) for a selection's box. The Mac: centered above the selection's top. The
// phone: under its bottom, because iOS draws its own Copy menu above the selection and it cannot be extended.
// Kept inside the view (and the log's box) with a margin; flips to the other side when there is no room.
function place(rect, view, { touch = false, w = 120, h = 30, gap = 8, margin = 8 } = {}) {
  const below = () => rect.bottom + gap + (touch ? 18 : 0); // the phone: clear of the selection's end handle
  const above = () => rect.top - gap - h;
  let top = touch ? below() : above();
  if (touch && top + h > view.bottom - margin) top = above();
  else if (!touch && top < view.top + margin) top = below();
  top = Math.min(Math.max(top, view.top + margin), view.bottom - margin - h);
  const mid = (rect.left + rect.right) / 2;
  const left = Math.min(Math.max(mid - w / 2, view.left + margin), view.right - margin - w);
  return { left: Math.round(left), top: Math.round(top) };
}

const api = { quoteLines, withQuote, place, MAX_CHARS };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRQuote = api;
}
