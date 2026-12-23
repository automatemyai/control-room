"use strict";
// One phone app, every Mac directly (SPEC "One phone, every Mac directly: the design"): the pure rules of the phone
// door's direct mode. Off unless config `phoneDirect` is true on this Mac, the link add-on is on, and the phone door's
// address is a tailnet name; then the page another linked Mac served may call this Mac's phone API itself.
// 🚨 A trusted origin acts with the signed-in phone's full powers here. Only a Mac the user linked (the peer store,
// read live) on the same tailnet is trusted; no request, page or phone ever adds one.

const crypto = require("crypto");

const HOST_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
const ALLOW_HEADERS = "Content-Type, X-CR, X-CR-Auto"; // the three the page sends
const ALLOW_METHODS = "GET, POST";
const PREFLIGHT_MAX_AGE = "600";

// The tailnet's own name: the host minus its first label, for a host of four or more labels ending ".ts.net".
// Anything else → "" (a passkey's rpID must be a name the Mac's own address ends with, and never a public suffix).
function tailnetOf(host) {
  const h = typeof host === "string" ? host.toLowerCase() : "";
  if (!HOST_RE.test(h) || !h.endsWith(".ts.net")) return "";
  const labels = h.split(".");
  return labels.length >= 4 ? labels.slice(1).join(".") : ""; // <mac>.<tailnet>.ts.net: the name has three labels itself
}

// Is direct mode on for this Mac? → { on, tailnet, why } (why: the Self-check's words when the switch is set and ignored).
// On by default (his 2026-12-20 12:28 PM CST: the default for every phone and Mac); flag false turns it off. No link
// add-on needed: pairing the phone at a Mac is the trust (auth.js homes). Words only when the user set it on and it can't be.
function mode({ flag, host }) {
  if (flag === false) return { on: false, tailnet: "", why: "" };
  const tailnet = tailnetOf(host);
  if (!tailnet) return { on: false, tailnet: "", why: flag === true ? "phoneDirect is set, but this Mac's phone address is not a Tailscale name (name.example.ts.net), so it is ignored." : "" };
  return { on: true, tailnet, why: "" };
}

// The other Macs' origins this Mac trusts: https://<host> of each linked Mac on the same tailnet, never its own.
function others(host, peerHosts, tailnet) {
  const out = [];
  for (const raw of Array.isArray(peerHosts) ? peerHosts : []) {
    const h = typeof raw === "string" ? raw.toLowerCase() : "";
    if (!h || h === host || !tailnet || tailnetOf(h) !== tailnet) continue;
    const o = "https://" + h;
    if (!out.includes(o)) out.push(o);
  }
  return out;
}

// The paths another origin may call at all: the API, the event stream, the files in chat, the two ceremonies and the
// sign-out on Remove. Never a page, a script or a style: page code comes from the home Mac alone.
const callable = (p) => /^\/api\/[^?]+$/.test(p) || p === "/auth/login" || p === "/auth/register" || p === "/auth/logout";

// The headers an answer to a trusted other origin carries (the browser hands the page nothing without them).
const cors = (origin) => ({ "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", Vary: "Origin" });
const preflight = (origin) => ({ ...cors(origin), "Access-Control-Allow-Methods": ALLOW_METHODS, "Access-Control-Allow-Headers": ALLOW_HEADERS,
  "Access-Control-Max-Age": PREFLIGHT_MAX_AGE });

// The page's CSP with the other Macs added to connect-src and img-src (scripts and styles stay its own): the trusted
// origins, and any Mac of this tailnet (tailnet given), so "Add a Mac…" reaches a Mac not linked here. frame-src gains
// the trusted origins only: the viewer's Page view of a file on a linked Mac (field report 2026-12-23: a blank box).
function csp(base, list, tailnet = "") {
  const all = [...list, ...(tailnet ? ["https://*." + tailnet] : [])];
  if (!all.length) return base;
  const add = " " + all.join(" "), frames = list.length ? " " + list.join(" ") : "";
  return base.replace("img-src 'self' data: blob:;", `img-src 'self' data: blob:${add};`).replace("connect-src 'self';", `connect-src 'self'${add};`)
    .replace("frame-src 'self';", `frame-src 'self'${frames};`);
}

// A short id of the phone routes' names and kinds: two Macs with the same id speak the same phone API.
// Blind spot: a route that changed meaning under the same name.
function phoneApi(routes) {
  const h = crypto.createHash("sha256");
  for (const name of Object.keys(routes).sort()) {
    const r = routes[name] || {};
    h.update(`${name}:${r.passive ? "p" : ""}${r.oneWay ? "o" : ""}${r.phoneOnly ? "f" : ""}\n`);
  }
  return h.digest("hex").slice(0, 12);
}

// Which passkeys a sign-in is offered. asked: "tailnet" | "host" | anything else (none). cross: the request came from
// another Mac's page, which can only ever use a tailnet passkey. → "tailnet" | "host"
function scopeOf({ asked, cross, hasHost, hasTailnet }) {
  if (cross || asked === "tailnet") return "tailnet";
  if (asked === "host") return "host";
  return hasHost || !hasTailnet ? "host" : "tailnet";
}

module.exports = { tailnetOf, mode, others, callable, cors, preflight, csp, phoneApi, scopeOf, ALLOW_HEADERS, ALLOW_METHODS };
