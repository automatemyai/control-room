"use strict";
// The first-open page's pure parts (SPEC "First open"): which settings Control Room's hooks need, the keeper's tmux
// launch, Claude Code's folder-trust screen, and the config rows that make the keeper an agent. No file or process is
// touched here; main/onboard.js does the reading, writing and running.

// The listening hooks scripts/add-listen-hooks.mjs adds (lib/selfcheck.js LISTEN_WIRING plus PermissionDenied).
const LISTEN_EVENTS = ["PermissionRequest", "StopFailure", "PreCompact", "PostCompact", "SessionStart", "SessionEnd",
  "SubagentStart", "SubagentStop", "PermissionDenied", "PostToolUseFailure"];
const CR_SCRIPT = /cr-[a-z]+\.mjs/;
const KEEPER_KEY = "keeper";

// A shell word: bare when safe, else single-quoted ('\'' for a quote inside).
const shq = (s) => (/^[A-Za-z0-9_./=:@%+-]+$/.test(String(s)) ? String(s) : `'${String(s).replace(/'/g, `'\\''`)}'`);

// The hook command's runner: the app's own binary as node (no Node on the Mac), its path quoted for the space.
const nodeCmd = (execPath) => `ELECTRON_RUN_AS_NODE=1 ${JSON.stringify(String(execPath))}`;

// hooks/settings-snippet.json with {{node}} and {{crDir}} filled in → the parsed object.
function fillSnippet(text, { node, crDir }) {
  const filled = String(text).split("{{node}}").join(node.replace(/["\\]/g, (c) => "\\" + c))
    .split("{{crDir}}").join(String(crDir).replace(/["\\]/g, (c) => "\\" + c));
  return JSON.parse(filled);
}

const scriptsOn = (groups) => new Set((Array.isArray(groups) ? groups : []).flatMap((g) => (g && Array.isArray(g.hooks) ? g.hooks : []))
  .map((h) => (h && typeof h.command === "string" ? (h.command.match(CR_SCRIPT) || [])[0] : null)).filter(Boolean));

// Control Room's hooks added to a user's ~/.claude/settings.json (parsed): each snippet group, less any cr-*.mjs that
// event already runs; a user's own statusLine is kept; then the listening events. An earlier setup's cr-*.mjs written
// with another path (the disk image, macOS's translocated copy, an old folder) is re-pointed at this app's, so no hook
// is left running a script that is gone. Every other key is untouched.
// → { settings (a new object), added: [event names], repointed: count }.
function mergeHooks(settings, snippet, listenCmd) {
  const out = JSON.parse(JSON.stringify(settings && typeof settings === "object" && !Array.isArray(settings) ? settings : {}));
  const hooks = (out.hooks = out.hooks && typeof out.hooks === "object" && !Array.isArray(out.hooks) ? out.hooks : {});
  const added = new Set();
  // Each script's command as this app writes it.
  const want = new Map();
  for (const groups of Object.values((snippet && snippet.hooks) || {})) for (const g of groups || []) for (const h of (g && g.hooks) || []) {
    const m = String(h && h.command).match(CR_SCRIPT);
    if (m) want.set(m[0], h.command);
  }
  const lm = String(listenCmd).match(CR_SCRIPT);
  if (lm && !want.has(lm[0])) want.set(lm[0], listenCmd);
  let repointed = 0;
  const repoint = (h) => {
    const m = h && typeof h.command === "string" ? h.command.match(CR_SCRIPT) : null;
    if (m && want.has(m[0]) && h.command !== want.get(m[0])) { h.command = want.get(m[0]); repointed++; }
  };
  for (const groups of Object.values(hooks)) if (Array.isArray(groups)) for (const g of groups) if (g && Array.isArray(g.hooks)) g.hooks.forEach(repoint);
  if (out.statusLine && snippet && snippet.statusLine && CR_SCRIPT.test(String(out.statusLine.command))) {
    const sm = String(snippet.statusLine.command).match(CR_SCRIPT);
    if (sm) want.set(sm[0], snippet.statusLine.command);
    repoint(out.statusLine);
  }
  const addGroup = (ev, group) => {
    const have = scriptsOn(hooks[ev]);
    const keep = group.hooks.filter((h) => !have.has((String(h.command).match(CR_SCRIPT) || [])[0]));
    if (!keep.length) return;
    if (!Array.isArray(hooks[ev])) hooks[ev] = [];
    hooks[ev].push({ ...group, hooks: keep });
    added.add(ev);
  };
  for (const [ev, groups] of Object.entries((snippet && snippet.hooks) || {})) for (const g of groups) addGroup(ev, g);
  for (const ev of LISTEN_EVENTS) addGroup(ev, { hooks: [{ type: "command", command: listenCmd, timeout: 5, async: true }] });
  if (!out.statusLine && snippet && snippet.statusLine) { out.statusLine = snippet.statusLine; added.add("statusLine"); }
  return { settings: out, added: [...added], repointed };
}

// Every cr-*.mjs the settings run (hooks and statusLine) lives in this app's hooks folder; false when there are none.
// The self-check's wiring row matches the file name only, so a hook left pointing at a disk image would pass it.
function hooksPointAt(settings, appDir) {
  const s = settings && typeof settings === "object" ? settings : {};
  const cmds = [];
  for (const groups of Object.values(s.hooks && typeof s.hooks === "object" ? s.hooks : {})) if (Array.isArray(groups))
    for (const g of groups) for (const h of (g && Array.isArray(g.hooks) ? g.hooks : [])) if (h && typeof h.command === "string" && CR_SCRIPT.test(h.command)) cmds.push(h.command);
  if (s.statusLine && typeof s.statusLine.command === "string" && CR_SCRIPT.test(s.statusLine.command)) cmds.push(s.statusLine.command);
  const dir = `${String(appDir).replace(/\/+$/, "")}/hooks/`;
  return cmds.length > 0 && cmds.every((c) => c.includes(dir));
}

// The app is running from a place that goes away: its disk image (/Volumes/…) or the read-only copy macOS makes of an
// app opened straight from Downloads (…/AppTranslocation/…). Hooks and the keeper's guide written from there point at
// nothing once it's gone, so the first-open page asks for Applications first.
const runsFromTempPlace = (appDir) => /^\/Volumes\//.test(String(appDir)) || /\/AppTranslocation\//.test(String(appDir));

// The keeper folder's CLAUDE.md (written once, never over the user's): Claude Code reads it at every start, so a keeper
// started by hand, or after its chat is cleared, still finds its guide.
const keeperClaudeMd = (appDir) => `# Control Room keeper

You are the keeper of Control Room on this Mac. Before helping, read ${appDir}/src/keeper/README.md in full; it is your
guide to everything the user asks about Control Room.
`;

// Claude Code's "do you trust this folder" screen (measured 2026-12-04 on 2.1.322). Its cursor starts on "No, exit",
// so Yes is Down then Enter; Enter alone would quit.
const isTrustScreen = (screen) => /Accessing workspace:/.test(String(screen)) && /Yes, I trust this folder/.test(String(screen));
const TRUST_KEYS = [["Down"], ["Enter"]];

// The keys that move the trust screen's cursor to "Yes, I trust this folder" and press it, read from the screen
// itself (the cursor line carries ❯), so a reordered menu is never answered blind. null = the screen doesn't say.
// The options are the unbroken run of lines around the Yes line, numbered ("❯ 1. No, exit", 2.1.322) or bare
// ("❯ No, exit", seen 2026-12-14); the hint line under them stands a blank line away.
function trustKeys(screen) {
  if (!isTrustScreen(screen)) return null;
  const lines = String(screen).split("\n");
  const yesLine = lines.findIndex((l) => /^\s*(❯\s*)?(\d+\.\s+)?Yes, I trust this folder\s*$/.test(l));
  if (yesLine < 0) return null;
  let from = yesLine, to = yesLine;
  while (from > 0 && lines[from - 1].trim()) from--;
  while (to < lines.length - 1 && lines[to + 1].trim()) to++;
  const opts = lines.slice(from, to + 1).filter((l) => /^\s*(❯\s*)?(\d+\.\s+)?\S/.test(l) && !/^\s*(Accessing workspace:|\/)/.test(l));
  const cursors = opts.filter((l) => /^\s*❯/.test(l));
  if (cursors.length !== 1) return null;
  const at = opts.indexOf(cursors[0]), yes = opts.indexOf(lines[yesLine]);
  const step = yes > at ? "Down" : "Up";
  return [...Array.from({ length: Math.abs(yes - at) }, () => [step]), ["Enter"]];
}

// Claude Code's input box, waiting: a ❯ line between two rules (measured 2026-12-07 on 2.1.322). A menu's cursor
// ("❯ 1. …") and the trust screen are not it, so a first-run picker is never taken for a started agent.
function isInputScreen(screen) {
  const lines = String(screen || "").split("\n");
  if (isTrustScreen(screen)) return false;
  const rule = (l) => /^\s*─{8,}/.test(l || "");
  for (let i = 1; i < lines.length; i++) {
    if (!/^\s*❯(\s|$)/.test(lines[i]) || /^\s*❯\s*\d+\./.test(lines[i]) || !rule(lines[i - 1])) continue;
    if (lines.slice(i + 1).some(rule)) return true;
  }
  return false;
}

// The keeper's first words: read its guide, then greet the user.
const keeperPrompt = (appDir) => `Read ${appDir}/src/keeper/README.md in full, then greet me and ask what I'd like to set up first.`;

// One agent's tmux launch: a new session (or a window in the agents' session when it exists) named by its key, in its
// own folder, running claude by its absolute path: resume a session id → --resume <id> (that agent's own chat);
// resume true → --continue (the newest chat in the folder: only right when one agent lives there); else a first prompt
// when given. → tmux argument list.
// name: the roster's session name (agents.js sessionName), passed as --name so listings and the Claude app show it.
// env / settings: the row's launch profile (launchLine).
// rc: started linked to Remote Control under its name (SPEC "Remote Control": the user's choice says so).
function agentLaunch({ claude, key, session, exists, cwd, resume, prompt, name, env, settings, rc }) {
  const bin = launchLine({ claude, name, env, settings }) + (rc ? ` --remote-control${name ? ` ${shq(name)}` : ""}` : "");
  const cmd = typeof resume === "string" ? `${bin} --resume ${shq(resume)}` : resume ? `${bin} --continue` : prompt ? `${bin} ${shq(prompt)}` : bin;
  return exists
    ? ["new-window", "-d", "-t", `=${session}:`, "-n", key, "-c", cwd, cmd]
    : ["new-session", "-d", "-s", session, "-n", key, "-c", cwd, cmd];
}

// claude's command line up to its own flags: `/usr/bin/env NAME=v …` for the row's launch env (markers the project's
// hooks know it by; a plain prefix, so it holds in a new window, a respawned pane and a line typed into a shell pane
// alike), then claude, --name and --settings <file>. Values are plain words (agents.js launchEnv), quoted anyway.
function launchLine({ claude, name, env, settings }) {
  const pairs = env && typeof env === "object" ? Object.entries(env).filter(([k, v]) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k) && typeof v === "string" && /^[\w.-]{1,40}$/.test(v)) : [];
  return [...(pairs.length ? ["/usr/bin/env", ...pairs.map(([k, v]) => shq(`${k}=${v}`))] : []), shq(claude),
    ...(name ? ["--name", shq(name)] : []), ...(settings ? ["--settings", shq(settings)] : [])].join(" ");
}

// config launchSettings → the argv that prints one agent's --settings file: each "{KEY}" becomes its key in upper case.
const settingsArgv = (template, key) => (Array.isArray(template) && template.length ? template.map((a) => a.split("{KEY}").join(String(key).toUpperCase())) : null);

// An agent's PATH, set on the tmux command that starts it: tmux gives a new window the PATH of the tmux command (it
// ignores -e PATH=, measured on 3.7c), and an app opened from Finder has launchd's bare PATH, so without this an
// agent would miss git, node and Homebrew's tools. Claude's own folder, the user's and Homebrew's usual folders, then the app's PATH, each once.
function agentPath({ claude, home, envPath }) {
  const dirs = [claude ? claude.replace(/\/[^/]*$/, "") : "", home ? `${home}/.local/bin` : "", "/opt/homebrew/bin",
    "/opt/homebrew/sbin", "/usr/local/bin", ...String(envPath || "").split(":"), "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
  return [...new Set(dirs.filter((d) => d.startsWith("/")))].join(":");
}

// The keeper's first launch (the first-open page's Start).
const keeperLaunch = ({ claude, appDir, session, exists, cwd, name = "Keeper", env, settings }) =>
  agentLaunch({ claude, key: KEEPER_KEY, session, exists, cwd, prompt: keeperPrompt(appDir), name, env, settings });

// Where the keeper lives, as its roster row names it: under home, so the row means the same on any Mac.
const KEEPER_DIR = "~/.control-room/keeper";

// The config with the keeper as an agent (with its folder, so it has a Start button) and as the keeper. A roster row
// already named keeper is kept as it is.
function withKeeper(config) {
  const c = config && typeof config === "object" && !Array.isArray(config) ? { ...config } : {};
  const roster = Array.isArray(c.roster) ? c.roster.slice() : [];
  if (!roster.some((r) => r && r.key === KEEPER_KEY)) roster.push({ key: KEEPER_KEY, name: "Keeper", dir: KEEPER_DIR });
  c.roster = roster;
  if (!c.keeper) c.keeper = KEEPER_KEY;
  return c;
}

// The page shows until the config names a keeper.
const needsOnboarding = (config) => !(config && typeof config.keeper === "string" && config.keeper);

// Claude Code's binaries, in the order to look (signalcheck findBin, then PATH). The self-updating copy Anthropic's
// installer puts at ~/.local/bin/claude goes first only when ~/.claude.json says that is how it was installed
// (installMethod "native"): a Mac with both runs the npm copy until the switch, and the stale native one never wins.
function claudeBins(home, claudeJson) {
  const native = `${home}/.local/bin/claude`;
  const usual = ["/opt/homebrew/bin/claude", "/usr/local/bin/claude", native, `${home}/.claude/local/claude`];
  return claudeJson && claudeJson.installMethod === "native" ? [native, ...usual.filter((p) => p !== native)] : usual;
}

// Whether the found Claude Code keeps itself up to date (field report 2026-12-08: a stale copy stopped lanes with
// "too old"). realBin: the found binary with links followed (null: none); claudeJson: ~/.claude.json's install keys;
// env: the app's. → { ok, why: null | "missing" | "npm" | "off" | "other" }. npm: installed with npm (updates only by
// hand); off: updates turned off (DISABLE_AUTOUPDATER, or autoUpdates false on a copy that is not the protected native one);
// other: anything else that is not the native install (a Homebrew cask, a copy put there by hand).
function installState({ realBin, claudeJson, env, home }) {
  const j = claudeJson || {};
  if (!realBin) return { ok: false, why: "missing" };
  if (/\/node_modules\/@anthropic-ai\/claude-code\//.test(realBin)) return { ok: false, why: "npm" };
  const native = j.installMethod === "native" || (!!home && realBin.startsWith(`${home}/.local/share/claude/`));
  if (!native) return { ok: false, why: "other" };
  if (env && env.DISABLE_AUTOUPDATER) return { ok: false, why: "off" };
  if (j.autoUpdates === false && !j.autoUpdatesProtectedForNative) return { ok: false, why: "off" };
  return { ok: true, why: null };
}

module.exports = { claudeBins, installState, hooksPointAt, runsFromTempPlace, keeperClaudeMd, LISTEN_EVENTS, KEEPER_KEY, TRUST_KEYS, trustKeys, isInputScreen, shq, nodeCmd, fillSnippet, mergeHooks, isTrustScreen, keeperPrompt, agentLaunch, launchLine, settingsArgv, agentPath, keeperLaunch, KEEPER_DIR, withKeeper, needsOnboarding };
