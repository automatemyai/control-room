"use strict";
// "While you were away" (SPEC "Phone · While you were away", a trial): when the user comes back after 15 minutes or more
// away from both the desktop and the phone, one line per lane that did something meanwhile: its latest reply's
// first line (trimmed), else its last step; plus where it stands now. No AI call. Pure; main gives it the items.

const MIN_AWAY_MS = 15 * 60 * 1000;
const MAX_LINE = 140;

const firstLine = (s) => String(s ?? "").split("\n").map((l) => l.trim()).find(Boolean) || "";
// Markdown marks off the front and back of a line, so "**Done.** Pushed" reads "Done. Pushed".
const plain = (s) => firstLine(s).replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();
const clip = (s, n = MAX_LINE) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

// lanes: [{ key, name, items, status }] (status: the record's — needs, working, unread, …).
// since: when the user was last seen (desktop input or a phone tap); now.
// → null (not away long enough, or nothing happened) or { since, lines: [{ key, name, text, state, at }] },
//   needs-you first, then newest first. state: "needs" | "working" | "done".
function awayLines(lanes, since, now, minAway = MIN_AWAY_MS) {
  if (!Number.isFinite(since) || now - since < minAway) return null;
  const lines = [];
  for (const l of lanes || []) {
    const fresh = (l.items || []).filter((it) => it && Number.isFinite(it.ts) && it.ts > since);
    if (!fresh.length) continue;
    const reply = [...fresh].reverse().find((it) => it.kind === "assistant" && plain(it.text));
    const step = [...fresh].reverse().find((it) => it.kind === "tool");
    const text = reply ? plain(reply.text) : step ? `${step.name}${step.summary ? " " + step.summary : ""}` : "Worked a little";
    const state = l.status === "needs" ? "needs" : l.status === "working" ? "working" : "done";
    lines.push({ key: l.key, name: l.name, text: clip(text), state, at: Math.max(...fresh.map((it) => it.ts)) });
  }
  if (!lines.length) return null;
  lines.sort((a, b) => (b.state === "needs") - (a.state === "needs") || b.at - a.at); // needs-you first
  return { since, lines };
}

module.exports = { MIN_AWAY_MS, awayLines, plain };
