"use strict";
// Reads Claude Code's input box from `tmux capture-pane -p -e` output (escape codes kept, so the dim
// placeholder text a fresh session shows can be told apart from typed text). Pure; used before every
// keystroke the app sends, so the app only types into an input box and never into a dialog or menu.
//
// The idle box at the bottom of a Claude Code screen (2.1.x, measured 2026-11-04):
//   ──────── (top rule; may carry a label)
//   ❯<NBSP>                     ← empty; or ❯<NBSP><dim>Try "…"</dim> placeholder; or typed text
//     continuation lines        ← multi-line input
//   ────────                    (bottom rule, rule characters only)
//   ⏵⏵ auto mode on (shift+tab to cycle)   ← footer, sometimes more lines (suggestions, tasks)
// A permission or question dialog has "❯ 1. Yes"-style lines with no rule directly above: never a box.

const NBSP = / /g;
const ESC = /\x1b\[([0-9;?]*)([ -/]*)([@-~])/g;
const FOOTER_MAX = 14; // lines allowed below the bottom rule (footer, slash-command suggestions)

function plain(line) {
  return String(line).replace(ESC, "").replace(/\x1b[^[]/g, "").replace(NBSP, " ");
}

// Visible, non-dim, non-space characters in one line with SGR codes.
function typedChars(line) {
  let dim = false, out = "", last = 0;
  const s = String(line);
  ESC.lastIndex = 0;
  for (let m; (m = ESC.exec(s));) {
    if (!dim) out += s.slice(last, m.index);
    last = ESC.lastIndex;
    if (m[3] !== "m") continue;
    const ps = m[1] === "" ? ["0"] : m[1].split(";");
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p === "38" || p === "48" || p === "58") { i += ps[i + 1] === "5" ? 2 : ps[i + 1] === "2" ? 4 : 0; continue; }
      if (p === "0" || p === "" || p === "22") dim = false;
      else if (p === "2") dim = true;
    }
  }
  if (!dim) out += s.slice(last);
  return out.replace(NBSP, " ").replace(/\s+/g, "");
}

const isFullRule = (p) => /^\s*─{8,}\s*$/.test(p);
const isTopRule = (p) => /^\s*─{4,}/.test(p);

// → { found, empty, text, typed, rows, clipped? } — found: the input box is on screen and is the last thing above the footer.
// typed: the box's typed characters with all whitespace removed (dim placeholder text left out), which the
// composer compares with what it has typed so far before every chunk. rows: the box's screen rows (❯ row to the
// bottom rule): a box at its height cap (boxCap) may be scrolled, its first lines off the top. clipped (only when true):
// no bottom rule on screen, so the box's last lines may be below the pane's last row and `typed` only its start.
const CARD_ROWS = 8, DIGIT_CARD = /\b\d\s+to\s+\S+.*·.*\b\d\s+to\s+\S+/;
function inputBox(screen) {
  const raw = String(screen ?? "").split("\n");
  while (raw.length && !plain(raw[raw.length - 1]).trim()) raw.pop();
  const p = raw.map(plain);
  let i = -1;
  for (let k = p.length - 1; k >= 0; k--) if (p[k].trimStart().startsWith("❯")) { i = k; break; }
  const none = { found: false, empty: false, text: "", typed: "", rows: 0 };
  if (i < 1 || !isTopRule(p[i - 1])) return none;
  // A card above the box that answers single digits ("1 to review · 2 to send · 0 to dismiss", the feedback-draft card,
  // H's pane 2026-11-11 9:52 AM CST) takes the keys while the box stays empty, and a digit in the user's text would act on
  // it: treated as a dialog, so nothing is typed.
  if (p.slice(Math.max(0, i - 1 - CARD_ROWS), i - 1).some((l) => DIGIT_CARD.test(l))) return { ...none, card: true };
  let j = -1;
  for (let k = i + 1; k < p.length; k++) if (isFullRule(p[k])) { j = k; break; }
  // Clipped: something tall above the box (Claude Code's "Bug report drafted" card, measured on H's 24-row pane
  // 2026-11-10) pushes its bottom rule and footer below the pane's last row. The box then runs to the screen's end.
  if (j < 0) j = p.length;
  if (p.length - 1 - j > FOOTER_MAX) return none;
  const first = raw[i].slice(raw[i].indexOf("❯") + 1);
  const typed = typedChars(first) + p.slice(i + 1, j).join("").replace(/\s+/g, "");
  const text = [plain(first).trim(), ...p.slice(i + 1, j).map((l) => l.trim())].join("\n").trim();
  return { found: true, empty: typed === "", text: typed === "" ? "" : text, typed, rows: j - i, ...(j === p.length ? { clipped: true } : {}) };
}

// The digit card inputBox refuses (its `card`), read for the app's own card: → { lines[], options[{n, word}] } or null.
// lines: the card's text above its digit line, box edges dropped; options: "2 to send" → { n: 2, word: "send" }.
function digitCard(screen) {
  const p = String(screen ?? "").split("\n").map(plain);
  while (p.length && !p[p.length - 1].trim()) p.pop();
  let i = -1;
  for (let k = p.length - 1; k >= 0; k--) if (p[k].trimStart().startsWith("❯")) { i = k; break; }
  if (i < 1 || !isTopRule(p[i - 1])) return null;
  const from = Math.max(0, i - 1 - CARD_ROWS);
  let d = -1;
  for (let k = i - 2; k >= from && d < 0; k--) if (DIGIT_CARD.test(p[k])) d = k;
  if (d < 0) return null;
  const strip = (l) => l.replace(/^\s*[│╭╰]/, "").replace(/[│╮╯]\s*$/, "").trim();
  const edge = (l) => !strip(l) || /^─+$/.test(strip(l));
  let a = d;
  while (a > from && !edge(p[a - 1])) a--;
  const options = [...p[d].matchAll(/\b(\d)\s+to\s+([^·│]+)/g)].map((m) => ({ n: Number(m[1]), word: m[2].trim() }));
  return { lines: p.slice(a, d).map(strip), options };
}

// Claude Code 2.1.x shows at most max(3, floor(pane rows / 2) - 5) rows of its input box and scrolls it to keep the
// cursor in view (its text input's maxVisibleLines, read from the 2.1.283 bundle 2026-11-05): a longer message's
// first lines leave the screen, and the ❯ moves down onto the first row still shown (a 24-row pane: 7 rows).
// null when the pane's height is unknown.
const BOX_MIN_ROWS = 3;
function boxCap(paneRows) {
  const h = Number(paneRows);
  return Number.isFinite(h) && h > 0 ? Math.max(BOX_MIN_ROWS, Math.floor(h / 2) - 5) : null;
}

// The fewest rows `text` can take in a box `width` columns wide (the pane's width less the 2-column "❯ " / indent):
// each line at least ceil(length / room) rows, since word wrap only adds rows. 0 when the width is unknown.
function rowsAtLeast(text, width) {
  const room = Number(width) - 2;
  if (!Number.isFinite(room) || room < 10) return 0;
  return String(text ?? "").split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(Array.from(l).length / room)), 0);
}

// May this box be scrolled (its top lines off screen)? At its height cap, or when the box shows fewer rows than our
// text must take (`need`, rowsAtLeast): Claude Code also shrinks the box below its cap when something above it takes
// the room (H's 24-row pane, 2026-11-11 9:41 AM CST: under a feedback card the box showed 1 row of a 4-row send, stop
// log "rows 1 cap 7 box 59 ours 235 same 0", and the send stopped and could not take its text back). Cap unknown: at
// least BOX_MIN_ROWS rows and no shorter than the tallest it has been during this send (`tallest`).
function mayScroll(box, cap, tallest = 0, need = 0) {
  if (!box || !box.found) return false;
  if (need > box.rows) return true;
  if (cap) return box.rows >= cap;
  return box.rows >= BOX_MIN_ROWS && box.rows >= tallest;
}

// Where a box stands against `text`, which our keys typed: → { m, k } or null. m: how many of text's non-space characters
// the box shows from the start, k: the matching length of text (through the blank space after it). The box must show
// exactly text's first m non-space characters, or, when it may be scrolled, a run of them ending at m (the largest such
// m, at most `upTo`). null: something else is in the box. Whitespace is ignored on both sides (wrapping, indents).
// rows (the box's screen rows): a scrolled box showing only blank rows is all of text when text ends in that many
// blank lines (ruled 2026-11-12 11:06 AM CST, lane F: pasted text with a run of blank lines stopped every send at
// "rows 7 cap 7 box 0 ours 22"; one row of slack for how Claude Code draws the cursor row).
function ourPart(boxTyped, text, scrolled, upTo = Infinity, rows = 0) {
  const t = String(text ?? ""), b = String(boxTyped ?? "");
  const sq = t.replace(/\s+/g, "");
  const bound = Math.min(upTo, sq.length);
  let m = -1;
  if (sq.startsWith(b) && b.length <= bound) m = b.length;
  if (scrolled && b) {
    const at = sq.lastIndexOf(b, bound - b.length);
    if (at >= 0) m = Math.max(m, at + b.length);
  }
  if (scrolled && !b && rows > 0 && sq.length <= upTo && (t.match(/\s*$/)[0].match(/\n/g) || []).length >= rows - 1) m = sq.length;
  if (m < 0) return null;
  if (m === sq.length) return { m, k: t.length };
  let k = 0;
  for (let seen = 0; ; k++) if (!/\s/.test(t[k]) && seen++ === m) break; // k: text's (m+1)-th non-space character
  return { m, k };
}

// Permission mode from the footer: "⏵⏵ auto mode on", "⏵⏵ accept edits on", "⏸ plan mode on",
// "⏸ manual mode on", "bypass permissions on". null when no footer says (unknown).
function modeFromScreen(screen) {
  const lines = String(screen ?? "").split("\n").map(plain).filter((l) => l.trim()).slice(-FOOTER_MAX);
  for (let k = lines.length - 1; k >= 0; k--) {
    const l = lines[k];
    if (/auto mode on/i.test(l)) return "auto";
    if (/accept edits on/i.test(l)) return "acceptEdits";
    if (/plan mode on/i.test(l)) return "plan";
    if (/manual mode on/i.test(l)) return "default";
    if (/bypass permissions on/i.test(l)) return "bypassPermissions";
  }
  return null;
}

// Typing: one -l chunk per line, Ctrl+J between lines (Claude Code's newline key; Enter would submit).
// Invisible format characters (Unicode Cf) a terminal draws as "\ufffd", so the box never matches what we typed and the
// send stops partway: a phone number copied from Messages comes wrapped in U+202A/U+202C (ruled 2026-11-12 1:28 PM
// CST, a paste to the Assistant: stop log "box 106 ours 106 same 91"). Dropped before typing; they show nothing anyway.
// U+200D stays: it joins emoji.
const INVISIBLE = /(?!\u200d)\p{Cf}/gu;
function dropInvisible(text) { return String(text ?? "").replace(INVISIBLE, ""); }

function keystrokesFor(text) {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  const steps = [];
  lines.forEach((line, n) => {
    if (n > 0) steps.push({ key: "C-j" });
    if (line) steps.push({ literal: line });
  });
  return steps;
}

// The tmux calls that type `s` literally into `target`. tmux reads an argument ending in ";" as a command separator and
// drops that ";" (a backslash before it is eaten too), so trailing semicolons go as hex key codes instead (-H 3b);
// measured 2026-11-10 on tmux 3.7c. Lane G's run note ended a line with ";": the box never matched and the note
// retried 164 times (ruled 2026-11-10 9:11 PM CST, "G still saying it has text in the box").
function literalKeys(target, s) {
  const body = String(s ?? "").replace(/;+$/, ""), semis = String(s ?? "").length - body.length;
  return [...(body ? [["send-keys", "-t", target, "-l", "--", body]] : []), ...(semis ? [["send-keys", "-t", target, "-H", ...Array(semis).fill("3b")]] : [])];
}

module.exports = { inputBox, digitCard, modeFromScreen, keystrokesFor, dropInvisible, literalKeys, plain, boxCap, mayScroll, rowsAtLeast, ourPart };
