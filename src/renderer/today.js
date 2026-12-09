"use strict";
// Today (SPEC "Today"): a Settings page (desktop and phone) with each lane's day so far:
// share of today's tokens, turns finished, time working (main's lib/recap.js, from the transcripts' own usage
// rows). Claude Code reports plan use for the whole account only, so a lane's share is of tokens, not of the plan;
// the account's plan meters stay where they are. Reading only.

function todayDur(ms) {
  const m = Math.round((ms || 0) / 60000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
const todayTok = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(n || 0));

// Today's word for an agent: config groupNames one / many (app.js's global), else agent / agents.
const tdW = () => CRUi.agentWords(typeof groupNames === "undefined" ? null : groupNames);
// One row per lane, largest share first: name and share big, a bar, one quiet line of turns, time and tokens.
function todayHtml(r) {
  if (!r) return `<div class="sm-note">The Mac is not answering.</div>`;
  if (!r.lanes.length) return `<div class="sm-note">No ${esc(tdW().one)} has worked yet today.</div>`;
  return r.lanes.map((l) => `<div class="td-row"><div class="td-top"><span class="td-n">${esc(l.name)}</span><span class="td-pct">${Math.round(l.share)}%</span></div>` +
    `<span class="td-bar" aria-hidden="true"><i style="width:${Math.max(2, Math.min(100, l.share))}%"></i></span>` +
    `<span class="td-m">${l.turns} turn${l.turns === 1 ? "" : "s"} · ${esc(todayDur(l.workMs))} · ${esc(todayTok(l.tokens))} tokens</span></div>`).join("") +
    `<div class="sm-note">Share of today's tokens.</div>`;
}

// Settings › Today by lane, on both doors: a page inside Settings (the phone's sheet, the Mac's pane), never its own
// window, so Back returns to the list. Reading only; drawn once per visit.
settingsSection({
  id: "usage", get label() { return "Today by " + tdW().one; },
  html: () => `<div class="td-list" data-today-body><div class="sm-note">Loading…</div></div>`,
  async fill(el) {
    let r = null;
    try { r = await window.cr.dailyRecap(); } catch { r = null; }
    const body = el.querySelector("[data-today-body]");
    if (body && el.dataset.page === "usage") body.innerHTML = todayHtml(r);
  },
});
