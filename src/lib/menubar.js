"use strict";
// The menu bar icon's menu (SPEC "Menu bar icon"): what each row says, from main's snapshot. Two menus: a Mac with no
// window (menuModel) and a Mac with one, whose window can be closed while Switchboard keeps running (fullMenuModel).
// Pure; required by main/menubar.js and the tests.
// Rows: { id, label, enabled, checked?, submenu? (rows) } | { sep: true }. Ids: status (never enabled), devices (a
// submenu: pair, pairPhone, a device's own row with unlink { name } or forgetPhone { cred }), sends (a checkbox:
// `checked` is there), agent { key } (a row per agent, its state in `sublabel`), update, restart, full, open, quit.

const { badgeCount, badgeText } = require("./ui");
const { TZ } = require("./central.js");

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

// Devices (ruled 2026-12-13): this Mac's linked Macs and paired phones in one place. With none, "Pair a Device" opens
// the two ways to add one; with one or more, "Paired Devices" lists each (its own submenu: Unlink… or Remove…) and
// the two ways under them. phones: auth.phones() ([{ id, device, addedAt }]), or null when this Mac has no phone door.
const LINK_MAC = "Link a Mac…", PAIR_PHONE = "Pair a Phone…";
const pairedOn = (t) => (Number.isFinite(t) ? ` · Paired ${new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short", day: "numeric" }).format(new Date(t))}` : "");
function devicesRow({ link, phones } = {}) {
  const macs = ((link && link.peers) || []).filter((p) => p && p.name);
  const list = Array.isArray(phones) ? phones.filter((p) => p && typeof p.id === "string") : null;
  const add = [{ id: "pair", label: LINK_MAC, enabled: true }, ...(list ? [{ id: "pairPhone", label: PAIR_PHONE, enabled: true }] : [])];
  const have = [
    ...macs.map((p) => ({ id: "mac", label: p.gone ? `${p.name} · No Longer Linked` : p.name, enabled: true,
      submenu: [{ id: "unlink", label: p.gone ? "Remove…" : "Unlink…", enabled: true, name: p.name }] })),
    ...(list || []).map((p) => ({ id: "phone", label: `${p.device || "Phone"}${pairedOn(p.addedAt)}`, enabled: true,
      submenu: [{ id: "forgetPhone", label: "Remove…", enabled: true, cred: p.id, device: p.device || "Phone" }] })),
  ];
  if (!have.length) return { id: "devices", label: "Pair a Device", enabled: true, submenu: add };
  return { id: "devices", label: "Paired Devices", enabled: true, submenu: [...have, { sep: true }, ...add] };
}
// The confirm before a device is removed: buttons in order, the first one the default, Cancel on Escape.
const unlinkConfirm = (name) => ({ message: `Unlink ${name}?`, detail: "Its agents stop showing on your other Macs through this Mac, and this Mac's stop showing there. You can link it again with a new code.", buttons: ["Unlink", "Cancel"] });
const forgetPhoneConfirm = (device) => ({ message: `Remove this ${device || "phone"}?`, detail: "It is signed out of this Mac at once and must be paired again to come back. Your other devices stay paired.", buttons: ["Remove", "Cancel"] });

// Agents (ruled 2026-12-21 1:20 PM CST): one row per agent on this Mac, its name with its state under it; a click opens
// Terminal on its tmux window. names: { key: shown name } in roster order (the rows' order and which agents are listed);
// local: the keys with a pane on this Mac (only those can open). Ids: agent { key }.
const STATE_WORDS = { needs: "Waiting on you", working: "Working" };
function agentState(r) {
  if (!r || r.running === false) return "Offline";
  return STATE_WORDS[r.status] || "Idle";
}
function agentRows({ agents, names, local } = {}) {
  const here = new Set(Array.isArray(local) ? local : []);
  return Object.entries(names || {}).map(([key, name]) => {
    const r = (agents || {})[key], state = agentState(r);
    return { id: "agent", key, label: String(name || key), sublabel: state, enabled: state !== "Offline" && here.has(key) };
  });
}

// The icon's state (SPEC "Menu bar icon" › "The icon's colour"): "" with no agent running (the plain glyph), else
// "on" (the blue jack), with "-working" while one works (the green jack) and "-needs" while one waits on the user (the
// orange jack; the Dock badge's own count). Offline agents never count.
function iconState({ agents } = {}) {
  const live = Object.values(agents || {}).filter((r) => r && r.running !== false);
  if (!live.length) return "";
  return "on" + (live.some((r) => r.status === "working") ? "-working" : "") + (badgeCount(agents) ? "-needs" : "");
}

// → the rows, top to bottom.
function menuModel({ agents, names, local, link, update, move = null, phones = null, checking = false } = {}) {
  const sends = sendsRow(link), up = updateRow(update, checking), list = agentRows({ agents, names, local });
  // One restart row at a time: "Restart to Update" (or "Restarting…") is the restart, so the plain one is left out.
  const oneRestart = up.act === "apply" || !!(update && update.relaunching);
  return [
    { id: "status", label: statusLine({ agents, link }), enabled: false },
    { sep: true },
    ...(list.length ? [...list, { sep: true }] : []),
    devicesRow({ link, phones }),
    ...(sends ? [sends] : []),
    { sep: true },
    up,
    ...(move && move.menu ? [{ id: "move", label: move.menu.label, enabled: !!move.menu.act, ...(move.menu.act ? { act: move.menu.act } : {}) }] : []), // SPEC "The move: the rows"
    ...(oneRestart ? [] : [{ id: "restart", label: "Restart Switchboard", enabled: true }]),
    { sep: true },
    { id: "full", label: "Set Up the Full App…", enabled: !(update && update.relaunching) },
    { sep: true },
    { id: "quit", label: "Quit Switchboard", enabled: true },
  ];
}

// "Set Up the Full App…": the one door from a Mac with no window to the app with a window (SPEC "Menu bar icon" ›
// "Set Up the Full App"). The confirm it asks first: buttons in order, the first one the default, Cancel on Escape.
const FULL_APP_CONFIRM = { message: "Set up the full app on this Mac?",
  detail: "Switchboard restarts with a window and a Dock icon, and walks you through setup. It no longer starts by itself at login. Agents keep running, and linked Macs stay linked.",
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
    { id: "open", label: "Open Switchboard", enabled: true },
    { sep: true },
    { id: "quit", label: "Quit Switchboard", enabled: true },
  ];
}
// The one notice the first time the window is closed and Switchboard stays (a small native dialog, shown once).
const CLOSE_NOTICE = { message: "Switchboard is still running",
  detail: "Your agents, your phone and linked Macs stay connected. Click the menu bar icon or the Dock icon to open the window again. To quit, press ⌘Q. You can change this in Settings › Quit and restart." };

// What "Check for Updates…" answers with, as a small native dialog: { message, detail }.
function checkAnswer(r, version) {
  if (!r || r.ok === false) return { message: "Couldn't check for updates", detail: (r && r.error) || "No answer." };
  const row = updateRow(r.update || null);
  if (row.act === "fetch" || row.act === "apply") return null; // the menu's own row says it: no dialog
  return { message: "Switchboard is up to date", detail: version ? `Version ${version}` : "" };
}

module.exports = { iconState, agentState, agentRows, statusLine, updateRow, sendsRow, SENDS_LABEL, devicesRow, LINK_MAC, PAIR_PHONE, unlinkConfirm, forgetPhoneConfirm, menuModel, checkAnswer, fullStatusLine, waitingTitle, fullMenuModel, CLOSE_NOTICE, FULL_APP_CONFIRM, withFullApp, saveFullApp };
