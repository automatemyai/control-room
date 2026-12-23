"use strict";
// Deep links into Switchboard (SPEC "Deep links"): the mail app (lane C's sidebar) → the Mac app (controlroom://<target>)
// or the phone (https://<config phoneHost>/phone/#open=<target>). Pure, shared by main, both pages and the tests.
// 🚨 A link only NAVIGATES: it opens the Inbox pane, a lane's chat, or nothing. It never sends, approves, answers,
// runs, stops or switches anything, and it never carries text into a composer. Anything not on the allowlist
// (kinds below, a thread id that is not a mail UUID, a lane key not on the roster) opens the app and does nothing else.

{
const SCHEME = "controlroom";
const MAX = 200;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i; // a mail conversation id
const SAFE_RE = /^[A-Za-z0-9/-]+$/; // a target's whole alphabet: no query, fragment, percent, dots, spaces or "@"
const INBOX_KEY = "Inbox";
const ACTION_RE = /^[a-z][a-z0-9-]{0,39}$/; // an add-on's action link name

// "inbox" | "thread/<uuid>" | "proposal/<uuid>" | "lane/<KEY>" (one optional trailing "/") → { kind: "inbox" }
// | { kind: "thread", id } | { kind: "proposal", id } | { kind: "lane", key } (the roster's own spelling) | null.
// keys: the roster's agent keys. A proposal id is a thread agent's proposal (SPEC "Thread agent proposals").
function parseTarget(raw, keys) {
  const s = String(raw ?? "");
  if (!s || s.length > MAX || !SAFE_RE.test(s)) return null;
  const parts = s.replace(/\/$/, "").split("/");
  const kind = parts[0].toLowerCase();
  if (parts.length === 1) return kind === "inbox" ? { kind: "inbox" } : null;
  if (parts.length !== 2 || !parts[1]) return null;
  if (kind === "thread" || kind === "proposal") return UUID_RE.test(parts[1]) ? { kind, id: parts[1].toLowerCase() } : null;
  if (kind === "lane") {
    const want = parts[1].toLowerCase();
    const key = (Array.isArray(keys) ? keys : []).find((k) => typeof k === "string" && k.toLowerCase() === want);
    return key && key !== INBOX_KEY ? { kind: "lane", key } : null;
  }
  return null;
}

// The Mac: "controlroom://<target>" exactly (the scheme in any case). Anything else, null. actions: the turned-on
// add-ons' action link names (main/addons.js links), each → { kind: "action", name }.
function fromUrl(url, keys, actions) {
  const m = /^(?:controlroom|switchboard):\/\/(.*)$/i.exec(String(url ?? "")); // both names read (SPEC "The move")
  if (!m) return null;
  // An add-on's own action link (its manifest `links`, e.g. the click of a Dock app it installs): the bare name, on
  // the Mac only. It carries no data and is never accepted by the phone/hash parser; main runs what that add-on set.
  const name = m[1].replace(/\/$/, "").toLowerCase();
  if (ACTION_RE.test(name) && name !== "inbox" && Array.isArray(actions) && actions.includes(name)) return { kind: "action", name };
  return parseTarget(m[1], keys);
}

// The phone: location.hash "#open=<target>" exactly (percent-decoded once; the decoded target must still be plain).
function fromHash(hash, keys) {
  const m = /^#open=([^&=#]{1,600})$/.exec(String(hash ?? ""));
  if (!m) return null;
  let t;
  try { t = decodeURIComponent(m[1]); } catch { return null; }
  return parseTarget(t, keys);
}

// The first controlroom:// argument of a second launch's argv (Electron's second-instance), or null.
function urlInArgv(argv) {
  return (Array.isArray(argv) ? argv : []).find((a) => typeof a === "string" && /^(?:controlroom|switchboard):\/\//i.test(a)) || null;
}

// What the page does for a link: { open: null } (nothing), { open: "Inbox", view, thread[, proposal] } or { open: <lane key> }.
// A thread opens the desk's Next thread view (the desk page takes no thread parameter: lane C, 2026-11-06) and names
// the thread for the pane's read-only Sidebar chat section.
function plan(link) {
  if (!link) return { open: null };
  if (link.kind === "inbox") return { open: INBOX_KEY, view: "desk", thread: null };
  if (link.kind === "thread") return { open: INBOX_KEY, view: "next", thread: link.id };
  // A proposal opens the Drafts tab, where its card waits (the mail app's "Open in Switchboard"); it never confirms.
  if (link.kind === "proposal") return { open: INBOX_KEY, view: "drafts", thread: null, proposal: link.id };
  if (link.kind === "lane") return { open: link.key };
  return { open: null };
}

// Carries out a plan with navigation only: nav.openInbox(view, thread, proposal) or nav.openLane(key). nav may hold other
// functions (the page's whole toolbox); none of them is ever called from here.
function apply(link, nav) {
  const p = plan(link);
  if (!p.open || !nav) return p;
  if (p.open === INBOX_KEY) { if (typeof nav.openInbox === "function") nav.openInbox(p.view, p.thread, p.proposal || null); }
  else if (typeof nav.openLane === "function") nav.openLane(p.open);
  return p;
}

// The two shapes for one target (for the sidebar and the tests). phoneOrigin: https://<config phoneHost>; none → no phone link.
function links(target, phoneOrigin) {
  return { mac: `${SCHEME}://${target}`, phone: phoneOrigin ? `${phoneOrigin}/phone/#open=${target}` : null };
}

const api = { UUID_RE, parseTarget, fromUrl, fromHash, urlInArgv, plan, apply, links };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRDeepLink = api;
}
