"use strict";
// The email draft card's page half (both doors). No add-on of its own: no manifest, in no config list. Whoever draws cards
// asks for it by renderer/addons.js addonWhen("maildraft"): the desk add-on for this Mac's chats, the link add-on for a
// linked Mac's. Loaded once, whoever asks first (page-emaildraft.js cannot run twice on a page).

(function () {
  const base = (location.protocol === "file:" ? "../addons/" : "/addons/") + "maildraft/";
  // Its place in the cascade: before account.css, so phone.css and the later core sheets still win where they did.
  const before = document.querySelector('link[rel="stylesheet"][href$="account.css"]');
  const css = document.createElement("link");
  css.rel = "stylesheet"; css.href = base + "emaildraft.css";
  if (before) before.before(css); else document.head.appendChild(css);
  const SCRIPTS = ["lib-draftcard.js", "page-emaildraft.js"];
  (function next(i) {
    if (i >= SCRIPTS.length) {
      addonIsIn("maildraft");
      // A chat already drawn showed the marker as text: drawn again, now with its card.
      for (const k of panes) renderLog(k, { quiet: true });
      return;
    }
    const el = document.createElement("script");
    el.src = base + SCRIPTS[i];
    el.onload = () => next(i + 1);
    el.onerror = () => console.error("maildraft: could not load " + SCRIPTS[i]);
    document.head.appendChild(el);
  })(0);
})();
