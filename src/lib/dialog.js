"use strict";
// Reads the permission or question dialog at the bottom of a Claude Code screen (`tmux capture-pane -p`)
// and plans the keys that answer it. Pure. The screen text is shown in the app, never written to disk.
//
// Claude Code 2.1.285, measured 2026-11-04 on a throwaway session (fixtures in test/fixtures):
//   permission:  ──── / " Bash command" / body / " Do you want to proceed?" / " ❯ 1. Yes" / "   2. …" /
//                " Esc to cancel · Tab to amend". A digit picks that option at once. An option may wrap (deeper
//                lines join its label); "Yes, and switch to auto mode · …" is one more option. On a short pane
//                the top rule is cut off (fixture permission-bash-clipped), or the header and the command's start too
//                (permission-bash-cut): read from the bottom, the card says the command is too long to show.
//   question:    ──── / " ☐ Fruit" (one question) or "←  ☐ Fruit  ☐ Size  ✔ Submit  →" (tabs) / question /
//                "❯ 1. Apple" + "     A red fruit" … "N+1. Type something." / ──── / "N+2. Chat about this" /
//                "Enter to select · …". multiSelect options read "1. [ ] Red", "[✔]" when ticked.
//   menu:        ──── / " Claude wants to use your browser" / body / "    Install extension  Opens the install page…" /
//                "  ❯ Not now            Continue without browser tools" / … (2.1.285, measured 2026-11-10 on lane B):
//                no numbers, no footer; the arrow keys move ❯ and Enter picks. Each option: label, 2+ spaces, a hint.
//   review:      the tabs line, "Review your answers", " ● question" / "   → answer" pairs,
//                "Ready to submit your answers?", "❯ 1. Submit answers", "  2. Cancel".
//                A typed answer too long for one row wraps under its "→" with no bar. Four questions on an 80x24 pane
//                (2.1.322, measured 2026-12-01, fixtures question-four-review*): the top rule is cut off, on a shorter
//                pane the tabs, the heading and the first answers too: read from the BOTTOM (readCutReview).
//                "2. Cancel" declines the whole ask, as Esc does ("User declined to answer questions").

const { plain, inputBox, digitCard } = require("./prompt");

// "─" rules, or the "▔" one Claude Code 2.1.341 draws over a dialog that opens on a sent message (the laptop's
// "This session belongs to another account", 2026-12-09, fixture menu-account-moved).
const isRule = (l) => /^\s*(?:─{8,}|▔{8,})\s*$/.test(l);
const NAMED_RULE = /^\s*─{8,}\s+\S.*?\s─+\s*$/;
const OPTION = /^\s*(?:❯\s*)?(\d)\.\s+(.*)$/;
const squash = (s) => String(s ?? "").replace(/\s+/g, "");
// A question too long for one row is drawn behind a "│ " bar, on the dialog and on the review (fixture question-long).
const unbar = (l) => l.replace(/^\s*│\s?/, "").trim();
const DIGITS = 9;

function screenLines(screen) {
  const lines = String(screen ?? "").split("\n").map(plain);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  // A --remote-control session draws its name into a rule under everything ("──── E: Accounting ─", lane E
  // 2026-11-12, fixture permission-bash-remote): not part of the dialog, so the footer above it is the last line.
  if (lines.length && NAMED_RULE.test(lines[lines.length - 1])) {
    lines.pop();
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  }
  return lines;
}

function dedent(lines) {
  const ind = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length));
  return lines.map((l) => l.slice(Number.isFinite(ind) ? ind : 0).trimEnd());
}

// Numbered options from `from` until a rule or a line indented no deeper than the option numbers (a
// footer). Deeper lines (wrapped text, a question's description) go to that option's `more`.
function readOptions(lines, from) {
  const opts = [];
  let k = from, col = 0;
  for (; k < lines.length; k++) {
    const l = lines[k];
    if (isRule(l)) break;
    const m = l.match(OPTION);
    if (m) {
      col = l.search(/\d/);
      const box = m[2].match(/^\[(.)\]\s*(.*)$/);
      opts.push({ n: Number(m[1]), text: (box ? box[2] : m[2]).trim(), checked: box ? box[1] !== " " : null, cursor: /^\s*❯/.test(l), more: [] });
    } else if (l.trim() && opts.length && l.match(/^\s*/)[0].length > col) opts[opts.length - 1].more.push(l.trim());
    else if (l.trim()) break;
  }
  return { opts, end: k };
}

// A menu with no numbers (fixture menu-chrome): the one "❯" line and the lines beside it at its label's column are the
// options; the first line is the title, the rest the body. → { kind: "menu", title, body[], options[{label,hint}],
// cursor } or null.
// One row (fixture menu-row-mcp: an MCP server's input request, 2.1.285, measured 2026-11-11 on lane F): "❯ Accept    Decline",
// labels 2+ spaces apart, no hints, ❯ on any of them; ↑/↓ still move it (its footer) and the answerer checks where it
// landed before Enter. → [{label, hint: ""}] and the cursor's index, or null when the line is not such a row.
function menuRow(l) {
  const t = String(l).trim().split(/\s{2,}/);
  const at = t.map((x, i) => (/^❯\s+\S/.test(x) ? i : -1)).filter((i) => i >= 0);
  if (t.length < 2 || at.length !== 1 || t.some((x, i) => i !== at[0] && /❯/.test(x))) return null;
  return { options: t.map((x) => ({ label: x.replace(/^❯\s*/, "").trim(), hint: "" })), cursor: at[0] };
}
function readMenu(body) {
  const cur = body.map((l, i) => (/^\s*❯\s+\S/.test(l) || (/❯/.test(l) && menuRow(l)) ? i : -1)).filter((i) => i >= 0);
  if (cur.length !== 1) return null;
  const c = cur[0], col = body[c].search(/❯/) + body[c].slice(body[c].search(/❯/) + 1).search(/\S/) + 1;
  const isOpt = (l) => l.trim() && (/^\s*❯\s+\S/.test(l) || (l.match(/^\s*/)[0].length === col));
  let a = c, b = c;
  while (a > 0 && isOpt(body[a - 1])) a--;
  while (b + 1 < body.length && isOpt(body[b + 1])) b++;
  const row = a === b ? menuRow(body[c]) : null;
  if (a === b && !row) return null;
  // A label too long for the pane wraps onto the next row at the same column after a trailing "→" ("Continue, and don't
  // ask again for a@x (Org) →" / "b@x (Org)", fixture menu-account-moved): one option, not two.
  let cursor = row ? row.cursor : c - a;
  const options = row ? row.options : body.slice(a, b + 1).reduce((acc, l, i) => {
    const [label, ...hint] = l.slice(col).trim().split(/\s{2,}/);
    const prev = acc[acc.length - 1];
    if (prev && !prev.hint && /→$/.test(prev.label) && !/❯/.test(l)) { prev.label += " " + l.trim(); if (a + i <= c) cursor--; return acc; }
    acc.push({ label: label.trim(), hint: hint.join(" ").trim() });
    return acc;
  }, []);
  const above = body.slice(0, a), filled = above.map((l, i) => (l.trim() ? i : -1)).filter((i) => i >= 0);
  if (options.length < 2 || !filled.length || options.some((o) => !o.label)) return null;
  const mid = above.slice(filled[0] + 1);
  while (mid.length && !mid[0].trim()) mid.shift();
  while (mid.length && !mid[mid.length - 1].trim()) mid.pop();
  return { kind: "menu", title: above[filled[0]].trim(), body: dedent(mid), options, cursor };
}

// A question taller than the pane (fixtures question-tall-*, measured 2026-11-11 on 2.1.285 at 80x24): the top rule
// and the tabs row are cut off, and maybe the question and the first options too. Read from the BOTTOM: footer,
// "N. Chat about this", the rule, then the options on screen. Lines above the first option indented deeper than its
// number are the end of a cut option (lead); shallower ones are the end of the question. Which question of the ask
// is showing is then told by its options (screenShows), never by the tabs.
function readCutQuestion(lines) {
  const oi = lines.findIndex((l) => OPTION.test(l));
  if (oi < 0) return null;
  const { opts, end } = readOptions(lines, oi);
  const tail = lines.slice(end).filter((l) => l.trim());
  if (!opts.length || !isRule(lines[end] || "") || tail.length !== 3 || !/^\s*\d\.\s+Chat about this$/.test(tail[1])) return null;
  const col = lines[oi].search(/\d/);
  const above = lines.slice(0, oi).filter((l) => l.trim());
  const deep = above.filter((l) => l.match(/^\s*/)[0].length > col);
  if (deep.length && (deep.length !== above.length || opts[0].n < 2)) return null;
  return { kind: "question", tabs: null, cut: true, tabbed: /Tab\/Arrow/.test(tail[2]),
    question: deep.length ? "" : above.map(unbar).join(" "), lead: deep.map((l) => l.trim()).join(" "),
    options: opts.map((o) => ({ n: o.n, label: o.text, description: o.more.join(" "), checked: o.checked })),
    multi: opts.some((o) => o.checked !== null) };
}

// The review's " ● question" / "   → answer" pairs. A long question's next rows sit behind the bar, a long answer's
// next rows under its arrow until a blank line. Rows before the first ● (a pair cut by the top of the pane) are left out.
function readAnswers(rows) {
  const answers = [];
  let open = false;
  for (const raw of rows) {
    const barred = /^\s*│/.test(raw), l = unbar(raw);
    if (!l) { open = false; continue; }
    const q = l.match(/^●\s+(.*)$/), a = l.match(/^→\s+(.*)$/), last = answers[answers.length - 1];
    if (q) { answers.push({ question: q[1].trim(), answer: "" }); open = false; }
    else if (a && last) { last.answer = a[1].trim(); open = true; }
    else if (barred && last && !last.answer) last.question += " " + l;
    else if (open && !barred && last) last.answer += " " + l;
  }
  return answers;
}

// The "Ask" layout's review rows: "Fruit:   Mango please" (header, colon, answer). A row with no "Header:" carries on the
// answer above it (a long typed answer's wrap, unmeasured).
function readHeaderAnswers(rows) {
  const answers = [];
  for (const raw of rows) {
    const l = raw.trim();
    if (!l) continue;
    const m = l.match(/^([^:]{1,40}):\s+(.*)$/);
    if (m && !/^\s{4,}/.test(raw)) answers.push({ header: m[1].trim(), answer: m[2].trim() });
    else if (answers.length) answers[answers.length - 1].answer += " " + l;
  }
  return answers;
}

// A review taller than the pane: no top rule. From the bottom: the options, "Ready to submit your answers?", then the
// pairs on screen. cut: the heading is off screen, so answers may be only the last ones.
function readCutReview(lines) {
  const r = lines.map((l) => l.trim()).lastIndexOf("Ready to submit your answers?");
  if (r < 0) return null;
  const oi = lines.findIndex((l, i) => i > r && l.trim());
  if (oi < 0 || !OPTION.test(lines[oi])) return null;
  const { opts, end } = readOptions(lines, oi);
  if (!opts.length || opts[0].n !== 1 || lines.slice(end).some((l) => l.trim())) return null;
  const above = lines.slice(0, r), h = above.map((l) => l.trim()).lastIndexOf("Review your answers");
  const tabsM = h >= 0 ? (above.slice(0, h).filter((l) => l.trim()).pop() || "").trim().match(/^←\s+(.*?)\s*→$/) : null;
  return { kind: "review", tabs: tabsM ? tabsM[1].split(/\s{2,}/).map((t) => t.trim()).filter(Boolean) : [],
    answers: readAnswers(above.slice(h + 1)), options: opts.map((o) => ({ n: o.n, label: o.text })), ...(h < 0 ? { cut: true } : {}) };
}

// → null (no dialog: the input box is showing, or nothing recognisable),
//   { kind: "permission", title, body[], prompt, options[{n,label}] },
//   { kind: "question", tabs[]|null, question, options[{n,label,description,checked}], multi },
//     cut (taller than the pane): + cut: true, tabbed, lead; question is only its visible end, options only those on screen;
//   { kind: "review", tabs[], answers[{question,answer}], options[{n,label}] } (+ cut: true when only its end shows),
//   { kind: "menu", title, body[], options[{label,hint}], cursor } (no numbers: arrows + Enter),
//   { kind: "unknown" } for a dialog this file does not read (answer it in the terminal).
// A stale right-hand column (A's pane 2026-11-13 10:05 AM CST, fixture permission-stale-column): the window was widened
// by a second, wider tmux client and Claude Code redrew its dialog at the old width, so every line carries the old frame
// past a "│". The dialog's own rule ends in that "│": cut every line there and read again. Only tried when the whole
// screen reads as unknown, so a dialog that already reads never changes.
function staleColumn(screen) {
  const rows = String(screen || "").split("\n");
  let col = -1;
  for (let k = rows.length - 1; k >= 0 && col < 0; k--) {
    const m = rows[k].match(/^(.*?[─╌]{20,})│/);
    if (m && m[1].length >= 40) col = m[1].length;
  }
  if (col < 0) return null;
  const hits = rows.filter((l) => l.length > col && l[col] === "│").length;
  return hits >= 5 ? rows.map((l) => l.slice(0, col).replace(/\s+$/, "")).join("\n") : null;
}
function parseDialog(screen) {
  const got = parseOne(screen);
  if (!got || got.kind !== "unknown") return got;
  const cut = staleColumn(screen);
  const again = cut ? parseOne(cut) : null;
  if (again && again.kind !== "unknown") return again;
  return looseBash(screen) || got;
}

// The last try before "unknown" (his report 2026-12-08: a heredoc command on the laptop read as unknown, the shape not
// captured; text drawn under the footer reproduces it, fixture permission-bash-heredoc-under). Whatever lies between a
// " Bash command" header under a rule and the last "Do you want to proceed?" is the command block, blank lines and
// indentation included; under it the options must run 1, 2, … with one ❯ and then the "Esc to cancel" footer. Lines
// below the footer are not the dialog's and are left out. Anything else stays unknown.
function looseBash(screen) {
  if (inputBox(screen).found) return null;
  const lines = screenLines(screen);
  const p = lines.map((l) => l.trim()).lastIndexOf("Do you want to proceed?");
  if (p < 2) return null;
  const { opts, end } = readOptions(lines, p + 1);
  const footer = lines.slice(end).find((l) => l.trim()) || "";
  if (!opts.length || opts.some((o, i) => o.n !== i + 1) || opts.filter((o) => o.cursor).length !== 1) return null;
  if (!/^\s*Esc to cancel\b/i.test(footer) || /Enter to select/i.test(footer)) return null;
  let h = -1;
  for (let k = p - 1; k > 0 && h < 0; k--) if (lines[k] === " Bash command" && isRule(lines[k - 1])) h = k;
  if (h < 0) return null;
  const mid = lines.slice(h + 1, p);
  while (mid.length && !mid[0].trim()) mid.shift();
  while (mid.length && !mid[mid.length - 1].trim()) mid.pop();
  const lifted = liftBlock(mid);
  return { kind: "permission", title: "Bash command", body: dedent(lifted.lines), prompt: "Do you want to proceed?",
    options: opts.map((o) => ({ n: o.n, label: [o.text, ...o.more].join(" ") })), ...(lifted.blockIn === null ? {} : { blockIn: lifted.blockIn }) };
}
function parseOne(screen) {
  const box = inputBox(screen);
  if (box.found) return null;
  // The feedback-draft card above an idle box ("✻ Bug report drafted: …" / "1 to review · 2 to send · 0 to dismiss",
  // H's pane 2026-11-11): a permission whose digits are Send and Dismiss. Review opens a screen read nowhere here.
  if (box.card) {
    const c = digitCard(screen);
    // 2.1.322 opens it as "2 to send · Esc to back" (H's pane 2026-12-04 10:03 PM CST): Esc brings back the card above,
    // whose 0 dismisses, so its Dismiss is Esc then 0 (via, answerer.js permission).
    const options = c ? c.options.filter((o) => !/^review$/i.test(o.word)).map((o) => (o.esc ? (/^back$/i.test(o.word) ? { n: 0, label: "Dismiss", via: "Escape" } : null)
      : { n: o.n, label: o.word.charAt(0).toUpperCase() + o.word.slice(1) })).filter(Boolean) : [];
    if (!options.length) return { kind: "unknown" };
    const body = c.lines.map((l) => l.replace(/^✻\s*/, "").replace(/^│\s?/, "")).filter(Boolean).filter((l) => !/^Send without reviewing\b/.test(l));
    return { kind: "permission", card: true, title: "Feedback draft", body, prompt: "Send it?", options };
  }
  const lines = screenLines(screen);
  if (!lines.length) return null;
  // The dialog opens with the last full rule whose next line is not an option (a question dialog has a
  // second rule above "Chat about this"). Numbered lines in the chat history above it are ignored.
  let start = -1;
  for (let k = lines.length - 2; k >= 0 && start < 0; k--) {
    if (!isRule(lines[k])) continue;
    const next = lines.slice(k + 1).find((l) => l.trim());
    if (next && !OPTION.test(next)) start = k;
  }
  // A permission dialog taller than the pane (a long command on a 24-row pane, Claude Code in the
  // alternate screen) has its top rule cut off, and maybe its header and the start of its command too. It is
  // read from the BOTTOM: footer, every option, "Do you want …?" (permission branch below). The command's
  // hidden part is flagged (cut) so the card says so; only options that are themselves cut stay unreadable.
  const clipped = start < 0 && /Esc to cancel/i.test(lines[lines.length - 1]) && !/Enter to select/i.test(lines[lines.length - 1]);
  const cutReview = start < 0 ? readCutReview(lines) : null;
  if (cutReview) return cutReview;
  if (start < 0 && /Enter to select/i.test(lines[lines.length - 1])) return readCutQuestion(lines) || { kind: "unknown" };
  if (start < 0 && !clipped) return { kind: "unknown" };
  // 2.1.341 scrolls any dialog taller than the pane and marks the hidden part: " ↑ 1 more line" under the options hides
  // only the dialog's top (fixtures question-ask-multi-more-lines, permission-bash-headed-more-lines) and is passed over;
  // a "↓" line means rows BELOW the fold, maybe options, and those are never guessed at.
  if (lines.slice(start + 1).some((l) => /^\s*↓ \d+ more lines?\s*$/.test(l))) return { kind: "unknown" };
  const firstOpt = lines.findIndex((l, i) => i > start && OPTION.test(l));
  if (start >= 0 && firstOpt < 0) return readMenu(lines.slice(start + 1)) || { kind: "unknown" };
  const body = lines.slice(start + 1);
  const footer = body[body.length - 1].trim();
  const head = (body.find((l) => l.trim()) || "").trim();

  // 2.1.339 (H's scratch pane 2026-12-09, any pane size; fixtures question-ask-*): the head is "Ask  Fruit   Size   Submit"
  // (tabs; the open one is drawn reversed, which capture-pane -p drops; an answered one gains " ✔") or "Ask · Fruit" (one
  // question, multiSelect too). The review lists "Header:  answer" rows with no heading. Keys are unchanged.
  const askM = head.match(/^Ask\s{2,}(\S.*)$/);
  const tabsM = head.match(/^←\s+(.*?)\s*→$/) || askM;
  const single = /^[☐☒]\s+\S/.test(head) || /^Ask · \S/.test(head);
  const layout = askM || /^Ask · \S/.test(head) ? { layout: "ask" } : {};
  if (tabsM || single) {
    const tabs = tabsM ? tabsM[1].split(/\s{2,}/).map((t) => t.trim()).filter(Boolean) : null;
    const rest = body.slice(body.findIndex((l) => l.trim()) + 1);
    const lead = rest.findIndex((l) => l.trim());
    if (askM && lead >= 0 && !OPTION.test(rest[lead])) {
      const oi = rest.findIndex((l) => OPTION.test(l));
      const opts = oi < 0 ? [] : readOptions(rest, oi).opts.map((o) => ({ n: o.n, label: o.text }));
      if (opts.length && opts[0].label === "Submit answers") return { kind: "review", ...layout, tabs, answers: readHeaderAnswers(rest.slice(lead, oi)), options: opts };
    }
    if (lead >= 0 && rest[lead].trim() === "Review your answers") {
      const answers = readAnswers(rest.slice(lead + 1));
      const oi = rest.findIndex((l) => OPTION.test(l));
      const options = oi < 0 ? [] : readOptions(rest, oi).opts.map((o) => ({ n: o.n, label: o.text }));
      return { kind: "review", tabs: tabs || [], answers, options };
    }
    const oi = rest.findIndex((l) => OPTION.test(l));
    if (oi < 0) return { kind: "unknown" };
    const question = rest.slice(0, oi).map(unbar).filter(Boolean).join(" ");
    const { opts, end } = readOptions(rest, oi);
    const multi = opts.some((o) => o.checked !== null);
    const options = opts.map((o) => ({ n: o.n, label: o.text, description: o.more.join(" "), checked: o.checked }));
    // A lone multiSelect question in the "Ask" layout: Right moves ❯ onto its "Submit" row, whose Enter sends the answers
    // with no review (fixture question-ask-multi-submit).
    const onSubmit = layout.layout && multi && /^\s*❯\s+Submit\s*$/.test(rest[end] || "") ? { onSubmit: true } : {};
    return { kind: "question", ...layout, tabs, question, options, multi, ...onSubmit };
  }

  if (/Esc to cancel/i.test(footer) && firstOpt > start && !/Enter to select/i.test(footer)) {
    const at = firstOpt - start - 1; // index of the first option inside body
    const { opts } = readOptions(body, at);
    const lifted = liftBlock(body.slice(0, at)), before = lifted.lines;
    const block = lifted.blockIn === null ? {} : { blockIn: lifted.blockIn };
    const filled = before.map((l, i) => (l.trim() ? i : -1)).filter((i) => i >= 0);
    if (filled.length < 2 || !opts.length) return { kind: "unknown" };
    const prompt = before[filled[filled.length - 1]].trim();
    // The header is on screen: " Bash command" (one-space indent), not a body or approval line.
    const head = before[filled[0]];
    // A top that is the ╌ command rule means the header scrolled off (a tall command): read it as cut.
    const headed = !/^\s*╌+\s*$/.test(head) && (!clipped || (/^ \S/.test(head) && !/^\s*│/.test(head) && !/requires approval|^\s*Do you want/.test(head) && filled.length >= 3));
    if (!headed) {
      // Cut through the body: answer only with every option on screen (1 first, nothing but the footer after
      // them) and Claude Code's own question; the title is the description line above "requires approval".
      // 2.1.3xx draws " ↑ 28 more lines" between the last option and the footer when the dialog's TOP is scrolled
      // off (lane A's pane 2026-12-09 9:30 AM CST, fixture permission-bash-more-lines): it hides the command, never an
      // option, so it is skipped. A "↓" line (options below the fold) is not, and stays unknown.
      const after = body.slice(readOptions(body, at).end).filter((l) => l.trim() && !/^\s*↑ \d+ more lines?\s*$/.test(l));
      if (opts[0].n !== 1 || after.length !== 1 || !/^Do you want/.test(prompt)) return { kind: "unknown" };
      const rest = before.slice(0, filled[filled.length - 1]);
      const ruleAt = rest.map((l) => /^\s*╌+\s*$/.test(l)).lastIndexOf(true);
      const afterRule = ruleAt < 0 ? [] : rest.slice(ruleAt + 1).map((l) => unbar(l).trim()).filter((l) => l && !/requires approval/.test(l));
      const desc = rest.map((l) => l.trim()).filter((l) => l && !/^│/.test(l) && !/^╌+$/.test(l) && !/requires approval/.test(l)).pop() || afterRule[0] || "Permission";
      while (rest.length && !rest[rest.length - 1].trim()) rest.pop();
      return { kind: "permission", title: desc, cut: true, body: dedent(rest), prompt,
        options: opts.map((o) => ({ n: o.n, label: [o.text, ...o.more].join(" ") })), ...block };
    }
    const title = head.trim();
    const mid = before.slice(filled[0] + 1, filled[filled.length - 1]);
    while (mid.length && !mid[0].trim()) mid.shift();
    while (mid.length && !mid[mid.length - 1].trim()) mid.pop();
    return { kind: "permission", title, body: dedent(mid), prompt,
      options: opts.map((o) => ({ n: o.n, label: [o.text, ...o.more].join(" ") })), ...block };
  }
  return { kind: "unknown" };
}

// A --remote-control lane's permission warns "⚠ Claude Code will automatically block this request in 0:29, to avoid
// holding up an unattended session" (wrapped; fixture permission-bash-remote; 2.1.322 words a longer wait "about 2
// minutes"). It changes every second, so it leaves the body (the fingerprint must hold still under the user's click) and
// becomes blockIn: seconds left, or null when the time is not read.
function liftBlock(lines) {
  const i = lines.findIndex((l) => /will automatically block this request/.test(l));
  if (i < 0) return { lines, blockIn: null };
  let j = i + 1;
  while (j < lines.length && lines[j].trim() && !/^\s*│/.test(lines[j])) j++;
  return { lines: [...lines.slice(0, i), ...lines.slice(j)], blockIn: blockSeconds(lines.slice(i, j).map((l) => l.trim()).join(" ")) };
}
function blockSeconds(text) {
  const m = String(text).match(/automatically block this request in\s+(.+?),/);
  if (!m) return null;
  const t = m[1].trim();
  let x = t.match(/^(\d+):(\d{2})$/);
  if (x) return Number(x[1]) * 60 + Number(x[2]);
  x = t.match(/^about\s+(\d+)\s+(second|minute)s?$/i);
  return x ? Number(x[1]) * (/minute/i.test(x[2]) ? 60 : 1) : null;
}

// The card's blockIn (seconds, read off the screen) → blockAt (ms on the Mac's clock). The last read's blockAt is kept
// while it still agrees within 2.5 s, so the card (and the state push) does not change every second.
function stampBlock(card, prev, now) {
  if (!card || card.blockIn === undefined) return card;
  const { blockIn, ...rest } = card;
  const at = now + blockIn * 1000;
  const keep = prev && prev.fp === card.fp && typeof prev.blockAt === "number" && Math.abs(prev.blockAt - at) < 2500;
  return { ...rest, blockAt: keep ? prev.blockAt : at };
}

// What the lane hears once the user answers its feedback-draft card (main sends it like a run note).
// who: the user's name (config userName), else "The user".
function cardNote(label, who) {
  who = who || "The user";
  return /^send$/i.test(label) ? `${who} sent your feedback draft (bug report) from its card in Control Room.`
    : `${who} dismissed your feedback draft (bug report) from its card in Control Room. It was not sent.`;
}

// What must still be on screen for a click to count: header, body, question and option labels; the
// cursor position is left out (it moves without changing what is asked).
function fingerprint(d) {
  if (!d) return "";
  switch (d.kind) {
    case "permission": return ["P", d.cut ? "cut" : d.card ? "card" : "", d.title, ...d.body, d.prompt, ...d.options.map((o) => o.n + ". " + o.label)].join("\n");
    case "question": return ["Q", d.cut ? "cut " + d.tabbed + " " + d.lead : "", (d.tabs || []).join("|"), d.question,
      ...d.options.map((o) => o.n + ". " + (o.checked === null ? "" : o.checked ? "[x] " : "[ ] ") + o.label + " — " + o.description)].join("\n");
    case "menu": return ["M", d.title, ...d.body, ...d.options.map((o) => o.label + " — " + o.hint)].join("\n");
    case "review": return ["R", d.cut ? "cut" : "", d.tabs.join("|"), ...d.answers.map((a) => (a.question ?? a.header + ":") + " → " + a.answer)].join("\n");
    default: return "";
  }
}

// The Claude in Chrome offer (fixture menu-chrome): no lane may ever use that extension (ruled 2026-11-24), so
// Control Room refuses it itself, draws no card and tells the lane (main.js pollDialogs). → the option to pick ("Don't ask
// again", else "Not now"), or -1 when d is not that offer or offers no refusal. Never "Install extension".
const CHROME_TITLE = /^Claude wants to use your browser\b/i;
const CHROME_REFUSED = "Chrome extension refused; use launchInBackground (crawler-standard § Our own app).";
function chromeRefusal(d) {
  if (!d || d.kind !== "menu" || !CHROME_TITLE.test(String(d.title || ""))) return -1;
  const at = (re) => d.options.findIndex((o) => re.test(String(o.label || "").replace(/[’‘]/g, "'")));
  const never = at(/^don't ask again\b/i);
  return never >= 0 ? never : at(/^not now\b/i);
}

// ---------- questions (AskUserQuestion) ----------

// The hook's tool_input, cleaned: [{ question, header, multiSelect, options: [{label, description}] }] or null.
function askFromInput(input) {
  const qs = input && Array.isArray(input.questions) ? input.questions : null;
  if (!qs || !qs.length) return null;
  const out = qs.map((q) => ({
    question: String(q && q.question || ""),
    header: String(q && q.header || ""),
    multiSelect: !!(q && q.multiSelect),
    options: (q && Array.isArray(q.options) ? q.options : []).map((o) => ({ label: String(o && o.label || ""), description: String(o && o.description || "") })),
  }));
  return out.every((q) => q.question && q.options.length && q.options.length + 1 <= DIGITS) ? out : null;
}

// A cut question (taller than the pane) shows q: every option on screen is q's, the last is its "Type something"
// line, and what sits above them (the end of a cut option, or of the question) is the end of q's own text. Single-
// select only: a hidden tick could not be checked.
function cutShows(d, q) {
  const n = q.options.length, first = d.options[0].n;
  if (q.multiSelect || d.multi || d.options[d.options.length - 1].n !== n + 1 || !d.options.some((o) => o.n <= n)) return false;
  if (d.options.some((o, i) => o.n !== first + i || (o.n <= n && squash(o.label + o.description) !== squash(q.options[o.n - 1].label + q.options[o.n - 1].description)))) return false;
  if (d.lead) return first >= 2 && squash(q.options[first - 2].label + q.options[first - 2].description).endsWith(squash(d.lead));
  return first === 1 && squash(q.question).endsWith(squash(d.question));
}

// Does the question on screen show question i of the ask, untouched by the keyboard so far? A cut screen must also
// fit no other question of the ask (pass ask), since its tabs row is off screen.
function screenShows(d, q, { fresh = false, ask = null } = {}) {
  if (d && d.kind === "question" && d.cut) return cutShows(d, q) && (!ask || ask.filter((x) => cutShows(d, x)).length === 1);
  if (!d || d.kind !== "question" || squash(d.question) !== squash(q.question)) return false;
  if (d.options.length !== q.options.length + 1) return false; // its options plus "Type something" 
  for (let i = 0; i < q.options.length; i++) {
    const o = d.options[i], want = q.options[i];
    // The label may wrap onto the description lines, so compare label + description as one run.
    if (o.n !== i + 1 || squash(o.label + o.description) !== squash(want.label + want.description)) return false;
    if (!!q.multiSelect !== (o.checked !== null)) return false;
    if (fresh && o.checked) return false;
  }
  return true;
}

// The dialog's shape fits the whole ask: no tabs for one single-select question, else one tab per
// question plus Submit. A cut screen has only its footer: "Tab/Arrow keys" means tabs (single-select asks only).
function tabsFit(d, ask) {
  if (!d || !ask) return false;
  if (d.cut) return d.tabbed === ask.length > 1 && !ask.some((q) => q.multiSelect);
  if (ask.length === 1 && (!ask[0].multiSelect || d.layout === "ask")) return d.tabs === null;
  return Array.isArray(d.tabs) && d.tabs.length === ask.length + 1 && /Submit$/.test(d.tabs[d.tabs.length - 1]);
}

// Which asks the app answers: 1–4 questions (AskUserQuestion's limit). Verified live on 2.1.285: one
// single-select (pick; own text starting with a digit), one multiSelect, two (multiSelect + own text),
// two single-select, four single-select (picks + own text). Own text on a multiSelect question is never
// offered; anything the screen does not match is shown read-only.
const { OTHER_MAX, tooLongText } = require("./askfreeze");

function supported(ask) {
  return !!ask && ask.length <= 4;
}

// answers[i]: { pick: [optionIndex…] } or { other: "text" } (other: single-select only, one line).
// → null when an answer does not fit its question, else the per-question plans plus the review lines to
// expect before submitting. Keys are sent one question at a time by main, re-reading the screen between.
function planAnswers(ask, answers) {
  if (!supported(ask) || !Array.isArray(answers) || answers.length !== ask.length) return null;
  const steps = [];
  for (let i = 0; i < ask.length; i++) {
    const q = ask[i], a = answers[i] || {};
    const n = q.options.length;
    if (typeof a.other === "string") {
      const text = a.other.replace(/\s+/g, " ").trim();
      // A control character left after the spaces are squashed (Escape, Ctrl-C, a C1 CSI) would be typed as a key, not a word.
      if (!text || q.multiSelect || text.length > OTHER_MAX || /[\x00-\x1f\x7f-\x9f]/.test(text)) return null;
      steps.push({ q, other: text, keys: [{ literal: String(n + 1) }, { literal: text }], confirm: { n: n + 1, text }, then: "Enter", answer: text });
      continue;
    }
    const pick = Array.isArray(a.pick) ? [...new Set(a.pick)].filter((x) => Number.isInteger(x) && x >= 0 && x < n).sort((x, y) => x - y) : [];
    if (!pick.length || pick.length !== a.pick.length) return null;
    if (!q.multiSelect && pick.length !== 1) return null;
    if (q.multiSelect) {
      steps.push({ q, keys: pick.map((x) => ({ literal: String(x + 1) })), confirm: { ticked: pick }, then: "Right", answer: pick.map((x) => q.options[x].label).join(", ") });
    } else {
      steps.push({ q, keys: [{ literal: String(pick[0] + 1) }], answer: q.options[pick[0]].label });
    }
  }
  // One single-select question submits on its own pick; anything else ends on the review screen.
  const review = ask.length > 1 || ask[0].multiSelect;
  return { steps, review };
}

// Why planAnswers said no, in words for the card: a typed answer over the limit is named, anything else is unanswered.
function planRefusal(ask, answers) {
  if (Array.isArray(ask) && Array.isArray(answers)) {
    for (let i = 0; i < ask.length; i++) {
      const a = answers[i] || {};
      const long = typeof a.other === "string" ? tooLongText(ask[i].header || "Question " + (i + 1), a.other) : "";
      if (long) return long;
    }
  }
  return "Pick an answer for every question first.";
}

// The review screen lists exactly the planned answers, in order, and offers "1. Submit answers". Cut by the top of the
// pane, it shows only the last ones: those must be the plan's last ones, at least one whole pair (each answer was
// already checked on its own screen); with none on screen nothing is submitted and the review card asks the user.
function reviewMatches(d, plan) {
  if (!d || d.kind !== "review") return false;
  const n = d.answers.length;
  if (d.cut ? n < 1 || n > plan.steps.length : n !== plan.steps.length) return false;
  // The "Ask" layout names each answer by its header, not its question.
  const ok = plan.steps.slice(-n).every((s, i) => (d.answers[i].header !== undefined ? squash(d.answers[i].header) === squash(s.q.header)
    : squash(d.answers[i].question) === squash(s.q.question)) && squash(d.answers[i].answer) === squash(s.answer));
  return ok && d.options.some((o) => o.n === 1 && o.label === "Submit answers");
}

// After typing own text: the "N. Type something" line now holds exactly that text.
function otherShows(d, confirm) {
  if (!d || d.kind !== "question") return false;
  const o = d.options.find((x) => x.n === confirm.n);
  return !!o && squash(o.label + o.description) === squash(confirm.text);
}

function tickedMatches(d, ticked) {
  if (!d || d.kind !== "question" || !d.multi) return false;
  const on = d.options.filter((o) => o.checked).map((o) => o.n - 1);
  return on.length === ticked.length && on.every((x, i) => x === ticked[i]);
}

// ---------- the permission card's words ----------

// Claude Code's option labels, shortened for the card's buttons; role sets the button's weight and place.
// Unknown labels keep their own words. full: the whole label (the button's tooltip).
function choiceOf(o) {
  const l = o.label;
  let role = "other", text = l;
  if (/^Yes$/i.test(l)) { role = "allow"; text = "Allow"; }
  else if (/switch to auto mode/i.test(l)) { role = "more"; text = "Switch to auto mode"; }
  else if (/^Yes, (and )?(don.t ask again|always allow|allow all|switch to accept edits)/i.test(l)) { role = "always"; text = "Allow and stop asking"; }
  else if (/^No\b/i.test(l)) { role = "deny"; text = "Deny"; }
  // What "stop asking" covers, shown under the button: a rule as broad as "node *" must never hide behind it.
  let scope = "";
  if (role === "always") {
    const m = l.match(/don.t ask again for:\s*(.*)$/i) || l.match(/always allow access to\s+(.*?)(?:\s+from this project)?$/i);
    scope = m ? m[1].trim() : /accept edits/i.test(l) ? "file edits, this session" : /allow all edits/i.test(l) ? "all edits, this session" : "";
  }
  return { n: o.n, role, text, full: l, scope };
}

// → { verb, desc, code[], cut, choices[] } for the card: "<lane> wants to <verb>", the agent's own description
// line, the command or file (mono), the choices in Claude Code's order. Claude Code's chrome (the auto-mode tip,
// "This command requires approval", the ╌ rules) is left out.
function permissionView(d) {
  const title = d.title || "";
  const lines = (d.body || []).map((l) => l.replace(/\s+$/, ""));
  const keep = [];
  // 2.1.322 (H's scratch pane 2026-12-07): the description sits ABOVE the command, which is fenced by two ╌ rules
  // ("Tip" line, description, ╌, command, ╌). Older screens put the description under the command.
  const rules = lines.map((l, i) => (/^\s*╌+\s*$/.test(l) ? i : -1)).filter((i) => i >= 0);
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    // The tip and its wrap: it ends with "below". On a wide pane it is ONE line and the description follows at once,
    // so the wrap is read only until "below", never to the next blank line (that swallowed the whole body).
    if (/^Tip:/.test(t)) { let s = t; while (!/\bbelow\.?$/.test(s) && i + 1 < lines.length && lines[i + 1].trim() && !/^\s*╌/.test(lines[i + 1]) && s.length < 200) s += " " + lines[++i].trim(); continue; }
    if (/^This command requires approval$/.test(t)) continue;
    if (/^╌+$/.test(t)) { if (rules.length >= 2 && i === rules[0] && keep.some((l) => l.trim())) fence = { at: keep.length }; else if (fence && i === rules[1]) fence.end = keep.length; continue; }
    keep.push(lines[i]);
  }
  const boxed = keep.filter((l) => /^\s*│/.test(l)).map((l) => l.replace(/^\s*│ ?/, ""));
  const plainLines = keep.filter((l) => l.trim() && !/^\s*│/.test(l)).map((l) => l.trim());
  let verb = "", desc = "", code = [];
  const file = /file/i.test(title) && !d.cut ? plainLines[0] || "" : "";
  if (d.card) return { verb: "send a bug report it drafted", desc: "", code: plainLines, cut: false,
    choices: (d.options || []).map((o) => ({ n: o.n, role: /^send$/i.test(o.label) ? "allow" : /^dismiss$/i.test(o.label) ? "deny" : "other", text: o.label, full: o.label, scope: "" })) };
  // Claude Code's own warning box sits under the command's lower rule: it is words, never part of the command (warn).
  const unbox = (l) => l.replace(/^\s*│ ?/, "");
  let warn = "";
  if (d.cut) {
    verb = "run a command"; desc = title; code = boxed.length ? boxed : plainLines;
    const last = rules.length ? rules[rules.length - 1] : -1;
    const under = last < 0 ? [] : lines.slice(last + 1).filter((l) => /^\s*│/.test(l)).map((l) => unbox(l).trim()).filter(Boolean);
    const over = last < 0 ? [] : lines.slice(0, last).filter((l) => /^\s*│/.test(l)).map(unbox);
    if (under.length && over.length) { code = over; warn = under.join(" "); if (warn.startsWith(desc)) desc = ""; }
  }
  else if (/^Bash command$/i.test(title) && fence && fence.end !== undefined) {
    verb = "run a command";
    desc = keep.slice(0, fence.at).map((l) => l.trim()).filter(Boolean).join(" ");
    // A boxed line loses only "│ " (its own indentation is the command's: a heredoc's Python must keep it); an unboxed
    // one loses the dialog's one-space indent. Blank lines inside the box ("│" alone) stay: they are the command's.
    const boxedFence = keep.slice(fence.at, fence.end).some((l) => /^\s*│/.test(l));
    code = keep.slice(fence.at, fence.end).filter((l) => (boxedFence ? /^\s*│/.test(l) || l.trim() : l.trim()))
      .map((l) => (/^\s*│/.test(l) ? l.replace(/^\s*│ ?/, "") : l.replace(/^ /, "")));
    // Anything under the lower rule but chrome (a warning box) is the card's warning line.
    warn = keep.slice(fence.end).filter((l) => l.trim()).map((l) => unbox(l).trim()).filter(Boolean).join(" ");
  } else if (/^Bash command$/i.test(title)) {
    verb = "run a command";
    if (boxed.length) { code = boxed; desc = plainLines[plainLines.length - 1] || ""; }
    else { desc = plainLines.length > 1 ? plainLines[plainLines.length - 1] : ""; code = plainLines.slice(0, desc ? -1 : undefined); }
  } else if (/^Create file$/i.test(title)) { verb = "create " + file; code = plainLines.slice(1); }
  else if (/^(Edit|Update|Write) file$/i.test(title)) { verb = "edit " + file; code = plainLines.slice(1); }
  else { verb = "use " + (title ? title.charAt(0).toLowerCase() + title.slice(1) : "a tool"); code = plainLines; }
  if (file && !verb.trim().split(" ")[1]) verb = verb.trim() + " a file";
  return { verb: verb.trim(), desc, code, cut: !!d.cut, ...(warn ? { warn } : {}), choices: (d.options || []).map(choiceOf) };
}

// What the chat pane's card shows, from the parsed screen and the hook's AskUserQuestion input.
// answerable: the app may send keys for it; otherwise the card is read-only ("Answer this one in the terminal").
function cardFor(d, rawAsk) {
  if (!d) return null;
  if (d.kind === "permission") return { kind: "permission", fp: fingerprint(d), answerable: true, title: d.title, body: d.body, prompt: d.prompt, options: d.options, ...(d.cut ? { cut: true } : {}), ...(d.blockIn !== undefined ? { blockIn: d.blockIn } : {}), view: permissionView(d) };
  // The review the answerer did not submit (or the user reached in the terminal): its own two choices as a permission-shaped
  // card, so both doors, the freeze and a typed digit work as for any prompt. Cancel declines the whole ask: "Dismiss".
  if (d.kind === "review") {
    const submit = d.options.some((o) => o.n === 1 && o.label === "Submit answers");
    const code = d.answers.flatMap((a) => [a.question ?? a.header, "→ " + a.answer]);
    const choices = d.options.map((o) => (o.n === 1 && submit ? { n: 1, role: "allow", text: "Submit answers", full: "Send these answers to the agent", scope: "" }
      : /^Cancel$/.test(o.label) ? { n: o.n, role: "deny", text: "Dismiss", full: "Close the questions without answering. The agent is told you declined.", scope: "" }
      : { n: o.n, role: "other", text: o.label, full: o.label, scope: "" }));
    return { kind: "permission", review: true, fp: fingerprint(d), answerable: submit, title: "Review your answers", body: code, prompt: "Ready to submit your answers?", options: d.options,
      view: { head: "is ready to send your answers", verb: "", desc: d.cut ? "The first answers are off the top of its screen; these are the last ones." : "", code, cut: false, choices } };
  }
  if (d.kind === "question" || d.kind === "review") {
    const ask = askFromInput(rawAsk);
    if (ask && d.kind === "question" && supported(ask) && tabsFit(d, ask) && screenShows(d, ask[0], { fresh: true, ask })) {
      return { kind: "question", fp: fingerprint(d), answerable: true, questions: ask };
    }
    const questions = ask || (d.kind === "question"
      ? [{ question: d.question, header: "", multiSelect: d.multi, options: d.options.slice(0, -1).map((o) => ({ label: o.label, description: o.description })) }] : []);
    return { kind: "question", fp: fingerprint(d), answerable: false, questions };
  }
  if (d.kind === "menu") return { kind: "menu", fp: fingerprint(d), answerable: true, title: d.title, body: d.body, options: d.options };
  return { kind: "unknown", fp: "", answerable: false };
}

// ---------- needs-you that outlived its prompt ----------

// The Notification hook sets needs-you and nothing clears it until the next hook (a long approved Bash run sends
// PostToolUse only when it ends; a prompt answered in the terminal sends nothing at once). So the pane decides:
// Claude Code's input box on screen (no prompt) for GONE_MS, with needs-you at least NEEDS_MIN_MS old (a question's
// dialog draws just after its PreToolUse), clears it. since: when the box was first seen in this run, or null.
const GONE_MS = 1000, NEEDS_MIN_MS = 2500, PHANTOM_MS = 3 * 60 * 1000;
function promptWatch(since, { needsAt, box, now }) {
  if (!box) return { since: null, clear: false };
  const from = since ?? now;
  return { since: from, clear: now - from >= GONE_MS && now - (needsAt || 0) >= NEEDS_MIN_MS };
}

// A needs-you that has drawn no card for PHANTOM_MS is a phantom hold (field report 2026-12-08): the user's send waits
// on a prompt nobody can see. Evidence only, once per needs-you (needsAt): main appends the pane to phantom-holds.log.
// The clock starts at the last moment a card was drawn (cardAt), not only at needsAt: a question that sat open as a
// card for minutes and was then answered in the terminal has no card for the ~1 s the input-box watch takes to clear
// it, and that is not a hold (field report 2026-12-10: logged at 800 s, on the first poll after the answer).
function phantomHold({ needsAt, now, card, loggedAt, cardAt }) {
  return !card && !!needsAt && loggedAt !== needsAt && now - Math.max(needsAt, cardAt || 0) >= PHANTOM_MS;
}
// The log entry's head line names what raised the needs-you, so the next one shows its trigger: a tool means a
// PermissionRequest, ask a question (PreToolUse AskUserQuestion), neither a Notification; agent = a sub-agent's id.
function phantomHead({ at, key, r, now, box }) {
  const word = (v) => (v == null || v === "" ? "-" : String(v).replace(/\s+/g, "_").slice(0, 60));
  return `${new Date(at).toISOString()} ${key} needs-you ${Math.round((now - r.since) / 1000)}s, no card, box ${box}`
    + `, kind ${word(r.needsKind)}, agent ${word(r.needsAgent)}, tool ${word(r.needsTool)}, ask ${r.ask ? "yes" : "no"}, last ${word(r.lastTool)}`;
}

// A "can't read" card's evidence (field report 2026-12-09: two laptop misses, screen never kept, cause unmeasured):
// one entry per new card in cant-read-screens.log (cant-read.log stays one count line each). The head names the lane,
// the pane's size and Claude Code's version; the whole visible pane follows. Local file, mode 600, never sent anywhere.
const CANT_READ_SCREENS_MAX = 1 << 20; // past 1 MB the log stops growing; the count line is still written
function cantReadEntry({ at, key, size, version, screen }) {
  const word = (v) => (v == null || v === "" ? "-" : String(v).replace(/\s+/g, "_").slice(0, 40));
  const body = String(screen ?? "").replace(/\n+$/, "");
  return `${new Date(at).toISOString()} ${key} can't read, pane ${word(size)}, claude ${word(version)}\n${body}\n---\n`;
}

module.exports = { cantReadEntry, CANT_READ_SCREENS_MAX, phantomHold, phantomHead, PHANTOM_MS, chromeRefusal, CHROME_REFUSED, stampBlock, blockSeconds, cardNote, promptWatch, permissionView, cardFor, tabsFit, parseDialog, fingerprint, askFromInput, screenShows, supported, planAnswers, planRefusal, reviewMatches, otherShows, tickedMatches, squash };
