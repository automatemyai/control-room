"use strict";
// Browser live view (SPEC "Browser live view"): which shape a browser takes above a chat's composer, shared by both
// pages (globalThis.CRBvLayout) and the tests. The full card (thumbnail, click to enlarge) only while frames can flow
// or are about to (live, starting, signing in); a slim one-line chip when they cannot (ruled 2026-11-05 3:23 PM CST:
// Signed-in site browsers are never viewable, so a big card there wastes space).
{
const SIGNING_MS = 2 * 60 * 1000; // a view still off this soon after the browser started is a sign-in

// b: the snapshot's { off, noview, startedAt, login }; ans: the last frame answer's { state } or null.
// → { kind: "card" | "chip" | "gone", why: "live" | "starting" | "signing" | "off" | "noview" | "empty" | "closed" }
function layoutOf(b, ans, now = Date.now()) {
  if (!b || (ans && ans.state === "closed")) return { kind: "gone", why: "closed" };
  if (b.noview || (ans && ans.state === "noview")) return { kind: "chip", why: "noview" };
  if (b.off || (ans && ans.state === "off")) {
    const signing = Number.isFinite(b.startedAt) && now - b.startedAt < SIGNING_MS;
    return signing ? { kind: "card", why: "signing" } : { kind: "chip", why: "off" };
  }
  if (ans && ans.state === "empty") return { kind: "card", why: "empty" };
  return { kind: "card", why: ans && ans.state === "live" ? "live" : "starting" };
}

// The chip's one line: "Chrome open · acme · no live view" (or "· view off").
function chipText(b, why) {
  return ["Chrome open", b && b.login ? b.login : "", why === "off" ? "view off" : "no live view"].filter(Boolean).join(" · ");
}

// Picture-in-picture (ruled 2:23 PM CST 2026-11-12, "like an Android phone"): where a dropped tile docks. Rects are
// { left, top, width, height } of the chat area and the dropped tiles; the side is the nearer half, the height a
// fraction (0 top, 1 bottom) of the room inside an 8px inset. No room (tiles taller than the chat) → the bottom.
const PIP_INSET = 8;
function pipSpot(wrap, slot) {
  const side = slot.left + slot.width / 2 < wrap.left + wrap.width / 2 ? "left" : "right";
  const room = wrap.height - 2 * PIP_INSET - slot.height;
  const f = room > 0 ? Math.min(1, Math.max(0, (slot.top - wrap.top - PIP_INSET) / room)) : 1;
  return { side, f: Math.round(f * 1000) / 1000 };
}
// A stored spot read back (localStorage is the user's, but any shape may be there): default top-right (ruled 2:50 PM CST
// 2026-11-12); a spot the user dragged to still wins.
function pipOf(p) {
  const f = p && Number.isFinite(p.f) ? Math.min(1, Math.max(0, p.f)) : 0;
  return { side: p && p.side === "left" ? "left" : "right", f };
}

// One tile per LANE (ruled 4:27 PM CST 2026-11-12): a chat with several browsers shows one tile. list: the
// snapshot's browsers; pick: chat -> the browser id the user last picked a tab in. → chat -> { lead, ids, tabs, tabList }:
// lead the browser the tile shows (the user's pick while it is still viewable, else one waiting on the user, else a viewable one,
// else any; ties to the newest startedAt, then the larger id); tabs the lane's tab count across its viewable
// browsers; tabList every such tab as { b: browser id, id: target id, host }, lead's browser first. Entries with no
// chat (robots, the user's terminal) are not grouped.
const viewable = (b) => !!b && !b.off && !b.noview;
function laneGroups(list, pick = {}) {
  const by = new Map();
  for (const b of Array.isArray(list) ? list : []) if (b && b.chat) (by.get(b.chat) || by.set(b.chat, []).get(b.chat)).push(b);
  const out = {};
  for (const [chat, bs] of by) {
    const rank = (b) => (b.id === pick[chat] && viewable(b) ? 8 : 0) + (viewable(b) && b.waiting ? 4 : 0) + (viewable(b) ? 2 : 0);
    const newer = (a, b) => (Number(b.startedAt) || 0) - (Number(a.startedAt) || 0) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
    const order = [...bs].sort((a, b) => rank(b) - rank(a) || newer(a, b));
    const tabList = [];
    for (const b of order) if (viewable(b)) for (const t of Array.isArray(b.tabList) ? b.tabList : []) tabList.push({ b: b.id, id: t.id, host: t.host || "" });
    out[chat] = { lead: order[0], ids: order.map((b) => b.id), tabs: order.reduce((n, b) => n + (viewable(b) ? Number(b.tabs) || 0 : 0), 0), tabList };
  }
  return out;
}
const tabsMark = (n) => (n > 1 ? `${n} tabs` : "");

const api = { layoutOf, chipText, pipSpot, pipOf, laneGroups, tabsMark, SIGNING_MS };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRBvLayout = api;
}
