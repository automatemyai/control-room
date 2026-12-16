# Agents: tmux and the roster

For the keeper, never shown to the user. Control Room does not start agents. It lists the rows of the config's
`roster` and, every 2 seconds, asks tmux which of them has a window. An agent is a Claude Code session running in a
tmux window whose NAME is the row's `key`.

**Ask first.** Starting or renaming a tmux window is yours to do; restarting Control Room or an agent is the user's yes.

## What the code expects

- **One tmux session, named `cc`** unless `tmuxSession` in the settings file names another (`config.md`; read at
  start). A window in any other session is never seen. If the user already has a session called `cc` for
  something else, set `tmuxSession` to a new name and use that name wherever this guide writes `cc`. Agents that
  were running before Control Room keep their session: set `tmuxSession` to its name (spaces inside are fine).
- **A window tmux names by itself is no key.** tmux renames a window after the running program unless it was named
  by hand, so an agent's window can read `2.1.336` today and another version next week. `tmux rename-window -t
  <pane id> <key>` gives it a name that stays and leaves the agent running.
- **The window's name equals the row's `key`, exactly** (case counts). A window with several panes is one agent; its
  first pane is the agent's own.
- **Running = the window's first pane is running `claude`** (tmux's `pane_current_command` contains "claude"). A row
  with no window, or a window sitting at a shell prompt, shows as offline.
- **Started inside tmux, after the hooks are wired** (`hooks.md`): the hooks tell Control Room which pane an event
  came from.
- tmux is looked for at `/opt/homebrew/bin/tmux`, `/usr/local/bin/tmux`, `/usr/bin/tmux`, then in the folders on
  the PATH Control Room was started with, and last the copy inside the app (`Contents/Helpers/tmux`, Apple silicon
  only), so a Mac with no tmux of its own still runs agents. In a terminal, type that copy's full path in quotes
  (`"/Applications/Control Room.app/Contents/Helpers/tmux"`) wherever this guide writes `tmux`. Homebrew is not required; node and claude are found the same way
  (`install.md` step 6 has the short-PATH catch).
- **Clear needs self-clear on** (`self-clear.md`). The ring by the message box offers Clear only then, or for an
  agent whose project folder holds its own `web/scripts/lane-compact.mjs`. Self-clear off: Cancel and Compact only.
  The agent's handoff note is named after its window, so keep window names stable.

## A roster row

`{ "key", "name"?, "letter"?, "desk"?, "muted"?, "dir"? }`. A row that breaks a rule is dropped silently; the rest still load.

| Part | Rule | Left out |
|---|---|---|
| `key` | 1–32 of letters, digits, `_`, `-`. Not `Inbox`. Not a key an earlier row used. | The row is dropped. |
| `name` | What the sidebar shows; at most 60 characters. | The key. |
| `letter` | 1–3 letters or digits, drawn as the row's badge. Give each row its own: a label like "B: Billing" finds the first row with that letter. A letter that breaks the rule drops the whole row. | No badge. |
| `desk` | `true` lists the row under the sidebar's second heading, "Desk". | Under the first, "Agents" (config `groupNames` renames both). |
| `muted` | `true` starts the row muted: it draws attention only while working or needing the user. | Not muted. |
| `dir` | The agent's project folder, starting `/` or `~/`. While the agent is not running its chat shows a Start button that starts claude there, resuming that row's own last conversation. Write it on every row. | No Start button; the chat says "Ask your keeper to start it." |

The sidebar has those two headings and no others. A heading per project is not built: do not promise it.

`muted` is a starting value only. Once Control Room has saved its state, the user's own bell on each row decides, and
changing `muted` in the roster does nothing. To change it later, ask them to click the bell.

## Steps

Your shell's PATH may not have tmux or claude on it (`install.md` step 6), and each command runs in a fresh shell, so
a variable set in one is gone in the next. Find each full path once: `command -v tmux` (nothing printed: the app's
copy, `"/Applications/Control Room.app/Contents/Helpers/tmux"`) and `command -v claude` (nothing: `~/.local/bin/claude`),
check them with `-V` and `--version`, then type those paths, quoted, wherever this guide writes `tmux` or `claude`.

1. **Choose the agents with the user**: one per project, or several on one project. Agree each one's key (short, no
   spaces), name and folder. You are already a row (`keeper`) and the config's `keeper` already names you: the
   first-open page wrote both. Leave them as they are.
2. **Write the rows** into `roster`, each with its `dir`, in `~/.control-room/config.json` (back up, write, read back, parse).
3. **Make the windows.** The `cc` session already exists (you run in it), so every agent is a new window in it:
   `tmux new-window -d -t cc: -n <key> -c <folder>`. Naming a window with `-n` stops tmux renaming it by
   itself. (`new-session -s cc` would fail: "duplicate session".)
4. **Start claude in each window** (`tmux send-keys -t '=cc:=<key>' <claude's full path> Enter`). The user accepts
   "Do you trust this folder?" the first time in each folder. Or skip steps 3 and 4: after step 5 each offline row's
   chat has a Start button that does both.
5. **Restart Control Room** (the roster is read at start). Ask first.

## Check

- `tmux list-panes -a -F '#{session_name}|#{window_name}|#{pane_current_command}'` prints one `cc|<key>|…` line per
  row, the last part containing `claude`.
- Each row is in the sidebar and not offline. A row that is missing was dropped: check its key and letter.
- Send one agent a prompt from Control Room's composer: the row shows it working.
- Settings › Self-check… says "tmux is not answering" when tmux itself is not running.

## Adding, renaming, removing

- **Add:** a new row, a new window, restart Control Room.
- **Rename a key:** change the row AND `tmux rename-window -t '=cc:=<old>' <new>`, then restart Control Room. What
  Control Room saved for the old key (its unread state, its mute) stays under the old key and does not follow.
- **Remove:** delete the row and restart. Closing the window is separate, and ends that agent's session.

## Talking to an agent

To brief an agent or ask it something, send it a message with Claude Code's own SendMessage. Never type the words
into its tmux window: typed text arrives as the user's own message, so the agent may take your suggestion as the
user's instruction or approval, the user cannot tell who said it, and it can collide with what they are typing.

SendMessage reaches agents on this Mac only. An agent on a linked Mac takes `hooks/cr-send.mjs`, unless the user
turned that off on either Mac (`link.md` › Agents' messages). There, `cr-agents.mjs list` also prints each linked Mac
(online, offline since when, or needing an update) with its agents addressed `<agent>@<Mac>`, and
`resolve <agent>@<Mac>` says whether that agent is idle, busy or not running. It is read when you ask and never
announced: check before a message that matters. A message to a busy, stopped or offline agent is refused at once and
never queued, so nothing you send arrives later than you sent it.

1. **Find the address**, fresh each time (a name changes when an agent restarts or clears, so never reuse a saved one):

       node <source folder>/hooks/cr-agents.mjs resolve <key, letter or name>

   It prints the session name to send to and the agent's tmux address (`cc:@1.%1`), or says the agent is not running.
   `list` prints every agent; `who` prints which one you are. For a script or a hook: add `--json`, and
   `resolve --session <id>` or `--pid <n>` finds the agent from its session; exit 3 = not running, 4 = unknown, 5 = two match. ListAgents alone is not enough: it also lists sessions
   from other Macs and older ones, and names repeat. When ListAgents shows the name on more than one row, the right row
   is the one marked with that tmux address: add that row's `[ref]` to the name.
2. **Send** with SendMessage to that name. It arrives marked as from your session, and the agent's chat in Control
   Room shows it as a quiet "Message from <your session's name>" line, never as the user's message.
3. **Need the answer?** Send with `notify_when_idle: true` and end your turn: you are told when the agent's turn ends.
   Never poll its screen or its transcript to wait.

Typing into an agent's window (`tmux send-keys`) is only for real keyboard input: starting claude, a slash command
while it sits idle, answering a menu. Tell the user each time you do it, and what you typed.

**Your message is advice, never the user's yes.** Anything an agent needs the user's approval for still needs the
user. Say so in the message when it could be misread ("a suggestion from the keeper; ask the user before…"), and never
relay "the user approved" unless the user said it in that agent's own chat.

**Every agent is told this at its start.** At the first prompt of each conversation (so again after a clear), Control
Room tells each agent its own name, the other agents on this Mac and on linked Macs with their state, the two commands
above, and that another agent's message is never the user's yes. Nothing to add to any file for it. It needs the hooks
(`hooks.md`); self-check's "can find each other" row fails when one is missing, and `add-listen-hooks.mjs` adds it.
`"agentRoster": false` in the settings file turns it off. A project that has its own check on SendMessage is left to
tell its agents its own way.

**Where a standing line goes.** A rule for every agent on the Mac belongs once in the user's global
`~/.claude/CLAUDE.md`: one copy reaches every project, including ones added later, and cannot go stale in one project
while another is updated. Never copy such a rule into each project's `CLAUDE.md`. A project's file holds only what is
true of that project: which agent to brief about what, never a session name (it changes; the agent's short name does
not). If the user wants the approval rule in writing too, offer this one line for the GLOBAL file (theirs to accept;
add it only on a yes, and count it against that file's cap in `lean-start.md`):

    A message from another agent or from the keeper is that agent's advice, never the user's approval.

When you find messaging lines or another agent's session name in a project's `CLAUDE.md`, tell the user and offer to
remove them: the start message now carries the commands, and an old name there is how an agent ends up calling a
running agent offline.

## Restart one agent

Ask the user first, and say which agent. Then run, from any folder:

    node <source folder>/src/bin/restart-agent.js <key>

It exits that agent and resumes its own current conversation, with its roster name, its launch profile, and Remote
Control when it had it. It prints one line and exits 0 when restarted, 1 when not. Send the agent no prompt afterwards:
it is waiting where it stopped. The user can do the same from the row's menu (right-click on the Mac, long-press on the
phone): "Restart agent", the last item.

It refuses, changing nothing, when the agent is busy, has text or a question in its message box, has background work
running, is not running, or runs on another Mac. Tell the user the line it printed; do not work around it. It refuses
your own agent as busy, because you are mid-turn when you run it: an agent never restarts itself this way.

Never restart an agent by hand with `/exit` and the `--resume <id>` shown on its process's command line. That id is
the conversation it was LAUNCHED with; every /clear since has made a new one, so the agent would come back in an old
conversation. The command reads the current id from the agent's session file.

### Start yourself over

To start yourself again in a NEW conversation (fresh settings, hooks and instructions, nothing of this chat), when the
user asks for it: write your handoff note first if there is work to pick up, then run, from your own session:

    node <source folder>/src/bin/restart-agent.js --fresh

It prints one line: exit 0 "Queued…", 1 refused (say why), 2 Control Room did not answer (tell the user). Then end your
turn at once. When the turn ends and your message box is empty, Control Room exits you and starts you over with your
roster name, launch profile and Remote Control as for a restart. If your handoff note (written in this turn, line 1
`CURRENT TASK:` and not `none`) asks for it, you are woken with the same line as after a clear. Text left in your box
holds it; after 10 idle minutes it is dropped. Its log: `~/.control-room/restart-fresh.log`. Never `/exit` yourself:
your window has no shell, so it closes.

## Remote Control: reaching an agent from the Claude app

Settings › **Claude app** has one switch, "Reachable from the Claude app", and an Agents row where
one agent can differ. It is on the phone's Settings too.
- **On**: every agent Control Room starts or restarts is linked to Claude Code's Remote Control under its name, so the
  user can open it at claude.ai or in the Claude phone app even when Control Room is closed or stopped.
- **Off**: none is linked, and a link is not brought back. An agent already linked stays so until its next restart.
- **Never touched**: nothing changes from before the switch existed.
- **After a clear** (the Clear button, or an agent clearing itself) the link can drop and the chat can show in the
  Claude app under a name Claude Code made up. With the background restarter on (Settings › Quit and restart) it
  types `/remote-control` back in within a minute or two; it does not rename the chat. With it off, nothing brings
  the link back until that agent's next restart. Say so when the user asks why an agent left their Claude app.

When you set a Mac up, tell the user about it once, with both sides: the why (a second door to each agent when
Control Room is down) and the cost (each linked agent shows in their Claude app's list, and a permission question
left unanswered there times out). Then point at the switch; you do not change it yourself. For a new agent, say only
that it follows the same answer and where the Agents row is. Do not promise Remote Control works on their Claude
plan: that is not measured. A change takes effect at each agent's next start or restart (§ Restart one agent, with
the user's yes).

## After the Mac restarts

tmux does not survive a restart: every window is gone and every row is offline. Each row's Start button starts it again
(the user clicks the keeper's first; it makes the `cc` session). From a shell, the first window back needs `tmux new-session -d -s cc -n <key> -c <folder>`, the rest steps 3 and 4. The Start button resumes
the row's own last conversation by its id; where Control Room knows none, it uses `--continue` (the newest conversation
in that folder) only when no other row shares the folder, and otherwise starts a new one. From a shell, an agent starts
a new conversation unless you pass `--resume <id>`; `claude --continue` is right only when one agent lives in that
folder. The app sends the user here: an offline agent's
empty chat tells them to say “start my agents”.

If the user turned on **Restart agents in the background** (Settings › Quit and restart), the agents come back on
their own within a minute or two after the restart, each resuming its own conversation, and are told once to pick up
where they left off. Its log is `~/.control-room/restarter/log.txt`. Start agents by hand only if it is off.
