"use strict";
// The composer's slash menu: when it opens, how it filters, and how a pick lands in the draft. Pure; shared
// with the renderer (a plain script there, so the block keeps names out of global scope).

{
// "/comp" → "comp", "/" → "": the menu is open while the draft is one slash word and nothing else.
function slashQuery(text) {
  const m = /^\/([^\s/]*)$/.exec(String(text ?? ""));
  return m ? m[1] : null;
}

// Best match first, ties in list order: 0 name is it · 1 name starts with it · 2 a part of the name
// (split on - _ : .) starts with it · 3 name contains it · 4 description contains it. 3–4 need two characters.
function filterCommands(list, query) {
  const q = String(query ?? "").trim().toLowerCase().replace(/^\//, "");
  const all = list || [];
  if (!q) return all.slice();
  const rank = (c) => {
    const n = String(c.name || "").toLowerCase();
    if (n === q) return 0;
    if (n.startsWith(q)) return 1;
    if (n.split(/[-_:.]+/).some((w) => w.startsWith(q))) return 2;
    if (q.length < 2) return -1;
    if (n.includes(q)) return 3;
    if (String(c.description || "").toLowerCase().includes(q)) return 4;
    return -1;
  };
  return all.map((c, i) => ({ c, i, r: rank(c) })).filter((x) => x.r >= 0).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.c);
}

// Puts "/name " at the start of a draft, replacing a slash word already there; the rest stays as its arguments.
function insertCommand(text, name) {
  const rest = String(text ?? "").replace(/^\s*\/\S*\s*/, "").replace(/^\s+/, "");
  return "/" + name + " " + rest;
}

// Enter on the highlighted row when the draft already IS that command ("/clear" with clear highlighted): send it as
// typed, instead of filling "/clear " and waiting for a second Enter (field report 12-08: /clear took 2–3 Enters).
// An arrowed-to row, a partial word, or Tab still fills the draft.
function sendsAsTyped(query, picked) {
  return !!picked && String(query ?? "").toLowerCase() === String(picked.name || "").toLowerCase();
}

// The heading over each run of one kind in the unfiltered list ("Built-in", "Skills", …): one entry per command, the
// heading where a new kind starts and "" elsewhere. A list of a single kind gets none (a lone heading says nothing).
const GROUP = { "built-in": "Built-in", skill: "Skills", command: "Commands", "project skill": "Project skills", "project command": "Project commands" };
function groupHeads(list) {
  const all = list || [];
  let last = null;
  const out = all.map((c) => { const g = GROUP[c && c.kind] || ""; const h = g && g !== last ? g : ""; if (g) last = g; return h; });
  return out.filter(Boolean).length > 1 ? out : out.map(() => "");
}

const api = { slashQuery, filterCommands, insertCommand, sendsAsTyped, groupHeads };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRSlash = api;
}
