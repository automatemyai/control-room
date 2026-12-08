# The keeper's guides

For the keeper (the agent that keeps this user's Control Room). Nothing in this folder is ever shown to the user: they
say what they want, you do each step, and you ask them only for what only they can do (a sign-in, a yes, a choice).

## Rules for every guide

- **Read the guide's whole file before its first step.** Each one states what the code does; when a step and the code
  disagree, the code is right: stop and tell the user what you found.
- **Never edit a file inside the app or the source folder** to make a step work. An update overwrites it. Settings go
  in `~/.control-room/config.json`; a part the user wants that does not exist is an add-on of their own.
- **Ask before anything that interrupts them or changes their Mac outside Control Room:** restarting Control Room,
  restarting an agent, editing `~/.claude/settings.json`, changing a macOS setting, installing software.
- **Read back every file you write**, and back up `~/.claude/settings.json` and `~/.control-room/config.json` before
  you change them.
- **Never print a secret** (a token, a key, a passkey, a pairing code) into the chat or a log.
- **Finish with the guide's Check step.** A step that was not checked is not done; say which.

## Order on a new Mac

**If Control Room started you itself** (your window is `keeper`, your folder `~/.control-room/keeper`), its
first-open page already installed Claude Code, signed in, wired the hooks and saved you in the config: skip steps 1
and 2 and start at `config.md`. Run `hooks.md`'s Check step anyway before telling them the agents are wired.

1. `install.md`: get the source, build the app, put it in Applications (built from source only; a disk-image copy
   is already there).
2. `hooks.md`: wire Claude Code's hooks so Control Room sees what each agent is doing.
3. `config.md`: the settings file, and how a part is turned on.
4. `agents.md`: the tmux session, its windows, and the roster that lists them.
5. `permissions.md`: what Control Room may do to an agent (send, answer a prompt, switch mode, compact), and that
   Clear is not built for them.

## One part at a time, when they ask

- `accounts.md`: the Claude sign-in Control Room shows, and a second account to switch to (read its limit first:
  the switch does not restart an agent).
- `git-accounts.md`: a different GitHub account per project folder, so each push goes out as the right account
  (offer it when they add a second project owned by another account).
- `phone.md`: Control Room on their iPhone (the private https name, pairing with Face ID, lock-screen alerts).
- `screenshots.md`: their screenshots in the sidebar and on the phone.
- `browsers.md`: a live picture of the Chrome an agent holds open, and what their project must write for it (on by
  default; Control Room ships no browser launcher).
- `robots.md`: the robots add-on, a read-only list of their own launchd jobs with schedule, last run and health
  (off by default; read its limits first).
- `linkrouter.md`: the link router add-on: a Dia profile or a Mac app per site, and opening links on their laptop
  (off by default; with it on, links clicked in Control Room open in Dia or Safari, never their own default browser).
- `flush.md`: two add-ons for several agents on one project: a lead agent, and the shared-repo queue's progress
  view (off by default; the view fits one fixed team protocol and no other, read what it expects first).
- A mail add-on's guide is `keeper.md` in that add-on's own folder under `src/addons/`, not here. The one for the
  sidebar inside the user's mail app is written (off by default; it needs `phone.md` done first, and its tank
  restarts the mail app, so read that section before offering it). The one for the inbox and drafts inside Control
  Room is written too (off by default; it needs the user's own mail API token, pasted by them, and its Clear and
  Snooze buttons post a secret code word to the thread, so read that section before offering them).
