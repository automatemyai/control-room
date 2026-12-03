# Link router: where a link opens

For the keeper, never shown to the user. The link router add-on (`src/addons/linkrouter/`) decides where a web link
opens. It is off by default. It does three separate things; a user may want one and not the others:

1. **A browser profile per site.** A link to a host the user lists opens in the Dia profile they name for it.
2. **A Mac app per site.** A link to a host the user lists opens in a Mac app instead of a browser.
3. **Open on laptop.** A link on this Mac opens on the user's laptop instead: one link by right-click, or every link
   while the laptop is nearby.

**Read the limits before you offer it.** Profiles are built around the Dia browser:

- With the add-on on, a link clicked in Control Room opens in the browser named by `linkBrowser` in the config, and
  in Safari when that key is unset. It never follows the Mac's default browser (with the helper as the default, that
  would loop). Set `linkBrowser` to the browser they use BEFORE you turn the add-on on, or they will notice at once.
- Profiles work only in Dia. There is no profile rule for any other browser.
- "Give links back to the browser…" in Settings makes the `linkBrowser` browser the default again (Safari when it is
  unset or not installed), not whatever was the default before. The row's tooltip names it.

**Ask first.**
- Which of the three they want, and which browser links clicked in Control Room should open in from then on (`linkBrowser`).
- A restart of Control Room (the config is read once, at start).
- For Open on laptop: that it is a trust link between two Macs (below), and that they turn on Remote Login on the
  laptop and paste one line there themselves.
- Before the default browser changes. Only their click in Settings does it, and macOS asks them to confirm.

## What the code expects

- **Off** (its name not in `addons`): every link opens the way any link does, in the default browser. There is no
  Settings › Laptop section and no right-click or long-press menu on a link.
- **On**, it listens on `127.0.0.1:4181` (fixed) and takes a link only with the token in
  `~/.control-room/link-router/token` (made at first start, readable by this user only). Never print the token.
- **The order for one link** (`routerlib.js` decide), first match wins:
  1. Not an http or https link: left alone.
  2. Its host is a `linkApps` row: that app, on this Mac.
  3. The laptop switch is off, or no laptop is set up: this Mac's browser.
  4. A local address: this Mac's browser. Local means `localhost`, a name ending `.local`, `.internal` or `.ts.net`,
     a name with no dot, and the private number ranges (10.x, 192.168.x, 172.16–31.x, 127.x, 169.254.x, 100.64–127.x).
  5. A sign-in that calls back to this Mac (a value in the link's query is itself a local link): this Mac's browser.
  6. The laptop did not answer the last check: this Mac's browser.
  7. Otherwise: the laptop. If the laptop refuses, the link opens here.
- **This Mac's browser** means the `linkBrowser` browser, then Safari when it will not open the link (log line
  "link: <bundle id> did not open it"). Unset: Safari alone. When it is Dia (`company.thebrowser.dia`): Dia in the
  link's profile, then Dia plainly, then Safari, and Dia is asked only when `Dia.app` is in `/Applications` or
  `~/Applications`.
- **`linkBrowser`** (config): one bundle id (`com.google.Chrome`; find one with `osascript -e 'id of app "Name"'`):
  letters, digits, `.` and `-`. Never the helper's own id. A value that is not a bundle id counts as unset. Settings
  names the browser by the id's last part ("Chrome"); that name is the only place it shows.
- **`linkRules`** (config): rows `{ "host": "app.example.com", "space": "Work" }`. `host` matches that exact host or
  any subdomain of it, any case. `space` is the Dia profile's name, any case: letters, digits, spaces, `.` and `-`,
  60 characters at most. A bad row is dropped without a warning. The same rows pick the profile on the laptop.
- **`linkApps`** (config): rows `{ "host": "mail.example.com", "app": "com.example.mail" }`. `host` matches that
  exact host only, never a subdomain. `app` is the app's bundle id (`osascript -e 'id of app "<its name>"'` prints
  it). The app is handed the https link itself, so it must be an app that opens its own web links. An app that is
  missing or refuses sends the link to this Mac's browser, and the log gets "link: <bundle id> did not open it".
  This rule comes ahead of the laptop switch.
- **The helper app.** While `addons` lists `linkrouter`, every install builds `/Applications/Link Router.app` (the
  add-on's install step, `build.mjs`; `install.md`). So after adding the add-on, install once more. It has
  no Dock icon. Once it is the default browser, macOS hands it every link clicked in another app and it passes each
  to Control Room. When Control Room does not answer within 1.5 seconds it opens the link itself: the `linkApps`
  app, else the `linkBrowser` browser, else Safari. It reads `linkApps` and `linkBrowser` from the config on every
  link, so those keys need no rebuild. It is also handed local `.html` files, and opens them in that browser.
- **Open on laptop** (`laptop.js`, `laptoplib.js`):
  - Control Room makes its own SSH key in `~/.control-room/laptop/` at the first Set up, and keeps the laptop's host
    key there too. It never reads or writes the user's own `~/.ssh` keys on this Mac.
  - The line the user pastes on the laptop writes `~/.control-room/open-link.zsh` there and adds the key to the
    laptop's `~/.ssh/authorized_keys`, restricted to that one script. The script opens an http or https link and
    nothing else, whatever this Mac sends. With a profile name it tries Dia's profile first, then the laptop's own
    default browser.
  - "Here" means the laptop answered on SSH's port (22) in a check made every 30 seconds; an answer older than 90
    seconds does not count.
  - The laptop's name and the every-link switch are kept in Control Room's own state, not the config. Only the
    user's clicks in Settings › Laptop set them.

## Steps

1. Back up `~/.control-room/config.json`. Add `linkRules` and `linkApps` rows for what they asked (either may be
   left out), then add `"linkrouter"` to `addons` (`config.md`). Read the file back.
2. Run `npm run install-app` (the add-on's install step builds the helper app), then with their yes restart
   Control Room.
3. **Profiles:** the first link to Dia makes macOS ask whether Control Room may control Dia. They must click Allow.
   "Don't Allow" sends every link to Safari from then on (log line "link: Dia did not open it"); it is undone in
   System Settings › Privacy & Security › Automation.
4. **Open on laptop**, only if they asked:
   1. On the laptop they turn on System Settings › General › Sharing › Remote Login, for their own user only, and
      read you the laptop's name shown there (like `Sams-MacBook-Air.local`; `user@name` when the laptop's user
      differs).
   2. On this Mac they open Settings › Laptop › Open on laptop…, type the name, click Next, then Copy line.
   3. They paste the line in Terminal on the laptop. It ends with "Open on laptop: ready".
   4. Right-click a link in Control Room › Open on laptop. The first link may ask on the laptop to let it control
      Dia: Allow.
5. **Every link to the laptop**, only if they asked: they click "Send every link to the laptop" in Settings ›
   Laptop. That covers links clicked in Control Room. For links clicked in other apps they also click "Make Link
   Router the default browser…" and confirm in macOS's own dialog.

## Check

- `curl -s -m 3 -o /dev/null -w "%{http_code}" -X POST http://127.0.0.1:4181/route` prints `403`: the router is
  listening and refused a caller with no token. Anything else: the add-on is not on.
- For each `linkApps` row: `"/Applications/Link Router.app/Contents/MacOS/Link Router" --app-for https://<host>/`
  prints the bundle id. Nothing printed: the row is wrong.
- `"/Applications/Link Router.app/Contents/MacOS/Link Router" --browser-here` prints the path of the browser the
  helper opens links in when Control Room is down. Safari's path with `linkBrowser` set: the id is wrong or that
  browser is not installed.
- Have them click a link in a chat for each rule and say where it opened. Do not open links yourself to test.
- Laptop: Settings › Laptop reads "Set up"; with the switch on it reads "Links → laptop" while the laptop is here
  and "Laptop away" when it is not. A right-click › Open on laptop ends in the toast "Opened on laptop".

## Known limits

- A link clicked inside a browser page stays in that browser. macOS hands the default browser only links from other
  apps.
- The port (4181), Safari as the last resort and the helper's install on every build are fixed in the code.
- Not measured: a link sent by Control Room itself landing in a Dia profile (the profile step was run from a
  terminal only), a live click on a `linkApps` link, and the profile step on a laptop.

## Turning it off

1. If Link Router is the default browser, change that FIRST: they click "Give links back to the browser…" (the
   `linkBrowser` browser, else Safari), or pick their own browser in System Settings › Desktop & Dock › Default web browser. With the add-on
   off and the helper still the default, every link opens in that browser through the helper.
2. Remove `"linkrouter"` from `addons`; with their yes, restart.
3. To end the trust link: Settings › Laptop › Open on laptop… › Forget laptop (before step 2) only forgets the name
   on this Mac. On the laptop they delete the line ending `control-room-open-link` from `~/.ssh/authorized_keys`,
   delete `~/.control-room/open-link.zsh`, and may turn Remote Login off.
4. `/Applications/Link Router.app` stays where it is and is no longer rebuilt. It does nothing unless it is the
   default browser; once it is not, the user may move it to the Trash.
