#!/usr/bin/env node
"use strict";
const { crHome } = require("../../lib/home"); // the app's home folder (lib/home.js)
// Link a Mac that runs Switchboard with no window (SPEC "Device-only mode" › Pairing without a window):
//
//   ELECTRON_RUN_AS_NODE=1 "/Applications/Control Room.app/Contents/MacOS/Electron" \
//     "/Applications/Control Room.app/Contents/Resources/app/src/addons/link/pair-cli.js"
//
// Run by the user in a Terminal window on that Mac. Switchboard writes the 6-digit code and this Mac's address
// straight onto that terminal (pairdoor.js; the code never passes through this command), and this waits until the
// other Mac has typed it. Ctrl-C closes the pairing. Exit 0 linked, 1 not.
// With the word `phone` after it, the same command shows a PHONE's pairing code instead (8 characters, 5 minutes),
// typed on the phone under Settings › Macs › Add a Mac…. Exit 0 paired, 1 not.

const net = require("net");
const os = require("os");
const path = require("path");

const SOCKET = path.join(crHome(os.homedir()), "link-pair.sock");

// What each answer line prints, and whether the command is over. → { say, exit? }
function onLine(msg) {
  if (!msg || typeof msg !== "object") return { say: "Switchboard gave no answer.", exit: 1 };
  if (msg.ok === false) return { say: String(msg.error || "Refused."), exit: 1 };
  if (msg.linked) return { say: `Linked to ${msg.linked}.`, exit: 0 };
  if (msg.paired) return { say: "Phone paired.", exit: 0 };
  if (msg.ok === true && msg.phone) return { say: `On your phone, in Switchboard: Settings › Macs › Add a Mac… and type the code above.\nThe code lasts 5 minutes. Waiting (Ctrl-C to cancel)…` };
  if (msg.closed) return { say: "The code ran out. Run this again for a new one.", exit: 1 };
  if (msg.ok === true) return { say: `On your other Mac: Settings › Devices › Enter a code… and type the address and code above.\nThe code lasts 2 minutes. Waiting (Ctrl-C to cancel)…` };
  return { say: "Switchboard gave no answer.", exit: 1 };
}

function main({ sock = SOCKET, out = (s) => process.stdout.write(s + "\n"), exit = (n) => process.exit(n), tty = process.stdin.isTTY && process.stdout.isTTY, pid = process.pid, what = process.argv[2] === "phone" ? "phone" : "mac" } = {}) {
  if (!tty) { out("Run this yourself in a Terminal window on this Mac."); exit(1); return null; }
  let buf = "", done = false;
  const finish = (say, code) => { if (done) return; done = true; out(say); exit(code); };
  const c = net.createConnection(sock);
  c.setEncoding("utf8");
  c.on("connect", () => c.write(JSON.stringify(what === "phone" ? { pid, what } : { pid }) + "\n"));
  c.on("error", (e) => finish(e && (e.code === "ENOENT" || e.code === "ECONNREFUSED")
    ? "Switchboard isn't running with no window on this Mac (config deviceOnly, the link add-on on)." : "Couldn't reach Switchboard.", 1));
  c.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      let msg = null;
      try { msg = JSON.parse(buf.slice(0, nl)); } catch { msg = null; }
      buf = buf.slice(nl + 1);
      const r = onLine(msg);
      if (r.exit === undefined) out(r.say); else { finish(r.say, r.exit); c.destroy(); return; }
    }
  });
  c.on("close", () => finish("Switchboard closed the pairing.", 1));
  return c;
}

if (require.main === module) main();
module.exports = { main, onLine, SOCKET };
