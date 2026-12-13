"use strict";
// The menu bar icon's menu (SPEC "Menu bar icon"): what each row says, from main's snapshot. Two menus: a Mac with no
// window (menuModel) and a Mac with one, whose window can be closed while Control Room keeps running (fullMenuModel).
// Pure; required by main/menubar.js and the tests.
// Rows: { id, label, enabled, checked? } | { sep: true }. Ids: status (never enabled), pair, sends (a checkbox: `checked`
// is there), update, restart, full, open, quit.

const { badgeCount, badgeText } = require("./ui");

const plural = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

// "3 agents running · Linked to Office Mac". A Mac that was unlinked from the other side (gone) is not counted.
function statusLine({ agents, link } = {}) {
  const n = Object.values(agents || {}).filter((r) => r && r.running !== false).length;
  const peers = ((link && link.peers) || []).filter((p) => p && !p.gone);
  const left = n ? `${plural(n, "agent", "agents")} running` : "No agents running";
  const right = !peers.length ? "Not linked yet" : peers.length === 1 ? `Linked to ${peers[0].name}` : `Linked to ${peers.length} Macs`;
  return `${left} · ${right}`;
}

// The Update row, from updates.js view() (null on a dev run: nothing to update). `act`: what the click asks main for:
// "check" (ask the update source now), "fetch" (download and install), "apply" (start again as the new version).
function updateRow(u, checking = false) {
  const row = (label, act) => ({ id: "update", label, enabled: !!act, ...(act ? { act } : {}) });
  if (!u) return row("Check for Updates…", null);
  if (u.relaunching) return row("Restarting…", null);
  if (u.kind && u.kind !== "none") return row("Restart to Update", "apply");
  const s = u.source || null;
  if (s && s.state === "working") return row("Downloading Update…", null);
  if (s && s.state === "done") return row("Finishing Update…", null);
  if (s && s.state === "failed") return row("Update Failed. Try Again", "fetch");
  if (s && s.state === "available") return row(/^\d+\.\d+\.\d+$/.test(String(s.id || "")) ? `Update to ${s.id}` : "Install Update", "fetch");
  if (checking) return row("Checking for Updates…", null);
  return row("Check for Updates…", "check");
}

// Agents' messages across Macs (SPEC "Agents' messages across Macs"), the switch of a Mac with no window: a checkbox
// row, there only once a Mac is linked and this Mac can have them (the snapshot's `agentSends` is true or false).
const SENDS_LABEL = "Agents Can Message Your Other Macs";
function sendsRow(link) {
  const peers = ((link && link.peers) || []).filter((p) => p && !p.gone);
  return link && typeof link.agentSends === "boolean" && peers.length ? { id: "sends", label: SENDS_LABEL, enabled: true, checked: link.agentSends } : null;
}

// → the rows, top to bottom. pairing: the link add-on can show a code (always, in device-only mode).
function menuModel({ agents, link, update, checking = false } = {}) {
  const sends = sendsRow(link), up = updateRow(update, checking);
  // One restart row at a time: "Restart to Update" (or "Restarting…") is the restart, so the plain one is left out.
  const oneRestart = up.act === "apply" || !!(update && update.relaunching);
  return [
    { id: "status", label: statusLine({ agents, link }), enabled: false },
    { sep: true },
    { id: "pair", label: "Show Pairing Code…", enabled: true },
    ...(sends ? [sends] : []),
    { sep: true },
    up,
    ...(oneRestart ? [] : [{ id: "restart", label: "Restart Control Room", enabled: true }]),
    { sep: true },
    { id: "full", label: "Set Up the Full App…", enabled: !(update && update.relaunching) },
    { sep: true },
    { id: "quit", label: "Quit Control Room", enabled: true },
  ];
}

// "Set Up the Full App…": the one door from a Mac with no window to the app with a window (SPEC "Menu bar icon" ›
// "Set Up the Full App"). The confirm it asks first: buttons in order, the first one the default, Cancel on Escape.
const FULL_APP_CONFIRM = { message: "Set up the full app on this Mac?",
  detail: "Control Room restarts with a window and a Dock icon, and walks you through setup. It no longer starts by itself at login. Agents keep running, and linked Macs stay linked.",
  buttons: ["Set Up", "Cancel"] };
// → the config with no-window mode off (the key removed, everything else as it was). Pure.
function withFullApp(config) {
  const next = { ...(config && typeof config === "object" && !Array.isArray(config) ? config : {}) };
  delete next.deviceOnly;
  return next;
}
// Writes it: a backup beside the file first, the file's own mode kept (0600 when new), read back.
// d: { files: { read, writeAtomic }, configFile, now } → { ok } | { ok: false, error }
function saveFullApp(d) {
  try {
    const text = d.files.read(d.configFile);
    const now = JSON.parse(text);
    if (!now || typeof now !== "object" || Array.isArray(now)) throw new Error("the config is not an object");
    d.files.writeAtomic(`${d.configFile}.before-cr-full-app-${d.now()}`, text);
    d.files.writeAtomic(d.configFile, JSON.stringify(withFullApp(now), null, 2) + "\n");
    if ("deviceOnly" in JSON.parse(d.files.read(d.configFile))) throw new Error("the change didn't save");
    return { ok: true };
  } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 160) }; }
}

// ---- a Mac with a window (SPEC "Menu bar icon" › "A Mac with a window") ----
// "3 agents running · 2 waiting on you". The count is the Dock badge's own (lib/ui.js badgeCount).
function fullStatusLine({ agents } = {}) {
  const n = Object.values(agents || {}).filter((r) => r && r.running !== false).length, w = badgeCount(agents);
  return (n ? `${plural(n, "agent", "agents")} running` : "No agents running") + (w ? ` · ${w} waiting on you` : "");
}
// The words beside the icon: how many agents wait on the user, nothing at zero.
const waitingTitle = ({ agents } = {}) => badgeText(badgeCount(agents));
function fullMenuModel({ agents } = {}) {
  return [
    { id: "status", label: fullStatusLine({ agents }), enabled: false },
    { sep: true },
    { id: "open", label: "Open Control Room", enabled: true },
    { sep: true },
    { id: "quit", label: "Quit Control Room", enabled: true },
  ];
}
// The one notice the first time the window is closed and Control Room stays (a small native dialog, shown once).
const CLOSE_NOTICE = { message: "Control Room is still running",
  detail: "Your agents, your phone and linked Macs stay connected. Click the menu bar icon or the Dock icon to open the window again. To quit, press ⌘Q. You can change this in Settings › Quit and restart." };

// What "Check for Updates…" answers with, as a small native dialog: { message, detail }.
function checkAnswer(r, version) {
  if (!r || r.ok === false) return { message: "Couldn't check for updates", detail: (r && r.error) || "No answer." };
  const row = updateRow(r.update || null);
  if (row.act === "fetch" || row.act === "apply") return null; // the menu's own row says it: no dialog
  return { message: "Control Room is up to date", detail: version ? `Version ${version}` : "" };
}

module.exports = { statusLine, updateRow, sendsRow, SENDS_LABEL, menuModel, checkAnswer, fullStatusLine, waitingTitle, fullMenuModel, CLOSE_NOTICE, FULL_APP_CONFIRM, withFullApp, saveFullApp };
