"use strict";
// Pairing without a window (SPEC "Device-only mode" › Pairing without a window): who may ask a device-only Mac for
// its pairing code. Pure; pairdoor.js reads the process list and calls this.
// The caller must be a command in a Terminal window on this Mac: it has a terminal of its own, a `login` above it
// (Terminal and iTerm start a shell through /usr/bin/login; ssh, an editor's terminal and tmux do not), and nothing
// above it that is an agent, tmux, screen or ssh.
// 🚨 Same-user trust, as handrun.js: this refuses an agent's ordinary command. A program written to lie about its
// process id can open the pairing window (the code still shows only on the terminal named); the link takes reads and the user's message, nothing else.

const { looksLikeClaude } = require("../../lib/agents");

const MAX_HOPS = 64;
const base = (comm) => String(comm || "").trim().split("/").pop().replace(/^-/, "");

// `ps -A -o pid=,ppid=,tty=,comm=` → Map pid → { ppid, tty ("ttys003" or ""), comm }
function parsePs(text) {
  const out = new Map();
  for (const line of String(text || "").split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (m) out.set(Number(m[1]), { ppid: Number(m[2]), tty: /^ttys\d{1,5}$/.test(m[3]) ? m[3] : "", comm: m[4].trim() });
  }
  return out;
}

// → { tty } when `pid` may be shown the code, else { error } in words for its terminal.
// agentPids: every process id main knows as an agent or an agent's pane (a Set).
// deed: what the refusal names ("link a Mac", "pair a phone").
function terminalCaller(pid, procs, agentPids, mac, deed = "link a Mac") {
  const here = `Run this in a Terminal window on ${mac} itself.`;
  const me = Number.isInteger(pid) && pid > 1 ? procs.get(pid) : null;
  if (!me || !me.tty) return { error: here };
  let login = false, cur = pid, hops = 0;
  while (cur !== 1) {
    const p = procs.get(cur);
    if (!p || ++hops > MAX_HOPS) return { error: here };
    const name = base(p.comm);
    if (cur !== pid) {
      if (agentPids.has(cur) || looksLikeClaude(name)) return { error: `An agent can't ${deed}. ${here}` };
      if (/^(tmux|screen)/i.test(name)) return { error: `Not from tmux. ${here}` };
      if (/^(sshd|mosh-server)/i.test(name)) return { error: `Not over ssh. ${here}` };
      if (name === "login") login = true;
    } else if (agentPids.has(cur)) return { error: `An agent can't ${deed}. ${here}` };
    cur = p.ppid;
  }
  return login ? { tty: me.tty } : { error: here };
}

// What the terminal is shown: the code as "123 456" and this Mac's address, the two things the other Mac asks for.
function codeLines(code, host) {
  const c = String(code);
  return `\r\n    Code      ${c.slice(0, 3)} ${c.slice(3)}\r\n    Address   ${host}\r\n\r\n`;
}

// A phone's pairing code (8 characters) as "ABCD EFGH", and this Mac's address.
function phoneCodeLines(code, host) {
  const c = String(code);
  return `\r\n    Code      ${c.slice(0, 4)} ${c.slice(4)}\r\n    Address   ${host}\r\n\r\n`;
}

module.exports = { parsePs, terminalCaller, codeLines, phoneCodeLines, base };
