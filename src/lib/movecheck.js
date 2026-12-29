"use strict";
// The move's readiness check, the pure half (guide src/keeper/move.md; the reader is hooks/cr-move.mjs). Facts about
// one Mac in, rows out: what this Mac has that a move to a new app identity must carry, and the one thing in the way
// when there is one. Nothing here touches a file, and the check changes nothing on a Mac.
//
// Every row is { id, name, result, reason, fix? }:
//   "ready"  nothing to do
//   "fix"    in the way of a move: `fix` is one sentence, the one thing to do
//   "note"   something the move must carry or the user must redo after: `reason` says what
//   "unknown" could not be read: `reason` says what was tried
// A reason names counts, versions, file names and settings keys only: never a token, a key, a host or a message.

const MIN_MACOS = 26;                 // the app's own floor (scripts/build-app.mjs MIN_MACOS)
const SPARE_KB = 2 * 1024 * 1024;     // room for the new app and a download beside the backup
// The files in the app's data folder that hold a sign-in, a pairing or the app's own state (PLAN § M0: the app keeps
// no secret of its own in the keychain). Named so a report can say which of them this Mac has; never their contents.
const DATA_FILES = [
  { file: "control-room-state.json", what: "the app's saved state" },
  { file: "link-peers.json", what: "linked Macs" },
  { file: "phone-sessions.json", what: "phone sign-ins" },
  { file: "push-subs.json", what: "phone alerts" },
  { file: "push-vapid.json", what: "the alerts key" },
];
// macOS's names for what it guards (the access table's `service`), in the words System Settings uses.
const SERVICES = {
  kTCCServiceSystemPolicyDesktopFolder: "Desktop folder",
  kTCCServiceSystemPolicyDocumentsFolder: "Documents folder",
  kTCCServiceSystemPolicyDownloadsFolder: "Downloads folder",
  kTCCServiceSystemPolicyNetworkVolumes: "Network volumes",
  kTCCServiceSystemPolicyRemovableVolumes: "Removable volumes",
  kTCCServiceSystemPolicyAllFiles: "Full Disk Access",
  kTCCServiceSystemPolicyAppData: "Other apps' data",
  kTCCServiceSystemPolicyAppBundles: "App Management",
  kTCCServiceFileProviderDomain: "iCloud Drive and other file providers",
  kTCCServiceAppleEvents: "Automation",
  kTCCServiceAccessibility: "Accessibility",
  kTCCServiceScreenCapture: "Screen Recording",
  kTCCServiceMicrophone: "Microphone",
  kTCCServiceCamera: "Camera",
  kTCCServiceListenEvent: "Input Monitoring",
};
// A folder under home that macOS asks about, by its first path part.
const GUARDED = { Desktop: "Desktop folder", Documents: "Documents folder", Downloads: "Downloads folder" };
const ICLOUD = "Library/Mobile Documents";

const row = (id, name, result, reason, fix) => ({ id, name, result, reason, ...(fix ? { fix } : {}) });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;
const list = (xs) => xs.join(", ");

// "27.3.1" → [27, 3, 1]; anything else → null.
function parseVersion(s) {
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(s || "").trim());
  return m ? [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)] : null;
}

// codesign -dv's lines → { kind: "adhoc" | "named" | "unsigned" | null, authority }.
function parseSignature(text) {
  const t = String(text || "");
  if (/not signed at all/i.test(t)) return { kind: "unsigned", authority: null };
  if (/^Signature=adhoc$/m.test(t)) return { kind: "adhoc", authority: null };
  const a = /^Authority=(.+)$/m.exec(t);
  if (a) return { kind: "named", authority: a[1].trim() };
  return { kind: /^Identifier=/m.test(t) ? "named" : null, authority: null };
}

// The access table's "service|allowed" lines for one app → the granted ones in System Settings' words, each once.
function parseGrants(lines) {
  const out = [];
  for (const line of String(lines || "").split("\n")) {
    const [service, value] = line.trim().split("|");
    if (!service || !(Number(value) >= 2)) continue; // 2 = allowed, 3 = limited; 0 = denied
    const name = SERVICES[service] || service.replace(/^kTCCService/, "");
    if (!out.includes(name)) out.push(name);
  }
  return out.sort();
}

// The folders macOS would ask the app about again, from where the agents' folders are (config roster `dir`, "~/…"
// or absolute under `home`). → names in System Settings' words, each once.
function guardedFolders(dirs, home) {
  const out = [];
  for (const d of dirs || []) {
    let rel = null;
    if (typeof d !== "string") continue;
    if (d.startsWith("~/")) rel = d.slice(2);
    else if (home && d.startsWith(home.replace(/\/+$/, "") + "/")) rel = d.slice(home.replace(/\/+$/, "").length + 1);
    if (rel === null) { if (d.startsWith("/Volumes/") && !out.includes("Removable or network volumes")) out.push("Removable or network volumes"); continue; }
    const name = rel.startsWith(ICLOUD + "/") || rel === ICLOUD ? "iCloud Drive" : GUARDED[rel.split("/")[0]];
    if (name && !out.includes(name)) out.push(name);
  }
  return out.sort();
}

// A hook command → the folder its script sits under ("<that>/hooks/cr-hook.mjs", "<that>/hooks/templates/x.mjs"), or null.
function hookBase(command) {
  const m = /((?:\/[^"'\s\\]+(?:\\? [^"'\/\\]*)*)+)\/hooks\/(?:cr-[a-z]+|templates\/[a-z0-9-]+)\.mjs/.exec(String(command || "").replace(/\\ /g, " "));
  return m ? m[1] : null;
}

// Every command string in a Claude Code settings object (hooks and the status line) that runs one of the app's
// scripts → [{ base }], one per command.
function hookCommands(settings) {
  const out = [];
  const take = (c) => { const base = hookBase(c); if (base) out.push({ base }); };
  if (!settings || typeof settings !== "object") return out;
  if (settings.statusLine && typeof settings.statusLine.command === "string") take(settings.statusLine.command);
  const hooks = settings.hooks && typeof settings.hooks === "object" ? settings.hooks : {};
  for (const groups of Object.values(hooks)) {
    for (const g of Array.isArray(groups) ? groups : []) {
      for (const h of Array.isArray(g && g.hooks) ? g.hooks : []) if (h && typeof h.command === "string") take(h.command);
    }
  }
  return out;
}

// Facts → rows. `f` is what hooks/cr-move.mjs read; a part it could not read is null (the row says unknown).
function rows(f) {
  const out = [];
  const app = f.app || {};

  // 1. This Mac can run the app at all (PLAN rule 13).
  const os = parseVersion(f.macos);
  if (!os) out.push(row("mac", "This Mac", "unknown", "the macOS version could not be read (sw_vers)"));
  else if (os[0] < MIN_MACOS) out.push(row("mac", "This Mac", "fix", `macOS ${f.macos}`, `Update macOS to ${MIN_MACOS} or newer first (System Settings › General › Software Update).`));
  else if (f.appleSilicon === false) out.push(row("mac", "This Mac", "fix", `macOS ${f.macos}, an Intel Mac`, "The app runs on Apple silicon only; this Mac cannot take the move."));
  else out.push(row("mac", "This Mac", "ready", `macOS ${f.macos}${f.appleSilicon ? ", Apple silicon" : ""}`));

  // 2. The app: which copy runs, and whether it is one a move can replace (rule 5: never from a disk image).
  if (!app.path) out.push(row("app", "The app", "fix", "no installed app was found", "Install the app in Applications first (the keeper's install guide), then run this again."));
  else if (app.fromImage) out.push(row("app", "The app", "fix", "it is running from a disk image or a temporary copy", "Drag the app into Applications, open it from there, then run this again."));
  else {
    const sig = app.signature || {};
    const signed = sig.kind === "named" ? `signed${sig.authority ? ` by "${sig.authority}"` : ""}` : sig.kind === "adhoc" ? "signed for this Mac only" : sig.kind === "unsigned" ? "not signed" : "signature unread";
    out.push(row("app", "The app", "ready", `version ${app.version || "unread"}, id ${app.bundleId || "unread"}, ${signed}, ${app.fromSource ? "built on this Mac from its source folder" : "installed from a release"}`));
  }

  // 3. Room for a backup and the new app beside the old one.
  if (!(f.freeKb >= 0)) out.push(row("disk", "Free space", "unknown", "free space could not be read"));
  else {
    const need = (f.dataKb || 0) + (f.homeKb || 0) + SPARE_KB;
    const gb = (kb) => (kb / 1024 / 1024).toFixed(1);
    if (f.freeKb < need) out.push(row("disk", "Free space", "fix", `${gb(f.freeKb)} GB free, ${gb(need)} GB needed (a backup of the settings plus the new app)`, `Free ${gb(need - f.freeKb)} GB on this Mac's disk, then run this again.`));
    else out.push(row("disk", "Free space", "ready", `${gb(f.freeKb)} GB free, ${gb(need)} GB needed`));
  }

  // 4. Nothing under way: an update waiting on agents, or agents at work (rule 9: a move never touches one; it does not wait for them either).
  if (f.updateWaiting > 0) out.push(row("quiet", "Nothing under way", "fix", `a Claude Code restart is queued for ${plural(f.updateWaiting, "agent")}`, "Let the queued restarts finish (Settings › Self-check shows them), then run this again."));
  else if (f.busyAgents > 0) out.push(row("quiet", "Nothing under way", "note", `${plural(f.busyAgents, "agent is", "agents are")} working now; a move does not wait for them, and they keep running through it`));
  else out.push(row("quiet", "Nothing under way", "ready", "no restart queued, no agent working"));

  // 5. Claude Code (rule 13). Never a blocker: the move does not touch it.
  out.push(f.claude ? row("claude", "Claude Code", "ready", `version ${f.claude}`) : row("claude", "Claude Code", "unknown", "claude was not found in the usual folders or did not answer"));

  // 6. The settings file (rule 7: it moves whole, byte for byte).
  const cfg = f.config;
  if (!cfg) out.push(row("config", "Settings file", "fix", "~/.control-room/config.json is missing or is not valid JSON", "Restore the settings file from its newest backup beside it, then run this again."));
  else {
    const parts = [plural(cfg.keys, "setting"), plural(cfg.agents, "agent")];
    if (cfg.addons.length) parts.push(`add-ons: ${list(cfg.addons)}`);
    if (cfg.deviceOnly) parts.push("a Mac with no window");
    if (cfg.appIdPrefix) parts.push(`its own app id prefix (${cfg.appIdPrefix})`);
    if (cfg.macName) parts.push(`named "${cfg.macName}"`);
    out.push(row("config", "Settings file", "ready", list(parts)));
  }

  // 7. What sits in the app's data folder (rule 4: sign-ins are files; they cross by copy).
  if (!f.data) out.push(row("data", "Sign-ins and pairings", "unknown", "the app's data folder was not found"));
  else {
    const have = DATA_FILES.filter((d) => f.data.files.includes(d.file)).map((d) => d.what);
    if (f.data.tokens > 0) have.push(plural(f.data.tokens, "add-on token"));
    const parts = [have.length ? `kept as files: ${list(have)}` : "no sign-in or pairing files"];
    if (f.data.phones > 0) parts.push(`${plural(f.data.phones, "phone passkey")} (the phone app is added again after a move)`);
    if (f.data.peers > 0) parts.push(`${plural(f.data.peers, "linked Mac")}`);
    if (f.data.folderAccess > 0) parts.push(`${plural(f.data.folderAccess, "saved folder grant")}`);
    if (f.data.keychainStore) parts.push("an add-on token still in the keychain (it is signed in again after a move)");
    out.push(row("data", "Sign-ins and pairings", f.data.phones > 0 || f.data.keychainStore ? "note" : "ready", list(parts)));
  }

  // 8. Paths written outside the app (rule 5): Claude Code's hooks, and the start-at-login and restarter jobs.
  const hk = f.hooks;
  if (!hk) out.push(row("hooks", "Claude Code hooks", "unknown", "~/.claude/settings.json could not be read"));
  else if (!hk.commands) out.push(row("hooks", "Claude Code hooks", "note", "no hook here runs the app's scripts; the agents' states are not wired on this Mac"));
  else {
    const where = hk.bases.map((b) => `${b.count} under ${b.kind}`);
    if (hk.missing > 0) out.push(row("hooks", "Claude Code hooks", "fix", `${plural(hk.commands, "hook command")}: ${list(where)}; ${hk.missing} point at a folder that is not there`, "Wire the hooks again (the keeper's hooks guide), then run this again."));
    else out.push(row("hooks", "Claude Code hooks", "note", `${plural(hk.commands, "hook command")} name the app's folder (${list(where)}); a move re-points each`));
  }
  const jobs = f.jobs || [];
  if (!jobs.length) out.push(row("jobs", "Background jobs", "ready", "no start-at-login or restarter job"));
  else {
    const stale = jobs.filter((j) => j.targetMissing).length;
    out.push(row("jobs", "Background jobs", stale ? "fix" : "note", `${plural(jobs.length, "job")}: ${list(jobs.map((j) => j.label))}${stale ? `; ${stale} point at an app that is not there` : "; a move rewrites each"}`,
      stale ? "Turn start at login (and the background restarter) off and on again in Settings, then run this again." : undefined));
  }

  // 9. What macOS will ask about again (rule 2). Read where macOS lets it be read; otherwise told from the setup.
  const p = f.permissions || {};
  const implied = [...(p.folders || [])];
  if (cfg && (cfg.addons.includes("link") || cfg.addons.includes("linkrouter") || cfg.phone)) implied.push("Local Network");
  implied.push("Notifications");
  if (Array.isArray(p.granted)) {
    const all = [...new Set([...p.granted, ...implied.filter((x) => x === "Local Network" || x === "Notifications")])];
    out.push(row("permissions", "Permissions to give again", "note", `read from this Mac: ${list(all)}`));
  } else {
    out.push(row("permissions", "Permissions to give again", "note", `macOS did not let the list be read, so this is from the setup: ${list(implied)}`));
  }
  return out;
}

// rows → "ready" (no fix), or "not ready" with the first fix's sentence.
function verdict(rs) {
  const first = rs.find((r) => r.result === "fix");
  return first ? { ready: false, fix: first.fix, row: first.id } : { ready: true };
}

// rows → the lines the keeper reads.
function render(rs) {
  const mark = { ready: "ok  ", fix: "FIX ", note: "note", unknown: "?   " };
  const lines = rs.map((r) => `${mark[r.result]}  ${r.name}: ${r.reason}${r.fix ? `\n      → ${r.fix}` : ""}`);
  const v = verdict(rs);
  lines.push("", v.ready ? "Ready: nothing is in the way of a move on this Mac. Nothing was changed." : `Not ready: ${v.fix} Nothing was changed.`);
  return lines.join("\n");
}

module.exports = { MIN_MACOS, SPARE_KB, DATA_FILES, parseVersion, parseSignature, parseGrants, guardedFolders, hookBase, hookCommands, rows, verdict, render };
