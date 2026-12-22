"use strict";
// Lock-screen alerts' delivery (SPEC "Phone · Lock-screen alerts"): standard Web Push (the `web-push` package,
// VAPID) to the home-screen app's service worker (src/phone/sw.js). iOS 16.4+ delivers it through Apple's push
// service, the only outside service this touches, and only with the alert's few words, encrypted end to end.
// - VAPID keys: made once, kept in the app's data dir (push-vapid.json, 0600), never in the repo or a log.
// - Subscriptions: the signed-in phone's (push-subs.json, 0600), at most MAX_SUBS; an endpoint must be https on a
//   known push service host. Dropped when Apple answers 404 or 410, on sign-out (every session), on Forget phones.
// - A direct Mac (SPEC "One phone, every Mac directly" › "Each Mac sends its own alerts"): the phone's one subscription
//   was made with its HOME Mac's key, so a subscription saved here with `home` is signed with that Mac's pair, fetched
//   once over the link (homes.fetchKey) and kept in push-vapid-homes.json (0600) by host. Never sent to a page.
// - The neutral page (config phonePages, pages.js): the app makes ONE subscription with a key pair of its own and hands
//   the pair to each Mac it pairs with, so any paired Mac alerts with the others off. Kept with that subscription
//   (`key`, in push-subs.json, 0600), used to sign its alerts only. The worst a stolen pair does: send him notifications.
// - Every payload carries `mac` (this Mac's host), and its tag (so the push topic) starts with the host's first label:
//   one agent key on two Macs never replaces the other's alert.
// Nothing here logs an endpoint, a key or a payload.

const fs = require("fs");
const path = require("path");

const MAX_SUBS = 5;
const PUSH_HOSTS = [/(^|\.)push\.apple\.com$/, /^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];
const TTL_S = 60 * 60;

const pairOf = (v) => (v && typeof v === "object" && typeof v.publicKey === "string" && /^[A-Za-z0-9_-]{40,200}$/.test(v.publicKey)
  && typeof v.privateKey === "string" && /^[A-Za-z0-9_-]{20,200}$/.test(v.privateKey) ? { publicKey: v.publicKey, privateKey: v.privateKey } : null);
const HOST_RE = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } }
function writeSecret(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
}

// A subscription as the browser's PushSubscription.toJSON() gives it, checked; or null.
function cleanSub(s) {
  if (!s || typeof s !== "object" || typeof s.endpoint !== "string" || s.endpoint.length > 2048) return null;
  let u;
  try { u = new URL(s.endpoint); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || u.port || !PUSH_HOSTS.some((re) => re.test(u.hostname))) return null;
  const k = s.keys || {};
  const b64u = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{8,200}={0,2}$/.test(v);
  if (!b64u(k.p256dh) || !b64u(k.auth)) return null;
  return { endpoint: s.endpoint, keys: { p256dh: k.p256dh, auth: k.auth } };
}

// deps: { dir (the app's data dir), webpush? (the module; tests pass a stub), log?, now?,
//         homes? { trusted(host) → may that Mac be a phone's home (a linked Mac of this tailnet, read live),
//           fetchKey(host) → Promise<{ publicKey, privateKey } | null> (the link's alertKey) }; none: no home is taken }
// subject: the VAPID contact, the phone page's own origin (https://<config phoneHost>); required.
function createPush({ dir, subject, webpush, homes = null, log = (m) => console.log("alerts: " + m), now = Date.now }) {
  const wp = webpush || require("web-push");
  const keyFile = path.join(dir, "push-vapid.json"), subFile = path.join(dir, "push-subs.json"), homeFile = path.join(dir, "push-vapid-homes.json");
  let vapid = null;
  let me = "";
  try { me = new URL(subject).hostname.toLowerCase(); } catch { me = ""; }
  const label = me.split(".")[0] || "";

  // A home Mac's pair: kept, else fetched once over the link and kept. → pair or null.
  const savedHomes = () => { const o = readJson(homeFile); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; };
  async function homeKey(home) {
    const kept = pairOf(savedHomes()[home]);
    if (kept) return kept;
    if (!homes || typeof homes.fetchKey !== "function") return null;
    let got = null;
    try { got = pairOf(await homes.fetchKey(home)); } catch { got = null; }
    if (!got) return null;
    writeSecret(homeFile, { ...savedHomes(), [home]: got });
    log("kept a home Mac's alert key");
    return got;
  }

  function keys() {
    if (vapid) return vapid;
    const saved = readJson(keyFile);
    if (saved && typeof saved.publicKey === "string" && typeof saved.privateKey === "string") vapid = saved;
    else { vapid = wp.generateVAPIDKeys(); writeSecret(keyFile, vapid); log("made the alert keys"); }
    return vapid;
  }

  const subs = () => { const l = readJson(subFile); return Array.isArray(l) ? l.filter(cleanSub)
    .map((x) => (typeof x.home === "string" && HOST_RE.test(x.home) ? x : (({ home, ...rest }) => rest)(x)))
    .map((x) => (x.key === undefined || pairOf(x.key) ? x : (({ key, ...rest }) => rest)(x))) : []; };
  const saveSubs = (list) => writeSecret(subFile, list);

  // cred: the passkey of the phone that asked (door.js), so removing that one phone drops its alerts.
  // home: the host of the Mac whose key made this subscription (a direct Mac's phone), or none (this Mac's own).
  function save(s, cred, home, key = null) {
    const list = [{ ...s, addedAt: now(), ...(typeof cred === "string" && cred ? { cred } : {}), ...(home ? { home } : {}), ...(key ? { key } : {}) }, ...subs().filter((x) => x.endpoint !== s.endpoint)].slice(0, MAX_SUBS);
    saveSubs(list);
    return { ok: true, count: list.length };
  }
  // key: the neutral page's own pair (door.js passes it only with phonePages on); given, it signs this subscription's alerts.
  function subscribe(raw, cred = null, home = null, key = null) {
    const s = cleanSub(raw);
    if (!s) return { ok: false, error: "That alert subscription was not accepted." };
    if (key !== null && key !== undefined) { const k = pairOf(key); return k ? save(s, cred, "", k) : { ok: false, error: "That alert key was not accepted." }; }
    const h = typeof home === "string" ? home.toLowerCase() : "";
    if (!h || h === me) return save(s, cred, "");
    if (!HOST_RE.test(h) || !homes || typeof homes.trusted !== "function" || !homes.trusted(h)) return { ok: false, error: "This Mac isn't linked to the phone's home Mac." };
    return homeKey(h).then((k) => (k ? save(s, cred, h) : { ok: false, error: "This Mac couldn't get the alert key from the phone's home Mac. Update Control Room on both." }));
  }
  function unsubscribe(endpoint) {
    const list = subs(), next = list.filter((x) => x.endpoint !== endpoint);
    if (next.length !== list.length) saveSubs(next);
    return { ok: true, count: next.length };
  }
  // One phone was removed: its subscriptions go, and any with no owner written down (made before owners were kept),
  // since one of those may be its own.
  function dropFor(cred) {
    const list = subs(), next = list.filter((x) => typeof x.cred === "string" && x.cred !== cred);
    if (next.length !== list.length) { saveSubs(next); log("alert subscriptions dropped for a removed phone"); }
  }
  function clear() { if (subs().length) { saveSubs([]); log("alert subscriptions dropped"); } }

  // payload: { title, body, tag, open }. Resolves to { sent, dropped }; never throws.
  async function send(payload) {
    const list = subs();
    if (!list.length) return { sent: 0, dropped: 0 };
    const tag = (label ? label + "-" : "") + String((payload && payload.tag) || "cr");
    const body = JSON.stringify({ ...payload, tag, ...(me ? { mac: me } : {}) });
    let sent = 0;
    const gone = new Set();
    await Promise.all(list.map(async (s) => {
      try {
        const k = s.key ? pairOf(s.key) : s.home ? await homeKey(s.home) : keys();
        if (!k) { log("an alert was not sent (no key from the phone's home Mac)"); return; }
        await wp.sendNotification({ endpoint: s.endpoint, keys: s.keys }, body,
          { vapidDetails: { subject, publicKey: k.publicKey, privateKey: k.privateKey }, TTL: TTL_S, urgency: "high", topic: topicOf(tag) });
        sent++;
      } catch (e) {
        const code = e && e.statusCode;
        if (code === 404 || code === 410) gone.add(s.endpoint);
        log(`an alert was not delivered (${code || (e && e.name) || "error"})`);
      }
    }));
    if (gone.size) saveSubs(subs().filter((x) => !gone.has(x.endpoint)));
    return { sent, dropped: gone.size };
  }

  // pair(): this Mac's own VAPID pair, for main only (the link's alertKey to a linked Mac); never to a page.
  return { publicKey: () => keys().publicKey, pair: () => ({ ...keys() }), subscribe, unsubscribe, clear, dropFor, send, count: () => subs().length,
    has: (endpoint) => subs().some((x) => x.endpoint === endpoint) };
}

// A push "topic" replaces an undelivered alert with the same one (Apple and others honour it): letters and digits only.
const topicOf = (tag) => String(tag || "cr").replace(/[^A-Za-z0-9]/g, "").slice(0, 32) || "cr";

module.exports = { createPush, cleanSub };
