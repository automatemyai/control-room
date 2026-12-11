"use strict";
// Start an agent that is not running (SPEC § "Start button"): a roster row with a folder (lib/agents.js parseRoster dir)
// gets a Start card in its chat while it is offline. The user's click starts claude in a tmux window named by its key,
// in that folder: its own last chat resumed by id, else --continue when the folder has a past chat and no other row
// shares it, else a fresh one (the keeper's first prompt for the
// keeper). Claude Code's trust question waits for the user's Yes on the card, never pressed unasked. The app window only.
//
// deps (tests pass fakes): { roster: [{ key, dir?, letter?, name? }], keeper (roster key or null), home, appDir, session, tmux(args) →
//   Promise<stdout>, findClaude() → path|null, launchOf(key)? → Promise<{ env?, settings? }>, isRunning(key), isDir(path), hasHistory(cwd), lastSession?(key, cwd) → id|null, onChange(), now(), sleep(ms) }

const OB = require("../lib/onboard");
const { sessionName } = require("../lib/agents");

const SCREEN_WAIT_MS = 20000;

function createAgentStart(d) {
  const byKey = new Map((d.roster || []).filter((a) => a && a.dir).map((a) => [a.key, a]));
  const state = {}; // key -> { phase: "starting" | "trust" | "trusting", error }
  const set = (k, phase, error = "") => { state[k] = { phase, error }; d.onChange(); };
  const fail = (k, error) => { set(k, "", error); return { ok: false, error }; };
  const cwdOf = (a) => (a.dir.startsWith("~/") ? d.home + a.dir.slice(1) : a.dir);
  const target = (k) => `=${d.session}:=${k}`;
  const screen = (k) => d.tmux(["capture-pane", "-p", "-t", target(k)]).catch(() => "");

  // The card's state for one agent: null when it has no folder (no card).
  function view(k) {
    const a = byKey.get(k);
    if (!a) return null;
    const s = state[k] || { phase: "", error: "" };
    return { phase: s.phase, error: s.error, folder: a.dir };
  }

  async function start(k) {
    const a = byKey.get(k);
    if (!a) return { ok: false, error: "This agent has no folder to start in." };
    const s = state[k];
    if (s && s.phase) return { ok: false, error: "It's already starting." };
    if (d.isRunning(k)) return fail(k, "It's already running.");
    const claude = d.findClaude();
    if (!claude) return fail(k, "Claude Code isn't installed on this Mac.");
    const cwd = cwdOf(a);
    if (!d.isDir(cwd)) return fail(k, `Its folder isn't there: ${a.dir}`);
    set(k, "starting");
    try {
      const exists = await d.tmux(["has-session", "-t", `=${d.session}`]).then(() => true, () => false);
      const windows = exists ? String(await d.tmux(["list-windows", "-t", `=${d.session}`, "-F", "#{window_name}"]).catch(() => "")).split("\n") : [];
      // A window under its name without Claude Code in it is the user's own (a shell): never typed into or replaced.
      if (windows.includes(k)) return fail(k, `A tmux window named ${k} is open without Claude Code in it. Close it, then click Start again.`);
      // Its own last chat by id. --continue reopens the newest chat in the FOLDER, so it is used only when no other
      // roster row shares that folder (else it could reopen another agent's chat); a shared folder with no known id
      // starts fresh.
      const shared = [...byKey.values()].some((x) => x.key !== k && cwdOf(x) === cwd);
      const resume = (d.lastSession && d.lastSession(k, cwd)) || (!shared && d.hasHistory(cwd));
      const prompt = !resume && k === d.keeper ? OB.keeperPrompt(d.appDir) : null;
      const launch = d.launchOf ? await d.launchOf(k).catch(() => ({})) : {}; // { env?, settings? } (main/launchprofile.js)
      await d.tmux(OB.agentLaunch({ claude, key: k, session: d.session, exists, cwd, resume, prompt, name: sessionName(a), ...launch, rc: !!(d.rcOf && d.rcOf(k)) }), { path: OB.agentPath({ claude, home: d.home, envPath: d.envPath }) });
    } catch (e) {
      return fail(k, `It didn't start (${String((e && e.message) || e).slice(0, 120)}).`);
    }
    return waitForInput(k, true);
  }

  // Reads its screen until the input box shows (started), the trust question shows (→ the card asks, only when
  // askTrust), or the wait runs out (→ the screen's last line).
  async function waitForInput(k, askTrust) {
    const until = d.now() + SCREEN_WAIT_MS;
    let s = "";
    while (d.now() < until) {
      s = await screen(k);
      if (askTrust && OB.isTrustScreen(s)) { set(k, "trust"); return { ok: true, trust: true }; }
      if (OB.isInputScreen(s)) { set(k, ""); return { ok: true }; }
      await d.sleep(500);
    }
    const last = String(s).split("\n").map((l) => l.trim()).filter(Boolean).pop() || "";
    return fail(k, last ? `It didn't reach its message box. Its screen ends: "${last.slice(0, 100)}"` : "Its window isn't showing anything.");
  }

  // The user's Yes to Claude Code's "trust this folder?": the keys come from the screen as it is now.
  async function trust(k) {
    if (!state[k] || state[k].phase !== "trust") return { ok: false, error: "Nothing is asking." };
    set(k, "trusting");
    const keys = OB.trustKeys(await screen(k));
    if (!keys) return fail(k, "The trust question changed, so nothing was pressed. Look at its tmux window.");
    for (const key of keys) { await d.tmux(["send-keys", "-t", target(k), ...key]).catch(() => {}); await d.sleep(300); }
    return waitForInput(k, false);
  }

  return { view, start, trust };
}

module.exports = { createAgentStart, SCREEN_WAIT_MS };
