"use strict";
// The menu bar icon's menu on a Mac with no window (SPEC "Menu bar icon"): what each row says, from main's snapshot.
// Pure; required by main/menubar.js and the tests.
// Rows: { id, label, enabled } | { sep: true }. Ids: status (never enabled), pair, update, restart, quit.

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

// → the rows, top to bottom. pairing: the link add-on can show a code (always, in device-only mode).
function menuModel({ agents, link, update, checking = false } = {}) {
  return [
    { id: "status", label: statusLine({ agents, link }), enabled: false },
    { sep: true },
    { id: "pair", label: "Show Pairing Code…", enabled: true },
    { sep: true },
    updateRow(update, checking),
    { id: "restart", label: "Restart Control Room", enabled: !(update && update.relaunching) },
    { sep: true },
    { id: "quit", label: "Quit Control Room", enabled: true },
  ];
}

// What "Check for Updates…" answers with, as a small native dialog: { message, detail }.
function checkAnswer(r, version) {
  if (!r || r.ok === false) return { message: "Couldn't check for updates", detail: (r && r.error) || "No answer." };
  const row = updateRow(r.update || null);
  if (row.act === "fetch" || row.act === "apply") return null; // the menu's own row says it: no dialog
  return { message: "Control Room is up to date", detail: version ? `Version ${version}` : "" };
}

module.exports = { statusLine, updateRow, menuModel, checkAnswer };
