"use strict";
// Browser live view (SPEC "Browser live view"), both doors: a held Chrome login shows as a small live thumbnail card
// pinned above its lane's composer; a click or tap enlarges it in an overlay (never a new window), with a tab switcher
// when the browser has more than one page. Robots › Watch and the panel's "Other browsers" open the same overlay.
// VIEW ONLY, with one exception: while the browser waits on the user to type (its entry's waitingSince; main re-checks it on
// every event), the enlarged view sends the user's clicks, scrolls, typing and a few keys (SPEC "Browser live view › Waiting
// on you"). Never from a thumbnail, never navigation.
// A frame is asked for (window.cr.browserFrame) about every 500 ms, and only while a card is on screen or the overlay
// is open; main stops the screencast within 2 s of the last ask. Frames are held in the <img> only, never stored.
// A page sees a tab's host and a login name, never a URL or page text.

let bvUnlisted = [];                      // snapshot.browsersUnlisted: [{ pid, profile, headless, mb, age }] (listed, never viewed)
let bvList = [];                          // snapshot.browsers: [{ id, chat, robot, owner, login, startedAt, off, noview, waiting, host, tabs }]
const bvApi = {                           // one seam, so the dev snapshot can show fake frames (renderer state only)
  frame: (...a) => window.cr.browserFrame(...a),
  unwatch: (...a) => window.cr.browserUnwatch(...a),
  input: (...a) => window.cr.browserInput(...a),
  control: (...a) => window.cr.browserControl(...a),
  done: (...a) => window.cr.browserDone(...a),
};
const bvViewer = (() => { const a = new Uint8Array(8); crypto.getRandomValues(a); return [...a].map((x) => x.toString(16).padStart(2, "0")).join(""); })();
const BV_THUMB = bvViewer + "t", BV_LARGE = bvViewer + "L";
let bvOverlay = null;                     // { id, target, el, seq, state }
const bvAsking = new Set();               // "<viewer>|<id>" with an ask in flight
const bvLast = {};                        // id -> the last answer's { state, host, tabs } (thumb cards)
const bvTab = {};                         // id -> the tab the user last picked in the enlarged view; the thumb and the next
                                          // open show it (ruled 2:39 PM CST 2026-11-12). Gone tab → main's first.
let bvWatched = new Set();                // "<viewer>|<id>" asked in the last round: an unwatch when it stops

const bvById = (id) => bvList.find((b) => b.id === id) || null;
// One tile per lane (ruled 4:27 PM CST 2026-11-12): a chat shows only its group's lead browser (CRBvLayout.laneGroups),
// with an "N tabs" mark; the enlarged view lists every tab of every browser in that lane. bvPick: chat -> the browser
// The user last picked a tab in, so the tile follows the user's pick.
let bvGroups = {};
const bvPick = {};
// Every browser of a lane (the row pill counts them). A linked Mac's agent: that Mac's own, by name only (the link
// add-on's lkBrowsers), never this Mac's list; none of them has a tile or a live view here.
const bvForChat = (k) => (typeof isLinked === "function" && isLinked(k) ? (typeof lkBrowsers === "function" ? lkBrowsers(k) : []) : bvList.filter((b) => b.chat === k));
const bvLeadOf = (k) => (bvGroups[k] ? [bvGroups[k].lead] : []); // the one the tile shows
const bvMark = (b) => CRBvLayout.tabsMark(b && b.chat && bvGroups[b.chat] ? bvGroups[b.chat].tabs : 0);

// The words for a browser's state. live/starting come from an answer; off/noview from the registry.
function bvWords(b, ans) {
  if (!b || (ans && ans.state === "closed")) return { t: "Browser closed", tone: "closed" };
  if (b.noview || (ans && ans.state === "noview")) return { t: "No live view for this browser", tone: "off" };
  if (b.off || (ans && ans.state === "off")) {
    const signing = Number.isFinite(b.startedAt) && Date.now() - b.startedAt < CRBvLayout.SIGNING_MS;
    return { t: signing ? "Signing in…" : "View off", tone: "off" };
  }
  if (ans && ans.state === "empty") return { t: "No page open", tone: "off" };
  const host = (ans && ans.host) || b.host, state = b.waiting ? "needs you" : "live";
  return { t: host ? `${host} · ${state}` : state, tone: ans && ans.state === "live" ? "live" : "wait" };
}
const bvOn = (b) => !!b && !b.off && !b.noview;
const bvKeeps = (state) => state === "live" || state === "starting" || state === "busy"; // a picture may stay up
const bvWho = (b) => (b ? [b.chat ? "" : b.owner, b.login].filter(Boolean).join(" · ") : "");

// The shape above the composer (CRBvLayout): the full card while frames can flow or are about to, else a slim chip
// with no thumbnail and no click ("Chrome open · <login> · no live view").
const bvKind = (b) => CRBvLayout.layoutOf(b, bvLast[b.id]).kind;
function bvCardHtml(b) {
  const lay = CRBvLayout.layoutOf(b, bvLast[b.id]);
  if (lay.kind === "chip") {
    return `<div class="bv-line bv-off" data-bv-card="${esc(b.id)}" data-bv-kind="chip" title="This browser can't be watched here">` +
      `<i class="bv-dot" aria-hidden="true"></i><span>${esc(CRBvLayout.chipText({ login: CRActivity.nameOf(b) }, lay.why))}</span></div>`;
  }
  const t = bvTile(b, bvLast[b.id]);
  return `<button type="button" class="${t.cls}" data-bv-card="${esc(b.id)}" data-bv-kind="card" data-bv-open="${esc(b.id)}" title="${esc(t.title)}" aria-label="${esc(t.title)}">` +
    `<span class="bv-shot"><img alt="" data-bv-img hidden><span class="bv-ph" data-bv-ph>${bvOn(b) ? "" : bvIconOff()}</span>` +
    `<span class="bv-badge" data-bv-badge${t.badge ? "" : " hidden"}><i class="bv-dot" aria-hidden="true"></i><span>${esc(t.badge)}</span></span>` +
    `<span class="bv-zoom" aria-hidden="true">${BV_EXPAND}</span>` +
    `<span class="bv-ntabs" data-bv-ntabs${bvMark(b) ? "" : " hidden"}>${esc(bvMark(b))}</span>` +
    `<span class="bv-meta"><span class="bv-t" data-bv-words>${esc(t.cap)}</span><span class="bv-s" data-bv-how>${esc(bvHow(b))}</span></span></span></button>`;
}
// The tile (ruled 4:48 PM CST 2026-11-11, the redesign): the picture first, a state badge ("Live", "Needs you",
// "Connecting") over its top-left, the host over its foot; the login line only on hover. w.tone keeps its classes.
function bvTile(b, ans) {
  const w = bvWords(b, ans), host = (ans && ans.host) || (b && b.host) || "", flowing = w.tone === "live" || w.tone === "wait";
  const need = !!(b && b.waiting) && flowing;
  const badge = need ? "Needs you" : w.tone === "live" ? "Live" : w.tone === "wait" ? "Connecting" : "";
  const cap = flowing ? host || "Chrome" : w.t;
  const title = ["Chrome", cap, b ? bvHow(b) : ""].filter(Boolean).join(" · ") + (need ? ". Enlarge to click and type." : ". Click to enlarge.");
  return { cls: `bv-card bv-${w.tone}${need ? " bv-need" : ""}`, badge, cap, title };
}
const BV_EXPAND = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';
const BV_LOCK = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
const BV_HAND = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 11V5a2 2 0 0 1 4 0v6M13 10V4a2 2 0 0 1 4 0v8M9 11a2 2 0 0 0-4 0v2a8 8 0 0 0 8 8h1a7 7 0 0 0 7-7v-3a2 2 0 0 0-4 0"/></svg>';
// The card's second line: the login, and whether this browser needs the user or is view only.
function bvHow(b) {
  const how = b.waiting ? "needs you" : "view only";
  return b.login ? `${CRActivity.nameOf(b)} login · ${how}` : how[0].toUpperCase() + how.slice(1);
}
const bvIconOff = () => '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.9 4.2A10.9 10.9 0 0 1 12 4c7 0 10 8 10 8a17.7 17.7 0 0 1-2.2 3.4M6.6 6.6A17.4 17.4 0 0 0 2 12s3 8 10 8a9.7 9.7 0 0 0 5.4-1.6"/><path d="m2 2 20 20"/></svg>';

// The slot above each chat's composer (app.js and phone.js paneHtml).
function bvSlotHtml(k) { return bvLeadOf(k).map(bvCardHtml).join(""); }

// A state push: cards come and go per chat; a card that stays keeps its <img> (no flash) and updates its words.
// A card that leaves fades and slides out toward its edge; one that arrives slides in from it, carrying the picture
// it showed in the chat it left (a browser handed from one lane to another, ruled 2:57 PM CST 2026-11-12, "make
// that more smooth"). None of it under reduced motion.
function bvTake(s) {
  bvList = Array.isArray(s && s.browsers) ? s.browsers : [];
  bvUnlisted = Array.isArray(s && s.browsersUnlisted) ? s.browsersUnlisted : [];
  bvGroups = CRBvLayout.laneGroups(bvList, bvPick);
  const shots = {}; // id -> the picture a card showed, so the same browser in another chat starts with it
  document.querySelectorAll("[data-bv-card]").forEach((c) => {
    const img = c.querySelector("[data-bv-img]");
    if (img && !img.hidden && img.src) shots[c.dataset.bvCard] = { src: img.src, seq: c.dataset.seq, tgt: c.dataset.tgt };
  });
  const arrived = [];
  document.querySelectorAll("[data-bv-slot]").forEach((slot) => {
    const want = bvLeadOf(slot.dataset.bvSlot), ids = new Set(want.map((b) => b.id));
    const left = slot.parentElement?.dataset.bvSide === "left";
    // The lane's tile now shows another of its browsers (the user's pick, or one that needs the user): swapped in place, no slide.
    const had = [...slot.querySelectorAll(":scope > [data-bv-card]")];
    if (want.length === 1 && had.length === 1 && had[0].dataset.bvCard !== want[0].id) {
      const t = document.createElement("template"); t.innerHTML = bvCardHtml(want[0]); had[0].replaceWith(t.content.firstElementChild);
    }
    for (const c of slot.querySelectorAll(":scope > [data-bv-card]")) if (!ids.has(c.dataset.bvCard)) bvLeave(c, left);
    let ref = slot.firstChild;
    for (const b of want) {
      const sel = `:scope > [data-bv-card="${CSS.escape(b.id)}"]`;
      let card = slot.querySelector(sel);
      if (card) { bvPaint(card, b, bvLast[b.id]); card = slot.querySelector(sel); if (ref && ref.parentNode !== slot) ref = card; } // bvPaint may swap card ↔ chip, the place marker included
      else {
        const t = document.createElement("template");
        t.innerHTML = bvCardHtml(b);
        card = t.content.firstElementChild;
        arrived.push({ card, id: b.id, left });
      }
      while (ref && ref.dataset && ref.dataset.bvLeaving !== undefined) ref = ref.nextSibling;
      if (card === ref) ref = ref.nextSibling; else slot.insertBefore(card, ref);
    }
  });
  for (const a of arrived) {
    const shot = shots[a.id], img = a.card.querySelector("[data-bv-img]");
    if (shot && img && bvOn(bvById(a.id))) {
      img.src = shot.src; img.hidden = false;
      if (shot.seq) a.card.dataset.seq = shot.seq;
      if (shot.tgt) a.card.dataset.tgt = shot.tgt;
    }
    Motion.play(a.card, [{ opacity: 0, transform: `translateX(${a.left ? -28 : 28}px) scale(.96)` }, { opacity: 1, transform: "none" }]);
  }
  if (bvOverlay) bvPaintOverlay(bvOverlay.ans);
  if (typeof robotsRedraw === "function") robotsRedraw();
}

// A card on its way out: no longer a card to any selector or click, removed when its exit ends.
function bvLeave(card, left) {
  card.removeAttribute("data-bv-card"); card.removeAttribute("data-bv-open"); card.dataset.bvKind = "leaving";
  card.dataset.bvLeaving = ""; card.setAttribute("aria-hidden", "true"); card.tabIndex = -1; card.style.pointerEvents = "none";
  const a = Motion.play(card, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateX(${left ? -28 : 28}px) scale(.96)` }], { fill: "forwards" });
  if (!a) { card.remove(); return; }
  a.onfinish = a.oncancel = () => card.remove();
}

function bvPaint(card, b, ans) {
  if (!card) return;
  if (b && card.dataset.bvKind !== CRBvLayout.layoutOf(b, ans).kind) { card.outerHTML = bvCardHtml(b); return; } // card ↔ chip
  if (card.dataset.bvKind === "chip") { const html = b ? bvCardHtml(b) : ""; if (html && card.outerHTML !== html) card.outerHTML = html; return; }
  const t = bvTile(b, ans), words = card.querySelector("[data-bv-words]"), badge = card.querySelector("[data-bv-badge]");
  if (card.className !== t.cls) card.className = t.cls;
  if (card.title !== t.title) { card.title = t.title; card.setAttribute("aria-label", t.title); }
  if (words && words.textContent !== t.cap) words.textContent = t.cap;
  if (badge) { badge.hidden = !t.badge; const bt = badge.querySelector("span"); if (bt.textContent !== t.badge) bt.textContent = t.badge; }
  const how = card.querySelector("[data-bv-how]");
  if (how && b && how.textContent !== bvHow(b)) how.textContent = bvHow(b);
  const nt = card.querySelector("[data-bv-ntabs]"), mark = bvMark(b);
  if (nt) { nt.hidden = !mark; if (nt.textContent !== mark) nt.textContent = mark; }
  const img = card.querySelector("[data-bv-img]"), ph = card.querySelector("[data-bv-ph]");
  // Off, closed, no view, no page → no last frame kept. A stream that is only reconnecting (the enlarged view just
  // closed, a socket retry) keeps its picture, so the tile never blinks empty.
  const showing = bvOn(b) && ans && bvKeeps(ans.state);
  if (!showing && img && !img.hidden) { img.hidden = true; img.removeAttribute("src"); delete card.dataset.seq; }
  if (ph) { const html = bvOn(b) ? "" : bvIconOff(); if (ph.innerHTML !== html) ph.innerHTML = html; }
}

// ---------- the ask loop ----------

const bvVisible = (el) => document.visibilityState === "visible" && el.isConnected && el.getClientRects().length > 0;

async function bvAsk(viewer, id, size, target, since, done) {
  const key = `${viewer}|${id}`;
  if (bvAsking.has(key)) return;
  bvAsking.add(key);
  let r = null;
  try { r = await bvApi.frame(id, viewer, size, target, since); } catch { r = null; }
  bvAsking.delete(key);
  if (r && r.ok !== false) done(r);
}

function bvRound() {
  const now = new Set();
  if (bvOverlay) {
    const o = bvOverlay, b = bvById(o.id);
    if (bvOn(b) && document.visibilityState === "visible") {
      now.add(`${BV_LARGE}|${o.id}`);
      bvAsk(BV_LARGE, o.id, "large", o.target, o.seq, (r) => { if (bvOverlay === o) bvPaintOverlay(r); });
    }
  } else {
    // Thumbnails only while no overlay covers them.
    document.querySelectorAll('[data-bv-kind="card"]').forEach((card) => {
      const id = card.dataset.bvCard, b = bvById(id);
      if (!bvOn(b) || !bvVisible(card)) return;
      now.add(`${BV_THUMB}|${id}`);
      const want = bvTab[id] || null;
      if ((card.dataset.tgt || null) !== want) { delete card.dataset.seq; if (want) card.dataset.tgt = want; else delete card.dataset.tgt; } // seq is per tab
      const since = card.dataset.seq ? Number(card.dataset.seq) : -1;
      bvAsk(BV_THUMB, id, "thumb", want, since, (r) => {
        if ((card.dataset.tgt || null) !== want) return; // a switch landed mid-ask
        bvLast[id] = { state: r.state, host: r.host, tabs: r.tabs };
        const img = card.querySelector("[data-bv-img]");
        if (r.state === "live" && r.frame && img) { img.src = r.frame; img.hidden = false; card.dataset.seq = String(r.seq); }
        bvPaint(card, bvById(id), bvLast[id]);
      });
    });
  }
  for (const k of bvWatched) if (!now.has(k)) { const i = k.indexOf("|"); try { bvApi.unwatch(k.slice(i + 1), k.slice(0, i)); } catch { /* next round */ } }
  bvWatched = now;
}
setInterval(bvRound, 500);
document.addEventListener("visibilitychange", () => { if (document.visibilityState !== "visible") bvRound(); });

// ---------- the enlarged view ----------

function bvOpen(id) {
  if (!bvById(id)) return;
  bvClose();
  const el = document.createElement("div");
  el.className = "bv-wrap"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Live browser view");
  // One slim bar like a browser's own (ruled 4:48 PM CST 2026-11-11): live dot, host, login, the tabs inline, a
  // "View only" lock badge (or "Needs you"), ✕; the picture edge to edge below it.
  el.innerHTML = `<div class="bv-veil" data-bv-close></div><div class="bv-panel">` +
    `<div class="bv-head"><button type="button" class="bv-back" data-bv-close aria-label="Back to the chat">` +
    `<svg width="12" height="20" viewBox="0 0 12 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2 2 10l8 8"/></svg>Back</button>` +
    `<span class="bv-h"><i class="bv-dot" aria-hidden="true"></i><span class="bv-t" data-bv-title></span><span class="bv-s" data-bv-who></span></span>` +
    `<div class="bv-tabs" data-bv-tabs hidden></div>` +
    `<button type="button" class="bv-ctl" data-bv-ctl hidden></button>` +
    `<span class="bv-lock" data-bv-lock></span>` +
    `<button type="button" class="bv-x" data-bv-close aria-label="Close" title="Close (Esc)"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5 5 19"/></svg></button></div>` +
    `<div class="bv-stage" tabindex="-1" data-bv-stage><img data-bv-big alt="Live view of the browser" hidden><div class="bv-msg" data-bv-msg></div></div>` +
    `<form class="bv-type" data-bv-type hidden><input type="text" data-bv-text maxlength="256" autocomplete="one-time-code" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Type here" aria-label="Text to type into the browser">` +
    `<button type="submit" class="bv-key bv-send">Type</button><button type="button" class="bv-key" data-bv-key="Tab">Tab</button>` +
    `<button type="button" class="bv-key" data-bv-key="Backspace" aria-label="Delete">⌫</button><button type="button" class="bv-key" data-bv-key="Enter">Enter</button></form>` +
    `<div class="bv-foot" data-bv-foot hidden></div></div>`;
  document.body.appendChild(el);
  // A very tall page (over twice as tall as wide, main's lib/browsers.js TALL): shown at the stage's width from its top,
  // and the stage scrolls, instead of the whole page shrunk to a sliver.
  const big = el.querySelector("[data-bv-big]");
  big.addEventListener("load", () => {
    const tall = big.naturalWidth > 0 && big.naturalHeight > big.naturalWidth * 2, stage = el.querySelector("[data-bv-stage]");
    if (stage.classList.contains("bv-tallpage") !== tall) { stage.classList.toggle("bv-tallpage", tall); stage.scrollTop = 0; }
  });
  bvOverlay = { id, chat: bvById(id).chat || null, target: bvTab[id] || null, el, seq: -1, ans: null, pushed: false, note: false, noteTimer: null };
  // The phone in a browser tab: its back gesture closes this first (phone.js popstate), never leaving the chat. The
  // home-screen app keeps one history entry; its edge swipe (swipeback.js) and Back (phone.js back) close it instead.
  if (window.CR_PHONE && typeof NAV_HISTORY !== "undefined" && NAV_HISTORY) { history.pushState({ ...(history.state || {}), bv: id }, ""); bvOverlay.pushed = true; }
  bvPaintOverlay(null);
  bvRound();
}

function bvClose(fromPop) {
  if (!bvOverlay) return;
  const o = bvOverlay;
  bvMenuClose();
  bvOverlay = null;
  bvZoomReset();
  o.el.remove();
  if (o.pushed && !fromPop && typeof skipPop !== "undefined") { skipPop++; history.back(); } // take back the entry it pushed
  try { bvApi.unwatch(o.id, BV_LARGE); } catch { /* lease runs out */ }
  bvWatched.delete(`${BV_LARGE}|${o.id}`);
}

function bvPaintOverlay(r) {
  const o = bvOverlay; if (!o) return;
  if (r) o.ans = r;
  const b = bvById(o.id), ans = o.ans, w = bvWords(b, ans), t = bvTile(b, ans);
  const q = (s) => o.el.querySelector(s);
  o.el.querySelector(".bv-panel").className = `bv-panel bv-${w.tone}`;
  q("[data-bv-title]").textContent = t.cap;
  q("[data-bv-who]").textContent = b ? [b.owner, b.login ? `${CRActivity.nameOf(b)} login` : ""].filter(Boolean).join(" · ") : "";
  const img = q("[data-bv-big]"), msg = q("[data-bv-msg]");
  const live = bvOn(b) && ans && ans.state === "live";
  if (live && r && r.frame) { img.src = r.frame; o.seq = r.seq; }
  if (bvOn(b) && ans && bvKeeps(ans.state) && img.getAttribute("src")) { img.hidden = false; msg.textContent = ""; msg.hidden = true; } // kept through a reconnect
  else {
    img.hidden = true; img.removeAttribute("src"); o.seq = -1; // no last frame kept on screen
    msg.hidden = false; msg.textContent = bvOn(b) && (!ans || ans.state === "starting") ? "Connecting…" : w.t;
  }
  const tabs = bvOverlayTabs(o, live), bar = q("[data-bv-tabs]"), cur = ans && ans.target ? ans.target : o.target;
  const html = tabs.length > 1 ? tabs.map((t) => { const on = t.b === o.id && t.id === cur;
    return `<button type="button" class="bv-tab${on ? " on" : ""}" data-bv-tab="${esc(t.id)}" data-bv-tabb="${esc(t.b)}"` +
    `${on ? ' aria-current="true"' : ""}>${esc(t.host || "Tab")}</button>`; }).join("") : "";
  if (bar.innerHTML !== html) bar.innerHTML = html;
  bar.hidden = !html;
  // Waiting on the user: the picture takes clicks and, on the Mac, the user's keys straight through (the stage takes focus as input
  // opens, so the user types without a click first). The Type here row is the phone's only (ruled 3:07 PM CST 2026-11-12):
  // a phone keyboard opens only for a real text box. Else view only.
  const on = !!(live && ans.input), form = q("[data-bv-type]"), foot = q("[data-bv-foot]"), row = on && !!window.CR_PHONE;
  if (form.hidden === row) { form.hidden = !row; if (!row && form.contains(document.activeElement)) document.activeElement.blur(); }
  if (on && !window.CR_PHONE && !img.classList.contains("bv-click")) q("[data-bv-stage]").focus({ preventScroll: true });
  img.classList.toggle("bv-click", on);
  // One button (ruled 3:19 PM CST 2026-11-12, the hand-over loop): Take control on a browser the agent drives; Done
  // while the user holds it or it waits on the user (main ends the user's control, or tells the agent its ask is answered).
  const mine = !!(live && ans.control), asked = !!(live && ans.waiting), ctl = q("[data-bv-ctl]");
  ctl.hidden = !live;
  if (live) {
    const doneBtn = mine || asked, words = doneBtn ? "Done" : "Take control";
    if (ctl.textContent !== words) ctl.textContent = words;
    ctl.classList.toggle("bv-ctl-on", doneBtn);
    ctl.title = doneBtn ? "Done: the agent carries on." : "Take over until Done";
  }
  // While the user holds it the badge says whether the agent has really paused (its ack): Pausing agent… → You have control,
  // or "Agent may still be driving" when no ack came. Needs you carries what the agent asked for.
  const hold = mine ? ans.hold : null, reason = asked && !mine && ans.reason ? String(ans.reason) : "";
  const words = hold === "held" ? "You have control" : hold === "pausing" ? "Pausing agent…" : hold ? "Agent may still be driving"
    : on ? "Needs you" : "View only";
  const lock = q("[data-bv-lock]"), lockHtml = (on ? BV_HAND : BV_LOCK) + `<span>${esc(words)}</span>` + (reason ? `<span class="bv-why">· ${esc(reason)}</span>` : "");
  if (lock.innerHTML !== lockHtml) lock.innerHTML = lockHtml;
  lock.classList.toggle("bv-lock-on", on);
  lock.classList.toggle("bv-lock-warn", hold === "unsure");
  lock.title = hold === "unsure" ? "The agent hasn't confirmed it paused: it may still click in this browser."
    : mine ? "You have control."
    : on ? `Waiting on you${reason ? `: ${reason}` : ""}. Your clicks and typing here go to this browser.` : "View only";
  if (!o.note) { foot.hidden = true; foot.textContent = ""; }
  foot.classList.toggle("bv-foot-on", on);
}

// The tab row: every tab of every viewable browser in the lane (the browser on screen first, its list from its own
// fresher answer); a browser with no chat lists only its own tabs, as before. Each tab carries its browser id.
function bvOverlayTabs(o, live) {
  const own = live && o.ans && Array.isArray(o.ans.tabs) ? o.ans.tabs.map((t) => ({ b: o.id, id: t.id, host: t.host })) : null;
  const g = o.chat && bvGroups[o.chat];
  if (!g) return own || [];
  const rest = g.tabList.filter((t) => t.b !== o.id);
  return [...(own || g.tabList.filter((t) => t.b === o.id)), ...rest];
}

// ---------- waiting on you: the user's clicks and keys ----------

const bvTakes = () => !!(bvOverlay && bvOverlay.ans && bvOverlay.ans.state === "live" && bvOverlay.ans.input);

// Where on the page a point on the picture is, as fractions (0..1); null outside it. object-fit: contain letterboxes.
function bvFrac(img, cx, cy) {
  const r = img.getBoundingClientRect(), nw = img.naturalWidth, nh = img.naturalHeight;
  if (!nw || !nh || !r.width || !r.height) return null;
  const k = Math.min(r.width / nw, r.height / nh), w = nw * k, h = nh * k;
  const x = (cx - r.left - (r.width - w) / 2) / w, y = (cy - r.top - (r.height - h) / 2) / h;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}

// The bar's one button: Take control, or Done (the user's control, or the agent's Needs-you).
async function bvControl() {
  const o = bvOverlay;
  if (!o || !o.ans || o.ans.state !== "live" || !o.ans.target) return;
  const done = !!(o.ans.control || o.ans.waiting);
  let r = null;
  try { r = done ? await bvApi.done(o.id, BV_LARGE, o.ans.target) : await bvApi.control(o.id, BV_LARGE, o.ans.target, true); } catch { r = null; }
  if (bvOverlay !== o) return;
  if (!r || !r.ok) { bvNote((r && r.error) || "Couldn't reach the browser."); return; }
  o.ans = done ? { ...o.ans, control: false, waiting: false, reason: "", hold: null, input: false }
    : { ...o.ans, control: true, hold: "pausing", input: true };
  bvPaintOverlay(null);
}

async function bvSend(ev) {
  const o = bvOverlay;
  if (!bvTakes() || !o.ans.target) return false;
  let r = null;
  try { r = await bvApi.input(o.id, BV_LARGE, o.ans.target, ev); } catch { r = null; }
  if (r && r.ok) return true;
  if (bvOverlay === o) bvNote((r && r.error) || "Couldn't reach the browser.");
  return false;
}
function bvNote(t) {
  const o = bvOverlay; if (!o) return;
  const foot = o.el.querySelector("[data-bv-foot]");
  o.note = true; foot.textContent = t; foot.hidden = false;
  clearTimeout(o.noteTimer);
  o.noteTimer = setTimeout(() => { if (bvOverlay === o) { o.note = false; bvPaintOverlay(null); } }, 3000);
}

// The Mac's pointer over the picture while it takes input: sent as a move about 8 times a second, so a hover-only menu
// or button shows before the user clicks it. Never from a touch (the phone has no hover), never while a button is down.
let bvMoveAt = 0;
document.addEventListener("pointermove", (e) => {
  if (e.pointerType !== "mouse" || e.buttons || !bvTakes() || Date.now() - bvMoveAt < 120) return;
  const img = e.target.closest?.("[data-bv-big]"), at = img && bvFrac(img, e.clientX, e.clientY);
  if (!at) return;
  bvMoveAt = Date.now();
  bvMove({ kind: "move", ...at });
}, true);
// A move that fails says nothing (the next click or key reports it).
function bvMove(ev) { const o = bvOverlay; try { bvApi.input(o.id, BV_LARGE, o.ans.target, ev)?.catch?.(() => {}); } catch { /* next one */ } }

// The Mac's trackpad on the enlarged picture (G3): a pinch (a wheel with ctrlKey) zooms it 1–4× about the pointer, as
// the phone's fingers do (bvZoomTo, below); while zoomed a two-finger scroll pans it; at 1× a scroll still goes into
// the browser. A click on a zoomed picture lands right: bvFrac reads the transformed box.
let bvWheelAt = 0, bvWheelDy = 0;
function bvWheel(e) {
  const stage = bvOverlay && !window.CR_PHONE && e.target.closest?.("[data-bv-stage]");
  if (stage && (e.ctrlKey || bvPinch.z > 1)) {
    e.preventDefault();
    const line = e.deltaMode === 1 ? 16 : 1;
    if (e.ctrlKey) bvZoomTo(bvPinch.z * CRImgZoom.pinchFactor(e.deltaY * line), e.clientX, e.clientY);
    else { bvPinch.x -= e.deltaX * line; bvPinch.y -= e.deltaY * line; bvZoomApply(); }
    return;
  }
  const img = bvTakes() && e.target.closest?.("[data-bv-big]");
  if (!img) return;
  if (img.parentElement?.classList?.contains("bv-tallpage")) return; // a very tall page has nothing to scroll inside it: the stage scrolls
  e.preventDefault();
  bvWheelDy += e.deltaY;
  if (Date.now() - bvWheelAt < 120) return; // one scroll every ~120 ms, the movement summed
  const at = bvFrac(img, e.clientX, e.clientY);
  if (!at) return;
  bvWheelAt = Date.now();
  const dy = bvWheelDy; bvWheelDy = 0;
  bvSend({ kind: "wheel", x: at.x, y: at.y, dy });
}
document.addEventListener("wheel", bvWheel, { passive: false, capture: true });

document.addEventListener("submit", (e) => {
  const form = bvOverlay && e.target.closest?.("[data-bv-type]");
  if (!form) return;
  e.preventDefault();
  const box = form.querySelector("[data-bv-text]"), text = box.value;
  if (!text) return;
  bvSend({ kind: "text", text }).then((ok) => { if (ok && box.value === text) box.value = ""; });
}, true);

// Robots › Watch: a running robot whose browser entry carries its exact launchd label (robots.js robotPageHtml).
function bvWatchHtml(robot) {
  if (!robot || robot.health !== "running") return "";
  const b = bvList.find((x) => x.robot === robot.id);
  return b ? `<button type="button" class="rb-act bv-watch" data-bv-open="${esc(b.id)}" title="Watch its browser (view only)">Watch browser</button>` : "";
}
// Browsers no chat shows and no running robot row claims: the user's terminal, another runner, a robot not running now.
function bvOthersOf(robots) {
  const running = new Set((robots || []).filter((r) => r.health === "running").map((r) => r.id));
  return bvList.filter((b) => !b.chat && !(b.robot && running.has(b.robot)));
}
function bvOthersRows(robots) {
  const rest = bvOthersOf(robots);
  if (!rest.length && !bvUnlisted.length) return "";
  // Unlisted: a Chrome that skipped the launcher's registry. Named so nothing hides; no Watch (no entry, no view).
  const unl = bvUnlisted.map((u) => `<div class="rb-row"><span class="rb-n">Unlisted Chrome</span>` +
    `<span class="rb-chip bv-chip bv-off">${u.headless ? "Headless" : "Window"}</span>` +
    `<span class="rb-m">${esc(u.profile)} · ${esc(String(u.mb))} MB${u.age ? ` · open ${esc(u.age)}` : ""} · can't view</span></div>`).join("");
  return unl + rest.map((b) => {
    const w = bvWords(b, null);
    return `<div class="rb-row"><span class="rb-n">${esc(b.owner || "Browser")}</span><span class="rb-chip bv-chip bv-${w.tone}">${esc(w.t)}</span>` +
      `<span class="rb-m">${esc(b.login ? `${CRActivity.nameOf(b)} login` : "Chrome")} · view only` +
      `<button type="button" class="rb-fix bv-watch" data-bv-open="${esc(b.id)}" title="Watch this browser (view only)">Watch</button></span></div>`;
  }).join("");
}
function bvOthersHtml(robots) { const rows = bvOthersRows(robots); return rows ? `<div class="rb-group">Other browsers</div>` + rows : ""; }
// Core's own home for those rows (SPEC "Browser live view › Other browsers"): Settings › Other browsers, both doors,
// only while no turned-on add-on's page lists them (the robots add-on's does) and there is one to list; the row's
// value is how many. No robot rows here, so a running robot's browser is listed too.
const bvOthersCount = () => bvOthersOf([]).length + bvUnlisted.length;
const bvOthersHome = () => typeof CRSettings !== "undefined" &&
  CRSettings.browsersHome(typeof crAddonSnap === "undefined" || !crAddonSnap ? null : crAddonSnap.addons, bvOthersCount());
if (typeof settingsSection === "function") settingsSection({ id: "browsers", label: "Other browsers", value: () => String(bvOthersCount()),
  html: () => (bvOthersHome() ? bvOthersRows([]) : "") });

// The row pill's browser part (app.js activityChipHtml): the lane's chat, with the live view enlarged when viewable.
function bvOpenLane(k) {
  if (bvTipShown) { bvTipShown = false; return; } // the tap that ended a long-press only showed the words
  if (typeof openHere === "function") openHere(k);
  const b = bvLeadOf(k).find(bvOn);
  if (b) bvOpen(b.id);
}

// The pill's words on the phone (no hover there): a long-press shows its title for a few seconds.
let bvTipShown = false, bvTipTimer = null, bvTipAt = null;
function bvTip(el) {
  document.querySelector(".act-tip")?.remove();
  const tip = document.createElement("div");
  tip.className = "act-tip"; tip.setAttribute("role", "status"); tip.textContent = el.dataset.actTitle || "";
  document.body.appendChild(tip);
  const r = el.getBoundingClientRect(), w = tip.offsetWidth;
  tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w)) + "px";
  tip.style.top = Math.max(8, r.top - tip.offsetHeight - 6) + "px";
  setTimeout(() => tip.remove(), 2600);
}
document.addEventListener("pointerdown", (e) => {
  const el = e.pointerType === "touch" && e.target.closest?.("[data-act-title]");
  clearTimeout(bvTipTimer);
  if (!el) return;
  bvTipAt = { x: e.clientX, y: e.clientY };
  bvTipTimer = setTimeout(() => { bvTipShown = true; bvTip(el); }, 500);
}, true);
document.addEventListener("pointermove", (e) => { if (bvTipAt && Math.hypot(e.clientX - bvTipAt.x, e.clientY - bvTipAt.y) > 10) clearTimeout(bvTipTimer); }, true);
document.addEventListener("pointerup", () => { clearTimeout(bvTipTimer); bvTipAt = null; }, true);

document.addEventListener("click", (e) => {
  if (bvTipShown && e.target.closest?.("[data-act-title]")) { bvTipShown = false; e.stopPropagation(); e.preventDefault(); return; }
  bvTipShown = false;
  const lane = e.target.closest?.("[data-bv-lane]");
  if (lane) { e.stopPropagation(); e.preventDefault(); bvOpenLane(lane.dataset.bvLane); return; }
  const open = e.target.closest?.("[data-bv-open]");
  if (open) { e.stopPropagation(); if (open.closest(".settings-menu") && typeof closeMenu === "function") closeMenu(); bvOpen(open.dataset.bvOpen); return; } // Watch from Settings › Other browsers closes the menu first
  if (!bvOverlay) return;
  if (bvMenu) { // the right-click menu: Paste, or any other click closes it
    const paste = e.target.closest?.("[data-bv-paste]"), at = bvMenu.at;
    bvMenuClose(); e.stopPropagation(); e.preventDefault();
    if (paste) {
      (async () => { if (at) await bvSend({ kind: "click", ...at }); await bvSend({ kind: "paste" }); })();
      bvOverlay.el.querySelector("[data-bv-stage]").focus({ preventScroll: true });
    }
    return;
  }
  if (bvPinch.moved && e.target.closest?.("[data-bv-stage]")) { bvPinch.moved = false; e.stopPropagation(); return; } // a pinch or pan is not a tap
  const big = bvTakes() && e.target.closest?.("[data-bv-big]");
  if (big) {
    e.stopPropagation();
    const at = bvFrac(big, e.clientX, e.clientY);
    if (at) bvSend({ kind: "click", ...at });
    bvOverlay.el.querySelector("[data-bv-stage]").focus({ preventScroll: true }); // the Mac's keys go to the browser next
    return;
  }
  if (e.target.closest?.("[data-bv-ctl]")) { e.stopPropagation(); e.preventDefault(); bvControl(); return; }
  const key = e.target.closest?.("[data-bv-key]");
  if (key) { e.stopPropagation(); e.preventDefault(); bvSend({ kind: "key", key: key.dataset.bvKey }); return; }
  const tab = e.target.closest?.("[data-bv-tab]");
  if (tab) {
    e.stopPropagation(); bvZoomReset();
    const o = bvOverlay, bid = tab.dataset.bvTabb && bvById(tab.dataset.bvTabb) ? tab.dataset.bvTabb : o.id;
    if (bid !== o.id) { try { bvApi.unwatch(o.id, BV_LARGE); } catch { /* lease runs out */ } bvWatched.delete(`${BV_LARGE}|${o.id}`); o.id = bid; }
    o.target = bvTab[bid] = tab.dataset.bvTab; o.seq = -1; o.ans = null;
    if (o.chat) bvPick[o.chat] = bid;
    bvTake({ browsers: bvList }); // the lane's tile follows the user's pick (bvTake repaints the overlay)
    bvRound(); return;
  }
  if (e.target.closest?.("[data-bv-close]")) { e.stopPropagation(); bvClose(); }
}, true);
// The Mac's keyboard straight to the browser after a click on its picture (focus on the stage): characters as typing,
// the few keys main allows by name. Esc still closes the view; anything with ⌘ or Ctrl stays the app's.
const BV_KEYS = ["Enter", "Tab", "Backspace", "Delete", "ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"];
document.addEventListener("keydown", (e) => {
  if (bvMenu && e.key === "Escape") { e.stopImmediatePropagation(); bvMenuClose(); return; }
  if (bvOverlay && e.key === "Escape") { e.stopImmediatePropagation(); bvClose(); return; }
  // ⌘V while the enlarged view takes the user's input types the Mac's clipboard into the browser (main reads it; ≤256, one
  // line), wherever the app's focus is (2026-11-20: it used to need a click on the picture first, and a repaint or a
  // click on the header lost that). In a text box of ours (Type here) ⌘V stays the box's own paste. (the user
  // 2026-11-12 afternoon.)
  if (bvTakes() && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "v" && !e.target.closest?.("input, textarea, [contenteditable]")) {
    e.preventDefault(); e.stopImmediatePropagation(); bvSend({ kind: "paste" }); return;
  }
  if (bvTakes() && e.target.closest?.("[data-bv-stage]") && !e.metaKey && !e.ctrlKey && !e.isComposing) {
    if (BV_KEYS.includes(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); bvSend({ kind: "key", key: e.key }); return; }
    if (e.key.length === 1) { e.preventDefault(); e.stopImmediatePropagation(); bvSend({ kind: "text", text: e.key }); return; }
  }
  const lane = (e.key === "Enter" || e.key === " ") && e.target.closest?.("[data-bv-lane]");
  if (lane) { e.preventDefault(); e.stopImmediatePropagation(); bvOpenLane(lane.dataset.bvLane); }
}, true);

// Right-click on the picture → a one-row menu, Paste (ruled 2026-11-20 3:34 PM CST: "I cannot paste or right click
// and paste"). The user's click on Paste clicks the page at the spot the user right-clicked (so that field has the cursor), then
// pastes as ⌘V does. Never a paste without that second click: a right-click alone types nothing.
let bvMenu = null;
function bvMenuClose() { if (bvMenu) { bvMenu.el.remove(); bvMenu = null; } }
document.addEventListener("contextmenu", (e) => {
  const big = bvTakes() && e.target.closest?.("[data-bv-big]");
  if (!big) return;
  e.preventDefault(); e.stopPropagation();
  bvMenuClose();
  const el = document.createElement("div");
  el.className = "bv-menu"; el.setAttribute("role", "menu");
  el.innerHTML = `<button type="button" role="menuitem" data-bv-paste>Paste</button>`;
  el.style.left = Math.max(4, Math.min(e.clientX, window.innerWidth - 124)) + "px";
  el.style.top = Math.max(4, Math.min(e.clientY, window.innerHeight - 44)) + "px";
  bvOverlay.el.appendChild(el);
  bvMenu = { el, at: bvFrac(big, e.clientX, e.clientY) };
}, true);

// ---------- the phone: pinch to zoom, drag to pan, double-tap ----------
// The enlarged picture on the phone (ruled 4:48 PM + 5:22 PM CST 2026-11-11): it opens zoomed out (the screen's
// width, centered); two fingers zoom it 1–4× about their midpoint, one finger pans it while zoomed, a double-tap zooms
// to 2× at the tapped point and a second double-tap goes back to fit. Not while the browser waits on the user: there a tap
// is the user's click into the browser, so only the pinch zooms. A tab switch or closing resets it. A gesture that moved never
// lands as a tap. bvFrac reads the transformed box, so a tap on a zoomed picture still lands right.
const bvPinch = { pts: new Map(), z: 1, x: 0, y: 0, start: null, moved: false, lastTap: null };
// Pan bounds: a zoomed picture's edges never come inside the stage's (an axis it does not fill stays centered).
function bvZoomApply() {
  const img = bvOverlay && bvOverlay.el.querySelector("[data-bv-big]");
  if (!img) return;
  const r = img.parentElement.getBoundingClientRect(), w = img.offsetWidth * bvPinch.z, h = img.offsetHeight * bvPinch.z;
  const mx = Math.max(0, (w - r.width) / 2), my = Math.max(0, (h - r.height) / 2);
  bvPinch.x = Math.max(-mx, Math.min(mx, bvPinch.x)); bvPinch.y = Math.max(-my, Math.min(my, bvPinch.y));
  img.style.transform = bvPinch.z > 1 ? `translate(${bvPinch.x}px, ${bvPinch.y}px) scale(${bvPinch.z})` : "";
  img.classList.toggle("bv-zoomed", bvPinch.z > 1);
}
function bvZoomReset() { bvPinch.z = 1; bvPinch.x = bvPinch.y = 0; bvPinch.pts.clear(); bvPinch.start = null; bvPinch.lastTap = null; bvZoomApply(); }
// The picture's untransformed center on screen (the transform is translate then scale about the center).
function bvCenter() {
  const img = bvOverlay && bvOverlay.el.querySelector("[data-bv-big]"), r = img && img.getBoundingClientRect();
  return r ? { x: r.left + r.width / 2 - bvPinch.x, y: r.top + r.height / 2 - bvPinch.y } : { x: 0, y: 0 };
}
// Zoom to z keeping the screen point (cx, cy) over the same spot of the page.
function bvZoomTo(z, cx, cy) {
  const c = bvCenter(), z0 = bvPinch.z;
  z = Math.max(1, Math.min(4, z));
  const px = (cx - c.x - bvPinch.x) / z0, py = (cy - c.y - bvPinch.y) / z0;
  bvPinch.z = z; bvPinch.x = cx - c.x - z * px; bvPinch.y = cy - c.y - z * py;
  if (z === 1) bvPinch.x = bvPinch.y = 0;
  bvZoomApply();
}
const bvTwo = () => { const [a, b] = [...bvPinch.pts.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; };
document.addEventListener("pointerdown", (e) => {
  if (!window.CR_PHONE || !bvOverlay || e.pointerType !== "touch" || !e.target.closest?.("[data-bv-stage]")) return;
  bvPinch.pts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
  if (bvPinch.pts.size === 1) bvPinch.moved = false;
  if (bvPinch.pts.size === 2) { const t = bvTwo(), c = bvCenter(); bvPinch.start = { ...t, z: bvPinch.z, x: bvPinch.x, y: bvPinch.y, cx: c.x, cy: c.y }; bvPinch.lastTap = null; }
}, true);
document.addEventListener("pointermove", (e) => {
  const p = bvPinch.pts.get(e.pointerId);
  if (!p || !bvOverlay) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  if (bvPinch.pts.size >= 2 && bvPinch.start) {
    // The page point under the fingers' first midpoint follows their midpoint.
    const t = bvTwo(), st = bvPinch.start, z = Math.max(1, Math.min(4, st.z * (t.d / st.d)));
    const px = (st.mx - st.cx - st.x) / st.z, py = (st.my - st.cy - st.y) / st.z;
    bvPinch.z = z; bvPinch.x = t.mx - st.cx - z * px; bvPinch.y = t.my - st.cy - z * py;
    bvPinch.moved = true;
  } else if (bvPinch.z > 1) {
    bvPinch.x += dx; bvPinch.y += dy;
    if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > 8) bvPinch.moved = true;
  } else return;
  e.preventDefault();
  bvZoomApply();
}, { capture: true, passive: false });
const bvLift = (e) => {
  const p = bvPinch.pts.get(e.pointerId);
  if (!bvPinch.pts.delete(e.pointerId)) return;
  if (bvPinch.pts.size < 2) bvPinch.start = null;
  if (bvPinch.z < 1.05 && !bvPinch.pts.size) { bvPinch.z = 1; bvPinch.x = bvPinch.y = 0; bvZoomApply(); }
  // A double-tap (two still taps within 300 ms and 30 px): 2× at that point, or back to fit when zoomed.
  if (e.type !== "pointerup" || bvPinch.pts.size || bvPinch.moved || bvTakes() || Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > 8) { bvPinch.lastTap = null; return; }
  const last = bvPinch.lastTap, now = Date.now();
  if (last && now - last.at < 300 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 30) {
    bvPinch.lastTap = null; bvPinch.moved = true; // the tap's click is not a click
    bvZoomTo(bvPinch.z > 1 ? 1 : 2, e.clientX, e.clientY);
  } else bvPinch.lastTap = { at: now, x: e.clientX, y: e.clientY };
};
document.addEventListener("pointerup", bvLift, true);
document.addEventListener("pointercancel", bvLift, true);

// ---------- picture-in-picture (ruled 2:23 PM CST 2026-11-12, "like an Android phone"), both doors ----------
// The tiles float over the chat. Drag them anywhere: on release they snap to the nearer side at that height
// (CRBvLayout.pipSpot), remembered per chat on this device. A drag never opens the enlarged view; a tap still does.
const BV_PIP_KEY = "cr.bvPip";
const bvPip = (() => { try { return JSON.parse(localStorage.getItem(BV_PIP_KEY)) || {}; } catch { return {}; } })();
function bvWrapAttrs(k) {
  const p = CRBvLayout.pipOf(bvPip[k]);
  return ` data-bv-side="${p.side}" style="--bv-f:${p.f}"`;
}
let bvDrag = null, bvDraggedAt = 0;
document.addEventListener("pointerdown", (e) => {
  const card = e.target.closest?.(".log-wrap > .bv-slot > [data-bv-card]");
  if (!card || e.button !== 0 || !e.isPrimary) return;
  const slot = card.parentElement;
  bvDrag = { slot, wrap: slot.parentElement, card, pid: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
}, true);
document.addEventListener("pointermove", (e) => {
  const d = bvDrag;
  if (!d || e.pointerId !== d.pid) return;
  const dx = e.clientX - d.x, dy = e.clientY - d.y;
  if (!d.moved) {
    if (Math.hypot(dx, dy) < 6) return; // a tap that wobbled is still a tap
    d.moved = true;
    d.slot.classList.add("bv-dragging");
    try { d.card.setPointerCapture(d.pid); } catch { /* the pointer is gone */ }
  }
  e.preventDefault();
  d.slot.style.translate = `${dx}px ${dy}px`;
}, true);
function bvDrop(e) {
  const d = bvDrag;
  if (!d || e.pointerId !== d.pid) return;
  bvDrag = null;
  if (!d.moved) return;
  bvDraggedAt = Date.now();
  const r = d.slot.getBoundingClientRect(), spot = CRBvLayout.pipSpot(d.wrap.getBoundingClientRect(), r);
  const k = d.slot.dataset.bvSlot;
  bvPip[k] = spot;
  try { localStorage.setItem(BV_PIP_KEY, JSON.stringify(bvPip)); } catch { /* private window: this session only */ }
  // Dock it, then glide there from where it was dropped.
  d.slot.style.translate = "";
  d.wrap.dataset.bvSide = spot.side;
  d.wrap.style.setProperty("--bv-f", String(spot.f));
  const n = d.slot.getBoundingClientRect();
  d.slot.style.translate = `${r.left - n.left}px ${r.top - n.top}px`;
  void d.slot.offsetWidth;
  d.slot.classList.remove("bv-dragging");
  d.slot.classList.add("bv-snap");
  d.slot.style.translate = "";
  setTimeout(() => d.slot.classList.remove("bv-snap"), 260);
}
document.addEventListener("pointerup", bvDrop, true);
document.addEventListener("pointercancel", bvDrop, true);
window.addEventListener("click", (e) => {
  if (Date.now() - bvDraggedAt < 400 && e.target.closest?.(".bv-slot")) { e.stopPropagation(); e.preventDefault(); }
}, true);
