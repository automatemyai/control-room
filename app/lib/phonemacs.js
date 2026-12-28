"use strict";
// One phone app, every Mac directly (SPEC "One phone, every Mac directly: the design", build-order step 3): the pure
// rules of the phone's own list of Macs. A plain script in the phone page (globalThis.CRPhoneMacs), required by the
// tests. Words: the HOME Mac served this page; a DIRECT Mac is another Mac this phone paired with itself. The phone
// keeps only names and addresses, never a secret:
//   cr.phone.macs   [{ name, host }]: the direct Macs
//   cr.phone.mac    the host in view ("" or missing = the home Mac)
//   cr.phone.home   the home Mac's name, as its own snapshot last said it
//   cr.phone.old    { host: its phone API id }: a direct Mac that answered with another id than this page's
//   cr.phone.scope  / cr.phone.scope.<host>: which passkey kind signed in there ("tailnet" | "host")
// 🚨 A host from storage is only ever used when it is a Mac of the home Mac's own tailnet (the server trusts no other,
// and the page's CSP lets no other through).

{
const HOST_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} .'-]{0,39}$/u;
const K = { macs: "cr.phone.macs", mac: "cr.phone.mac", home: "cr.phone.home", old: "cr.phone.old", scope: "cr.phone.scope", tailnet: "cr.phone.tailnet" };

// As main/phone/direct.js: the host minus its first label, for a host of four or more labels ending ".ts.net".
function tailnetOf(host) {
  const h = typeof host === "string" ? host.toLowerCase() : "";
  if (!HOST_RE.test(h) || !h.endsWith(".ts.net")) return "";
  const labels = h.split(".");
  return labels.length >= 4 ? labels.slice(1).join(".") : "";
}
// May this page call `host` directly? Another Mac of the home Mac's tailnet, never the home Mac itself.
function allowed(host, homeHost) {
  const t = tailnetOf(homeHost);
  return !!t && typeof host === "string" && host !== homeHost && tailnetOf(host) === t;
}

// PAGES mode (the neutral page, SPEC "Phone pairing redesign"): no home Mac. The tailnet of the first Mac paired is
// kept (cr.phone.tailnet); every later Mac must be of that same tailnet. Each Mac's sign-in token is kept under its
// own key, never in the list.
function pagesAllowed(host, tailnet) {
  return typeof tailnet === "string" && !!tailnet && tailnetOf(host) === tailnet.toLowerCase();
}
const tokenKey = (host) => "cr.phone.token." + String(host || "").toLowerCase();
const TOKEN_RE = /^[0-9a-f]{64}$/;
// A pairing QR's fragment ("#pair=<base64url JSON {h, c}>", main/phone/pages.js pairUrl) → { host, code } | null.
// The host must be a Mac's phone address (4+ labels, .ts.net); the code as auth.js openPairing makes it.
const CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4,16}$/;
function parsePair(hash) {
  const m = /(?:^|[#&])pair=([A-Za-z0-9_-]{8,400})(?:&|$)/.exec(String(hash || ""));
  if (!m) return null;
  let o = null;
  try {
    const b64 = m[1].replace(/-/g, "+").replace(/_/g, "/");
    const text = typeof atob === "function" ? decodeURIComponent(escape(atob(b64))) : Buffer.from(m[1], "base64url").toString("utf8");
    o = JSON.parse(text);
  } catch { return null; }
  const host = o && typeof o.h === "string" ? o.h.toLowerCase() : "", code = o && typeof o.c === "string" ? o.c.toUpperCase() : "";
  return tailnetOf(host) && CODE_RE.test(code) ? { host, code } : null;
}

// The stored list, cleaned: each Mac once, each allowed, each with a name.
// ok: who may be listed (default: allowed(host, homeHost)); pages mode passes its own.
function parseMacs(text, homeHost, ok = (h) => allowed(h, homeHost)) {
  let list;
  try { list = JSON.parse(text || "[]"); } catch { list = []; }
  const out = [];
  for (const m of Array.isArray(list) ? list : []) {
    const host = m && typeof m.host === "string" ? m.host.toLowerCase() : "", name = m && typeof m.name === "string" ? m.name.trim() : "";
    if (!ok(host) || !NAME_RE.test(name) || out.some((x) => x.host === host)) continue;
    out.push({ name, host });
  }
  return out;
}
const withMac = (macs, mac) => [...macs.filter((m) => m.host !== mac.host), { name: mac.name, host: mac.host }];
const withoutMac = (macs, host) => macs.filter((m) => m.host !== host);

// The Mac in view: the stored host when direct mode is on and the phone paired with it, else "" (the home Mac).
// open: the page was opened by an alert or a deep link, which is always about the home Mac.
// open: a tapped alert or deep link; mac: the Mac it names (`&mac=`): that Mac when it is one of this phone's, else home.
function viewOf({ direct, stored, macs, open, mac }) {
  if (direct && open) return typeof mac === "string" && mac && macs.some((m) => m.host === mac) ? mac : "";
  if (!direct || typeof stored !== "string" || !stored) return "";
  return macs.some((m) => m.host === stored) ? stored : "";
}
const baseOf = (view) => (view ? "https://" + view : "");

// A storage key kept per agent: it carries the Mac's host unless that is the home Mac ("cr.phone.draft." →
// "cr.phone.draft@<host>."), so no draft or held message of one Mac is ever put back under another.
const keyFor = (prefix, host) => (host ? prefix.replace(/\.$/, "") + "@" + host + "." : prefix);
const scopeKey = (host) => (host ? K.scope + "." + host : K.scope);

function parseOld(text) {
  let o;
  try { o = JSON.parse(text || "{}"); } catch { o = {}; }
  const out = {};
  for (const [h, id] of Object.entries(o && typeof o === "object" && !Array.isArray(o) ? o : {})) if (HOST_RE.test(h) && /^[0-9a-f]{1,64}$/.test(String(id))) out[h] = String(id);
  return out;
}
// Same phone API on both Macs? Both ids must be there: a Mac that sends none is not opened directly.
const sameApi = (mine, theirs) => typeof mine === "string" && !!mine && mine === theirs;

// The linked Macs "Add a Mac…" offers: the home Mac's linked Macs of its own tailnet, not yet paired by this phone.
function addChoices(link, macs, homeHost) {
  const peers = link && Array.isArray(link.peers) ? link.peers : [];
  return peers.filter((p) => p && typeof p.name === "string" && NAME_RE.test(p.name) && !p.gone && allowed(String(p.host || "").toLowerCase(), homeHost)
    && !macs.some((m) => m.host === String(p.host).toLowerCase())).map((p) => ({ name: p.name, host: String(p.host).toLowerCase(), online: !!p.online }));
}

// The picker's rows in direct mode, drawn from the phone's own list (never from the Mac in view's linked Macs): the
// home Mac, each direct Mac, then, only while the home Mac is in view, each linked Mac not yet paired (its view
// through the home Mac, as before). go: what a tap does ("" = the home Mac, "direct:<host>", or a linked Mac's name).
// view: the host in view ("" = home). linkView: the linked Mac shown through the home Mac (null = none).
// link: the HOME Mac's snapshot `link`, only while it is in view (else null: no waiting count, no linked rows).
// linkRows: lib-devices.js pickerRows for that link (its rows after the first are the linked Macs).
// noHome: the neutral page (crMac.pages) has no home Mac, so no home row once a Mac is paired.
function pickerRows({ homeName, macs, view, linkView, link, linkRows, old, online, hereQuiet = 0, asks = {}, quiets = {}, noHome = false }) {
  const peers = link && Array.isArray(link.peers) ? link.peers : [];
  const peerOf = (m) => peers.find((p) => p && String(p.host || "").toLowerCase() === m.host) || null;
  const home = !view;
  // A Mac not in view and not read over the home Mac's link: its own last answer (asks, phone/macs.js reads each one
  // every 10 s); not asked yet = drawn online. quiets: how many of its agents wait on the user, from that same read.
  const answered = (h) => !(h in asks) || asks[h] === "ok" || asks[h] === "signedout";
  const homeUp = home ? online !== false : answered("");
  const rows = [{ mac: null, go: "", name: homeName || "This Mac", line: homeUp ? "" : "Offline", on: home && !linkView, off: !homeUp, dot: homeUp ? "on" : "off",
    quiet: home ? (linkView ? hereQuiet || 0 : 0) : homeUp ? Number(quiets[""]) || 0 : 0 }];
  if (noHome && macs.length) rows.length = 0;
  for (const m of macs) {
    const p = home ? peerOf(m) : null, on = view === m.host, stale = !!old[m.host];
    const up = on ? online !== false : p ? !!p.online && !p.gone : answered(m.host);
    rows.push({ mac: m.host, go: stale && home && p ? p.name : "direct:" + m.host, name: m.name, on: on || (stale && !!p && linkView === p.name), off: !up, dot: up ? "on" : "off",
      line: stale ? `Update Switchboard on ${m.name}` : up ? "" : "Offline", look: false,
      quiet: on || !up ? 0 : p ? Number(p.quiet) || 0 : Number(quiets[m.host]) || 0 });
  }
  if (home) for (const r of (linkRows || []).slice(1)) {
    const p = peers.find((x) => x && x.name === r.mac);
    if (p && macs.some((m) => m.host === String(p.host || "").toLowerCase())) continue; // paired: its row is above
    rows.push({ ...r, go: r.mac });
  }
  return rows;
}

// Every Mac of this phone but the one in view, read in the background for the picker's dots and counts (phone/macs.js):
// the home Mac (host ""), then each direct Mac as stored.
function others({ view, macs, homeName, noHome = false }) {
  const all = [...(noHome ? [] : [{ host: "", name: homeName || "Your Mac" }]), ...macs.map((m) => ({ host: m.host, name: m.name }))];
  return all.filter((m) => m.host !== (view || ""));
}

// One Mac's rows as its snapshot said them (S: lib/state.js). Names and states only: no chat, no key of a secret.
const XMAX = 60;
function sectionRows(snap, S) {
  const roster = snap && Array.isArray(snap.roster) ? snap.roster : [], ag = (snap && snap.agents) || {}, mu = (snap && snap.muted) || {};
  return roster.filter((a) => a && typeof a.key === "string" && /^[A-Za-z]{1,20}$/.test(a.key) && typeof a.name === "string").slice(0, XMAX).map((a) => {
    const r = ag[a.key] || null, run = !!(r && r.running);
    return { key: a.key, name: a.name.slice(0, 60), letter: typeof a.letter === "string" ? a.letter.slice(0, 2) : "",
      look: run ? S.look(r, !!mu[a.key]) : "read", run, line: S.statusLine(r, { running: run }).text || "" };
  });
}
// The rows kept for the Mac in view when it does not answer (drawn greyed), at most two weeks old.
const XAGE = 14 * 864e5;
function keptRows(text, now) {
  let o = null;
  try { o = JSON.parse(String(text || "")); } catch { return []; }
  if (!o || !Number.isFinite(o.t) || now - o.t > XAGE || !Array.isArray(o.rows)) return [];
  return o.rows.filter((r) => r && typeof r.key === "string" && /^[A-Za-z]{1,20}$/.test(r.key) && typeof r.name === "string").slice(0, XMAX)
    .map((r) => ({ key: r.key, name: r.name.slice(0, 60), letter: typeof r.letter === "string" ? r.letter.slice(0, 2) : "", look: "read", run: false, line: "" }));
}

// A switch to another Mac reloads the page (phone/flip.js): what the old page hands the new one, read once. Only a
// fresh hand-over counts (a switch that never loaded must not hide a later page); the scene is the theme's own JSON.
const FLIP_MS = 15000;
function flipTaken(raw, now) {
  let o = null;
  try { o = JSON.parse(String(raw || "")); } catch { return null; }
  if (!o || typeof o !== "object" || !Number.isFinite(o.t) || now - o.t < 0 || now - o.t > FLIP_MS) return null;
  return { scene: o.scene && typeof o.scene === "object" ? o.scene : null };
}

const api = { K, tailnetOf, allowed, pagesAllowed, tokenKey, TOKEN_RE, parsePair, parseMacs, withMac, withoutMac, viewOf, baseOf, keyFor, scopeKey, parseOld, sameApi, addChoices, pickerRows, others, sectionRows, keptRows, flipTaken, FLIP_MS, NAME_RE };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRPhoneMacs = api;
}
