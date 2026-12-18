"use strict";
// Broadcast sheet (SPEC "Broadcast"): a centered sheet over the whole window. Five saved-message cards fill
// the editable text box, round recipient tokens pick who gets it, and Send closes the sheet toward the
// sidebar pill. The send itself waits 3 s for Undo (bcast-replies.js), except Hold. Sent only on the user's click.

const B = globalThis.CRBroadcast;
const bc = { open: false, kind: "free", clear: false, text: "", picked: null, sent: false, list: [], pending: null, inflight: null };
const BC_EASE = "cubic-bezier(.2,.8,.2,1)";

const BC_SVG = (body, w = 14, sw = 1.7) => `<svg width="${w}" height="${w}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const BC_ICON = {
  wrap: BC_SVG('<circle cx="8" cy="8" r="6"/><path d="M5.5 8.2l1.8 1.8 3.3-3.6"/>'),
  back: BC_SVG('<circle cx="8" cy="8" r="2.6"/><path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M3.6 12.4l1-1M11.4 4.6l1-1"/>'),
  tidy: BC_SVG('<path d="M8 2l1.4 3.6L13 7l-3.6 1.4L8 12l-1.4-3.6L3 7l3.6-1.4z"/>'),
  context: BC_SVG('<path d="M2.8 11a5.5 5.5 0 1 1 10.4 0"/><path d="M8 8.5l2.4-2.4"/>'),
  hold: BC_SVG('<path d="M5.5 2h5L14 5.5v5L10.5 14h-5L2 10.5v-5z"/><path d="M6.5 6v4M9.5 6v4"/>'),
  send: BC_SVG('<path d="M2 8l11-5-4 11-2-4.5z"/>', 14, 1.8),
  check: BC_SVG('<path class="bc-draw" d="M3.5 8.5l3 3 6-6.5"/>', 14, 2.2),
  tick: BC_SVG('<path d="M3.5 8.5l3 3 6-6.5"/>', 9, 3),
};

function bcRecipientsDefault(kind) {
  const status = Object.fromEntries(roster.map((a) => [a.key, rec(a.key).status]));
  return new Set(B.defaultRecipients(kind, roster, muted, status, leadKey));
}

// Flush friction per recipient (flushview.js lockOf): ticked agents in a lock stage get an amber lock, one
// amber line says why, and Send becomes "Send when free" (the rest now, those held until they leave the lock
// stages) beside "Send anyway". Never for Wrap up (it is how a flush starts) or Hold (an emergency stop).
function bcLocked() {
  if (bc.kind === "wrap" || bc.kind === "hold" || !bc.picked) return [];
  return roster.map((a) => a.key).filter((k) => bc.picked.has(k) && lockOf(k));
}

// The sheet's own animations, as plain fades under prefers-reduced-motion (the CSS rule stops only CSS ones).
function bcAnim(el, frames, fade, dur, opts = {}) {
  if (!el) return null;
  const reduced = Motion.reduced();
  return el.animate(reduced ? fade : frames, { duration: reduced ? 150 : dur, easing: opts.easing || BC_EASE, fill: opts.fill || "none" });
}

// ---------- markup ----------

function cardHtml(c) {
  return `<button class="bc-card${c.id === "hold" ? " hold" : ""}" data-bc-pick="${c.id}">
    <span class="bc-card-top"><span class="bc-ico">${BC_ICON[c.id]}</span><kbd>${c.kbd}</kbd></span>
    <b>${esc(c.label)}</b><span class="bc-hint">${esc(c.hint)}</span></button>`;
}

function tokenHtml(a) {
  return `<button class="tok" data-recip="${esc(a.key)}"><span class="tok-disc">${esc(a.letter || a.name[0])}` +
    `<span class="tok-badge"></span><svg class="tok-spin" width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M20 2a18 18 0 0 1 18 18"/></svg></span>` +
    `<span class="tok-name">${esc(a.name.split(" ")[0])}</span><span class="tok-fresh"></span></button>`;
}

function footHtml() {
  const locked = bcLocked(), n = bc.picked.size, off = !bc.text.trim() || !n ? " disabled" : "";
  const note = !B.canClear(bc.kind) ? "" : `<button type="button" class="bc-clearsw" role="switch" aria-checked="${bc.clear}" data-bc-clearsw` +
    ` title="Each agent that signs off 'Ready to clear.' is cleared"><span class="sm-sw" aria-hidden="true"></span><span>Clear when done</span></button>`;
  if (bc.sent) return `${note}<button class="bc-send done" disabled>${BC_ICON.check}<span>Sent</span></button>`;
  if (locked.length) {
    return `${note}<span class="bc-foot-note">${n - locked.length} now, ${locked.length} when free</span><kbd>⌘↵</kbd>` +
      `<button class="bc-btn2" data-bc-send-anyway${off}>Send anyway</button><button class="bc-send" data-bc-send-free${off}>Send when free</button>`;
  }
  const hold = bc.kind === "hold";
  return `${note}<kbd>⌘↵</kbd><button class="bc-send${hold ? " hold" : ""}" data-bc-send${off}>${BC_ICON.send}<span>${hold ? "Hold" : "Send to"} ${n}</span></button>`;
}

function bcHtml() {
  return `<div class="bc-veil" data-bc-veil></div>
  <div class="bc-sheet" role="dialog" aria-modal="true" aria-label="Broadcast">
    <div class="bc-head"><span class="bc-badge">${ICON.megaphone}</span>
      <span class="bc-titles"><b>Broadcast</b><span data-bc-sub></span></span>
      <kbd>esc</kbd><button class="ghost" data-bc-close title="Close (esc)" aria-label="Close">${ICON.close}</button></div>
    <div class="bc-cards">${B.cardsFor(leadKey, promptOver).map(cardHtml).join("")}</div>
    <div class="bc-box"><textarea data-bc-text rows="4" placeholder="Write to several agents at once, or pick a saved message above">${esc(bc.text)}</textarea>
      <button class="bc-clear" data-bc-clear title="Clear the message" aria-label="Clear the message" hidden>${ICON.close}</button></div>
    <div class="bc-to"><span class="bc-to-l">TO</span><span class="bc-note" data-bc-note></span>
      <span class="bc-quick"><button data-bc-skip-fresh hidden>Skip cleared</button><button data-bc-all>Everyone</button><button data-bc-lanes>${esc(groupNames.agents)}</button><button data-bc-none>None</button></span></div>
    <div class="bc-toks" style="--n:${Math.max(1, Math.min(roster.length, 12))}">${roster.map(tokenHtml).join("")}</div>
    <div class="bc-lock" data-bc-lock></div>
    <div class="bc-foot" data-bc-foot></div>
  </div>`;
}

// key → freshness (lib/broadcast.js): the quiet line under each name, and which picks "Skip cleared" drops.
function bcFresh() {
  const now = Date.now();
  return Object.fromEntries(roster.map((a) => [a.key, B.freshness(rec(a.key), now)]));
}

// Patched in place (never rebuilt while open) so the ticks, tints and spinners animate.
function syncBc() {
  const el = document.getElementById("bc");
  if (!bc.open || !el) return;
  const locked = bcLocked(), n = bc.picked.size, hold = bc.kind === "hold", fresh = bcFresh();
  el.querySelector(".bc-sheet").classList.toggle("hold", hold);
  el.querySelector("[data-bc-skip-fresh]").hidden = ![...bc.picked].some((k) => fresh[k] && fresh[k].fresh);
  el.querySelector("[data-bc-clear]").hidden = !bc.text;
  el.querySelectorAll("[data-bc-pick]").forEach((c) => { const on = c.dataset.bcPick === bc.kind; c.classList.toggle("on", on); c.setAttribute("aria-pressed", on); });
  el.querySelectorAll("[data-recip]").forEach((t) => {
    const k = t.dataset.recip, a = byKey[k]; if (!a) return;
    const on = bc.picked.has(k), m = !!muted[k], lock = locked.includes(k), busy = rec(k).status === "working", f = fresh[k];
    t.classList.toggle("on", on); t.classList.toggle("muted", m); t.classList.toggle("locked", lock); t.classList.toggle("busy", busy);
    t.setAttribute("aria-pressed", on);
    t.title = a.name + (m ? " (muted)" : "") + (busy ? " · working" : "") + (lock ? " · " + lockOf(k) : "")
      + (f.fresh ? " · " + f.text : "") + (f.pct !== null ? ` · ${f.pct}% context` : "");
    const fl = t.querySelector(".tok-fresh");
    if (fl.textContent !== f.text) fl.textContent = f.text;
    if ((fl.dataset.tone || "") !== f.tone) fl.dataset.tone = f.tone;
    const badge = t.querySelector(".tok-badge"), want = lock ? "lock" : "tick";
    if (badge.dataset.k !== want) { badge.dataset.k = want; badge.innerHTML = lock ? ICON.lock : BC_ICON.tick; }
  });
  const sub = !n ? "No one picked yet" : hold && n === roster.length ? `To all ${n} agents`
    : `To ${n} agent${n > 1 ? "s" : ""}` + (!locked.length ? "" : locked.some((k) => lockOf(k) === "Signed off") ? ` · ${locked.length} held by the flush` : ` · ${locked.length} waiting on the commit`);
  const set = (sel, html) => { const x = el.querySelector(sel); if (x && x.innerHTML !== html) x.innerHTML = html; };
  set("[data-bc-sub]", esc(sub));
  set("[data-bc-note]", esc(B.recipNote(bc.kind, leadKey)));
  const line = B.lockLine(locked.map((k) => ({ name: shortName(k), stage: lockOf(k) })));
  set("[data-bc-lock]", line ? `<div class="lockbar">${ICON.lock}<span>${esc(line)}</span></div>` : "");
  set("[data-bc-foot]", footHtml());
}
const syncBcLocks = syncBc; // app.js calls it on every state push while the sheet is open

// ---------- open and close ----------

function openBc() {
  if (bc.open) { closeBc(); return; }
  closePop();
  document.getElementById("bc")?.remove();
  bc.open = true; bc.sent = false; if (!bc.picked) bc.picked = bcRecipientsDefault(bc.kind);
  const el = document.createElement("div"); el.id = "bc"; el.className = "bc-wrap";
  el.innerHTML = bcHtml();
  document.body.appendChild(el);
  syncBc();
  bcAnim(el.querySelector(".bc-veil"), [{ opacity: 0 }, { opacity: 1 }], [{ opacity: 0 }, { opacity: 1 }], 350);
  bcAnim(el.querySelector(".bc-sheet"), [{ opacity: 0, transform: "scale(.97)" }, { opacity: 1, transform: "none" }], [{ opacity: 0 }, { opacity: 1 }], 500);
  const ta = el.querySelector("[data-bc-text]");
  ta.focus({ preventScroll: true }); ta.selectionStart = ta.selectionEnd = ta.value.length;
}

// toPill: the sheet shrinks toward the sidebar pill (or the megaphone) instead of fading in place.
function closeBc(toPill = false) {
  const el = document.getElementById("bc");
  bc.open = false;
  if (!el) return;
  el.style.pointerEvents = "none";
  el.removeAttribute("id");
  const sheet = el.querySelector(".bc-sheet"), veil = el.querySelector(".bc-veil");
  let frames = [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.97)" }];
  if (toPill) {
    const s = sheet.getBoundingClientRect();
    const t = (document.querySelector("#bcpill.show") || document.querySelector("[data-bc-open]") || document.querySelector("[data-find]")).getBoundingClientRect();
    const dx = t.left - s.left, dy = t.top - s.top;
    sheet.style.transformOrigin = "top left";
    frames = [{ opacity: 1, transform: "none" }, { opacity: 1, offset: .5, transform: `translate(${dx * .55}px, ${dy * .55}px) scale(.45)` },
      { opacity: 0, transform: `translate(${dx}px, ${dy}px) scale(.06)` }];
  }
  bcAnim(veil, [{ opacity: 1 }, { opacity: 0 }], [{ opacity: 1 }, { opacity: 0 }], toPill ? 450 : 220, { fill: "forwards" });
  const a = bcAnim(sheet, frames, [{ opacity: 1 }, { opacity: 0 }], toPill ? 500 : 220, { fill: "forwards", easing: toPill ? "cubic-bezier(.5,0,.2,1)" : BC_EASE });
  let gone = false;
  const done = () => { if (!gone) { gone = true; el.remove(); } };
  if (a) a.onfinish = done;
  setTimeout(done, 700);
  if (focusedId) document.querySelector(`[data-ta="${CSS.escape(focusedId)}"]`)?.focus({ preventScroll: true });
}

// Empty the box and drop the picked card (the × in the box, or a second click on the picked card).
function clearBc() {
  if (bc.sent) return;
  bc.kind = "free"; bc.clear = false; bc.text = ""; bc.picked = bcRecipientsDefault("free");
  const ta = document.querySelector("#bc [data-bc-text]"); if (ta) { ta.value = ""; ta.focus({ preventScroll: true }); }
  syncBc();
}

function pickCard(id) {
  const m = B.savedFor(leadKey, holdSends, promptOver).find((x) => x.id === id); if (!m || bc.sent) return;
  if (bc.kind === id) { clearBc(); return; } // a second click on the picked card deselects it
  bc.kind = id; bc.clear = B.clearsByDefault(id); bc.text = m.text; bc.picked = bcRecipientsDefault(id);
  const ta = document.querySelector("#bc [data-bc-text]"); if (ta) ta.value = m.text;
  syncBc();
}

// Send: the button shows a check, then the sheet closes toward the pill (bcQueue starts the undo window, or
// sends a Hold at once). whenFree: locked recipients are held at the real send (chat.js `held`).
function sendBc(whenFree = false) {
  const text = bc.text.trim();
  if (!bc.open || bc.sent || !text || !bc.picked.size) return;
  const p = { kind: bc.kind, clear: bc.clear && B.canClear(bc.kind), text, picked: new Set(bc.picked), whenFree, at: Date.now() };
  bc.sent = true; syncBc();
  setTimeout(() => {
    bc.sent = false; bc.text = ""; bc.kind = "free"; bc.clear = false; bc.picked = bcRecipientsDefault("free");
    bcQueue(p);
    closeBc(true);
  }, Motion.reduced() ? 200 : 450);
}

// ---------- events ----------

document.addEventListener("click", (e) => {
  // The rail's Broadcast button (beside Find; the phone's floating one): one click, always in sight.
  if (e.target.closest?.("[data-bc-open]")) { e.stopPropagation(); if (typeof closeFind === "function") closeFind(false); openBc(); return; }
  if (!e.target.closest?.("#bc")) return;
  e.stopPropagation(); // the sheet sits over everything; its clicks are not pane or row clicks
  if (e.target.closest("[data-bc-veil], [data-bc-close]")) { closeBc(); return; }
  const pick = e.target.closest("[data-bc-pick]")?.dataset.bcPick;
  if (pick) { pickCard(pick); return; }
  if (bc.sent) return;
  if (e.target.closest("[data-bc-clear]")) { clearBc(); return; }
  if (e.target.closest("[data-bc-clearsw]")) { bc.clear = !bc.clear; syncBc(); return; }
  const tok = e.target.closest("[data-recip]")?.dataset.recip;
  if (tok) { if (bc.picked.has(tok)) bc.picked.delete(tok); else bc.picked.add(tok); syncBc(); return; }
  if (e.target.closest("[data-bc-skip-fresh]")) { const f = bcFresh(); bc.picked = new Set([...bc.picked].filter((k) => !f[k].fresh)); syncBc(); return; }
  if (e.target.closest("[data-bc-all]")) { bc.picked = new Set(roster.map((a) => a.key)); syncBc(); return; }
  if (e.target.closest("[data-bc-lanes]")) { bc.picked = new Set(roster.filter((a) => !a.desk).map((a) => a.key)); syncBc(); return; }
  if (e.target.closest("[data-bc-none]")) { bc.picked = new Set(); syncBc(); return; }
  if (e.target.closest("[data-bc-send], [data-bc-send-anyway]")) { sendBc(); return; }
  if (e.target.closest("[data-bc-send-free]")) sendBc(true);
}, true);

document.addEventListener("input", (e) => {
  if (!e.target.matches?.("[data-bc-text]")) return;
  bc.text = e.target.value; if (!bc.text.trim()) { bc.kind = "free"; bc.clear = false; } syncBc();
});

// Registered before keys.js's listener (same phase): while the sheet is open ⌘1–⌘5 pick a card and ⌘↵ sends.
window.addEventListener("keydown", (e) => {
  if (e.isComposing || (typeof fd !== "undefined" && fd.el)) return;
  if (e.key === "Escape") {
    if (menuEl) return;
    if (bc.open) { e.preventDefault(); e.stopImmediatePropagation(); closeBc(); }
    else if (bcPopOpen()) { e.preventDefault(); e.stopImmediatePropagation(); closePop(); }
    return;
  }
  if (!bc.open || !e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
  const n = /^[1-5]$/.test(e.key) ? Number(e.key) : 0;
  const card = n ? B.cardsFor(leadKey, promptOver)[n - 1] : null;
  if (card) { e.preventDefault(); e.stopImmediatePropagation(); pickCard(card.id); return; }
  if (e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); sendBc(bcLocked().length > 0); }
}, true);
