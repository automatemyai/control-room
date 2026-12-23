# Missive Inbox: the user's inbox and drafts inside Control Room

For the keeper, never shown to the user. Read `src/keeper/README.md` first: its rules hold here. This guide sits in
the add-on's own folder because the release check lets Missive's name appear only here.

The `missive-inbox` add-on (`src/addons/missive-inbox/`) is for a user who reads their mail in Missive. It is off by
default and adds three things, on the Mac window and the phone page:

1. **An Inbox entry** pinned above the agents: a count, and "Next: <the oldest thread's subject>".
2. **An Inbox pane** with two tabs. Inbox lists their threads, newest first. Drafts lists the threads that hold a
   draft. A tap on a row opens that thread in Missive, where they answer or send.
3. **Clear and Snooze buttons** on each Inbox row. Optional; they appear only after the user makes their own rules
   in Missive (its section below). Read that section before offering them.

**It never sends mail and never edits or deletes a draft.** Without the rules it only reads. It needs no phone
setup and no other add-on; the sidebar inside Missive is a separate add-on (`src/addons/missive/`, its own guide).

**Ask first.**
- The token: they make it in Missive and paste it into Settings themselves. It reads their mail, so it is theirs
  to decide.
- A restart of Control Room (config is read once, at start).
- The rules, separately, after telling them what the rules section says.

## What the code expects

- **`"missive-inbox"` in `addons`.** Its manifest needs no other config key.
- **No other add-on filling the Inbox.** Its manifest lists the one it cannot run beside; when both are in
  `addons`, the earlier name wins and the later is off (`src/keeper/config.md`).
- **The token** (`key.js`): the user's own Missive API token, 16 to 512 characters, pasted in Settings › Missive ›
  "Missive API token…" on the Mac window. The phone page has no such row. A leading "Bearer " is dropped.
- **Where it is kept:** `missive-api.token` in Control Room's data folder
  (`~/Library/Application Support/Control Room/`), written mode 600. A file that another account can read, or that
  is a link, is refused and the entry says to paste the token again.
- 🚨 **The token is a secret.** Never read that file, never ask the user to paste the token into the chat, never
  put it in a command. It leaves the app only in the `Authorization` header of calls to Missive's API
  (`public.missiveapp.com`). Settings shows dots.
- **The Inbox read** (`watch.js`, `lib-watch.js`): `GET /v1/conversations?inbox=true&limit=50`, paged back up to 10
  pages. Every 60 seconds while the Mac window is on screen or a phone page is open, every 5 minutes otherwise, and
  at once when a token is saved. Past 10 pages the count reads "500+" and the list says Missive has more.
- **The Drafts read** (`drafts.js`, `lib-drafts.js`): only while the Drafts tab is open, at most every 2 minutes.
  One page of the Drafts mailbox (50 threads), then each thread's newest draft, 3 at a time; a draft is read again
  only when its thread's last activity moves. A row shows the subject, "To …" and the first 120 characters.
- **Missive's limits are per token** and shared with anything else the user runs on that token. An answer of 429
  stops reads for the time Missive names (at most 15 minutes; 5 minutes when it names none).
- **A thread they are only a guest on** is counted and listed as "(no access)", with no Clear or Snooze.
- **Opening a thread:** the Mac opens Missive's desktop app through its link; the phone opens Missive's web app in
  a new tab.
- **Logs** never hold the token or a code word: a failed read logs the answer's status or the error's name.

## Clear and Snooze (ask before setting up)

Missive's API has no call to clear or snooze a thread for one person. So each button posts a secret code word to
the thread, and a rule the user made in Missive acts on that post. Tell the user all of this first, in plain words:

- **What one tap does** (`rules.js`). Reads the thread; posts the code word to it under the rules' username (below); waits 6
  seconds for the rule; closes the thread again if it was closed for them before; deletes its own post (three
  tries); reads the Inbox again. The row says "Cleared." or "Snoozed to Monday." only when the thread has left the
  Inbox. The first tap after a token is saved also reads the user list once, to learn which user the token is.
- **The post is real for those 6 seconds.** On a thread shared with their team, the post is made in the
  organization, so teammates on that thread can see the code word until it is deleted. Missive requires a
  notification on every post; this one reads "Switchboard: Inbox update".
- **A code word is a key to their inbox.** Anyone who can post it on a thread fires the rule. They pick words
  nobody would type by accident, a different one per action, 4 to 64 characters on one line.
- **It deletes only its own post.** Never a message, a draft or a thread.
- **Only their own click.** A click in the Mac window or a tap on the paired phone. The page inside Missive has no
  route to it, and no agent can call it.

The actions: `clear`, `snooze-mon`, `snooze-tue`, `snooze-wed`, `snooze-thu`, `snooze-fri`, `snooze-month`. A
button shows only when the action is named in config `missiveRules` **and** its code word is saved in Settings.
Snooze is one button that opens a menu of the snooze actions set up.

Each rule, as Settings › Missive › "Missive rules…" words it: trigger **Post**; conditions **Username is** the
rules' username and **Content contains** the code word; action for Clear = remove from Inbox for them (also discard
snooze), for a Snooze = snooze until that day. A personal rule, and an organization rule too if they have shared
threads. Missive's rule screens were not walked when this guide was written; follow what Missive shows where it
differs.

**The rules' username** is the name the post carries and every rule matches on. Config `missiveRuleName`:
`"Switchboard"`, or unset for `"Control Room"` (the app's old name; rules made before the rename say it). The
dialog shows the one in force. A new setup: set `"missiveRuleName": "Switchboard"` with `missiveRules`, and they
make the rules with Switchboard. Rules that already say Control Room keep working with the key unset; to change
them, they edit that one word in every rule first (personal and organization), then you set the key and ask for
the restart, then they press Clear on one thread. Until all three are done the buttons say "Sent, but the thread
is still in your Inbox."; nothing is lost, and removing the key puts it back.

Code words are kept like the token: one file per action, `missive-rule-<action>.code`, in the data folder, mode
600, pasted on the Mac window only and shown as dots. Never read those files.

## Steps

1. Back up `~/.control-room/config.json`. Add `"missive-inbox"` to `addons`. Parse it (`python3 -m json.tool`) and
   read it back.
2. Ask for the restart.
3. Ask the user to make a token in Missive (the app's own words: Settings → API → Create a new token), then open
   Control Room's Settings › Missive › "Missive API token…", paste it and press Save. Missive's screens were not
   walked when this guide was written.
4. Run the Check below.
5. Only if they want the buttons: tell them the rules section. With their yes, add the action names they chose to
   `missiveRules` in config (back up, parse, read back) and ask for a restart. They make each rule in Missive and
   paste the same code word in Settings › Missive › "Missive rules…".

## Known limits (tell the user when one applies)

- **Drafts shows the newest draft on each thread**, whoever wrote it, and only the first 50 threads.
- **Snooze days are the six listed.** No date picker, no un-snooze.
- **One Clear or Snooze at a time**; a second tap while one runs says so.
- **Settings › Missive says "Not set" or "Linked"** for the token only; it does not say which rules work.

## Check

- Settings in the Mac window has an Inbox section with "Missive API token…" and "Missive rules…".
- After Save, the dialog shows dots and "Saved.", and the Inbox entry appears above the agents with a count or
  "Inbox zero" within a few seconds.
- The pane's Inbox tab lists threads the user recognizes as their inbox; ask them, do not read subjects back.
- The Drafts tab reads "Reading your drafts…" and then their drafts or "No drafts."
- They click one row: Missive opens on that thread.
- On the phone page, if they use it: the Inbox card shows the same count.
- The buttons, only if set up: they pick a thread they are done with and press Clear. The row says "Working…",
  then "Cleared.", and the thread is gone from Missive's Inbox. Each snooze rule that was not pressed was not
  checked; say which.

## When it does not work

- **No Inbox section in Settings.** The add-on is off: missing from `addons`, another Inbox add-on is earlier in
  the list, or no restart since.
- **"Missive refused the token."** The token was deleted or mistyped. They make a new one and paste it.
- **"That doesn't look like a Missive API token."** Not the token's shape; they copy it again.
- **"The saved token file isn't private to your account."** Another account can read the file. They press
  Replace… and paste again, which rewrites it at mode 600.
- **"Couldn't reach Missive"**, or a line ending "as of <time>". The Mac is offline or Missive's API is failing;
  the read tries again on its own.
- **"Missive asked us to slow down."** The token's limit was reached, perhaps by another tool on the same token.
- **No Clear or Snooze button.** The action is not in `missiveRules`, its code word is not saved (the "Missive
  rules…" dialog says which: "in config" or "not in config", dots or an empty box), or no restart since the
  config change.
- **"Sent, but the thread is still in your Inbox."** The post went out and no rule acted. The rule's code word
  differs from the saved one, the rule's username condition differs from the one the "Missive rules…" dialog shows, or a shared thread has no
  organization rule.
- **"The code word is still on that thread in Missive."** The post could not be deleted. They open the thread and
  delete the code word's post by hand, then choose a new code word for that action.
- **"You're a guest on that thread."** Their rules cannot act there.

## Turning it off

- **The buttons only:** they press Remove beside each code word, and delete the rules in Missive. Remove the names
  from `missiveRules` with their yes.
- **The reads:** they press Remove in "Missive API token…". The entry and the lists go at once.
- **The add-on:** remove `"missive-inbox"` from `addons` and restart (ask first). The saved files stay. With their
  yes: they delete the token in Missive (that is what makes it useless), delete the rules there, and you delete
  `missive-api.token` and each `missive-rule-<action>.code` from the data folder by name, never reading them.
