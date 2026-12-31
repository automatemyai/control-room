"use strict";
// Folds chat items into what a pane shows, like the Claude desktop app: the user's messages and the
// agent's replies at full size; every run of thinking and tool calls between them becomes one quiet
// "steps" block — a "Thought for 14s" line plus one line per group of like tool calls ("Read 3 files").
// Pure; shared with the renderer, which loads this file as a plain script.

{ // block scope: the renderer loads several lib files as plain scripts in one global scope
const Btn = typeof module !== "undefined" && module.exports ? require("./buttontag") : globalThis.CRButton;
// "continue — …" / "continue D — …" / "continue Integrator — …": how agent-watchdog and the Integrator wake a lane.
const AGENT_WAKE = /^continue(?: [A-Z][A-Za-z]*)? — \S/;
// Who typed it, from its own words (ruled 2026-12-11: a reboot wake is the watchdog's, not an agent's): Control Room's
// restarter and a "<name>-watchdog" script name themselves in their fixed lines; anything else is another agent's.
const wakeLabel = (t) => (/(?:Control Room|Switchboard)'s restarter/.test(t) ? "Wake-up from Switchboard" : /\b[a-z]+-watchdog\b/.test(t) ? "Wake-up from the watchdog" : "Wake-up from an agent");
const CR_WAKE_LABEL = "Wake-up from Switchboard"; // the folded line for a self-clear's wake (his 12-18)
const WAKE = "[Cleared] Read your handoff note and continue."; // the self-clear wake line: lib/pastchats.js WAKE (a test holds them equal)
// Typed instead when he is waiting on the cleared turn (lib/selfclear.js REPLY_WAKE_LINE; a test holds them equal). His
// 12-16 report: drawn as his own bubble. Both are the script's, never his.
const REPLY_WAKE = "[Cleared] The user's last message may still be waiting on you: read your handoff note, then give them the answer or question in full, or carry on their request.";
// The untagged lines typed before 12-16 (old transcripts).
const OLD_WAKES = ["Cleared. Read your handoff note and continue.", "Cleared. The user's last message may still be waiting on you: read your handoff note, then give them the answer or question in full, or carry on their request."];
const isWake = (t) => { const s = String(t || "").trim(); return s === WAKE || s === REPLY_WAKE || OLD_WAKES.includes(s); };
// A script's message typed into the pane (his 1:38 PM CST 12-07: "not actually typed by me"): "[Tag] text", or a known
// script line with no tag yet (the self-clear script's "Clear refused: …", its compact wake). Its label, or null.
const AUTO_TAG = /^\[([A-Z][A-Za-z0-9 '·-]{0,38}[A-Za-z0-9])\]\s+\S/;
const AUTO_LINES = [[/^Clear refused:\s*\S/, "Clear refused"], [/^Compacted\. Resume from your notes\.$/, "Compacted"],
  // The line typed into an agent restarted for an account switch (a report, 2026-12-11: drawn as the user's own bubble).
  [/^Restarted after the account switch\.\s/, "Restarted"]];
// The one form every Control Room line moves to (his 12-17): "[Control Room: <kind>] text" → the kind, first letter capital.
const CR_TAG = /^\[(?:Control Room|Switchboard): ([a-z0-9][^\[\]\n]{0,60}?)\]\s+\S/i;
function autoLabel(text) {
  const t = String(text || "").trim(), c = t.match(CR_TAG);
  if (c) return c[1].charAt(0).toUpperCase() + c[1].slice(1);
  const m = t.match(AUTO_TAG);
  if (m) return m[1];
  const hit = AUTO_LINES.find(([re]) => re.test(t));
  return hit ? hit[1] : null;
}
const ONE = {
  read: (s) => "Read " + (s || "a file"),
  edit: (s) => "Edited " + (s || "a file"),
  bash: (s) => "Ran " + (s || "a command"),
  search: (s) => "Searched for " + (s || "files"),
  fetch: (s) => "Fetched " + (s || "a page"),
  web: (s) => "Searched the web" + (s ? " for " + s : ""),
  agent: (s) => "Ran an agent" + (s ? ": " + s : ""),
  todo: () => "Updated the todo list",
  message: (s) => "Sent " + (s || "another agent") + " a message",
  ask: () => "Asked a question",
  notify: () => "Sent you a notification",
  plan: () => "Proposed a plan",
  planning: () => "Started planning",
  review: () => "Reported review findings",
};
const MANY = {
  read: (n) => `Read ${n} files`,
  edit: (n) => `Edited ${n} files`,
  bash: (n) => `Ran ${n} commands`,
  search: (n) => `Searched ${n} times`,
  fetch: (n) => `Fetched ${n} pages`,
  web: (n) => `Searched the web ${n} times`,
  agent: (n) => `Ran ${n} agents`,
  todo: () => "Updated the todo list",
  message: (n) => `Sent ${n} messages`,
  ask: (n) => `Asked ${n} questions`,
  notify: (n) => `Sent you ${n} notifications`,
  plan: (n) => `Proposed ${n} plans`,
  planning: () => "Started planning",
  review: (n) => `Reported review findings ${n} times`,
};
// Present tense for the live line while a call runs ("Reading chat.png").
const NOW = {
  read: (s) => "Reading " + (s || "a file"),
  edit: (s) => "Editing " + (s || "a file"),
  bash: (s) => s || "Running a command",
  search: (s) => "Searching for " + (s || "files"),
  fetch: (s) => "Fetching " + (s || "a page"),
  web: (s) => "Searching the web" + (s ? " for " + s : ""),
  agent: (s) => "Agent running" + (s ? ": " + s : ""),
  todo: () => "Updating the todo list",
  message: (s) => "Messaging " + (s || "another agent"),
  ask: () => "Asking a question",
  notify: () => "Sending you a notification",
  plan: () => "Proposing a plan",
  planning: () => "Starting to plan",
  review: () => "Reporting review findings",
};
// Short plurals for the one-line summary of a run ("Ran 5 commands, read 2 files").
const PART = {
  read: (n) => `read ${n} file${n > 1 ? "s" : ""}`,
  edit: (n) => `edited ${n} file${n > 1 ? "s" : ""}`,
  bash: (n) => `ran ${n} command${n > 1 ? "s" : ""}`,
  search: (n) => `searched ${n} time${n > 1 ? "s" : ""}`,
  fetch: (n) => `fetched ${n} page${n > 1 ? "s" : ""}`,
  web: (n) => `searched the web${n > 1 ? " " + n + " times" : ""}`,
  agent: (n) => `ran ${n} agent${n > 1 ? "s" : ""}`,
  todo: () => "updated the todo list",
  message: (n) => `sent ${n} message${n > 1 ? "s" : ""}`,
  ask: (n) => `asked ${n} question${n > 1 ? "s" : ""}`,
  notify: (n) => `sent you ${n > 1 ? n + " notifications" : "a notification"}`,
  plan: (n) => `proposed ${n > 1 ? n + " plans" : "a plan"}`,
  planning: () => "started planning",
  review: (n) => `reported review findings${n > 1 ? " " + n + " times" : ""}`,
};
const CATEGORY = {
  Read: "read", Edit: "edit", Write: "edit", MultiEdit: "edit", NotebookEdit: "edit", Bash: "bash",
  Grep: "search", Glob: "search", WebFetch: "fetch", WebSearch: "web", Task: "agent", Agent: "agent",
  TodoWrite: "todo", SendMessage: "message", AskUserQuestion: "ask",
  // What an agent does for the user on its own (lib/transcript.js ownItems): each also draws its own card or line.
  PushNotification: "notify", ExitPlanMode: "plan", EnterPlanMode: "planning", ReportFindings: "review",
};

function categoryOf(name) { return CATEGORY[name] || "tool:" + name; }

function lineLabel(line) {
  const n = line.details.length;
  if (line.cat.startsWith("tool:")) {
    const name = line.cat.slice(5);
    return n === 1 ? (name + (line.details[0].summary ? " " + line.details[0].summary : "")) : `${name} ×${n}`;
  }
  if (line.cat === "message") { const to = sentTo(line.details); if (to) return n === 1 ? ONE.message(to) : `Sent ${to} ${n} messages`; }
  return n === 1 ? ONE[line.cat](line.details[0].summary) : MANY[line.cat](n);
}

// Who a run of sends went to, when it is one or two named peers ("B", "B and C"); "" otherwise (the user
// 2026-11-06 5:19 PM CST: "Sent B a message" says what happened; a count of messages does not).
function sentTo(details) {
  const names = [...new Set(details.map((d) => d.to || ""))];
  return names.length <= 2 && names.every(Boolean) ? names.join(" and ") : "";
}

// Also without invisible format characters (Unicode Cf but U+200D): the composer drops them before typing
// (prompt.js dropInvisible), so the user's draft keeps them and the transcript never does; compared with them, the sent
// bubble never matched and stayed as a second, hung copy (ruled 2026-11-12 1:36 PM CST, the Assistant). Composed (NFC)
// for the same reason: dropInvisible composes accent marks before typing (2026-12-19).
const squash = (t) => String(t ?? "").replace(/\s+|(?!\u200d)\p{Cf}/gu, "").normalize("NFC");
// His message for the "has it arrived" match: its words and how many files it carries. The echo holds his attachments'
// paths and the transcript row their ids (lib/chatfiles.js hisTail), so the two are never the same text.
// Control Room's "re your question" first line (lib/clearask.js) is not his words: a sent text matches its row without it.
const ASK_LINE = /^\[(?:Control Room|Switchboard) · re your question at ([^\]\n]*?)(?:, before your clear)?\] "([^\n]*)"\n\n/;
// That line apart from his words (ruled 2026-12-11 10:05 AM CST: a small quiet line above his bubble, the bubble only
// his words). → { at: "9:55 AM Central", question, text: his words } or null.
function askSplit(t0) {
  const t = String(t0 ?? ""), m = ASK_LINE.exec(t);
  return m ? { at: m[1], question: m[2], text: t.slice(m[0].length) } : null;
}
const hisKey = (t0) => {
  const t = String(t0 ?? "").replace(ASK_LINE, "");
  const F = typeof module !== "undefined" && module.exports ? require("./chatfiles") : globalThis.CRFiles;
  const h = F && F.hisTail ? F.hisTail(t) : null;
  return h ? squash(h.text) + "\u0001" + h.items.length : squash(t);
};

function elapsed(ms) {
  const s = Math.max(0, Math.round((ms || 0) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

// "Thought for 8s, ran 5 commands, read 2 files (1 failed)". Categories in first-seen order.
function summaryLabel(b) {
  const counts = new Map();
  let failed = 0;
  for (const l of b.lines) {
    counts.set(l.cat, (counts.get(l.cat) || 0) + l.details.length);
    failed += l.details.filter((d) => d.failed).length;
  }
  const parts = [];
  if (b.thinking) parts.push(thoughtLabel(b.thoughtMs).replace(/^T/, "t"));
  for (const [cat, n] of counts) {
    const to = cat === "message" ? sentTo(b.lines.filter((l) => l.cat === cat).flatMap((l) => l.details)) : "";
    parts.push(to ? `sent ${to} ${n > 1 ? n + " messages" : "a message"}` : cat.startsWith("tool:") ? `used ${cat.slice(5)}${n > 1 ? " ×" + n : ""}` : PART[cat](n));
  }
  let text = parts.join(", ");
  text = text.charAt(0).toUpperCase() + text.slice(1);
  return failed ? `${text} (${failed} failed)` : text;
}

function nowLabel(it) {
  const cat = categoryOf(it.name);
  return cat.startsWith("tool:") ? cat.slice(5) + (it.summary ? " " + it.summary : "") : NOW[cat](it.summary);
}

function thoughtLabel(ms) {
  const s = Math.round((ms || 0) / 1000);
  if (s < 1) return "Thought briefly";
  if (s < 60) return `Thought for ${s}s`;
  return `Thought for ${Math.floor(s / 60)}m ${s % 60}s`;
}

// The user's Run note to a lane (lib/runnote.js noteText: "Sam ran `cmd` from Control Room: OK (exit 0) in 1 s.", the name
// from config userName) is not a message the user typed: it draws as a quiet line on the user's side, "Sam ran a command ✓", opening to the note
// (ruled 2026-11-06 5:22 PM CST). → { label, ok } or null.
const RAN_NOTE = /^(\p{L}[\p{L} .'-]{0,39}?) ran (?:your (\d+) commands|`[\s\S]*?`(?: \(\+\d+ lines\))?) from (?:Control Room|Switchboard): ([^\n]*)/u;
const SENT_NOTE = /^\p{L}[\p{L} .'-]{0,39}? sent the email you drafted ✓/u;
function ranOf(text) {
  const m = String(text ?? "").trim().match(RAN_NOTE);
  if (!m) return null;
  const ok = /^(all )?OK\b/.test(m[3]), done = ok || /^(command \d+ )?failed\b/.test(m[3]);
  const what = m[2] ? `${m[2]} commands` : "a command";
  return { ok, label: `${m[1]} ran ${what} ${ok ? "✓" : done ? "· failed" : "· didn't finish"}` };
}

// What an opened peer-message line shows: the message's text without Claude Code's lead-in, cut at about PEER_CAP
// chars (on a line break when there is one near) unless all. → { text, more } (more: something was cut).
const PEER_CAP = 1200;
function peerText(body, all = false) {
  const t = String(body ?? "").replace(/^\s*Another Claude session sent a message:\s*/, "").trim();
  if (all || t.length <= PEER_CAP) return { text: t, more: false };
  const nl = t.lastIndexOf("\n", PEER_CAP);
  return { text: t.slice(0, nl > PEER_CAP * 0.6 ? nl : PEER_CAP).trimEnd(), more: true };
}

// items: chat items in order. opts.working: the agent is mid-turn (adds the live line: the running call,
// or "Thinking", with since = when it started, for a ticking timer).
// Blocks: { type: "user", text, images, queued, midTurn } | { type: "text", text, ts? } | { type: "note", text, peer, body? }
//       | { type: "steps", id, thinking, thoughtMs, thoughts[], summary, failed, lines[{ cat, label, details[] }] }
//       | { type: "live", label, since } | { type: "sublive", id, label, since } (one per running sub-agent)
//       | { type: "waiting", id, label, since, amber, amberAt } (a peer ask with no answer yet)
//       | { type: "ran", id, ts, text, label, ok } (the user's Run note: a quiet line on the user's side, ranOf)
//       | { type: "sent", id, ts, text, label, queued? } (a button's send that is not the user's words: one quiet line, lib/buttontag.js)
//       | { type: "waited", id, label, ms } (that ask answered: "Waited on B", just above the answer)
//       | { type: "notice", id, ts, text } (the agent's own notification to the user: a card)
//       | { type: "findings", id, ts, level, list, more } (a code review's findings: a card, one row a finding)
//       | { type: "pages", id, pages: [{ url, title }] } (pages a turn published and no reply of it carried)
// A proposed plan is a note with a body ("Plan proposed" / "Plan approved" / "Plan sent back": it opens to the plan).
// A text block may carry pages: [{ url, title }], the pages published since the turn's last reply (link cards under it).
// opts.nameOf(key) → a peer's short name (its letter), for sends and waits; items carry peerKey (main.js).
// A /clear's own command row opens the new transcript, so the divider would sit above it, reading "New session" when
// the pid was not known yet (ruled 2026-11-10 9:09 AM CST). A divider followed by a "/clear"
// note swaps with it and reads "Cleared", so the rule comes right after the /clear entry.
function clearAfterCommand(blocks) {
  const out = blocks.slice();
  for (let i = 0; i + 1 < out.length; i++) {
    const d = out[i], c = out[i + 1];
    if (!d || !d.divider || !c || c.type !== "note" || c.divider || !/^\/clear\b/.test(String(c.text || "").trim())) continue;
    out[i] = c; out[i + 1] = { ...d, text: "Cleared" }; i++;
  }
  // A self-clear's wake line with no divider just above it (the switch went unseen: the app restarted, or the page
  // starts there) becomes the divider itself, so a clear always reads as a break (ruled 2026-11-10 9:20 AM CST:
  // The user saw only that quiet line, left-aligned). The divider is looked for back to the user's last message, not just two
  // blocks: a background-task notice can wake the fresh session first, and its reply then sat between the real
  // divider and the wake line, drawing the one clear twice (the user's 11:19 AM CST screenshot, 2026-11-10).
  for (let i = 0; i < out.length; i++) {
    const w = out[i];
    if (!w || w.type !== "note" || w.divider || !(w.wake || isWake(w.text))) continue;
    let near = false;
    for (let j = i - 1; j >= 0 && out[j]?.type !== "user" && !near; j--) near = Boolean(out[j]?.divider);
    if (!near) out[i] = { type: "note", text: "Cleared", divider: true, id: w.id, ts: w.ts || 0 };
  }
  return out;
}

// An "echo" (lib/transcript.js echoItems) is his mid-turn message as the model saw it. Where Claude Code also wrote the
// queued_command twin (2.1.322: the item just before), the twin is his bubble and the echo is dropped; with no twin
// nearby it becomes his mid-turn bubble, so the app's dimmed send finds its arrival. Paired by nearness, never by text
// alone: the same short "yes" sent twice is two messages.
const ECHO_NEAR = 8;
function echoesAsHis(items) {
  if (!items.some((it) => it && it.kind === "echo")) return items;
  const used = new Set();
  return items.flatMap((it, i) => {
    if (!it || it.kind !== "echo") return [it];
    const k = hisKey(it.text);
    for (let d = 1; d <= ECHO_NEAR; d++) for (const j of [i - d, i + d]) {
      const x = items[j];
      if (x && x.kind === "user" && x.midTurn && !used.has(j) && hisKey(x.text) === k) { used.add(j); return []; }
    }
    return [{ ...it, kind: "user", midTurn: true }];
  });
}

function fold(items, opts = {}) {
  const blocks = [];
  let steps = null;
  const failed = new Set(), done = new Set();
  for (const it of items || []) if (it && it.kind === "result" && it.toolId) { done.add(it.toolId); if (it.error) failed.add(it.toolId); }
  let lastTs = 0, running = null;
  const asked = new Map(); // peer key → ms of the first ask still waiting on it
  // Published pages (a result's page): held for the turn's next reply, so the steps run is never broken and nothing
  // jumps mid-turn. A page whose address a reply of the turn already holds draws no card; one no reply carried becomes
  // its own block when the turn ends (the user's next message, or the end of a chat that is not working).
  let turn = { held: new Map(), shown: new Set(), texts: [] };
  const tidyTurn = () => {
    for (const b of turn.texts) {
      if (!b.pages) continue;
      b.pages = b.pages.filter((p) => !turn.texts.some((x) => String(x.text || "").includes(p.url)));
      if (!b.pages.length) delete b.pages;
    }
  };
  const endTurn = () => {
    tidyTurn();
    const pages = [...turn.held].map(([url, title]) => ({ url, title })).filter((p) => !turn.texts.some((x) => String(x.text || "").includes(p.url)));
    if (pages.length) blocks.push({ type: "pages", id: "pages:" + pages[0].url, pages });
    turn = { held: new Map(), shown: new Set(), texts: [] };
  };
  items = echoesAsHis(items || []);
  items.forEach((it, n) => {
    if (!it || typeof it !== "object") return;
    if (it.ts) lastTs = it.ts;
    if (it.kind === "result" && it.page && typeof it.page.url === "string" && !turn.shown.has(it.page.url)) turn.held.set(it.page.url, it.page.title || "");
    if (it.kind === "result" || it.kind === "taskdone") return;
    if (it.kind === "thinking" || it.kind === "tool") {
      if (!steps) {
        steps = { type: "steps", id: it.id || "steps:" + n, thinking: false, thoughtMs: 0, thoughts: [], lines: [] };
        blocks.push(steps);
      }
      if (it.kind === "thinking") {
        steps.thinking = true;
        steps.thoughtMs += it.ms || 0;
        if (it.text) steps.thoughts.push(it.text);
      } else {
        const cat = categoryOf(it.name);
        const last = steps.lines[steps.lines.length - 1];
        // A plan the user sent back is an answer, not a failure (its own line says "Plan sent back").
        const detail = { name: it.name, summary: it.summary || "", failed: cat !== "plan" && !!(it.toolId && failed.has(it.toolId)) };
        if (cat === "message") {
          // A raw uds: address is no name; opts.nameOf turns the peer's key into its letter.
          detail.to = (it.peerKey && opts.nameOf && opts.nameOf(it.peerKey)) || (/^uds:/.test(detail.summary) ? "" : detail.summary);
          detail.summary = detail.to;
          // An ask that wants a reply opens a wait on that peer; a later one-way send to it ends the wait unanswered
          // (state.js nextWaiting, the same rule as the live "Waiting on B" line).
          if (it.peerKey && it.asks) { if (!asked.has(it.peerKey)) asked.set(it.peerKey, it.ts || 0); }
          else if (it.peerKey) asked.delete(it.peerKey);
        }
        running = it.toolId && !done.has(it.toolId) ? it : null;
        if (last && last.cat === cat) last.details.push(detail);
        else steps.lines.push({ cat, details: [detail] });
      }
      return;
    }
    steps = null;
    running = null;
    if (it.kind === "user") endTurn();
    const ran = it.kind === "user" ? ranOf(it.text) : null;
    if (ran) blocks.push({ type: "ran", id: it.id, ts: it.ts || 0, text: it.text, ...ran });
    // A wake under the new label ("[Switchboard · automatic: Cleared]", his 12-17): under the divider, folded to one
    // "Wake-up from Control Room" line that opens to the words (his 12-18: the named wake drew as a grey paragraph).
    // The label says who typed it, like the agents' wake-ups; the divider above already says why.
    else if (it.kind === "user" && it.button && !it.button.his && it.button.name === "Cleared") blocks.push({ type: "note", text: CR_WAKE_LABEL, body: it.text, wake: true, id: it.id, ts: it.ts || 0 });
    // A button's pre-written text is not the user's message: one quiet line on the user's side that opens to the text. Where the
    // words are the user's own (", his words") it stays the user's bubble.
    else if (it.kind === "user" && it.button && !it.button.his) blocks.push({ type: "sent", id: it.id, ts: it.ts || 0, text: it.text, label: Btn.lineOf(it.button.name, it.text, it.button.source), ...cardOf(it.button, it.text) });
    // A Sent note typed before it carried its tag (the email-draft cards' sentNoteText): the same quiet line.
    else if (it.kind === "user" && SENT_NOTE.test(String(it.text || "").trim())) blocks.push({ type: "sent", id: it.id, ts: it.ts || 0, text: it.text, label: Btn.lineOf("Email sent") });
    // The self-clear script's wake line is not the user's message: a quiet line under the "Cleared" divider (lib/pastchats.js).
    else if (it.kind === "user" && isWake(it.text)) blocks.push({ type: "note", text: CR_WAKE_LABEL, body: it.text, wake: true, id: it.id, ts: it.ts || 0 });
    // An agent's wake-up typed into the pane ("continue D — the Mac rebooted…", the Integrator or agent-watchdog) is not
    // the user's message (his 7:28 AM CST 12-05): a quiet line that opens to the text, never his bubble or "↑ You".
    else if (it.kind === "user" && AGENT_WAKE.test(String(it.text || "").trim())) blocks.push({ type: "note", text: wakeLabel(String(it.text || "")), body: it.text, id: it.id, ts: it.ts || 0 });
    // A script's message ("[Clear refused] …", "Clear refused: …"): the same quiet line, its label, opening to the text.
    else if (it.kind === "user" && autoLabel(it.text)) blocks.push({ type: "note", text: autoLabel(it.text), body: it.text, id: it.id, ts: it.ts || 0 });
    else if (it.kind === "user") blocks.push({ type: "user", text: it.text, images: it.images || 0, id: it.id, midTurn: !!it.midTurn, ts: it.ts || 0, ...cardOf(it.button, it.text) });
    else if (it.kind === "assistant") {
      const b = { type: "text", text: it.text, id: it.id, ...(it.ts ? { ts: it.ts } : {}) };
      if (turn.held.size) { b.pages = [...turn.held].map(([url, title]) => ({ url, title })); for (const p of b.pages) turn.shown.add(p.url); turn.held.clear(); }
      turn.texts.push(b);
      blocks.push(b);
    }
    else if (it.kind === "notice") blocks.push({ type: "notice", text: it.text, id: it.id, ts: it.ts || 0 });
    else if (it.kind === "findings") blocks.push({ type: "findings", level: it.level || "", list: Array.isArray(it.list) ? it.list : [], more: it.more || 0, id: it.id, ts: it.ts || 0 });
    // A proposed plan: one quiet line that opens to the plan (chat.js peerNoteHtml), named by what became of it.
    else if (it.kind === "plan") blocks.push({ type: "note", peer: false, text: it.toolId && failed.has(it.toolId) ? "Plan sent back" : it.toolId && done.has(it.toolId) ? "Plan approved" : "Plan proposed", body: it.text, id: it.id, ts: it.ts || 0 });
    else if (it.kind === "note") {
      // Claude Code records one /compact twice: the typed line, then (written AFTER the "Compacted" marker,
      // with the earlier time) its <command-name> echo. Keep one, so a finished compact never looks restarted.
      const dup = /^\/compact\b/.test(it.text) && blocks.some((x) => x.type === "note" && x.text === it.text && Math.abs((x.ts || 0) - (it.ts || 0)) < 5000);
      // The peer it waited on answered (or went idle): the wait is over, said in the past tense where it ended
      // (ruled 2026-11-06 5:19 PM CST: "Waiting on B" read as if it still waited).
      if (it.peer && it.peerKey && asked.has(it.peerKey)) {
        const from = asked.get(it.peerKey);
        asked.delete(it.peerKey);
        const who = (opts.nameOf && opts.nameOf(it.peerKey)) || it.peerKey;
        blocks.push({ type: "waited", id: "waited:" + (it.id || n), label: "Waited on " + who, ms: from && it.ts ? Math.max(0, it.ts - from) : 0 });
      }
      // A peer message keeps its text (body) so the line can open in place to show it (chat.js, peerText); so does
      // any other note that has one (a background task's notice, a scheduled check-in, Stop hook feedback).
      if (!dup) blocks.push({ type: "note", text: it.text, peer: !!it.peer, id: it.id, ts: it.ts || 0, ...(it.divider ? { divider: true, ...(Number.isFinite(it.tokens) ? { tokens: it.tokens } : {}) } : {}), ...(!it.idle && peerText(it.body).text ? { body: it.body } : {}) });
    }
  });
  if (opts.working) tidyTurn(); else endTurn();
  for (const b of blocks) {
    if (b.type !== "steps") continue;
    b.thoughtLabel = b.thinking ? thoughtLabel(b.thoughtMs) : "";
    for (const l of b.lines) l.label = lineLabel(l);
    b.failed = b.lines.reduce((n, l) => n + l.details.filter((d) => d.failed).length, 0);
    b.summary = summaryLabel(b);
  }
  // A /compact with no "Compacted" after it yet: Claude Code is compacting (no hook marks it working).
  const lastNote = [...blocks].reverse().find((x) => x.type === "note");
  const compacted = (n) => blocks.some((x) => x.type === "note" && x.text === "Compacted" && (x.ts || 0) >= (n.ts || 0));
  const compacting = lastNote && /^\/compact\b/.test(lastNote.text) && blocks[blocks.length - 1] === lastNote && !compacted(lastNote);
  if (compacting) blocks.push({ type: "live", label: "Compacting…", since: lastNote.ts || lastTs, compacting: true });
  else if (opts.working) {
    // A command running in the foreground (bash: true) offers Run in background (chat.js, SPEC § Run in background).
    blocks.push(running ? { type: "live", label: nowLabel(running), since: running.ts || lastTs, ...(categoryOf(running.name) === "bash" ? { bash: true, cmd: running.command || "" } : {}) }
      : { type: "live", label: "Thinking…", since: lastTs || opts.since || 0 });
  }
  // opts.subagents: [{ id, toolId, description, since }] running now (lib/subagents.js), each a quiet line under
  // the live one, or alone at the bottom once the turn ended. A foreground agent that is the running call already
  // is the live line.
  for (const a of opts.subagents || []) {
    if (running && a.toolId && running.toolId === a.toolId) continue;
    blocks.push({ type: "sublive", id: "sub:" + a.id, label: "Agent: " + (a.description || "working"), since: a.since || 0 });
  }
  // opts.waiting: S.waitingChip's result (null when not waiting), one quiet line under the helpers, working or not.
  const w = opts.waiting;
  if (w && w.who) blocks.push({ type: "waiting", id: "waiting", label: "Waiting on " + w.who, since: w.since || 0, amber: !!w.amber, amberAt: w.amberAt || 0 });
  // opts.pending: [{ text, at, held? }] sent from this app and not yet in the transcript. Only the app's own sends
  // are shown early: Claude Code's queue also holds timers and idle notices, and does not say whose a line is.
  // A sent one sits ABOVE the live line, where the real row will land; one held for the turn's end sits below.
  const liveAt = blocks.findIndex((x) => x.type === "live");
  // While a /compact runs, Claude Code keeps what the user sends and delivers it after "Compacted": so a sent one sits
  // BELOW the "Compacting…" line, dimmed, "Sends after compact" (ruled 2026-11-05), until the transcript has it.
  const duringCompact = liveAt >= 0 && !!blocks[liveAt].compacting;
  const early = [], late = [];
  // The oldest loaded row's time. A refresh loads only the newest page (phone pull: 80 rows), so a send older than all
  // of it has landed off-screen; matching its text would miss it and redraw it at the bottom as new (the user
  // 2026-11-06 5:16 PM CST, the Integrator chat).
  const oldest = (items || []).reduce((m, it) => (it && it.ts && (!m || it.ts < m) ? it.ts : m), 0);
  for (const p of opts.pending || []) {
    if (p.at !== Infinity && !p.held && oldest && oldest > p.at + 5000) continue;
    // A slash command arrives as a note ("/compact"), not as the user's message (arrivedIn).
    const arrived = arrivedIn(blocks, p);
    // Dim only while it really waits: sent to a busy agent (Claude Code queues it) or held for the turn's end.
    // held: the caption for one not sent yet ("Waiting · sends …"), so it never reads as already sent.
    // A sent slash command shows as the quiet command line it will become, never first as the user's bubble (2026-11-05).
    const slash = !p.held && /^\/[a-z][\w:-]*(\s|$)/i.test(String(p.text).trim()) && String(p.text).length < 200;
    // hid: a message still held in this app (never one already typed into the pane) can be pulled back (its ×).
    // A button's send shows as the quiet line it will become, never first as the user's bubble.
    const line = !p.held && p.button && !p.button.his ? { type: "sent", id: "sent:" + p.at, ts: 0, text: p.text, label: Btn.lineOf(p.button.name, p.text, p.button.source), queued: true, ...cardOf(p.button, p.text) } : null;
    if (!arrived && line) early.push(line);
    else if (!arrived && slash) early.push({ type: "note", text: String(p.text).trim().replace(/\s+/g, " ") });
    else if (!arrived && p.at !== Infinity && duringCompact) early.push({ type: "user", text: p.text, images: 0, queued: true, after: "Sends after compact" });
    else if (!arrived) (p.at === Infinity ? late : early).push({ type: "user", text: p.text, images: 0, ...cardOf(p.button, p.text), queued: p.at === Infinity || !!p.queued, ...(p.held || p.fail ? { held: p.held || "", ...(p.fail ? { fail: p.fail } : {}), ...(p.hid ? { hid: p.hid } : {}) } : {}) });
  }
  if (duringCompact) blocks.push(...early); // under the Compacting… line (and any helper lines)
  else if (liveAt >= 0) blocks.splice(liveAt, 0, ...early); else blocks.push(...early);
  blocks.push(...late);
  return clearAfterCommand(blocks);
}

// Has this app's send landed in the folded rows? A slash command arrives as a note, a button's send as its line.
// Compared without whitespace: Claude Code stores line breaks and spacing a little differently than typed. A held send's
// answer can come back slowly and the phone's clock can run ahead of the Mac's: a row up to a minute before the echo is
// still its arrival (ruled 2026-11-10 8:11 AM CST: an older message stuck at the bottom).
// card: a note sent from Notes, or Done / Reply on a lane's note, whoever's words it holds (chat.js noteCardHtml).
function cardOf(button, text) { const card = button ? Btn.noteOf(button.name, text) : null; return card ? { card } : {}; }
const ARRIVED_SLACK_MS = 60 * 1000;
function arrivedIn(blocks, p) {
  return blocks.some((x) => (x.type === "user" || x.type === "note" || x.type === "ran" || x.type === "sent") && hisKey(x.text) === hisKey(p.text) && (!x.ts || x.ts >= p.at - ARRIVED_SLACK_MS));
}
// The sends of `pending` the transcript does not hold yet. compact.js readyNow: a Clear's notes message that already
// arrived no longer blocks the second tap's shortcut (it sent a second notes round within 10 min, 2026-12-11 audit).
function unarrived(items, pending) {
  const list = Array.isArray(pending) ? pending : [];
  if (!list.length) return [];
  const blocks = fold(items || [], {});
  return list.filter((p) => !arrivedIn(blocks, p));
}

const api = { fold, unarrived, thoughtLabel, elapsed, peerText, PEER_CAP, WAKE, REPLY_WAKE, isWake, autoLabel, askSplit };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRFold = api;
}
