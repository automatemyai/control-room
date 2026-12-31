"use strict";
// The neutral page's own service worker (SPEC "Phone pairing redesign", step 3), built to app/sw.js by
// scripts/build-pages-app.mjs for scope "./". Not the Mac's sw.js: this page has no home Mac, so there is no Mac to
// try first and no offline screen. Two jobs:
// 1. The app's files: install keeps every file the build listed (APP_FILES, relative to the scope) under VERSION, a hash
//    of every built file, and drops any older copy; a GET for one of them answers from that copy, else the network.
//    Nothing else is ever stored: never a cross-origin request (every Mac's API is one), never anything with a query.
// 2. Alerts from every paired Mac: the same handlers as the Mac's worker; a tap opens the page at "?open=…&mac=…".

const VERSION = "fa2db33f4c2807b6";
const FILES_STAMP = ["./","phone/manifest.webmanifest","phone/icon-180.png","themes/themes.css","styles.css","bcast.css","themer.css","panels.css","account.css","files.css","browserview.css","updating.css","notes.css","shots.css","phone/phone.css","phone/extras.css","lib/conn.js","lib/phonemacs.js","phone/sse.js","phone/shim.js","lib/central.js","lib/state.js","lib/buttontag.js","lib/fold.js","lib/lastask.js","lib/broadcast.js","lib/turns.js","lib/ringnotes.js","lib/held.js","lib/askfreeze.js","lib/usage.js","lib/acctview.js","lib/ui.js","lib/slash.js","lib/shellcmd.js","lib/runcard.js","lib/codevalue.js","lib/codecopy.js","lib/connectors.js","lib/chatfiles.js","lib/pagenotes.js","lib/imgzoom.js","vendor/marked.umd.js","vendor/purify.min.js","util.js","lib/themes.js","lib/aquarium.js","lib/aquariumwater.js","lib/aquariumweather.js","themes/aquarium/draw.js","themes/aquarium/sprites.js","themer.js","lib/settingsmenu.js","lib/quiet.js","lib/whatsnew.js","lib/appicons.js","settings-menu.js","md.js","motion.js","flushview.js","inboxshim.js","chat.js","lib/pasteimg.js","compose.js","sendpop.js","lib/dictate.js","dictate.js","lib/quote.js","quoteask.js","picker.js","compact.js","rowtray.js","run.js","runpanel.js","card.js","connectors.js","agentstart.js","bgtrow.js","bcast.js","bcast-replies.js","pairing.js","search.js","today.js","lib/viewcarry.js","lib/updateplan.js","updcarry.js","update.js","lib/selfcheckview.js","selfcheck.js","lib/bvlayout.js","lib/activity.js","browserview.js","addons.js","account.js","devsrv.js","lib/deeplink.js","files.js","pagenotes.js","lib/notes.js","notes.js","lib/shots.js","lib/sizes.js","shots.js","app.js","links.js","vendor/simplewebauthn-browser.umd.min.js","phone/resign.js","vendor/jsQR.js","phone/pair.js","phone/drafts.js","phone/paging.js","phone/presence.js","phone/swipe.js","phone/alerts.js","phone/space.js","phone/viewport.js","phone/swipeback.js","phone/reconnect.js","phone/macs.js","phone/flip.js","phone/phone.js","phone/icon-512.png","addons/flush/renderer.js","addons/flush/flush.css","addons/flush/phonelanes.js","addons/link/renderer.js","addons/link/link.css","addons/link/lib-devices.js","addons/linkrouter/renderer.js","addons/maildraft/renderer.js","addons/maildraft/emaildraft.css","addons/maildraft/lib-draftcard.js","addons/maildraft/page-emaildraft.js","addons/messages/renderer.js","addons/missive/renderer.js","addons/missive/lib-onscreen.js","addons/missive/page-sidebar.js","addons/missive/page-aquarium.js","addons/missive-inbox/renderer.js","addons/missive-inbox/inbox.css","addons/missive-inbox/page-inbox.js","addons/robots/renderer.js","addons/workflows/renderer.js","addons/workflows/workflows.css","themes/aquarium/board.js","themes/aquarium/events.js","themes/aquarium/gags.js","themes/aquarium/limit.js","themes/aquarium/scene.js","themes/aquarium/theme.css","themes/aquarium/tokens.css","themes/aquarium/water.js","themes/arctic/tokens.css","themes/dusk/tokens.css","themes/forest/tokens.css","themes/graphite/tokens.css","themes/midnight/tokens.css","themes/rose/tokens.css","themes/sand/tokens.css","themes/slate/tokens.css","themes/studio/tokens.css","phone/icon-180-505939d2.png","phone/icon-512-9515f25f.png"];
const APP_FILES = Array.isArray(FILES_STAMP) ? FILES_STAMP : [];
const PREFIX = "cr-pages-";
const OPEN = /^(flush|inbox|chat:[A-Za-z]{1,20})$/;
const MAC = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

// The scope-relative key a same-origin GET is stored under, or null when it is not one of the app's files.
// scope: the worker's scope URL ("https://…/control-room/app/"); "" and "index.html" are the page itself ("./").
function keyOf(url, scope) {
  let u, s;
  try { u = new URL(url); s = new URL(scope); } catch { return null; }
  if (u.origin !== s.origin || u.search || !u.pathname.startsWith(s.pathname)) return null;
  const rel = u.pathname.slice(s.pathname.length);
  const key = rel === "" || rel === "index.html" ? "./" : rel;
  return APP_FILES.includes(key) ? key : null;
}

// Where a tapped alert opens, relative to the scope.
function openUrl(open, mac) {
  if (!OPEN.test(String(open || ""))) return "./";
  return "./?open=" + encodeURIComponent(open) + (MAC.test(String(mac || "")) ? "&mac=" + encodeURIComponent(mac) : "");
}

if (typeof self !== "undefined" && typeof self.addEventListener === "function" && typeof module === "undefined") {
  const name = PREFIX + VERSION;
  self.addEventListener("install", (e) => {
    e.waitUntil((async () => {
      const c = await caches.open(name);
      await c.addAll(APP_FILES.map((f) => new Request(f, { cache: "reload" })));
      await self.skipWaiting();
    })());
  });
  self.addEventListener("activate", (e) => {
    e.waitUntil((async () => {
      for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== name) await caches.delete(k);
      await self.clients.claim();
    })());
  });
  self.addEventListener("fetch", (e) => {
    if (e.request.method !== "GET") return;
    const key = keyOf(e.request.url, self.registration.scope);
    if (!key) return; // the network as usual: every Mac's API, anything not built
    e.respondWith((async () => {
      const hit = await caches.open(name).then((c) => c.match(key)).catch(() => null);
      return hit || fetch(e.request);
    })());
  });

  self.addEventListener("push", (e) => {
    let p = {};
    try { p = e.data ? e.data.json() : {}; } catch { p = {}; }
    const title = String(p.title || "Switchboard").slice(0, 80);
    const open = OPEN.test(String(p.open || "")) ? p.open : "";
    const mac = MAC.test(String(p.mac || "")) ? p.mac : ""; // the Mac that sent it: a tap opens that Mac
    e.waitUntil(self.registration.showNotification(title, {
      body: String(p.body || "").slice(0, 120), tag: String(p.tag || "cr").slice(0, 64), data: { open, mac },
      icon: "phone/icon-180.png", badge: "phone/icon-180.png",
    }));
  });

  self.addEventListener("notificationclick", (e) => {
    e.notification.close();
    const open = (e.notification.data && e.notification.data.open) || "";
    const mac = (e.notification.data && e.notification.data.mac) || "";
    e.waitUntil((async () => {
      const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const c = list[0];
      if (c) {
        try { await c.focus(); } catch { /* iOS may refuse; the message still lands */ }
        c.postMessage({ type: "cr-open", open, mac });
        return;
      }
      await self.clients.openWindow(openUrl(open, mac));
    })());
  });
}

if (typeof module !== "undefined" && module.exports) module.exports = { keyOf, openUrl, VERSION, APP_FILES, PREFIX };
