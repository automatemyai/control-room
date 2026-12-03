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

const VERSION = "__CR_SHELL_VERSION__";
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
function route(method, url, mode, origin) {
  let u;
  try { u = new URL(url); } catch { return "pass"; }
  if (method !== "GET" || u.origin !== origin) return "pass";
  if (mode === "navigate" && u.pathname === "/") return "page";
  if (SHELL.includes(u.pathname) && !u.search) return "shell";
  return "pass";
}

// deps: { fetch, caches, origin, online() (navigator.onLine), timeoutMs, setTimeout, clearTimeout }
function createShell({ fetch, caches, origin, online = () => true, timeoutMs = NAV_TIMEOUT_MS, setTimeout: st = setTimeout, clearTimeout: ct = clearTimeout }) {
  const name = PREFIX + VERSION;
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
      const kind = route(request.method, request.url, request.mode, origin);
      if (kind === "pass") return undefined;
      if (kind === "page") {
        const r = await tryMac(request, timeoutMs);
        if (r) return r; // the app page or the sign-in page, exactly as the Mac served it; never stored
        return (await fromCache(OFFLINE)) || Response.error();
      }
      const r = await tryMac(request, timeoutMs);
      if (r && r.ok) return r;
      return (await fromCache(new URL(request.url).pathname)) || r || Response.error();
    },
    async ensure() { if (!(await caches.has(name))) await this.install(); },
    // This phone was forgotten on the Mac: the shell goes too.
    async clear() { for (const k of await caches.keys()) if (k.startsWith(PREFIX)) await caches.delete(k); },
  };
}

if (typeof self !== "undefined" && typeof self.addEventListener === "function" && typeof module === "undefined") {
  const shell = createShell({ fetch: (r) => self.fetch(r), caches: self.caches, origin: self.location.origin, online: () => self.navigator.onLine !== false });

  self.addEventListener("install", (e) => { e.waitUntil(shell.install().catch(() => {}).then(() => self.skipWaiting())); });
  self.addEventListener("activate", (e) => e.waitUntil(shell.activate().catch(() => {}).then(() => self.clients.claim())));
  self.addEventListener("fetch", (e) => {
    if (route(e.request.method, e.request.url, e.request.mode, self.location.origin) === "pass") return;
    e.respondWith(shell.handle(e.request).then((r) => r || self.fetch(e.request)));
  });
  self.addEventListener("message", (e) => {
    const t = e.data && e.data.type;
    if (t === "cr-clear-shell") e.waitUntil(shell.clear());
    if (t === "cr-ensure-shell") e.waitUntil(shell.ensure().catch(() => {})); // signed in again after a clear
  });

  self.addEventListener("push", (e) => {
    let p = {};
    try { p = e.data ? e.data.json() : {}; } catch { p = {}; }
    const title = String(p.title || "Control Room").slice(0, 80);
    const open = OPEN.test(String(p.open || "")) ? p.open : "";
    e.waitUntil(self.registration.showNotification(title, {
      body: String(p.body || "").slice(0, 120), tag: String(p.tag || "cr").slice(0, 64), data: { open },
      icon: "/phone/icon-180.png", badge: "/phone/icon-180.png",
    }));
  });

  self.addEventListener("notificationclick", (e) => {
    e.notification.close();
    const open = (e.notification.data && e.notification.data.open) || "";
    e.waitUntil((async () => {
      const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const c = list[0];
      if (c) {
        try { await c.focus(); } catch { /* iOS may refuse; the message still lands */ }
        c.postMessage({ type: "cr-open", open });
        return;
      }
      await self.clients.openWindow(open ? "/?open=" + encodeURIComponent(open) : "/");
    })());
  });
}

if (typeof module !== "undefined" && module.exports) module.exports = { route, createShell, SHELL, OFFLINE, PREFIX, VERSION, GATEWAY, THEMES };
