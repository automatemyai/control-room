"use strict";
// After Send (SPEC "Broadcast"): the 3 s undo toast, the real send, and the replies. Replies gather in a pill
// atop the sidebar (progress ring, "n of m replied · k need you"); clicking it opens a popover of the roll-up,
// and recipients' rows carry a mint check (clear) or an orange "reply" chip until the pill is dismissed.
// Replies are polled every 2 s, only while a pill shows or the popover is open.

const bcr = { timer: null, popOpen: false, folds: new Set(), marks: "", seen: {}, wave: null, toastTimer: null };
const DISMISS_KEY = "cr.bc.dismissed";
let bcDismissed = (() => { try { return localStorage.getItem(DISMISS_KEY) || ""; } catch { return ""; } })();

// The fetch, as a global the dev snapshot can swap for fake data.
async function bcFetch() { return window.cr.broadcasts(); }

const bcKeys = (p) => roster.map((a) => a.key).filter((k) => p.picked.has(k));

// A sent-but-not-yet-answered broadcast, shown in the pill during the undo window and while it types.
function provisional(p) {
  const keys = bcKeys(p);
  return { id: "local", local: true, kind: p.kind, at: p.at, keys, rollup: { style: "", waiting: keys, failed: [], clear: [], items: [] } };
}

function pillB() {
  const p = bc.pending || bc.inflight;
  if (p) return provisional(p);
  const b = bc.list[0];
  return b && b.id !== bcDismissed && !b.dismissed && B.pillLive(b, Date.now()) ? b : null; // ages out on its own (lib/broadcast.js pillLive)
}

// ---------- send: undo window, then the real send (one broadcast at a time) ----------

let bcChain = Promise.resolve();
function bcQueue(p) {
  const prev = bc.pending;
  if (prev) { clearTimeout(prev.timer); bc.pending = null; }
  bcr.wave = { t: performance.now(), keys: bcKeys(p) };
  if (!B.waitsForUndo(p.kind)) {
    // Hold is the emergency stop: an unsent broadcast still in its undo window is dropped, never sent after it.
    if (prev) showToast(`${B.labelOf(prev.kind)} not sent: Hold went out instead.`, null, 5000);
    else hideToast();
    commitBc(p);
  } else {
    if (prev) commitBc(prev);
    bc.pending = p;
    p.timer = setTimeout(() => { if (bc.pending !== p) return; bc.pending = null; hideToast(); commitBc(p); }, B.UNDO_MS);
    showToast(`${B.labelOf(p.kind)} sent to ${p.picked.size}`, { label: "Undo", fn: () => undoBc(p) }, B.UNDO_MS, true);
  }
  renderPill(); renderRail();
}

function undoBc(p) {
  if (bc.pending !== p) return;
  clearTimeout(p.timer); bc.pending = null; bcr.wave = null; hideToast();
  bc.kind = p.kind; bc.clear = !!p.clear; bc.text = p.text; bc.picked = new Set(p.picked);
  renderPill(); renderRail();
  if (bc.open) closeBc();
  openBc();
}

function commitBc(p) {
  bcChain = bcChain.then(() => realSend(p)).catch((e) => showToast("Broadcast not sent: " + (e && e.message || e), null, 6000));
}

async function realSend(p) {
  const all = bcKeys(p);
  const text = B.withRecipients(B.withClearLine(p.text, p.kind, p.clear), all.map(shortName)); // every copy, held or sent now, names all of them
  // A saved card sent as written is the button's text; edited, or typed from nothing, the words are the user's (lib/buttontag.js).
  const saved = B.savedFor(leadKey, holdSends, promptOver).find((m) => m.id === p.kind);
  const button = CRButton.of(saved ? p.kind : "broadcast", !saved || p.text.trim() !== saved.text.trim());
  const hold = p.whenFree && p.kind !== "wrap" && p.kind !== "hold" ? all.filter((k) => lockOf(k)) : [];
  for (const k of hold) { (held[k] ||= []).push({ text, after: 0, whenFree: true, button }); renderLog(k, { forceBottom: true }); }
  const keys = all.filter((k) => !hold.includes(k));
  if (hold.length) showToast(`Held for ${hold.map(shortName).join(", ")} until free.`, null, 4000);
  if (!keys.length) return;
  bc.inflight = p; renderPill();
  const r = await window.cr.broadcast(p.kind, text, keys, { button, clear: !!p.clear });
  // Sent to no one (every recipient refused, say none is running): the words are not gone, so the draft is kept.
  const miss = r && r.ok ? r.broadcast.rollup.failed : [], none = miss.length > 0 && miss.length >= r.broadcast.keys.length;
  if (r && r.ok && !none && window.CRDraftsBroadcastSent) window.CRDraftsBroadcastSent();
  bc.inflight = null;
  if (r.ok) bc.list = [r.broadcast, ...bc.list.filter((x) => x.id !== r.broadcast.id)].slice(0, 5);
  const reopen = { label: "Reopen", fn: () => { hideToast(); bc.kind = p.kind; bc.text = p.text; bc.picked = new Set(p.picked); if (!bc.open) openBc(); } };
  if (!r.ok) showToast("Broadcast not sent: " + r.error, reopen, 8000);
  // Main answers ok even when a recipient refused: say who never got it (Reopen when nobody did).
  else if (miss.length) showToast(B.notSentText(miss, shortName), none ? reopen : null, 8000);
  await loadRollups();
}

// ---------- toast ----------

function showToast(text, action, ms, drain = false) {
  hideToast();
  const el = document.createElement("div");
  el.id = "bctoast"; el.className = "bc-toast"; el.setAttribute("role", "status");
  el.innerHTML = `<div class="bc-toast-row">${BC_ICON.send}<span>${esc(text)}</span>${action ? `<button data-toast-act>${esc(action.label)}</button>` : ""}</div>` +
    (drain ? `<div class="bc-toast-track"><div class="bc-toast-bar" style="animation-duration:${ms}ms"></div></div>` : "");
  const st = document.getElementById("stage").getBoundingClientRect();
  el.style.left = (st.left + st.width / 2) + "px";
  document.body.appendChild(el);
  if (action) el.querySelector("[data-toast-act]").onclick = (e) => { e.stopPropagation(); action.fn(); };
  bcAnim(el, [{ opacity: 0, transform: "translate(-50%, 8px)" }, { opacity: 1, transform: "translate(-50%, 0)" }], [{ opacity: 0 }, { opacity: 1 }], 350);
  bcr.toastTimer = setTimeout(hideToast, ms + 50);
}

function hideToast() {
  clearTimeout(bcr.toastTimer);
  const el = document.getElementById("bctoast"); if (!el) return;
  el.removeAttribute("id");
  const a = bcAnim(el, [{ opacity: 1 }, { opacity: 0 }], [{ opacity: 1 }, { opacity: 0 }], 180, { fill: "forwards" });
  if (a) a.onfinish = () => el.remove(); else el.remove();
}

// ---------- the pill ----------

const RING_C = 62.83;
function renderPill() {
  const el = document.getElementById("bcpill"), b = pillB();
  if (!el) return;
  el.classList.toggle("show", !!b);
  el.classList.toggle("open", bcr.popOpen);
  if (b) {
    const s = bcSummary(b), off = (RING_C * (1 - s.pct)).toFixed(2);
    let p = el.querySelector(".bcp");
    if (!p) {
      el.innerHTML = `<div class="bcp"><button class="bcp-main" data-bcp-toggle aria-haspopup="dialog">
        <svg class="bcp-ring" width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><circle class="track" cx="13" cy="13" r="10"/><circle class="bar" cx="13" cy="13" r="10" stroke-dasharray="${RING_C}" stroke-dashoffset="${RING_C}"/></svg>
        <span class="bcp-txt"><b></b><span><span class="bcp-sub"></span><span class="bcp-need"></span></span></span>${ICON.chev}</button>
        <button class="bcp-x" data-bcp-dismiss title="Dismiss" aria-label="Dismiss">${ICON.close}</button></div>`;
      p = el.querySelector(".bcp");
      p.getBoundingClientRect(); // so the first ring fill transitions from empty
    }
    p.classList.toggle("need", s.need > 0);
    p.querySelector(".bar").style.strokeDashoffset = off;
    p.querySelector(".bcp-txt b").textContent = s.label;
    p.querySelector(".bcp-sub").textContent = b.local ? `0 of ${b.keys.length} replied` : s.text;
    p.querySelector(".bcp-need").textContent = s.needText;
    p.querySelector(".bcp-main").setAttribute("aria-expanded", bcr.popOpen);
  }
  if (bcr.popOpen) renderPop();
  bcPoll();
  const marks = JSON.stringify(b && !b.local ? B.rowMarks(b) : {});
  if (marks !== bcr.marks) { bcr.marks = marks; renderRail(); }
}

function dismissPill() {
  const b = pillB(); if (!b || b.local) return;
  bcDismissed = b.id;
  try { localStorage.setItem(DISMISS_KEY, b.id); } catch { /* main keeps it too (broadcastSeen) */ }
  window.cr.broadcastSeen(b.id, null);
  closePop(); renderPill();
}

// ---------- the popover ----------

function lineHtml(it, style) {
  const first = style === "next" ? it.next : it.first;
  const rest = style === "next"
    ? [it.could.length ? "Could also: " + it.could.join("; ") : "", it.blocked.length ? "Blocked: " + it.blocked.join("; ") : ""].filter(Boolean).join(" · ")
    : it.rest.join(" ");
  return `<button class="bcpop-line" data-open-chat="${esc(it.key)}" title="Open ${esc(byKey[it.key]?.name || it.key)}">
    <span class="mono">${esc(shortName(it.key))}</span><span class="bcpop-lt"><span>${esc(first)}</span>${rest ? `<span class="rest">${esc(rest)}</span>` : ""}</span>${ICON.chev}</button>`;
}

function popBodyHtml(b) {
  const r = b.rollup;
  let h = "";
  if (r.items.length) h += `<div class="bcpop-sec">NEED YOU · ${r.items.length}</div>` + r.items.map((it) => lineHtml(it, r.style)).join("");
  if (r.clear.length) h += `<div class="bcpop-row ok">${BC_SVG('<path d="M3.5 8.5l3 3 6-6.5"/>', 14, 2)}<span><b>${r.clear.length} clear</b><span class="faint"> · ${esc(r.clear.map(shortName).join(", "))}</span></span></div>`;
  if (r.waiting.length) h += `<div class="bcpop-row wait"><span class="spin" aria-hidden="true"${phase(900)}></span><span>${b.local ? "Sending to" : "Waiting on"} ${esc(r.waiting.map(shortName).join(", "))}</span></div>`;
  for (const f of r.failed) h += `<div class="bcpop-row fail" title="${esc(f.error)}"><span>Not sent to ${esc(shortName(f.key))}: ${esc(B.failWhy(f.error))}.</span></div>`;
  return h || `<div class="bcpop-row wait"><span>No replies yet.</span></div>`;
}

function popHtml() {
  const b = pillB(); if (!b) return "";
  const earlier = bc.list.filter((x) => x.id !== b.id);
  const head = (x) => `${esc(centralTime(x.at))} · ${x.keys.length} agent${x.keys.length > 1 ? "s" : ""}`;
  return `<div class="bcpop-head"><b>${esc(B.labelOf(b.kind))}</b><span>${head(b)}</span><button class="ghost" data-bcpop-close aria-label="Close replies">${ICON.close}</button></div>
    <div class="bcpop-body">${popBodyHtml(b)}</div>` +
    (earlier.length ? `<div class="bcpop-earlier"><div class="bcpop-sec faint">EARLIER</div>${earlier.map((x) => {
      const s = bcSummary(x), open = bcr.folds.has(x.id);
      return `<button class="bcpop-fold${open ? " open" : ""}" data-bc-fold="${esc(x.id)}">${ICON.chev}<b>${esc(s.label)}</b><span>${esc(centralTime(x.at))} · ${esc(s.text)}${s.need ? `<em> · ${s.need} need you</em>` : ""}</span></button>` +
        (open ? `<div class="bcpop-body">${popBodyHtml(x)}</div>` : "");
    }).join("")}</div>` : "");
}

function renderPop() {
  let el = document.getElementById("bcpop");
  const pill = document.querySelector("#bcpill .bcp");
  if (!bcr.popOpen || !pill || !pillB()) { if (el) closePop(); return; }
  const fresh = !el;
  if (fresh) { el = document.createElement("div"); el.id = "bcpop"; el.className = "bcpop"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Broadcast replies"); document.body.appendChild(el); }
  const r = pill.getBoundingClientRect();
  el.style.left = r.left + "px"; el.style.top = (r.bottom + 6) + "px";
  el.style.maxHeight = `calc(100vh - ${Math.round(r.bottom + 18)}px)`;
  const html = popHtml(), key = html.replace(/ style="animation-delay:-\d+ms"/g, "");
  if (el.dataset.key !== key) { el.dataset.key = key; el.innerHTML = html; }
  if (fresh) bcAnim(el, [{ opacity: 0, transform: "translateY(-6px) scale(.98)" }, { opacity: 1, transform: "none" }], [{ opacity: 0 }, { opacity: 1 }], 300);
}

const bcPopOpen = () => bcr.popOpen;
function openPop() { bcr.popOpen = true; renderPill(); loadRollups(); }
function closePop() {
  if (!bcr.popOpen && !document.getElementById("bcpop")) return;
  bcr.popOpen = false;
  const el = document.getElementById("bcpop");
  if (el) {
    el.removeAttribute("id");
    const a = bcAnim(el, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-6px) scale(.98)" }], [{ opacity: 1 }, { opacity: 0 }], 180, { fill: "forwards" });
    if (a) a.onfinish = () => el.remove(); else el.remove();
  }
  renderPill();
}

// ---------- sidebar marks and the send wave ----------

// Opening an agent's thread reads its reply: the "reply" chip goes (the user's ask, 2026-11-11 11:35 AM CST). Kept per
// broadcast + agent, so a later broadcast's reply shows its own chip.
const VIEWED_KEY = "cr.bc.viewed";
const bcViewed = new Set((() => { try { return JSON.parse(localStorage.getItem(VIEWED_KEY) || "[]"); } catch { return []; } })());
const bcSeen = (b, k) => bcViewed.has(b.id + ":" + k) || (Array.isArray(b.seen) && b.seen.includes(k));
function bcSawThread(k) {
  const b = pillB();
  if (!b || b.local || B.rowMarks(b)[k] !== "need" || bcSeen(b, k)) return;
  bcViewed.add(b.id + ":" + k);
  window.cr.broadcastSeen(b.id, k);
  try { localStorage.setItem(VIEWED_KEY, JSON.stringify([...bcViewed].slice(-200))); } catch {}
}

// The pill's counts, less the "need you" replies whose thread the user has opened.
function bcSummary(b) {
  const s = B.pillSummary(b), seen = b.local ? 0 : b.rollup.items.filter((it) => bcSeen(b, it.key)).length;
  if (seen) { s.need -= seen; s.needText = s.need ? ` · ${s.need} need you` : ""; }
  return s;
}

// A mint check or an orange "reply" chip on a recipient's row while the pill shows; pops in once.
function bcMarkHtml(k) {
  const b = pillB();
  if (b && typeof focusedId !== "undefined" && k === focusedId && document.hasFocus()) bcSawThread(k);
  const m = b && !b.local ? B.rowMarks(b)[k] : null;
  if (!m || (m === "need" && bcSeen(b, k))) return "";
  return bcMarkTag(m, b.id + ":" + k + ":" + m);
}
// The mark itself, popping in once per `id`: this Mac's own (above) and a linked Mac's row (the link add-on's lkBcMark).
function bcMarkTag(m, id) {
  const t0 = bcr.seen[id] ||= Date.now(), age = Date.now() - t0;
  const pop = age < 400 ? ` pop" style="animation-delay:-${age}ms` : "";
  return m === "clear"
    ? `<span class="bc-mark ok${pop}" title="Replied clear">${BC_SVG('<path d="M3.5 8.5l3 3 6-6.5"/>', 13, 2)}</span>`
    : `<span class="bc-mark need${pop}" title="Replied: needs you">reply</span>`;
}

// After every sidebar rebuild: the picked agents' dots pulse once, staggered, replayed from where they were.
function bcAfterRail() {
  const w = bcr.wave;
  if (!w) return;
  const t = performance.now() - w.t;
  if (t > 900 + w.keys.length * 60 || Motion.reduced()) { bcr.wave = null; return; }
  const blue = getComputedStyle(document.documentElement).getPropertyValue("--blue").trim() || "#2c6cf0";
  const soft = `color-mix(in srgb, ${blue} 60%, transparent)`;
  w.keys.forEach((k, i) => {
    const dot = document.querySelector(`#rows .row[data-id="${CSS.escape(k)}"] .dot`);
    if (!dot) return;
    const a = dot.animate([{ boxShadow: `0 0 0 0 ${soft}` }, { boxShadow: "0 0 0 9px transparent" }], { duration: 900, delay: i * 60, easing: "ease-out" });
    a.currentTime = t;
  });
}

// ---------- polling ----------

async function loadRollups() {
  try { bc.list = await bcFetch() || []; } catch { return; }
  renderPill();
}

function bcPoll() {
  const want = !!pillB() || bcr.popOpen;
  if (want && !bcr.timer) bcr.timer = setInterval(loadRollups, 2000);
  if (!want && bcr.timer) { clearInterval(bcr.timer); bcr.timer = null; }
}

// ---------- events ----------

document.addEventListener("click", (e) => {
  if (e.target.closest?.("[data-bcp-dismiss]")) { e.stopPropagation(); dismissPill(); return; }
  if (e.target.closest?.("[data-bcp-toggle]")) { e.stopPropagation(); bcr.popOpen ? closePop() : openPop(); return; }
  if (!e.target.closest?.("#bcpop")) { if (bcr.popOpen && !e.target.closest?.("#bctoast")) closePop(); return; }
  e.stopPropagation();
  if (e.target.closest("[data-bcpop-close]")) { closePop(); return; }
  const fold = e.target.closest("[data-bc-fold]")?.dataset.bcFold;
  if (fold) { if (bcr.folds.has(fold)) bcr.folds.delete(fold); else bcr.folds.add(fold); renderPop(); return; }
  const chat = e.target.closest("[data-open-chat]")?.dataset.openChat;
  if (chat) { closePop(); openHere(chat); } // the reply is in the chat
}, true);

window.addEventListener("resize", () => { if (bcr.popOpen) renderPop(); });

// Once at launch: a pill from an earlier session shows until dismissed or replaced.
setTimeout(loadRollups, 1200);
