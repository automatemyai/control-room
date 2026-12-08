"use strict";
// The flush view (SPEC "Flush view"), the flush add-on's page half (both doors). While a flush runs, a one-line tracker
// tops the sidebar and the rows regroup under IN THIS FLUSH / NOTES ONLY / FREE, sliding to their new places (core
// flushview.js FLIP). When it ends, the bar fills, one shimmer sweeps it, a check draws beside "Flush N done", and ~6 s
// later the tracker folds away and the rows slide back. The state is derived in main (lib.js) and arrives as
// snapshot().flush. The `function`s here replace core flushview.js's shims of the same names; the phone's Flush strip
// and screen replace phone.js's.

let flAddonCss = document.createElement("link");
flAddonCss.rel = "stylesheet";
flAddonCss.href = (location.protocol === "file:" ? "../addons/" : "/addons/") + "flush/flush.css";
document.head.appendChild(flAddonCss);

const DONE_SHOW_MS = 6000;
const fl = { ran: new Set(), doneAt: {}, timer: null, html: "" };

// "grouped" while a flush runs and for ~6 s after it is done (only when this window saw it run); else null.
function flushMode() {
  if (!flush) return null;
  if (flush.phase === "running") { fl.ran.add(flush.n); return "grouped"; }
  if (!fl.ran.has(flush.n)) return null; // opened after it ended: nothing to celebrate
  const t = fl.doneAt[flush.n] ||= Date.now();
  if (Date.now() - t >= DONE_SHOW_MS) return null;
  if (!fl.timer) fl.timer = setTimeout(() => { fl.timer = null; renderRail(); }, DONE_SHOW_MS - (Date.now() - t) + 30);
  return "done";
}

// This agent's place in the flush while the view is grouped, or null (its normal row).
function flushLane(k) {
  if (!flushMode()) return null;
  return (flush.lanes && flush.lanes[k]) || { group: "free", stage: null, tone: null };
}

// The composer's friction: the stage name while the lane is in a lock stage and not in needs-you.
function lockOf(k) {
  if (!flush || flush.phase !== "running" || rec(k).status === "needs") return "";
  const l = flush.lanes && flush.lanes[k];
  return l && l.tone === "lock" ? l.stage : "";
}
// { line, full, wait }: the composer's one compact line (ruled 2026-11-06 6:43 AM CST: two lines looked clunky; the push
// line cut to "Waiting on the push" 2026-12-07 1:34 PM CST, wait: its pulsing dot in place of the lock) and the
// whole sentence (its tooltip on the Mac, a tap on the line on either door). Nothing when the lane is not held.
function lockWhy(k) {
  const L = shortName(k), stage = lockOf(k);
  if (stage === "Signed off") return { line: "Signed off · a message now makes it sign off again before its clear", full: `${L} is signed off. A message now makes it sign off again before its clear.` };
  return stage ? { line: "Waiting on the push", full: `${L} is waiting on the push. A message now can change what ships.`, wait: true } : null;
}

// The flush's three sidebar groups while grouped (empty ones left out), else null (core's Lanes and Desk).
function flushGroups() {
  if (!flushMode()) return null;
  const order = CRUi.sidebarOrder(roster), of = (g) => order.filter((a) => flushLane(a.key).group === g);
  const inFlush = of("flush").sort((a, b) => (b.key === "Integrator") - (a.key === "Integrator"));
  return [["flush", "IN THIS FLUSH", inFlush], ["notes", "NOTES ONLY", of("notes")], ["free", "FREE", of("free")]]
    .filter(([, , list]) => list.length).map(([gid, label, list]) => ({ gid, label, list }));
}

// The row's stage in its status slot (line one); "" for a normal row.
function stageHtml(k) {
  const l = flushLane(k);
  if (!l || !l.stage) return "";
  const lock = l.tone === "lock" && rec(k).status !== "needs", text = stageText(l);
  return `<span class="stage-line">${lock ? ICON.lock : ""}${l.tone === "spin" ? `<span class="spin" aria-hidden="true"${phase(900)}></span>` : ""}<span>${esc(text)}</span></span>`;
}
function stageClass(k) { const l = flushLane(k); return l && l.stage ? ` fs fs-${l.tone}` : ""; }

// ---------- the tracker ----------

const SEGS = 8;
function trackerHtml(mode) {
  if (mode === "done") {
    const segs = Array.from({ length: SEGS }, () => `<span class="seg on"></span>`).join("");
    return `<div class="fl-done"><span class="fl-check"><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="fl-draw" d="M3 8.5l3.2 3L13 4.5"/></svg></span>` +
      `<span class="fl-txt"><b>${esc(flush.title || "Flush " + flush.n)} done</b><span>${esc((flush.summary && flush.summary.text) || "")}</span></span></div>` +
      `<div class="fl-bar">${segs}<span class="fl-sweep"></span></div>`;
  }
  const segs = Array.from({ length: SEGS }, (_, i) => i < flush.step ? `<span class="seg on"></span>`
    : i === flush.step ? `<span class="seg on now"${phase(1800)}></span>` : `<span class="seg"></span>`).join("");
  return `<div class="fl-head"><span class="fl-n">${esc((flush.title || "Flush " + flush.n).toUpperCase())}</span><span class="fl-step">${esc(flush.label)}</span><span class="fl-count">${esc(flush.count || "")}</span></div>` +
    `<div class="fl-bar">${segs}</div>`;
}

// Rebuilt only when its text changes, so the one-shot check, draw and sweep play once. Folding away keeps the
// last content while it collapses.
function renderTracker() {
  const el = document.getElementById("flush"), mode = flushMode();
  if (!el) return;
  el.classList.toggle("show", !!mode);
  el.setAttribute("aria-hidden", mode ? "false" : "true");
  if (!mode) return;
  // The "now" segment's phase() delay changes every call: compare without it.
  const html = trackerHtml(mode), key = html.replace(/ style="animation-delay:-\d+ms"/g, "");
  if (key !== fl.html) { fl.html = key; el.innerHTML = html; }
}

// Held "Send when free" messages go out once their lane leaves the lock stages (compose.js flushHeld).
function afterFlushState() { for (const k of Object.keys(held)) if ((held[k] || []).length) flushHeld(k); }

// Any click: the user is at the desk (main's flush-delayed clock, waitclock.js, starts over). At most one ping per 10 s.
let flLastPing = 0;
document.addEventListener("pointerdown", () => {
  const now = Date.now();
  if (now - flLastPing > 10000) { flLastPing = now; window.cr.activity(); }
}, true);

// ---------- the phone: the Flush strip atop the Agents list and the Flush screen (phone.js PV, P_ICON, discHtml) ----------

// The Integrator's steps, as lib.js STEPS (test/phone-shim.test.js keeps the two equal).
const FLUSH_STEPS = ["Getting ready", "Testing", "Pushing", "Live check", "Notes round", "Pushing notes", "Clearing lanes", "Clearing Integrator", "Done"];

function segsHtml(step, done) {
  return Array.from({ length: SEGS }, (_, i) => `<span class="seg${done || i < step ? " on" : i === step ? " now" : ""}"></span>`).join("");
}
const minutes = (ms) => `${Math.max(1, Math.round(ms / 60000))} min`;
const DONE_CHECK = (cls) => `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="${cls}" d="M3 8.5l3.2 3L13 4.5"/></svg>`;

function renderFlushStrip() {
  const el = document.getElementById("pflush"), mode = flushMode();
  if (!el) return;
  if (!mode) { el.hidden = true; el.dataset.key = ""; el.innerHTML = ""; return; }
  el.hidden = false;
  const done = mode === "done";
  // Done: the desktop's moment (flush.css fl-ring / fl-draw / fl-rise). The strip is rebuilt only when its text
  // changes and shows done for ~6 s only to a page that saw the flush run, so it plays once.
  const check = done ? `<span class="fl-check">${DONE_CHECK("fl-draw")}</span>` : "";
  const html = `<button type="button" class="pfl${done ? " done" : ""}" data-pv-flush><span class="pfl-top">${check}<b>${done ? `${esc(flush.title || "Flush " + flush.n)} done` : `${esc(flush.title || "Flush " + flush.n)} · ${esc(flush.label)}`}</b>` +
    `<span class="pfl-t">${done ? esc((flush.summary && flush.summary.text) || "") : esc(flush.count || minutes(Date.now() - (flush.startedAt || Date.now())))}</span>${P_ICON.chev}</span>` +
    `<span class="pfl-bar">${segsHtml(flush.step, done)}</span></button>`;
  if (el.dataset.key !== html) { el.dataset.key = html; el.innerHTML = html; }
}

function renderFlushView() {
  const el = document.getElementById("pflushview");
  if (!el) return;
  const head = `<header class="ptop sub"><button type="button" class="pback" data-pv-back>${P_ICON.back}<span>Control Room</span></button></header>`;
  if (!flush) { el.dataset.key = ""; el.innerHTML = head + `<div class="empty">No flush is running.</div>`; return; }
  const done = flush.phase === "done", cur = done ? FLUSH_STEPS.length - 1 : flush.step;
  // The done moment plays while flushMode() says "done" (~6 s, only to a page that saw it run), then stays still.
  const play = done && flushMode() === "done";
  const steps = FLUSH_STEPS.map((name, i) => {
    const st = done || i < cur ? "done" : i === cur ? "now" : "";
    const note = i === cur && !done ? (flush.count || "now") : i === 0 && flush.startedAt ? centralTime(flush.startedAt) : "";
    return `<li class="pfs ${st}"><span class="pfs-m">${st === "done" ? P_ICON.check : ""}</span><span class="pfs-n">${esc(name)}</span><span class="pfs-note">${esc(note)}</span></li>`;
  }).join("");
  // Every lane in this flush as a row: its own stage on the right, ordered by how far along it is (phonelanes.js,
  // loaded below on the phone only; the screen draws without the rows until it arrives).
  const lanes = typeof CRPhoneFlush === "undefined" ? "" : CRPhoneFlush.lanesHtml(flush, CRUi.sidebarOrder(roster), {
    esc, disc: (a) => discHtml(a, "xs"), stageText, lock: ICON.lock, check: P_ICON.check,
    spin: `<span class="spin" aria-hidden="true"${phase(900)}></span>` });
  const title = done ? `<h1 class="pfv-done${play ? " play" : ""}"><span class="pfv-check">${DONE_CHECK("pfv-draw")}</span>Done</h1>` +
    `<span class="pfv-sum${play ? " play" : ""}">${esc((flush.summary && flush.summary.text) || "")}</span>` : `<h1>${esc(flush.label)}</h1>`;
  const html = head + `<div class="pfv"><span class="pfv-meta">${esc(flush.title || "Flush " + flush.n)}${flush.startedAt ? ` · started ${esc(centralTime(flush.startedAt))}` : ""}</span>
    ${title}<div class="pfl-bar big">${segsHtml(flush.step, done)}</div>
    <ol class="pfsteps">${steps}</ol>${lanes}</div>`;
  // Compared without the spinners' phase delays (they change every call); a rebuild keeps the scroll place.
  const key = noPhase(html);
  if (el.dataset.key !== key) {
    const top = el.querySelector(".pfv")?.scrollTop || 0;
    el.dataset.key = key; el.innerHTML = html;
    const pfv = el.querySelector(".pfv"); if (pfv && top) pfv.scrollTop = top;
  }
}

if (window.CR_PHONE) {
  const s = document.createElement("script");
  s.src = "/addons/flush/phonelanes.js";
  s.onload = () => { if (PV.view === "flush") renderFlushView(); };
  document.head.appendChild(s);
}

(window.crAddonReady = window.crAddonReady || {}).flush = (s) => { flush = (s && s.flush) || null; renderRail(); };
