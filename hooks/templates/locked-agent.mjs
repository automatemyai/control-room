#!/usr/bin/env node
// Template "lockedAgent" (keeper hook-templates.md), on PreToolUse (`*`) and PostToolUse (`SendMessage`): one named
// agent runs LOCKED. Every tool call it makes is refused unless the config names it: the tool, the shell command, the
// file, the message. Every other agent passes untouched. For an agent that works alone on a narrow job (a fixer that
// checks a feed and makes small safe fixes, a watcher that only reads and reports): it may do A, B and C, and nothing
// else, even when it is wrong about what it should do.
//
// WHY AN ALLOWLIST. A list of what to refuse misses shapes nobody thought of (`git -c … commit`, `&>` redirects,
// `find -delete`, a runner script that runs any script). So a tool, a command and a path are refused unless listed.
// Aimed at the accident, not a determined attacker; Claude Code's own permission rules stay the first layer.
//
// FAILS CLOSED, for the locked agent only: an unreadable call, an error inside the hook or the hook's own time limit
// refuses the call when the session was started with one of `envAgents` set to 1 for the locked agent.
// The template is still off while config `hookTemplates.lockedAgent` is off (the two switches, like every template).
//
// Options (lists replace the defaults; regexes are JavaScript source strings):
//   agent: "FIXER" (required)            the locked agent's key
//   envAgents: { "<ENV>": "FIXER" }      a session started with that variable set to 1 is that agent (survives /clear)
//   project: "<abs dir>"                 relative paths, git and the queue are read here (default the call's cwd)
//   say: "<sentence>"                    added to every refusal (where its rules are written down)
//   tools: [names]                       default Read Glob Grep Edit Write MultiEdit Bash SendMessage TodoWrite ToolSearch
//                                        TaskCreate TaskUpdate TaskList TaskGet
//   readCommands: [names]                shell commands allowed with any arguments (default a read-only list)
//   gitReads: [subcommands]              git subcommands allowed (default status diff log show ls-files grep blame …);
//                                        only -C <dir> and --no-pager may come before one
//   findBad: [args]                      find arguments refused (default -delete -exec -execdir -ok -okdir -fprint …)
//   sedRead: true                        sed allowed as `sed -n` without -i (false: sed refused)
//   commands: [{ prefix: [re…], args?: re, noArgs?: [re…], needArgs?: [re…], maxArgs? }]
//       a command whose first words fully match `prefix` word by word; every remaining word must match `args` (when
//       set), none may match a `noArgs` entry, each `needArgs` entry must match one, at most `maxArgs` remain.
//   commandsSay: "<what it may run>"     named when a command is not on the list
//   exact: [{ words: [w…], cd?: "<dir>", args: [re…], extra?: re, once?: [re…], minArgs?, maxArgs?,
//             pairs?: [{ extra: re, first: re }] }]
//       a whole call of one script in exactly its shape: nothing chained, no redirect, no $, no backslash, no backtick.
//       `cd <dir> && ` may come first. Positional args match `args` in order; any after them must match `extra`;
//       a `once` pattern may match at most one of them; a `pairs` extra is allowed only when the first arg matches.
//   files: { scratch?: [prefixes], writable?: [re], editable?: [re], shrinkOnly?: [re], protected?: [re] }
//       paths relative to the project. scratch (absolute prefixes, default the Claude temp folders) and writable: always
//       allowed. Otherwise the path must match an `editable` entry; a `shrinkOnly` file takes only an Edit that removes
//       lines; a `protected` one is refused. Default: scratch only.
//   busy: { holds?: "<file-holds.json>", queueDir?, queueSkip?: re, gitDirty?: true }
//       an editable file is refused when another agent is mid-work on it: it differs from HEAD (gitDirty) and the
//       fileHolds state does not say the locked agent holds it; or a queue file's first line lists it after `files:`.
//   sizeCap: { lines, under?: "<prefix>" }  refused once the agent's held, unshipped files under `under` pass `lines`
//   messages: { always?: [names], lanes?: { "<letter>": "<session name>" }, mustStart?, keyRe?, oncePerKey?: true,
//               nightCap?, night?: [20, 7], windowHours?: 12, exemptRe?, wakesFile? }
//       a send goes to an `always` name freely; to a lane only by its session name, starting with `mustStart`, naming
//       an item matching `keyRe`, once per item, and at most `nightCap` per lane in the night hours unless `exemptRe`
//       matches. PostToolUse records only a DELIVERED send. No `messages` option: every send is refused.
// Who the agent is: file-holds.mjs agentOf (envAgents, else the registry row on this TMUX_PANE or session id).
//
// CR_CONFIG_FILE, CR_REGISTRY_FILE, CR_HOOK_STATE as the other templates (tests).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { HOME, deny, optionsFor, regex } from "./_lib.mjs";
import { agentOf } from "./file-holds.mjs";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../../src/lib/home.js"); // the app's home folder (src/lib/home.js)

const ID = "lockedAgent";
const TOOLS = ["Read", "Glob", "Grep", "Edit", "Write", "MultiEdit", "Bash", "SendMessage", "TodoWrite", "ToolSearch",
  "TaskCreate", "TaskUpdate", "TaskList", "TaskGet"];
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const READ_CMDS = ["ls", "cat", "head", "tail", "wc", "grep", "rg", "sort", "uniq", "cut", "tr", "diff", "jq", "pwd",
  "date", "echo", "printf", "true", "test", "basename", "dirname", "realpath", "stat", "file", "cd"];
const GIT_READS = ["status", "diff", "log", "show", "ls-files", "grep", "blame", "rev-parse", "cat-file", "shortlog"];
const FIND_BAD = ["-delete", "-exec", "-execdir", "-ok", "-okdir", "-fprint", "-fprint0", "-fprintf", "-fls"];
const SCRATCH = ["/private/tmp/claude-", "/tmp/claude-"];
const SAFE_REDIRECTS = /(\d?>&\d|\d?>\s*\/dev\/null|&>\s*\/dev\/null)/g;
const SEPARATORS = new Set([";", "&&", "||", "|", "&", "\n"]);

const list = (v, d) => (Array.isArray(v) && v.every((x) => typeof x === "string") ? v : d);
// A configured pattern that will not compile, is over _lib's 500-character cap, or a pattern list that is not a list
// of strings REFUSES the call: dropping it would let through exactly what the list was written to keep out (the
// protected list of 635 characters that vanished, 2026-12-16).
class BadPattern extends Error {}
const rx = (s, flags = "") => {
  const r = regex(s, flags);
  if (!r) throw new BadPattern(`its configured pattern ${JSON.stringify(String(s).slice(0, 60))}${String(s).length > 60 ? "…" : ""} does not compile or is over 500 characters (split it)`);
  return r;
};
const res = (v) => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) throw new BadPattern("a configured pattern list is not a list of strings");
  return v.map((s) => rx(s));
};
// The whole word matches (anchored, so "a|ab" against "ab" is a match).
const full = (re, s) => new RegExp(`^(?:${re.source})$`, re.flags.replace("g", "")).test(String(s));
const readJson = (f, d) => { try { const v = JSON.parse(readFileSync(f, "utf8")); return v && typeof v === "object" ? v : d; } catch { return d; } };
const git = (dir, args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 3000,
  stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } });

// A path with every symlink in its longest existing folder resolved (the file itself may not exist yet).
export function realish(p) {
  let head = resolve(p), tail = "";
  for (;;) {
    try { return join(realpathSync(head), tail); } catch { /* go up */ }
    const up = dirname(head);
    if (up === head) return resolve(p);
    tail = tail ? join(basename(head), tail) : basename(head);
    head = up;
  }
}
const projectDir = (opts, cwd) => realish(typeof opts.project === "string" && isAbsolute(opts.project) ? opts.project : (cwd || process.cwd()));
export function rel(project, p) {
  const a = realish(isAbsolute(p) ? p : join(project, p));
  const root = project.endsWith(sep) ? project : project + sep;
  return a.startsWith(root) ? a.slice(root.length) : a;
}
const fromProject = (project, p) => (isAbsolute(p) ? p : join(project, p));

// ---------- shell ----------

// A command → tokens: words with quotes removed, and operator runs (; & | < > ( ) and newline) as their own tokens.
export function tokens(cmd) {
  const out = [];
  let word = "", has = false, q = null;
  const endWord = () => { if (has) out.push({ w: word }); word = ""; has = false; };
  const s = String(cmd || "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === q) q = null;
      else if (c === "\\" && q === '"' && i + 1 < s.length) word += s[++i];
      else word += c;
      continue;
    }
    if (c === "'" || c === '"') { q = c; has = true; continue; }
    if (c === "\\" && i + 1 < s.length) { word += s[++i]; has = true; continue; }
    if (c === " " || c === "\t") { endWord(); continue; }
    if (c === "\n") { endWord(); out.push({ op: "\n" }); continue; }
    if (";&|<>()".includes(c)) {
      endWord();
      let op = c;
      while (i + 1 < s.length && ";&|<>()".includes(s[i + 1])) op += s[++i];
      out.push({ op });
      continue;
    }
    word += c; has = true;
  }
  if (q) return null;
  endWord();
  return out;
}

function gitRefusal(args, opts) {
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) {
    if (args[i] === "-C") i += 2;
    else if (args[i] === "--no-pager") i += 1;
    else return `git option ${args[i]} is refused`;
  }
  const sub = i < args.length ? args[i] : "";
  return list(opts.gitReads, GIT_READS).includes(sub) ? null : `\`git ${sub}\` is refused: only git reads`;
}

// A listed command: [matched?, refusal]. matched = a prefix fit; refusal = its arguments did not.
function commandFit(words, c) {
  const prefix = res(c.prefix);
  if (!prefix.length || prefix.length !== list(c.prefix, []).length || words.length < prefix.length) return [false];
  if (!prefix.every((re, i) => full(re, words[i]))) return [false];
  const rest = words.slice(prefix.length), shown = "`" + words.slice(0, prefix.length).join(" ") + "`";
  const args = c.args ? rx(c.args) : null;
  if (Number.isInteger(c.maxArgs) && rest.length > c.maxArgs) return [true, `${shown} takes at most ${c.maxArgs} more words`];
  if (c.args && (!args || !rest.every((a) => full(args, a)))) return [true, `${shown} is allowed only with its listed arguments`];
  for (const re of res(c.noArgs)) { const bad = rest.find((a) => full(re, a)); if (bad !== undefined) return [true, `${shown} ${bad} is refused`]; }
  for (const re of res(c.needArgs)) if (!rest.some((a) => full(re, a))) return [true, `${shown} needs ${re.source}`];
  return [true, null];
}

export function segmentRefusal(words, opts) {
  if (!words.length) return null;
  if (words[0].includes("=") && !words[0].startsWith("-")) return "an environment assignment in front of a command is refused";
  const [cmd, ...args] = words;
  if (list(opts.readCommands, READ_CMDS).includes(cmd)) return null;
  if (cmd === "find") {
    const bad = list(opts.findBad, FIND_BAD).filter((b) => args.includes(b)).sort()[0];
    return bad ? `find ${bad} is refused` : null;
  }
  if (cmd === "sed" && opts.sedRead !== false) {
    if (args.some((a) => a.startsWith("-i") || a === "--in-place") || !args.some((a) => a.startsWith("-n"))) return "sed is allowed only as `sed -n` (read)";
    return null;
  }
  if (cmd === "git") return gitRefusal(args, opts);
  for (const c of Array.isArray(opts.commands) ? opts.commands : []) {
    if (!c || typeof c !== "object") continue;
    const [hit, why] = commandFit(words, c);
    if (hit) return why;
  }
  const what = typeof opts.commandsSay === "string" && opts.commandsSay ? ` (${opts.commandsSay})` : "";
  return `\`${cmd}\` is not on ${opts.agent}'s command list${what}`;
}

// One listed script in exactly its shape, nothing riding along.
export function exactFit(cmd, e) {
  if (!e || typeof e !== "object" || !Array.isArray(e.words) || !e.words.length) return false;
  let body = String(cmd).trim();
  if (typeof e.cd === "string" && e.cd && body.startsWith(`cd ${e.cd} && `)) body = body.slice(`cd ${e.cd} && `.length);
  if (/[;&|<>`$\n\\]/.test(body)) return false;
  const t = tokens(body);
  if (!t || t.some((x) => x.op)) return false;
  const words = t.map((x) => x.w);
  if (!e.words.every((w, i) => words[i] === w)) return false;
  const a = words.slice(e.words.length);
  const pos = list(e.args, []).map((s) => rx(s));
  if (pos.some((re) => !re)) return false;
  const min = Number.isInteger(e.minArgs) ? e.minArgs : pos.length;
  if (a.length < min || (Number.isInteger(e.maxArgs) && a.length > e.maxArgs)) return false;
  if (!pos.every((re, i) => i >= a.length || full(re, a[i]))) return false;
  const more = a.slice(pos.length);
  if (more.length) {
    const extra = e.extra ? rx(e.extra) : null;
    if (!extra || !more.every((w) => full(extra, w))) return false;
  }
  if (res(e.once).some((re) => more.filter((w) => full(re, w)).length > 1)) return false;
  for (const p of Array.isArray(e.pairs) ? e.pairs : []) {
    const x = p && rx(p.extra), f = p && rx(p.first);
    if (!x || !f) return false;
    if (more.some((w) => full(x, w)) && !full(f, a[0] || "")) return false;
  }
  return true;
}

export function bashRefusal(cmd, opts) {
  if ((Array.isArray(opts.exact) ? opts.exact : []).some((e) => exactFit(cmd, e))) return null;
  if (/`|\$\(|<\(|>\(/.test(cmd)) return "command substitution is refused";
  const t = tokens(String(cmd).replace(SAFE_REDIRECTS, " "));
  if (!t) return "the command could not be parsed";
  let seg = [];
  for (const x of [...t, { op: ";" }]) {
    if (x.w !== undefined) { seg.push(x.w); continue; }
    if (SEPARATORS.has(x.op)) {
      const why = segmentRefusal(seg, opts);
      if (why) return why;
      seg = [];
    } else if (/[<>]/.test(x.op)) return `a shell redirect (${x.op}) is refused: edit files with Edit`;
    else return `the shell operator ${x.op} is refused`;
  }
  return null;
}

// ---------- files ----------

export function shrinkOnly(old, neu) {
  const o = String(old).split("\n").map((l) => l.trim()).filter(Boolean).map((l) => l.replace(/,$/, ""));
  const n = String(neu).split("\n").map((l) => l.trim()).filter(Boolean).map((l) => l.replace(/,$/, ""));
  return String(neu).length < String(old).length && n.every((l) => o.includes(l));
}

const holdsOf = (opts, project) => {
  const b = opts.busy && typeof opts.busy === "object" ? opts.busy : {};
  return typeof b.holds === "string" && b.holds ? readJson(fromProject(project, b.holds), {}) : {};
};

export function busyRefusal(r, opts, project) {
  const b = opts.busy && typeof opts.busy === "object" ? opts.busy : null;
  if (!b) return null;
  const me = String(opts.agent).toUpperCase();
  if (String((holdsOf(opts, project)[r] || {}).lane || "").toUpperCase() === me) return null;
  if (typeof b.queueDir === "string" && b.queueDir) {
    const dir = fromProject(project, b.queueDir), skip = b.queueSkip ? rx(b.queueSkip) : null;
    let names = [];
    try { names = readdirSync(dir).sort(); } catch { /* no queue */ }
    const esc = r.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const claim = new RegExp("files:[^|]*(^|[\\s,])" + esc + "([\\s,|]|$)");
    for (const name of names) {
      if (!name.endsWith(".md") || (skip && skip.test(name))) continue;
      let header = "";
      try { header = readFileSync(join(dir, name), "utf8").split("\n")[0]; } catch { continue; }
      if (claim.test(header)) return `${r} is claimed by the queued entry ${name}: escalate to that agent, it is frozen until it ships`;
    }
  }
  if (b.gitDirty === false || !existsSync(join(project, r))) return null;
  let out;
  try { out = git(project, ["status", "--porcelain", "--", r]); } catch { return `could not read git status for ${r}`; }
  return out.trim() ? `${r} has unshipped changes by another session (an agent is mid-work on it): escalate to its owner` : null;
}

export function sizeRefusal(opts, project) {
  const cap = opts.sizeCap && typeof opts.sizeCap === "object" ? opts.sizeCap : null;
  if (!cap || !(Number(cap.lines) > 0)) return null;
  const me = String(opts.agent).toUpperCase(), under = typeof cap.under === "string" ? cap.under : "";
  const mine = Object.entries(holdsOf(opts, project))
    .filter(([p, h]) => String((h || {}).lane || "").toUpperCase() === me && p.startsWith(under)).map(([p]) => p);
  if (!mine.length) return null;
  let total = 0;
  try {
    for (const l of git(project, ["diff", "--numstat", "HEAD", "--", ...mine]).split("\n")) {
      const [a, d] = l.split("\t");
      if (/^\d+$/.test(a) && /^\d+$/.test(d)) total += Number(a) + Number(d);
    }
    const tracked = new Set(git(project, ["ls-files", "--", ...mine]).split(/\s+/).filter(Boolean));
    for (const p of mine) {
      if (tracked.has(p)) continue;
      try { total += readFileSync(join(project, p), "utf8").split("\n").filter((x, i, all) => i < all.length - 1 || x).length; } catch { /* gone */ }
    }
  } catch { return "could not measure your unshipped changes"; }
  return total > Number(cap.lines)
    ? `your unshipped changes are ${total} lines, past the ${cap.lines}-line limit: hand this to the owning agent (or wait until earlier work ships)`
    : null;
}

export function editRefusal(tool, ti, opts, project) {
  const path = ti.file_path || ti.notebook_path;
  if (!path || typeof path !== "string") return "no file path in the call";
  const f = opts.files && typeof opts.files === "object" ? opts.files : {};
  const r = rel(project, path);
  if (list(f.scratch, SCRATCH).some((s) => r.startsWith(s))) return null;
  if (r.startsWith("/")) return `${path} is outside the project`;
  if (res(f.writable).some((re) => re.test(r))) return null;
  if (!res(f.editable).some((re) => re.test(r))) return `${r} is not a file ${opts.agent} may edit`;
  if (res(f.shrinkOnly).some((re) => re.test(r))) {
    if (tool !== "Edit" || !shrinkOnly(ti.old_string || "", ti.new_string || "")) return `${r} may only SHRINK: an Edit whose new text drops lines`;
  } else if (res(f.protected).some((re) => re.test(r))) return `${r} is protected: escalate it to the owning agent`;
  return busyRefusal(r, opts, project) || sizeRefusal(opts, project);
}

// ---------- messages ----------

const stripRef = (to) => String(to || "").trim().replace(/\s*\[[0-9A-Za-z_-]+\]$/, "");
export function laneOf(to, m) {
  const t = stripRef(to), lanes = m.lanes && typeof m.lanes === "object" ? m.lanes : {};
  const x = /^([A-Za-z])(\s*:.*)?$/.exec(t);
  return x && lanes[x[1].toUpperCase()] ? x[1].toUpperCase() : t.toUpperCase();
}
const hourOf = (ts) => new Date(ts).getHours();
export function inNight(ts, m) {
  const [from, to] = Array.isArray(m.night) && m.night.length === 2 ? m.night.map(Number) : [20, 7];
  const h = hourOf(ts);
  return from > to ? h >= from || h < to : h >= from && h < to;
}
const wakesFile = (m, project) => (typeof m.wakesFile === "string" && m.wakesFile ? fromProject(project, m.wakesFile)
  : join(process.env.CR_HOOK_STATE || join(crHome(HOME), "hook-state"), ID, "wakes.json"));
const textOf = (ti) => (typeof ti.message === "string" ? ti.message : JSON.stringify(ti.message ?? ""));

export function messageRefusal(to, message, opts, project, now = Date.now(), wakes = null) {
  const m = opts.messages && typeof opts.messages === "object" ? opts.messages : null;
  if (!m) return `${opts.agent} sends no messages`;
  const lane = laneOf(to, m), lanes = m.lanes && typeof m.lanes === "object" ? m.lanes : {};
  if (list(m.always, []).some((n) => String(n).toUpperCase() === lane)) return null;
  if (!lanes[lane]) return `${opts.agent} messages only ${[...list(m.always, []), ...Object.values(lanes)].join(", ") || "nobody"}, not ${JSON.stringify(to)}`;
  if (/^[A-Za-z]$/.test(stripRef(to))) return `no session is named ${JSON.stringify(to)}: address it by its session name, ${JSON.stringify(lanes[lane])}`;
  const must = typeof m.mustStart === "string" ? m.mustStart : "";
  if (must && !String(message || "").trimStart().toUpperCase().startsWith(must.toUpperCase())) return `a message that does not start with ${must} wakes nobody: record it and send nothing`;
  const keyRe = m.keyRe ? rx(m.keyRe) : null;
  if (!keyRe) return null;
  const key = keyRe.exec(message || "");
  if (!key) return `the message must name its item (${m.keyRe})`;
  const w = wakes || readJson(wakesFile(m, project), { keys: [], lanes: {} });
  if (m.oncePerKey !== false && list(w.keys, []).includes(key[0])) return `${key[0]} was already sent: never twice for one item`;
  const cap = Number(m.nightCap);
  if (cap > 0 && inNight(now, m)) {
    const windowMs = (Number(m.windowHours) > 0 ? Number(m.windowHours) : 12) * 3600_000;
    const recent = ((w.lanes || {})[lane] || []).filter((t) => inNight(t * 1000, m) && now - t * 1000 < windowMs);
    const exempt = m.exemptRe ? rx(m.exemptRe, "i") : null;
    if (recent.length >= cap && !(exempt && exempt.test(message || ""))) return `${lanes[lane]} already had ${cap} wakes tonight: record the item, it waits for the morning`;
  }
  return null;
}

export function sendSucceeded(r) {
  if (r && typeof r === "object") return r.success === true;
  try { return JSON.parse(r).success === true; } catch { return false; }
}

function recordWake(to, message, m, project, now) {
  const key = rx(m.keyRe).exec(message)[0], file = wakesFile(m, project);
  const w = readJson(file, { keys: [], lanes: {} });
  w.keys = [...list(w.keys, []), key].slice(-500);
  w.lanes = w.lanes && typeof w.lanes === "object" ? w.lanes : {};
  const lane = laneOf(to, m);
  w.lanes[lane] = [...(Array.isArray(w.lanes[lane]) ? w.lanes[lane] : []), now / 1000].slice(-50);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(w));
  renameSync(tmp, file);
}

// ---------- the hook ----------

export const isLocked = (opts, env, sessionId) => typeof opts.agent === "string" && !!opts.agent &&
  agentOf(opts, env, sessionId) === opts.agent.toUpperCase();
export const lockedByEnv = (opts, env) => typeof opts.agent === "string" && !!opts.agent &&
  Object.entries(opts.envAgents && typeof opts.envAgents === "object" ? opts.envAgents : {})
    .some(([k, v]) => env[k] === "1" && String(v).toUpperCase() === opts.agent.toUpperCase());

export function refusal(input, opts, now = Date.now()) {
  const tool = input.tool_name || "", ti = input.tool_input || {}, project = projectDir(opts, input.cwd);
  if (!list(opts.tools, TOOLS).includes(tool)) return `the ${tool} tool is not on ${opts.agent}'s tool list`;
  if (tool === "SendMessage") return messageRefusal(ti.to, textOf(ti), opts, project, now);
  if (EDIT_TOOLS.has(tool)) return editRefusal(tool, ti, opts, project);
  if (tool === "Bash") return bashRefusal(String(ti.command || ""), opts);
  return null;
}

const refuse = (opts, why) => deny(`Refused (${opts.agent} is locked): ${why}.` +
  (typeof opts.say === "string" && opts.say ? " " + opts.say : "") + " A change you cannot make under its rules goes to the owning agent.");

export function decide(input, opts, env = process.env, now = Date.now()) {
  if (!isLocked(opts, env, input.session_id)) return null;
  if (input.hook_event_name === "PostToolUse") {
    const ti = input.tool_input || {}, m = opts.messages && typeof opts.messages === "object" ? opts.messages : null;
    const key = m && m.keyRe ? rx(m.keyRe) : null;
    if (input.tool_name === "SendMessage" && key && (m.lanes || {})[laneOf(ti.to, m)] && key.test(textOf(ti)) && sendSucceeded(input.tool_response)) {
      recordWake(ti.to, textOf(ti), m, projectDir(opts, input.cwd), now);
    }
    return null;
  }
  if (input.hook_event_name && input.hook_event_name !== "PreToolUse") return null;
  let why;
  try { why = refusal(input, opts, now); } catch (e) { if (!(e instanceof BadPattern)) throw e; why = e.message; }
  return why ? refuse(opts, why) : null;
}

// Its own CLI half: like _lib main, but a broken call, an error or the time limit REFUSES for the locked agent.
function run() {
  let self = "", ran = "";
  try { self = realpathSync(fileURLToPath(import.meta.url)); ran = realpathSync(process.argv[1] || ""); } catch { return; }
  if (self !== ran) return;
  let opts = null;
  try { opts = optionsFor(JSON.parse(readFileSync(process.env.CR_CONFIG_FILE || join(crHome(HOME), "config.json"), "utf8")), ID); } catch { /* off */ }
  if (!opts) { process.stdin.resume(); process.stdin.on("end", () => process.exit(0)); return; }
  const closed = (why) => { process.stdout.write(JSON.stringify(refuse(opts, why)) + "\n"); process.exit(0); };
  const bail = setTimeout(() => (lockedByEnv(opts, process.env) ? closed("the guard ran out of time") : process.exit(0)), 4500);
  bail.unref();
  const chunks = [];
  process.stdin.on("data", (c) => chunks.push(c));
  process.stdin.on("end", () => {
    let input;
    try { input = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch {
      return lockedByEnv(opts, process.env) ? closed("an unreadable call") : process.exit(0);
    }
    try {
      const out = decide(input, opts);
      if (out) process.stdout.write(JSON.stringify(out) + "\n");
    } catch {
      let locked = lockedByEnv(opts, process.env);
      try { locked = locked || isLocked(opts, process.env, input.session_id); } catch { /* as by env */ }
      if (locked && input.hook_event_name !== "PostToolUse") return closed("the guard hit an error");
    }
    process.exit(0);
  });
}
run();
