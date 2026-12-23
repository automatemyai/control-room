#!/usr/bin/env node
// Control Room permission hook (SPEC § Prompts from the hook). Claude Code runs it on PermissionRequest. It hands the
// request to the app over ~/.control-room/permit.sock and waits for the user's click there. No app, no answer to the
// request within 1 s, the socket closing, or any error → exit 0 with no output: the terminal dialog alone decides, as
// before. A decision line → printed as hookSpecificOutput, exit 0. Tool input goes only over the socket; never logged.
// CR_PERMIT_SOCK overrides the socket path (tests).

import net from "node:net";
import { join } from "node:path";
import { homedir } from "node:os";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../src/lib/home.js"); // the app's home folder (src/lib/home.js)

const SOCK = process.env.CR_PERMIT_SOCK || join(crHome(homedir()), "permit.sock");
const SKIP = new Set(["AskUserQuestion", "ExitPlanMode"]);
const quiet = () => process.exit(0);

// stdin that never closes must not hang the hook before it reaches the app.
const stdinBail = setTimeout(quiet, 3000);

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => { raw += c; });
process.stdin.on("error", quiet);
process.stdin.on("end", () => {
  clearTimeout(stdinBail);
  let p;
  try { p = JSON.parse(raw); } catch { quiet(); return; }
  if (!p || typeof p !== "object" || SKIP.has(p.tool_name) || typeof p.session_id !== "string") { quiet(); return; }
  const req = {
    session_id: p.session_id, pane: process.env.TMUX_PANE || null, agent_id: typeof p.agent_id === "string" ? p.agent_id : null,
    prompt_id: p.prompt_id ?? null, permission_mode: p.permission_mode ?? null, tool_name: p.tool_name ?? null,
    tool_input: p.tool_input ?? null, permission_suggestions: Array.isArray(p.permission_suggestions) ? p.permission_suggestions : [],
  };
  let buf = "", held = false, writing = false;
  const helloBail = setTimeout(quiet, 1000);
  let sock;
  try { sock = net.createConnection(SOCK); } catch { quiet(); return; }
  sock.setEncoding("utf8");
  sock.on("error", () => { if (!writing) quiet(); });
  sock.on("close", () => { if (!writing) quiet(); });
  sock.on("connect", () => { try { sock.write(JSON.stringify(req) + "\n"); } catch { quiet(); } });
  sock.on("data", (c) => {
    buf += c;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
      let m;
      try { m = JSON.parse(line); } catch { quiet(); return; }
      if (!held) {
        if (!m || m.held !== true) { quiet(); return; }
        held = true; clearTimeout(helloBail); continue;
      }
      const d = m && m.hookSpecificOutput && m.hookSpecificOutput.decision;
      if (!d || (d.behavior !== "allow" && d.behavior !== "deny")) { quiet(); return; }
      writing = true;
      process.stdout.write(JSON.stringify(m) + "\n", () => process.exit(0));
      return;
    }
  });
});
