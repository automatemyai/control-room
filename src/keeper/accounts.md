# Claude accounts: the sign-in, and a second one to switch to

For the keeper, never shown to the user. Control Room has no sign-in of its own. It shows the Claude account Claude
Code is signed in to on this Mac, with that account's plan usage. With a second account set up, it can also swap the
Mac's sign-in between the two, on the user's click.

One account needs no setting at all. Everything below about a second account is optional.

**Ask first.** A sign-in is the user's: they type it, in their own browser. Never ask for a password or a code, and
never read, copy or print a sign-in (the keychain items below, or a `.credentials` file). Set up a second account
only when they ask for it, and only after telling them the limit under "The switch does not restart an agent".

## What the code expects

- **Who is signed in** is read from `oauthAccount.emailAddress` in `~/.claude.json` (the main sign-in) and in
  `<folder>/.claude.json` for each parked folder. Re-read every 30 seconds, so a sign-in done by hand shows up by
  itself.
- **A parked account** is a folder signed in once with `CLAUDE_CONFIG_DIR=<folder>`. Claude Code keeps that sign-in
  in the macOS keychain as `Claude Code-credentials-<first 8 hex of the SHA-256 of the folder's path>`; the main one
  is `Claude Code-credentials`. So the folder's path is part of the item's name: **never move or rename a parked
  folder**. Sign in again in the new one instead.
- **`parkedDirs`** in `~/.control-room/config.json` (`config.md`) lists those folders. Absolute paths only; a path
  that is not absolute is dropped silently. Unset = only the main sign-in, and the account screen says "No other
  account to switch to." Read at start: a change needs a restart of Control Room.
- **The `claude` program** is looked for in `/opt/homebrew/bin`, `~/.local/bin`, `/usr/local/bin`, then the PATH
  Control Room was started with. `claude auth status --json` is how it confirms a swap.
- **Plan usage** (the Session and Week meters) comes from the status line hook (`hooks.md`). No hook, no meters:
  "No reading yet".
- **The keychain** is reached only through `/usr/bin/security`, and only during a swap. Before it changes anything,
  a swap keeps a copy of both sign-ins as "Control Room · Claude <email>" items; a swap that fails puts both back and
  says so.

## The switch does not restart an agent

Say this to the user, in your own words, before setting up a second account.

A swap changes the Mac's sign-in. An agent that is already running keeps the old account in memory until it is
restarted, and Control Room never restarts an agent. It only watches for each one to come back, and counts an agent
as back when all three are true: it runs as a new process, Remote Control is on for it, and Claude Code reports the
new account.

With **Restart agents in the background** on (Settings › Quit and restart, or the setup page's "Bring agents back on
their own"), that job restarts each agent on the new account once it is idle with an empty prompt, with Remote
Control on unless the user turned it off (Settings › Claude app; `agents.md` § Remote Control: an
agent turned off counts as back without it), and the rest of this section does not apply; offer to turn it on first. With it off, nothing restarts
an agent. (Its first user runs a separate program for that; the `watchdog…` config keys only let Control Room read
that program's files.) Without those keys and with it off, an agent that is not back after five
minutes shows "Nothing on this Mac restarts an agent. Restart it yourself to move it to the new account." So on
this Mac, after a swap:

- every agent that was running stays on the old account until someone restarts it;
- an agent restarted without `--remote-control` never counts as back;
- the card gives up after 30 minutes and lists who is not back, with a reason that names a watchdog this user does
  not have;
- an old agent's sign-in can be written back when its token refreshes. Control Room undoes that up to five times,
  then ends the switch with "Something keeps writing …'s sign-in back".

If they still want it: after the swap, restart each agent yourself, with their yes for each, the way
`agents.md` § Restarting an agent says (its script; never `--continue`, never the id on the process's command
line). Do not build a restarter of your own.

## Steps

1. **The main sign-in.** Run `claude auth status --json`. `loggedIn` true and an `email` = done. Otherwise ask the
   user to open the Terminal app and paste `claude auth login --claudeai` (it opens their browser; README › the user
   cannot run a command in your window); then run the status again.
2. **A second account, only on their ask.** Agree on a folder under `~/.control-room/` (for example
   `~/.control-room/claude-second`), and write its full absolute path, not `~`. Create it.
3. **Run the sign-in yourself; the user only signs in in their browser.** Tell them a browser page is about to
   open, then in a throwaway tmux on its own socket (`tmux -S /tmp/crlogin new -d`, the line sent to it with
   `send-keys`) run `CLAUDE_CONFIG_DIR="<that folder>" claude auth login --claudeai --email <the other account>`.
   It opens their browser; they sign in with that account there. Read that pane until it says it is signed in,
   then kill that tmux server. Their main sign-in is not touched by this. Then
   `CLAUDE_CONFIG_DIR="<that folder>" claude auth status --json` must name that account. Only if the pane asks for
   a code the page shows: have the user open the Terminal app and paste that same line there instead.
4. Back up `~/.control-room/config.json`, add the folder to `parkedDirs` (a list), read it back.
5. With their yes, restart Control Room.

## The buttons (so you can answer questions)

- **Settings › Claude account › Accounts and usage…**, or the "Claude · name@" line above the meters: one card per
  account with its meters; the other account's card holds "Switch to name@".
- **Switch** first sends every running agent a fixed note asking it to stop at a safe point and reply
  `Ready to switch.` (or `Not ready:` and why). The swap runs by itself once every asked agent is ready with no
  background task running, or on the user's **Switch now**. **Cancel** works until the swap starts.
- **On the phone**, Switch now asks Face ID, and a switch started there never swaps by itself (`phone.md`).
- **At the plan's limit** no note is sent: stopped agents cannot answer, so the swap runs at once from the Mac.
- "Switch when the flush ends" belongs to an add-on; without it the button is not shown.

## Check

- `claude auth status --json` names the main account, and Control Room's line above the meters shows the same name.
- With a second account: `CLAUDE_CONFIG_DIR=<folder> claude auth status --json` names the other account, and after
  the restart the account screen shows two cards, one "Signed in".
- Do not run a real switch as a check. Say plainly that the swap itself was not checked, and why: it stops every
  agent's work and nothing here brings them back.

## Turning it off

Remove the folder from `parkedDirs` and, with their yes, restart Control Room: the switch is gone, the main sign-in
is untouched. To sign the parked account out as well, ask the user to run
`CLAUDE_CONFIG_DIR=<folder> claude auth logout`. Leave the folder and the "Control Room · Claude …" keychain items
alone unless they ask; removing a keychain item is theirs to do, in Keychain Access.
