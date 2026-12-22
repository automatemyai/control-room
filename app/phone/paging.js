"use strict";
// Chat history in pages over the wire (SPEC "Phone · Chats"): a chat opens with the newest 80 items
// (shim.js transcriptItems → transcriptPage); scrolling near the top first draws the older blocks already here
// (chat.js loadOlder), and once those run out fetches the page before the oldest item (crOlder) and draws it above,
// The user's place held (CRUi.anchorTop, as for local pages). Replaces chat.js's logHtml, loadOlder and aheadOlder by name.

(() => {
  const localMore = {};   // key -> blocks already on the phone are still undrawn
  const fetching = new Set();

  // A linked Mac's chat (the link add-on; SPEC "Stage 2 piece D") pages over the link: its cursor is renderer.js's.
  const hasOlder = (k) => (isLinked(k) ? typeof lkHasOlder === "function" && lkHasOlder(k) : !!window.crHasOlder && window.crHasOlder(k));

  const deskLogHtml = logHtml;
  logHtml = function (k) {
    const html = deskLogHtml(k);
    localMore[k] = !!moreBlocks[k];
    // Older history on the Mac counts as "more": the scroll handler then asks loadOlder for it.
    if (!moreBlocks[k] && hasOlder(k)) moreBlocks[k] = true;
    return html;
  };

  // Puts an older page in front of what the phone holds (items already here are never doubled).
  function prepend(k, page) {
    const have = items[k] || [];
    const first = have.length ? have[0].seq : Infinity;
    items[k] = [...page.filter((it) => !(it.seq >= first)), ...have];
  }

  // Reads the page before the oldest item held and puts it in front of what the phone holds. It draws nothing and
  // writes no scrollTop, so it runs under the user's finger or a fling too (chat.js aheadOlder: two screens before the
  // top). Still and near the top: drawn at once. Still moving: chat.js settle draws it the moment the scroll is still.
  const missAt = {}; // key -> when a read last brought nothing (signed out, the Mac away): not asked again for 3 s
  async function ask(k) {
    if (fetching.has(k) || !hasOlder(k) || Date.now() - (missAt[k] || 0) < 3000) return;
    fetching.add(k); olderMark(k, true);
    const had = (items[k] || []).length;
    try {
      if (isLinked(k)) await lkOlder(k, false);
      else { const p = await window.crOlder(k); if (p && p.items.length) prepend(k, p.items); }
    } catch { /* the next scroll asks again */ } finally { fetching.delete(k); }
    const got = (items[k] || []).length > had;
    if (got) { localMore[k] = true; moreBlocks[k] = true; } else missAt[k] = Date.now();
    if (scrollBusy(k)) { if (!got) olderMark(k, false); return; }
    const el = logEl(k);
    if (got && el && nearTop(el)) deskLoadOlder(k); else olderMark(k, false);
  }

  const deskLoadOlder = loadOlder;
  loadOlder = function (k) {
    if (localMore[k] || !window.crOlder) { deskLoadOlder(k); return; }
    ask(k);
  };
  const deskAheadOlder = aheadOlder;
  aheadOlder = function (k) {
    if (localMore[k] || !window.crOlder) { deskAheadOlder(k); return; }
    ask(k);
  };

  // Loads pages until the item numbered seq is on the phone (search results open there). → true when it is.
  window.crLoadUntil = async function (k, seq) {
    for (let i = 0; i < 200; i++) { // older sessions load as these pages run out (state-api transcriptPage)
      const have = items[k] || [];
      if (!Number.isFinite(seq) || (have.length && have[0].seq <= seq)) return true;
      if (!window.crHasOlder(k)) return false;
      const p = await window.crOlder(k);
      if (!p || !p.items.length) return false;
      prepend(k, p.items);
    }
    return false;
  };
})();
