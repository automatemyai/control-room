"use strict";
// Send's popover (ruled 2026-11-06 6:46 AM CST; both doors). A lane held by the flush, or working, asks before a
// tapped or clicked Send (CRUi.sendChoice "ask"): "Send now" or "Send when free". Send when free is the default: the
// highlighted, lower one, right above the button under the user's thumb; Enter picks it. Send now goes at once (past the flush
// hold; a working lane gets it at its next step). Esc or a tap outside closes it and keeps the draft. It never takes
// focus, so the phone's keyboard stays up (viewport.js KEEP) and the Mac's draft keeps its caret.
/* global sendDraft, canSend */

let sendPop = null; // { k, el }

function closeSendPop() {
  if (!sendPop) return;
  sendPop.el.remove();
  sendPop = null;
}

function openSendPop(k) {
  closeSendPop();
  const btn = document.querySelector(`[data-send="${CSS.escape(k)}"]`), comp = btn?.closest(".composer");
  if (!btn || !comp) return;
  const el = document.createElement("div");
  el.className = "send-pop";
  el.setAttribute("role", "menu");
  el.setAttribute("aria-label", "Send");
  el.innerHTML = `<button class="sp-now" data-sp="now" role="menuitem">Send now</button>` +
    `<button class="sp-free" data-sp="free" role="menuitem" title="Held here and sent when it is free (Enter)">Send when free</button>`;
  comp.appendChild(el);
  // Its right edge on the button's, its bottom 8px above the button's top (the composer is its positioned parent).
  const b = btn.getBoundingClientRect(), c = comp.getBoundingClientRect();
  el.style.right = Math.max(4, Math.round(c.right - b.right)) + "px";
  el.style.bottom = Math.round(c.bottom - b.top + 8) + "px";
  sendPop = { k, el, btn };
}

function pickSend(which) {
  const p = sendPop; closeSendPop();
  if (!p || !canSend(p.k)) return;
  if (which === "now") sendDraft(p.k, false, true); // past the flush hold; a working lane takes it at its next step
  else sendDraft(p.k, true);                       // held: until the flush lets it go, or the turn ends
}

document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-sp]");
  if (b && sendPop?.el.contains(b)) { e.stopPropagation(); pickSend(b.dataset.sp); }
}, true);
// A tap outside closes it (the draft stays). A tap on its own Send button closes it too (compose.js pressSend).
document.addEventListener("pointerdown", (e) => {
  if (!sendPop || sendPop.el.contains(e.target) || sendPop.btn.contains(e.target)) return;
  closeSendPop();
}, true);
window.addEventListener("keydown", (e) => {
  if (!sendPop) return;
  if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); closeSendPop(); }
  else if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); e.stopImmediatePropagation(); pickSend("free"); }
}, true);
