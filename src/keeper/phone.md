# Phone: Control Room on the user's iPhone

For the keeper, never shown to the user. The phone page is the same Control Room, served by the app on the Mac
while it is open: agents, chats, the composer, prompt cards, Broadcast. It is a home-screen web app, not an App
Store app. Control Room itself listens only on this Mac (`127.0.0.1`, port 4180, plain HTTP). Something else must
carry an https name to that port, and only the user's own devices may reach that name. Control Room is built and
measured with Tailscale doing that (`tailscale serve`), so this guide uses it.

**Ask first.** Each of these is the user's yes or the user's own hands:

- Installing Tailscale on the Mac and the iPhone, and signing both in to the same Tailscale account (their sign-in).
- Turning on HTTPS certificates for their tailnet (Tailscale's admin page, their click). A Mac's name then appears
  in a public certificate log; tell them before they click.
- Running `tailscale serve` (it changes what this Mac offers their other devices).
- Restarting Control Room (the config is read once, at start).
- Pairing: only their click on the Mac (its window, or the menu bar icon on a Mac with no window) opens it, and only their face makes the passkey.

⛔ Never `tailscale funnel`, a router port forward, or any public or LAN address. A session cookie and Face ID guard
the door, but the door is built to be reachable from the user's own devices only.

## What the code expects

- **`phoneHost`** in `~/.control-room/config.json` (`config.md`): a bare host, lowercase letters, digits and
  hyphens with at least one dot, such as `mac.example.ts.net`. No `https://`, port or path. Unset or malformed =
  no phone door, no alerts, and a mail add-on's sidebar has no address.
- **The name is the passkey's identity.** A passkey made for one host works for that host only. Change `phoneHost`
  (a renamed Mac, a new tailnet name) and every phone must be paired again.
- **The page's address is `https://<phoneHost>/`**, on the default https port. Every write from the phone must
  carry exactly that origin, so the proxy must serve the name at port 443, not another port.
- **Port 4180 is fixed**, on `127.0.0.1` only. Nothing in config moves it.
- **Phone access** (Settings › Devices on the Mac) is on by default. Off stops the server and signs every phone out.
- **Pairing** (`src/main/phone/auth.js`): "Pair a Phone…" in Settings › Devices shows a one-time 8-character code for 5
  minutes. It is held in memory only. Five wrong codes close the window until the next click. One click pairs one
  phone. Each paired phone is listed there with its own "Remove…" (that phone is signed out at once; the others stay).
  "Forget phones…" (shown with two or more) removes every phone's passkey and signs them all out. A Mac with no window: its menu bar
  icon › Pair a Phone… shows the same code, and each paired phone there has its own Remove… (`link.md`).
- **A sign-in lasts** until the next 3:00 AM on the Mac's clock, or 2 hours with no tap from the user, whichever comes
  first. Every time the phone shows is on the Mac's clock too, wherever the phone is.
  Sign-ins survive a restart of Control Room.
- **Lock-screen alerts** (`src/main/phone/push.js`) reach only the home-screen app, on iOS 16.4 or later, and only
  after the user turns them on from the phone. They go through Apple's push service, encrypted, carrying a few
  words and never message text. They are sent only while the user is away from the Mac and not using the phone app.
- **The sign-in page's line under "Control Room"** is config `macName` (`config.md`): what the user calls this
  Mac. Unset, the page shows no line. Never edit the page for it.

## Steps

The Tailscale commands below were not run when this guide was written. Read `tailscale serve --help` on this Mac
first and follow it where it differs. On a Mac the command may live inside the app
(`/Applications/Tailscale.app/Contents/MacOS/Tailscale`).

1. **Tailscale on both devices.** Check the Mac: `tailscale status` lists this Mac and the iPhone, both signed in.
   If not, ask the user to install and sign in on each. Wait for them.
2. **The Mac's name.** `tailscale status --json` gives this Mac's full name under `Self.DNSName` (drop the final
   dot). That name is `phoneHost`.
3. **HTTPS for the tailnet.** If `tailscale cert <name>` says HTTPS is not enabled, ask the user to turn on MagicDNS
   and HTTPS certificates in Tailscale's admin page.
4. **Serve.** With their yes: `tailscale serve --bg 4180`. Then `tailscale serve status` must show
   `https://<name>` (no port) going to `http://127.0.0.1:4180`. The `--bg` form stays set across restarts of the Mac.
5. **Config.** Back up `~/.control-room/config.json`, set `phoneHost` to the name, read the file back
   (`config.md`). Ask, then restart Control Room.
6. **Pair.** Ask the user to open Settings › Devices › "Pair a Phone…" on the Mac. The window shows the address and the
   code. On the iPhone, in Safari: open the address, tap "Pair this phone", enter the code, tap "Pair with Face ID".
   Never ask them to read you the code, and never type it anywhere yourself.
7. **Home screen.** In Safari: Share › Add to Home Screen. From then on they open Control Room from that icon. iOS
   keeps the icon's sign-in apart from Safari's, so its first open asks again: "Sign in with Face ID", with the
   passkey just made. No second pairing. **A phone that already holds another Mac's Control Room icon:** have
   them type this Mac's name over "Control Room" in the Add to Home Screen sheet, so the two icons can be told apart.
8. **Alerts, if they want them.** In the home-screen app: Settings › Alerts › "Lock-screen alerts", and allow when
   iOS asks. In Safari itself the row reads "Add to Home Screen first".

## Check

- `curl -s -m 3 -o /dev/null -w "%{http_code}" http://127.0.0.1:4180/` prints `200` (the sign-in page).
- The same with `https://<phoneHost>/` from the Mac prints `200`.
- The user's phone shows the agents list, and a message they send from it reaches an agent.
- With Tailscale switched off on the phone, the page says it cannot reach the Mac. Switch it back on.
- After the Mac restarts, Tailscale can come back open but off. With the background restarter on (Settings › Quit and
  restart), Control Room turns it back on once, within ten minutes of the restart, and only when it is signed in; a
  user who turns it off later is left alone. With the restarter off, they turn it on from Tailscale's menu.
  Self-check's "Tailscale is on for your phone" row shows which it is.
- Alerts: say plainly that an alert was not seen unless the user locked the Mac, something needed them, and the
  phone showed it.

## When it does not work

- **Settings › Devices says "Not set up".** `phoneHost` is unset or malformed: the row's page is one line sending
  the user to you, with no switches.
- **Settings › Devices › Pair a Phone… says "Phone access is off."** Port 4180
  was taken when Control Room started. Read the config back; `lsof -i :4180` names the holder.
- **"The Mac is not answering. Is Control Room open on it?"** on the phone: Control Room is closed, or the proxy is
  not serving. Run the two Check commands.
- **"Not from the phone page."** The phone opened a different name or port than `phoneHost`.
- **"Pair with Face ID" never comes back**, a password manager's save sheet stuck on screen: restart the iPhone,
  then pair again from step 6 (a fresh code).
- **A passkey failure.** Read `~/.control-room/phone-signin.log` before anything else: each try's outcome is there,
  with no secret in it. `~/.control-room/phone-chat.log` records the live connection opening and closing.

## Turning it off

- For now: Settings › Devices › "Phone access" off. Every phone is signed out; passkeys are kept.
- For good: "Forget phones…", then remove `phoneHost` from the config and restart (ask first), then
  `tailscale serve reset` with their yes (it clears everything this Mac serves, so read `tailscale serve status`
  first and tell them what else is there). They delete the home-screen icon themselves.
