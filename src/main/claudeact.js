"use strict";
// The self-check's "Claude Code up to date" card buttons (SPEC "Self-check"; field report 2026-12-08), each on the
// user's click only:
// - switch: Anthropic's installer (the first-open page's same command), so a copy that never updates itself is replaced
//   by the self-updating one, on the channel Settings › Claude Code updates chose; a launcher still running an npm copy
//   is then pointed at it (repointLaunchers).
// - restart: the card's click only queues (lib/updatequeue.js, main.js updateQueue); each queued lane, once idle, goes
//   through restartOne below: exits and resumes ITS OWN session (`--resume <id>`, never --continue: many lanes share one
//   folder) on the newest binary.
//   Two pane shapes, measured 12-08: a desk lane is a shell pane (claude typed in; pane_start_command empty) → /exit,
//   wait for the shell, type the resume line; a Start-card window runs claude directly (the window closes when it
//   exits) → remain-on-exit for the pane first, /exit, wait for the dead pane, respawn-pane with the resume line.

const { looksLikeClaude } = require("../lib/agents");
const { inputBox } = require("../lib/prompt");
const { shq, launchLine } = require("../lib/onboard");

// Every action main's claudeAct takes: the Claude Code card's three and the folder card's two. One list, so a new
// button cannot ship refused (field report 2026-12-15: "update" was built without being added to main's own list, and
// the card's "Update Claude Code" answered "Unknown action.").
const ACTS = ["update", "switch", "restart", "folders", "fsettings"];
const INSTALL_TIMEOUT_MS = 10 * 60 * 1000;
const EXIT_WAIT_MS = 30 * 1000, POLL_MS = 500;
const EXIT_DIALOG = /Exit and stop tasks/;
const BG_WORK = "background work running";
const tail = (s, n = 6) => String(s || "").trim().split("\n").slice(-n).join("\n");

// deps: { run(bin, args, opts) → Promise<stdout> (rejects with .stdout/.stderr), install() → { bin, ok, why } }, and for
// the launchers (optional: without them the installer alone runs): home, launchers [paths], realpath(p), isFile(p),
// symlink(target, p) (replaces p), env.
// Field report 2026-12-15 (and this Mac 12-22): the installer alone fixed nothing, because /opt/homebrew/bin/claude, the
// copy every shell and launcher finds first, still ran npm's copy. So after it, each such launcher is pointed at the
// self-updating one (repointLaunchers).
async function switchInstall(d, cmd) {
  let out = "";
  try { out = await d.run("/bin/bash", ["-c", cmd], { timeout: INSTALL_TIMEOUT_MS }); }
  catch (e) { return { ok: false, error: "The installer didn't finish.", out: tail(e && (e.stderr || e.stdout || e.message)) }; }
  if (d.launchers) {
    const p = await repointLaunchers(d);
    if (!p.ok) return { ok: false, error: p.error, out: tail(out) };
  }
  const inst = d.install();
  if (!inst.bin) return { ok: false, error: "The installer ran, but Claude Code still isn't found.", out: tail(out) };
  if (!inst.ok) return { ok: false, error: inst.why === "off" ? "Installed, but Claude Code's updates are turned off on this Mac." : "The installer ran, but this Mac still runs a copy that doesn't update itself.", out: tail(out) };
  return { ok: true, out: tail(out) };
}

// Each launcher that runs an npm copy: npm's own uninstall first (so a later `npm update -g` can't put it back), then the
// launcher becomes a link to ~/.local/bin/claude, read back. A launcher that isn't there, or isn't npm's, is left alone.
// → { ok, moved: [paths] } | { ok: false, error }
const NPM_REAL = /^(\/.+)\/lib\/node_modules\/@anthropic-ai\/claude-code\//;
async function repointLaunchers(d) {
  const native = `${d.home}/.local/bin/claude`;
  let nativeReal = null;
  try { nativeReal = d.realpath(native); } catch { nativeReal = null; }
  if (!nativeReal || !nativeReal.startsWith(`${d.home}/.local/share/claude/`)) return { ok: false, error: "The installer ran, but the self-updating copy isn't in ~/.local/bin." };
  const moved = [];
  for (const p of d.launchers) {
    if (p === native) continue;
    let real = null;
    try { real = d.realpath(p); } catch { continue; }
    const m = NPM_REAL.exec(String(real || ""));
    if (!m) continue;
    const bin = `${m[1]}/bin`, npm = `${bin}/npm`;
    if (d.isFile(npm)) {
      const env = d.env || {};
      try { await d.run(npm, ["uninstall", "-g", NPM_PKG], { timeout: INSTALL_TIMEOUT_MS, env: { ...env, PATH: `${bin}:${env.PATH || "/usr/bin:/bin"}` } }); }
      catch { /* the link below still moves the launcher; npm's files stay */ }
    }
    try { d.symlink(native, p); } catch (e) { return { ok: false, error: `Couldn't point ${p} at the self-updating copy (${String(e && e.message || e).slice(0, 120)}).` }; }
    let after = null;
    try { after = d.realpath(p); } catch { after = null; }
    if (after !== nativeReal) return { ok: false, error: `${p} still doesn't run the self-updating copy.` };
    moved.push(p);
  }
  return { ok: true, moved };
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

const show = (d, pane, fmt) => d.tmux(["display-message", "-p", "-t", pane, fmt]).then((s) => String(s || "").replace(/\n$/, ""));

async function waitFor(d, test) {
  const end = d.now() + EXIT_WAIT_MS;
  while (d.now() < end) { if (await test()) return true; await d.sleep(POLL_MS); }
  return false;
}

// The pane's input box is on screen and empty (no text of the user's, no dialog or card over it): a caller that must not
// /exit over a half-typed line (the model switch) waits until this is true. A capture that fails reads as not clear.
// Captured WITH styling (-e): Claude Code's grey suggested reply is told from typed text only by its dim escape, and a
// plain capture read it as text, so a pick on an idle agent waited for ever (the keeper's report 2026-12-23 9:18 PM CST).
async function boxClear(d, pane) {
  const scr = await d.tmux(["capture-pane", "-p", "-e", "-t", pane]).catch(() => null);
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

module.exports = { ACTS, boxClear, switchInstall, repointLaunchers, updateNpm, restartOne, INSTALL_TIMEOUT_MS };
