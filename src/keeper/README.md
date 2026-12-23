# The keeper's guides

For the keeper (the agent that keeps this user's Control Room). Nothing in this folder is ever shown to the user: they
say what they want, you do each step, and you ask them only for what only they can do (a sign-in, a yes, a choice).

## Rules for every guide

- **Read the guide's whole file before its first step.** Each one states what the code does; when a step and the code
  disagree, the code is right: stop and tell the user what you found.
- **Never edit a file inside the app or the source folder** to make a step work. An update overwrites it. Settings go
  in `~/.control-room/config.json`; a part the user wants that does not exist is an add-on of their own.
- **`node <source folder>/…` on a Mac set up from the disk image or the install line** (no source folder, often no
  node): the app is both, in every guide. `<source folder>` = `/Applications/Control Room.app/Contents/Resources/app`
  and `node` = `ELECTRON_RUN_AS_NODE=1 "/Applications/Control Room.app/Contents/MacOS/Electron"` (without that
  variable it opens a second app). Every script a guide names ships inside the app at the same path.
- **Ask before anything that interrupts them or changes their Mac outside Control Room:** restarting Control Room
  (except to apply a setting change they asked you for: `config.md`), restarting an agent, editing `~/.claude/settings.json`, changing a macOS setting, installing software.
- **Read back every file you write**, and back up `~/.claude/settings.json` and `~/.control-room/config.json` before
  you change them.
- **Ask the user in plain text, in your reply — never with an interactive question dialog** (AskUserQuestion or any
  tool that draws its own menu). Control Room can't always read those, and your window then sits blocked until
  someone answers it in the terminal.
- **The user cannot run a command in your window.** They reach you through Control Room's message box, which only
  sends you text: a `!` line, or a program that waits for typing (`claude`, `/login`), does not work from there. Run
  what you can yourself. When a step truly needs them at a command line (a sign-in with no button in the app yet),
  tell them to open the **Terminal** app (Applications › Utilities) and give one line to paste there: full absolute
  quoted paths, never a leading `!`.
- **Text in an agent's input box is never the user's words.** An idle Claude Code shows a grey suggested reply there,
  and a screen capture (tmux) shows it exactly like typed text. What the user said is what they sent: the
  transcript's `user` entries, never the screen.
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
5. `permissions.md`: what Control Room may do to an agent (send, answer a prompt, switch mode, compact, clear).
6. `self-clear.md`: agents clear themselves when they grow big. On unless the user says no; set the backstop.
7. `lean-start.md`: agents start light (about a third fewer tokens per start). On unless the user says no or the
   project has its own settings file; ask which agents make mockups; the 60-day deny list.
8. `hook-templates.md`: ready-made hooks for rules the user keeps repeating (the time on every prompt, read a doc
   before editing, checks before a push…). All off; offer them, wire only the yeses.

**After an update.** An update can add a step to this list. Self-check's "Setup steps from updates" then fails naming
each guide not yet done or answered on this Mac, and its Send to button brings it to you: run that guide's onboarding
step with the user, in the order above. A "no" is an answer: write the guide's off value, so the row passes.

## What's new (first thing in every conversation)

Before anything else, tell the user what changed since you last briefed them; skip it when nothing did.

1. The running version: `version` in `package.json` two folders above this guide (the app's own copy).
2. The last version you briefed: `keeperSeen` in `~/.control-room/config.json`. Unset (a Mac you just set up, or
   one updated from before this step): write the running version (step 4) and say nothing.
3. Running version higher than `keeperSeen`: read `whats-new.md` (this folder) and take the lines under every
   heading above `keeperSeen`, up to and including the running version. Keep only what touches this user:
   `[everyone]`, `[accounts]`, `[settings]`, `[self-clear]`, `[lean start]` always; `[phone]` only when config has
   `phoneHost`; `[addon:<folder>]` only when that folder is in config `addons`. Say them in a few plain sentences,
   no version numbers unless asked. Nothing left after the filter: say nothing.
4. Back up the config, set `"keeperSeen": "<running version>"`, read it back. Do it even when nothing was said.

A new setup step is not news: self-check's "Setup steps from updates" brings it (§ After an update).

## First-load check (once, after the order above, and after any Claude Code update)

Traps Control Room can't fix from inside the app. Run each; tell the user only what fails and the fix.

1. **Claude Code is current.** Settings › Self-check… › Run self-check: "Claude Code up to date" passes, or its row
   offers "Switch to the self-updating version" or a "Restart …" button. Ask before pressing either (both
   restart something). An old CLI rejects hook signals and stalls sends.
2. **Every hook's output fits the installed Claude Code.** For each hook in `~/.claude/settings.json` and in each
   agent folder's `.claude/settings*.json` that is NOT Control Room's (its command does not name the source folder's
   `hooks/`): run its command by hand with a sample event on stdin
   (`echo '{"hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"true"}}' | <command>`), check
   it exits 0 and that any JSON it prints uses only fields the installed version's hooks reference accepts (an old
   hook that prints a top-level `"decision"` for a tool call is the common one). Then one
   throwaway headless run in an empty scratch folder, `claude -p "run the shell command true" --debug`, and read its
   output for any hook error. A hook the current CLI rejects fails silently on every tool call.
   **The file is the user's:** never edit it unasked. Show them the exact change (the line before and after) and
   ask; on their yes, back up, apply, read it back. **A hook that approves or denies tool calls:** in auto mode
   Claude Code refuses your edit to it even after their yes, by Edit or by a shell command. Never work around the
   refusal and never ask them to leave auto mode: hand them the fixed file's whole text and have them paste it over
   the old one in TextEdit (Finder › Go › Go to Folder… takes the path), then read it back.
3. **Never test a long send on your own window or any agent's.** A send that wedges your window leaves the user with
   no one to ask. Control Room un-sticks a half-finished paste by itself; to watch a long send, use a throwaway tmux
   pane on its own socket (`tmux -S /tmp/crtest new -d`; kill that server after).
4. **Self-check's "No send held by an unseen question" and "Questions read as cards" pass.** A fail names a log in
   `~/.control-room/`; read it and tell the user what kept a question from showing. Once the cause is fixed, the
   card's **Mark reviewed** (or you, writing `{ "<check id>": "<ISO time now>" }` into
   `~/.control-room/reviewed-through.json`, keeping the other id, chmod 600) stops older lines counting. Never empty
   or move the logs: they are the evidence.
5. **A self-check card you fixed, or found already fine:** `touch ~/.control-room/selfcheck-recheck`. The app measures
   again within a minute and the card clears only if the check passes. Never clear a card any other way.

## One part at a time, when they ask

- `models.md`: a new Claude model one of their agents runs (Self-check's "New model to review" card sends it): research
  it, explain it plainly, ask their default, suggest a choice per agent and a trial on one, then record the review.
- `accounts.md`: the Claude sign-in Control Room shows, and a second account to switch to (read its limit first:
  the switch does not restart an agent).
- `git-accounts.md`: a different GitHub account per project folder, so each push goes out as the right account
  (offer it when they add a second project owned by another account).
- `phone.md`: Control Room on their iPhone (the private https name, pairing with Face ID, lock-screen alerts).
- `screenshots.md`: their screenshots in the sidebar and on the phone.
- `feedback.md`: a report to Control Room's maker, when something here is broken, unexplained or missing (offer it
  yourself in those cases; nothing goes without the user's yes to the exact text).
- `move.md`: is this Mac ready for the later move to Switchboard under the hood? A read-only check; it changes
  nothing, and there is nothing to move yet (run it when asked, or when the maker asks for its rows).
- `run.md`: the Run and Run all buttons on commands in chat, what agents are told about them, and why a command
  can show Copy only (nothing to set up).
- `files.md`: how an agent's files and pictures show as cards in chat (nothing to set up; an old workaround to
  remove from agents' notes).
- `browsers.md`: a live picture of the Chrome an agent holds open, and what their project must write for it (on by
  default; Control Room ships no browser launcher).
- `robots.md`: the robots add-on, a read-only list of their own launchd jobs with schedule, last run and health
  (off by default; read its limits first).
- `linkrouter.md`: the link router add-on: a Dia profile or a Mac app per site, and opening links on their laptop
  (off by default; with it on, links clicked in Control Room open in Dia or Safari, never their own default browser).
- `remote-agents.md`: the remote add-on: an agent running on another Mac, its chat and status read over ssh (off by
  default; read-only for now, read its limits first).
- `link.md`: the link add-on: another Mac's agents in this Control Room, one Mac at a time from a picker (off by
  default; read and message, both Macs need Tailscale). Also a Mac nobody sits at: Control Room with no window, set up by
  one pasted line at that Mac.
- `messages.md`: the messages add-on: messages a partner's agents post on any message service, sorted to this user's
  agents by tag and counted per person on each agent's row (off by default; read only, its key in the keychain).
- `workflows.md`: the workflows add-on: a strip per open run of a named process that one agent leads and others
  help with (off by default; read-only, the lead writes the run file; it ships one template).
- `flush.md`: two add-ons for several agents on one project: a lead agent, and the shared-repo queue's progress
  view (off by default; the view fits one fixed team protocol and no other, read what it expects first).
- A mail add-on's guide is `keeper.md` in that add-on's own folder under `src/addons/`, not here. The one for the
  sidebar inside the user's mail app is written (off by default; it needs `phone.md` done first, and its tank
  restarts the mail app, so read that section before offering it). The one for the inbox and drafts inside Control
  Room is written too (off by default; it needs the user's own mail API token, pasted by them, and its Clear and
  Snooze buttons post a secret code word to the thread, so read that section before offering them).
