"use strict";
// The self-check's "Claude Code up to date" card buttons (SPEC "Self-check"; field report 2026-12-08), each on the
// user's click only:
// - switch: Anthropic's installer (the first-open page's same command), so a copy that never updates itself is replaced
//   by the self-updating one; the old copy is left where it is.
// - restart: every IDLE lane whose running Claude Code is older than the newest one exits and resumes ITS OWN session
//   (`--resume <id>`, never --continue: many lanes share one folder) on the newest binary. A busy lane is skipped.
//   Two pane shapes, measured 12-08: a desk lane is a shell pane (claude typed in; pane_start_command empty) → /exit,
//   wait for the shell, type the resume line; a Start-card window runs claude directly (the window closes when it
//   exits) → remain-on-exit for the pane first, /exit, wait for the dead pane, respawn-pane with the resume line.

const { looksLikeClaude } = require("../lib/agents");
const { shq } = require("../lib/onboard");
const { compareVersions } = require("../lib/selfcheck");

const INSTALL_TIMEOUT_MS = 10 * 60 * 1000;
const EXIT_WAIT_MS = 30 * 1000, POLL_MS = 500;
const tail = (s, n = 6) => String(s || "").trim().split("\n").slice(-n).join("\n");

// deps: { run(bin, args, opts) → Promise<stdout> (rejects with .stdout/.stderr), install() → { bin, ok, why } }
async function switchInstall(d, cmd) {
  let out = "";
  try { out = await d.run("/bin/bash", ["-c", cmd], { timeout: INSTALL_TIMEOUT_MS }); }
  catch (e) { return { ok: false, error: "The installer didn't finish.", out: tail(e && (e.stderr || e.stdout || e.message)) }; }
  const inst = d.install();
  if (!inst.bin) return { ok: false, error: "The installer ran, but Claude Code still isn't found.", out: tail(out) };
  if (!inst.ok) return { ok: false, error: inst.why === "off" ? "Installed, but Claude Code's updates are turned off on this Mac." : "The installer ran, but this Mac still runs a copy that doesn't update itself.", out: tail(out) };
  return { ok: true, out: tail(out) };
}

// lanes: [{ key, pane, sessionId, cwd, version, idle }] (running lanes). newest: the stable version. claude: the binary.
// deps: { tmux(args) → Promise<stdout>, sleep(ms), now(), lock(key, fn) → Promise (the pane's typing lock; throws if held) }
// → { restarted: [keys], skipped: [{ key, why }], failed: [{ key, why }] }
async function restartIdle(lanes, newest, claude, d) {
  const out = { restarted: [], skipped: [], failed: [] };
  if (!newest || !claude) return { ...out, error: !claude ? "Claude Code isn't found." : "The newest version couldn't be fetched." };
  for (const l of lanes || []) {
    if (!l || !l.version || compareVersions(l.version, newest) >= 0) continue; // already current: nothing to do
    if (!l.idle) { out.skipped.push({ key: l.key, why: "busy" }); continue; }
    if (!/^%\d+$/.test(String(l.pane || "")) || !/^[0-9a-f-]{36}$/i.test(String(l.sessionId || ""))) { out.failed.push({ key: l.key, why: "no pane or session" }); continue; }
    try { await d.lock(l.key, () => restartOne(l, claude, d)); out.restarted.push(l.key); }
    catch (e) { out.failed.push({ key: l.key, why: String((e && e.message) || e) }); }
  }
  return out;
}

const show = (d, pane, fmt) => d.tmux(["display-message", "-p", "-t", pane, fmt]).then((s) => String(s || "").replace(/\n$/, ""));

async function waitFor(d, test) {
  const end = d.now() + EXIT_WAIT_MS;
  while (d.now() < end) { if (await test()) return true; await d.sleep(POLL_MS); }
  return false;
}

// extra: more flags for the resume line (the model switch's ["--model", alias] when nothing else on this Mac restarts lanes).
async function restartOne(l, claude, d, extra = []) {
  if (!/^%\d+$/.test(String(l.pane || "")) || !/^[0-9a-f-]{36}$/i.test(String(l.sessionId || ""))) throw new Error("no pane or session");
  const line = [shq(claude), "--resume", l.sessionId, ...extra.map(shq)].join(" ");
  const start = await show(d, l.pane, "#{pane_start_command}");
  const direct = start.trim() !== "";
  if (direct) await d.tmux(["set-option", "-p", "-t", l.pane, "remain-on-exit", "on"]);
  await d.tmux(["send-keys", "-t", l.pane, "-l", "/exit"]);
  await d.tmux(["send-keys", "-t", l.pane, "Enter"]);
  if (direct) {
    const dead = await waitFor(d, async () => (await show(d, l.pane, "#{pane_dead}")).trim() === "1");
    if (!dead) { await d.tmux(["set-option", "-p", "-u", "-t", l.pane, "remain-on-exit"]).catch(() => {}); throw new Error("it didn't exit"); }
    await d.tmux(["respawn-pane", "-t", l.pane, "-c", l.cwd, line]);
    await d.tmux(["set-option", "-p", "-u", "-t", l.pane, "remain-on-exit"]).catch(() => {});
    return;
  }
  const back = await waitFor(d, async () => !looksLikeClaude(await show(d, l.pane, "#{pane_current_command}")));
  if (!back) throw new Error("it didn't exit");
  await d.tmux(["send-keys", "-t", l.pane, "-l", line]);
  await d.tmux(["send-keys", "-t", l.pane, "Enter"]);
}

// The note under the card: "Restarted 2 agents · 1 busy, skipped" (w: groupNames).
function restartWords(r, w) {
  if (r.error) return r.error;
  const one = (w && w.one) || "agent", many = (w && w.many) || "agents", n = (k) => `${k} ${k === 1 ? one : many}`;
  const parts = [];
  if (r.restarted.length) parts.push(`Restarted ${n(r.restarted.length)}`);
  if (r.skipped.length) parts.push(`${r.skipped.length} busy, skipped: try again when idle`);
  if (r.failed.length) parts.push(`${r.failed.length} couldn't restart (${r.failed.map((f) => f.key).join(", ")})`);
  return parts.join(" · ") || `No ${many} on an older version`;
}

module.exports = { switchInstall, restartIdle, restartOne, restartWords, INSTALL_TIMEOUT_MS };
