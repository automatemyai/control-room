#!/usr/bin/env node
// cr-send: one agent's message to an agent on another of the user's Macs (SPEC "Agents' messages across Macs").
// Run it from the agent's own session. Same Mac: use SendMessage instead (cr-agents resolve names the session).
//
//   cr-send "<agent>@<Mac>" --file <text file>      the file's text is the message (plain text, at most 8,000 characters)
//   cr-send "<agent>@<Mac>" "<text>"                a short one-line message
//
// Control Room names the sender from this command's own process, never from an argument, and types the message into
// the other agent's box as "[Control Room · from <you> on <this Mac>: Message]" over the text, working or idle (a working agent takes it mid-turn). Not running, offline, or waiting on its
// user's answer: refused at once and never queued. The other agent reads it as advice from an agent, never as the user's approval.
// On once the Macs are linked unless the user turned it off on either one (Settings › Devices; config linkAgentMessages: false). Off here: refused, exit 1.
// Exit 0: delivered, one line printed. Exit 1: refused, the reason on stderr. Exit 2: Control Room did not answer.
// It talks to the app over ~/.control-room/link-send.sock (CR_SEND_SOCK in tests) and writes no file.

import net from "node:net";
import fs from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../src/lib/home.js"); // the app's home folder (src/lib/home.js)

const SOCK = process.env.CR_SEND_SOCK || join(crHome(homedir()), "link-send.sock");
const USAGE = 'usage: cr-send "<agent>@<Mac>" --file <text file>   |   cr-send "<agent>@<Mac>" "<text>"';
const MAX_BYTES = 40000; // 8,000 characters at most; the app counts characters

function fail(code, msg) { process.stderr.write(msg + "\n"); process.exit(code); }

const args = process.argv.slice(2);
let to = "", text = null;
if (args.length === 3 && args[1] === "--file") {
  to = args[0];
  try {
    if (fs.statSync(args[2]).size > MAX_BYTES) fail(1, "That file is too long for one message (8,000 characters).");
    text = fs.readFileSync(args[2], "utf8");
  } catch { fail(1, "Couldn't read that file."); }
} else if (args.length === 2 && !args[1].startsWith("--")) { to = args[0]; text = args[1]; }
else fail(1, USAGE);
text = String(text).replace(/\r\n?/g, "\n").replace(/\s+$/, "");

const DOWN = "Control Room did not answer, so nothing was sent. It is not running on this Mac, or linking is not set up here.";
const bail = setTimeout(() => fail(2, DOWN), 30000);
let buf = "", answered = false;
const sock = net.createConnection(SOCK);
sock.setEncoding("utf8");
sock.on("error", () => { if (!answered) { clearTimeout(bail); fail(2, DOWN); } });
sock.on("connect", () => sock.write(JSON.stringify({ pid: process.pid, to, text }) + "\n"));
sock.on("data", (c) => { buf += c; });
sock.on("close", () => {
  if (answered) return;
  answered = true; clearTimeout(bail);
  let r = null;
  try { r = JSON.parse(buf.slice(0, buf.indexOf("\n") < 0 ? buf.length : buf.indexOf("\n"))); } catch { r = null; }
  if (!r) fail(2, DOWN);
  if (r.ok !== true) fail(1, "Refused: " + (typeof r.error === "string" ? r.error : "no reason given."));
  process.stdout.write((typeof r.out === "string" ? r.out : "Delivered.") + "\n");
  process.exit(0);
});
