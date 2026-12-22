"use strict";
// The neutral page's own service worker (SPEC "Phone pairing redesign", step 3), built to app/sw.js by
// scripts/build-pages-app.mjs for scope "./". Not the Mac's sw.js: this page has no home Mac, so there is no Mac to
// try first and no offline screen. Two jobs:
// 1. The app's files: install keeps every file the build listed (APP_FILES, relative to the scope) under VERSION, a hash
//    of every built file, and drops any older copy; a GET for one of them answers from that copy, else the network.
//    Nothing else is ever stored: never a cross-origin request (every Mac's API is one), never anything with a query.
// 2. Alerts from every paired Mac: the same handlers as the Mac's worker; a tap opens the page at "?open=…&mac=…".

const VERSION = "__CR_PAGES_VERSION__";
const FILES_STAMP = "__CR_APP_FILES__";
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
    const title = String(p.title || "Control Room").slice(0, 80);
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
