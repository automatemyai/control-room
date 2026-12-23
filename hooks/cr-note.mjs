#!/usr/bin/env node
// cr-note: a lane's door to the user's Notes in Control Room (SPEC "Notes" › The lane's door). Run it from the lane's
// own session; Control Room finds the lane from that session (CLAUDE_CODE_SESSION_ID), never from an argument.
//
//   cr-note jot "<text>" [--who "<name>"] [--number "<phone>"] [--ask "<what to ask>"] [--when "<day>"]   a note on HIS list
//   cr-note post "<one action>" [--why "<one line>"] [--when "<day>"]                   a slow item under From lanes
//   cr-note reword <id> "<text>" [--why "<one line>"] [--when "<day>"]
//   --when is a DAY, never a clock time: a weekday ("Monday" = the next one), "tomorrow", "Nov 23" or 2026-11-23.
//   cr-note delete <id>
//   cr-note done <id>                                                                   already handled
//   cr-note list                                                                        this lane's open items
//
// Exit 0: done, one line printed. Exit 1: refused, the reason on stderr. Exit 2: Control Room did not answer.
// It talks to the app over ~/.control-room/notes.sock (CR_NOTES_SOCK in tests) and writes no file.

import net from "node:net";
import { join } from "node:path";
import { homedir } from "node:os";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../src/lib/home.js"); // the app's home folder (src/lib/home.js)

const SOCK = process.env.CR_NOTES_SOCK || join(crHome(homedir()), "notes.sock");
const USAGE = 'usage: cr-note jot "<text>" [--who --number --ask --when "<day>"] | post "<one action>" [--why "<one line>"] [--when "<day>"] | reword <id> "<text>" [--why] [--when] | delete <id> | done <id> | list';
const FLAGS = { jot: ["who", "number", "ask", "when"], post: ["why", "when"], reword: ["why", "when"], delete: [], done: [], list: [] };
const WANTS = { jot: 1, post: 1, reword: 2, delete: 1, done: 1, list: 0 };

function fail(code, msg) { process.stderr.write(msg + "\n"); process.exit(code); }

const [verb, ...rest] = process.argv.slice(2);
if (!Object.hasOwn(FLAGS, verb || "")) fail(1, USAGE);
const words = [], flags = {};
for (let i = 0; i < rest.length; i++) {
  const m = /^--([a-z]+)$/.exec(rest[i]);
  if (!m) { words.push(rest[i]); continue; }
  if (!FLAGS[verb].includes(m[1]) || i + 1 >= rest.length) fail(1, USAGE);
  flags[m[1]] = rest[++i];
}
if (words.length !== WANTS[verb]) fail(1, USAGE);

const session = process.env.CLAUDE_CODE_SESSION_ID;
if (!session) fail(1, "cr-note runs from an agent's own session (no CLAUDE_CODE_SESSION_ID here).");

const req = { session_id: session, verb };
if (verb === "jot") { req.text = words[0]; req.facts = { who: flags.who, number: flags.number, ask: flags.ask }; }
else if (verb === "post") { req.text = words[0]; req.why = flags.why; }
else if (verb === "reword") { req.id = words[0]; req.text = words[1]; req.why = flags.why; }
else if (verb !== "list") req.id = words[0];
if (flags.when !== undefined) req.when = flags.when;

const DOWN = "Control Room did not answer, so nothing was noted. Tell him in your reply instead.";
const bail = setTimeout(() => fail(2, DOWN), 5000);
let buf = "", answered = false;
const sock = net.createConnection(SOCK);
sock.setEncoding("utf8");
sock.on("error", () => { if (!answered) { clearTimeout(bail); fail(2, DOWN); } });
sock.on("connect", () => sock.write(JSON.stringify(req) + "\n"));
sock.on("data", (c) => { buf += c; });
sock.on("close", () => {
  if (answered) return;
  answered = true; clearTimeout(bail);
  let r = null;
  try { r = JSON.parse(buf.slice(0, buf.indexOf("\n") < 0 ? buf.length : buf.indexOf("\n"))); } catch { r = null; }
  if (!r) fail(2, DOWN);
  if (r.ok !== true) fail(1, "Refused: " + (typeof r.error === "string" ? r.error : "no reason given."));
  process.stdout.write((typeof r.out === "string" ? r.out : "") + "\n");
  process.exit(0);
});
