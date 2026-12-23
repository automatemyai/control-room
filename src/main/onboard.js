"use strict";
const { crHome } = require("../lib/home"); // the app's home folder (lib/home.js)
// The first-open page's reads, writes and runs (SPEC "First open"; the pure parts are lib/onboard.js). Shown until the
// config names a keeper. Each step runs only on the user's click: install Claude Code (Anthropic's own installer), sign
// in (account-io.js startLogin, the same flow as the account card), let Switchboard see the agents (its hooks merged
// into ~/.claude/settings.json, a backup beside it first), start the keeper (a tmux window in the keeper's own folder;
// Claude's folder-trust screen answered Yes on the user's click), then the config gains the keeper and the app restarts.
// deps (tests pass fakes): { home, appDir, execPath, configFile, tmuxBin: string|null, intel, session, findClaude() →
// path|null, install?() → { ok, why } (claudebin.js: whether that copy updates itself; absent: taken as yes), signedIn() → Promise<true|false|null>, startLogin(dir), run(bin, args, opts) → Promise<stdout>,
// files: { read, writeAtomic }, exists(p), mkdir(p), hookWired(settings) → bool (the file-name check; this module adds
// that every hook path is this app's), relaunch(), onChange(), now(), sleep(ms), readDir(p) → Promise (fs.promises.readdir:
// off the main thread, since macOS holds the read while its "would like to access" ask is up), openSettings(url),
// saveFolders?(folders) (main keeps the answer for the self-check and Settings),
//   savedMode? ("full" | "device": the question's answer from an earlier open), saveMode?(mode | null),
//   tsBins? (where Tailscale's binary may be; lib/tailnet.js BINS), pairOnStart?() (the next start, with no window,
//   opens its pairing panel once) }
//
// The page opens with one question (SPEC "First open" › The question): "I work at this Mac" → the rows above;
// "This Mac only runs agents" → no keeper, ever: the no-window setup (addons/link/lib-setup.js, the same steps as
// setup-cli.js) as one form and ONE Set Up click, then the app starts again with no window.

const path = require("path");
const OB = require("../lib/onboard");
const S = require("../addons/link/lib-setup");
const { BINS } = require("../lib/tailnet");

const INSTALL_CMD = "curl -fsSL https://claude.ai/install.sh | bash";
const TRUST_WAIT_MS = 20000;
const BUSY = new Set(["installing", "signin-start", "signin-open", "signin-check", "hooks", "folders", "starting", "trusting", "saving", "dev-check", "dev-setup"]);
// The folder asks brought forward to the setup page (lib/folders.js; Settings and the self-check card share it).
const FA = require("../lib/folders");
const FOLDER_SETTINGS = FA.FOLDER_SETTINGS;
const fail = (error) => ({ ok: false, error });

function createOnboard(d) {
  const keeperDir = path.join(crHome(d.home), "keeper");
  const settingsFile = path.join(d.home, ".claude", "settings.json");
  let claude = d.findClaude();
  let inst = d.install ? d.install() : { ok: true, why: null };
  let signed = null;            // true | false | null (no answer)
  let wired = false;
  const folders = { desktop: null, documents: null, downloads: null }; // true (opened) | false (macOS said no) | null (not asked)
  let tmuxRuns = null;          // true | false (`tmux -V` failed: e.g. a macOS older than the bundled copy needs) | null
  const misplaced = OB.runsFromTempPlace(d.appDir);
  const MISPLACED = "Drag Switchboard to Applications, then open it from there.";
  let phase = "idle";           // idle | one of BUSY | trust | done
  let url = "", error = "", installOut = "";
  let login = null;
  let mode = d.savedMode === "full" || d.savedMode === "device" ? d.savedMode : null; // the question's answer; null = not asked yet
  let dev = null;               // "device": what this Mac shows now (deviceRead)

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
    if (mode === "device" && !dev && !busy()) await deviceRead().catch(() => {});
    changed();
  }

  function view() {
    return { show: true, mode, device: mode === "device" ? deviceView() : null, claude: claude || null, selfUpdating: !!claude && inst.ok, updateWhy: claude && !inst.ok ? inst.why : null, signedIn: signed, tmux: d.tmuxBin && tmuxRuns !== false ? d.tmuxBin : null, tmuxBroken: !!d.tmuxBin && tmuxRuns === false, misplaced, intel: !!d.intel, hooksWired: wired,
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

  // The user's click is the yes. A backup beside the file first; the merge adds only Switchboard's own entries.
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
    const got = await FA.askFolders(d.readDir, d.home, (key, v) => { folders[key] = v; changed(); });
    if (d.saveFolders) d.saveFolders(got);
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
    if (!wired) return fail("Let Switchboard see your agents first.");
    set("starting");
    try {
      d.mkdir(keeperDir);
      const guide = path.join(keeperDir, "CLAUDE.md");
      if (!d.exists(guide)) d.files.writeAtomic(guide, OB.keeperClaudeMd(d.appDir));
      const exists = await tmux(["has-session", "-t", `=${d.session}`]).then(() => true, () => false);
      // A second click reuses the keeper's window instead of opening another one under the same name.
      const windows = exists ? String(await tmux(["list-windows", "-t", `=${d.session}`, "-F", "#{window_name}"]).catch(() => "")).split("\n") : [];
      // The keeper's row's launch profile (main/launchprofile.js), when the config gives it one.
      const launch = !windows.includes(OB.KEEPER_KEY) && d.launchOf ? await d.launchOf(OB.KEEPER_KEY).catch(() => ({})) : {};
      if (!windows.includes(OB.KEEPER_KEY)) await tmux(OB.keeperLaunch({ claude, appDir: d.appDir, session: d.session, exists, cwd: keeperDir, ...launch }), { path: OB.agentPath({ claude, home: d.home, envPath: d.envPath }) });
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

  // ---- The question, and "This Mac only runs agents" ----

  // The answer (null: back to the question). Kept across opens, so a setup left half way opens where it was.
  async function choose(m) {
    if (busy()) return fail("Wait for the step that's running.");
    if (m !== "full" && m !== "device" && m !== null) return fail("Pick one of the two.");
    mode = m; error = "";
    if (d.saveMode) d.saveMode(m);
    changed();
    return m === "device" ? deviceCheck() : { ok: true };
  }

  // Switchboard's hooks against ~/.claude/settings.json as it is now → { settings, added, repointed }. Throws on a
  // settings file that isn't JSON.
  function hooksPlan() {
    const node = OB.nodeCmd(d.execPath);
    const snippet = OB.fillSnippet(d.files.read(path.join(d.appDir, "hooks", "settings-snippet.json")), { node, crDir: d.appDir });
    return OB.mergeHooks(readSettings(), snippet, `${node} ${JSON.stringify(path.join(d.appDir, "hooks", "cr-hook.mjs"))}`);
  }

  // Everything the form shows, read from the Mac; nothing is changed. The picked session survives a re-read.
  async function deviceRead() {
    const run = (bin, args) => d.run(bin, args, { timeout: 20000 }).then(String, () => "");
    let cfg = {}, cfgText = null, problem = "";
    if (d.exists(d.configFile)) {
      try { cfgText = d.files.read(d.configFile); cfg = JSON.parse(cfgText); if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) throw new Error("not an object"); }
      catch { cfg = {}; problem = "~/.control-room/config.json isn't valid JSON, so nothing was changed."; }
    }
    let hooks = null;
    try { hooks = hooksPlan(); } catch { problem = problem || "~/.claude/settings.json isn't valid JSON, so nothing was changed."; }
    const ts = (d.tsBins || BINS).find((p) => d.exists(p)) || "";
    const net = ts ? S.tailnetOf(await run(ts, ["status", "--json"])) : { state: null, host: "" };
    const serve = ts && net.host ? await run(ts, ["serve", "status"]) : "";
    const wins = d.tmuxBin && tmuxRuns !== false ? S.panesOf(await run(d.tmuxBin, ["list-panes", "-a", "-F", S.PANES])) : [];
    const name = S.nameOf(cfg.macName) || S.nameOf(await run("/usr/sbin/scutil", ["--get", "ComputerName"]));
    const sc = S.sessionChoice(cfg, wins);
    const session = dev && sc.names.includes(dev.session) ? dev.session : sc.session;
    problem = problem || S.problemOf({ bundle: S.bundleOf(d.appDir), temp: misplaced, cfg, ts, net, serve });
    dev = { cfg, cfgText, hooks, ts, net, serve, wins, name, sc, session, problem };
  }

  function deviceView() {
    if (!dev) return null;
    return { problem: dev.problem, host: dev.net.host, name: dev.name, session: dev.session,
      sessions: dev.sc.names.length > 1 ? dev.sc.names.slice() : [], odd: dev.sc.odd.map(S.plain),
      rows: S.offersOf(dev.wins, dev.session, dev.cfg.roster), restarter: dev.cfg.deviceRestarter === true,
      serve: !S.serveOk(dev.serve, dev.net.host), hooks: !!dev.hooks && (dev.hooks.added.length > 0 || dev.hooks.repointed > 0) };
  }

  async function deviceCheck() {
    if (busy()) return fail("Wait for the step that's running.");
    if (mode !== "device") return fail("Pick how you use this Mac first.");
    set("dev-check");
    await deviceRead().catch(() => {});
    set("idle");
    return { ok: true };
  }

  // Which tmux session's agents the list shows (only asked when agents run in several).
  function deviceSession(name) {
    if (busy()) return fail("Wait for the step that's running.");
    if (!dev || !dev.sc.names.includes(name)) return fail("That session isn't one of the choices.");
    dev.session = name; changed();
    return { ok: true };
  }

  // The ONE click. form: { name, picks: [{ id, key }], restarter }. The Mac is read again first, so what is written
  // is what is true now; every refusal comes before the first change. Then, in the command's own order: the private
  // https address, the hooks, the window names, the config (a backup beside each file first, the config read back),
  // and the app starts again with no window. Each change is safe to repeat: a click after a stop picks up from there.
  async function deviceSetUp(form) {
    if (busy()) return fail("Wait for the step that's running.");
    if (mode !== "device") return fail("Pick how you use this Mac first.");
    const f = form && typeof form === "object" ? form : {};
    set("dev-setup");
    const stop = async (why, reread = true) => { if (reread) await deviceRead().catch(() => {}); set("idle", why); return { ok: false, error: why }; };
    try {
      await deviceRead();
      if (dev.problem) return stop(dev.problem, false);
      const name = S.nameOf(f.name);
      if (!name) return stop("Name this Mac: letters, digits, spaces, . ' - only; at most 40.", false);
      const picks = S.picksOf(dev.wins, dev.session, dev.cfg.roster, f.picks);
      if (picks.error) return stop(picks.error, false);
      const host = dev.net.host, tmuxDo = (args) => d.run(d.tmuxBin, args, { timeout: 5000 }).then(String, () => "");

      if (!S.serveOk(dev.serve, host)) {
        await d.run(dev.ts, ["serve", "--bg", "4180"], { timeout: 20000 }).catch(() => "");
        if (!S.serveOk(await d.run(dev.ts, ["serve", "status"], { timeout: 20000 }).then(String, () => ""), host)) return stop("Tailscale didn't turn on this Mac's private https address. Nothing else was changed.");
      }
      if (dev.hooks.added.length || dev.hooks.repointed) {
        d.mkdir(path.dirname(settingsFile));
        if (d.exists(settingsFile)) d.files.writeAtomic(`${settingsFile}.before-cr-onboard-${d.now()}`, d.files.read(settingsFile));
        d.files.writeAtomic(settingsFile, JSON.stringify(dev.hooks.settings, null, 2) + "\n");
      }
      const rows = picks.rows.slice();
      for (const r of picks.renames) {
        await tmuxDo(["rename-window", "-t", r.pane, r.key]);
        await tmuxDo(["set-option", "-w", "-t", r.pane, "automatic-rename", "off"]);
        if ((await tmuxDo(["display-message", "-p", "-t", r.pane, "#{window_name}\t#{automatic-rename}"])).trim() !== `${r.key}\t0`) return stop(`tmux didn't keep the window name "${r.key}", so this Mac's settings were not saved.`);
        rows.push({ key: r.key, name: r.key, dir: r.dir });
      }
      const text = JSON.stringify(S.mergeConfig(dev.cfg, { host, name, restarter: f.restarter === true, rows, session: dev.session }), null, 2) + "\n";
      d.mkdir(path.dirname(d.configFile));
      if (dev.cfgText !== null) d.files.writeAtomic(`${d.configFile}.before-cr-onboard-${d.now()}`, dev.cfgText);
      d.files.writeAtomic(d.configFile, text);
      if (d.files.read(d.configFile) !== text) return stop("This Mac's settings didn't save as written, so nothing was restarted.");
    } catch (e) {
      return stop(`Setup stopped (${String((e && e.message) || e).slice(0, 120)}).`);
    }
    if (d.saveMode) d.saveMode(null);       // a later "Set Up the Full App…" starts from its own answer
    if (d.pairOnStart) d.pairOnStart();
    set("done");
    setTimeout(() => d.relaunch(), 800);
    return { ok: true };
  }

  return { view, refresh, choose, deviceCheck, deviceSession, deviceSetUp, installClaude, signIn, signInCode, signInCancel, wireHooks, askFolders, openFolderSettings, startKeeper, trustYes };
}

module.exports = { createOnboard, INSTALL_CMD, FOLDER_SETTINGS };
