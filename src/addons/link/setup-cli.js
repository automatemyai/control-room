#!/usr/bin/env node
"use strict";
const { crHome } = require("../../lib/home"); // the app's home folder (lib/home.js)
// Set up a Mac nobody sits at (SPEC "Device-only mode" › The setup command): Switchboard with no window, linked to
// the user's other Mac. Run by the user in a Terminal window on that Mac, by install.sh's `no-window` or by hand:
//
//   ELECTRON_RUN_AS_NODE=1 "/Applications/Control Room.app/Contents/MacOS/Electron" \
//     "/Applications/Control Room.app/Contents/Resources/app/src/addons/link/setup-cli.js"
//
// A fixed list of named steps (lib-setup.js STEPS), each said before it is done and done only on a typed y. It
// changes: `tailscale serve` (one line), ~/.claude/settings.json (Switchboard's own hook entries, a backup first),
// the name of a tmux window an agent runs in (only one tmux renames by itself; the agent keeps running),
// ~/.control-room/config.json (a backup first), and it starts the app. Nothing else, and nothing over the link.
// Run again any time: a step already done says so and asks nothing. Exit 0 set up (linked or not), 1 stopped.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const S = require("./lib-setup");
const OB = require("../../lib/onboard");
const { BINS } = require("../../lib/tailnet");
const { tmuxName } = require("../../main/config");
const { TMUX_SESSION } = require("../../lib/agents");

const APP_DIR = path.join(__dirname, "..", "..", "..");
const yes = (a) => /^y(es)?$/i.test(String(a || "").trim());

function realDeps() {
  const home = os.homedir();
  const run = (bin, args, timeout = 20000) => new Promise((resolve, reject) => execFile(bin, args, { timeout }, (err, out) => (err ? reject(err) : resolve(String(out)))));
  let rl = null;
  return {
    home, appDir: APP_DIR, execPath: process.execPath, run, now: () => Date.now(),
    tty: !!(process.stdin.isTTY && process.stdout.isTTY),
    out: (s) => process.stdout.write(s + "\n"),
    ask: (q) => new Promise((resolve) => { rl = rl || require("readline").createInterface({ input: process.stdin, output: process.stdout }); rl.question(q, resolve); }),
    done: () => { if (rl) rl.close(); rl = null; },
    exists: (p) => fs.existsSync(p),
    read: (p) => fs.readFileSync(p, "utf8"),
    write: (p, text, mode) => { fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 }); const t = `${p}.tmp-${process.pid}`; fs.writeFileSync(t, text, { mode }); fs.renameSync(t, p); fs.chmodSync(p, mode); },
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
    pair: () => new Promise((resolve) => require("./pair-cli").main({ exit: resolve })),
    tmuxBin: ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux", "/usr/bin/tmux", path.join(APP_DIR, "bin", "tmux")].find((p) => fs.existsSync(p)) || "",
  };
}

// → exit code. d: realDeps(), or a test's fakes.
async function main(d = realDeps()) {
  const say = d.out, stop = (why) => { say(why); return 1; };
  const step = (id) => { const i = S.STEPS.findIndex((s) => s.id === id); say(`\n${i + 1} of ${S.STEPS.length}  ${S.STEPS[i].title}`); };
  if (!d.tty) return stop("Run this yourself in a Terminal window on this Mac.");
  const bundle = S.bundleOf(d.appDir);
  if (!bundle || OB.runsFromTempPlace(d.appDir)) return stop("Put Switchboard in Applications first, then run this again.");

  // An app that can't open on this macOS: said before step 1, not found at step 8 with everything else already changed.
  const old = S.tooOld(await d.run("/usr/bin/plutil", ["-extract", "LSMinimumSystemVersion", "raw", "-o", "-", path.join(bundle, "Contents", "Info.plist")]).catch(() => ""),
    await d.run("/usr/bin/sw_vers", ["-productVersion"]).catch(() => ""));
  if (old) return stop(old);

  const cfgFile = path.join(crHome(d.home), "config.json");
  let cfg = {}, cfgText = null;
  if (d.exists(cfgFile)) {
    cfgText = d.read(cfgFile);
    try { cfg = JSON.parse(cfgText); } catch { return stop("~/.control-room/config.json isn't valid JSON, so nothing was changed."); }
  }
  const no = S.refusal(cfg);
  if (no) return stop(no);

  say("Switchboard with no window: this Mac's agents show on your other Mac, and nothing opens on this screen.");
  say("Each step waits for your y. Ctrl-C stops; what is done stays done, and running this again picks up from there.");

  step("tailscale");
  const ts = BINS.find((p) => d.exists(p));
  if (!ts) return stop("Tailscale isn't on this Mac. Install it, sign in to the same Tailscale account as your other Mac, then run this again.");
  let net = S.tailnetOf(await d.run(ts, ["status", "--json"]).catch(() => ""));
  if (net.state === "NeedsLogin") return stop("Tailscale is signed out. Sign in from its menu, then run this again.");
  if (net.state !== "Running") return stop("Tailscale is off. Turn it on from its menu, then run this again.");
  if (!net.host) return stop("This Mac has no private https name yet. Turn on MagicDNS and HTTPS certificates in Tailscale's admin page, then run this again.");
  say(`   On. This Mac is ${net.host}.`);

  step("serve");
  const served = () => d.run(ts, ["serve", "status"]).catch(() => "");
  let sv = await served();
  if (S.serveOk(sv, net.host)) say("   Already set.");
  else if (S.serveTaken(sv, net.host)) return stop(`https://${net.host} already goes somewhere else on this Mac. Nothing was changed; ask your keeper.`);
  else {
    say(`   Only your own Tailscale devices can open https://${net.host}; nothing is public.`);
    if (!yes(await d.ask("   Turn it on? [y/N] "))) return stop("Stopped. Nothing was changed.");
    await d.run(ts, ["serve", "--bg", "4180"]).catch(() => "");
    sv = await served();
    if (!S.serveOk(sv, net.host)) return stop("Tailscale didn't take it. Run `tailscale serve status` to see why, then run this again.");
    say("   Set.");
  }

  step("name");
  let name = S.nameOf(cfg.macName) || S.nameOf(await d.run("/usr/sbin/scutil", ["--get", "ComputerName"]).catch(() => ""));
  for (let tries = 0; ; tries++) {
    const typed = String(await d.ask(name ? `   Name [${name}]: ` : "   Name: ")).trim();
    const n = typed ? S.nameOf(typed) : name;
    if (n) { name = n; break; }
    if (tries >= 2) return stop("Stopped. Nothing was saved.");
    say("   Letters, digits, spaces, . ' - only; at most 40.");
  }

  step("hooks");
  const settingsFile = path.join(d.home, ".claude", "settings.json");
  let hooks = null;
  try {
    const before = d.exists(settingsFile) ? JSON.parse(d.read(settingsFile)) : {};
    const node = OB.nodeCmd(d.execPath);
    const snippet = OB.fillSnippet(d.read(path.join(d.appDir, "hooks", "settings-snippet.json")), { node, crDir: d.appDir });
    hooks = OB.mergeHooks(before, snippet, `${node} ${JSON.stringify(path.join(d.appDir, "hooks", "cr-hook.mjs"))}`);
  } catch { return stop("~/.claude/settings.json isn't valid JSON, so nothing was changed there. Fix it, then run this again."); }
  if (!hooks.added.length && !hooks.repointed) say("   Already set.");
  else {
    say("   Adds Switchboard's own lines to ~/.claude/settings.json (a backup is kept beside it). Without them your other Mac shows the chats but not who is working or waiting.");
    if (yes(await d.ask("   Add them? [y/N] "))) {
      if (d.exists(settingsFile)) d.write(`${settingsFile}.before-cr-setup-${d.now()}`, d.read(settingsFile), 0o600);
      d.write(settingsFile, JSON.stringify(hooks.settings, null, 2) + "\n", 0o600);
      say("   Added. An agent already running picks them up at its next start.");
    } else say("   Skipped.");
  }

  step("agents");
  const tmux = (args) => (d.tmuxBin ? d.run(d.tmuxBin, args).catch(() => "") : Promise.resolve(""));
  const wins = S.panesOf(await tmux(["list-panes", "-a", "-F", S.PANES]));
  const listed = Array.isArray(cfg.roster) ? cfg.roster.length : 0;
  const before = tmuxName(cfg, "tmuxSession") || TMUX_SESSION;
  // The session: the one the settings name, else the one the listed agents are in, else wherever agents run now.
  let session = tmuxName(cfg, "tmuxSession") || (listed ? TMUX_SESSION : "");
  if (!session) {
    const ss = S.sessionsOf(wins);
    for (const n of ss.odd) say(`   Agents in the tmux session "${S.plain(n)}" can't be shown: its name needs to be letters, digits, spaces, _ and - only.`);
    if (ss.names.length > 1) {
      say("   Switchboard shows the agents of one tmux session. Agents are running in:");
      ss.names.forEach((n, i) => say(`     ${i + 1}  ${n}`));
      for (let tries = 0; !session; tries++) {
        const typed = String(await d.ask("   Which one? [1] ")).trim();
        session = ss.names[(typed ? Number(typed) : 1) - 1] || "";
        if (!session && tries >= 2) return stop("Stopped. Nothing was saved.");
      }
    } else session = ss.names[0] || TMUX_SESSION;
  }
  const rows = [];
  const found = S.windowsOf(wins, session, cfg.roster);
  const taken = S.takenOf(wins, session, cfg.roster);
  if (!found.length) say(`   No agents to add in the tmux session "${session}". ${listed} listed already; your keeper can add more later.`);
  for (const r of found) {
    if (r.key) { if (yes(await d.ask(`   Show "${r.key}" (${r.dir})? [y/N] `))) { rows.push(r); taken.add(r.key); } continue; }
    // An agent that was here first, in a window tmux names by itself: the name is the only thing changed.
    say(`   An agent is running in ${r.dir}. Its window is called "${S.plain(r.was)}", a name tmux changes by itself, so Switchboard can't follow it.`);
    if (!yes(await d.ask("   Show it? Its window gets a name that stays; the agent keeps running. [y/N] "))) continue;
    const offer = S.suggestKey(r, taken);
    let key = "";
    for (let tries = 0; !key && tries < 3; tries++) {
      const typed = String(await d.ask(offer ? `   Window name [${offer}]: ` : "   Window name: ")).trim() || offer;
      const why = S.keyRefusal(typed, taken);
      if (why) say(`   ${why}`); else key = typed;
    }
    if (!key) { say("   Skipped."); continue; }
    await tmux(["rename-window", "-t", r.pane, key]);
    await tmux(["set-option", "-w", "-t", r.pane, "automatic-rename", "off"]);
    if (String(await tmux(["display-message", "-p", "-t", r.pane, "#{window_name}\t#{automatic-rename}"])).trim() !== `${key}\t0`) { say("   tmux didn't keep that name, so it isn't added."); continue; }
    taken.add(key);
    rows.push({ key, name: key, dir: r.dir });
    say(`   Named "${key}".`);
  }

  step("restarter");
  say("   A small background job looks once a minute and starts an agent again in its own window, with its own conversation, after it stops or the Mac restarts.");
  const restarter = yes(await d.ask("   Turn it on? [y/N] "));

  step("config");
  const next = S.mergeConfig(cfg, { host: net.host, name, restarter, rows, session });
  let saved = false;
  const text = JSON.stringify(next, null, 2) + "\n";
  if (cfgText !== null && JSON.stringify(JSON.parse(cfgText)) === JSON.stringify(next)) say("   Already saved.");
  else {
    say(`   ~/.control-room/config.json: no window, linking on, "${name}", ${net.host}, restarter ${restarter ? "on" : "off"}${session !== before ? `, tmux session "${session}"` : ""}${rows.length ? `, ${rows.length} agent${rows.length === 1 ? "" : "s"} added` : ""}. A backup is kept beside it.`);
    if (!yes(await d.ask("   Save? [y/N] "))) return stop("Stopped. Your settings file was not changed.");
    if (cfgText !== null) d.write(`${cfgFile}.before-link-setup-${d.now()}`, cfgText, 0o600);
    d.write(cfgFile, text, 0o600);
    if (d.read(cfgFile) !== text) return stop("The settings file didn't save as written. Nothing was started.");
    say("   Saved.");
    saved = true;
  }

  step("start");
  const running = async () => S.appPids(await d.run("/bin/ps", ["-A", "-o", "pid=,args="]).catch(() => ""), bundle);
  const sock = path.join(crHome(d.home), "link-pair.sock");
  const up = (await running()).length > 0;
  // Already running with no window, and this run added agents or named another session: both are read at start.
  const stale = up && d.exists(sock) && saved && (rows.length > 0 || session !== before);
  let reopen = false;
  if (up && (stale || !d.exists(sock))) {
    say(stale ? "   Switchboard is running and has to start again to show what you added. Agents keep running."
      : "   Switchboard is open on this Mac and has to start again to drop its window. Agents keep running.");
    const go = yes(await d.ask("   Restart it now? [y/N] "));
    if (!go && !stale) return stop("Stopped. Quit Switchboard and open it again when you are ready, then run this again to link.");
    if (!go) say("   Not restarted. What you added shows after Restart in its menu bar icon.");
    else {
      await d.run("/usr/bin/osascript", ["-e", `tell application ${JSON.stringify(bundle)} to quit`]).catch(() => "");
      for (let i = 0; i < 40 && (await running()).length; i++) await d.wait(500);
      if ((await running()).length) return stop("Switchboard didn't quit. Quit it yourself, then run this again.");
      reopen = true;
    }
  }
  if (reopen || !d.exists(sock)) {
    await d.run("/usr/bin/open", ["-g", "-j", "-a", bundle]).catch(() => "");
    for (let i = 0; i < 60 && !(d.exists(sock) && (await running()).length); i++) await d.wait(500);
    if (!d.exists(sock)) return stop("Switchboard didn't start with no window. Run this again; if it stops here twice, ask your keeper.");
  }
  say("   Running, with no window. It starts by itself at each login.");

  step("pair");
  say("   On your other Mac you will type this Mac's address and a 6-digit code: Settings › Devices › Enter a code…");
  if (!yes(await d.ask("   Show the code now? [y/N] "))) { say("\nSet up. To link later, run this again."); return 0; }
  const code = await d.pair();
  say(code === 0 ? "\nSet up and linked." : "\nSet up, not linked. To link, run this again.");
  return 0;
}

if (require.main === module) {
  const d = realDeps();
  main(d).then((n) => { d.done(); process.exit(n); }, (e) => { d.done(); process.stderr.write(`Setup stopped: ${String((e && e.message) || e).split("\n")[0]}\n`); process.exit(1); });
}
module.exports = { main };
