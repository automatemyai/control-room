"use strict";
// Outside messages on the page (SPEC "Outside messages"), both doors: one chip on an agent's row naming each PERSON whose
// messages wait for that agent ("Sam 3"), hidden at 0. Hover or focus swaps it to "Have <agent> work these"; a
// click, Enter or Space asks main to send the agent its ask (main builds the words; nothing opens, as Robots' "Have X fix
// it"). Counts and names come from the snapshot's `outside` (main: addons/messages/main.js view), never a message.
// The chip reuses the mail chip's look (.board / .mail in styles.css).

{
const ICON = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
const sending = new Set();
const viewOf = () => (typeof crAddonSnap !== "undefined" && crAddonSnap && crAddonSnap.outside) || null;

globalThis.crOutsideChip = function (k) {
  if (typeof isLinked === "function" && isLinked(k)) return ""; // this Mac's messages only
  const v = viewOf(), c = v && v[k];
  if (!c || !(c.n > 0) || !Array.isArray(c.parts)) return "";
  const lane = shortName(k);
  const busy = sending.has(k);
  return `<span class="board"><span class="mail" role="button" tabindex="0" data-outside="${esc(k)}" aria-busy="${busy}" title="${esc(c.who)}: ${c.n} unread · click to have ${esc(lane)} work them">
    <span class="at-rest">${ICON}${c.parts.map((p) => `<span class="part"><b>${esc(p.name)}</b><span class="n">${p.n}</span></span>`).join("")}<span class="n tot">${c.n}</span></span>
    <span class="on-hover">${ICON}${busy ? "Sending…" : `Have ${esc(lane)} work these`}</span></span></span>`;
};

async function work(k) {
  if (sending.has(k) || !window.cr || typeof window.cr.outsideAsk !== "function") return;
  sending.add(k);
  let r;
  try { r = await window.cr.outsideAsk(k); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
  sending.delete(k);
  if (!r || !r.ok) { const el = document.querySelector(`[data-outside="${CSS.escape(k)}"]`); if (el) el.title = `Not sent: ${(r && r.error) || "unknown"}`; }
}

document.addEventListener("click", (e) => {
  const chip = e.target.closest?.("[data-outside]");
  if (!chip) return;
  e.preventDefault(); e.stopPropagation();
  work(chip.dataset.outside);
}, true);
document.addEventListener("keydown", (e) => {
  if (e.target.matches?.("[data-outside]") && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); work(e.target.dataset.outside); }
}, true);

window.crAddonReady = window.crAddonReady || {};
window.crAddonReady.messages = () => { if (typeof render === "function") render(); };
}
