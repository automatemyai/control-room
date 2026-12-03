# Robots: the user's Mac automations in one list

For the keeper, never shown to the user. The robots add-on (`src/addons/robots/`) lists the user's own launchd jobs:
each one's schedule in plain words, its last run, and whether it needs a look. It is off by default. Turn it on only
for a user who runs scheduled jobs on this Mac and wants to see them; it adds nothing for anyone else.

**It only reads.** The only launchd commands it runs are `launchctl list` and `launchctl print`. It never loads,
unloads, starts or stops a job, and it never opens a log file: it reads a log's modified time and nothing else.
Starting or stopping a robot stays in Terminal.

**Ask first.**
- Which jobs are theirs to list. You need one label prefix that all of them share (`com.example.`). If their jobs
  share no prefix, say so: the add-on lists one prefix and cannot list two.
- Whether an agent should be asked to fix a failing robot, and which agent owns which robot. Without owners the list
  still works; it only has no fix button.
- A restart of Control Room (config is read once, at start).

## What the code expects

- **Where it looks:** `~/Library/LaunchAgents/` only, for files named `<prefix>….plist`. A job in
  `/Library/LaunchAgents` or `/Library/LaunchDaemons` is never listed.
- **Every minute**, and when the panel opens (at most every 5 seconds), it reads each plist with
  `plutil -convert json`, launchd's state for its label, and the modified time of its `StandardOutPath` /
  `StandardErrorPath` files. From a plist it keeps the label, the schedule, `Disabled` and those two log paths.
  Program arguments and environment values are dropped.
- **Schedule words** come from the plist: `KeepAlive` ("Always on"), `StartInterval` ("Every 15 min"),
  `StartCalendarInterval` ("Daily 7:20 AM"), `RunAtLoad` ("At login"), `WatchPaths`, else "Only when started by hand".
- **Health**, first match wins:
  - Not loaded: the plist is there and launchd does not have it (or `Disabled` is true).
  - Running.
  - Failed: an always-on job that is not running, or a last exit code that is not 0 (or a signal).
  - Stale: no run for longer than its schedule allows. An interval job: twice its interval, at least 10 minutes. An
    hourly job: 2 hours. A daily job: 26 hours. A weekly job: 7 days and 2 hours. A job with no schedule is never stale.
  - OK.
- **Last run** is the newest of: launchd's run counter growing between two reads, its stdout/stderr files' modified
  times, dated run logs beside them (below), and the robot's own run file (below). A job that prints nothing and
  writes neither reads as old; give it one of the two.
- **Where it shows:** Settings › Robots (both the Mac window and the phone), with a count of the ones that need a
  look; the gear gets a dot for Failed or Not loaded; the sidebar gets a Robots group holding only those running or
  needing a look. The healthy ones are folded under "N healthy".
- **Control Room's own two rows** are always in the list while the add-on is on: "Control Room self-check" and the
  Claude Code signals check. Their owner is config `keeper` (you), when that is a roster key.

## The `robots` key

One object in `~/.control-room/config.json`. Each part is checked on its own; a part that fails its check is dropped
silently, the rest stay.

| Part | What it is | Check it must pass |
|---|---|---|
| `prefix` | The label prefix listed. Unset = no launchd rows, only Control Room's own two. | Letters, digits, `.`, `-`; must END with a dot (`com.example.`); at most 62 characters. |
| `names` | A clearer name per robot, keyed by short id (the label without the prefix). | Name at most 60 characters. |
| `words` | How one part of a label is written (`"hvac": "HVAC"`). | Key lower-case letters and digits; word at most 40. |
| `purposes` | One plain sentence per robot, by short id, shown on its page. A robot not listed shows none. | At most 200 characters, one line. |
| `runLogs` | Per short id, a list of name prefixes of its dated run logs. | 1 to 8 prefixes of letters, digits, `.`, `_`, `-`. |
| `runDir` | The folder of the robots' own run files. Unset = none read. | Absolute path. |
| `ownerKey` | The owner file's key for a robot, with `{label}` in it exactly once (`jobs/{label}.plist`). Unset = the label itself. | Letters, digits, `.`, `_`, `/`, `-`; no `..` part; at most 200. |

Without `names`, a name is built from the label: `com.example.hvac-nightly` reads "Hvac nightly", or "HVAC nightly"
with the `words` row above. Write `purposes` with the user, in their words; never guess what a job does from its name.

Two more keys, outside `robots`:

- `robotOwnersFile`: an absolute path to a JSON object, one row per robot, `"<owner key>": "<roster key>"`. The
  roster key is matched without case. A robot with no row, or a value no roster agent has, reads "Owner unregistered"
  and has no fix button; nothing is guessed. Keep this file in the user's project or in `~/.control-room/`.
- `serverRobotsUrl`: an `https://` link shown under the list as "Server robots", for a user whose server jobs have a
  status page of their own. Control Room only links to it and reads nothing from it.

## Dated run logs and the run file (the user's project writes these)

Both are optional, and both are for jobs that print nothing, so launchd's own log files never change.

- **Dated run logs.** In the same folder as the job's stdout or stderr file, files named
  `<prefix>-YYYY-MM-DD….log`. The prefix is the robot's short id unless `runLogs` names others. Only names and
  modified times are read; the six newest names are checked.
- **The run file.** `<runDir>/<full label>.json`, written by the job after each run: a plain file (not a link), at
  most 4,096 bytes. Fields, all checked, anything else ignored:
  `{ "label": "<the full label>", "at": "<ISO time of the run>", "status": "ok" | "failed", "dry_run": true | false, "next": "<ISO time, optional>" }`.
  A wrong label, a bad type or a time in the future drops the whole file. It changes the verdict in one case only:
  `status` is `ok` and `at` is newer than launchd's own last run. Then a Failed or Stale robot reads "Fixed since:
  last run ok …" (a real run) or "Fixed: test run ok …; first real run …" (`dry_run` true). This is what lets a job
  that was fixed and re-run by hand stop reading Failed until its next scheduled run. Make the folder mode 700 and
  each file 600.

## "Have X fix it"

Shown on a robot's page when it is Failed, Not loaded or Stale and has an owner. On the user's click, Control Room
sends the owner one message through the ordinary Send (`permissions.md`), without opening its chat: the robot's name
and label, what is wrong, its log paths (paths only), and "Please read its log, find the cause, fix it, and tell me
what happened." Then it follows the fix:

- The owner busy with a prompt or with text in its box: held, retried every 20 seconds.
- Typed and never seen in the owner's chat after 3 minutes idle: "Never reached X".
- No result after 2 hours: "No word from X".
- The owner's turn ends: the robot leaves "Needs a look" and waits under "Waiting on next run" until it runs again.
  A run that fails brings it back.

"Show log" (the Mac window only) shows the log file in Finder. Control Room does not open it.

## Steps

1. With the user, list their jobs: `ls ~/Library/LaunchAgents`. Agree the prefix. Never rename a job's label to fit
   one: a rename is a new job to launchd.
2. Back up `~/.control-room/config.json`. Add `"robots"` to `addons` and write the `robots` object: `prefix` first,
   then `purposes` for the jobs they can describe.
3. If they want the fix button: write the owner file, set `robotOwnersFile`, and `ownerKey` only when the file's keys
   are not bare labels. Set `keeper` to your own roster key (`config.md`).
4. Parse the config (`python3 -m json.tool`), read it back, then ask for the restart.

## Known limits (tell the user when one applies)

- **Every time is on the Mac's own clock**, and the page names the zone ("Central", "Pacific"). A Mac whose zone
  changes shows the new zone after Control Room restarts.
- **One prefix.** Jobs under two prefixes cannot both be listed.
- **Browsers with no chat** (`browsers.md`) are drawn at the top of this add-on's panel and nowhere else.

## Check

- Settings › Robots opens a list with one row per plist under the prefix, plus Control Room's own two rows. Count
  them against `ls ~/Library/LaunchAgents/<prefix>*.plist`.
- Each row's schedule words match what the user expects. A wrong one means the plist says something else: show them
  the plist's timing keys, do not edit it without their yes.
- A robot they know is healthy reads OK with a last run. If it reads old or "No run yet", it prints nothing: add
  `runLogs` or a run file.
- If you set owners: a robot's page shows its owner's name. "Owner unregistered" means the owner file's key or value
  did not match; compare the key against `ownerKey` with the label filled in.
- Do not make a robot fail to test the fix button. Say plainly that the button was not checked until one fails.

## Turning it off

Remove `"robots"` from `addons` and restart. The panel, the Settings row, the gear's dot and the sidebar group go.
No job is touched: launchd runs them exactly as before. The `robots` object can stay in the config; nothing reads it
except the browser live view, which uses `prefix` to accept a robot's browser entry (`browsers.md`).
