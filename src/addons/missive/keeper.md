# Missive: Control Room beside the user's mail

For the keeper, never shown to the user. Read `src/keeper/README.md` first: its rules hold here. This guide sits in
the add-on's own folder because the release check lets Missive's name appear only here.

The `missive` add-on (`src/addons/missive/`) is for a user who reads their mail in Missive. It is off by default and
adds four things:

1. **A sidebar inside Missive.** A page Control Room serves, which the user adds to Missive as a personal Custom
   iFrame integration. For the email they have open it lists the agents whose replies named that conversation, and
   has one button, "Note this email".
2. **Thread chips.** A line `[missive-thread:<conversation id>]` in an agent's reply is drawn as a chip that opens
   that conversation in Missive (`mail.json` holds the two link shapes).
3. **Missive on screen.** A read of the Mac's window list that says whether a Missive window is on the current
   desktop. Only the desk add-on uses the answer (its Inbox entry steps aside), so the read runs only while that
   add-on is on too; with the token Inbox add-on, or none, nothing is read.
4. **The Missive Aquarium.** On the user's click, Missive is restarted so Control Room can paint it as a fish tank.
   Optional, and the only part that touches Missive itself. Read its section before offering it.

**It holds no Missive token and never calls Missive's API.** It cannot read, send, close or change mail. The Inbox
count and list are another add-on (`src/addons/missive-inbox/`, its own guide).

**Ask first.**
- That `src/keeper/phone.md` is done. This add-on needs `phoneHost`; the sidebar is served by the phone server, at
  that https name.
- Adding the integration in Missive: their clicks, in their Missive.
- A restart of Control Room (config is read once, at start), and a rebuild (`src/keeper/install.md`) for the Dock app.
- The Aquarium, separately, after telling them what its section says. Never open it yourself.

## What the code expects

- **`phoneHost` set**, or the add-on is off. Nothing in the app says so: Settings simply has no "Missive sidebar…" row.
- **Missive installed at `/Applications/Missive.app`.** The install step copies its icon; without it the Dock app is
  skipped with one line in the install's output and the rest of the install goes on. Install Missive, then install
  Control Room again.
- **The sidebar's address** is `https://<phoneHost>/missive/?key=<key>`. It is served only while Control Room is
  open on the Mac and Settings › Phone › "Phone access" is on, and only a device that can reach `phoneHost` loads it
  (the Mac itself; the iPhone with Tailscale on).
- **The key** (`missive.js`): 43 random characters in `~/.control-room/missive-sidebar.key`, made the first time
  the address is asked for. The file must be the user's own and readable by nobody else (mode 600); otherwise it is
  refused and Settings says to make a new key. The key opens `/missive/` and nothing else: never the phone page.
  The page reads it from the address once, then sends it in a header. No cookie is set or read.
- 🚨 **The address is a secret, because the key is in it.** Never read the key file, never print the address, and
  never ask the user to paste it into the chat. They copy it with the Copy button and paste it into Missive.
- **Who may frame the page:** Missive's web app, its integrations frame, and its iPhone app. Opened anywhere else
  with the right key it still loads, but Missive's selection never arrives, so it shows nothing.
- **What the page can do** (`phone-missive.js`, `door-sidebar.js`). Without a partner add-on that adds a chat:
  - Reads, every 20 seconds while it is visible: the agents' replies that named the open conversation. A reply
    counts when a line of its own reads `[missive-thread:<id>]` or `[missive-thread:<id> <subject>]`. Only replies
    in the chats Control Room has loaded are searched; the newest 20 show, each with the agent's name, a time and
    the reply's first line.
  - One write, from the user's click: "Note this email" adds a note to their Notes with a link back. The email's
    subject comes from Missive in their own browser. The page can add a note and never read one.
  - A click on an agent's row opens that agent in Control Room (on the iPhone, in the phone page).
  - Nothing else. No Run, no typing into an agent, no switch, no restart, no browser picture.
- **Settings rows, on the Mac window only:** "Missive sidebar…" (the address, Copy, "Make a new key…") and "Open
  Missive in Aquarium".
- **Missive on screen** (`missiveonscreen.js`; only with the desk add-on on): every 3 seconds while Control Room's
  window is visible, one
  `osascript` run that lists on-screen windows' owner names and layers. Never a window title, so macOS asks for no
  Screen Recording permission. The setting `hideInboxForMissive` (default on) stops the read when off; it is shown
  by an Inbox add-on.
- **The install step** (`build.mjs`, run by the app's build when `addons` lists `missive`) makes
  `/Applications/Missive Aquarium.app`: a small launcher with Missive's icon whose only act is to open Control
  Room's link `controlroom://missive-aquarium`. It contains nothing of Missive's and changes no installed app.

## Agents naming a thread

The sidebar is empty until an agent names a conversation. That is the user's project's job, not Control Room's:
an agent that works on an email ends its reply with the marker line. The conversation id is the last part of a
Missive conversation link. If the user wants this, add the rule to their project's agent instructions with their
yes; no core file changes.

## The Missive Aquarium (ask before every first use)

Tell the user all of this before they click, in plain words:

- **It quits Missive and starts it again.** The click runs `pkill -x Missive`, waits up to 10 seconds for it to
  close, then starts Missive with a debugging pipe held by a small helper (`missive-pipe.mjs`). A draft Missive has
  not saved yet may be lost: ask them to finish what they are writing first.
- **What the helper may do.** It can send Missive only these eight commands, and the code refuses any other:
  `Target.setDiscoverTargets`, `Target.attachToTarget`, `Page.enable`, `Page.getFrameTree`, `DOM.enable`,
  `CSS.enable`, `CSS.createStyleSheet`, `CSS.setStyleSheetText`. It applies one stylesheet to Missive's mail page:
  colors and pictures, never a script. It reads no message, and a sheet with anything but inline PNG pictures in
  it is refused. The pipe is a private channel to the helper, not a network port.
- **What they see.** Missive in the Aquarium look, in its own light or dark. When Missive and Control Room sit side
  by side on one display (at most 120 px apart, sharing at least 120 px of height), a working agent's fish may swim
  across. The inbox crowd, the cleaner and the whale need an inbox count, so they appear only with an Inbox add-on.
- **It lasts until Missive quits.** Opened the usual way afterwards, Missive is plain again. Updating or
  restarting Control Room does not close Missive.
- **While the add-on is on**, Control Room reads the pointer's place on screen twice a second (the point only) and,
  while the tank is open, both windows' rectangles every 3 seconds.

Files it keeps, all in Control Room's data folder (`~/Library/Application Support/Control Room/`), mode 600:
`missive-aquarium.css` (the sheet), `missive-aquarium-sprites.json` (the fish pictures), `missive-aquarium.pid`
(the helper, while it runs), `missive-aquarium.log`.

## Steps

1. Confirm `phoneHost` is set and the phone page loads (`src/keeper/phone.md` › Check). Confirm
   `ls /Applications/Missive.app` finds Missive.
2. Back up `~/.control-room/config.json`. Add `"missive"` to `addons`. Parse it (`python3 -m json.tool`) and read
   it back.
3. With their yes, rebuild and install (`src/keeper/install.md`), then ask for the restart. The rebuild is what
   makes the Dock app; a restart alone turns on everything else.
4. Ask the user to open Settings › "Missive sidebar…" in the Mac window and press Copy.
5. Ask them to add it in Missive. The app's own words: Settings → Integrations → Add integration → Custom iFrame,
   for them only, paste the address. Missive's screens were not walked when this guide was written; follow what
   Missive shows where it differs. On the iPhone the same integration appears in Missive's app once Tailscale is on.
6. Only if they want the tank: tell them the section above, then they click Settings › "Open Missive in Aquarium"
   or the Dock app.

## Known limits (tell the user when one applies)

- **Times in the sidebar are on the Mac's clock**, wherever the sidebar is opened. The tank's night look follows the
  same clock (7 PM to 6 AM).
- **The sidebar says "Lanes on this thread"** for agents. Fixed wording; do not edit the page.
- **The Dock app's bundle id** is `<appIdPrefix>.missive-aquarium` (config `appIdPrefix`, default `local`).
- **Missive's Mac app framing the page** is expected to work and is not recorded as measured in the code. If the
  page stays blank there, use the probe below.
- **The tank's glass depends on Missive's own class names** (measured on Missive 11.37.1). A Missive update that
  renames them loses the frosted panels until Control Room's next release; nothing else breaks.

## Check

- Settings in the Mac window has both rows, and "Missive sidebar…" shows an address field (do not read it out).
- `curl -s -m 3 -o /dev/null -w "%{http_code}" http://127.0.0.1:4180/missive/probe` prints `200`, and
  `…/missive/` with no key prints `401`.
- In Missive, with one email open, the sidebar says "No lanes have named this thread." and shows "＋ Note this
  email". With no email open: "Open one email to see its lanes here."
- They press "＋ Note this email": the button reads "Noted. It is on the Mac and the phone too." and the note is
  in Control Room's Notes.
- Thread rows: say plainly they were not checked until an agent's reply carries the marker for an open email.
- The tank: not checked unless the user chose to open it.

## When it does not work

- **No "Missive sidebar…" row.** The add-on is off: `phoneHost` unset, or `"missive"` missing from `addons`, or no
  restart since.
- **The row says the phone address is not set up.** `phoneHost` is unset or malformed (`src/keeper/phone.md`).
- **The row says the key file isn't private.** Another account can read `missive-sidebar.key`. With their yes, they
  press "Make a new key…" and paste the new address into Missive.
- **Blank or refused in Missive.** Add `https://<phoneHost>/missive/probe` as a second Custom iFrame (it needs no
  key, shows no data and can do nothing). It reports whether it is framed, whether Missive's API is there, and who
  frames it. "Framed by" naming an origin the code does not list means Missive changed; tell the user and report
  it upstream.
- **"Couldn't reach Control Room on your Mac."** Control Room is closed, Phone access is off, or the device cannot
  reach `phoneHost`.
- **"Missive didn't quit in time. Try again."** Missive was still closing after 10 seconds. Nothing was started;
  they click again.
- **The tank looks wrong.** Read `missive-aquarium.log`; "sheet refused" means the sheet failed its own safety check.

## Turning it off

- **The sidebar only:** they remove the integration in Missive. To make the old address useless at once, "Make a
  new key…" and paste nothing.
- **The tank only:** quit Missive and open it the usual way.
- **The add-on:** remove `"missive"` from `addons` and restart (ask first). Both Settings rows, the chips, the
  window-list read and the `/missive/` door go. Then, with their yes: remove the integration in Missive, delete
  `~/.control-room/missive-sidebar.key`. The next `npm run install-app` removes
  `/Applications/Missive Aquarium.app` itself (the add-on's cleanup step; only the app the install step made, told
  by its bundle id, and only when the config holds an `addons` list), and says so in one line.
