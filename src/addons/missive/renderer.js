"use strict";
// The missive add-on's page half (both doors): the on-screen rules a partner
// add-on's Inbox entry reads (lib-onscreen.js → CRMissiveOnScreen), and Settings' two rows on the Mac (page-sidebar.js:
// the sidebar's address and key; page-aquarium.js: the tank's launcher and its fish pictures). Loaded once by
// renderer/addons.js when snapshot.addons lists "missive"; an add-on that is off loads none of it.

(function () {
  const base = (location.protocol === "file:" ? "../addons/" : "/addons/") + "missive/";
  // In the order the page loaded them before the move: the rules before the scripts that may read them.
  const SCRIPTS = ["lib-onscreen.js", "page-sidebar.js", "page-aquarium.js"];
  let snap = null, loaded = false;

  (function next(i) {
    if (i >= SCRIPTS.length) { loaded = true; if (snap) render(); return; } // the Inbox entry may now step aside
    const el = document.createElement("script");
    el.src = base + SCRIPTS[i];
    el.onload = () => next(i + 1);
    el.onerror = () => console.error("missive: could not load " + SCRIPTS[i]);
    document.head.appendChild(el);
  })(0);

  window.crAddonReady = window.crAddonReady || {};
  window.crAddonReady["missive"] = (s) => { snap = s; if (loaded) render(); };
})();
