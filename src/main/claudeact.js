"use strict";
// The self-check's "Claude Code up to date" card buttons (SPEC "Self-check"; field report 2026-12-08), each on the
// user's click only:
// - switch: Anthropic's installer (the first-open page's same command), so a copy that never updates itself is replaced
//   by the self-updating one; the old copy is left where it is.
// - restart: the card's click only queues (lib/updatequeue.js, main.js updateQueue); each queued lane, once idle, goes
//   through restartOne below: exits and resumes ITS OWN session (`--resume <id>`, never --continue: many lanes share one
//   folder) on the newest binary. restartIdle (all idle ones at once, busy ones skipped) is the earlier shape, kept tested.
//   Two pane shapes, measured 12-08: a desk lane is a shell pane (claude typed in; pane_start_command empty) → /exit,
//   wait for the shell, type the resume line; a Start-card window runs claude directly (the window closes when it
//   exits) → remain-on-exit for the pane first, /exit, wait for the dead pane, respawn-pane with the resume line.

const { looksLikeClaude } = require("../lib/agents");
const { inputBox } = require("../lib/prompt");
const { shq, launchLine } = require("../lib/onboard");
const { compareVersions } = require("../lib/selfcheck");

// Every action main's claudeAct takes: the Claude Code card's three and the folder card's two. One list, so a new
// button cannot ship refused (field report 2026-12-15: "update" was built without being added to main's own list, and
// the card's "Update Claude Code" answered "Unknown action.").
const ACTS = ["update", "switch", "restart", "folders", "fsettings"];
const INSTALL_TIMEOUT_MS = 10 * 60 * 1000;
const EXIT_WAIT_MS = 30 * 1000, POLL_MS = 500;
const EXIT_DIALOG = /Exit and stop tasks/;
const BG_WORK = "background work running";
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

// An npm copy, updated where it is: `<its prefix>/bin/npm install -g @anthropic-ai/claude-code@<newest stable>`, the
// exact version the check compares against (never a tag). The prefix is read from the found binary's real path, so
// the copy every launcher already runs is the one replaced. deps: run, install() → { bin, ok, why }, newest() →
// Promise<version|null>, realpath(p), isFile(p). → { ok, version } | { ok: false, error, out? }
const NPM_PKG = "@anthropic-ai/claude-code";
async function updateNpm(d, env = {}) {
  const inst = d.install();
  let real = null;
  try { real = inst && inst.bin ? d.realpath(inst.bin) : null; } catch { real = null; }
  const m = /^(\/.+)\/lib\/node_modules\/@anthropic-ai\/claude-code\//.exec(String(real || ""));
  if (!m) return { ok: false, error: "This Mac's Claude Code isn't an npm copy." };
  const bin = `${m[1]}/bin`, npm = `${bin}/npm`;
  if (!d.isFile(npm)) return { ok: false, error: "npm wasn't found beside Claude Code." };
  const version = await Promise.resolve(d.newest()).catch(() => null);
  if (!/^\d+\.\d+\.\d+$/.test(String(version || ""))) return { ok: false, error: "The newest version couldn't be fetched." };
  try { await d.run(npm, ["install", "-g", `${NPM_PKG}@${version}`], { timeout: INSTALL_TIMEOUT_MS, env: { ...env, PATH: `${bin}:${env.PATH || "/usr/bin:/bin"}` } }); }
  catch (e) { return { ok: false, error: "npm didn't finish the update.", out: tail(e && (e.stderr || e.stdout || e.message)) }; }
  return { ok: true, version };
}

// lanes: [{ key, pane, sessionId, cwd, version, idle, name?, env?, settings? }] (name: its roster session name, re-applied as --name; env/settings: its launch profile) (running lanes). newest: the stable version. claude: the binary.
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
    catch (e) { const why = String((e && e.message) || e); (why === BG_WORK ? out.skipped : out.failed).push({ key: l.key, why }); }
  }
  return out;
}

const show = (d, pane, fmt) => d.tmux(["display-message", "-p", "-t", pane, fmt]).then((s) => String(s || "").replace(/\n$/, ""));

async function waitFor(d, test) {
  const end = d.now() + EXIT_WAIT_MS;
  while (d.now() < end) { if (await test()) return true; await d.sleep(POLL_MS); }
  return false;
}

// The pane's input box is on screen and empty (no text of the user's, no dialog or card over it): a caller that must not
// /exit over a half-typed line (the model switch) waits until this is true. A capture that fails reads as not clear.
async function boxClear(d, pane) {
  const scr = await d.tmux(["capture-pane", "-p", "-t", pane]).catch(() => null);
  if (scr === null) return false;
  const b = inputBox(String(scr));
  return b.found && b.empty;
}

// extra: more flags for the resume line (the model switch's ["--model", alias] when nothing else on this Mac restarts lanes).
// l.fresh: start it over in a NEW chat (SPEC "Restart agent" › Start yourself over): the same line without --resume.
async function restartOne(l, claude, d, extra = []) {
  if (!/^%\d+$/.test(String(l.pane || "")) || (!l.fresh && !/^[0-9a-f-]{36}$/i.test(String(l.sessionId || "")))) throw new Error("no pane or session");
  // l.env / l.settings: its roster row's launch profile (main/launchprofile.js), so a restart keeps its guards' markers
  // and its --settings file (field report 2026-12-08: a restart without them brought back every tool and no guards).
  const line = [launchLine({ claude, name: l.name, env: l.env, settings: l.settings }), ...(l.fresh ? [] : ["--resume", l.sessionId]), ...extra.map(shq)].join(" ");
  const start = await show(d, l.pane, "#{pane_start_command}");
  const direct = start.trim() !== "";
  if (direct) await d.tmux(["set-option", "-p", "-t", l.pane, "remain-on-exit", "on"]);
  await d.tmux(["send-keys", "-t", l.pane, "-l", "/exit"]);
  await d.tmux(["send-keys", "-t", l.pane, "Enter"]);
  // A lane with background work (a scheduled task, a shell) answers /exit with "Background work is running … 1. Exit
  // and stop tasks / 2. Stay" (12-08: Mail's reply watch; the dialog was left open and the account switch could not
  // ask it). Stopping the user's tasks is not a restart's call: Esc ("Stay"), and the lane is reported, untouched.
  // l.stopTasks (the background restarter, an account switch held 5 min only by background work): "Exit and stop tasks".
  let kept = false, stopped = false;
  const stayed = async () => {
    if (kept) return true;
    if (stopped) return false;
    const scr = await d.tmux(["capture-pane", "-p", "-t", l.pane]).catch(() => "");
    if (!EXIT_DIALOG.test(String(scr || ""))) return false;
    if (l.stopTasks) { await d.tmux(["send-keys", "-t", l.pane, "Enter"]); stopped = true; return false; }
    await d.tmux(["send-keys", "-t", l.pane, "Escape"]);
    return (kept = true);
  };
  const unpin = () => (direct ? d.tmux(["set-option", "-p", "-u", "-t", l.pane, "remain-on-exit"]).catch(() => {}) : null);
  if (direct) {
    const dead = await waitFor(d, async () => (await stayed()) || (await show(d, l.pane, "#{pane_dead}")).trim() === "1");
    if (kept) { await unpin(); throw new Error(BG_WORK); }
    if (!dead) { await unpin(); throw new Error("it didn't exit"); }
    await d.tmux(["respawn-pane", "-t", l.pane, "-c", l.cwd, line]);
    await d.tmux(["set-option", "-p", "-u", "-t", l.pane, "remain-on-exit"]).catch(() => {});
    return;
  }
  const back = await waitFor(d, async () => (await stayed()) || !looksLikeClaude(await show(d, l.pane, "#{pane_current_command}")));
  if (kept) throw new Error(BG_WORK);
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
  const bg = r.skipped.filter((x) => x.why === BG_WORK).length, busy = r.skipped.length - bg;
  if (busy) parts.push(`${busy} busy, skipped: try again when idle`);
  if (bg) parts.push(`${bg} running background work, left as is`);
  if (r.failed.length) parts.push(`${r.failed.length} couldn't restart (${r.failed.map((f) => f.key).join(", ")})`);
  return parts.join(" · ") || `No ${many} on an older version`;
}

module.exports = { ACTS, boxClear, switchInstall, updateNpm, restartIdle, restartOne, restartWords, INSTALL_TIMEOUT_MS };
