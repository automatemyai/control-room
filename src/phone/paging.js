"use strict";
// Chat history in pages over the wire (SPEC "Phone · Chats"): a chat opens with the newest 80 items
// (shim.js transcriptItems → transcriptPage); scrolling near the top first draws the older blocks already here
// (chat.js loadOlder), and once those run out fetches the page before the oldest item (crOlder) and draws it above,
// The user's place held (CRUi.anchorTop, as for local pages). Replaces chat.js's logHtml and loadOlder by name.

(() => {
  const localMore = {};   // key -> blocks already on the phone are still undrawn
  const fetching = new Set();

  // A linked Mac's chat (the link add-on; SPEC "Stage 2 piece D") pages over the link: its cursor is renderer.js's.
  const hasOlder = (k) => (isLinked(k) ? typeof lkHasOlder === "function" && lkHasOlder(k) : !!window.crHasOlder && window.crHasOlder(k));
  const still = async (k) => { for (let i = 0; i < 100 && scrollBusy(k); i++) await new Promise((r) => setTimeout(r, 50)); };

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

  const deskLoadOlder = loadOlder;
  loadOlder = async function (k) {
    if (localMore[k] || !window.crOlder) { deskLoadOlder(k); return; }
    if (fetching.has(k) || !hasOlder(k)) return;
    fetching.add(k);
    if (isLinked(k)) { // lkOlder puts the page in front of what is held; drawn here once the scroll is still
      try { await lkOlder(k, false); } catch { /* that Mac away: the next scroll asks again */ } finally { fetching.delete(k); }
      await still(k);
      deskLoadOlder(k);
      return;
    }
    try {
      const p = await window.crOlder(k);
      if (p && p.items.length) prepend(k, p.items);
    } catch { /* signed out or the Mac away: the next scroll asks again */ } finally { fetching.delete(k); }
    // The page can land mid-fling: drawing it then writes scrollTop under the user's finger (chat.js SETTLE_MS). Wait for still.
    await still(k);
    deskLoadOlder(k);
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
