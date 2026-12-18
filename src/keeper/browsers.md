# Browser live view: watching an agent's Chrome

For the keeper, never shown to the user. When one of the user's agents holds a Chrome open (a sign-in it works
through, a site it reads), Control Room can show that page as a small live picture in the agent's chat, let the user
enlarge it, and let them click and type in it when the agent needs them or when they take control.

**Control Room starts no browser and ships no launcher.** It only reads a folder. The user's own project must write
one small file per browser into that folder (below). With nothing writing there, this part is on and shows nothing.

**Ask first.** This part is on by default: set it up unless the user says no, and tell them in your own words what
it is. Say plainly, once:
- anyone who can see their Control Room window or their paired phone can see the pages their agents have open;
- pictures are kept in memory only, never in a file or a log, and a page's address is shown as its host only;
- Control Room reaches a browser through Chrome's debugging port on this Mac only (127.0.0.1), and that port can
  drive a signed-in browser. So the folder below must be theirs alone (mode 700), and nothing but their own
  launcher may write to it.

Changing their project's launcher so it writes the file is a change to their project: their yes, in their repo, not
here.

## What the code expects

Config `browsersDir`: an absolute folder (`config.md`). Unset = no live view and no "Unlisted Chrome" rows.

### One file per browser: `<browsersDir>/<pid>-<login>.json`

- **File name.** `<pid>`: the process id, digits, no leading zero. `<login>`: a short name for what the browser is
  signed in to; it starts with a letter or digit, then letters, digits, `.` `_` `-`, 64 characters at most. Example:
  `4242-portal-acme.json`. A file with any other name is ignored.
- **A plain file, 64 KB at most**, holding one JSON object:

| Field | Needed | What it is |
|---|---|---|
| `profileDir` | yes | The Chrome profile folder (its `--user-data-dir`), absolute, 1,024 characters at most. |
| one owner | yes, exactly one | `agent`, `lane` or `robot` (below). None, or two, and the file is ignored. |
| `viewOff` | yes | Must be exactly `false` to show a picture. Missing, `true` or anything else reads as off. |
| `pid` | no | The process whose life the entry follows. Left out = the number in the file name. |
| `login` | no | Left out = the name in the file name. 60 characters are kept. |
| `startedAt` | no | When it started: milliseconds, or an ISO time. |
| `port` | no | A fixed debugging port, 1024–65535, for a launch that pins one. |
| `window` | no | `"asked"` (the user asked for a window) or `"site"` (a site refuses a headless sign-in). Either one stops the visible-window note below. Anything else reads as not said. |
| `waitingSince` | no | A time (as `startedAt`): the browser waits on the user. Counts only while `viewOff` is `false`. |

- **The owner decides where it shows.**
  - `agent`: a name, 40 characters at most (letters, digits, spaces, `.` `_` `-`). When it equals a roster key
    (case ignored; the key must start with a letter and hold only letters, digits, `_` `-`, 32 at most), the picture
    shows in that agent's chat. `terminal` means the user's own terminal. Any other name shows in no chat.
  - `lane`: 1 to 3 letters or digits, matched against roster KEYS the same way. Only useful when a roster key is that
    short; otherwise use `agent`.
  - `robot`: a launchd job's label. With config `robots.prefix` set, it must start with that prefix or the file is
    ignored. It shows in no chat.
- **A malformed file is left alone and ignored.** It is never repaired or deleted.
- **The folder is read every 2 seconds** and on any change in it. An entry shows while its `pid` is alive. 🚨 When
  the `pid` is dead, **Control Room deletes the file.** So `pid` must be a process that lives as long as the browser.

### How Control Room finds the page

- With `port` in the file: that port must answer on 127.0.0.1.
- Without it: Control Room reads `<profileDir>/DevToolsActivePort`, the file Chrome writes when it is started with a
  debugging port. Line 1 is the port; line 2 must name the same browser that answers on that port, so a stale file
  from an earlier run is refused.
- No port, no answer, or a port two live entries on different profiles claim: the entry still shows, as a slim line
  reading "no live view". That is not an error.
- Two live entries on the same profile and port (a holder and the run that took its Chrome over) show once, owned by
  the newest `startedAt`.
- **Any entry with the view off turns off every entry on that profile.**

The launcher never needs `--remote-allow-origins`: Control Room connects from its main process, not from a page.

### What Control Room may do to the browser

Only this, enforced in one file (`src/main/cdp.js`), which throws on anything else:
- read which pages are open (their hosts only);
- stream one page as pictures, about 2 a second, at most 6 streams at once (a seventh reads "busy");
- pass on the user's own clicks, scrolls, typed text and a few keys (Enter, Tab, Backspace, Delete, Escape, arrows),
  and only while that browser waits on them or they took control, from the enlarged view.

It never navigates, reads page text, cookies or storage, or runs script in the page. A stream runs only while
someone is looking and stops within 2 seconds of the last look.

### Where it shows

- **A roster agent's browser:** a tile floating over that agent's chat, in the Mac window and on the phone. A click
  or tap enlarges it. The agent's row carries a pill with the browser's name.
- **Any other browser** (`terminal`, a `robot`, an `agent` that is no roster key): in the robots add-on's
  panel, under "Other browsers". With that add-on off: Settings › Other browsers (the Mac and the phone), a row
  that is there only while there is one to list, with how many; each line has Watch.
- **Unlisted Chrome:** every 10 seconds Control Room reads the Mac's process list and names any automation Chrome
  (one started with its own profile folder, a debugging flag or `--headless`) that no entry covers, with its memory
  and age and "can't view". The user's everyday Chrome is never listed. It is drawn in that same "Other browsers"
  list, wherever that list is.
- **Words on a tile or line:** "Live"; "Signing in…" while the view is off and the browser started under 2 minutes
  ago, then "View off"; "No live view for this browser"; "No page open"; "Browser closed".
- **The name** on the pill and in notes comes from the login: its parts split on `-` `_` `.` and capitalized
  (`portal-acme` → "Portal Acme"). Config `loginWords` and `loginTrim` change that (`config.md`).

### Hand-over: the agent's side (optional, the launcher's to build)

Control Room writes and reads four small marks under `browsersDir`, each named by the entry's id (`<pid>-<login>`).
It creates the folders it writes (mode 700, files 600). An agent's browser code that honors them gets the full loop;
one that ignores them still gets the picture.

| Mark | Who writes | Meaning |
|---|---|---|
| `needs/<id>.json` | the agent | `{ "since": <ISO time>, "reason": "<one line>" }`, 4 KB at most. The browser shows "Needs you" with the reason (120 characters shown). Counts only while the entry's `viewOff` is `false`. |
| `done/<id>` | Control Room | The user pressed Done on a Needs-you. The agent reads it, removes it and its own `needs` file, and goes on. |
| `control/<id>` | Control Room | The user holds the browser (Take control). Rewritten every 2 seconds while they hold it, deleted when they finish, close the view or look away, and on quit. The agent must not click, type or navigate while it is fresh. Read its age, not only that it exists: a crash can leave one behind. |
| `ack/<id>` | the agent | Touched about once a second while the agent is paused for the user. Under 3 seconds old → the badge reads "You have control". None within 5 seconds of their click → "Agent may still be driving". |

`waitingSince` in the entry is the older, simpler ask: "Needs you" with no reason.

When the user takes control of, or finishes with, a roster agent's browser, Control Room types a note into that
agent's chat: "<their name> took control of the <browser name> browser — wait until they are done." and
"<their name> is done with the <browser name> browser." An agent that does not pause on `control/` has only that
note to go by.

## Steps

1. Ask what in their projects opens a Chrome for an agent. Nothing does: do steps 2 and 3 only, and tell them the
   part is on and will stay empty until something writes an entry.
2. Make the folder, theirs alone: `mkdir -p <folder> && chmod 700 <folder>`. Pick a folder under their home that no
   repo tracks and no sync service copies.
3. Back up `~/.control-room/config.json`, set `browsersDir` to that absolute path, read the file back, and ask
   before restarting Control Room (`config.md`).
4. With their yes, in their project: have the code that starts the browser write the entry file once Chrome is up
   (write a temporary file, then rename it, so Control Room never reads half a file; mode 600), with `viewOff:
   false`, the roster key as `agent`, and a `pid` that lives as long as the browser. Start Chrome with its own
   profile folder and a debugging port. The launcher should remove its entry when it closes the browser; Control
   Room removes it anyway once the `pid` is gone.
   🚨 **Headless by default: `--headless=new`.** The live view and the hand-over (Needs you, Take control, Done) are
   how the user sees the page and signs in, so a window on their screen is never needed for that. A real window
   only when the user asks for one, or a site refuses a headless sign-in; say which in the launcher's own words.
   Write this rule into the project's own notes in those words ("headless by default"), not only "can run
   headless", or its agents will pick a window. A launcher that opens a window on purpose writes `"window": "asked"`
   or `"site"` in the entry; otherwise Control Room types one line labelled "[Control Room · automatic: Visible window]" into the
   agent's chat at its turn end, asking it to reopen headless or say why not. It never closes the browser.
5. Only if they want the hand-over loop: build the agent's half of the four marks above into that same code.

Not measured from this guide: the exact Chrome flags for their launcher. Read what their browser library does
(some drive Chrome through a pipe and open no port; then there is a line, never a picture). A launcher that pins its
port (`--remote-debugging-port=<n>`) should put that port in the entry's `port`; one launcher saw no
`DevToolsActivePort` file in that case. Whether a
headless Chrome started with `--remote-debugging-port=0` writes `DevToolsActivePort` and streams in the tile is
unmeasured: check it on the first launcher that does it.

## Check

- `stat -f %Lp <folder>` prints `700`; after the restart the app starts as before.
- With a launcher: start one browser for a roster agent. Within about 2 seconds a tile appears in that agent's chat
  and reads "Live" with the page's host; a click enlarges it; closing the browser makes the tile go and the entry
  file is gone from the folder.
- A slim "no live view" line instead of a tile: Chrome opened no debugging port, or the port did not answer.
  Nothing at all: read the entry against the table above (file name, exactly one owner, `profileDir` absolute, the
  owner equal to a roster key).
- With no launcher, say plainly that the picture was not checked, because nothing writes an entry yet.

## Turning it off

- **All of it:** remove `browsersDir` from the config and restart (ask first). The folder and their launcher are
  left as they are; nothing reads them.
- **One browser:** its launcher writes `viewOff: true`. The picture stops at once and no click or key reaches it.
