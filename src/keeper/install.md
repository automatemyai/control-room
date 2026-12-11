# Install: building Control Room on a user's Mac

For the keeper, never shown to the user. Control Room reaches a Mac one of two ways. **Usually from the disk image**
(the top README's Install): the user drags the app to Applications and its first-open page does the first steps (it first asks how the Mac is used; a Mac that only runs agents gets no keeper: `link.md`); of
this guide only § Updates applies. **Or built from a source folder** (this guide), for a user who changes the app
itself: the same command installs the first time and every update.

## What the Mac needs first

- **Node and npm** (Node 20.11 or newer: the build script uses `import.meta.dirname`). With Homebrew, `brew install
  node`; the hooks then use Homebrew's stable link (`/opt/homebrew/bin/node`), so a Node upgrade does not break them.
- **Xcode Command Line Tools** (`xcode-select --install`; the user clicks Install). The build runs `swiftc`,
  `codesign`, `plutil` and `ditto`; without `swiftc` the build stops after Control Room itself is installed.
- **Claude Code**, signed in, and **tmux** (on Apple silicon the app carries its own; `agents.md`). Control Room starts and shows agents; both need Claude Code.

Installing any of these is the user's yes.

**Folder access.** The agents run under Control Room, so macOS asks the user once per protected folder (Desktop,
Documents, Downloads) the first time an agent reads one. The first-open page's "Let your agents open your folders"
row brings those asks forward; a no is changed in System Settings › Privacy & Security › Files and Folders.

## Steps

1. **Pick the source folder with them**: one that will stay put (the hooks and the self-check name it by absolute
   path), under their home, outside iCloud Drive. Put the source there.
2. **`npm install`** in that folder. It brings Electron (the app's runtime) and the few packages the app needs. Electron's
   runtime itself is downloaded by step 4 the first time (Electron 45 and later have no install script), so step 4 needs the network once.
3. **Once per Mac: `node scripts/make-signing-cert.mjs`.** It adds a local code-signing certificate, "Control Room
   Local", to the login keychain (the key is made in a private temp folder, imported, then deleted). Every build is
   then signed by the same identity, so macOS keeps the user's keychain "Always Allow" across updates. Without it each
   build is signed ad hoc and macOS asks again after every install. Re-running does nothing once it is there.
4. **`npm run install-app`.** It assembles `dist/Control Room.app` from the Electron runtime, `src/` and the run-time
   packages, signs it, and swaps it into `/Applications/Control Room.app` (copied beside the installed app first, so a
   failed copy never leaves Applications without it). Then it runs the install step of each add-on the user's config
   turns on (`src/addons/<name>/build.mjs`, when the add-on has one). An add-on the config's `addons` list leaves out
   gets its cleanup step instead (the same file's `uninstall()`, when it has one): the mail sidebar add-on's removes
   the Dock app it had made.
5. **First time: open Control Room** from Applications. Until the user has signed in to Claude Code (`claude` in
   Terminal, once), Settings › Self-check shows "Sign in to Claude Code first" on its signals row and starts no
   session; it runs by itself within the hour after the sign-in.
6. **Set `sourceDir`** in the config to the source folder (`config.md`), and make sure claude trusts that folder:
   start `claude` in it once and have the user accept "Do you trust this folder?". The self-check's signals check
   starts its throwaway sessions there and fails in a folder claude does not trust. That check looks for node and
   tmux in `/opt/homebrew/bin` and `/usr/local/bin` (tmux also in `/usr/bin`), and for claude there or in
   `~/.local/bin` or `~/.claude/local`; a program in none of those is then looked for in the folders on the app's
   PATH. An app opened from Finder has a short PATH (`/usr/bin:/bin:/usr/sbin:/sbin`), so a program installed
   somewhere else (MacPorts, nvm) is found only if the app was started from a terminal.

## Link Router

With `linkrouter` in `addons`, every install also builds `/Applications/Link Router.app` (the add-on's install step;
it needs `swiftc`, which the Xcode command line tools bring). It is a small app with no Dock icon that can be the
Mac's default browser and hand each link to Control Room, and it does nothing until the user makes it the default
browser. Without the add-on it is not built (`linkrouter.md`).

## Updates

**Installed from the disk image** (the usual way): nothing for you to run. The app reads its release feed about a
minute after it starts and hourly after; a newer version shows "Update available". The user's Update click downloads
the new disk image, checks it (the release's SHA-256, the app's signature, the same app, the version the release
names), swaps it in for the running app and shows "New version ready"; their next click relaunches into it. A failed
step shows "Couldn't update: <why>" and the button again; the log is `~/.control-room/update-source.log`. To point the
app at another feed, set `updateFeed` in the config (`config.md`).

**Built from a source folder** (this guide): bring the source folder up to date, then steps 2 and 4 again. Do NOT quit or restart Control Room: the running app
watches the installed one, shows "New version ready", and the user reloads or relaunches from that pill when it suits
them. Restart it yourself only when it is frozen, and tell them.

Never run `npm run install-app` from a second copy of the source on the same Mac: it installs over their app.

## Check

- `diff -rq src "/Applications/Control Room.app/Contents/Resources/app/src"` prints nothing.
- `codesign -dvv "/Applications/Control Room.app"` prints `Authority=Control Room Local` (after step 3).
- The app opens and shows its sidebar. With no `roster` in the config it lists no agents: that is the next guides' work.
