"use strict";
// Settings › Devices, the words (SPEC "Linked Control Rooms" › Stage 2 piece B). Pure; a plain script in the page
// (the block keeps names out of global scope), required by the tests. link: the snapshot's `link`
// ({ me, peers: [{ name, host, online, lastSeen, quiet, update, gone }] }), never a key.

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

// The small line under a linked Mac's name.
function peerLine(p, now) {
  if (!p) return "";
  if (p.gone) return "No longer linked from that Mac";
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
  return JSON.stringify(peersOf(link).map((p) => [p.name, peerLine(p, now)]));
}

// ---------- The picker and a linked Mac's chats (Stage 2 piece C) ----------

// The picker's rows: This Mac, then each linked Mac. view: the Mac in view (null = This Mac). quiet: how many of that
// Mac's agents wait on the user, shown only for a Mac NOT in view (its own rows say so already; an offline Mac's is 0).
// line: "" for a Mac that is simply online. dot: "on" (green: reachable now) | "off" (grey), beside every Mac in the menu.
function pickerRows(link, view, now, hereQuiet = 0) {
  const me = (link && typeof link.me === "string" && link.me) || "This Mac";
  return [{ mac: null, name: me, line: "This Mac", on: !view, off: false, dot: "on", quiet: view ? hereQuiet || 0 : 0 },
    ...peersOf(link).map((p) => ({ mac: p.name, name: p.name, on: view === p.name, off: !p.online || !!p.gone, dot: p.online && !p.gone ? "on" : "off",
      line: p.gone || !p.online ? peerLine(p, now) : p.update ? `Update Control Room on ${p.name}` : "", look: !!p.update,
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

const api = { peersOf, value, seenAt, peerLine, shownCode, leftLine, EXPIRED, newPeer, sig, pickerRows, pickerHead, VIEW_ONLY, mergeNewest, prependOlder };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRLinkDevices = api;
}
