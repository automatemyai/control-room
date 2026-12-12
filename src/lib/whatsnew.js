"use strict";
// Settings › About's "What's new" (SPEC "Settings menu" › About): src/keeper/whats-new.md read for the user of THIS
// Mac. Pure; main reads the file (state-api.js whatsNew) and both doors draw what this returns.

{
// The file → [{ v, lines: [{ tag, text }] }], newest first as written. A line that is no tagged bullet is dropped.
function parse(text) {
  return String(text || "").split(/^## /m).slice(1).map((s) => {
    const [head, ...rest] = s.split("\n");
    const lines = rest.map((l) => /^- \[([^\]]+)\] (\S.*)$/.exec(l.trim())).filter(Boolean).map((m) => ({ tag: m[1], text: m[2].trim() }));
    return { v: head.trim(), lines };
  }).filter((s) => /^\d+\.\d+\.\d+$/.test(s.v));
}

const num = (v) => String(v).split(".").map(Number);
// a − b by version number (three parts); a string that is no version sorts as 0.0.0.
function cmp(a, b) {
  const x = num(a), y = num(b);
  for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
  return 0;
}

// The tags that touch every user (the keeper's guide, README § What's new, filters the same way).
const ALWAYS = ["everyone", "accounts", "settings", "self-clear", "lean start"];
// Does a line touch this Mac's user? addons: the add-ons turned on; phone: a phone address is set.
function touches(tag, { addons = [], phone = false } = {}) {
  if (ALWAYS.includes(tag)) return true;
  if (tag === "phone") return !!phone;
  const m = /^addon:(.+)$/.exec(tag);
  return !!m && addons.includes(m[1]);
}

// What About shows: the versions up to the running one (none newer: a source copy's file can be ahead of the app that
// runs), each with only the lines that touch this user, a version left empty dropped, at most `max` versions.
// version "" (unknown): every version in the file. → [{ v, lines: [text] }]
function news(text, { version = "", addons = [], phone = false, max = 12 } = {}) {
  const ok = /^\d+\.\d+\.\d+$/.test(version);
  return parse(text).filter((s) => !ok || cmp(s.v, version) <= 0)
    .map((s) => ({ v: s.v, lines: s.lines.filter((l) => touches(l.tag, { addons, phone }) && l.text !== "Fixes only.").map((l) => l.text) }))
    .filter((s) => s.lines.length).slice(0, max);
}

// One line → html: `code` spans kept as <code>, everything else escaped. esc: the page's own escaper.
function wnLineHtml(text, esc) {
  return String(text).split(/(`[^`]+`)/).map((p) => (/^`[^`]+`$/.test(p) ? `<code>${esc(p.slice(1, -1))}</code>` : esc(p))).join("");
}

// One line as the About page shows it: its first sentence, and the rest ("" when it is one sentence), which the page
// keeps folded until the line is tapped. A sentence ends at . ! or ? (a closing quote or bracket after it kept) before
// a space and a capital, a quote or a code span; never inside a code span.
function wnSplit(text) {
  const s = String(text == null ? "" : text), re = /[.!?]["”)]?\s+(?=[A-Z`"“])/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const at = m.index + m[0].length;
    if ((s.slice(0, at).match(/`/g) || []).length % 2 === 0) return [s.slice(0, at).trimEnd(), s.slice(at)];
  }
  return [s, ""];
}

const api = { parse, cmp, touches, news, lineHtml: wnLineHtml, split: wnSplit };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRWhatsNew = api;
}
