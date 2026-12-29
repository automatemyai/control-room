# The move to Switchboard: is this Mac ready?

For the keeper, never shown to the user. The app is called Switchboard on its face, but underneath it still carries
its old identity: the app's folder name in Applications, its id, its signature, its settings folders. The move gives
a Mac the new identity, once, on the user's own click at that Mac. **It is off until the user asks for it on this
Mac**: never bring it up, and never turn it on to get ahead. The check below is safe at any time.

## What the check is

`cr-move.mjs check` reads this Mac and prints one row per thing a move must carry or wait for. It is read-only: it
writes no file, changes no setting, opens no window and starts nothing that can put a question on the user's
screen. Run it whenever asked; running it twice does no harm.

```
node "<source folder>/hooks/cr-move.mjs" check
```

(`node` and `<source folder>` on a Mac with no source folder: README § Rules for every guide.) Add `--json` for a
script: `{ ready, fix, rows }`.

Each row starts with one of:

| Mark | Means | What you do |
|---|---|---|
| `ok` | Nothing to do. | Nothing. |
| `FIX` | In the way of a move. The line under it (`→`) is the one thing to do. | Do it if it is yours to do (ask first where README says ask), then run the check again. |
| `note` | Something a move must carry, or the user does again afterwards. | Keep it for the report below. Change nothing. |
| `?` | Could not be read. | Say which, and what the row says was tried. |

The last line is `Ready: …` or `Not ready: <the one thing to do>`.

## The rows

- **This Mac**: macOS 26 or newer, Apple silicon.
- **The app**: the version, the app's id, how it is signed, and whether it was built here from a source folder or
  installed from a release. A copy running from a disk image or a temporary folder is a `FIX`: a move never starts
  from one.
- **Free space**: room for a backup of the two settings folders plus the new app.
- **Nothing under way**: a queued Claude Code restart is a `FIX` (let it finish). Agents at work are a `note`: a
  move does not wait for them; they keep running through it, and it never stops, clears or types into one.
- **Claude Code**: the version of the copy the app runs. Never in the way.
- **Settings file**: `~/.control-room/config.json` parses; how many settings and agents, which add-ons, whether
  this is a Mac with no window, whether it has its own `appIdPrefix`, its `macName`.
- **Sign-ins and pairings**: which of the app's sign-in and pairing files this Mac has (names only), how many add-on
  tokens, phone passkeys, linked Macs and saved folder grants. These are files; a move copies them. The phone's Home Screen app
  is the one thing added again after a move.
- **Claude Code hooks**: how many commands in `~/.claude/settings.json` name the app's folder, and under which
  kind of folder (the installed app, another copy, the source folder). A command pointing at a folder that is gone
  is a `FIX`: run `hooks.md` again.
- **Background jobs**: the app's start-at-login and restarter jobs. One pointing at an app that is gone is a `FIX`.
- **Permissions to give again**: what macOS will ask about after a move. macOS shows its own list only to a
  program with Full Disk Access; without it the row says the list is "from the setup" (worked out from where the
  agents' folders are and which parts are on). Never grant Full Disk Access to read it, and never open a guarded
  folder to find out: that puts a dialog on the user's screen.

## What to do with the result

1. Tell the user one line: ready, or the one thing in the way. Nothing else unless they ask.
2. Do not fix a `note`. Do not rename, move, re-sign or reinstall anything "to get ahead": the move does all of it
   in one step, and a half-done one by hand is what it cannot recover from.
3. If a row reads `?`, or a row is wrong about this Mac, send it to the maker (`feedback.md`): the move is being
   built from what these checks find. Send the rows as printed; they hold no token, key, host or message.

## The move itself, when the user asks for it

Only for an app installed from a release. A Mac that builds its own app from source has no move yet: say so.

1. Run the check. `Not ready`: do its one thing first.
2. Add `"moveToSwitchboard": true` to the settings file (`config.md`). No restart.
3. Tell the user: Settings › Updates, then **Move** (on a Mac with no window: the menu bar icon, then **Move to
   Switchboard…**). The click is theirs, at that Mac. It downloads the new app, then restarts, about a minute. Agents
   keep running. macOS asks again for the permissions the check listed.
4. Afterwards the app is `Switchboard.app`, the settings folder is `~/.switchboard` (the old name still works), and
   the old app is kept in `~/.switchboard/old-app/`. Leave it there. The phone's Home Screen app is added again.

If it stops, the row says why and nothing was changed; if the new app never starts, the old one comes back by itself.
"The move isn't finished" after five minutes: the line under it is the reason. Fix that, then **Check Again**; or **Go
Back**, which opens the old app with the settings from before the move. The log is `move.log` in the settings folder;
send it to the maker (`feedback.md`) if the reason is not one you can fix.

## Check

The command exits 0 and its last line starts with `Ready:` or `Not ready:`. Then compare one row with the Mac:
Settings › Updates shows the same version as the row "The app".
