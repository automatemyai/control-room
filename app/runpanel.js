"use strict";
// Run and Copy, part 2 (SPEC "Status under the block", "Needs an answer", "Details"; redesign 2026-11-30): a run shows
// on its own code block, both doors. Under the code: one status line ("● Running 0:32" + Stop · "✓ Done 9:31 AM · Sent
// to C" · "✗ Failed … " + Retry), swapped for an asking box while the command waits on an answer (Yes / No, a one-line
// answer, or a hidden password box), and Details (closed by default: exit code, folder, time, output, Copy / Send to /
// Open in Terminal, previous runs). Nothing sits above the composer but a pill, "Answer needed ↓", while an asking block
// is scrolled out of view. Every answer is typed into the run's own crrun window by main, on a pointer click or tap
// only, never on Enter. The words and the rules are lib/runcard.js (statusLine, askOf, noteView, blockRuns).

const runUi = {}; // lane -> { runs, outs: id -> main's last read, seen: id -> when its output last changed, open / pick: per block, other / msg / busy: per run, pill }
const ui = (k) => (runUi[k] ||= { runs: [], outs: {}, seen: {}, open: {}, pick: {}, other: {}, msg: {}, busy: {}, pill: "" });
const RC = CRRunCard;
const MAX_REPLY = 200;
// A block's line is ONE node kept across the log's redraws (chat.js rebuilds the log's HTML): a half-typed answer and
// the output's scroll survive a new message arriving. "lane\0block" -> node.
const cbrNodes = new Map();
let cbrFocus = null; // the node key whose answer box had focus when the log was rebuilt under it

async function loadRuns(k) {
  const r = await Promise.resolve(runDoor(k).runs()).catch(() => null);
  if (!r || !r.ok) return;
  mergeRuns(k, r.runs);
}

// The list as main has it; a run already known keeps its object (what a poll learned stays: secret, command text).
function mergeRuns(k, list) {
  const u = ui(k), had = new Map(u.runs.map((x) => [x.id, x]));
  u.runs = list.map((x) => (had.has(x.id) ? Object.assign(had.get(x.id), x, { command: x.command ?? had.get(x.id).command }) : x));
  syncRunLines(k);
}

// A run just started from the confirm: its block shows it at once.
function showRun(k, run) {
  const u = ui(k);
  u.runs = [run, ...u.runs.filter((r) => r.id !== run.id)];
  syncRunLines(k);
  pollRun(k, run.id);
}

// The user sent this run's output himself (run.js showSendPreview): its line turns to "Sent to C" on the next read.
function runSent(k, id) { pollRun(k, id); }

// A message under a run's line (Stop failed, a reply not sent, Terminal did not open); "" clears it.
function runSay(k, msg, id) {
  const u = ui(k), rid = id || u.runs[0]?.id;
  if (!rid) return;
  if (msg) u.msg[rid] = msg; else delete u.msg[rid];
  syncRunLines(k);
}

// ---------- which runs are a block's ----------

const blockMatches = (k, cb) => {
  const pre = cb && cb.querySelector(":scope > pre");
  const since = Number(cb.closest("[data-ts]")?.dataset.ts) || 0; // the message's time: earlier runs are another message's
  return pre ? RC.blockRuns(CRShell.commandFromBlock(pre.textContent), ui(k).runs, k, since) : [];
};
const blockKey = (cb) => (Number(cb.closest("[data-ts]")?.dataset.ts) || 0) + "|" + (cb.querySelector(":scope > pre")?.textContent || "");

// Does this block's newest run wait on him right now? (lib/runcard.js askOf: a secret prompt, a question quiet for 3 s,
// or no output for 2 minutes.) A Run all asks only on the step that is running.
function runAsk(k, m) {
  const u = ui(k), r = m.run;
  if (r.status !== "running" || (m.step && m.cls !== "live")) return null;
  const out = u.outs[r.id];
  return RC.askOf(r, out ? out.text : "", u.seen[r.id] ? Date.now() - u.seen[r.id] : 0);
}

// ---------- the HTML ----------

const prevWord = (m) => (m.cls === "ok" ? "Done" : m.cls === "bad" ? "Failed" : m.cls === "live" ? "Running" : m.text);

function runAskHtml(k, r, ask, tail) {
  const id = esc(r.id), secret = ask.kind === "secret", box = secret || ui(k).other[r.id];
  const input = secret
    ? `<input class="cbr-in" data-cbr-in="${id}" data-cbr-secret type="password" autocomplete="new-password" maxlength="${MAX_REPLY}" placeholder="Password" aria-label="${esc(ask.heading)}">`
    : `<input class="cbr-in" data-cbr-in="${id}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="${MAX_REPLY}" aria-label="Answer">`;
  return `<div class="cbr-ask"><div class="cbr-q">${esc(ask.heading)}</div>
    <div class="cbr-row">${ask.kind === "yn" ? `<button class="cbr-b go" data-cbr-ans="${esc(ask.yes)}" data-id="${id}">Yes</button><button class="cbr-b" data-cbr-ans="${esc(ask.no)}" data-id="${id}">No</button>` : ""}${
    box ? `${input}<button class="cbr-b go" data-cbr-send="${id}">Send</button>` : `<button class="cbr-link" data-cbr-other="${id}">Other answer</button>`}<span class="cbr-sp"></span>${tail}</div>
    ${secret ? `<div class="cbr-hint">Not saved.</div>` : ""}</div>`;
}

function runDetailsHtml(k, ms, m) {
  const u = ui(k), r = m.run, out = u.outs[r.id], who = shortName(k), id = esc(r.id);
  const exits = (out && out.stepExits) || r.stepExits || [], exit = m.step ? exits[m.step - 1] : r.exit;
  const took = r.status === "running" ? "Running" : RC.tookText((r.endedAt || r.startedAt) - r.startedAt);
  const prev = ms.slice(1);
  return `<div class="cbr-det">
    <div class="cbr-kv"><span>Exit code</span><span>${exit === null || exit === undefined ? "–" : esc(String(exit))}</span><span>Folder</span><span>${esc(String(r.cwd || "").replace(/^\/Users\/[^/]+/, "~"))}</span><span>Time</span><span>${esc(took)}</span></div>
    <div><div class="cbr-sub">Output</div><div class="cbr-out" data-cbr-out="${id}" data-step="${m.step || ""}" tabindex="0"></div></div>
    <div class="cbr-row"><button class="cbr-b" data-cbr-copy="${id}">Copy</button>${runLinked(k) ? "" : `<button class="cbr-b" data-cbr-sendout="${id}">Send to ${esc(who)}</button>`}${
    r.window && !window.CR_PHONE && !runLinked(k) ? `<button class="cbr-b" data-cbr-term="${id}">Open in Terminal</button>` : ""}</div>
    ${prev.length ? `<div><div class="cbr-sub">Previous runs</div><div class="cbr-hist">${prev.map((p) => `<button class="cbr-pick" data-cbr-pick="${esc(p.run.id)}" aria-pressed="${p.run.id === r.id}"><span>${esc(centralTime(p.run.endedAt || p.run.startedAt))}</span><span class="${esc(p.cls)}">${esc(prevWord(p))}</span></button>`).join("")}</div></div>` : ""}
  </div>`;
}

// One block's run: the status line or the asking box, a message, and Details when open. The ticking time is filled in
// after (a "\u0001" here), so this string changes only when the state does.
function runLineHtml(k, key, ms) {
  const u = ui(k), m = ms[0], r = m.run, id = esc(r.id), open = !!u.open[key];
  const ask = runAsk(k, m), s = RC.statusLine(m, shortName(k), centralTime);
  const tail = `<button class="cbr-link" data-cbr-det aria-expanded="${open}">Details${open ? " ▴" : ""}</button>${s.stop ? `<button class="cbr-b" data-cbr-stop="${id}">Stop</button>` : ""}${s.retry ? `<button class="cbr-b" data-cbr-retry>Retry</button>` : ""}`;
  const top = ask ? runAskHtml(k, r, ask, tail)
    : `<div class="cbr-line"><span class="cbr-what ${esc(s.cls)}">${s.live ? `<span class="cbr-dot" aria-hidden="true"></span>` : ""}${esc(s.label)}${s.live ? ` <span class="tick" data-since="${Number(s.since) || 0}">\u0001</span>` : ""}</span>${
      s.told ? `<span class="cbr-told ${esc(s.told.cls)}"${s.told.title ? ` title="${esc(s.told.title)}"` : ""}>${esc(s.told.text)}</span>` : ""}<span class="cbr-sp"></span>${tail}</div>`;
  const shown = ms.find((x) => x.run.id === u.pick[key]) || m;
  return top + (u.msg[r.id] ? `<div class="cbr-msg">${esc(u.msg[r.id])}</div>` : "") + (open ? runDetailsHtml(k, ms, shown) : "");
}

// The pill above the composer (the slot app.js and phone.js draw): only while an asking block is out of the log's view.
function runPanelHtml(k) {
  const p = ui(k).pill;
  return p ? `<button class="cbr-pill" data-cbr-jump="${esc(k)}">Answer needed ${p === "up" ? "↑" : "↓"}</button>` : "";
}

// ---------- drawing ----------

// Details' output box: main's last read (a Run all step: that step's part), stuck to its end unless he scrolled up.
function fillRunOut(k, el) {
  const o = el.querySelector("[data-cbr-out]");
  if (!o) return;
  const u = ui(k), id = o.dataset.cbrOut, out = u.outs[id];
  if (!out) { pollRun(k, id); return; }
  const step = Number(o.dataset.step) || 0, text = step && out.steps ? RC.splitOutput(out.text, out.steps.length)[step - 1] : out.text;
  if (o.textContent !== text) o.textContent = text || "";
  if (o._stick !== false) o.scrollTop = o.scrollHeight; else if (o.scrollTop !== o._top) o.scrollTop = o._top || 0;
}

// After each log render (chat.js) and each change: every runnable block with a run gets its line; the header's Run hides
// once the block has a run (Retry is the line's).
function syncRunLines(k) {
  const log = document.querySelector(`[data-log="${CSS.escape(k)}"]`);
  if (!log) return;
  const u = ui(k), live = new Set();
  log.querySelectorAll(".cb").forEach((cb) => {
    const btn = cb.querySelector(":scope > .cb-head [data-cb-run]");
    if (!btn) return;
    const ms = u.runs.length ? blockMatches(k, cb) : [];
    btn.hidden = ms.length > 0;
    let el = cb.querySelector(":scope > .cb-run");
    if (!ms.length) { el?.remove(); return; }
    const key = blockKey(cb), nk = k + "\u0000" + key;
    live.add(nk);
    if (!el) {
      el = cbrNodes.get(nk);
      if (!el || el.isConnected) { el = document.createElement("div"); el.className = "cb-run"; }
      el.dataset.cbr = key;
      cbrNodes.set(nk, el);
      cb.appendChild(el);
      if (cbrFocus === nk && (!document.activeElement || document.activeElement === document.body)) el.querySelector("[data-cbr-in]")?.focus({ preventScroll: true });
    }
    const html = runLineHtml(k, key, ms);
    if (el._html !== html) {
      // A redraw keeps a half-typed answer, its focus and caret (never in page state: carried across this one call), and
      // the output box's scroll.
      const inp = el.querySelector("[data-cbr-in]"), typing = !!inp && document.activeElement === inp, o = el.querySelector("[data-cbr-out]");
      const was = inp ? { id: inp.dataset.cbrIn, secret: inp.hasAttribute("data-cbr-secret"), value: inp.value, sel: [inp.selectionStart, inp.selectionEnd] } : null;
      el.innerHTML = html; el._html = html;
      const ni = el.querySelector("[data-cbr-in]"), no = el.querySelector("[data-cbr-out]");
      if (ni && was && was.id === ni.dataset.cbrIn && was.secret === ni.hasAttribute("data-cbr-secret")) {
        ni.value = was.value;
        if (typing) { ni.focus({ preventScroll: true }); try { ni.setSelectionRange(was.sel[0], was.sel[1]); } catch { /* fine */ } }
      }
      if (no && o && no.dataset.cbrOut === o.dataset.cbrOut) { no._stick = o._stick; no._top = o._top; }
      el.querySelectorAll(".tick[data-since]").forEach((t) => { t.textContent = CRFold.elapsed(Date.now() - Number(t.dataset.since)); });
    }
    el.classList.toggle("asking", !!el.querySelector(":scope > .cbr-ask"));
    fillRunOut(k, el);
  });
  for (const nk of [...cbrNodes.keys()]) if (nk.startsWith(k + "\u0000") && !live.has(nk)) cbrNodes.delete(nk);
  drawRunPill(k);
}

function hiddenAsk(k) {
  const log = document.querySelector(`[data-log="${CSS.escape(k)}"]`);
  if (!log) return null;
  const lr = log.getBoundingClientRect();
  for (const el of log.querySelectorAll(".cb-run.asking")) {
    const r = el.getBoundingClientRect();
    if (r.bottom < lr.top + 8) return { el, dir: "up" };
    if (r.top > lr.bottom - 8) return { el, dir: "down" };
  }
  return null;
}

function drawRunPill(k) {
  const u = ui(k), h = hiddenAsk(k);
  u.pill = h ? h.dir : "";
  const slot = document.querySelector(`[data-runp="${CSS.escape(k)}"]`), html = runPanelHtml(k);
  if (slot && slot._html !== html) { slot.innerHTML = html; slot._html = html; if (typeof fitDraftsSoon === "function") fitDraftsSoon(); }
}

// ---------- reading runs ----------

async function pollRun(k, id) {
  const u = ui(k);
  if (u.busy[id]) return;
  u.busy[id] = true;
  const res = await Promise.resolve(runDoor(k).output(id)).catch(() => null);
  delete u.busy[id];
  const r = u.runs.find((x) => x.id === id);
  if (!res || !res.ok || !r) return;
  const run = res.run, had = u.outs[id];
  if (!had || had.text !== run.text) u.seen[id] = Date.now();
  Object.assign(r, { status: run.status, exit: run.exit, window: run.window, waiting: !!run.waiting, secret: !!run.secret, answered: !!run.answered, note: run.note || null,
    command: r.command ?? run.command, ...(run.endedAt ? { endedAt: run.endedAt } : {}), ...(run.stepExits ? { stepExits: run.stepExits } : {}) });
  u.outs[id] = run;
  syncRunLines(k);
}

// ~4×/s for each lane's running runs (the phone, and a linked Mac's chat: once a second, over the network). A finished run whose note is still
// on its way is read every 2 s until it is sent or dropped. A lane with a running run is redrawn each tick (a string
// compare when nothing changed): a question shows once its output has been quiet for 3 s.
let runTick = 0;
setInterval(() => {
  if (typeof panes === "undefined") return; // app.js (which declares it) has not run yet on a slow first load
  const fourth = runTick++ % 4 === 0, now = Date.now();
  for (const k of panes) {
    const u = runUi[k];
    if (!u) continue;
    let live = false;
    const slow = (!!window.CR_PHONE || runLinked(k)) && !fourth;
    for (const r of u.runs) {
      if (r.status === "running") { live = true; if (!slow) pollRun(k, r.id); }
      else if (r.note && ["waiting", "held", "sending"].includes(r.note.phase) && now - (r.notedAt || 0) >= 2000) { r.notedAt = now; pollRun(k, r.id); }
    }
    if (live) syncRunLines(k);
  }
}, 250);

// While any of the lane's runs runs, its list is read again every 5 s (a run started at the other door shows up).
setInterval(() => {
  if (typeof panes === "undefined") return;
  for (const k of panes) if (runUi[k] && runUi[k].runs.some((x) => x.status === "running")) refreshRuns(k);
}, 5000);

async function refreshRuns(k) { return loadRuns(k); }

// Back in view (the phone unlocked, the window shown again): each open chat's runs are read once more, so a run
// started at the other door while this one was away shows under its block.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || typeof panes === "undefined") return;
  for (const k of panes) if (!(typeof isInbox === "function" && isInbox(k))) refreshRuns(k);
});

// ---------- his clicks ----------

document.addEventListener("click", async (e) => {
  const t = e.target.closest?.("[data-cbr-jump],[data-cbr-det],[data-cbr-stop],[data-cbr-retry],[data-cbr-copy],[data-cbr-sendout],[data-cbr-term],[data-cbr-pick],[data-cbr-other],[data-cbr-ans],[data-cbr-send]");
  if (!t) return;
  const d = t.dataset;
  if (d.cbrJump) { pinned[d.cbrJump] = false; hiddenAsk(d.cbrJump)?.el.scrollIntoView({ block: "center", behavior: Motion.reduced() ? "auto" : "smooth" }); return; }
  const el = t.closest(".cb-run"), cb = el?.closest(".cb"), k = cb?.closest("[data-pane]")?.dataset.pane;
  if (!k) return;
  const u = ui(k), key = el.dataset.cbr;
  if (d.cbrDet !== undefined) { if (u.open[key]) { delete u.open[key]; delete u.pick[key]; } else u.open[key] = true; syncRunLines(k); return; }
  if (d.cbrPick) { if (u.pick[key] === d.cbrPick) delete u.pick[key]; else u.pick[key] = d.cbrPick; syncRunLines(k); return; }
  if (d.cbrRetry !== undefined) { const pre = cb.querySelector(":scope > pre"); if (pre) askRun(k, CRShell.commandFromBlock(pre.textContent), pre.textContent); return; }
  if (d.cbrOther) { u.other[d.cbrOther] = true; syncRunLines(k); el.querySelector("[data-cbr-in]")?.focus({ preventScroll: true }); return; }
  if (d.cbrCopy) { const o = el.querySelector("[data-cbr-out]"); if (o) copyText(o.textContent, t); return; }
  if (d.cbrSendout) { const out = u.outs[d.cbrSendout]; if (out) showSendPreview(k, out); return; }
  if (d.cbrTerm) { const res = await window.cr.runOpen(d.cbrTerm); runSay(k, res.ok ? "" : "Could not open Terminal: " + res.error, d.cbrTerm); return; }
  if (d.cbrStop) { const res = await Promise.resolve(runDoor(k).stop(d.cbrStop)).catch(() => null) || { ok: false, error: "No answer." }; runSay(k, res.ok ? "" : res.error, d.cbrStop); pollRun(k, d.cbrStop); return; }
  // An answer: his tap or click only, never a key.
  if (e.detail < 1 || t.disabled) return;
  const id = d.cbrSend || d.id, inp = d.cbrSend ? el.querySelector("[data-cbr-in]") : null, secret = !!inp && inp.hasAttribute("data-cbr-secret");
  const text = d.cbrSend ? (inp ? inp.value : "") : d.cbrAns;
  t.disabled = true;
  const res = await Promise.resolve(runDoor(k).reply(id, text, secret)).catch(() => null) || { ok: false, error: "No answer." };
  t.disabled = false;
  if (inp && (secret || res.ok)) inp.value = ""; // a secret is wiped whatever came back; he types it again
  if (res.ok) { delete u.other[id]; u.seen[id] = Date.now(); } // answered: the question goes until the output is quiet again
  runSay(k, res.ok ? "" : "Not sent: " + res.error, id);
  pollRun(k, id);
});

// Enter never sends an answer (only the Send tap does).
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches?.("[data-cbr-in]")) e.preventDefault(); });

// The answer box that had focus when the log was rebuilt under it gets it back (syncRunLines).
document.addEventListener("focusin", (e) => {
  const el = e.target.closest?.(".cb-run");
  cbrFocus = el && e.target.matches("[data-cbr-in]") ? (el.closest("[data-pane]")?.dataset.pane || "") + "\u0000" + el.dataset.cbr : null;
});
document.addEventListener("focusout", (e) => { if (e.target.matches?.("[data-cbr-in]") && e.target.isConnected && e.relatedTarget) cbrFocus = null; });

// Scrolling (it does not bubble: capture). An output box remembers whether he left its end; a log's scroll moves the pill.
let pillFrame = 0;
document.addEventListener("scroll", (e) => {
  const t = e.target;
  if (!t || !t.matches) return;
  if (t.matches("[data-cbr-out]")) { t._stick = t.scrollHeight - t.scrollTop - t.clientHeight < 30; t._top = t.scrollTop; return; }
  const k = t.dataset?.log;
  if (k && runUi[k] && !pillFrame) pillFrame = requestAnimationFrame(() => { pillFrame = 0; drawRunPill(k); });
}, true);
