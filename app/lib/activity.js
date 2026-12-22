"use strict";
// One activity pill per row (ruled 2026-11-05 3:26 PM CST: "what if the sidebar has a sub agent AND browser and
// another task … tons of crap"). Shared by both pages (globalThis.CRActivity) and the tests. A row shows at most ONE
// pill at the right of line 2, built from three kinds: helper agents (sub-agents), background tasks, and browsers (the
// lane's live registry entries, SPEC "Browser live view"). One kind reads as before ("1 agent", "2 tasks",
// "Home Depot"); two or more become icons with counts only. A background task that IS the lane's browser hold
// (assistant-browser.mts hold …, flagged `browser` by bgtasks.js from its command) is not counted twice: while the
// lane has a browser entry, the browser stands for it.
{
// A login's display name. names (config loginWords / loginTrim, main's CONFIG.loginNames(); main stamps it on each
// browser entry as `name`): words maps a lower-cased login part, or all its parts joined, to how it is written
// ("homedepot" → "Home Depot"); trim lists parts dropped from either end while more than one part is left (a runner
// prefix, a company or agent suffix). Unset: each part capitalized ("acme-portal" → "Acme Portal").
function shortLogin(login, names) {
  const words = (names && names.words) || {}, trim = new Set((names && names.trim) || []);
  const word = (k) => (Object.prototype.hasOwnProperty.call(words, k) ? words[k] : "");
  let parts = String(login || "").toLowerCase().split(/[-_ .]+/).filter(Boolean);
  while (parts.length > 1 && trim.has(parts[0])) parts = parts.slice(1);
  while (parts.length > 1 && trim.has(parts[parts.length - 1])) parts.pop();
  if (!parts.length) return "Chrome";
  return word(parts.join("")) || parts.map((p) => word(p) || p[0].toUpperCase() + p.slice(1)).join(" ");
}

// A browser entry's display name: main's stamped name, else the plain form of its login.
const nameOf = (b) => (b && b.name) || shortLogin(b && b.login);

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// r: the agent's record ({ subagents, bgTasks }); browsers: this lane's entries from the snapshot ({ id, login, name, off,
// noview }). → null, or { kinds: ["agents"|"tasks"|"browsers"], agents, tasks, browsers: [...], spinning, words (one
// kind), title (every item in words), viewable (a browser id the pill may open enlarged, or null) }.
function activityOf(r, browsers) {
  const subs = (r && Array.isArray(r.subagents)) ? r.subagents : [];
  const bws = Array.isArray(browsers) ? browsers : [];
  const tasksAll = (r && Array.isArray(r.bgTasks)) ? r.bgTasks : [];
  const tasks = bws.length ? tasksAll.filter((t) => !t.browser) : tasksAll; // the hold is the browser: counted once
  const kinds = [];
  if (subs.length) kinds.push("agents");
  if (tasks.length) kinds.push("tasks");
  if (bws.length) kinds.push("browsers");
  if (!kinds.length) return null;
  const bName = bws.length === 1 ? nameOf(bws[0]) : plural(bws.length, "browser", "browsers");
  const title = [
    subs.length ? plural(subs.length, "helper agent", "helper agents") + (subs.some((a) => a.description) ? `: ${subs.map((a) => a.description).filter(Boolean).join(", ")}` : "") : "",
    tasks.length ? plural(tasks.length, "background task", "background tasks") + (tasks.some((t) => t.description) ? `: ${tasks.map((t) => t.description).filter(Boolean).join(", ")}` : "") : "",
    bws.length ? `Chrome: ${bws.map(nameOf).join(", ")}` : "",
  ].filter(Boolean).join(" · ");
  const words = kinds.length > 1 ? "" : kinds[0] === "agents" ? plural(subs.length, "agent", "agents")
    : kinds[0] === "tasks" ? plural(tasks.length, "task", "tasks") : bName;
  const view = bws.find((b) => !b.off && !b.noview) || null;
  return { kinds, agents: subs.length, tasks: tasks.length, browsers: bws, browserName: bName,
    spinning: subs.length + tasks.length > 0, words, title, viewable: view ? view.id : null };
}

// The background-task row above the composer (his yes 6:34 PM CST 12-04, both doors) and the header's "Idle · task
// running". tasksOf: the lane's tasks as the pill counts them (a browser hold is the browser while the lane has one).
function tasksOf(r, browsers) {
  const all = (r && Array.isArray(r.bgTasks)) ? r.bgTasks : [];
  return Array.isArray(browsers) && browsers.length ? all.filter((t) => !t.browser) : all;
}
// tasks → null, or { n, words ("1 task running" / "3 tasks running"), description (the newest task's), since (its
// start, null for a task only the Stop knows) }. Newest = the latest start; a task with no start is newer than none.
function taskRow(tasks) {
  const list = Array.isArray(tasks) ? tasks.filter(Boolean) : [];
  if (!list.length) return null;
  const newest = list.reduce((a, b) => (Number.isFinite(b.since) && (!Number.isFinite(a.since) || b.since >= a.since) ? b : a), list[list.length - 1]);
  const since = Number.isFinite(newest.since) ? newest.since : null;
  return { n: list.length, words: `${list.length} in background`, description: newest.description || "Background task", since };
}

// The wait pill's short form ("⏱ E +1", its words in the title) before anything else on line 2 gives way (the user
// 2026-11-05 10:16 PM CST): when another pill shares the line (the packed line), or when the label and the pill's
// words together would not fit beside each other (WAIT_ROOM characters, the sidebar's default width; the phone's and a
// narrow rail's widths are container queries, browserview.css). label: line 2's label words ("" when none);
// wait: the pill's words; others: how many other pills (activity, mail) sit on the line.
const WAIT_ROOM = 34;
function waitShort({ label = "", wait = "", others = 0 } = {}) {
  if (!wait) return false;
  return others > 0 || String(label || "").length + String(wait).length > WAIT_ROOM;
}

const api = { activityOf, shortLogin, nameOf, waitShort, tasksOf, taskRow };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRActivity = api;
}
