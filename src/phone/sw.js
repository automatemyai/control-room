"use strict";
// The phone's service worker, served at /sw.js for scope "/" (SPEC "Phone · Lock-screen alerts" and "When the Mac goes
// away"). Two jobs:
// 1. Alerts: shows an alert the Mac pushed and opens the page on a tap. An alert carries a title, a short body and where
//    a tap goes ("chat:<key>" or "flush"), never message text and never a button that approves or sends anything.
// 2. The offline screen: an app-shell cache of the offline screen's own static files only (SHELL: html, css, js, the
//    theme colors, icons; all of them public files the server hands out without a session, none holding data),
//    versioned by VERSION (the server stamps it from the build and the files' bytes). Nothing else is ever cached: no
//    API answer, no page of the app, no transcript. A page load ("/") always goes to the Mac first; only when the Mac
//    can't be reached (the fetch fails or times out, or Tailscale answers 502/503/504 because Control Room isn't
//    listening) does the cached offline screen answer, and it re-checks the Mac and reloads; the real page and the
//    sign-in check then come from the Mac as before.
// 3. Direct mode only (SPEC "One phone, every Mac directly"; the server stamps DIRECT true where config phoneDirect is
//    on, else false and nothing below changes): the app page itself is kept whole, so it opens with this Mac off and
//    can show the user's other Macs. Every same-origin GET outside /api/, /auth/ and /link/ goes to the Mac first and
//    a 200 is stored; the app page is stored too, told from the sign-in page by the server's `X-CR-Page: app` header.
//    The Mac can't be reached: the stored copy answers; no stored app page: the offline screen. Never stored: any /api
//    answer (so no file in chat and no screenshot), the sign-in page, anything with a query.

const VERSION = "__CR_SHELL_VERSION__";
const DIRECT = "__CR_DIRECT__" === true;      // the server writes true or false here; unstamped (a test) → off
const APP_FILES_STAMP = "__CR_APP_FILES__";   // the server writes the app page's own file list here (direct mode)
const APP_FILES = Array.isArray(APP_FILES_STAMP) ? APP_FILES_STAMP : [];
const APP_PAGE = "/";                          // the stored app page's key
const PREFIX = "cr-shell-";
const OFFLINE = "/phone/offline.html";
const THEMES = ["studio", "slate", "graphite", "sand", "forest", "arctic", "dusk", "rose", "midnight", "aquarium"];
const SHELL = [OFFLINE, "/phone/offline.css", "/phone/offline.js", "/lib/central.js", "/lib/conn.js", "/themes/themes.css",
  ...THEMES.map((t) => `/themes/${t}/tokens.css`), "/phone/manifest.webmanifest", "/phone/icon-180.png", "/phone/icon-512.png"];
const NAV_TIMEOUT_MS = 5000;
const GATEWAY = new Set([502, 503, 504]);
const OPEN = /^(flush|inbox|chat:[A-Za-z]{1,20})$/;

// What the worker does with a request: "page" (a navigation to the app: the Mac first, the offline screen if it
// can't be reached), "shell" (one of SHELL: the Mac first, the cached copy if it can't be reached), or "pass" (left
// alone: the browser fetches it as if there were no worker; every /api and /auth call, the event stream, the rest).
// Direct mode adds "file": any other same-origin static GET (the Mac first, a 200 stored, the stored copy if it
// can't be reached). Never a navigation, a query, the page's own address, the worker, or another door's path (/api/, /auth/, /link/, an add-on's own door).
const STATIC_FILE = /^\/((phone|lib|addons|themes|vendor)\/)?[A-Za-z0-9._/-]+\.(js|css|png|svg|json|webmanifest)$/;
const OTHER_DOORS = /^\/(api|auth|link)\//;
// A file the phone door itself serves: a root file, or one under phone, lib, addons, themes or vendor. Any other
// first folder is another door's and is left alone.
function isStatic(p) {
  if (p === "/sw.js" || OTHER_DOORS.test(p) || p.includes("..") || !STATIC_FILE.test(p)) return false;
  const parts = p.split("/");
  return parts.length === 2 || ["phone", "lib", "addons", "themes", "vendor"].includes(parts[1]);
}
function route(method, url, mode, origin, direct = false) {
  let u;
  try { u = new URL(url); } catch { return "pass"; }
  if (method !== "GET" || u.origin !== origin) return "pass";
  if (mode === "navigate" && u.pathname === "/") return "page";
  if (SHELL.includes(u.pathname) && !u.search) return "shell";
  if (direct && mode !== "navigate" && !u.search && isStatic(u.pathname)) return "file";
  return "pass";
}

// deps: { fetch, caches, origin, online() (navigator.onLine), timeoutMs, setTimeout, clearTimeout }
//         direct (direct mode; the worker passes the server's stamp), appFiles (the app page's own file list) }
function createShell({ fetch, caches, origin, online = () => true, timeoutMs = NAV_TIMEOUT_MS, setTimeout: st = setTimeout, clearTimeout: ct = clearTimeout, direct = false, appFiles = [] }) {
  const name = PREFIX + VERSION;
  const isApp = (r) => !!r && r.status === 200 && !!r.headers && r.headers.get("X-CR-Page") === "app";
  // Stored under its path; a failed store (quota, a closed cache) never breaks the answer.
  const keep = async (path, r) => { try { const c = await caches.open(name); await c.put(new Request(new URL(path, origin)), r.clone()); } catch { /* not kept */ } };
  const fromCache = async (path) => { const c = await caches.open(name); return c.match(path); };
  // The Mac's answer, or null when it can't be reached (no network, a timeout, Tailscale's gateway answer).
  async function tryMac(request, timeout) {
    if (!online()) return null;
    let timer = null;
    try {
      const r = await Promise.race([fetch(request), new Promise((resolve) => { timer = st(() => resolve(null), timeout); })]);
      if (!r || GATEWAY.has(r.status)) return null;
      return r;
    } catch { return null; } finally { if (timer) ct(timer); }
  }
  return {
    name,
    // Install: the shell's files, fetched fresh from the Mac (all public: no session involved).
    async install() {
      const c = await caches.open(name);
      await c.addAll(SHELL.map((p) => new Request(new URL(p, origin), { cache: "reload", credentials: "same-origin" })));
    },
    // Activate: every older shell dropped.
    async activate() {
      for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== name) await caches.delete(k);
    },
    // → a Response, or undefined to leave the request to the browser.
    async handle(request) {
      const kind = route(request.method, request.url, request.mode, origin, direct);
      if (kind === "pass") return undefined;
      if (kind === "page") {
        const r = await tryMac(request, timeoutMs);
        if (r && direct && isApp(r)) await keep(APP_PAGE, r); // direct mode: the app page is kept; the sign-in page never
        if (r) return r; // the app page or the sign-in page, exactly as the Mac served it; stored only as above
        return (direct && (await fromCache(APP_PAGE))) || (await fromCache(OFFLINE)) || Response.error();
      }
      if (kind === "file") {
        const path = new URL(request.url).pathname;
        const r = await tryMac(request, timeoutMs);
        if (r && r.status === 200) await keep(path, r);
        return r || (await fromCache(path)) || Response.error();
      }
      const r = await tryMac(request, timeoutMs);
      if (r && r.ok) return r;
      return (await fromCache(new URL(request.url).pathname)) || r || Response.error();
    },
    async ensure() { if (!(await caches.has(name))) await this.install(); },
    // Direct mode, asked once by the signed-in page: the app page and its own file list, fetched with the session
    // (install can run before a sign-in). Each one alone: a file that fails leaves the rest kept.
    async ensureApp() {
      if (!direct) return;
      const get = async (p) => { try { return await fetch(new Request(new URL(p, origin), { cache: "reload", credentials: "same-origin" })); } catch { return null; } };
      const page = await get(APP_PAGE);
      if (isApp(page)) await keep(APP_PAGE, page);
      for (const p of appFiles) { const r = await get(p); if (r && r.status === 200) await keep(p, r); }
    },
    // This phone was forgotten on the Mac: the shell goes too.
    async clear() { for (const k of await caches.keys()) if (k.startsWith(PREFIX)) await caches.delete(k); },
  };
}

if (typeof self !== "undefined" && typeof self.addEventListener === "function" && typeof module === "undefined") {
  const shell = createShell({ fetch: (r) => self.fetch(r), caches: self.caches, origin: self.location.origin, online: () => self.navigator.onLine !== false, direct: DIRECT, appFiles: APP_FILES });

  self.addEventListener("install", (e) => { e.waitUntil(shell.install().catch(() => {}).then(() => self.skipWaiting())); });
  self.addEventListener("activate", (e) => e.waitUntil(shell.activate().catch(() => {}).then(() => self.clients.claim())));
  self.addEventListener("fetch", (e) => {
    if (route(e.request.method, e.request.url, e.request.mode, self.location.origin, DIRECT) === "pass") return;
    e.respondWith(shell.handle(e.request).then((r) => r || self.fetch(e.request)));
  });
  self.addEventListener("message", (e) => {
    const t = e.data && e.data.type;
    if (t === "cr-clear-shell") e.waitUntil(shell.clear());
    if (t === "cr-ensure-shell") e.waitUntil(shell.ensure().catch(() => {})); // signed in again after a clear
    if (t === "cr-ensure-app") e.waitUntil(shell.ensureApp().catch(() => {})); // direct mode: the signed-in page asks once
  });

  self.addEventListener("push", (e) => {
    let p = {};
    try { p = e.data ? e.data.json() : {}; } catch { p = {}; }
    const title = String(p.title || "Control Room").slice(0, 80);
    const open = OPEN.test(String(p.open || "")) ? p.open : "";
    // The Mac that sent it (push.js `mac`): a tap opens that Mac (SPEC "Each Mac sends its own alerts").
    const mac = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(String(p.mac || "")) ? p.mac : "";
    e.waitUntil(self.registration.showNotification(title, {
      body: String(p.body || "").slice(0, 120), tag: String(p.tag || "cr").slice(0, 64), data: { open, mac },
      icon: "/phone/icon-180.png", badge: "/phone/icon-180.png",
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
      await self.clients.openWindow(open ? "/?open=" + encodeURIComponent(open) + (mac ? "&mac=" + encodeURIComponent(mac) : "") : "/");
    })());
  });
}

if (typeof module !== "undefined" && module.exports) module.exports = { route, isStatic, createShell, SHELL, OFFLINE, PREFIX, VERSION, GATEWAY, THEMES, DIRECT, APP_PAGE };
