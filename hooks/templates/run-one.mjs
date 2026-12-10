#!/usr/bin/env node
// The one-at-a-time runner the "oneHeavy" template steers to (keeper hook-templates.md); not a hook itself.
//   node run-one.mjs <command> [args…]     (or one quoted string, run by /bin/sh)
// Runs the command once no other run-one command is running on this Mac (a lock folder, ~/.control-room/run-one.lock,
// freed when its owner's process is gone), prints its output as it comes, ends every process it left behind, and
// exits with its exit code. Two test suites or builds at once is how a Mac runs out of memory and freezes.
import { mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const LOCK = process.env.CR_RUN_ONE_LOCK || join(homedir(), ".control-room", "run-one.lock");
const args = process.argv.slice(2);
if (!args.length) { process.stderr.write("run-one: give the command to run\n"); process.exit(64); }
const shown = args.join(" ").slice(0, 120);

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
function owner() { try { return JSON.parse(readFileSync(join(LOCK, "owner.json"), "utf8")); } catch { return null; } }
function take() {
  try { mkdirSync(LOCK, { recursive: false }); } catch { return false; }
  writeFileSync(join(LOCK, "owner.json"), JSON.stringify({ pid: process.pid, cmd: shown, at: Date.now() }));
  return true;
}
const release = () => { const o = owner(); if (!o || o.pid === process.pid) rmSync(LOCK, { recursive: true, force: true }); };

async function acquire() {
  let said = 0;
  for (;;) {
    if (take()) return;
    const o = owner();
    // No owner file yet (mid-take) gets a moment; an owner whose process is gone left a stale lock.
    if (o && !alive(o.pid)) { rmSync(LOCK, { recursive: true, force: true }); continue; }
    if (!o) {
      await new Promise((r) => setTimeout(r, 500));
      if (!owner()) rmSync(LOCK, { recursive: true, force: true });
      continue;
    }
    if (Date.now() - said > 60000) { process.stderr.write(`run-one: waiting for "${o.cmd}" (pid ${o.pid}) to finish…\n`); said = Date.now(); }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

await acquire();
const child = args.length === 1 && /\s/.test(args[0])
  ? spawn("/bin/sh", ["-c", args[0]], { stdio: "inherit", detached: true })
  : spawn(args[0], args.slice(1), { stdio: "inherit", detached: true });
const sweep = () => { try { process.kill(-child.pid, "SIGTERM"); } catch { /* all gone */ } };
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { sweep(); release(); process.exit(130); });
child.on("error", (e) => { process.stderr.write(`run-one: ${e.message}\n`); release(); process.exit(127); });
child.on("exit", (code, sig) => { sweep(); release(); process.exit(code ?? (sig ? 128 : 1)); });
