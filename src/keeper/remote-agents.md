# Remote agents: an agent on another Mac

For the keeper, never shown to the user. The remote add-on (`src/addons/remote/`) shows an agent that runs in tmux on
another Mac in this Mac's Control Room: its chat, its status and its "needs you", read over ssh. It is off by default.

**Read the limits before you offer it.**

- **Read-only for now.** Sending, answering a prompt, Stop, self-clear and the Start button do nothing for a remote
  agent: each says "This agent runs on another Mac…". The user types to it in its own terminal (an
  `ssh -t <host> tmux -u attach -t cc` window is fine; Control Room never types into that window either).
- Its permission and question cards come only from the other Mac's own Control Room hook (below). Without the hook the
  chat and the running dot still show; status changes (working, needs you) do not.
- Its chat starts from the last 4 MB of the transcript, like a local one.
- A link that drops reconnects by itself (2 s, doubling to a minute). While it is down the agent's line says
  "On <host>: <why>"; after 30 s with no answer the agent shows as not running.

**Ask first.**
- The other Mac's ssh name (an `~/.ssh/config` alias or `user@name.local`) and which tmux window on it is the agent.
- That they turn on Remote Login on the other Mac (System Settings › General › Sharing) and that this Mac's key goes
  in its `~/.ssh/authorized_keys`: a trust link between the two Macs. Control Room never asks for a password.
- A restart of Control Room (the roster's `remote` is read once, at start).

**Set up.**
1. On this Mac, once in Terminal: `ssh <host> true` (accepts the other Mac's host key; a key that is not accepted is
   fixed with `ssh-copy-id <host>`, their own step).
2. Config: add `"remote"` to `addons`, and a roster row `{ "key": "W", "name": "Web", "remote": { "host": "<host>" } }`.
   `window` (default: the key) and `session` (default `cc`) name the tmux window there. A remote row keeps no `dir`,
   `settings` or `env`.
3. For live status, the other Mac needs Control Room's hook: copy this app's `hooks/cr-hook.mjs` and `src/lib/turns.js`
   there with the same layout (`<folder>/hooks/cr-hook.mjs`, `<folder>/src/lib/turns.js`), and register the hook in
   that Mac's Claude Code settings like `hooks.md` says. It writes `~/.control-room/events/events.jsonl` there, the
   file this Mac reads. That is a settings change on their other Mac: their yes first.
4. Restart. The agent's line reads "On <host>: connecting…" until the first read, then its chat.

**When it fails.** The line names why in plain words: key not accepted, name not found, not reachable (awake, same
network, Remote Login), host key not known yet (step 1). Mirrors live in `~/.control-room/remote/<host>/`; deleting
that folder while Control Room is closed is safe.

**What it runs on the other Mac** (only reads): `tmux list-panes`, the live session files under
`~/.claude/sessions/`, `tail -F` of the events log and of each transcript being shown.
