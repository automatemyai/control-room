"use strict";
// Setting up a Mac nobody sits at (SPEC "Device-only mode" › The setup command): the fixed list of named steps
// setup-cli.js walks in that Mac's own Terminal, and what each one decides. Pure; setup-cli.js reads the Mac.
// Nothing here runs over the link (it is look-only): every step happens on the Mac being set up, on the user's own
// y at its terminal.

const { hostName, macNameFrom } = require("../../main/config");

// The steps, in order. `id` is what a step is called everywhere (the command's own lines, the keeper's link.md).
const STEPS = [
  { id: "tailscale", title: "Tailscale is on and signed in" },
  { id: "serve", title: "This Mac's private https address reaches Control Room" },
  { id: "name", title: "What you call this Mac" },
  { id: "hooks", title: "Let Control Room see what each agent is doing" },
  { id: "agents", title: "Which agents on this Mac to show" },
  { id: "restarter", title: "Bring agents back when they stop or the Mac restarts" },
  { id: "config", title: "Save the settings (no window, linking on)" },
  { id: "start", title: "Start Control Room with no window, now and at every login" },
  { id: "pair", title: "Link to your other Mac" },
];

// `tailscale status --json` → { state, host }: BackendState, and this Mac's ts.net name ("" when it has none).
function tailnetOf(stdout) {
  let j = null;
  try { j = JSON.parse(String(stdout)); } catch { j = null; }
  if (!j || typeof j !== "object") return { state: null, host: "" };
  const dns = j.Self && typeof j.Self.DNSName === "string" ? j.Self.DNSName.replace(/\.$/, "") : "";
  return { state: typeof j.BackendState === "string" ? j.BackendState : null, host: hostName({ h: dns }, "h") };
}

// `tailscale serve status` → does https://<host> (the default port, no path) go to Control Room's port?
function serveOk(text, host) {
  if (!host) return false;
  const lines = String(text || "").split("\n");
  const at = lines.findIndex((l) => new RegExp(`^https://${host.replace(/\./g, "\\.")}(:443)?\\s`, "i").test(l.trim() + " "));
  if (at < 0) return false;
  for (let i = at + 1; i < lines.length && /^\s*\|/.test(lines[i]); i++) {
    if (/^\s*\|--\s+\/\s+proxy\s+http:\/\/(127\.0\.0\.1|localhost):4180\/?\s*$/.test(lines[i])) return true;
  }
  return false;
}

// Something else already served at this Mac's https address: never replaced by this command.
const serveTaken = (text, host) => !!host && !serveOk(text, host) && new RegExp(`^https://${host.replace(/\./g, "\\.")}(:443)?\\s`, "im").test(String(text || "") + "\n");

const nameOf = (typed) => macNameFrom({ macName: typed });

// `tmux list-panes -a -F '#{session_name}\t#{window_name}\t#{pane_current_path}'` → roster rows for the windows of
// `session` not listed yet: { key, name, dir }. A window whose name can't be a key is left out.
const KEY = /^[A-Za-z0-9_-]{1,32}$/;
function windowsOf(text, session, roster) {
  const have = new Set((Array.isArray(roster) ? roster : []).map((r) => r && r.key));
  const out = [];
  for (const line of String(text || "").split("\n")) {
    const [s, w, dir] = line.split("\t");
    if (s !== session || !KEY.test(w || "") || w === "Inbox" || have.has(w) || !/^\//.test(dir || "")) continue;
    have.add(w);
    out.push({ key: w, name: w, dir });
  }
  return out;
}

// The config after setup. Only these keys are touched; every other key the user has stays as it is.
function mergeConfig(cfg, { host, name, restarter, rows }) {
  const c = cfg && typeof cfg === "object" && !Array.isArray(cfg) ? { ...cfg } : {};
  const addons = Array.isArray(c.addons) ? c.addons.filter((a) => typeof a === "string") : [];
  c.addons = addons.includes("link") ? addons : [...addons, "link"];
  c.deviceOnly = true;
  c.phoneHost = host;
  c.macName = name;
  c.deviceRestarter = restarter === true;
  if (Array.isArray(rows) && rows.length) c.roster = [...(Array.isArray(c.roster) ? c.roster : []), ...rows];
  return c;
}

// What stops setup before anything is written, in words; "" = go on.
function refusal(cfg) {
  if (cfg && typeof cfg === "object" && typeof cfg.watchdogDir === "string" && cfg.watchdogDir) return "This Mac has its own program that restarts agents (config watchdogDir). Set it up from its Control Room window instead.";
  return "";
}

// The start-at-login job (main/loginjob.js): it opens the app, hidden, once at each login. launchd keeps nothing
// alive: a Control Room the user quit stays quit until the next login.
const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function loginPlist({ label, bundle }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array><string>/usr/bin/open</string><string>-g</string><string>-j</string><string>-a</string><string>${xml(bundle)}</string></array>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Background</string>
</dict>
</plist>
`;
}

// <app>/Contents/Resources/app → <app>; "" when the code does not sit inside an app bundle (a source folder).
const bundleOf = (appDir) => { const m = /^(\/.+\.app)\/Contents\/Resources\/app\/?$/.exec(String(appDir || "")); return m ? m[1] : ""; };

// `ps -A -o pid=,args=` → the pids of the app itself running from `bundle`: its own binary with no script after it
// (a hook, the restarter and this command run the same binary as node, with a script path as the first argument).
function appPids(text, bundle) {
  const dir = `${bundle}/Contents/MacOS/`, out = [];
  for (const line of String(text || "").split("\n")) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (!m || !m[2].startsWith(dir)) continue;
    const rest = m[2].slice(dir.length), sp = rest.indexOf(" ");
    if (rest.slice(0, sp < 0 ? rest.length : sp).includes("/")) continue;
    const args = sp < 0 ? "" : rest.slice(sp + 1).trim();
    if (!args || args.startsWith("-")) out.push(Number(m[1]));
  }
  return out;
}

module.exports = { STEPS, tailnetOf, serveOk, serveTaken, nameOf, windowsOf, mergeConfig, refusal, loginPlist, bundleOf, appPids, KEY };
