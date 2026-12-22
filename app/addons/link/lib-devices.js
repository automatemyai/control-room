"use strict";
// Settings › Macs, the words (SPEC "Linked Control Rooms" › Stage 2 piece B). Pure; a plain script in the page
// (the block keeps names out of global scope), required by the tests. link: the snapshot's `link`
// ({ me, version, peers: [{ name, host, online, lastSeen, quiet, update, gone, version, upd }], all }), never a key.

{
const peersOf = (link) => (link && Array.isArray(link.peers) ? link.peers.filter((p) => p && typeof p.name === "string" && p.name) : []);

// The row's right-hand value in the list: how many Macs are linked.
function value(link) {
  const n = peersOf(link).length;
  return n === 0 ? "None" : n === 1 ? "1 Mac" : `${n} Macs`;
}

// "2:14 PM" today, "Dec 10, 2:14 PM" any other day.
function seenAt(ms, now) {
  const d = new Date(ms), t = new Date(now);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const today = d.getFullYear() === t.getFullYear() && d.getMonth() === t.getMonth() && d.getDate() === t.getDate();
  return today ? time : `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${time}`;
}

// ---------- Update a linked Mac from here (SPEC "Linked Control Rooms" › Update a linked Mac) ----------
// Is version a older than b? Only plain dotted numbers are compared ("0.1.27"); anything else is never "older".
function olderThan(a, b) {
  const ok = (v) => typeof v === "string" && /^\d+(\.\d+){0,3}$/.test(v);
  if (!ok(a) || !ok(b)) return false;
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d < 0; }
  return false;
}
// The newest release this Mac has heard of: its own version, its own update's target (link.to), and each linked
// RELEASE copy's version and target. A linked copy run from source is never counted: it can be ahead of every release.
// A Mac that last looked before a release came out still says "none" of itself; this is what shows it is behind.
function newest(link) {
  const ok = (v) => typeof v === "string" && /^\d+(\.\d+){0,3}$/.test(v);
  const seen = [link && link.version, link && link.to];
  for (const p of peersOf(link)) if (p.upd && typeof p.upd === "object" && !p.gone) seen.push(p.version, p.upd.to);
  return seen.filter(ok).reduce((best, v) => (best === "" || olderThan(best, v) ? v : best), "");
}
// What a linked Mac's row says of its own update, and whether the Update button shows. p: lib.js peerRow; mine: this
// Mac's version, or better newest(link). null: nothing to say (offline, unlinked there, not a copy installed from a release, or up to date).
function updateOf(p, mine) {
  if (!p || !p.online || p.gone || !p.upd || typeof p.upd !== "object") return null;
  const st = p.upd.state;
  if (st === "working") return { line: "Getting the update…", button: false };
  if (st === "restarting") return { line: "Restarting…", button: false };
  if (st === "failed") return { line: p.upd.error ? `Couldn't update: ${p.upd.error}` : "Couldn't update.", button: true };
  if (st === "available" || st === "ready" || olderThan(p.version, mine)) return { line: "Update available", button: true };
  return null;
}
// Settings › Updates › Your other Macs: one row a linked Mac. → [{ name, version, line, button }]
// tone: the row's dot. "ok" up to date · "due" an update to take · "busy" taking it · "bad" it failed · "off" not reachable.
function updRows(link, now) {
  const ref = newest(link);
  return peersOf(link).map((p) => {
    const u = updateOf(p, ref), version = typeof p.version === "string" ? p.version : "";
    const away = !!p.gone || !p.online, behind = !p.upd && olderThan(version, ref); // a source copy: updated there, by hand
    const line = away ? peerLine(p, now) : u ? u.line : p.upd ? "Up to date" : !version ? `Update Control Room at ${p.name} once` : behind ? "Update it at that Mac" : "Up to date";
    const st = p.upd && typeof p.upd === "object" ? p.upd.state : "";
    const tone = away ? "off" : u ? (st === "working" || st === "restarting" ? "busy" : st === "failed" ? "bad" : "due") : !version || behind ? "due" : "ok";
    return { name: p.name, version, line, button: !!(u && u.button), tone };
  });
}
// Update all: its one status line and whether its button shows (two or more Macs behind, none being updated by it now).
function updAll(link, now) {
  const all = link && link.all && typeof link.all === "object" ? link.all : null;
  const behind = updRows(link, now).filter((r) => r.button).length;
  if (all && typeof all.at === "string" && all.at) return { running: true, button: false, line: `Updating ${all.at}…${all.left > 0 ? ` ${all.left} more after it.` : ""}` };
  return { running: false, button: behind >= 2, line: all && typeof all.stopped === "string" ? all.stopped : "" };
}

// The small line under a linked Mac's name. mine: this Mac's version (for "Update available").
function peerLine(p, now, mine = "") {
  if (!p) return "";
  if (p.gone) return "No longer linked from that Mac";
  const u = updateOf(p, mine);
  if (p.online && !p.update && u) return `Online · ${u.line}`;
  if (p.online) return p.update ? `Online · Update Control Room on ${p.name}` : "Online";
  return Number.isFinite(p.lastSeen) ? `Offline · last seen ${seenAt(p.lastSeen, now)}` : "Offline";
}

// "123 456": the code as the user reads it across to the other Mac.
function shownCode(code) {
  const c = String(code ?? "").replace(/\D/g, "");
  return c.length > 3 ? `${c.slice(0, 3)} ${c.slice(3)}` : c;
}

// The countdown under the code; "" once it has run out.
function leftLine(expiresAt, now) {
  const s = Math.max(0, Math.round((expiresAt - now) / 1000));
  return s ? `Expires in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}.` : "";
}
const EXPIRED = "This code has expired.";

// The Mac linked since `before` (the names when the code was shown), or "": the other Mac typed the code.
function newPeer(before, link) {
  const had = new Set((before || []).map((n) => String(n).toLowerCase()));
  const p = peersOf(link).find((x) => !had.has(x.name.toLowerCase()));
  return p ? p.name : "";
}

// What the page draws from: it is drawn again only when this moves (the minute of a last-seen time, never its second).
function sig(link, now) {
  const mine = newest(link);
  return JSON.stringify([peersOf(link).map((p) => { const u = updateOf(p, mine); return [p.name, peerLine(p, now, mine), !!(u && u.button)]; }), sendsRow(link) ? link.agentSends : null, directRow(link) ? link.phoneDirect.on : null]);
}
// Does the Devices page draw the switch for agents' messages? Only with a Mac linked, on a Mac that can have them
// (the snapshot's `agentSends` is true or false; null or missing: it cannot).
const sendsRow = (link) => !!link && typeof link.agentSends === "boolean" && peersOf(link).length > 0;
// The switch for the phone opening this Mac directly (config phoneDirect, read at start; SPEC "One phone, every Mac
// directly" › The switch): only on a Mac whose phone address is a Tailscale name, so the switch can take.
const directRow = (link) => !!link && !!link.phoneDirect && typeof link.phoneDirect.on === "boolean" && link.phoneDirect.ready === true;

// ---------- The picker and a linked Mac's chats (Stage 2 piece C) ----------

// The picker's rows: This Mac, then each linked Mac. view: the Mac in view (null = This Mac). quiet: how many of that
// Mac's agents wait on the user, shown only for a Mac NOT in view (its own rows say so already; an offline Mac's is 0).
// line: "" for a Mac that is simply online. dot: "on" (green: reachable now) | "off" (grey), beside every Mac in the menu.
function pickerRows(link, view, now, hereQuiet = 0) {
  const mine = newest(link), upd = (p) => { const u = updateOf(p, mine); return u ? u.line : ""; };
  const me = (link && typeof link.me === "string" && link.me) || "This Mac";
  return [{ mac: null, name: me, line: "This Mac", on: !view, off: false, dot: "on", quiet: view ? hereQuiet || 0 : 0 },
    ...peersOf(link).map((p) => ({ mac: p.name, name: p.name, on: view === p.name, off: !p.online || !!p.gone, dot: p.online && !p.gone ? "on" : "off",
      line: p.gone || !p.online ? peerLine(p, now) : p.update ? `Update Control Room on ${p.name}` : upd(p), look: !!p.update,
      quiet: view === p.name || !p.online || p.gone ? 0 : Number(p.quiet) || 0 }))];
}
// The picker's button: the Mac in view, and how many agents wait on the other Macs. While another Mac is in view it
// carries that Mac's dot, and the "View only" tag when that Mac takes no message yet (row.look: it runs the older
// link). Dot "" and tag "" for This Mac: the button reads as it always did.
const VIEW_ONLY = "View only";
function pickerHead(rows) {
  const cur = rows.find((r) => r.on) || rows[0], away = cur.mac !== null && cur.mac !== undefined;
  return { name: cur.name, off: cur.off, line: cur.line, dot: away ? cur.dot || "off" : "", tag: away && cur.look ? VIEW_ONLY : "",
    quiet: rows.reduce((n, r) => n + (r.on ? 0 : r.quiet), 0) };
}

const seqs = (list) => (Array.isArray(list) ? list : []).filter((it) => it && Number.isFinite(it.seq));
// The newest page read again, into the items held. A page that reaches back to what is held replaces from its first
// item on (an item changed in place comes too); one that does not (a gap of more than a page, or that Mac's chat began
// again) is a reset: only the page is kept. → { items, reset, changed }
function mergeNewest(have, page) {
  const h = seqs(have), p = seqs(page);
  if (!p.length) return { items: h, reset: false, changed: false };
  const last = h.length ? h[h.length - 1].seq : null;
  if (last === null || p[0].seq > last || p[p.length - 1].seq < last) return { items: p, reset: true, changed: true };
  const keep = h.filter((it) => it.seq < p[0].seq), items = [...keep, ...p];
  return { items, reset: false, changed: JSON.stringify(items.slice(keep.length)) !== JSON.stringify(h.slice(keep.length)) };
}
// An older page in front of what is held; an item already here is never doubled.
function prependOlder(have, page) {
  const h = seqs(have), first = h.length ? h[0].seq : Infinity;
  return [...seqs(page).filter((it) => it.seq < first), ...h];
}

const api = { olderThan, newest, updateOf, updRows, updAll, peersOf, value, seenAt, peerLine, shownCode, leftLine, EXPIRED, newPeer, sig, sendsRow, directRow, pickerRows, pickerHead, VIEW_ONLY, mergeNewest, prependOlder };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRLinkDevices = api;
}
