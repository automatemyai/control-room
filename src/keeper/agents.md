# Agents: tmux and the roster

For the keeper, never shown to the user. Control Room does not start agents. It lists the rows of the config's
`roster` and, every 2 seconds, asks tmux which of them has a window. An agent is a Claude Code session running in a
tmux window whose NAME is the row's `key`.

**Ask first.** Starting or renaming a tmux window is yours to do; restarting Control Room or an agent is the user's yes.

## What the code expects

- **One tmux session, named `cc`** unless `tmuxSession` in the settings file names another (`config.md`; read at
  start). A window in any other session is never seen. If the user already has a session called `cc` for
  something else, set `tmuxSession` to a new name and use that name wherever this guide writes `cc`.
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
| `dir` | The agent's project folder, starting `/` or `~/`. While the agent is not running its chat shows a Start button that starts claude there (`--continue` when the folder has a past chat). Write it on every row. | No Start button; the chat says "Ask your keeper to start it." |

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

## After the Mac restarts

tmux does not survive a restart: every window is gone and every row is offline. Each row's Start button starts it again
(the user clicks the keeper's first; it makes the `cc` session). From a shell, the first window back needs `tmux new-session -d -s cc -n <key> -c <folder>`, the rest steps 3 and 4. Each agent starts
a new conversation unless you start it with `claude --continue`. The app sends the user here: an offline agent's
empty chat tells them to say “start my agents”.

If the user turned on **Restart agents in the background** (Settings › Quit and restart), the agents come back on
their own within a minute or two after the restart, each resuming its own conversation, and are told once to pick up
where they left off. Its log is `~/.control-room/restarter/log.txt`. Start agents by hand only if it is off.
