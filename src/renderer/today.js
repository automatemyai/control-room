"use strict";
// Today (SPEC "Today"): a small panel from the Settings menu (desktop and phone) with each lane's day so far:
// share of today's tokens, turns finished, time working (main's lib/recap.js, from the transcripts' own usage
// rows). Claude Code reports plan use for the whole account only, so the panel says plainly that a lane's share is
// of tokens, not of the plan; the account's plan meters stay where they are. Reading only.

let todayEl = null;

function todayDur(ms) {
  const m = Math.round((ms || 0) / 60000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
const todayTok = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(n || 0));

// Today's word for an agent: config groupNames one / many (app.js's global), else agent / agents.
const tdW = () => CRUi.agentWords(typeof groupNames === "undefined" ? null : groupNames);
function todayHtml(r) {
  if (!r) return `<p class="today-note">The Mac is not answering.</p>`;
  if (!r.lanes.length) return `<p class="today-note">No ${esc(tdW().one)} has worked yet today.</p>`;
  const rows = r.lanes.map((l) => `<div class="today-row"><span class="today-n">${esc(l.name)}</span>` +
    `<span class="today-bar" aria-hidden="true"><i style="width:${Math.max(2, Math.min(100, l.share))}%"></i></span>` +
    `<span class="today-pct">${l.share}%</span>` +
    `<span class="today-m">${l.turns} turn${l.turns === 1 ? "" : "s"} · ${esc(todayDur(l.workMs))} working · ${esc(todayTok(l.tokens))} tokens</span></div>`).join("");
  return rows + `<p class="today-note">Share of today's tokens (sent and written; cache re-reads left out). Claude Code reports plan use only for the whole account, so ${esc(tdW().a)}'s share of the plan itself is not known.${r.from ? ` Counted from ${esc(centralTime(r.from))}.` : ""}</p>`;
}

async function showToday() {
  closeMenu();
  closeToday();
  todayEl = document.createElement("div");
  todayEl.className = "today-wrap"; todayEl.setAttribute("role", "dialog"); todayEl.setAttribute("aria-label", "Today by " + tdW().one);
  todayEl.innerHTML = `<div class="today-veil" data-today-close></div><div class="today-panel"><div class="today-head"><b>Today</b>` +
    `<button type="button" class="today-x" data-today-close aria-label="Close">Done</button></div><div data-today-body><p class="today-note">Loading…</p></div></div>`;
  document.body.appendChild(todayEl);
  const el = todayEl;
  let r = null;
  try { r = await window.cr.dailyRecap(); } catch { r = null; }
  if (todayEl === el) el.querySelector("[data-today-body]").innerHTML = todayHtml(r);
}
function closeToday() { todayEl?.remove(); todayEl = null; }

document.addEventListener("click", (e) => {
  if (e.target.closest?.("[data-today]")) { showToday(); return; }
  if (todayEl && e.target.closest?.("[data-today-close]")) { e.stopPropagation(); closeToday(); }
});
document.addEventListener("keydown", (e) => { if (todayEl && e.key === "Escape") { e.stopImmediatePropagation(); closeToday(); } }, true);

// Settings → Today by lane, on both doors (settings-menu.js): the row opens the screen directly.
settingsSection({ id: "usage", get label() { return "Today by " + tdW().one; }, go: "data-today", html: () => smRow("data-today", "Today by " + tdW().one, "", "Each " + tdW().one + "'s turns, time working and tokens today") });
