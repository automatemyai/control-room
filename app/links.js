"use strict";
// Deep links in the page, both doors (SPEC "Deep links"). The Mac: main hands over a checked target (window.cr.onDeepLink).
// The phone: the page's own address, /phone/#open=<target> (read once at load, then on hashchange; the address is
// put back to "/" at once). Either way the target is checked again against this page's roster and carried out by
// CRDeepLink.apply with navigation only: the Inbox pane (desk.js deskOpenFromLink) or a lane's chat (openHere).
// Nothing here sends, answers, approves, runs or switches; an unknown target does nothing.

(function () {
  const keys = () => Object.keys(byKey);
  // Main's object back to its target words, then parsed again here (a second check, on this page's roster).
  function recheck(l) {
    if (!l || typeof l !== "object") return null;
    const t = l.kind === "inbox" ? "inbox" : l.kind === "thread" || l.kind === "proposal" ? `${l.kind}/${l.id}` : l.kind === "lane" ? `lane/${l.key}` : "";
    return CRDeepLink.parseTarget(t, keys());
  }
  const nav = {
    openLane: (k) => { if (byKey[k]) openHere(k); },
    openInbox: (view, thread, proposal) => deskOpenFromLink(view, thread, proposal),
  };
  // The first state may not be here yet (a link that launched the app): wait for the roster, up to 10 s.
  function whenReady(fn, tries = 0) {
    if (keys().length) fn();
    else if (tries < 40) setTimeout(() => whenReady(fn, tries + 1), 250);
  }

  window.cr.onDeepLink((l) => whenReady(() => CRDeepLink.apply(recheck(l), nav)));
  // A thread chip's Open (files.js, SPEC "Files in chat"): the same target words a link carries ("thread/<uuid>"),
  // parsed the same way, so it does exactly what controlroom://thread/<uuid> or /phone/#open=thread/<uuid> does.
  window.crOpenTarget = (t) => whenReady(() => CRDeepLink.apply(CRDeepLink.parseTarget(t, keys()), nav));

  if (window.CR_PHONE) {
    const take = () => {
      const h = location.hash;
      if (!/^#open=/.test(h)) return;
      if (window.crAwayHome && window.crAwayHome(h)) return; // another Mac in view: the home Mac's page opens it
      history.replaceState(history.state, "", "/");
      whenReady(() => CRDeepLink.apply(CRDeepLink.fromHash(h, keys()), nav));
    };
    take();
    window.addEventListener("hashchange", take);
  }
})();
