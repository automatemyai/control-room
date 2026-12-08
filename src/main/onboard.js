"use strict";
// The first-open page's reads, writes and runs (SPEC "First open"; the pure parts are lib/onboard.js). Shown until the
// config names a keeper. Each step runs only on the user's click: install Claude Code (Anthropic's own installer), sign
// in (account-io.js startLogin, the same flow as the account card), let Control Room see the agents (its hooks merged
// into ~/.claude/settings.json, a backup beside it first), start the keeper (a tmux window in the keeper's own folder;
// Claude's folder-trust screen answered Yes on the user's click), then the config gains the keeper and the app restarts.
// deps (tests pass fakes): { home, appDir, execPath, configFile, tmuxBin: string|null, intel, session, findClaude() →
// path|null, install?() → { ok, why } (claudebin.js: whether that copy updates itself; absent: taken as yes), signedIn() → Promise<true|false|null>, startLogin(dir), run(bin, args, opts) → Promise<stdout>,
// files: { read, writeAtomic }, exists(p), mkdir(p), hookWired(settings) → bool (the file-name check; this module adds
// that every hook path is this app's), relaunch(), onChange(), now(), sleep(ms), readDir(p) → Promise (fs.promises.readdir:
// off the main thread, since macOS holds the read while its "would like to access" ask is up), openSettings(url) }

const path = require("path");
const OB = require("../lib/onboard");

const INSTALL_CMD = "curl -fsSL https://claude.ai/install.sh | bash";
const TRUST_WAIT_MS = 20000;
const BUSY = new Set(["installing", "signin-start", "signin-open", "signin-check", "hooks", "folders", "starting", "trusting", "saving"]);
// The agents run under Control Room (tmux is its child), so macOS charges their reads of these folders to the app and
// asks mid-work. Reading each one here, on the user's click, brings those asks forward to the setup page.
const FOLDERS = [["desktop", "Desktop"], ["documents", "Documents"], ["downloads", "Downloads"]];
const FOLDER_SETTINGS = "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders";
const fail = (error) => ({ ok: false, error });

function createOnboard(d) {
  const keeperDir = path.join(d.home, ".control-room", "keeper");
  const settingsFile = path.join(d.home, ".claude", "settings.json");
  let claude = d.findClaude();
  let inst = d.install ? d.install() : { ok: true, why: null };
  let signed = null;            // true | false | null (no answer)
  let wired = false;
  const folders = { desktop: null, documents: null, downloads: null }; // true (opened) | false (macOS said no) | null (not asked)
  let tmuxRuns = null;          // true | false (`tmux -V` failed: e.g. a macOS older than the bundled copy needs) | null
  const misplaced = OB.runsFromTempPlace(d.appDir);
  const MISPLACED = "Drag Control Room to Applications, then open it from there.";
  let phase = "idle";           // idle | one of BUSY | trust | done
  let url = "", error = "", installOut = "";
  let login = null;

  const changed = () => { try { d.onChange(); } catch { /* the page catches up next push */ } };
  const set = (p, err = "") => { phase = p; error = err; changed(); };

  function readSettings() {
    let text;
    try { text = d.files.read(settingsFile); } catch { return {}; }      // none yet: a new Mac
    return JSON.parse(text);                                             // broken: thrown, nothing is written over it
  }

  async function refresh() {
    claude = d.findClaude();
    inst = d.install ? d.install() : { ok: true, why: null };
    signed = claude ? await d.signedIn().catch(() => null) : null;
    try { const s = readSettings(); wired = !!d.hookWired(s) && OB.hooksPointAt(s, d.appDir); } catch { wired = false; }
    tmuxRuns = d.tmuxBin ? await d.run(d.tmuxBin, ["-V"], { timeout: 5000 }).then((out) => /tmux/i.test(String(out)), () => false) : null;
    changed();
  }

  function view() {
    return { show: true, claude: claude || null, selfUpdating: !!claude && inst.ok, updateWhy: claude && !inst.ok ? inst.why : null, signedIn: signed, tmux: d.tmuxBin && tmuxRuns !== false ? d.tmuxBin : null, tmuxBroken: !!d.tmuxBin && tmuxRuns === false, misplaced, intel: !!d.intel, hooksWired: wired,
      folders: { ...folders },
      phase, url, trust: phase === "trust" ? keeperDir.replace(d.home, "~") : "", error, installOut };
  }

  const busy = () => BUSY.has(phase);

  // Anthropic's installer, its last lines kept for the page (it prints no secret). The same click switches an npm (or
  // other non-updating) copy to the self-updating one; the old copy is left where it is, never deleted.
  async function installClaude() {
    if (busy()) return fail("Wait for the step that's running.");
    set("installing"); installOut = "";
    try {
      const out = await d.run("/bin/bash", ["-c", INSTALL_CMD], { timeout: 10 * 60 * 1000 });
      installOut = String(out || "").trim().split("\n").slice(-6).join("\n");
    } catch (e) {
      installOut = String((e && (e.stderr || e.stdout || e.message)) || e).trim().split("\n").slice(-6).join("\n");
      await refresh();
      set("idle", "The installer didn't finish. Its last lines are below.");
      return { ok: false, error };
    }
    await refresh();
    if (!claude) { set("idle", "The installer ran, but Claude Code still isn't found."); return { ok: false, error }; }
    if (!inst.ok) { set("idle", inst.why === "off" ? "Installed, but Claude Code's updates are turned off on this Mac." : "The installer ran, but this Mac still runs a copy that doesn't update itself."); return { ok: false, error }; }
    set("idle");
    return { ok: true };
  }

  // Sign-in: the page shows "Open the sign-in page" (the address claude printed) and a box for the code that page shows.
  function signIn() {
    if (busy()) return fail("Wait for the step that's running.");
    if (!claude) return fail("Install Claude Code first.");
    set("signin-start"); url = "";
    const run = d.startLogin(null);
    login = run;
    run.url.then((u) => { if (login !== run || phase !== "signin-start") return; if (u) { url = u; set("signin-open"); } });
    run.done.then(async (r) => {
      if (login !== run) return;
      login = null; url = "";
      await refresh();
      if (!r.ok) set("idle", r.why || "The sign-in didn't finish.");
      else if (signed !== true) set("idle", "That finished, but Claude Code still says it isn't signed in.");
      else set("idle");
    });
    return { ok: true };
  }
  function signInCode(code) {
    const c = String(code || "").trim();
    if (phase !== "signin-open" || !login) return fail("No sign-in is waiting for a code.");
    if (!c || c.length > 1000 || /\s/.test(c)) return fail("Paste the whole code from the sign-in page.");
    login.send(c); set("signin-check");
    return { ok: true };
  }
  function signInCancel() {
    if (login) login.kill();
    login = null; url = "";
    if (phase.startsWith("signin")) set("idle");
    return { ok: true };
  }

  // The user's click is the yes. A backup beside the file first; the merge adds only Control Room's own entries.
  async function wireHooks() {
    if (busy()) return fail("Wait for the step that's running.");
    if (misplaced) return fail(MISPLACED);
    set("hooks");
    try {
      const before = readSettings();
      const node = OB.nodeCmd(d.execPath);
      const snippet = OB.fillSnippet(d.files.read(path.join(d.appDir, "hooks", "settings-snippet.json")), { node, crDir: d.appDir });
      const listen = `${node} ${JSON.stringify(path.join(d.appDir, "hooks", "cr-hook.mjs"))}`;
      const { settings, added, repointed } = OB.mergeHooks(before, snippet, listen);
      if (added.length || repointed) {
        d.mkdir(path.dirname(settingsFile));
        if (d.exists(settingsFile)) d.files.writeAtomic(`${settingsFile}.before-cr-onboard-${d.now()}`, d.files.read(settingsFile));
        d.files.writeAtomic(settingsFile, JSON.stringify(settings, null, 2) + "\n");
      }
    } catch (e) {
      await refresh();
      set("idle", /JSON/.test(String(e && e.message)) ? "~/.claude/settings.json isn't valid JSON, so nothing was changed." : `Couldn't change ~/.claude/settings.json (${String(e && e.message || e).slice(0, 120)}).`);
      return { ok: false, error };
    }
    await refresh();
    if (!wired) { set("idle", "The settings were written, but the check still doesn't see the hooks."); return { ok: false, error }; }
    set("idle");
    return { ok: true };
  }

  // One read per folder, in turn, so macOS asks one at a time. A folder that isn't there has nothing to ask about.
  // A no is remembered by macOS, so a second click only re-reads; the page then offers Settings.
  async function askFolders() {
    if (busy()) return fail("Wait for the step that's running.");
    set("folders");
    for (const [key, name] of FOLDERS) {
      folders[key] = await d.readDir(path.join(d.home, name)).then(() => true,
        (e) => (e && e.code === "ENOENT" ? true : e && (e.code === "EPERM" || e.code === "EACCES") ? false : null));
      changed();
    }
    set("idle");
    return { ok: true };
  }
  function openFolderSettings() {
    try { d.openSettings(FOLDER_SETTINGS); } catch { return fail("Couldn't open System Settings."); }
    return { ok: true };
  }

  const tmux = (args, o = {}) => d.run(d.tmuxBin, args, { timeout: 5000, ...(o.path ? { path: o.path } : {}) }); // path: the started agent's PATH
  const screen = () => tmux(["capture-pane", "-p", "-t", `=${d.session}:=${OB.KEEPER_KEY}`]).catch(() => "");

  // The keeper's window, then its first screen: the trust question waits for the user's Yes; the config is saved only
  // once Claude Code's input box shows, so a keeper that never started is never saved as started.
  async function startKeeper() {
    if (busy()) return fail("Wait for the step that's running.");
    if (!claude || signed !== true) return fail("Install and sign in to Claude Code first.");
    if (misplaced) return fail(MISPLACED);
    if (!d.tmuxBin || tmuxRuns === false) return fail("tmux isn't working on this Mac.");
    if (!wired) return fail("Let Control Room see your agents first.");
    set("starting");
    try {
      d.mkdir(keeperDir);
      const guide = path.join(keeperDir, "CLAUDE.md");
      if (!d.exists(guide)) d.files.writeAtomic(guide, OB.keeperClaudeMd(d.appDir));
      const exists = await tmux(["has-session", "-t", `=${d.session}`]).then(() => true, () => false);
      // A second click reuses the keeper's window instead of opening another one under the same name.
      const windows = exists ? String(await tmux(["list-windows", "-t", `=${d.session}`, "-F", "#{window_name}"]).catch(() => "")).split("\n") : [];
      if (!windows.includes(OB.KEEPER_KEY)) await tmux(OB.keeperLaunch({ claude, appDir: d.appDir, session: d.session, exists, cwd: keeperDir }), { path: OB.agentPath({ claude, home: d.home, envPath: d.envPath }) });
    } catch (e) {
      set("idle", `The keeper didn't start (${String(e && e.message || e).slice(0, 120)}).`);
      return { ok: false, error };
    }
    return waitForInput(true);
  }

  // Reads the keeper's screen until its input box shows (→ save), the trust question shows (→ wait for Yes, only
  // when askTrust), or the wait runs out (→ nothing saved; the screen's last line is shown).
  async function waitForInput(askTrust) {
    const until = d.now() + TRUST_WAIT_MS;
    let s = "";
    while (d.now() < until) {
      s = await screen();
      if (askTrust && OB.isTrustScreen(s)) { set("trust"); return { ok: true }; }
      if (OB.isInputScreen(s)) return save();
      await d.sleep(500);
    }
    const last = String(s).split("\n").map((l) => l.trim()).filter(Boolean).pop() || "";
    set("idle", last ? `The keeper didn't reach its message box. Its screen ends: "${last.slice(0, 100)}"` : "The keeper's window isn't showing anything. Click Start again.");
    return { ok: false, error };
  }

  async function trustYes() {
    if (phase !== "trust") return fail("Nothing is asking.");
    set("trusting");
    const keys = OB.trustKeys(await screen());
    if (!keys) { set("idle", "The trust question changed, so nothing was pressed. Click Start again."); return { ok: false, error }; }
    for (const k of keys) { await tmux(["send-keys", "-t", `=${d.session}:=${OB.KEEPER_KEY}`, ...k]).catch(() => {}); await d.sleep(300); }
    return waitForInput(false);
  }

  // The config gains the keeper (a backup beside it first), read back, then the app restarts to load its new agent.
  async function save() {
    set("saving");
    try {
      let text = "";
      try { text = d.files.read(d.configFile); } catch { /* none yet */ }
      const now = text ? JSON.parse(text) : {};
      d.mkdir(path.dirname(d.configFile));
      if (text) d.files.writeAtomic(`${d.configFile}.before-cr-onboard-${d.now()}`, text);
      d.files.writeAtomic(d.configFile, JSON.stringify(OB.withKeeper(now), null, 2) + "\n");
      if (OB.needsOnboarding(JSON.parse(d.files.read(d.configFile)))) throw new Error("the keeper didn't save");
    } catch (e) {
      set("idle", `The keeper is running, but saving it failed (${String(e && e.message || e).slice(0, 120)}).`);
      return { ok: false, error };
    }
    set("done");
    setTimeout(() => d.relaunch(), 800);
    return { ok: true };
  }

  return { view, refresh, installClaude, signIn, signInCode, signInCancel, wireHooks, askFolders, openFolderSettings, startKeeper, trustYes };
}

module.exports = { createOnboard, INSTALL_CMD, FOLDER_SETTINGS };
