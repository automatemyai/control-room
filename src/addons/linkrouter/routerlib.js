"use strict";
// Links to the laptop (SPEC "Links"; ruled 2026-11-10 1:34 PM CST "every link click on the Mac mini → my laptop
// when it is here", plan OK 1:43 PM CST). Link Router.app is this Mac's default browser; it hands each http(s) link
// to Control Room (main/linkrouter.js), which decides here: the laptop, or Arc on this Mac.
// 🚨 Only a login handed back to this Mac stays here (ruled 2026-11-10 2:46 PM CST, "let's try it"): a login
// started here (`gcloud auth login`, an OAuth CLI) calls back to localhost, which on the laptop is the laptop. So a
// link to a local address, or carrying one in its query, stays; every other link goes, whoever opened it (a click,
// `open <url>`, an agent's CLI). Device-code and website sign-ins work anywhere.

const REACH_EVERY_MS = 30 * 1000;   // main checks the laptop this often
const REACH_FRESH_MS = 90 * 1000;   // an older check is no check (Control Room asleep or stuck)

function parse(url) {
  try { const u = new URL(String(url)); return /^https?:$/.test(u.protocol) ? u : null; } catch { return null; }
}

// This Mac, the office network, or the tailnet: an address the laptop would not reach as this Mac does.
function isLocalHost(h) {
  h = String(h || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".ts.net")) return true;
  if (h === "::1" || h === "0.0.0.0" || /^f[cd][0-9a-f]{2}:/.test(h) || h.startsWith("fe80:")) return true;
  const m = h.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (!m) return !h.includes("."); // a bare name ("printer") is local
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
    || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

// A sign-in that calls back here: a query value (redirect_uri, callback, …) that is itself a local URL.
function pointsHome(u) {
  for (const v of u.searchParams.values()) {
    const p = parse(v);
    if (p && isLocalHost(p.hostname)) return true;
  }
  return false;
}

// The user's rows (config `linkApps`) → [{ host, app }]: a link to exactly this host opens in this Mac app (its bundle
// id) here. Exact host only (any case): an app's own website and docs are web pages and go like any link. A bad row is
// dropped. The helper (linkrouter/main.swift appFor) reads the same rows by the same rule.
const APP_HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const APP_ID = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,153}[A-Za-z0-9])?$/;
function parseLinkApps(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((r) => {
    const host = r && typeof r.host === "string" ? r.host.trim().toLowerCase() : "";
    const app = r && typeof r.app === "string" ? r.app.trim() : "";
    return APP_HOST.test(host) && host.length <= 253 && APP_ID.test(app) ? [{ host, app }] : [];
  });
}

// Config `linkBrowser`: the browser links open in on this Mac, by bundle id. → { id, name }: id "" = unset or not usable
// (Safari); name is what Settings calls it (the id's last part, first letter up). Never the helper's own id: a link
// handed to the helper comes straight back here.
function parseLinkBrowser(v) {
  const id = typeof v === "string" ? v.trim() : "";
  if (!APP_ID.test(id) || /(^|\.)linkrouter$/i.test(id)) return { id: "", name: "Safari" };
  const last = id.split(".").pop();
  return { id, name: last[0].toUpperCase() + last.slice(1) };
}

// → { where: "app" (with `app`: the bundle id) | "laptop" | "mac", why }.
// 🚨 A link to a `linkApps` host always opens in its app on this Mac, ahead of the laptop switch (ruled 2026-11-20
// 9:45 AM CST, for mail links: they "always open" in the mail app on this Mac).
// apps: parseLinkApps' rows.
// from: "app" | "script" (who opened it; no longer decides, 2:46 PM CST).
// conf: { on, host } (the user's switch and the laptop's name); reach: { ok, at } (main's last check); now: ms.
function decide({ url, conf, reach, now, apps }) {
  const u = parse(url);
  if (!u) return { where: "mac", why: "not a web link" };
  const hit = (apps || []).find((a) => a.host === u.hostname.toLowerCase());
  if (hit) return { where: "app", app: hit.app, why: "opens in its app" };
  if (!conf || !conf.on || !conf.host) return { where: "mac", why: "off" };
  const h = u.hostname.toLowerCase();
  if (isLocalHost(h)) return { where: "mac", why: "a local address" };
  if (pointsHome(u)) return { where: "mac", why: "a sign-in" };
  if (!reach || !reach.ok || !(now - reach.at < REACH_FRESH_MS)) return { where: "mac", why: "laptop not here" };
  return { where: "laptop", why: "" };
}

module.exports = { REACH_EVERY_MS, REACH_FRESH_MS, parseLinkApps, parseLinkBrowser, decide };
