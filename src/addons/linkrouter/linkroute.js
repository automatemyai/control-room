"use strict";
// Which Dia profile a link opens in (SPEC "Links"). A rule's `space` is the Dia profile's name: the profile picks the
// login. The rules are the user's own (config `linkRules`, main/config.js); none → every link opens the way any link
// does (the default browser). No Arc anywhere (it is being shut down).
// 🚨 Only http(s) links, and the script gets the URL and the space as arguments (argv), never spliced into its text.

// The user's rows → rules: { host (exact host or any subdomain of it, any case), space (the Dia profile's name) }.
// A bad row is dropped. A space name is what the laptop's script accepts (lib/laptop.js): letters, digits, space, . and -.
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const SPACE = /^[A-Za-z0-9 .-]{1,60}$/;
function parseLinkRules(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((r) => {
    const host = r && typeof r.host === "string" ? r.host.trim().toLowerCase() : "";
    const space = r && typeof r.space === "string" ? r.space.trim() : "";
    return HOST.test(host) && host.length <= 253 && SPACE.test(space) ? [{ host, space }] : [];
  });
}

function hostOf(url) {
  try {
    const u = new URL(String(url));
    return /^https?:$/.test(u.protocol) ? u.hostname.toLowerCase() : null;
  } catch { return null; }
}

// The space for a link, or null (no rule, or not an http(s) link).
function spaceFor(url, rules = []) {
  const h = hostOf(url);
  if (!h) return null;
  const r = rules.find((x) => h === x.host || h.endsWith("." + x.host));
  return r ? r.space : null;
}

// Dia, by JXA: a rule's space name is the
// profile's name (any case). Dia's dictionary: windows[0].profiles, byName, focus(), tabs.push
// (shape read from github.com/JonLaliberte/dia-mcp src/dia.ts, 2026-11-13; not yet run on the laptop). No such profile
// → it throws, and the caller falls back. Run as `osascript -l JavaScript -e <line>… <url> <profile>`.
// 🚨 No single quote in any line: the laptop's script wraps each one in '…'.
const DIA_SCRIPT = [
  "function run(argv) {",
  "const u = argv[0], s = argv[1].toLowerCase(), dia = Application(\"Dia\");",
  "if (dia.windows.length === 0) { dia.activate(); delay(2); }",
  "const win = dia.windows[0], n = win.profiles.name().find((x) => x.toLowerCase() === s);",
  "if (!n) throw new Error(\"no Dia profile \" + s);",
  "const p = win.profiles.byName(n);",
  "p.focus(); p.tabs.push(dia.Tab({ url: u })); dia.activate();",
  "}",
];

// The osascript argv for a link with a rule (its space name = the Dia profile's name); null when it has none.
function diaArgs(url, rules = []) {
  const s = spaceFor(url, rules);
  if (!s) return null;
  return ["-l", "JavaScript", ...DIA_SCRIPT.flatMap((l) => ["-e", l]), String(url), s];
}

const api = { parseLinkRules, hostOf, spaceFor, diaArgs, DIA_SCRIPT };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRLinkRoute = api;
