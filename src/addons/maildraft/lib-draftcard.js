"use strict";
// Email draft cards: the card's own rules, shared by the pages and by the Mac that owns the drafts (its desk add-on
// takes them from here). This file ships to every Mac, so a linked Mac can draw another Mac's cards. It only finds the
// marker and shapes what a card shows: it names no script, runs nothing and sends nothing. The Mac that owns the chat does that.
// 🚨 Nothing here logs a draft or a body.

{
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MARKER_RE = /^\[email-draft missive:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]$/;
const FRESH_MS = 60000;          // a card re-reads at most once a minute while it shows
const FOCUS_MS = 10000;          // …and when the user comes back to the window, if its last check is 10 s old
// Send and Save to Missive (and so Edit) are ON (the user, 2026-11-05 3:03 and 3:23 PM CST: "yes"), on the user's click or tap only.
const SEND_ON = true, SAVE_ON = true;
// The editor's allowlist (the page's edClean through DOMPurify, and the owning Mac's cleanBody again): these tags,
// href only, and only http(s) or mailto links.
const EDIT_TAGS = ["p", "br", "b", "strong", "i", "em", "u", "a", "ul", "ol", "li", "blockquote"];
// Discard asks the lane (the user's message, the normal send path): it deletes and rewrites through its own audited door.
const discardText = (id, why) => `Discard draft ${id} and rewrite it: ${String(why ?? "").trim() || "(no notes; use your judgment)"}`;

const validId = (id) => typeof id === "string" && ID_RE.test(id);

// A lane's sign-off must be its reply's very last line ("Ready to clear.", "Ready to compact.", a self-clear's
// "Clearing now — back on …"), so it alone may follow the marker (the same rule as lib/chatfiles.js SIGNOFF_RE).
const SIGNOFF_RE = /^(?:Ready to (?:clear|compact)\.|Clearing now\b.{0,300})$/;
// The marker, only as the reply's LAST line (or the last before a sign-off): { id, text (the reply without that
// line; the sign-off stays) }, else null.
function parseMarker(text) {
  const lines = String(text ?? "").replace(/\s+$/, "").split("\n");
  let end = lines.length - 1, sign = "";
  if (end > 0 && SIGNOFF_RE.test(lines[end].trim())) {
    sign = lines[end].trim();
    do end--; while (end > 0 && !lines[end].trim());
  }
  const m = MARKER_RE.exec(lines[end].trim());
  if (!m) return null;
  const body = lines.slice(0, end).join("\n").replace(/\s+$/, "");
  return { id: m[1], text: sign ? (body ? body + "\n\n" : "") + sign : body };
}

// The body the user may edit and the user's signature (Missive's missive_signature block, never edited here). No signature: all body.
function splitSignature(html) {
  const s = String(html ?? ""), i = s.search(/<div[^>]*class="[^"]*missive_signature[^"]*"[^>]*>/i);
  return i < 0 ? { body: s, signature: "" } : { body: s.slice(0, i), signature: s.slice(i) };
}

// The body frame's height: a sandboxed frame can't be measured from outside (no scripts, no same origin), so it is
// estimated from the HTML (blocks and characters, ~80 a line) and capped; past the cap the frame scrolls inside.
function frameHeight(html, max = 440) {
  const s = String(html ?? ""), text = s.replace(/<[^>]*>/g, "").replace(/&[a-z#0-9]+;/gi, " ");
  const blocks = (s.match(/<(div|p|li|tr)\b/gi) || []).length;
  const lines = blocks + Math.ceil(text.length / 90) + (/missive_signature/.test(s) ? 2 : 0);
  return Math.max(80, Math.min(max, 28 + lines * 16));
}

// The states that end a draft's wait.
const drops = (state) => ["sent", "gone", "notours", "replaced", "discarded"].includes(state);

const api = { ID_RE, MARKER_RE, FRESH_MS, FOCUS_MS, SEND_ON, SAVE_ON, EDIT_TAGS, validId, parseMarker, discardText, drops, splitSignature, frameHeight };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CREmailDraft = api;
}
