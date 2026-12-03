"use strict";
// "Ask about this" (ruled 2026-11-21 7:18 AM CST; SPEC § Polish › Ask about this): text the user selects inside a lane's
// chat shows a small button; a click puts it as a quote in that lane's composer and focuses it. Never sends: the user's own
// tap on Send does. Both doors load this file. The redraw waits while the user selects (CRHold, util.js), so the button and
// the selection survive a stream. Text, placement and the quote's shape: lib/quote.js (CRQuote).
(() => {
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "quote-ask"; btn.hidden = true;
  btn.textContent = "Ask about this"; btn.title = "Quote it in this chat's message box";
  let picked = null, hideTimer = 0, frame = 0; // picked: { k, text } of the selection the button stands for
  const touch = () => matchMedia("(pointer: coarse)").matches;

  function hide(soon) {
    clearTimeout(hideTimer);
    // The phone: tapping the button can clear the selection before the click lands, so it lingers a moment.
    if (soon && touch()) { hideTimer = setTimeout(() => hide(false), 450); return; }
    btn.hidden = true; picked = null;
  }

  // The selection, when all of it sits inside one chat log whose lane has a composer on screen.
  function current() {
    const s = getSelection(); if (!s || s.isCollapsed || !s.rangeCount) return null;
    const at = (n) => (n && n.nodeType === 1 ? n : n && n.parentElement);
    const log = at(s.anchorNode)?.closest("[data-log]"); if (!log || at(s.focusNode)?.closest("[data-log]") !== log) return null;
    const a = document.activeElement; if (a && log.contains(a) && /^(TEXTAREA|INPUT)$/.test(a.tagName)) return null; // a field's own text
    const k = log.dataset.log; if (!document.querySelector(`[data-ta="${CSS.escape(k)}"]`)) return null;
    const text = s.toString(); if (!text.trim()) return null;
    return { k, text, log, rect: s.getRangeAt(0).getBoundingClientRect() };
  }

  function show() {
    frame = 0;
    const c = current(); if (!c) { hide(true); return; }
    const lr = c.log.getBoundingClientRect();
    const view = { top: Math.max(lr.top, 0), bottom: Math.min(lr.bottom, innerHeight), left: Math.max(lr.left, 0), right: Math.min(lr.right, innerWidth) };
    if (c.rect.bottom < view.top || c.rect.top > view.bottom) { hide(false); return; } // scrolled out of the log's view
    clearTimeout(hideTimer);
    if (!btn.isConnected) document.body.appendChild(btn);
    btn.hidden = false;
    const p = CRQuote.place(c.rect, view, { touch: touch(), w: btn.offsetWidth || 120, h: btn.offsetHeight || 30 });
    btn.style.left = p.left + "px"; btn.style.top = p.top + "px";
    picked = { k: c.k, text: c.text };
  }
  const soon = () => { if (!frame) frame = requestAnimationFrame(show); };

  document.addEventListener("selectionchange", soon);
  document.addEventListener("scroll", () => { if (!btn.hidden) soon(); }, true);
  addEventListener("resize", () => { if (!btn.hidden) soon(); });
  // A press on the button must not clear the selection on the Mac, nor count as a press inside a log (CRHold).
  btn.addEventListener("mousedown", (e) => e.preventDefault());
  btn.addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    const p = picked; if (!p) return;
    const next = CRQuote.withQuote(draft(p.k).text, p.text); if (next == null) return;
    getSelection()?.removeAllRanges();
    hide(false);
    setDraftText(p.k, next); // compose.js: fills and focuses the box, caret at the end; never sends
  });
})();
