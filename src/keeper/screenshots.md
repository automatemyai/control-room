# Screenshots: setting it up for a user

For the keeper (the agent that keeps this user's Control Room), never shown to the user. Screenshots is off until the
config names a folder. The user says they want it; you do each step and ask only for what only they can decide.

**What they get.** Their screenshots and screen recordings in Control Room's right sidebar (under Notes), a
Screenshots tab on the phone, a Screenshots row in the composer's + menu, and a Find action. One click attaches one to
an agent's composer. Behavior: SPEC.md § Screenshots.

## Steps

1. **Pick the folder with them.** Default: `~/Library/Mobile Documents/com~apple~CloudDocs/Screenshots` (iCloud Drive ›
   Screenshots), so every Mac on their Apple ID shares one folder. No iCloud Drive, or they would rather not: any
   folder under their home, e.g. `~/Pictures/Screenshots`. Create it if missing, and a `Keep` folder inside it (Control
   Room's Keep button moves a file there).
2. **Point macOS's screenshots at it** (ask first: this changes where every screenshot they take lands):
   `defaults write com.apple.screencapture location "<folder>"`, then `killall SystemUIServer`. Read it back with
   `defaults read com.apple.screencapture location`.
3. **Their other Mac, if they have one:** step 2 there too, same folder. Only an iCloud folder is shared between Macs.
4. **Offer the 30-day cleanup** (their choice; without it nothing is ever removed). Control Room's tiles say a
   screenshot "goes away" 30 days after it was made "unless kept", which is only true with this installed. A launchd
   job on ONE Mac, daily, that has Finder move top-level `.png` and `.mov` files older than 30 days to the Trash and
   never touches `Keep/`:
   - an AppleScript run by `/usr/bin/osascript`: `tell application "Finder"` to `delete` (every file of the folder
     whose modification date < (current date) - 30 * days and (name extension is "png" or name extension is "mov"));
   - a LaunchAgent in `~/Library/LaunchAgents/` with a label of the user's own (never a project's prefix), on a
     `StartCalendarInterval`.
   Finder must do it: macOS refuses a launchd shell script on iCloud Drive. ⛔ Never grant bash Full Disk Access to get
   around that. The first run asks the user to let osascript control Finder: tell them to expect it.
5. **Set the key.** In `~/.control-room/config.json` (mode 600; read it back after writing), add
   `"screenshotsDir": "<the absolute folder>"`. A relative path counts as unset.
6. **Restart Control Room** (the config is read once, at start). Ask the user first: a restart interrupts them.
7. **Check.** The sidebar shows a Screenshots part and a second icon at its top right; taking a screenshot adds a tile
   within a second or two. On the phone, a Screenshots tab in the bottom bar.

## Turning it off

Remove `screenshotsDir` from the config and restart Control Room. Nothing is deleted: the folder, its files and macOS's
screenshot location stay as they are. Offer to remove the cleanup job (`launchctl bootout`, then its plist and script).
