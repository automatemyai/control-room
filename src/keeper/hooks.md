# Hooks: letting Control Room see each agent

For the keeper, never shown to the user. Control Room learns what an agent is doing from Claude Code's own hooks:
small scripts in the source folder's `hooks/` that Claude Code runs on its events. They live in the user's
`~/.claude/settings.json`, so they cover every Claude Code session on the Mac.

**Ask first.** This edits the user's Claude Code settings. Tell them what each script does (below) before you start.

## What each script does

| Script | Runs on | What it does |
|---|---|---|
| `cr-hook.mjs` | prompts, stops, notifications, tool calls, and the listening events | Appends one line to `~/.control-room/events/events.jsonl`: the event, the session, the tmux pane, the tool's name, the first 200 characters of a prompt. Never a tool's input (except a question's choices and who a message was sent to) and never a reply's text. Always exits 0; it cannot block Claude Code. |
| `cr-status.mjs` | Claude Code's status line | Saves numbers only (context used, plan usage, the model's name) to `~/.control-room/status/<session>.json` and prints one short line in the terminal. |
| `cr-context.mjs` | prompts and tool calls | Two things. At a conversation's first prompt it tells the agent who the other agents are and how to reach them (`agents.md` § Talking to an agent; off with `"agentRoster": false`). And self-clear's advice (`self-clear.md`): once the agent's own conversation is big, one line telling it to write its note and clear itself, only while self-clear is on. Not async: its output is what the agent reads. |
| `cr-ghost.mjs` | Stop | The one script that can send a turn back: when a background task is still running that this conversation never started (it survived a clear), it names the task to the agent once so the agent can stop it. Silent on any error or doubt. |
| `cr-message.mjs` | a message to another agent (SendMessage) | Checks who the message is for against the agents running now. One named by its short name, letter or an old name, or one not running, is stopped with the name to send to; anyone else passes. Does nothing in a project that has its own message check, and lets the message through on any error. |

The eight hooks in `hooks/templates/` are optional rules for the user's agents, not wired by these steps:
`hook-templates.md` offers them. `cr-caps.mjs` is an optional hook, not wired by these steps: `lean-start.md` § Size caps step 5 adds it on the
user's yes. `cr-note.mjs` is not a hook: an agent runs it to add to the user's Notes. `cr-clear.mjs` is not a hook either: an
agent runs it to clear itself (`self-clear.md`). `cr-report.mjs` is not a hook: you run it to send the maker a report the user approved (`feedback.md`). `cr-agents.mjs` is not a hook: it prints which agent is which session (`agents.md` § Talking to an agent). `cr-move.mjs` is not a hook: it checks, read-only, whether this Mac is ready for the move (`move.md`). `cr-permit.mjs` is not installed by these
steps: do not wire it.

## Steps

1. **Find the two values.** `{{crDir}}` = the source folder, absolute. `{{node}}` = the absolute path of node:
   Homebrew's stable link when that is the node in use (`/opt/homebrew/bin/node`, or `/usr/local/bin/node` on an Intel
   Mac), so an upgrade does not break the hooks; else `which node`. **No node, or the app came from the disk image**
   (no source folder): the app is both. `{{crDir}}` = `/Applications/Control Room.app/Contents/Resources/app` and
   `{{node}}` = `ELECTRON_RUN_AS_NODE=1 "/Applications/Control Room.app/Contents/MacOS/Electron"` (the app's own binary
   running as node; without that variable it opens a second app). Updates swap the app in place, so the paths hold.
   Step 4 is then `ELECTRON_RUN_AS_NODE=1 "/Applications/Control Room.app/Contents/MacOS/Electron"
   "/Applications/Control Room.app/Contents/Resources/app/scripts/add-listen-hooks.mjs"`; it writes the same form.
2. **Make sure `~/.claude/settings.json` exists** and holds a JSON object (`{}` if it is new). Back it up.
3. **Merge `hooks/settings-snippet.json` into it**, with both placeholders filled in. Merge, never replace:
   - `hooks`: for each event in the snippet, ADD its group to that event's list. Keep every group already there.
   - `statusLine`: Claude Code has one. If the user already has a status line, ask before replacing it; if they keep
     theirs, Control Room shows no context ring or plan usage for their agents.
   Write the file back as JSON and read it back.
4. **Add the listening events:** `node scripts/add-listen-hooks.mjs` from the source folder. It backs the file up
   again (it prints the backup's path), adds `cr-hook.mjs` on PermissionRequest, StopFailure, PreCompact, PostCompact,
   SessionStart, SessionEnd, SubagentStart, SubagentStop, PermissionDenied and PostToolUseFailure, and
   `cr-context.mjs` on UserPromptSubmit and PostToolUse when it is missing (a Mac wired before self-clear),
   `cr-message.mjs` on SendMessage when it is missing (a Mac wired before 2026-12-10), and keeps every other key. It names the folder it is run from and the node that runs it. Running it twice adds nothing twice. It
   fails if the settings file is missing, which is why step 2 comes first.
5. **Restart the agents** so they pick the hooks up (a running Claude Code session keeps the hooks it started with).
   Ask the user when; a restart ends an agent's turn.

## Check

- Until these steps are done the app's sidebar says "Setup isn't finished: Claude Code isn't reporting to this app
  yet." That line goes away on the next self-check after the hooks are in.
- In Control Room: Settings › Self-check… › Run self-check. "Hook wiring" passes when `cr-hook.mjs` is on all five
  events of the snippet; the listening events have their own line.
- While self-clear is on, self-check also has a "Self-clear hook wiring" line: it fails when `cr-context.mjs` is
  missing from `UserPromptSubmit` or `PostToolUse`. A Mac first set up on an early version can lack it, and its
  agents then get no advice to clear as they grow: step 4's `add-listen-hooks.mjs` adds it (with the user's yes;
  agents pick it up at their next start).
- "Agent messaging hook wiring" (shown as "can find each other") fails when `cr-message.mjs` is missing from
  PreToolUse for SendMessage or `cr-context.mjs` from UserPromptSubmit: step 4 adds both, with the user's yes.
- Send any agent a prompt: `~/.control-room/events/events.jsonl` gains lines, and the agent's row in Control Room
  shows it working.

## If the source folder moves

Every command names the source folder by absolute path, so a moved or renamed folder silently stops all of it. Move it
back, or redo steps 1 and 3 by hand: step 4 treats any `cr-hook.mjs` entry as already there and will not correct an
old path.

## Removing them

Delete every group whose command names the source folder's `hooks/`, and the `statusLine` if it is Control Room's.
Nothing else in the file is Control Room's.
