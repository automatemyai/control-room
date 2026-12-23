#!/usr/bin/env node
// cr-report: the keeper's line to Control Room's maker (SPEC "Report line"; guide src/keeper/feedback.md). Not a hook.
// Two steps, so a send always follows a draft the user was shown:
//
//   cr-report draft "<title>" "<what happened>" [--kind bug|idea|question]   saves a draft, prints exactly what would go
//   cr-report show <id>                                                       prints it again
//   cr-report send <id>                                                       sends it; ONLY after the user's yes
//   cr-report delete <id>                                                     the user said no
//   cr-report list                                                            drafts and sent reports on this Mac
//
// Exit 0: done. Exit 1: refused, the reason on stderr. Exit 2: not sent (no line yet, or no answer); the draft is kept.
// It holds no key: it POSTs to a relay, which files the report in the maker's private queue. What it sends is the
// draft's words and five facts (app version, macOS, Claude Code, chip, a random install id). Anything that looks like
// a secret, an email address or the user's home folder name is removed when the draft is saved and again before it goes.

import fs from "node:fs";
import { join, dirname } from "node:path";
import { homedir, userInfo } from "node:os";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../src/lib/home.js"); // the app's home folder (src/lib/home.js)

// The relay's address. Empty until the line opens: `send` then keeps the draft and says so.
const RELAY = "";
const LIMITS = { title: 120, body: 8000 };
const KINDS = ["bug", "idea", "question"];
const USAGE = 'usage: cr-report draft "<title>" "<what happened>" [--kind bug|idea|question] | show <id> | send <id> | delete <id> | list';

const HOME = process.env.CR_REPORT_HOME || join(crHome(homedir()));
const DIR = join(HOME, "reports");
// A test's fake relay, this Mac only: no setting can point a report at another machine.
const url = /^http:\/\/127\.0\.0\.1:\d+\//.test(process.env.CR_REPORT_URL || "") ? process.env.CR_REPORT_URL : RELAY;

function fail(code, msg) { process.stderr.write(msg + "\n"); process.exit(code); }
const say = (s) => process.stdout.write(s + "\n");

// text → { text, removed }. Errs toward removing: a report is a description, never a credential or a person.
export function scrub(input) {
  let removed = 0;
  let text = String(input);
  const cut = (re, to) => { text = text.replace(re, (...m) => { removed++; return typeof to === "function" ? to(...m) : to; }); };
  cut(/-----BEGIN [A-Z ]+-----[\s\S]*?(?:-----END [A-Z ]+-----|$)/g, "[removed]");
  cut(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, "[removed]");
  cut(/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|tskey-[A-Za-z0-9-]{8,}|xox[abprs]-[A-Za-z0-9-]{8,}|AKIA[A-Z0-9]{12,})/g, "[removed]");
  cut(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi, (m, a) => a + " [removed]");
  cut(/\b((?:[a-z_]*(?:token|secret|password|passwd|passkey|api[_-]?key)|pairing[ _-]?code)"?\s*[:=]\s*"?)(?!\[removed\])[^\s"',;]{4,}/gi, (m, a) => a + "[removed]");
  cut(/\b[A-Fa-f0-9]{32,}\b/g, "[removed]");
  cut(/(?<![A-Za-z0-9+_=.-])(?=[A-Za-z+_=-]*\d)(?=[\d+_=-]*[A-Za-z])[A-Za-z0-9+_=-]{40,}/g, "[removed]");
  cut(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, "[address]");
  cut(/\/(Users|home)\/[^/\s"'`:]+/g, "~");
  let me = "";
  try { me = userInfo().username; } catch { me = ""; }
  if (me.length >= 3) cut(new RegExp("(?<![A-Za-z0-9])" + me.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![A-Za-z0-9])", "g"), "[user]");
  return { text, removed };
}

const oneLine = (s) => String(s).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
const clean = (s) => String(s).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();

function tryRun(cmd, args) {
  try { return String(execFileSync(cmd, args, { timeout: 4000, stdio: ["ignore", "pipe", "ignore"] })).trim(); } catch { return ""; }
}
function facts() {
  let version = "";
  try { version = JSON.parse(fs.readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8")).version; } catch { version = ""; }
  const claude = (/^\d+(?:\.\d+){1,3}/.exec(process.env.CR_REPORT_CLAUDE ?? tryRun("claude", ["--version"])) || [""])[0];
  return { version, macos: tryRun("/usr/bin/sw_vers", ["-productVersion"]).slice(0, 40), claude, arch: process.arch };
}
function installId() {
  const file = join(HOME, "install-id");
  try { const had = fs.readFileSync(file, "utf8").trim(); if (/^[a-f0-9]{16}$/.test(had)) return had; } catch { /* made below */ }
  const id = randomBytes(8).toString("hex");
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, id + "\n", { mode: 0o600 });
  return id;
}

const fileOf = (id) => join(DIR, id + ".json");
function load(id) {
  if (!/^r\d{1,6}$/.test(id || "")) fail(1, USAGE);
  let d = null;
  try { d = JSON.parse(fs.readFileSync(fileOf(id), "utf8")); } catch { d = null; }
  if (!d || typeof d.title !== "string" || typeof d.body !== "string") fail(1, "No report " + id + " here. `cr-report list` shows what is.");
  return d;
}
function save(d) {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const tmp = fileOf(d.id) + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(d, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, fileOf(d.id));
}
function all() {
  let names = [];
  try { names = fs.readdirSync(DIR); } catch { names = []; }
  return names.map((n) => /^(r\d{1,6})\.json$/.exec(n)).filter(Boolean).map((m) => m[1]).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

// Exactly what goes, as the user should see it.
function shown(d) {
  const withIt = ["Control Room " + d.version, d.macos && "macOS " + d.macos, d.claude && "Claude Code " + d.claude, d.arch, "install " + d.install].filter(Boolean).join(", ");
  return ["Kind: " + d.kind, "Title: " + d.title, "Sent with it: " + withIt + " (a random id: it names no person and no Mac)", "", d.body].join("\n");
}

async function main() {
  const [verb, ...rest] = process.argv.slice(2);
  if (verb === "list" && !rest.length) {
    const ids = all();
    if (!ids.length) return say("No reports on this Mac.");
    for (const id of ids) { const d = load(id); say(`${id}  ${d.sentAt ? "sent #" + d.number : "not sent"}  ${d.kind}  ${d.title}`); }
    return;
  }
  if (verb === "draft") {
    const words = []; let kind = "bug";
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] !== "--kind") { words.push(rest[i]); continue; }
      kind = rest[++i];
      if (!KINDS.includes(kind)) fail(1, USAGE);
    }
    if (words.length !== 2) fail(1, USAGE);
    const t = scrub(oneLine(words[0])), b = scrub(clean(words[1]));
    if (!t.text || t.text.length > LIMITS.title) fail(1, `Refused: a title is one line of at most ${LIMITS.title} characters.`);
    if (!b.text) fail(1, "Refused: say what happened.");
    if (b.text.length > LIMITS.body) fail(1, `Refused: too long (${b.text.length} characters, at most ${LIMITS.body}). Describe it, and quote only the few log lines that show it, never a whole log.`);
    const f = facts();
    if (!/^\d{1,3}\.\d{1,3}\.\d{1,4}$/.test(f.version)) fail(1, "Refused: this copy's version can't be read, so the report would not say what it is about.");
    const ids = all();
    const d = { id: "r" + ((ids.length ? Number(ids[ids.length - 1].slice(1)) : 0) + 1), kind, title: t.text, body: b.text, ...f, install: installId(),
      draftedAt: new Date().toISOString(), sentAt: null, number: null };
    save(d);
    const removed = t.removed + b.removed;
    say(`Draft ${d.id}, NOT sent. Show the user exactly the text between the lines, then ask in plain words: "Send this to Control Room's maker?"`);
    say("----------\n" + shown(d) + "\n----------");
    if (removed) say(`Removed before saving: ${removed} thing${removed === 1 ? "" : "s"} that looked like a secret, an address or the user's folder name. Read the text above: if it lost its meaning, reword and draft again.`);
    say(`On their yes: cr-report send ${d.id}     On their no: cr-report delete ${d.id}`);
    return;
  }
  if (!["show", "send", "delete"].includes(verb) || rest.length !== 1) fail(1, USAGE);
  const d = load(rest[0]);
  if (verb === "show") return say(shown(d) + (d.sentAt ? `\n\nSent as report #${d.number}.` : "\n\nNot sent."));
  if (verb === "delete") {
    if (d.sentAt) fail(1, `Refused: ${d.id} was sent as report #${d.number}; it stays as the record of what went.`);
    fs.rmSync(fileOf(d.id));
    return say("Deleted " + d.id + ". Nothing was sent.");
  }
  if (d.sentAt) fail(1, `Refused: ${d.id} was already sent as report #${d.number}.`);
  if (!url) fail(2, "Not sent: the report line isn't open in this version yet. The draft is kept (" + d.id + "). An update's news will say when it opens; send it then.");
  const title = scrub(oneLine(d.title)).text.slice(0, LIMITS.title), body = scrub(clean(d.body)).text.slice(0, LIMITS.body);
  let res = null, ans = null;
  try {
    res = await fetch(url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
      headers: { "content-type": "application/json", "x-control-room": "report" },
      body: JSON.stringify({ title, body, kind: d.kind, version: d.version, install: d.install, macos: d.macos, claude: d.claude, arch: d.arch }) });
    ans = await res.json();
  } catch { ans = null; }
  if (!res || !ans) fail(2, "Not sent: the report line didn't answer. The draft is kept (" + d.id + "); try again later.");
  if (res.status !== 201 || ans.ok !== true || typeof ans.number !== "number") {
    const why = typeof ans.error === "string" ? oneLine(ans.error).slice(0, 200) : "no reason given.";
    fail(res.status === 429 || res.status >= 500 ? 2 : 1, "Not sent: " + why + " The draft is kept (" + d.id + ").");
  }
  save({ ...d, title, body, sentAt: new Date().toISOString(), number: ans.number });
  say(`Sent: report #${ans.number}. The maker reads the queue; no answer comes back through this tool.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) main().catch(() => fail(2, "Not sent: cr-report failed. Nothing was changed."));
