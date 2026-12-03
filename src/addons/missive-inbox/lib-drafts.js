"use strict";
// The missive-inbox add-on's Drafts rules, step (5). Pure: the two reads'
// addresses, what each answer gives, and one row per conversation. Missive has no list-my-drafts call, so the list is
// the Drafts mailbox (one page of 50), then each conversation's newest draft for its subject, recipients and preview.
// 🚨 The token never reaches this file: drafts.js puts it in the Authorization header only.

const API = "https://public.missiveapp.com/v1/conversations";
const LIMIT = 50;                // one page: Missive's cap
const EVERY_MS = 2 * 60 * 1000;  // at most one list read per 2 min, and only while the Drafts tab is open
const PREVIEW_MAX = 120;

const str = (v) => (typeof v === "string" ? v : "");

function listUrl() {
  const u = new URL(API);
  u.searchParams.set("drafts", "true");
  u.searchParams.set("limit", String(LIMIT));
  return u.toString();
}

// The conversation's newest draft (Missive returns them newest first).
function draftUrl(id) {
  const u = new URL(`${API}/${encodeURIComponent(id)}/drafts`);
  u.searchParams.set("limit", "1");
  return u.toString();
}

// The Drafts mailbox's JSON → [{ id, subject, at (ms), stamp }] or null when it is not an answer. `stamp` is the
// conversation's last_activity_at: a draft is read again only when it moves.
function parseList(j) {
  if (!j || typeof j !== "object" || !Array.isArray(j.conversations)) return null;
  const out = [];
  for (const c of j.conversations) {
    if (!c || typeof c !== "object" || !str(c.id)) continue;
    const stamp = Number.isFinite(c.last_activity_at) ? c.last_activity_at : null;
    out.push({ id: c.id, subject: str(c.subject).trim() || str(c.latest_message_subject).trim(), at: stamp === null ? null : stamp * 1000, stamp });
  }
  return out;
}

function clip(s, max) {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
}

// One conversation's drafts JSON → { subject, to, preview, at (ms) } from its newest draft, or null (none, or not an
// answer). `to`: the recipients' names (else addresses), comma-joined.
function parseDraft(j) {
  if (!j || typeof j !== "object" || !Array.isArray(j.drafts)) return null;
  const d = j.drafts.find((x) => x && typeof x === "object");
  if (!d) return null;
  const to = (Array.isArray(d.to_fields) ? d.to_fields : [])
    .map((f) => (f && typeof f === "object" ? str(f.name).trim() || str(f.address).trim() : "")).filter(Boolean).join(", ");
  const t = Number.isFinite(d.updated_at) ? d.updated_at : Number.isFinite(d.created_at) ? d.created_at : null;
  return { subject: str(d.subject).trim(), to, preview: clip(d.preview, PREVIEW_MAX), at: t === null ? null : t * 1000 };
}

// The page's row: { id, subject, to, preview, at }. The draft's own subject and time win; else the conversation's.
function row(conv, draft) {
  const d = draft || {};
  return { id: conv.id, subject: d.subject || conv.subject || "", to: d.to || "", preview: d.preview || "", at: Number.isFinite(d.at) ? d.at : conv.at };
}

module.exports = { API, LIMIT, EVERY_MS, PREVIEW_MAX, listUrl, draftUrl, parseList, parseDraft, row };
