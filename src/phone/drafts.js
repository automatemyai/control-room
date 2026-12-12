"use strict";
// Drafts are never lost, on the phone and the Mac (SPEC "Phone"; the Mac since 2026-11-05): each chat's composer text and the Broadcast sheet's text are
// saved to this phone's storage on every change (per lane), put back when the page loads (an app update, a
// restart, a re-sign-in), and cleared once a Send succeeds. Attachments are not kept (they are files on the Mac).
// Storage can be missing (private mode): then nothing is kept and nothing breaks.

(() => {
  // Kept per Mac (lib/phonemacs.js keyFor): with another Mac in view the keys carry its host, so no draft or held
  // message of one Mac is ever put back under another. The home Mac's keys are as they always were.
  const PM = window.CRPhoneMacs, VIEW = (window.crMac && window.crMac.view) || "";
  const keyFor = (prefix) => (PM && VIEW ? PM.keyFor(prefix, VIEW) : prefix);
  const PREFIX = keyFor("cr.phone.draft."), BC = PREFIX + "@broadcast";
  const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const put = (k, v) => { try { if (v && v.trim()) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* not kept */ } };

  // Restore: compose.js's drafts table, before any composer is drawn.
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i);
      if (!name || !name.startsWith(PREFIX) || name === BC) continue;
      const k = name.slice(PREFIX.length), text = get(name);
      if (text && !(drafts[k] && drafts[k].text)) drafts[k] = { text, files: [], sending: false, msg: "" };
    }
    const b = get(BC);
    if (b && !bc.text) bc.text = b;
  } catch { /* nothing kept */ }

  // Held messages (lib/held.js toStore): put back into chat.js's held lists, then saved again on every chat redraw
  // (every change to a held list ends in renderLog). They go out by flushHeld's usual rules once state arrives.
  const HELD = keyFor("cr.held.");
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i);
      if (!name || !name.startsWith(HELD)) continue;
      const k = name.slice(HELD.length), list = CRHeld.fromStore(get(name));
      if (list.length && !(held[k] || []).length) held[k] = list;
    }
  } catch { /* nothing kept */ }
  const saveHeld = (k) => {
    const list = CRHeld.toStore(held[k]);
    try { if (list.length) localStorage.setItem(HELD + k, JSON.stringify(list)); else localStorage.removeItem(HELD + k); } catch { /* not kept */ }
  };

  // Every keystroke (compose.js has already copied it into the draft).
  document.addEventListener("input", (e) => {
    const ta = e.target.closest?.("textarea[data-ta]");
    if (ta) { put(PREFIX + ta.dataset.ta, ta.value); return; }
    if (e.target.closest?.("[data-bc-text]")) put(BC, e.target.value);
  });

  document.addEventListener("DOMContentLoaded", () => {
    // Send clears the draft and a refused send puts it back; both end in syncComposer, so storage follows it.
    // (While a send is in flight the text is out of the box; a refused one comes back here.)
    const deskSync = syncComposer;
    syncComposer = function (k) { deskSync(k); const d = drafts[k]; if (d && !d.sending) put(PREFIX + k, d.text); };
    const deskRender = renderLog;
    renderLog = function (k, opts) { const r = deskRender(k, opts); saveHeld(k); return r; };
  });
  // The Broadcast text is cleared only once a broadcast really went out (after its Undo window). bcast-replies.js calls
  // this: the Mac's window.cr is a frozen bridge, so wrapping window.cr.broadcast threw there and the draft never cleared.
  window.CRDraftsBroadcastSent = () => put(BC, "");
})();
