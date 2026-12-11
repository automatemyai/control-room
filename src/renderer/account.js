"use strict";
// Claude account (SPEC "Account switch"), both doors. Not a modal (the user, 2026-11-05 after the first real switch):
// a switch lives in a persistent card in the rail's notice (a progress bar, a line only for each lane still waiting,
// the finished ones as green letters; hide it, browse, come back; ruled 2:07 PM CST 11-19) and in the account screen (Settings › Claude account, or the "Claude · ab@" line above
// the meters), which shows both accounts with each one's last usage and holds the per-lane Ask again / Skip. A lane's
// name opens its chat. Main does the work (src/main/account.js); the snapshot's `account` carries emails, lane names
// and words, never a sign-in; the words come from lib/acctview.js (CRAcct). Every step is the user's click or tap: Prepare
// asks the lanes, Ask again re-asks one, Switch now swaps (on the phone with Face ID), "Switch when the flush ends"
// arms it (on the phone with Face ID); the swap goes by itself for a switch prepared at the Mac once every asked lane the user
// did not skip is ready, and for an armed one, with no note to any lane, once every running lane has sat idle a minute.

let acctView = null;     // snapshot.account: { live, liveShort, others, accounts, note, suggest, switch, armed, armError, switches }
let acctFlush = null;    // snapshot.flush: "Switch when the flush ends" is offered while one runs
let acctLimit = null;    // snapshot.limit: the live account at its session or week limit ({ scope, resetsAt }) or null
let acctOpusErr = "";    // the move to Opus (model-limit banner): the lanes it could not ask, until the banner goes
let acctEl = null;       // the open account screen (an overlay the user closes any time; the rail card stays)
let acctAsk = null;      // { email } while the screen shows the confirm step (no switch yet)
let acctErr = "";        // the last refused call, shown in the screen or the card
let acctFolded = false;  // the rail card shows only its summary line
let acctStarting = null; // { email, short, at }: Switch was clicked and Prepare has not answered yet (the rail's "starting" card)
let acctAdding = false;  // the screen's "Add an account" row is open (an email box) — SPEC "Add an account"
let acctArmed = { token: "", at: 0 }; // phone: when the Face ID check for Switch now was last fetched
let acctArmPrep = { email: "", at: 0 }; // phone: when the Face ID check for an arm was last fetched

const ACCT_ACTIVE = ["preparing", "swapping", "watching"];
const acctActive = (sw) => !!sw && ACCT_ACTIVE.includes(sw.phase);
const acctAgent = (k) => (typeof agents === "object" && agents && agents[k]) || null;
const acctOffered = () => CRAcct.armOffered(acctFlush, acctView);
const acctTarget = () => (acctView && acctView.others && acctView.others[0]) || null;

// app.js takeState: before the rail (and its notice) draws.
function accountTake(s) {
  acctView = (s && s.account) || null;
  acctFlush = (s && s.flush) || null;
  acctLimit = (s && s.limit) || null;
  if (acctStarting && acctView && acctView.switch && (acctActive(acctView.switch) || acctStarting.answered)) acctStarting = null; // the real card takes over
  if (acctEl && acctEl.isConnected) acctDraw(); else acctEl = null;
  acctPrefetch();
  acctAutoDismiss();
}

// "Now on ab@ · all N lanes back" goes by itself a minute after the switch ended (× sooner). Both doors may send it:
// main's dismiss is a no-op once the switch is gone.
let acctAuto = { at: 0, t: null };
function acctAutoDismiss() {
  const sw = acctView && acctView.switch;
  const end = sw && sw.phase === "done" && sw.result && sw.result.ok ? sw.endedAt || 0 : 0;
  if (end === acctAuto.at) return;
  clearTimeout(acctAuto.t);
  acctAuto = { at: end, t: end ? setTimeout(() => {
    const cur = acctView && acctView.switch;
    if (cur && cur.phase === "done" && cur.endedAt === end) window.cr.accountDismiss("result");
  }, Math.max(0, end + 60000 - Date.now())) : null };
}

// ---------- the switch card (rail card and Details screen alike; ruled 2:07 PM CST 11-19) ----------
// Title + count + one segmented bar; only the lanes that still need something get a line ("Waiting on 4": letter,
// name, "· why", Skip / Ask again inline); finished lanes are green letters, skipped and offline ones dashed. One pulse
// dot in the title while the switch runs; no spinner per lane. A letter or name opens that lane's chat.

const acctAgentRow = (k) => (typeof byKey === "object" && byKey && byKey[k]) || null;
const acctName = (l) => { const a = acctAgentRow(l.key); return a && a.name ? a.name : l.name; };
const acctLetter = (l) => { const a = acctAgentRow(l.key); return String((a && a.letter) || acctName(l) || l.key || "?").slice(0, 1); };

function acctTodoHtml(x, full) {
  // The card puts Skip / Ask again only where the user might act (orange); the Details screen on every line.
  const show = full || x.tone === "warn" || x.tone === "needs";
  const acts = show && (x.ask || x.skip || x.unskip) ? `<span class="acct-inl">` +
    (x.ask ? `<button type="button" class="acct-link" data-acct-ask="${esc(x.key)}" title="Send the switch note to ${esc(acctName(x))} again">Ask again</button>` : "") +
    (x.skip ? `<button type="button" class="acct-link" data-acct-skip="${esc(x.key)}" title="Stop waiting for ${esc(acctName(x))}; it still restarts after the switch">Skip</button>` : "") +
    (x.unskip ? `<button type="button" class="acct-link" data-acct-unskip="${esc(x.key)}">Wait for it</button>` : "") + `</span>` : "";
  return `<li class="acct-tl t-${x.tone}"><button type="button" class="acct-disc" data-acct-chat="${esc(x.key)}" title="Open ${esc(acctName(x))}'s chat">${esc(acctLetter(x))}</button>` +
    `<span class="acct-tx"><button type="button" class="acct-nm" data-acct-chat="${esc(x.key)}">${esc(acctName(x))}</button> <span class="acct-why">· ${esc(x.why)}</span>${acts}</span></li>`;
}
function acctDoneHtml(x) {
  return `<button type="button" class="acct-disc ${x.group === "off" ? "off" : "ok"}" data-acct-chat="${esc(x.key)}" title="${esc(acctName(x))} · ${esc(x.why)}" aria-label="${esc(acctName(x))}, ${esc(x.why)}">${esc(acctLetter(x))}</button>`;
}
function acctHeadHtml(m) {
  return `<span class="acct-title"><b>${m.active ? `<span class="acct-pulse" aria-hidden="true"></span>` : ""}${esc(m.title)}</b><span class="acct-count">${esc(m.count)}</span></span>` +
    `<span class="acct-bar" aria-hidden="true">${m.bar.map((t) => `<i class="${t}"></i>`).join("")}</span>`;
}
function acctListsHtml(m, full, sw) {
  // A skipped lane stays a line on the Details screen, so "Wait for it" has a place.
  const todo = full ? [...m.todo, ...m.done.filter((x) => x.unskip)] : m.todo;
  const done = full ? m.done.filter((x) => !x.unskip) : m.done;
  const warns = [...(m.signedOut ? [m.signedOut] : []), ...(sw.warnings || [])].map((w) => `<div class="acct-warn">${esc(w)}</div>`).join("");
  return (todo.length ? `<div class="acct-sub">${esc(m.todoLabel)}</div><ul class="acct-todo">${todo.map((x) => acctTodoHtml(x, full)).join("")}</ul>` : "") +
    (done.length ? `<div class="acct-sub">${esc(m.doneLabel)}</div><div class="acct-discs">${done.map(acctDoneHtml).join("")}</div>` : "") + warns;
}
const acctModel = (sw) => CRAcct.card(sw, acctAgent, undefined, (typeof groupNames === "undefined" ? null : groupNames));
const acctSummary = (sw) => CRAcct.summary(sw, acctAgent);
// The card shows a switch while it runs, once every lane is back (green, gone a minute after it ended), and after it
// gave up waiting (still watched: the same card, with ×). A switch that failed outright is one orange line.
const acctCardShown = (sw) => !!sw && (acctActive(sw) || (sw.phase === "done" && sw.result && sw.result.ok) || (sw.phase === "failed" && sw.timedOut && !sw.error));

// ---------- the rail notice: the card while a switch runs, else the armed line or the suggestion ----------

const ACCT_CHEV = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
// A notice's two lines: the bold fact, then the rest quiet under it ("Week at 98% · Resets Mon" → two lines).
// The quiet line starts a sentence; an account name ("work@ is at 22%") keeps its case.
const rnCap = (t) => (/^\S*@/.test(t) ? t : t.charAt(0).toUpperCase() + t.slice(1));
const rnLines = (text) => { const [head, ...rest] = String(text).split(" · "); return `<b>${esc(head)}</b>` + (rest.length ? `<span class="rn-q">${esc(rnCap(rest.join(" · ")))}</span>` : ""); };
const rnX = (attrs, label) => `<button type="button" class="rn-x" ${attrs} aria-label="${esc(label)}" title="${esc(label)}">×</button>`;

// selfcheck.js renderNotice: the switch underway (or just ended) first, then an armed switch, then the suggestion.
function accountNoticeHtml() {
  const v = acctView;
  if (!v) return "";
  const sw = v.switch;
  let out = "";
  // Signed out (the lanes watchdog's word), any time; a switch card already saying so is enough.
  const si = v.signin || null;
  // A sign-in started from a card: its own card, steps in order, until he closes it (SPEC "Sign in from the card").
  if (si) out += acctSignInCardHtml(si);
  const oc = CRAcct.outageCard(v.outage, v.live, typeof groupNames === "undefined" ? null : CRUi.agentWords(groupNames));
  if (oc && !(acctCardShown(sw) && acctModel(sw).signedOut)) {
    out += `<div class="rn rn-bad" role="alert"><div class="rn-row"><span class="rn-text"><b>${esc(oc.title)}</b></span></div>` +
      `<div class="rn-line">${esc(oc.line)}</div>${oc.email && !si ? acctSignInButton(oc.email, v.liveShort) : ""}</div>`;
  }
  // A sign-in ending within 3 days (or ended), any account: re-sign before it strands anyone. Left out while signed out
  // already says so for the live one, and while its own sign-in card is open.
  const ec = CRAcct.endsCard(v.ends, typeof groupNames === "undefined" ? null : CRUi.agentWords(groupNames));
  if (ec && !(si && si.email === ec.email) && !(oc && /is signed out$/.test(ec.title) && (v.ends || []).some((e) => e.live && ec.title.startsWith(e.short)))) {
    out += `<div class="rn rn-bad" role="alert"><div class="rn-row"><span class="rn-text"><b>${esc(ec.title)}</b></span></div>` +
      `<div class="rn-line">${esc(ec.line)}</div>${si ? "" : acctSignInButton(ec.email, ec.short)}</div>`;
  }
  // Switch was just clicked: the card is here before Prepare answers (it types the note to every agent first).
  const going = !!(sw && acctActive(sw)) || !!acctStarting;
  if (acctStarting && !(sw && acctActive(sw))) {
    const st = CRAcct.startingCard(acctStarting.short, CRUi.agentWords(typeof groupNames === "undefined" ? null : groupNames));
    out += `<div class="rn acct-card acct-starting" role="status"><div class="rn-row"><span class="rn-text"><b><span class="acct-pulse" aria-hidden="true"></span>${esc(st.title)}</b>` +
      `<span class="rn-q">${esc(st.line)}</span></span></div></div>`;
  } else if (acctCardShown(sw)) {
    const m = acctModel(sw);
    if (m.allBack) {
      out += `<div class="rn rn-ok" role="status"><div class="rn-row"><span class="rn-text"><b>${esc(m.title)}</b><span class="rn-q">${esc(rnCap(m.line))}</span></span>` +
        rnX(`data-acct-dismiss="result"`, "Dismiss") + `</div></div>`;
    } else {
      const label = acctFolded ? "Show the lanes" : "Hide the lanes";
      const side = m.gaveUp ? rnX(`data-acct-dismiss="result"`, "Dismiss")
        : `<button type="button" class="rn-x acct-fold${acctFolded ? " folded" : ""}" data-acct-fold aria-label="${label}" title="${label}">${ACCT_CHEV}</button>`;
      let body = "";
      if (!acctFolded) {
        const acts = sw.phase === "preparing"
          ? `<button type="button" class="btn primary" data-acct-now>Switch now</button><button type="button" class="btn" data-acct-cancel>Cancel</button>` : "";
        body = acctListsHtml(m, false, sw) + (acctErr && !acctEl ? `<div class="acct-warn">${esc(acctErr)}</div>` : "") +
          `<div class="acct-card-acts">${acts}<button type="button" class="acct-link acct-more" data-acct-screen>Details</button></div>`;
      }
      out += `<div class="rn acct-card" role="status"><div class="rn-row"><button type="button" class="acct-head" data-acct-fold>${acctHeadHtml(m)}</button>${side}</div>${body}</div>`;
    }
  } else if (sw && sw.result) {
    out += `<div class="rn${sw.result.ok ? " rn-ok" : " rn-fail"}" role="status"><div class="rn-row"><button type="button" class="rn-text" data-acct-screen>${rnLines(sw.result.text)}</button>` +
      rnX(`data-acct-dismiss="result"`, "Dismiss") + `</div></div>`;
  }
  if (v.armed) {
    // Once the flush is done it says what the swap waits on ("Waiting for A to go idle"); no lane is messaged.
    const line = v.armed.waiting ? `<b>Switching to ${esc(v.armed.toShort)}</b><span class="rn-q">${esc(rnCap(v.armed.wait))}</span>`
      : `<b>Switch to ${esc(v.armed.toShort)} armed</b><span class="rn-q">After ${esc(v.armed.title)}</span>`;
    out += `<div class="rn" role="status"><div class="rn-row"><button type="button" class="rn-text" data-acct-screen>${line}</button>` +
      `<button type="button" class="rn-act" data-acct-disarm>Cancel</button></div></div>`;
  }
  if (v.armError) {
    out += `<div class="rn rn-fail" role="status"><div class="rn-row"><button type="button" class="rn-text" data-acct-screen>${rnLines(v.armError)}</button>${rnX(`data-acct-dismiss="armError"`, "Dismiss")}</div></div>`;
  }
  // The live account at its limit (both doors): the fact, the other account's last numbers, and its switch only when it
  // has room ("Switch anyway" with the warning near its own limit; none at 99%+). Replaces the suggestion.
  const lb = !going ? CRAcct.limitBanner(acctLimit, v.accounts) : null;
  const mb = lb || going ? null : CRAcct.modelBanner(CRAcct.modelLimitOf(typeof agents === "object" ? agents : null), v.accounts,
    CRUi.agentWords(typeof groupNames === "undefined" ? null : groupNames));
  if (!mb) acctOpusErr = "";
  if (lb) {
    out += `<div class="rn rn-bad rn-limit" role="status"><div class="rn-row"><span class="rn-text">${rnLines(lb.text)}` +
      (lb.nums ? `<span class="rn-nums">${esc(lb.nums)}</span>` : "") + `</span></div>` +
      (lb.warn && lb.level !== "unknown" ? `<div class="acct-warn">${esc(lb.warn)}</div>` : "") +
      (lb.button ? `<button type="button" class="rn-sub" data-acct-open="${esc(lb.target)}">${esc(lb.button)}</button>` : "") + `</div>`;
  } else if (mb) {
    out += acctModelHtml(mb);
  } else if (!going && v.suggest) {
    // Never a switch to an account near its own limit without saying so (main drops it at 99%+).
    const room = acctRoom(v.suggest.target), warn = !!room && room.level === "warn";
    const text = warn ? v.suggest.text.replace(/\?$/, " anyway?") : v.suggest.text;
    const arm = acctOffered() ? `<button type="button" class="rn-sub" data-acct-arm="${esc(v.suggest.target)}">Switch when the flush ends</button>` : "";
    out += `<div class="rn rn-bad" role="status"><div class="rn-row"><button type="button" class="rn-text" data-acct-open="${esc(v.suggest.target)}">${rnLines(text)}</button>` +
      rnX(`data-acct-dismiss="suggest"`, "Not now") + `</div>${warn ? `<div class="acct-warn">${esc(room.line)}</div>` : ""}${arm}</div>`;
  }
  return out;
}

// The model-limit banner (CRAcct.modelBanner): the fact, then its buttons side by side: the move to Opus (his click only)
// and the account switch.
// ---------- sign in from the card (SPEC "Sign in from the card") ----------
const acctSignInButton = (email, short) => `<div class="acct-si-acts"><button type="button" class="btn primary" data-acct-signin="${esc(email)}">Sign in as ${esc(short || email)}</button></div>`;
// One card per phase: starting → open (1. open the page, 2. paste its code, Finish) → checking → done or failed. The
// code box keeps its text and focus across the rail's redraws (selfcheck.js renderNotice carries them).
function acctSignInCardHtml(si) {
  const x = rnX("data-acct-signin-cancel", si.phase === "done" ? "Close" : "Cancel sign-in");
  const head = (cls, title) => `<div class="rn ${cls} acct-si" role="status"><div class="rn-row"><span class="rn-text"><b>${esc(title)}</b></span>${x}</div>`;
  if (si.phase === "starting") return head("", `Signing in as ${si.short}…`) + `<div class="rn-line">Getting the sign-in page ready…</div></div>`;
  if (si.phase === "checking") return head("", `Signing in as ${si.short}…`) + `<div class="rn-line">Checking the sign-in works…</div></div>`;
  if (si.phase === "done") return si.adding ? head("rn-ok", `${si.short} added`) + `<div class="rn-line">It's in Accounts and usage. Switch to it there any time.</div></div>`
    : head("rn-ok", `${si.short} is signed in`) + `<div class="rn-line">All set. Nothing else to do.</div></div>`;
  if (si.phase === "failed") return head("rn-fail", `${si.adding ? "Adding" : "Sign-in for"} ${si.short} didn't finish`) + `<div class="rn-line">${esc(si.error)}</div>` +
    `<div class="acct-si-acts"><button type="button" class="btn primary" ${si.adding ? "data-acct-add-retry" : "data-acct-signin"}="${esc(si.email)}">Try again</button></div></div>`;
  return head("", `Sign in as ${si.short}`) +
    `<ol class="acct-si-steps"><li><a class="btn primary acct-si-open" href="${esc(si.url)}" target="_blank" rel="noopener noreferrer">Open the sign-in page</a></li>` +
    `<li>Sign in as <b>${esc(si.email)}</b>, then copy the code the last page shows.</li>` +
    `<li><span class="acct-si-row"><input class="acct-si-code" data-acct-code type="text" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste the code here" aria-label="The code from the sign-in page">` +
    `<button type="button" class="btn primary" data-acct-signin-code>Finish</button></span></li></ol>` +
    (acctErr ? `<div class="acct-warn">${esc(acctErr)}</div>` : "") + `</div>`;
}
async function acctSignIn(email) {
  acctErr = "";
  const r = await window.cr.accountSignIn(email).catch((e) => ({ ok: false, error: String(e && e.message || e) }));
  if (!r || !r.ok) { acctErr = (r && r.error) || "Couldn't start the sign-in."; renderNotice(); }
}
async function acctSignInCode() {
  const box = document.querySelector("#notice [data-acct-code]");
  const code = box ? box.value.trim() : "";
  if (!code) { box && box.focus(); return; }
  acctErr = "";
  const r = await window.cr.accountSignInCode(code).catch((e) => ({ ok: false, error: String(e && e.message || e) }));
  if (!r || !r.ok) { acctErr = (r && r.error) || "That didn't go through."; renderNotice(); }
}

function acctModelHtml(mb) {
  const canMove = typeof modelSwitch === "undefined" || modelSwitch;
  const btns = (mb.move && canMove ? `<button type="button" class="rn-pill rn-pill-main" data-acct-opus="${esc(mb.keys.join(","))}">${esc(mb.move)}</button>` : "") +
    (mb.button ? `<button type="button" class="rn-pill" data-acct-open="${esc(mb.target)}">${esc(mb.button)}</button>` : "");
  const warn = acctOpusErr || (mb.warn && mb.level !== "unknown" && mb.button ? mb.warn : "");
  return `<div class="rn rn-bad rn-limit" role="status"><div class="rn-row"><span class="rn-text">${rnLines(mb.text)}` +
    (mb.moving ? `<span class="rn-nums">${esc(mb.moving)}</span>` : "") + `</span></div>` + (warn ? `<div class="acct-warn">${esc(warn)}</div>` : "") +
    (btns ? `<div class="rn-btns">${btns}</div>` : "") + `</div>`;
}
// "Move N lanes to Opus": one model pick per lane (compose.js pickModel's call); "Already on that model" is no failure.
async function acctOpus(btn) {
  if (btn.disabled) return;
  btn.disabled = true; btn.textContent = "Moving…";
  const bad = [];
  for (const k of String(btn.dataset.acctOpus || "").split(",").filter(Boolean)) {
    let r;
    try { r = await window.cr.setModel(k, "opus"); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
    if (!r || (!r.ok && !/already on that model/i.test(r.error || ""))) bad.push(`${acctName({ key: k, name: k })}: ${(r && r.error) || "no answer"}`);
  }
  acctOpusErr = bad.length ? `Not moved: ${bad.join(" · ")}` : "";
  if (typeof renderNotice === "function") renderNotice();
}

// How much room an account has (CRAcct.roomOf) from its card's last reading; null when it is not listed.
function acctRoom(email) {
  const a = acctView && (acctView.accounts || []).find((x) => x.email === email);
  return a ? CRAcct.roomOf(a.short, a.reading) : null;
}

// app.js renderUsage: whose plan the meters are; a click opens the account screen (both doors).
function accountUsageHtml() {
  const v = acctView;
  return v && v.liveShort ? `<button type="button" class="u-acct" data-acct-screen title="Claude account: signed in as ${esc(v.live)}"><span>Claude</span><b>${esc(v.liveShort)}</b></button>` : "";
}

// ---------- Settings ----------

settingsSection({
  id: "account", label: "Claude account",
  value: () => (acctView ? CRSettings.accountValue(acctView.liveShort, CRUsage.meters(usage)) : ""),
  html: () => {
    const v = acctView;
    if (!v || !v.live) return "";
    const sw = v.switch;
    const rows = sw && acctActive(sw) ? smRow("data-acct-screen", "Account switch…", acctSummary(sw))
      : v.others.map((o) => smRow(`data-acct-open="${esc(o.email)}"`, `Switch to ${o.short}…`, "", "Moves every lane")).join("");
    return `<div class="sm-note acct-who" title="${esc(v.live)}">Signed in as ${esc(v.liveShort)}</div>${smRow("data-acct-screen", "Accounts and usage…", "")}${rows}`;
  },
  click(e) {
    const b = e.target.closest("[data-acct-open], [data-acct-screen]");
    if (b) acctOpen(b.dataset.acctOpen || "");
  },
});

// ---------- the account screen ----------

// email: open on the confirm step for that account ("Switch to ab@"); "" opens the screen as it is.
function acctOpen(email) {
  acctErr = "";
  const v = acctView;
  if (!v) return;
  acctAsk = email && !(v.switch && acctActive(v.switch)) && !acctStarting ? { email } : null;
  acctMenu = "";
  acctEl = openOverlay(`<div data-acct-body></div>`, () => { acctEl = null; }, "Accounts");
  acctEl.querySelector(".run-dlg").classList.add("acct-dlg");
  acctEl.addEventListener("click", acctClick);
  acctEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && acctMenu) { e.preventDefault(); e.stopPropagation(); acctMenu = ""; acctDraw(); return; } // Esc closes the ▾ menu first
    if (e.key === "Enter" && e.target.matches?.("[data-acct-add-email]")) { e.preventDefault(); acctAddGo(); }
  });
  acctDraw();
}
function acctClose(resume = true) { closeOverlay(true, resume); acctEl = null; acctAdding = false; acctMenu = ""; }

// Phone: keep Face ID checks ready (each lasts 2 minutes; re-fetched every 90 s) so Face ID starts from the user's tap:
// Switch now's while the lanes are asked, an arm's while "Switch when the flush ends" is offered.
function acctPrefetch() {
  if (!window.CR_PHONE || !acctView) return;
  const sw = acctView.switch;
  if (sw && sw.phase === "preparing" && !(acctArmed.token === sw.token && Date.now() - acctArmed.at < 90000)) {
    acctArmed = { token: sw.token, at: Date.now() };
    Promise.resolve(window.cr.accountArm(sw.token)).catch(() => {});
  }
  const to = acctTarget();
  if (to && acctOffered() && !(acctArmPrep.email === to.email && Date.now() - acctArmPrep.at < 90000)) {
    acctArmPrep = { email: to.email, at: Date.now() };
    Promise.resolve(window.cr.accountArmFlushReady(to.email)).catch(() => {});
  }
}
if (window.CR_PHONE) setInterval(acctPrefetch, 5000);

// One list, a row per account (redesign stage 2, ruled 2026-12-09; before: one card per account, 2026-11-05): an initial,
// the short email ("Signed in" on the live one), its Session and Week meters two across in the rail meters' style (.u:
// bar, %, "Resets 2:10 PM" in Central), the reading's "as of" (the live row's on the right, another's after its week).
// Another account's row holds ONE button: Switch (the confirm step); while a flush runs its ▾ adds "Switch when the
// flush ends" (the phone: two full-width buttons, no menu). "Add an account" is the list's last row.
let acctMenu = ""; // the account whose Switch ▾ menu is open (Mac)
const acctCap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const acctAv = (short, big) => `<span class="acct-av${big ? " lg" : ""}" aria-hidden="true">${esc(String(short || "?")[0].toUpperCase())}</span>`;
function acctMetersHtml(r, asOf) {
  const ms = CRAcct.accountMeters(r);
  if (!ms.length) return `<div class="acct-none">No reading yet</div>`;
  return `<div class="acct-ms">${ms.map((m, i) => `<div class="u${m.warn ? " warn" : ""}"><span>${esc(m.label)}</span><b>${m.pct}%</b>` +
    `<i style="--p:${m.pct}%"></i><em>${esc(acctCap(m.note))}${asOf && i === ms.length - 1 ? ` · ${esc(asOf)}` : ""}</em></div>`).join("")}</div>`;
}
function acctSwitchHtml(a, warn) {
  const go = warn ? "Switch anyway" : "Switch";
  const main = `<button type="button" class="btn primary" data-acct-confirm="${esc(a.email)}" aria-label="${esc(`${go} to ${a.short}`)}">${go}</button>`;
  if (!acctOffered()) return `<div class="acct-acc-b">${main}</div>`;
  const arm = `<button type="button" class="btn" data-acct-arm="${esc(a.email)}" title="After the flush">Switch when the flush ends</button>`;
  if (window.CR_PHONE) return `<div class="acct-acc-b">${main}${arm}</div>`;
  const open = acctMenu === a.email;
  return `<div class="acct-acc-b acct-split">${main}<button type="button" class="btn primary acct-caret" data-acct-menu="${esc(a.email)}" aria-haspopup="menu" aria-expanded="${open}" aria-label="More ways to switch">` +
    `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>` +
    (open ? `<div class="acct-menu" role="menu"><button type="button" role="menuitem" data-acct-confirm="${esc(a.email)}">Switch now</button>` +
      `<button type="button" role="menuitem" data-acct-arm="${esc(a.email)}">Switch when the flush ends</button></div>` : "") + `</div>`;
}
function acctAccountsHtml(v, sw, tail = "") {
  const busy = !!(sw && acctActive(sw)) || !!v.armed || !!acctStarting;
  return `<div class="acct-accs">${(v.accounts || []).map((a) => {
    // Near its own limit the button says "Switch anyway" and the row says why (CRAcct.roomOf); the choice stays the user's.
    const room = a.live ? null : CRAcct.roomOf(a.short, a.reading), warn = !!room && (room.level === "warn" || room.level === "none");
    const asOf = a.reading && a.reading.ts ? CRAcct.asOfText(a.reading.ts) : "";
    const side = a.live ? (asOf ? `<span class="acct-asof">${esc(asOf)}</span>` : "") : busy ? "" : acctSwitchHtml(a, warn);
    return `<section class="acct-acc${a.live ? " is-live" : ""}" aria-label="${esc(a.email)}: ${esc(CRAcct.readingText(a.reading))}">${acctAv(a.short, true)}` +
      `<div class="acct-acc-h"><b title="${esc(a.email)}">${esc(a.short)}</b>${a.live ? `<span class="acct-tag">Signed in</span>` : ""}</div>${side}` +
      acctMetersHtml(a.reading, a.live ? "" : asOf) + (warn && !busy ? `<div class="acct-warn acct-room">${esc(room.line)}</div>` : "") + `</section>`;
  }).join("")}${tail}</div>`;
}

// The week on an account's side of the confirm ("" when it has no reading), and whether it is near its own limit.
function acctWeek(email) {
  const a = acctView && (acctView.accounts || []).find((x) => x.email === email);
  const w = a && a.reading && a.reading.week;
  if (!w) return { text: "", warn: false };
  const ms = CRAcct.accountMeters(a.reading), wk = ms.find((m) => m.label === "Week");
  return { text: `Week ${w.reset ? 0 : w.pct}%${wk && wk.warn ? ` · ${wk.note}` : ""}`, warn: !!(wk && wk.warn) };
}
const acctSide = (short, email) => { const w = acctWeek(email);
  return `<div class="acct-fts">${acctAv(short)}<div><b>${esc(short)}</b>${w.text ? `<small${w.warn ? ` class="warn"` : ""}>${esc(w.text)}</small>` : ""}</div></div>`; };
const ACCT_ARROW = '<svg class="acct-arrow" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
const ACCT_DCHEV = '<svg class="acct-dchev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';

// The confirm step (redesign stage 2, ruled 2026-12-09; before: chips, ruled 2:07 PM CST 11-19; the modal closes when
// the switch starts and the rail card carries on): one sentence, the two accounts side by side with their week, the
// lanes' note folded away, a standard dialog's buttons.
function acctConfirmHtml(v, to, err) {
  // Near its limit the target's side says so in orange; only out of room (99%+) adds the warning line.
  const room = acctRoom(to.email), roomWarn = room && room.level === "none" ? `<div class="run-risk warn">${esc(room.line)}</div>` : "";
  const ft = `<div class="acct-ft">${acctSide(v.liveShort, v.live)}${ACCT_ARROW}${acctSide(to.short, to.email)}</div>`;
  const phone = !!window.CR_PHONE;
  let line, note = "";
  if (v.limit) {
    // At the limit no lane gets the note: the lanes it stopped can't answer. A busy lane still holds the swap.
    line = `Out of usage: each lane restarts on ${to.short} when free.` +
      (phone ? " You'll confirm with Face ID." : "");
  } else {
    line = phone ? `Lanes finish, then restart on ${to.short}. Tap Switch now.`
      : `Lanes finish, then restart on ${to.short}.`;
    note = `<details class="acct-note"><summary>${ACCT_DCHEV}What the lanes are told</summary><div class="acct-quote">${esc(v.note || "")}</div></details>`;
  }
  return `<div class="acct-stack"><div class="run-title">Switch to ${esc(to.short)}?</div><div class="acct-p acct-lede">${esc(line)}</div>${ft}${note}${roomWarn}${err}` +
    `<div class="confirm-actions"><button type="button" class="btn" data-acct-back>Cancel</button><button type="button" class="btn primary" data-acct-prepare="${esc(to.email)}">Switch to ${esc(to.short)}</button></div></div>`;
}

function acctBodyHtml() {
  const v = acctView, sw = v && v.switch;
  const err = acctErr ? `<div class="run-risk warn">${esc(acctErr)}</div>` : "";
  if (!v) return `<div class="run-title">Claude account</div><div class="run-quiet">Not available.</div>`;
  const close = `<button type="button" class="btn" data-acct-close>Close</button>`;
  if (acctAsk && !(sw && acctActive(sw))) {
    const to = v.others.find((o) => o.email === acctAsk.email) || null;
    if (!to) return `<div class="run-title">Claude account</div><div class="run-quiet">No other account to switch to.</div><div class="confirm-actions">${close}</div>`;
    return acctConfirmHtml(v, to, err);
  }
  let top = "";
  if (acctCardShown(sw)) {
    // Details: the card's layout, larger, with Skip / Ask again on every waiting line.
    const m = acctModel(sw);
    const hint = sw.phase !== "preparing" ? "" : sw.atLimit ? (sw.door === "mac" ? "Switches once no lane is busy." : "Tap Switch now when you're ready (Face ID).")
      : sw.door === "mac" ? "Switches by itself once every lane is ready." : "Tap Switch now when you're ready (Face ID).";
    const btns = sw.phase === "preparing"
      ? `<button type="button" class="btn" data-acct-cancel>Cancel switch</button>${close}<button type="button" class="btn primary" data-acct-now>Switch now</button>`
      : m.allBack || m.gaveUp ? `<button type="button" class="btn primary" data-acct-done>Done</button>` : close;
    top = `<div class="acct-head big">${acctHeadHtml(m)}</div>` + (m.allBack ? `<div class="acct-p acct-ok">${esc(m.title)} · ${esc(m.line)}</div>` : "") +
      (hint ? `<div class="acct-p acct-hint">${esc(hint)}</div>` : "") + acctListsHtml(m, true, sw) + err + `<div class="confirm-actions">${btns}</div>`;
  } else if (sw) {
    top = `<div class="run-title">The switch didn't finish</div>${sw.result ? `<div class="run-risk">${esc(sw.result.text)}</div>` : ""}` +
      `<div class="confirm-actions"><button type="button" class="btn primary" data-acct-done>Done</button></div>`;
  }
  const armed = v.armed ? `<div class="acct-p acct-armed"><b>Switch armed:</b> to ${esc(v.armed.toShort)} after ${esc(v.armed.title)}, once all lanes are idle.` +
    (v.armed.waiting ? ` <b>Now:</b> ${esc(v.armed.wait)}.` : "") +
    ` <button type="button" class="acct-mini-btn" data-acct-disarm>Cancel</button></div>` : "";
  if (sw) return `${top}${armed}<div class="acct-sec">Accounts</div>${acctAccountsHtml(v, sw)}`;
  return `<div class="acct-stack"><div class="run-title">Accounts</div>${armed}${acctAccountsHtml(v, sw, acctAddHtml(v))}${err}<div class="confirm-actions">${close}</div></div>`;
}

// "Add an account" (SPEC "Add an account"): a quiet row under the cards; open, one email box and Continue. Continue
// closes the screen and the rail's sign-in card carries the steps, as a switch's card does.
function acctAddHtml(v) {
  const si = v.signin;
  if (si && si.adding && ["starting", "open", "checking"].includes(si.phase)) return `<div class="acct-add-note">Adding ${esc(si.short)}: finish the steps in the sidebar.</div>`;
  if (!acctAdding) return `<button type="button" class="acct-add" data-acct-add><span class="acct-plus" aria-hidden="true">+</span>Add an account</button>`;
  return `<div class="acct-add-form"><label class="acct-add-l" for="acct-add-email">Email of the Claude account to add</label>` +
    `<div class="acct-add-row"><input id="acct-add-email" class="acct-add-in" data-acct-add-email type="email" inputmode="email" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="name@example.com">` +
    `<button type="button" class="btn" data-acct-add-cancel>Cancel</button><button type="button" class="btn primary" data-acct-add-go>Continue</button></div>` + "</div>";
}
async function acctAddGo() {
  const box = acctEl && acctEl.querySelector("[data-acct-add-email]");
  const email = box ? box.value.trim() : "";
  if (!email) { box && box.focus(); return; }
  acctErr = "";
  const r = await window.cr.accountAdd(email).catch((e) => ({ ok: false, error: String(e && e.message || e) }));
  if (r && r.ok) { acctAdding = false; if (acctEl) acctClose(); renderNotice(); return; }
  acctErr = (r && r.error) || "Couldn't start adding it.";
  acctDraw();
}

function acctDraw() {
  if (!acctEl) return;
  const body = acctEl.querySelector("[data-acct-body]");
  if (!body) return;
  const html = acctBodyHtml();
  if (body.dataset.key === html) return; // spinners keep their phase (util.js)
  // The email box keeps its text and focus across redraws (a new usage reading redraws the screen).
  const was = body.querySelector("[data-acct-add-email]"), text = was ? was.value : "", focused = !!was && document.activeElement === was;
  body.dataset.key = html; body.innerHTML = html;
  const now = body.querySelector("[data-acct-add-email]");
  if (now) { now.value = text; if (focused || !was) now.focus(); }
}

// One handler for the screen and the rail card. Every button that sends, swaps, arms or cancels needs a pointer
// click or tap (e.detail ≥ 1), never a key.
async function acctAct(e, b) {
  if (b.matches("[data-acct-menu]")) { acctMenu = acctMenu === b.dataset.acctMenu ? "" : b.dataset.acctMenu; acctDraw(); return; }
  if (acctMenu) { acctMenu = ""; if (acctEl) acctDraw(); }
  if (b.matches("[data-acct-close]")) { acctClose(); return; }
  if (b.matches("[data-acct-back]")) { acctAsk = null; acctErr = ""; acctDraw(); return; }
  if (b.matches("[data-acct-confirm]")) { acctAsk = { email: b.dataset.acctConfirm }; acctErr = ""; acctDraw(); return; }
  if (b.matches("[data-acct-done]")) { window.cr.accountDismiss("result"); acctClose(); return; }
  if (b.matches("[data-acct-add]")) { acctAdding = true; acctErr = ""; acctDraw(); return; }
  if (b.matches("[data-acct-add-cancel]")) { acctAdding = false; acctErr = ""; acctDraw(); return; }
  if (b.matches("[data-acct-add-go]")) { b.disabled = true; await acctAddGo(); b.disabled = false; return; }
  if (b.matches("[data-acct-screen]")) { acctOpen(""); return; }
  if (b.matches("[data-acct-fold]")) { acctFolded = !acctFolded; renderNotice(); return; }
  if (b.matches("[data-acct-chat]")) { const k = b.dataset.acctChat; if (acctEl) acctClose(false); openHere(k); return; }
  if (e.detail < 1) return;
  const sw = acctView && acctView.switch;
  let r = null;
  b.disabled = true;
  if (b.matches("[data-acct-now]") && sw) r = await window.cr.accountSwitch(sw.token); // the phone's Face ID starts inside this call
  else if (b.matches("[data-acct-prepare]")) {
    // The click closes the screen at once and the rail shows a "starting" card (ruled 2026-12-11: Prepare types the note
    // to every agent before it answers, about 3 s of a frozen dialog). Nothing closes after that: a screen the user opens
    // meanwhile (Details) stays. A refused Prepare brings the confirm step back with its reason.
    const email = b.dataset.acctPrepare, to = ((acctView && acctView.others) || []).find((o) => o.email === email);
    if (acctStarting) return;
    const mine = acctStarting = { email, short: (to && to.short) || email, at: Date.now() };
    acctAsk = null; acctErr = ""; acctFolded = false;
    if (acctEl) acctClose();
    renderNotice();
    try { r = await window.cr.accountPrepare(email); } catch (err) { r = { ok: false, error: String((err && err.message) || err) }; }
    if (acctStarting !== mine) return;
    if (r && r.ok) {
      // The snapshot carrying the switch ends the starting card (accountTake); one that never comes ends it here.
      if (acctView && acctView.switch) acctStarting = null; else { mine.answered = true; setTimeout(() => { if (acctStarting === mine) { acctStarting = null; renderNotice(); } }, 8000); }
      renderNotice();
      return;
    }
    acctStarting = null;
    if (acctEl) acctAsk = { email }; else acctOpen(email);
    acctErr = String((r && r.error) || "That didn't work.");
    acctDraw(); renderNotice();
    return;
  }
  else if (b.matches("[data-acct-ask]")) r = await window.cr.accountAskAgain(b.dataset.acctAsk);
  else if (b.matches("[data-acct-skip]")) r = await window.cr.accountSkip(b.dataset.acctSkip, true);
  else if (b.matches("[data-acct-unskip]")) r = await window.cr.accountSkip(b.dataset.acctUnskip, false);
  else if (b.matches("[data-acct-arm]")) r = await window.cr.accountArmFlush(b.dataset.acctArm); // the phone's Face ID starts inside
  else if (b.matches("[data-acct-disarm]")) r = await window.cr.accountDisarm();
  else if (b.matches("[data-acct-cancel]")) {
    r = await window.cr.accountCancel();
    if (r && r.ok) { if (acctEl) acctClose(); if (typeof showToast === "function" && r.note) showToast(r.note, null, 6000); return; }
  }
  acctErr = r && !r.ok ? String(r.error || "That didn't work.") : "";
  b.disabled = false;
  if (acctEl) acctDraw();
  renderNotice();
}

function acctClick(e) {
  const b = e.target.closest("button");
  if (!b && acctMenu) { acctMenu = ""; acctDraw(); return; } // a click off the ▾ menu closes it
  if (!b || b.disabled) return;
  acctAct(e, b);
}

// The rail card, the armed line and the suggestion (the rail notice, both doors), and the meters' account line.
document.addEventListener("click", (e) => {
  const x = e.target.closest?.("[data-acct-dismiss]");
  if (x) { e.stopPropagation(); window.cr.accountDismiss(x.dataset.acctDismiss); return; }
  const sg = e.target.closest?.("#notice [data-acct-signin]");
  if (sg) { e.stopPropagation(); acctSignIn(sg.dataset.acctSignin || ""); return; }
  const ar = e.target.closest?.("#notice [data-acct-add-retry]");
  if (ar) {
    e.stopPropagation(); acctErr = "";
    Promise.resolve(window.cr.accountAdd(ar.dataset.acctAddRetry || "")).then((r) => { if (!r || !r.ok) { acctErr = (r && r.error) || "Couldn't start again."; renderNotice(); } }).catch(() => {});
    return;
  }
  if (e.target.closest?.("#notice [data-acct-signin-code]")) { e.stopPropagation(); acctSignInCode(); return; }
  if (e.target.closest?.("#notice [data-acct-signin-cancel]")) { e.stopPropagation(); acctErr = ""; window.cr.accountSignInCancel(); return; }
  const mo = e.target.closest?.("#notice [data-acct-opus]");
  if (mo) { e.stopPropagation(); acctOpus(mo); return; }
  const o = e.target.closest?.("#notice [data-acct-open]");
  if (o) { e.stopPropagation(); acctOpen(o.dataset.acctOpen || ""); return; }
  const b = e.target.closest?.("#notice button, .u-acct");
  if (!b || b.disabled || !(b.matches("[data-acct-screen], [data-acct-fold], [data-acct-chat], [data-acct-now], [data-acct-cancel], [data-acct-arm], [data-acct-disarm], [data-acct-ask], [data-acct-skip], [data-acct-unskip]"))) return;
  e.stopPropagation();
  acctAct(e, b);
});
