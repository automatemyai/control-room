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
// A box scrolled past its height cap: the top rule names the rows above ("─── ↑ 1 more ───"), the bottom one the rows below.
const IMAGE_CHIP = /\[Image#\d+\]/g; // whitespace already gone from what it is matched against
const SCROLLED_TOP = /^\s*─+\s*↑\s*\d+\s+more\b.*─\s*$/, SCROLLED_END = /^\s*─+\s*↓\s*\d+\s+more\b.*─\s*$/;

const MENU_ROW = /^\s+❯\s/;
const CARD_ROWS = 8, DIGIT_CARD = /\b\d\s+to\s+\S+.*·.*\b\d\s+to\s+\S+/;
// The keys line of a framed card, read from its inner lines joined (the line wraps on an 80-column pane): two or more
// "<digit or Esc> to <word>" joined by "·". 2.1.322's first state (H's pane 2026-12-04 10:03 PM CST):
// "Send without reviewing (full draft + env, no transcript)? 2 to send · Esc to" / "back"; after Esc the older
// "1 to review · 2 to send · 0 to dismiss".
const CARD_KEYS = /\b(?:\d|Esc)\s+to\s+\S+(?:\s*·\s*(?:\d|Esc)\s+to\s+\S+)+/;
const CARD_FRAME_MAX = 16;
const stripEdge = (l) => l.replace(/^\s*[│╭╰]/, "").replace(/[│╮╯]\s*$/, "").trim();

// The framed card (╭ … ╯) whose bottom edge is the last non-blank line before row `end` of plain lines p:
// → { a, d } (its first and last inner rows) or null.
function frameAbove(p, end) {
  let b = end - 1;
  while (b >= 0 && !p[b].trim()) b--;
  if (b < 1 || !/^\s*╰─+╯\s*$/.test(p[b])) return null;
  for (let k = b - 1; k >= Math.max(0, b - 1 - CARD_FRAME_MAX); k--) if (/^\s*╭─+╮\s*$/.test(p[k])) return k + 1 < b ? { a: k + 1, d: b - 1 } : null;
  // The top edge scrolled off: the card runs from the screen's first row.
  return null;
}

// The digit card at the bottom of plain lines p, wherever the box under it is: → { from, to, keys } or null.
// Above an idle box (❯ under a top rule), or with the box pushed below the pane's last row by a tall card (the screen
// then ends in the box's top rule, often named: "──── H: Switchboard ─", 2.1.322 on a 24-row pane).
// from/to: the card's text rows; keys: its keys text (one row, or the frame's inner rows joined).
function cardAt(p) {
  let i = -1;
  for (let k = p.length - 1; k >= 0; k--) if (p[k].trimStart().startsWith("❯")) { i = k; break; }
  let rule = -1;
  if (i >= 1 && isTopRule(p[i - 1])) rule = i - 1;
  else if (p.length && isTopRule(p[p.length - 1]) && !/[❯]/.test(p[p.length - 1])) rule = p.length - 1;
  if (rule < 0) return null;
  const f = frameAbove(p, rule);
  if (f) {
    const inner = p.slice(f.a, f.d + 1).map(stripEdge);
    // The keys text starts on the last inner row that has a "N to" or "Esc to" and may run onto the rows below it.
    for (let k = inner.length - 1; k >= 0; k--) {
      if (!/\b(?:\d|Esc)\s+to\b/.test(inner[k])) continue;
      const joined = inner.slice(k).join(" ").replace(/\s+/g, " ");
      const m = joined.match(CARD_KEYS);
      if (m) return { from: f.a, to: f.a + k, keys: m[0] };
    }
  }
  // Unframed (never measured; kept from 2026-11-11): only when its keys row is the last words above the box and starts
  // with a key. A reply that merely MENTIONS "1 to review · 2 to send" (or any prompt words) sits higher, or inside a
  // sentence, and is never a card (field report 2026-12-08: a send held behind a phantom prompt at an empty box).
  let k = rule - 1;
  while (k >= 0 && !p[k].trim()) k--;
  if (k >= 0 && rule - k <= CARD_ROWS && DIGIT_CARD.test(p[k]) && /^(?:\d|Esc)\s+to\s/.test(stripEdge(p[k]))) {
    const from = Math.max(0, rule - CARD_ROWS);
    let a = k;
    while (a > from && stripEdge(p[a - 1]) && !/^─+$/.test(stripEdge(p[a - 1]))) a--;
    return { from: a, to: k, keys: p[k] };
  }
  return null;
}

// → { found, empty, text, typed, rows, clipped? } — found: the input box is on screen and is the last thing above the footer.
// typed: the box's typed characters with all whitespace removed (dim placeholder text left out), which the
// composer compares with what it has typed so far before every chunk. rows: the box's screen rows (❯ row to the
// bottom rule): a box at its height cap (boxCap) may be scrolled, its first lines off the top. clipped (only when true):
// no bottom rule on screen, so the box's last lines may be below the pane's last row and `typed` only its start.
function inputBox(screen) {
  const raw = String(screen ?? "").split("\n");
  while (raw.length && !plain(raw[raw.length - 1]).trim()) raw.pop();
  const p = raw.map(plain);
  const none = { found: false, empty: false, text: "", typed: "", rows: 0 };
  // A card above the box that answers single digits ("1 to review · 2 to send · 0 to dismiss", the feedback-draft card,
  // H's pane 2026-11-11 9:52 AM CST) takes the keys while the box stays empty, and a digit in the user's text would act on
  // it: treated as a dialog, so nothing is typed. Also when the card pushed the box below the pane (cardAt).
  if (cardAt(p)) return { ...none, card: true };
  // A scrolled box (2.1.337, measured 2026-12-08 on a scratch 80×24 pane): its top rule reads "─── ↑ 1 more ───" and
  // NO row has the ❯ (it scrolled off with the first line). Before, every long send stopped here as "a prompt opened"
  // (field report 2026-12-08: 1,655 characters stopped at ~340, the box's 7-row cap; 3 of 3 on the scratch pane).
  // Read from the bottom: the box's ❯ sits right under its top rule. A ❯ row that does not is TYPED text (H's pane
  // 2026-12-09 10:23 AM CST: a pasted capture's "  ❯ /rename …" line, the box scrolled; read as no box, every send of it
  // stopped as "a prompt"), so the search goes on up through the box's text, never past another full rule.
  let i = -1, s = -1, passed = false;
  for (let k = p.length - 1; k >= 0; k--) {
    if (SCROLLED_TOP.test(p[k])) { s = k; break; }
    // A menu under the box (2.1.358, measured 2026-12-29: "/", "@a", ":smile") marks its picked row "  ❯ /compact …", indented,
    // right under the box's bottom rule at the pane's edge. Read as the box, it stopped every /command typed. Not the box: go on up.
    if (k >= 1 && MENU_ROW.test(p[k]) && isFullRule(p[k - 1]) && !/^\s/.test(p[k - 1])) { k--; continue; }
    if (p[k].trimStart().startsWith("❯")) {
      if (i < 0) i = k;
      if (k >= 1 && (isTopRule(p[k - 1]) || SCROLLED_TOP.test(p[k - 1]))) { i = k; break; }
      passed = true;
    } else if (passed && isFullRule(p[k]) && !/^\s/.test(p[k])) break; // an indented rule is the box's typed text
  }
  let top, first;
  if (s >= 0) { top = s; first = ""; }
  else if (i >= 1 && (isTopRule(p[i - 1]) || SCROLLED_TOP.test(p[i - 1]))) { top = i - 1; first = raw[i].slice(raw[i].indexOf("❯") + 1); }
  else return none;
  const from = s >= 0 ? s + 1 : i + 1; // the rows after the ❯ row (or after the scrolled rule: all of them)
  let j = -1;
  // The bottom rule starts at the pane's edge; the box's own rows are indented two, so an indented rule is TYPED text
  // (H's pane 2026-12-09 10:47 AM CST: a pasted capture's "  ──────" line ended the box early; every read said
  // "lag" and the send retried every 8 s). An indented rule counts only when the top rule is indented too.
  const edge = (p[top].match(/^\s*/) || [""])[0].length;
  for (let k = from; k < p.length; k++) if ((isFullRule(p[k]) || SCROLLED_END.test(p[k])) && p[k].match(/^\s*/)[0].length <= edge) { j = k; break; }
  // Clipped: something tall above the box (Claude Code's "Bug report drafted" card, measured on H's 24-row pane
  // 2026-11-10) pushes its bottom rule and footer below the pane's last row. The box then runs to the screen's end.
  if (j < 0) j = p.length;
  if (p.length - 1 - j > FOOTER_MAX) return none;
  // An image chip ("[Image #1]") is Claude Code's, not typed: 2.1.337 adds one, at the box's start, as soon as an image
  // file's path is typed (measured 2026-12-08 on a scratch pane: "Testing\n\n<path>.png" → "[Image #1] Testing" + the
  // path). Read as ours-plus-other, it stopped every send carrying a picture ("box = ours + 9", the stop log). Left out
  // of typed; a box holding only chips is still not empty (a send clears it first).
  const all = typedChars(first) + p.slice(from, j).join("").replace(/\s+/g, "");
  const typed = all.replace(IMAGE_CHIP, "");
  const text = [plain(first).trim(), ...p.slice(from, j).map((l) => l.trim())].join("\n").trim();
  // hidden: the rows the box's own rules say are scrolled out of view ("↑ 4 more" above, "↓ N more" below; 2.1.337).
  const count = (l) => { const m = /[↑↓]\s*(\d+)\s+more\b/.exec(l || ""); return m ? Number(m[1]) : 0; };
  const hidden = count(SCROLLED_TOP.test(p[top]) ? p[top] : "") + (j < p.length && SCROLLED_END.test(p[j]) ? count(p[j]) : 0);
  return { found: true, empty: all === "", text: all === "" ? "" : text, typed, rows: j - top - 1, ...(hidden ? { hidden } : {}),
    ...(all !== typed ? { chips: true } : {}),
    ...(j === p.length ? { clipped: true } : {}), ...(SCROLLED_TOP.test(p[top]) ? { scrolled: true } : {}) };
}

// The box inputBox could not find, read as OURS when its last rows are the end of what Switchboard typed (squashed).
// Text we typed is never a prompt, whatever it quotes (Integrator's ask 2026-12-09 10:24 AM CST: pasted captures holding a
// dialog's rows, a "❯ /rename" line or a rule, read as "a prompt opened" and every send of them stopped). Needs the box's
// bottom rule at the pane's edge (a dialog draws none) with at most FOOTER_MAX rows under it, and the rows above it back to
// the nearest edge rule matching the end of `text`: at least TAIL_MIN characters, or all of it. → { rows, m } or null.
const TAIL_MIN = 16;
function tailOurs(screen, text) {
  const sq = String(text ?? "").replace(/\s+/g, "");
  if (!sq) return null;
  const p = String(screen ?? "").split("\n").map(plain);
  while (p.length && !p[p.length - 1].trim()) p.pop();
  const edgeRule = (l) => (isFullRule(l) || SCROLLED_END.test(l) || SCROLLED_TOP.test(l)) && !/^\s/.test(l);
  let j = -1;
  for (let k = p.length - 1; k >= Math.max(0, p.length - 1 - FOOTER_MAX); k--) if (isFullRule(p[k]) && !/^\s/.test(p[k]) || SCROLLED_END.test(p[k]) && !/^\s/.test(p[k])) { j = k; break; }
  if (j < 1) return null;
  let got = "", best = null;
  for (let k = j - 1; k >= 0 && !edgeRule(p[k]); k--) {
    if (/^!/.test(p[k])) return null; // the box in shell mode ("! echo hi"): Enter would RUN it, so it is never ours to send
    const next = p[k].replace(/\s+/g, "") + got;
    if (!sq.endsWith(next)) break;
    got = next;
    if (got && (got.length >= Math.min(TAIL_MIN, sq.length))) best = { rows: j - k, m: got.length };
  }
  return best;
}

// The digit card inputBox refuses (its `card`), read for the app's own card: → { lines[], options[{n, word} | {esc, word}] }
// or null. lines: the card's text above its keys, box edges dropped; options: "2 to send" → { n: 2, word: "send" },
// "Esc to back" → { esc: true, word: "back" }.
function digitCard(screen) {
  const p = String(screen ?? "").split("\n").map(plain);
  while (p.length && !p[p.length - 1].trim()) p.pop();
  const c = cardAt(p);
  if (!c) return null;
  const options = [...c.keys.matchAll(/\b(\d|Esc)\s+to\s+([^·│]+)/g)].map((m) => (m[1] === "Esc" ? { esc: true, word: m[2].trim() } : { n: Number(m[1]), word: m[2].trim() }));
  // The keys row's own text before its keys ("Send without reviewing (…)?") is part of the card's words.
  const lead = stripEdge(p[c.to]).split(/\b(?:\d|Esc)\s+to\s/)[0].trim();
  return { lines: [...p.slice(c.from, c.to).map(stripEdge), ...(lead ? [lead] : [])], options };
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
  if (box.scrolled || need > box.rows) return true;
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
// Before Enter: does this box hold ALL of `text`, not only its end? A box showing a run of our text that ends at its end
// passes ourPart when it may be scrolled, and so did a box whose start had gone (field report 2026-12-08 4:06 PM CST,
// the laptop's keeper: a ~600-character send arrived cut mid-word, no "Not sent"; mayScroll's `need > rows` let the
// tail alone pass). Whole = the box shows all of it from its start; or its rules count rows out of view ("↑ N more")
// and shown + hidden rows reach what text must take (rowsAtLeast, a lower bound; width unknown: the count alone); or,
// with no count drawn (before 2.1.337), the box is at its height cap (cap unknown: mayScroll's own rule, never `need`).
function wholeIn(box, text, cap, width, tallest = 0) {
  const sq = String(text ?? "").replace(/\s+/g, "");
  if (box.typed === sq) return true;
  if (box.scrolled) return (box.hidden || 0) + box.rows >= rowsAtLeast(text, width);
  return mayScroll({ ...box, found: true, scrolled: false }, cap, tallest);
}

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
// Also composed (NFC): Claude Code's box joins a letter and its accent mark into one character ("e" + U+0301 → "é"),
// so a decomposed paste never matched and every send stopped (ruled 2026-12-19 11:25 PM CST, the laptop's "home": a
// copied web page's text, stop log "hidden 54 cap 7 box 143 ours 994 same 0"; measured on 2.1.352 the same night).
const INVISIBLE = /(?!\u200d)\p{Cf}/gu;
function dropInvisible(text) { return String(text ?? "").replace(INVISIBLE, "").normalize("NFC"); }

// What to type so that Enter sends `body` as his words (all measured on Claude Code 2.1.358, 2026-12-29, a scratch pane):
// - "!" first turns the box into a shell line and Enter RUNS it; with one space before it, it arrives as words.
// - "?" alone toggles the shortcuts help and never reaches the box; "? " in one burst is text.
// - "/" alone opens the command menu, whose top command Enter would run; " /" is text.
// - text ending in "@name" or ":word" leaves a menu open, and Enter picks from it; a trailing space closes it.
// - "see /co" draws a grey guess into the box ("/copy"), so the box never matches; a trailing space removes it.
// - a last "\\" makes Enter a new line; a trailing space ends that.
// Claude Code trims the trailing space. A lone /command goes untouched: its menu is how it runs (menuPick).
const LONE_COMMAND = /^\/[A-Za-z][\w:-]*$/;
const MENU_END = /(?:^|\s)@\S*$|:[^\s:]+$|\\$/, GUESS_END = /(?:^|\s)\/[\w:-]*$/;
function asWords(body, { command = true } = {}) {
  const t = String(body ?? "");
  if (command && LONE_COMMAND.test(t)) return t;
  const lines = t.split("\n"), last = lines.length - 1;
  const isCmd = command && /^\/[A-Za-z]/.test(t);
  const out = lines.map((l, n) => ((n === 0 && l === "?") || (GUESS_END.test(l) && !(n === 0 && isCmd)) || (n === last && MENU_END.test(l)) ? l + " " : l)).join("\n");
  return /^!/.test(t) || lines[0] === "/" || (!command && t.startsWith("/")) ? " " + out : out;
}
// A message that is only one of these closes Claude Code, a space before it or not ("exit" measured 2026-12-29; the rest
// are its other quit words, not tried). Any case: a phone capitalizes the first letter.
const QUIT_WORD = /^(?:exit|quit|:q!?|:wq!?)$/i;
const quitWord = (text) => QUIT_WORD.test(String(text ?? "").trim());

// The command Enter would run from the menu under the box, when the box holds a lone /word: → its row's text, "" when the menu
// says no command matches (Enter then only prints "Unknown command"), or null (no menu).
function menuPick(screen) {
  const p = String(screen ?? "").split("\n").map(plain);
  for (let k = p.length - 1; k >= 1; k--) if (MENU_ROW.test(p[k]) && isFullRule(p[k - 1]) && !/^\s/.test(p[k - 1])) return p[k].replace(/^\s+❯\s+/, "").trim();
    else if (/^\s+No commands match "/.test(p[k]) && isFullRule(p[k - 1])) return "";
  return null;
}
// Is that row the command he typed (its name, or an alias in brackets: "/usage (cost)")?
function picksIt(row, word) {
  const w = String(word).replace(/^\//, "").toLowerCase(), m = /^\/(\S+)(?:\s+\(([^)]*)\))?/.exec(String(row ?? ""));
  return !!m && (m[1].toLowerCase() === w || (m[2] || "").toLowerCase().split(/[,\s]+/).includes(w));
}

// One line cut into pieces of at most `max` characters, never inside a word that opens a menu or a guess while it is half typed.
function piecesOf(line, max) {
  const out = [];
  for (let i = 0; i < line.length;) {
    let end = Math.min(i + max, line.length);
    if (end < line.length && !/\s/.test(line[end])) { const m = /\s[@/:]\S*$/.exec(line.slice(i, end)); if (m) end = i + m.index + 1; }
    out.push(line.slice(i, end)); i = end;
  }
  return out;
}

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

// Every tmux call that types `text` into `target`, line breaks as C-j (a new line in the box, never Enter): a labelled
// two-line message typed outside the composer (a wake, the restarter's line). No Enter at the end.
const typeKeys = (target, text) => keystrokesFor(text).flatMap((s) => (s.key ? [["send-keys", "-t", target, s.key]] : literalKeys(target, s.literal)));

module.exports = { inputBox, tailOurs, digitCard, modeFromScreen, keystrokesFor, typeKeys, dropInvisible, literalKeys, plain, boxCap, mayScroll, rowsAtLeast, ourPart, wholeIn, asWords, quitWord, menuPick, picksIt, piecesOf };
