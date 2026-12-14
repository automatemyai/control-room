const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const O = require("../src/lib/onboard");
const { hookWiringCheck, listenWiringCheck } = require("../src/lib/selfcheck");

const EXE = "/Applications/Control Room.app/Contents/MacOS/Electron";
const DIR = "/Applications/Control Room.app/Contents/Resources/app";
const SNIPPET = fs.readFileSync(path.join(__dirname, "..", "hooks", "settings-snippet.json"), "utf8");
const node = O.nodeCmd(EXE);
const listen = `${node} "${DIR}/hooks/cr-hook.mjs"`;

test("the snippet fills with the app's own binary as node, the paths still quoted", () => {
  const s = O.fillSnippet(SNIPPET, { node, crDir: DIR });
  assert.equal(s.statusLine.command, `ELECTRON_RUN_AS_NODE=1 "${EXE}" "${DIR}/hooks/cr-status.mjs"`);
  assert.equal(s.hooks.Stop[0].hooks[1].command, `ELECTRON_RUN_AS_NODE=1 "${EXE}" "${DIR}/hooks/cr-ghost.mjs"`);
});

test("an empty settings file gets every hook, and the self-check then passes both wiring rows", () => {
  const { settings, added } = O.mergeHooks({}, O.fillSnippet(SNIPPET, { node, crDir: DIR }), listen);
  assert.equal(hookWiringCheck(settings).result, "pass");
  assert.equal(listenWiringCheck(settings).result, "pass");
  assert.ok(added.includes("statusLine") && added.includes("SessionStart"));
});

test("a second merge adds nothing; a user's own hooks, keys and status line stay", () => {
  const mine = { model: "opus", statusLine: { type: "command", command: "my-line" },
    hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] } };
  const once = O.mergeHooks(mine, O.fillSnippet(SNIPPET, { node, crDir: DIR }), listen).settings;
  assert.equal(once.model, "opus");
  assert.equal(once.statusLine.command, "my-line");
  assert.equal(once.hooks.Stop[0].hooks[0].command, "say done");
  assert.equal(once.hooks.Stop.length, 2);
  const twice = O.mergeHooks(once, O.fillSnippet(SNIPPET, { node, crDir: DIR }), listen);
  assert.deepEqual(twice.added, []);
  assert.deepEqual(twice.settings, once);
  assert.equal(mine.hooks.Stop.length, 1, "the input is never changed");
});

test("a hook wired from an older path counts as there, is re-pointed at this app; only the missing script is added", () => {
  const old = { hooks: { Stop: [{ hooks: [{ type: "command", command: "/opt/homebrew/bin/node /src/cr/hooks/cr-hook.mjs" }] }] } };
  const { settings, repointed } = O.mergeHooks(old, O.fillSnippet(SNIPPET, { node, crDir: DIR }), listen);
  assert.equal(settings.hooks.Stop.length, 2);
  assert.deepEqual(settings.hooks.Stop[1].hooks.map((h) => h.command.match(/cr-[a-z]+\.mjs/)[0]), ["cr-ghost.mjs"]);
  assert.equal(settings.hooks.Stop[0].hooks[0].command, listen);
  assert.equal(repointed, 1);
  assert.equal(old.hooks.Stop[0].hooks[0].command, "/opt/homebrew/bin/node /src/cr/hooks/cr-hook.mjs", "the input is never changed");
});

test("a setup run from the disk image is re-pointed everywhere, status line too; the user's own status line is not", () => {
  const vol = "/Volumes/Control Room/Control Room.app/Contents/Resources/app";
  const fromDmg = O.mergeHooks({}, O.fillSnippet(SNIPPET, { node: O.nodeCmd("/Volumes/Control Room/Control Room.app/Contents/MacOS/Electron"), crDir: vol }),
    `x "${vol}/hooks/cr-hook.mjs"`).settings;
  assert.equal(O.hooksPointAt(fromDmg, DIR), false);
  assert.equal(hookWiringCheck(fromDmg).result, "pass", "the file-name check alone is fooled");
  const { settings, added, repointed } = O.mergeHooks(fromDmg, O.fillSnippet(SNIPPET, { node, crDir: DIR }), listen);
  assert.deepEqual(added, []);
  assert.ok(repointed > 10);
  assert.equal(O.hooksPointAt(settings, DIR), true);
  assert.ok(!JSON.stringify(settings).includes("/Volumes/"));
  const mine = { statusLine: { type: "command", command: "my-line" } };
  assert.equal(O.mergeHooks(mine, O.fillSnippet(SNIPPET, { node, crDir: DIR }), listen).settings.statusLine.command, "my-line");
});

test("hooksPointAt: false with no hooks, true only when every cr-*.mjs is in this app's hooks folder", () => {
  assert.equal(O.hooksPointAt({}, DIR), false);
  assert.equal(O.hooksPointAt({ hooks: { Stop: [{ hooks: [{ command: "say hi" }] }] } }, DIR), false);
  const ok = O.mergeHooks({}, O.fillSnippet(SNIPPET, { node, crDir: DIR }), listen).settings;
  assert.equal(O.hooksPointAt(ok, DIR), true);
  assert.equal(O.hooksPointAt(ok, DIR + "/"), true);
  assert.equal(O.hooksPointAt(ok, "/Applications/Other.app/Contents/Resources/app"), false);
});

test("a disk image or a translocated copy is a temporary place; Applications and a source folder are not", () => {
  assert.equal(O.runsFromTempPlace("/Volumes/Control Room/Control Room.app/Contents/Resources/app"), true);
  assert.equal(O.runsFromTempPlace("/private/var/folders/x/T/AppTranslocation/ABC-123/d/Control Room.app/Contents/Resources/app"), true);
  assert.equal(O.runsFromTempPlace(DIR), false);
  assert.equal(O.runsFromTempPlace("/opt/Applications/Control Room.app/Contents/Resources/app"), false);
  assert.equal(O.runsFromTempPlace("/opt/src/Control Room"), false);
});

test("the keeper's CLAUDE.md points at the app's guide", () => {
  assert.match(O.keeperClaudeMd(DIR), new RegExp(`read ${DIR.replace(/[.]/g, "\\.")}/src/keeper/README\\.md in full`));
});

test("the trust screen is known by its two lines; Yes is Down then Enter", () => {
  assert.ok(O.isTrustScreen("Accessing workspace:\n/home/x/.control-room/keeper\n❯ 1. No, exit\n  2. Yes, I trust this folder"));
  assert.ok(!O.isTrustScreen("Yes, I trust this folder"));
  assert.deepEqual(O.TRUST_KEYS, [["Down"], ["Enter"]]);
  assert.deepEqual(O.trustKeys("Accessing workspace:\n/x\n❯ 1. No, exit\n  2. Yes, I trust this folder"), [["Down"], ["Enter"]]);
  assert.deepEqual(O.trustKeys("Accessing workspace:\n/x\n❯ 1. Yes, I trust this folder\n  2. No, exit"), [["Enter"]]);
  assert.equal(O.trustKeys("Accessing workspace:\n/x\n  1. Yes, I trust this folder\n  2. No, exit"), null);
  // The un-numbered menu (seen 2026-12-14): the same answer, read from the cursor line.
  const bare = (a, b) => ["Accessing workspace:", "", "/Users/x/.control-room/keeper", "", "Files here can run code and change settings without asking. Security guide", "", a, b, "", "enter to confirm · esc to cancel"].join("\n");
  assert.deepEqual(O.trustKeys(bare("❯ No, exit", "  Yes, I trust this folder")), [["Down"], ["Enter"]]);
  assert.deepEqual(O.trustKeys(bare("  No, exit", "❯ Yes, I trust this folder")), [["Enter"]]);
  assert.deepEqual(O.trustKeys(bare("❯ Yes, I trust this folder", "  No, exit")), [["Enter"]]);
  assert.equal(O.trustKeys(bare("  No, exit", "  Yes, I trust this folder")), null, "no cursor: nothing pressed");
  const rule = "─".repeat(30);
  assert.equal(O.isInputScreen(`${rule} A ─\n❯ \n${rule}\n  auto mode on`), true);
  assert.equal(O.isInputScreen("Choose the text style\n❯ 1. Dark mode\n  2. Light mode"), false);
  assert.equal(O.isInputScreen(`${rule}\n❯ 1. Dark mode\n${rule}`), false);
  assert.equal(O.isInputScreen("❯ "), false);
});

test("the keeper starts by claude's absolute path, its prompt one shell word, in a new session or a window", () => {
  const args = O.keeperLaunch({ claude: "/home/a b/.local/bin/claude", appDir: DIR, session: "cc", exists: false, cwd: "/home/a b/.control-room/keeper" });
  assert.deepEqual(args.slice(0, 8), ["new-session", "-d", "-s", "cc", "-n", "keeper", "-c", "/home/a b/.control-room/keeper"]);
  assert.equal(args[8], `'/home/a b/.local/bin/claude' --name Keeper 'Read ${DIR}/src/keeper/README.md in full, then greet me and ask what I'\\''d like to set up first.'`);
  assert.deepEqual(O.keeperLaunch({ claude: "/c", appDir: DIR, session: "cc", exists: true, cwd: "/k" }).slice(0, 4), ["new-window", "-d", "-t", "=cc:"]);
});

test("an agent's Start: --continue with a past chat, else its prompt, else bare claude; its key names the window", () => {
  const base = { claude: "/a b/claude", key: "site", session: "cc", exists: true, cwd: "/p q" };
  assert.deepEqual(O.agentLaunch({ ...base, resume: true }), ["new-window", "-d", "-t", "=cc:", "-n", "site", "-c", "/p q", "'/a b/claude' --continue"]);
  assert.equal(O.agentLaunch({ ...base, prompt: "hi there" })[8], "'/a b/claude' 'hi there'");
  assert.equal(O.agentLaunch({ ...base, resume: true, prompt: "hi" })[8], "'/a b/claude' --continue");
  assert.deepEqual(O.agentLaunch({ ...base, exists: false }), ["new-session", "-d", "-s", "cc", "-n", "site", "-c", "/p q", "'/a b/claude'"]);
});

test("an agent started from Finder gets a full PATH: claude's folder first, then the usual folders, each once", () => {
  assert.equal(O.agentPath({ claude: "/home/u/.local/bin/claude", home: "/home/u", envPath: "/usr/bin:/bin:/usr/sbin:/sbin:relative" }),
    "/home/u/.local/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin");
  assert.equal(O.agentPath({ claude: "/opt/x/claude", home: "/home/u" }).split(":")[0], "/opt/x");
});

test("the keeper joins the roster once and becomes the keeper; the page shows until one is named", () => {
  assert.ok(O.needsOnboarding({}));
  const c = O.withKeeper({ roster: [{ key: "A", name: "Alpha" }] });
  assert.deepEqual(c.roster, [{ key: "A", name: "Alpha" }, { key: "keeper", name: "Keeper", dir: "~/.control-room/keeper" }]);
  assert.equal(c.keeper, "keeper");
  assert.deepEqual(O.withKeeper(c), c);
  assert.ok(!O.needsOnboarding(c));
  assert.equal(O.withKeeper({ keeper: "H" }).keeper, "H");
});

test("claudeBins: the native copy leads only when ~/.claude.json says it is the installed one", () => {
  const H = "/Users/x";
  assert.equal(O.claudeBins(H, null)[0], "/opt/homebrew/bin/claude");
  assert.equal(O.claudeBins(H, { installMethod: "global" })[0], "/opt/homebrew/bin/claude");
  const n = O.claudeBins(H, { installMethod: "native" });
  assert.equal(n[0], `${H}/.local/bin/claude`);
  assert.equal(n.filter((p) => p === `${H}/.local/bin/claude`).length, 1);
});

test("installState: npm, off, other and the self-updating native copy (field report 2026-12-08)", () => {
  const H = "/Users/x", NPM = "/opt/homebrew/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe", NAT = `${H}/.local/share/claude/versions/2.1.339`;
  assert.deepEqual(O.installState({ realBin: null, home: H }), { ok: false, why: "missing" });
  assert.equal(O.installState({ realBin: NPM, claudeJson: { installMethod: "native" }, home: H }).why, "npm");
  assert.equal(O.installState({ realBin: "/opt/homebrew/Caskroom/claude-code/2.1/claude", claudeJson: { installMethod: "global" }, home: H }).why, "other");
  assert.deepEqual(O.installState({ realBin: NAT, claudeJson: { installMethod: "native" }, home: H }), { ok: true, why: null });
  assert.deepEqual(O.installState({ realBin: NAT, claudeJson: {}, home: H }), { ok: true, why: null });
  assert.equal(O.installState({ realBin: NAT, claudeJson: { installMethod: "native", autoUpdates: false }, home: H }).why, "off");
  assert.equal(O.installState({ realBin: NAT, claudeJson: { installMethod: "native", autoUpdates: false, autoUpdatesProtectedForNative: true }, home: H }).ok, true);
  assert.equal(O.installState({ realBin: NAT, claudeJson: { installMethod: "native" }, env: { DISABLE_AUTOUPDATER: "1" }, home: H }).why, "off");
});

test("an agent's Start passes its session name as --name, quoted, before --continue or its prompt", () => {
  const base = { claude: "/a b/claude", key: "site", session: "cc", exists: true, cwd: "/p q", name: "Lucy's Site" };
  assert.equal(O.agentLaunch({ ...base, resume: true })[8], "'/a b/claude' --name 'Lucy'\\''s Site' --continue");
  assert.equal(O.agentLaunch({ ...base, prompt: "hi" })[8], "'/a b/claude' --name 'Lucy'\\''s Site' hi");
  assert.match(O.keeperLaunch({ claude: "/c", appDir: "/A", session: "cc", exists: true, cwd: "/k" })[8], /^\/c --name Keeper 'Read /);
});

test("self-clear advice hook: a user wired before it gets cr-context added once, beside their cr-hook groups, never async", () => {
  const old = { hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: listen, timeout: 5, async: true }] }],
    PostToolUse: [{ matcher: "*", hooks: [{ type: "command", command: listen, timeout: 5, async: true }] }] } };
  const { settings, added } = O.mergeHooks(old, O.fillSnippet(SNIPPET, { node, crDir: DIR }), listen);
  for (const ev of ["UserPromptSubmit", "PostToolUse"]) {
    assert.ok(added.includes(ev));
    const ctx = settings.hooks[ev].flatMap((g) => g.hooks).filter((h) => /cr-context\.mjs/.test(h.command));
    assert.equal(ctx.length, 1);
    assert.equal(ctx[0].async, undefined);
    assert.equal(settings.hooks[ev].flatMap((g) => g.hooks).filter((h) => /cr-hook\.mjs/.test(h.command)).length, 1);
  }
  const again = O.mergeHooks(settings, O.fillSnippet(SNIPPET, { node, crDir: DIR }), listen);
  assert.ok(!again.added.includes("UserPromptSubmit") && !again.added.includes("PostToolUse"));
});

test("launchLine: env markers through /usr/bin/env, then claude, --name, --settings; settingsArgv fills {KEY} upper case", () => {
  assert.equal(O.launchLine({ claude: "/a b/claude", name: "Desk", env: { DESK_MARK: "1" }, settings: "/h/p q.json" }),
    "/usr/bin/env DESK_MARK=1 '/a b/claude' --name Desk --settings '/h/p q.json'");
  assert.equal(O.launchLine({ claude: "/c", env: { "X Y": "1", Z: "a;b" } }), "/c", "a name or value that is not a plain word never reaches the line");
  assert.deepEqual(O.settingsArgv(["node", "/s/p.mjs", "--path", "{KEY}"], "Fixer"), ["node", "/s/p.mjs", "--path", "FIXER"]);
  assert.equal(O.settingsArgv(null, "a"), null);
  assert.equal(O.agentLaunch({ claude: "/c", key: "a", session: "cc", exists: true, cwd: "/w", resume: true, env: { M: "1" }, settings: "/s.json" })[8],
    "/usr/bin/env M=1 /c --settings /s.json --continue");
  assert.match(O.keeperLaunch({ claude: "/c", appDir: "/A", session: "cc", exists: true, cwd: "/k", settings: "/s.json" })[8], /^\/c --name Keeper --settings \/s\.json 'Read /);
});
