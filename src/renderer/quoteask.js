"use strict";
// "Ask about this" (ruled 2026-11-21 7:18 AM CST; SPEC § Polish › Ask about this): text the user selects inside a lane's
// chat shows a small button; a click puts it as a quote in that lane's composer and focuses it. Never sends: the user's own
// tap on Send does. Both doors load this file. The redraw waits while the user selects (CRHold, util.js), so the button and
// the selection survive a stream. Text, placement and the quote's shape: lib/quote.js (CRQuote).
// The phone (gesture G9, ruled 2026-12-10 10:35 AM CST): a long-press selects a word, and the pill under it then also
// offers Copy message and Quote message for the whole message the selection sits in. The Mac's button is unchanged.
(() => {
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "quote-ask"; btn.hidden = true;
  btn.textContent = "Ask about this"; btn.title = "Quote it in this chat's message box";
  // host: what floats. The Mac: the button itself. The phone: one pill holding the three buttons.
  let host = btn, copyBtn = null, quoteBtn = null;
  if (window.CR_PHONE) {
    const mk = (label) => { const b = document.createElement("button"); b.type = "button"; b.textContent = label; return b; };
    host = document.createElement("div"); host.className = "quote-ask quote-seg"; host.hidden = true; host.setAttribute("role", "group");
    btn.className = ""; btn.hidden = false;
    copyBtn = mk("Copy message"); quoteBtn = mk("Quote message");
    host.append(btn, copyBtn, quoteBtn);
  }
  let picked = null, hideTimer = 0, frame = 0; // picked: { k, text, msg } of the selection the button stands for
  let msgEl = null, msgText = ""; // the message last read, so a moving selection does not re-read it
  const touch = () => matchMedia("(pointer: coarse)").matches;

  function hide(soon) {
    clearTimeout(hideTimer);
    // The phone: tapping the button can clear the selection before the click lands, so it lingers a moment.
    if (soon && touch()) { hideTimer = setTimeout(() => hide(false), 450); return; }
    host.hidden = true; picked = null; msgEl = null; msgText = "";
  }

  // A whole message's words as the screen shows them, without its buttons, file cards and status lines
  // (styles.css .qa-plain hides those for the one read; nothing is painted in between).
  function messageText(turn) {
    if (!turn) return "";
    if (turn !== msgEl) {
      turn.classList.add("qa-plain");
      msgText = String(turn.innerText || "").replace(/\n{3,}/g, "\n\n").trim();
      turn.classList.remove("qa-plain");
      msgEl = turn;
    }
    return msgText;
  }

  // The selection, when all of it sits inside one chat log whose lane has a composer on screen.
  function current() {
    const s = getSelection(); if (!s || s.isCollapsed || !s.rangeCount) return null;
    const at = (n) => (n && n.nodeType === 1 ? n : n && n.parentElement);
    const log = at(s.anchorNode)?.closest("[data-log]"); if (!log || at(s.focusNode)?.closest("[data-log]") !== log) return null;
    const a = document.activeElement; if (a && log.contains(a) && /^(TEXTAREA|INPUT)$/.test(a.tagName)) return null; // a field's own text
    const k = log.dataset.log; if (!document.querySelector(`[data-ta="${CSS.escape(k)}"]`)) return null;
    const text = s.toString(); if (!text.trim()) return null;
    const t = at(s.anchorNode)?.closest(".turn"); // one message: both ends of the selection inside it
    const turn = t && at(s.focusNode)?.closest(".turn") === t ? t : null;
    return { k, text, log, turn, rect: s.getRangeAt(0).getBoundingClientRect() };
  }

  function show() {
    frame = 0;
    const c = current(); if (!c) { hide(true); return; }
    const lr = c.log.getBoundingClientRect();
    const view = { top: Math.max(lr.top, 0), bottom: Math.min(lr.bottom, innerHeight), left: Math.max(lr.left, 0), right: Math.min(lr.right, innerWidth) };
    if (c.rect.bottom < view.top || c.rect.top > view.bottom) { hide(false); return; } // scrolled out of the log's view
    clearTimeout(hideTimer);
    const msg = copyBtn ? messageText(c.turn) : "";
    if (copyBtn) copyBtn.hidden = quoteBtn.hidden = !msg; // a selection across messages keeps only Ask about this
    if (!host.isConnected) document.body.appendChild(host);
    host.hidden = false;
    const p = CRQuote.place(c.rect, view, { touch: touch(), w: host.offsetWidth || 120, h: host.offsetHeight || 30 });
    host.style.left = p.left + "px"; host.style.top = p.top + "px";
    picked = { k: c.k, text: c.text, msg };
  }
  const soon = () => { if (!frame) frame = requestAnimationFrame(show); };

  // A tap on Ask about this (the selection) or Quote message (the whole message): the quote goes in the box.
  function quote(e, whole) {
    e.preventDefault(); e.stopPropagation();
    const p = picked; if (!p) return;
    const next = CRQuote.withQuote(draft(p.k).text, whole ? p.msg : p.text); if (next == null) return;
    getSelection()?.removeAllRanges();
    hide(false);
    setDraftText(p.k, next); // compose.js: fills and focuses the box, caret at the end; never sends
  }

  document.addEventListener("selectionchange", soon);
  document.addEventListener("scroll", () => { if (!host.hidden) soon(); }, true);
  addEventListener("resize", () => { if (!host.hidden) soon(); });
  // A press on the button must not clear the selection on the Mac, nor count as a press inside a log (CRHold).
  host.addEventListener("mousedown", (e) => e.preventDefault());
  btn.addEventListener("click", (e) => quote(e, false));
  if (copyBtn) {
    quoteBtn.addEventListener("click", (e) => quote(e, true));
    copyBtn.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      const p = picked; if (!p || !p.msg) return;
      const done = window.cr.copy(p.msg); // asked inside the tap itself: iOS allows the clipboard only then
      getSelection()?.removeAllRanges();
      hide(false);
      Promise.resolve(done).then((r) => r && r.ok, () => false).then((ok) => showToast(ok ? "Message copied" : "Could not copy", null, 2500));
    });
  }
})();
