"use strict";
// Main's side of deep links (SPEC "Deep links"): controlroom://<target> from macOS (open-url) or a second launch's argv
// (second-instance). Each link brings the window forward; a valid one is handed to the page as a parsed target only
// ({ kind, id | key }, never the URL), and the page navigates (lib/deeplink.js apply). An unknown link only brings the
// window forward. A link that lands before the page is loaded waits for it (the newest one wins).
// 🚨 Navigation only: this module can show the window and hand over a target. It holds no send, answer, run or switch.
// Never logged: a link is the user's click in the mail app, and a thread id says which email the user is reading.

const DL = require("../lib/deeplink");

// deps: { keys (the roster's agent keys), show() (bring the window forward, making it if needed), deliver(link),
//         actions? (the add-ons' action link names: lib/deeplink.js fromUrl) }
function createDeepLinks({ keys, show, deliver, actions = [] }) {
  let pending = null;
  let ready = false;
  function handle(url) {
    const link = DL.fromUrl(url, keys, actions);
    try { show(); } catch { /* the window is going away */ }
    if (!link) return null;
    if (ready) deliver(link); else pending = link;
    return link;
  }
  return {
    handle,
    // A second launch (non-macOS, or `open -n`): its controlroom:// argument, if any; the window comes forward either way.
    fromArgv(argv) {
      const u = DL.urlInArgv(argv);
      if (u) return handle(u);
      try { show(); } catch { /* the window is going away */ }
      return null;
    },
    // The page has loaded (did-finish-load): a waiting link goes now. notReady: the window closed or reloads.
    ready() { ready = true; if (pending) { const l = pending; pending = null; deliver(l); } },
    notReady() { ready = false; },
  };
}

// The built app only (a bundle's Resources/app): a dev run (`electron .`) or the dev snapshot never registers the
// scheme (it would point controlroom:// at the bare Electron binary) and never takes the single-instance lock.
function isBuiltApp(file = __filename) {
  return /\.app\/Contents\/Resources\/app\//.test(String(file));
}

module.exports = { createDeepLinks, isBuiltApp };
