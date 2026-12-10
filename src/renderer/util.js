"use strict";
// Shared renderer helpers. Plain script: everything here is a global used by the other renderer files.

const ICON = {
  stop: '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
  bell: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
  bellOff: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5"/><path d="M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/><path d="m2 2 20 20"/></svg>',
  close: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  arrowUp: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  arrowDown: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12l7 7 7-7"/></svg>',
  later: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  up: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  auto: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m13 2-9 12h8l-1 8 9-12h-8z"/></svg>',
  ask: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.4l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15"/></svg>',
  edits: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  plus: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  doc: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/></svg>',
  down: '<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m6 9 6 6 6-6"/></svg>',
  chev: '<svg class="chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>',
  clip: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m21.4 11.1-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8"/></svg>',
  megaphone: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 11 15-6v14L3 13z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/><path d="M21 9v6"/></svg>',
};

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Times shown to the user are Central.
const centralTime = (ms) => CRCentral.time(ms); // lib/central.js, loaded first

const MODE_LABEL = { auto: "Auto mode", acceptEdits: "Accept edits", plan: "Plan mode", default: "Manual", bypassPermissions: "Bypass" };

// "claude-opus-5-5" → "Opus 5.5"; anything else is shown as is.
function modelLabel(id) {
  const m = String(id || "").match(/claude-(opus|fable|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?:-|$)/);
  if (!m) return id || "Model";
  return m[1][0].toUpperCase() + m[1].slice(1) + " " + m[2] + (m[3] ? "." + m[3] : "");
}

// Context ring: an SVG circle filled to pct. Its color comes from the .ctx level class.
function ringSvg(pct, px = 14) {
  const r = 5.5, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, Number(pct) || 0));
  return `<svg class="ring" width="${px}" height="${px}" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="${r}" class="track"/>` +
    `<circle cx="7" cy="7" r="${r}" class="fill" stroke-dasharray="${(c * p / 100).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 7 7)"/></svg>`;
}

// The ring + % (composer), or "" when the agent has no status yet. sidebar=true: only from the amber threshold.
// tip: a title other than the default "N% of context used (X of Y tokens)"; null for none (a parent has one).
function ctxHtml(ctx, sidebar, tip) {
  if (!ctx || typeof ctx.pct !== "number" || (sidebar && ctx.pct < CRUsage.CTX_AMBER)) return "";
  const lvl = CRUsage.ctxLevel(ctx.pct), title = tip === undefined ? CRUsage.ctxTip(ctx) : tip;
  return `<span class="ctx${lvl ? " " + lvl : ""}"${title ? ` title="${esc(title)}"` : ""}>${ringSvg(ctx.pct, sidebar ? 12 : 14)}<span>${Math.round(ctx.pct)}%</span></span>`;
}

// Short name for chips: the lane letter, else the desk name.
const shortName = (k) => (byKey[k] && byKey[k].letter) || (byKey[k] && byKey[k].name) || k;

// Looping CSS animations restart whenever innerHTML rebuilds their element (the sidebar redraws 4×/s).
// A negative delay set from one shared clock puts every new copy at the same point in the loop, so the
// spinner, shimmer and glow run smoothly through rebuilds. ms = the animation's own period in styles.css.
const phase = (ms) => ` style="animation-delay:-${Date.now() % ms}ms"`;

// Every spinner in the app, wherever it is drawn (rows, chips, the switch card, run panel, desk, pull to refresh):
// one drawn without phase() gets its phase pinned the moment it enters the page, before it paints, so a rebuild
// never restarts its turn (ruled 2026-11-05: the switch panel's spinners restarted on every redraw).
const SPIN_PERIODS = { spin: 900, "tok-spin": 1000 };
function pinSpinners(root) {
  if (!root || root.nodeType !== 1) return;
  const list = root.matches(".spin, .tok-spin") ? [root] : [];
  list.push(...root.querySelectorAll(".spin, .tok-spin"));
  for (const el of list) {
    if (el.style.animationDelay) continue;
    const ms = el.classList.contains("tok-spin") ? SPIN_PERIODS["tok-spin"] : SPIN_PERIODS.spin;
    el.style.animationDelay = `-${CRUi.phaseMs(Date.now(), ms)}ms`;
  }
}
new MutationObserver((recs) => { for (const r of recs) for (const n of r.addedNodes) pinSpinners(n); })
  .observe(document.documentElement, { childList: true, subtree: true });

// ---------- The user's selection and focus survive a redraw (ruled 2026-11-21 7:18 AM CST) ----------
// While lanes stream, a rebuilt log, notes list or Inbox pane dropped text the user was selecting and the field the user was in.
// CRHold.busy(el): the user's mouse button is down inside el, or a selection that is not empty starts or ends inside it.
// CRHold.later(name, el, redraw): the caller skipped a redraw; it runs once el is no longer busy (the button comes up,
// the selection clears), at most HOLD_MAX_MS after the first hold so a selection left behind cannot freeze a pane.
// CRHold.keepFocus(el, rebuild): runs rebuild and puts focus (and a field's caret) back on the element with the same
// data-* identity, when focus was inside el. Both doors load this file; the mail sidebar has its own copy.
const CRHold = (() => {
  const HOLD_MAX_MS = 2 * 60 * 1000;
  const held = new Map(); // name -> { el, redraw, since }
  let pressIn = null, forcing = false; // forcing: an overdue redraw is running, so nothing counts as busy
  const selIn = (el) => {
    const s = window.getSelection ? window.getSelection() : null;
    return !!(s && !s.isCollapsed && (el.contains(s.anchorNode) || el.contains(s.focusNode)));
  };
  const busy = (el) => !forcing && !!(el && el.isConnected && ((pressIn && el.contains(pressIn)) || selIn(el)));
  function later(name, el, redraw) {
    const was = held.get(name);
    held.set(name, { el, redraw, since: was ? was.since : Date.now() });
  }
  const overdue = (h) => Date.now() - h.since > HOLD_MAX_MS;
  function release(force) {
    for (const [name, h] of [...held]) {
      if (!force && busy(h.el) && !overdue(h)) continue;
      held.delete(name);
      forcing = force || overdue(h);
      try { h.redraw(); } catch (e) { console.error(e); } finally { forcing = false; }
    }
  }
  document.addEventListener("mousedown", (e) => { pressIn = e.target; }, true);
  document.addEventListener("mouseup", () => { pressIn = null; setTimeout(() => release(false), 0); }, true);
  document.addEventListener("selectionchange", () => { if (!pressIn) release(false); });
  setInterval(() => { if (held.size) release(false); }, 15 * 1000); // the cap, checked without waiting for an event
  // The first data-* attribute that names the focused element, so the rebuilt copy can be found again.
  function idOf(a) {
    for (const at of a.attributes || []) if (at.name.startsWith("data-") && at.value) return `[${at.name}="${CSS.escape(at.value)}"]`;
    return a.id ? `#${CSS.escape(a.id)}` : null;
  }
  function keepFocus(el, rebuild) {
    const a = document.activeElement, inside = !!(el && a && a !== el && el.contains(a));
    const sel = inside ? idOf(a) : null;
    const caret = inside && typeof a.selectionStart === "number" ? [a.selectionStart, a.selectionEnd] : null;
    rebuild();
    if (!inside || document.activeElement === a) return; // nothing to put back, or it never lost focus
    // The same element put back (the Inbox re-attaches the open draft card), else its rebuilt copy.
    const b = el.contains(a) ? a : sel ? el.querySelector(sel) : null; if (!b) return;
    try { b.focus({ preventScroll: true }); if (caret && typeof b.setSelectionRange === "function") b.setSelectionRange(caret[0], caret[1]); } catch { /* best effort */ }
  }
  return { busy, later, keepFocus };
})();
