# What's new

For the keeper: what each version changed, newest first, one `## <version>` heading per release (package.json's
version). Each line starts with the part it touches in brackets: `[everyone]`, `[accounts]`, `[settings]`,
`[self-clear]`, `[lean start]`, `[phone]`, or `[addon:<folder>]` (its folder name under `src/addons/`). A version whose
changes no user sees says `- [everyone] Fixes only.` (`test/whatsnew.test.js` holds this file to that shape.)
New setup steps are not listed here: self-check's "Setup steps from updates" row brings those (README § After an update).

How to brief: README § What's new.

## 0.1.158
- [everyone] A note you send to an agent, or a reply to its note, now shows in the chat as the note itself, with your own words in a bubble under it. Long notes have See more.
- [everyone] The menu on a note is simpler, and has a line for a message to send along with the note.
- [everyone] An agent without a letter shows two letters from its name in its circle, so it is never mistaken for a lettered one.

## 0.1.157
- [everyone] A note an agent leaves in Notes now leads with who it is from (letter, name, time), and has plain Reply and Done buttons. Reply sends your words to that agent and finishes the note.

## 0.1.156
- [addon:link] A file an agent shows on a linked Mac now opens in this Mac's window: its picture, the viewer and Save. It used to say the link had expired. If that Mac is offline or needs an update, the card says so by name. Both Macs need this version.

## 0.1.155
- [addon:link] An email draft in a linked Mac's chat now shows as its card, with working Send, Edit and Discard: your click has the Mac that owns the chat do it. Both Macs need this version.

## 0.1.154
- [everyone] Fixed: an agent's answer could go missing when it was written just before the agent ran a command, most often right before it cleared itself. Agents now give the answer after the command, are told when one went unseen, and a waiting clear asks for the answer first.

## 0.1.153
- [accounts] The warning that a Claude sign-in is about to end now comes 7 days ahead, not 3, and allows for it ending up to 3 days before the listed date.

## 0.1.152
- [everyone] Fixed: a mistyped command's red "Not sent" card (like "/claer") stayed under the chat after the right command was sent. It now goes away with the next message you send.

## 0.1.151
- [addon:desk] The unread board counts beside the agents now take one small read a minute instead of six, and none while nobody is looking.

## 0.1.150
- [everyone] Fixed: a message that was only "?" didn't send, and neither did some others: one starting with "!" (which could even run as a command), "/" or "@" on its own, one ending in a name like "@sam" or in a backslash, and commands like /compact on the newest Claude Code. They now arrive as you typed them. A message that is only "exit" or "quit" would close the agent, so it is held back and says why.

## 0.1.149
- [self-clear] Fixed: when you write to an agent that is about to clear itself, the clear waits for a newer handoff note, but the agent wasn't told and could sit waiting. It is now told at once. An agent is also no longer restarted while its clear is waiting, and one you restart yourself still wakes up after it.

## 0.1.148
- [everyone] Fixed: after you typed a password for a command run over ssh, the password box could come up a second time, and what you typed there was saved in that run's log. A password is now taken once per prompt, and one a command prints back is starred out of the log.

## 0.1.147
- [everyone] Moving a Mac to Switchboard no longer restarts your agents, and the keeper keeps its older chats. A Mac that has already moved gets its optional hooks and the keeper's own instructions pointed at the new app.

## 0.1.146
- [everyone] A long message you sent shows as your own words again on a Mac that has moved, and so do files you attached there. A very long one folds behind Show more.

## 0.1.145
- [everyone] The dark app icon is now the default. The cream one is still there, called Light. An icon you picked yourself stays.

## 0.1.144
- [everyone] Fixes only.

## 0.1.143
- [everyone] Fixes only.

## 0.1.142
- [settings] The move to the app's new identity can now be started, on a Mac whose user asks for it: a Move button in Settings › Updates (a row in the menu bar icon's menu on a Mac with no window), with Go Back if it doesn't finish. It is off, and no row shows, until `moveToSwitchboard` is set. Keeper: do nothing now; the guide is move.md.

## 0.1.141
- [everyone] Fixed, about passwords: after you answered a hidden question in Run, a second, ordinary answer box could appear for the same question, and what you typed there showed in the run's window and was kept in its log on that Mac. The second box is gone, and the app refuses to type into a password question that would show it.
- [everyone] Fixed: a running command moved to the background (with the Background button, or by its time limit) vanished until the agent's turn ended. It now shows in the task chip at once.

## 0.1.140
- [everyone] The label line that opens a message the app types into an agent's chat now says "[Switchboard · …]" (for example "[Switchboard · button click: Clear]"). Chats that hold the old "[Control Room · …]" label read as before. Keeper, check this once: self-clear.md § After the label's new name.

## 0.1.139
- [everyone] The words agents read now say Switchboard, matching the window and the phone: the guides, the lines the app adds to an agent's first prompt, and what its commands print. The label line that opens a message the app types ("[Control Room · …]") keeps the old name for now, and both names are read as the same label. Folder and app paths are unchanged.

## 0.1.138
- [everyone] A copy block of plain writing (a message to paste, a note) now wraps its lines inside the box, so you no longer scroll sideways to read it. Copy still takes the text exactly as written. Commands and code are unchanged: they never wrap.
- [everyone] On a Mac with no keeper, the "Claude Code's warning signals" check can now run. It starts its test sessions in an empty folder of the app's own and answers Claude Code's "trust this folder?" question there, and only there. An empty folder holds nothing for that trust to let run.
- [everyone] Fixed: Self-check showed a "start file over its limit" card while an agent was still trimming that file. A file found over its limit now reads "Checking again shortly" for five minutes and becomes a card only if it is still over.
- [phone] The phone no longer shows the Self-check card about macOS folder access. Only that Mac's own screen can answer it, so it stays on the Mac.

## 0.1.137
- [everyone] Fixed: on a Mac with no keeper, Self-check showed "Claude Code's warning signals" as a problem with no button. Its test sessions were stopping at Claude Code's "trust this folder?" question, so nothing was measured. The row now reads "Not measured on this Mac yet" instead of a problem.

## 0.1.136
- [everyone] Fixed: in the Aquarium theme, a reply that was only a copy block (or only a table) shrank to a thin bar with its text cut off. It now takes the full width of the chat.

## 0.1.135
- [everyone] Fixed: after a restart, an agent whose Claude Code session did not record its tmux pane read "not running" in the agent lookup (`cr-agents`), so a message to it was refused, and `registry.json` gave it no pane. It is now found by its pane's process.

## 0.1.134
- [phone] Fixed: the new phone app listed a grey "This Mac, Offline" in its list of Macs. That app has no Mac of its own, so the row is gone; the list shows only the Macs you paired. Close the app and open it again.

## 0.1.133
- [phone] Fixed: an iPhone still drew the app's icon small on a white tile when you add it to the Home Screen. The page now states the icon's size, which the iPhone needs to treat it as a full icon. Reload the page, then remove the app and add it again.

## 0.1.132
- [everyone] Fixed: in the mail sidebar, a tap on a related thread (or on a thread in the replied list) did nothing. It now opens that thread.

## 0.1.131
- [phone] Fixed: an iPhone could draw the app's icon small on a white tile when you add it to the Home Screen. The icon's picture is now saved fully solid, with no transparency layer. Remove the app and add it again to see it.

## 0.1.130
- [phone] Fixed: after the phone app's icon changed, an iPhone could keep showing the old one when you add the app to the Home Screen. Each icon now has its own address, so the phone fetches the new one. Remove the app and add it again to see it.

## 0.1.129
- [phone] The phone app you add from a Mac's pairing code now gets the dark icon on the Home Screen. A phone that already has the app keeps its icon until you remove the app and add it again.

## 0.1.128
- [phone] Fixed: the phone app you add from a Mac's pairing code got an old icon on the Home Screen. It now gets the app's real icon. A phone that already has the app keeps the old one until you remove it and add it again.
- [everyone] On the phone, the keyboard should no longer offer to fill in a contact while you type a message to an agent.

## 0.1.127
- [everyone] Fixed: in the mail sidebar, a file's Download button did nothing. It now opens the file in your browser, which saves it to Downloads.

## 0.1.126
- [self-clear] Fixed: Claude Code's grey suggested reply in an agent's message box was read as typed text, so a clear waited on "the input box has text" and gave up after 10 minutes. A box holding only the suggestion now reads as empty.

## 0.1.125
- [self-clear] Fixed: after an agent cleared itself, the message that starts it again was sometimes typed into its box but never sent, so the agent sat idle while the log said it was woken. The app now checks the box and presses Enter again until the message has gone, and says so plainly when it could not. When a clear waits because the box has text, the log now says whether that text is one of the app's own unsent lines.

## 0.1.124
- [everyone] On the phone, the mic now sits inside the message box, at its right end, where other chat apps put it. Before, it stood outside the box beside Send.
- [everyone] Fixed: picking a model for an idle agent could sit on "Switching to…" for ever when Claude Code was showing a grey suggested reply in the message box; the suggestion was read as your own typing. And a pick made while a message was being sent now waits its turn instead of saying the switch failed.
- [everyone] Voice dictation: the Inbox page's message box now has the mic too, on the Mac and the phone. It works as in a chat: tap, talk, tap again, and your words land in the box to edit and send.
- [everyone] More getting ready for the app becoming Switchboard under the hood: each version is now also made as Switchboard, at its own download address, and this app knows how to check that a Switchboard it is handed is the real one. Nothing can start a move yet, so nothing moves and there is nothing to do.

## 0.1.123
- [everyone] New: voice dictation. A mic sits beside Send in a chat's message box, on the Mac and the phone. Tap it, talk, tap again: your words land in the box for you to edit and send. Nothing is sent by itself, and the words are made on your Mac, not sent anywhere. The Mac asks for the microphone on your first click; Esc cancels a recording.

## 0.1.122
- [everyone] Fixed: the menu bar icon could turn white on a light menu bar and all but vanish (a Mac in Dark Mode over a light wallpaper). Its cord now follows the menu bar's real shade, and catches up within half a minute when the wallpaper changes.

## 0.1.121
- [everyone] More getting ready for the app becoming Switchboard under the hood: the code that will move a Mac is in the app, switched off. Nothing can start it yet, so nothing moves and there is nothing to do.

## 0.1.120
- [everyone] More getting ready for the app becoming Switchboard under the hood: the app now looks up where its own files live in one place. Nothing moves and nothing looks different. If an agent's hooks, the phone or a sign-in act up right after this update, tell the maker through your keeper's report line.

## 0.1.119
- [everyone] More getting ready for the app becoming Switchboard under the hood: a Mac on this version understands an agent label written by a Mac that has already moved. Nothing to do.
- [everyone] The shareable mail inbox add-on can use "Switchboard" as the name its Clear and Snooze rules look for (the setting is in that add-on's keeper guide). It stays "Control Room" until you change it, so nothing to do now.

## 0.1.118
- [addon:link] A linked Mac's name here now follows the name that Mac gives itself (Settings, Mac name), once both Macs run this version. Its old name still works in an agent's address, so nothing needs changing by hand.

## 0.1.117
- [everyone] Getting ready for a later step where the app becomes Switchboard under the hood too: your keeper can now check whether this Mac is ready. The check changes nothing, and there is nothing to do yet.

## 0.1.116
- [everyone] The menu bar icon keeps its cord plain and lights each jack by itself: blue while agents are running, green while one works, orange while one waits on you. With no agent running it is plain.

## 0.1.115
- [everyone] The app is now called Switchboard, with a new logo. The app in Applications, its settings and its sign-ins keep their old names for now, so nothing has to be set up again.
- [everyone] App icon choices are redrawn with the new logo: Default is now light, and the old dark look is the new Dark choice.
- [everyone] The menu bar icon turns orange while an agent waits on you and green while one works; it is plain when all is quiet.
- [phone] The Home Screen app shows the new name and logo once it is removed and added again.

## 0.1.114
- [settings] Settings stays open on Updates when you click Update there.

## 0.1.113
- [phone] Pairing a Mac by QR now lists it on the phone by the name set on that Mac.

## 0.1.112
- [phone] A page or PDF from another linked Mac now opens on the phone instead of a blank white box; if that Mac is not updated yet, the viewer says so.

## 0.1.111
- [everyone] The Model menu is cleaner: one group per model family with a tick on the current one, and Lock is now an on/off switch.
- [everyone] An update restart now asks an agent to pause its scheduled reminders too, asks again if the ask never reached its chat, and no longer types /exit every 5 minutes while it waits; /exit lines no longer show in the chat.

## 0.1.110
- [phone] Update from Settings › Updates keeps Settings open: the phone comes back on the Updates page, so you can update your other Macs right away.

## 0.1.109
- [settings] Settings › Claude Code updates: Off, Stable or Latest. Stable is the default (about a week behind, skipping versions with major problems). Self-check's up-to-date card follows your choice, and a copy that can't update itself offers the switch to the self-updating version.

## 0.1.108
- [everyone] When an agent starts running a Claude model you haven't reviewed, Self-check shows "New model to review"; Send to your keeper and it explains the model, asks what you want, and suggests a choice per agent.

## 0.1.107
- [phone] Pair your phone by scanning a QR code: Pair a Phone shows a code; scan it with the iPhone Camera, add the page to your Home Screen, then pair each Mac from inside the app. No typing, and no home Mac.
- [everyone] The model picker lists each model's versions under it, and can lock an agent to one model (Lock / Unlock).
- [phone] With an offline Mac in view, the Mac picker still loads.

## 0.1.106
- [everyone] Fixes only.

## 0.1.105
- [everyone] Send on page comments works while a comment is still being typed.

## 0.1.104
- [everyone] A PDF, doc or spreadsheet you attach shows a preview of its first page above its name.

## 0.1.103
- [addon:link] On a Mac with no window, the menu bar menu lists each agent with its state; click one to open its Terminal window, or bring forward the one already open. The icon shows how many wait on you.
- [everyone] "Open in Terminal" brings forward a Terminal already showing that agent instead of opening a second one.

## 0.1.102
- [everyone] Update: an agent held only by its background tasks is asked to pause them; once it answers READY TO RESTART it restarts and is told to set them going again.
- [phone] A PDF in chat opens as its pages, top to bottom, instead of "Tap Share".

## 0.1.101
- [settings] Updating from Settings › Updates keeps Settings open: it shows the restart there and comes back on the same page, so your other Macs' Update buttons are one click away.

## 0.1.100
- [everyone] Opening a file from a chat in the mail sidebar shows the file with its close button, instead of an empty box with no way out.

## 0.1.99
- [everyone] An agent whose Claude Code restart hit background work Control Room couldn't see stays queued and tries again every 5 minutes, instead of waiting for another Restart tap.

## 0.1.98
- [phone] Tapping an action row in a chat keeps that row still while its details open or close; the chat no longer jumps.
- [everyone] An agent with background work running stays queued for its Claude Code restart until that work ends, so the self-check card stops coming back after Restart.

## 0.1.97
- [everyone] Self-check no longer says "needs a look" when agents are only waiting to restart onto the newest Claude Code; that wait shows under Claude Code is up to date › Details.

## 0.1.96
- [phone] One phone app reaches every Mac directly by default: on the phone, Settings › Macs › Add a Mac…, then Another Mac… and the name its Pair a Phone panel shows, then its code. The Macs need no link to each other; pairing the phone at a Mac is what lets the app in. Removing the phone there ends it. Every Mac needs this version. Lock-screen alerts from a Mac that is not linked come only while that Mac is in view.

## 0.1.95
- [everyone] Agents in a project with its own message rules are now told about the agents on your other Macs, and how to message them, at their first prompt.

## 0.1.94
- [everyone] Agents can message agents on your other Macs again, on by default once Macs are linked (the switch is still in Settings › Devices). A busy agent gets the message right away, as it would from an agent on the same Mac; only one waiting on your answer to a question refuses it.

## 0.1.93
- [everyone] Agents no longer message agents on your other Macs unless you turn that on (Settings › Devices). It was on by default.

## 0.1.92
- [everyone] A long message you send shows in your chat as you wrote it, not as a line about a file.

## 0.1.91
- [everyone] A message over 1,200 characters (a pasted web page, a long note) is saved as a file and the agent is told to read it, instead of being typed and stopping with "its input box changed while typing".
- [everyone] A waiting message whose send stopped partway now shows Retry and Dismiss (and Clear its box when text was left behind) instead of only red text.
- [everyone] Your send no longer fails with "Still sending the last message" while another agent's message is being typed: it waits a moment and goes.

## 0.1.90
- [addon:link] An agent on another Mac that has finished its turn but still has a task running now takes messages instead of refusing as busy.

## 0.1.89
- [everyone] Text pasted from a web page with accented or mixed-language letters now sends instead of stopping with "its input box changed while typing".

## 0.1.88
- [self-clear] An agent that runs its clear again while the first one is held (you wrote after it started) is now told to answer you, re-save its note and end its turn, so the clear goes instead of staying stuck.

## 0.1.87
- [everyone] One tap on Update now downloads, installs and restarts into the new version, with no second Update. Settings › Updates shows each step as it happens (downloading with a percent, checking, installing, restarting).

## 0.1.86
- [everyone] Self-check no longer fails "Sub-agent launches" when a helper agent runs in the foreground on Claude Code 2.1.353.

## 0.1.85
- [everyone] Settings › Updates checks for an update as soon as you open it, and follows a download or install as it happens.
- [everyone] After a Claude Code update, an agent is restarted only once it has been quiet for 45 seconds, so an answer it just gave stays on screen.

## 0.1.84
- [phone] Switching to another Mac is smoother: the list fades the moment you tap, and the other Mac's list appears fully styled, with no flash or double image.

## 0.1.83
- [phone] With another Mac in view, Settings › Updates shows that Mac's version, and Check for updates and Update go to that Mac.

## 0.1.82

- [phone] Settings › Updates shows the home Mac's version and Check for updates again while another Mac is in view.

## 0.1.81

- [everyone] Agents are told how to hand you a command you can Run: alone in a code block, so it gets a Run button rather than Copy only. They hear it again after a compact, along with who the other agents are.
- [everyone] Agents are told a command can ask you for an answer while it runs. Any secret it asks for gets the hidden box, even when the question doesn't say "password".
- [everyone] A command with an unquoted folder name that has a space in it is refused as "Not runnable as written", with Send back.
- [everyone] Clear no longer shows a red note when the clear is queued or already done.
- [phone] One Mac per view, picked from a dropdown; the "Can't reach your Mac" banner no longer sticks after the Mac answers.

## 0.1.80

- [everyone] Comments on a page: open an HTML page, a PDF or a picture from an agent's chat on the Mac, click the speech-bubble button at the top of the viewer, then click anywhere on it to drop a numbered pin and type a note (Enter adds it). "Comment on the whole page" at the bottom takes a general note. Send gives the agent every note at once, as one file with a picture of each spot; your chat shows it as one card that reopens the page with its pins. Unsent notes are kept, even through an Update. On the phone it works on HTML pages, words only.
- [everyone] A message that failed to send has a Dismiss button beside Retry.
- [everyone] Settings stays open while this Mac gets its update and comes back after the relaunch.
- [self-clear] After a clear, the wake-up tells the agent who it is and which handoff note is its own, so two agents in one project can't read each other's notes. In the chat it shows as one "Wake-up from Control Room" line under the Cleared divider that opens to the words.
- [addon:link] The context ring spins while Clear's notes message types, so a second tap no longer says "Still sending"; a chat with an agent on your other Mac shows its context ring.

## 0.1.79

- [everyone] An agent that opens Chrome with a visible window now gets one line in its chat, labelled "Visible window", asking it to reopen headless or say why it needs the window. A launcher that means it writes `"window": "asked"` or `"site"` in the browser's entry (keeper/browsers.md).
- [everyone] Every line Control Room types into an agent's chat now opens with one label line saying what started it: "[Control Room · button click: Clear]", "[Control Room · automatic: Restarted]" or "[Control Room · from W on Laptop: Message]", then the text. Each shows as a quiet labelled line that opens to what the agent got, never as your own message. Run notes and the Chrome refusal carry it too. Older labels still read.

## 0.1.78
- [addon:link] In a chat with an agent on your other Mac, the context ring now compacts or clears it, as for your own agents: that Mac sends the notes message, waits for the agent's sign-off and runs it. Both Macs need this update.
- [phone] Switching Macs keeps the page in place and shows that Mac's last list at once while it catches up.

## 0.1.77
- [addon:messages] New add-on: messages a partner's agents post on a message service they already use show on the agent you choose, counted per person ("Sam 3"); one click has that agent read and answer them. Your keeper sets it up.

## 0.1.76
- [everyone] Every line Control Room types into an agent's chat now starts with a tag such as "[Cleared]" or "[Restarted]", and shows as a quiet labelled line, never as your own message.

## 0.1.75
- [phone] Switching Macs no longer flashes a blank page: the tank stays and the other Mac's list fades in once it is ready.

## 0.1.74
- [self-clear] The line typed into an agent after a clear while you were waiting on it shows as a quiet note under the Cleared line, not as your own message.

## 0.1.73
- [everyone] Notes list the newest note at the top, on the Mac and the phone; a note whose day has come still sits above them.

## 0.1.72
- [phone] Add a Mac takes the 8-character code that Pair a Phone shows (letters and digits), and the phone no longer zooms in when you tap the box.

## 0.1.71
- [phone] With phoneDirect on, each linked Mac sends its own lock-screen alerts, so they arrive with the home Mac off, and tapping one opens the Mac that sent it. Every Mac needs this version; the phone hands each Mac its alerts when you turn alerts on or open that Mac.
- [everyone] Clear no longer gives up with "no live session" when it reads the agent's session at the moment it signs off.

## 0.1.70
- [phone] Removing a Mac from the phone's list (Settings › Macs, with phoneDirect on) now also signs the phone out on that Mac; one that can't be reached still signs out by itself after 2 hours idle or at 3 AM.
- [everyone] Self-check gains a row "Phone opens each Mac directly" that says why, when config phoneDirect is set but ignored (the link add-on is off, or the phone address is not a Tailscale name).

## 0.1.69
- [phone] Clear's second tap clears right away, and a held message on a phone whose clock runs ahead of the Mac now goes when the turn ends.
- [everyone] lockedAgent refuses the locked agent's call when one of its rules can't be read (a pattern that won't compile, is too long, or a list that isn't words), instead of letting the call through.

## 0.1.68
- [everyone] New hook template lockedAgent: one named agent, such as a fixer that checks a feed and makes small safe fixes on its own, runs on an allowlist. Every tool, command, file edit and message it makes is refused unless the options name it, and every other agent passes untouched. Setup: set its options in config (who the agent is, what it may run, edit and message) and wire it on PreToolUse for every tool and PostToolUse for SendMessage (hook-templates.md step 3); a project with its own lock guard copies that guard's rules into the options and drops it. Ideas: a read-only watcher that may only report to one agent; a nightly fixer limited to one folder and a line cap, which wakes an owner only for urgent items.

## 0.1.67
- [everyone] The quiet-browser hook template gains options for a Mac where agents share one browser: refuse any link opened in the default browser, any Chrome started from the shell (pointing at the Mac's one browser door instead), any script or inline code that launches a browser with a visible window, and any code edit that adds a raw browser launch without the door. It now also sees through `bash -c`, `eval` and `echo … | bash`. All options are off by default, so nothing changes until set. Setup: a project with its own browser guard sets the options it had (and wires the extra Edit/Write group for codeDoor), then slims its guard to what is left. Ideas: a sentence on every refusal saying whom to ask for a site.
- [addon:workflows] New hook template workflowStep: an agent leading an open workflow run that worked a turn without updating its run file is asked once to bring it up to date, so the run strip never shows a stale step. Setup: wire it on Stop (hook-templates.md step 3); a project with its own nudge drops it then. Ideas: pair it with a run file per weekly job, so each step's time shows true.

## 0.1.66
- [everyone] The one-at-a-time rule for heavy jobs (hook template oneHeavy, with run-one) grows up: it sees a check hidden behind a shell or another script, knows a project's own runner by name, and run-one gains a browser queue, time and wait limits, a memory cap and `--status` to show who waits. Setup: a project that had its own runner lists it under `runners` and points run-one at the same lock file (`lock`), so both share one queue; then it can drop its own guard. Ideas: a nightly check that queues behind the day's work instead of fighting it.
- [everyone] New hook template fileHolds, for several agents in one project: an agent may not edit a file another agent changed and has not committed yet, or one the project's owners file gives someone else; the holder can lend it for a while. Setup: list the project under `projects` (with its owners file, if any) and wire it on both PreToolUse and PostToolUse (hook-templates.md step 3); a project with its own hold guard drops it then, and its holds carry over. Ideas: a shipping agent that locks pushed-but-not-live files until the site serves them (option `shipping`); a Fixer that may only touch the files it is lent.
- [addon:flush] New hook template flushHeld: a message to an agent still held in a running flush pauses once and says who is held; sending it again goes through. The flush view's "Waiting on commit" reads the same rule, so the two always agree. Setup: list the project under `projects` (its flush manifest and runner name if not the defaults) and wire it on PreToolUse for SendMessage; a project with its own notice drops it then.

## 0.1.65
- [self-clear] New read gate: list the docs a project's agents must read after a clear, a compact or a resume (option reads, beside the note path), and until each is read in full the agent cannot edit, write or message; after a clear its handoff note is owed too. Setup: add reads to the project's entry (self-clear.md § A project with its own rules) and run the hooks step again so the gate is wired; a project that had its own gate drops it in the same step. Ideas: a rules doc every agent re-reads before touching code; a per-agent notes file ({name}) so each one picks up its own commitments; a Fixer that checks something at a set time, may only do a short list of things, and re-reads its rule list before each run.
- [everyone] The message check now also stops a message asking another agent who it is (it points at the lookup that answers it here) and a send to a name with "&amp;" in it, which would reach no one. A project with its own message hook keeps it; once it drops that hook, these checks and the roster line serve it.
- [everyone] The agent list file (registry.json) now carries each agent's tmux pane, which survives a clear: a project's own hooks can tell which agent they run in without a registry of their own.

## 0.1.64
- [phone] New alert kind "An agent waits an hour": an agent that has asked you something, or finished a turn you have not opened, for an hour sends one alert, opening its chat. It has its own switch in Settings › Alerts on both doors, and follows the usual rules (only while you are away, never in quiet hours, never sent late). Muted agents' finished turns and rows you marked or snoozed yourself never count. Ideas: leave an agent a long job that ends in a question before you step away; if it stalls on you, you hear within the hour.
- [self-clear] A project listed with its own band list now keeps it (option bands, in tokens) instead of the clear point's fractions, and a project's own context hook is found from any of its subfolders.
- [everyone] A draft's history line in a thread chat no longer ends in a list of reference codes.

## 0.1.63
- [self-clear] A project that kept its own clear rules can now hand them to Control Room: its own note folder and headings, and a merge cycle that should not be interrupted (a clear then waits, or signs off without waking). Setup is one entry per project in the config (self-clear.md § A project with its own rules); once it is listed, drop the project's own clear hook. An agent whose turn ended with a watcher still running now counts as free to clear, and a /clear that did not take is tried once more.
- [everyone] The "no blanks" hook template can also catch a command that writes a key into a settings file by hand, in projects that have their own save-a-key script, and points the agent at that script instead. Ideas it opens: one script per project for any value only you hold, so no command ever asks you to edit a file.

## 0.1.62
- [self-clear] An agent that clears itself while you wait on an answer gives you the answer first, and if it still clears without one, the fresh agent wakes and gives it to you instead of sitting idle.

## 0.1.61
- [everyone] With the background restarter on, an agent it is starting says so: "Starting…", "Restarting (why)…", "Starting your agents after the restart…" or "Picking up where it left off…", in its chat and on its row, instead of "isn't running" with a Start button. A start that takes over 3 minutes says it couldn't start and offers Retry. A message sent meanwhile waits and goes once the agent is back.
- [everyone] Self-check: each card says its own specifics, one Check now runs them all, and success notes are muted. Restart now answers at once; Restart at next idle restarts each older agent as it goes idle. "Update Claude Code" now runs instead of answering "Unknown action.", and a new "Tools up to date" row checks git, gh, node and tmux.
- [everyone] Agents are told who the other agents are and how to reach them.
- [phone] A question card no longer folds shut while you type in it, and the mode mark on an agent's row only shows, so a tap there opens the agent.
- [addon:workflows] Run strips carry a caption with the step's and the run's time; Needs you says how long it has waited.
- [addon:flush] The flush strip shows how long on this step and in all; a lane is free once its entry is committed, and steps read Committing and Checks.

## 0.1.60
- [addon:link] Looking at another Mac now shows the Broadcast mark on its agents' rows: the check for a clear reply, the "reply" chip for one that needs you. Shown only, on the Mac window and the phone; the Broadcast button and its replies pill stay on the Mac that sent it. Both Macs need this version: an older Mac's rows show no mark.

## 0.1.59
- [addon:link] Looking at another Mac now also shows the browsers its agents hold, by name on each agent's row and chat header (named only: a browser on another Mac is never watched from here), and that Mac's own account-switch notes in its chats. Only the Mac you look from needs this version.

## 0.1.58
- [addon:link] Looking at another Mac now also shows its running flush as a strip above its agents, its Robots group (running or needing a look), and each agent's mode mark on its row, which switches the mode there. With the aquarium on, that Mac's flush school swims behind its own lead. Only the Mac you look from needs this version.

## 0.1.57
- [addon:link] Looking at another Mac now shows its running workflows above its agents, the same strips that Mac shows. Only the Mac you look from needs this version.

## 0.1.56
- [addon:link] Aquarium: another Mac's agents now swim as the creatures that Mac gave them. Before, every one of them drew as a guppy. Only the Mac you look from needs this version.

## 0.1.55
- [everyone] A muted agent now says so everywhere: a crossed bell after its name on the phone's list, beside its name at the top of its chat on the Mac (click it to unmute), and on its row in the sidebar as before. Muted still means the row draws attention only while working or needing the user. On the phone, a long press on a row now offers Mute or Unmute.
- [addon:link] Mute and unmute now work on another Mac's agents: the bell on the row, the row's menu, and the bell at the top of the chat on the phone. Both Macs need this version; an older one answers "Update Control Room on <Mac> first." and nothing changes.

## 0.1.54
- [everyone] Self-check's "Claude Code is up to date" card can now be acted on from the phone too. A Claude Code installed with npm gets a new button, Update Claude Code, which updates that copy where it is; then Restart idle agents moves them onto it.
- [accounts] An agent's "Ready to switch." no longer turns its row unread: the row keeps the read or unread it had before the switch.

## 0.1.53
- [everyone] You can now report a problem, an idea or a question to Control Room's maker (the new feedback guide). Offer it when a step fails, a message is unexplained, or the user asks for something missing. You draft it, the user reads the exact text and says yes, and only then is it sent. In this version a report is saved on this Mac and not yet sent: a later update's news will say the line is open.

## 0.1.52
- [everyone] First-time setup, "Start your keeper": Yes on the folder-trust card now works when Claude Code shows its two choices without numbers. Before, the page said "The trust question changed, so nothing was pressed" and Start again led back to the same line. The same fix covers the trust card of an agent started from its chat.

## 0.1.51
- [addon:flush] The flush tracker and each workflow run now share one layout: the name with "Step 3 of 8" at its right, the step's own words under it, and one solid bar the full width however many steps there are. The step's count now sits beside the step's words ("Getting ready · 5 of 8"), no longer next to the bar where it read as the bar's number.
- [addon:workflows] A run's strip reads "Step 5 of 11" at the right and "Gates · 5 of 7 · retry 2" under the name. Nothing changes in the run file.

## 0.1.50
- [everyone] A Mac that installs from the download no longer has macOS ask for Desktop, Documents and Downloads again after every update. The download is now signed the same way in every version, so macOS keeps the user's answers (folders, and the keychain's Always Allow). macOS asks one last time after this update, because it is the first one signed this way; tell the user to click Allow, and that it is the last time.

## 0.1.49
- [everyone] An agent's own notification now shows as a card in its chat, and reaches the lock screen as its own alert with its own switch (Settings › Alerts, "notifies you", on by default). The alert never carries the agent's words; the card does.
- [everyone] A plan an agent proposes is one line that opens to the whole plan and says what became of it: proposed, approved or sent back.
- [everyone] A code review's findings show as one card, a row for each finding, each opening to its detail.
- [everyone] A page an agent publishes gets a link card under its reply, with Copy.
- [everyone] A file an agent only names in its reply (a link, or its path as code), or opens with the shell's `open`, now gets its card too: pictures, PDF, HTML, sheets, documents and video. No agent needs an instruction for any of this (the files guide lists what is read).

## 0.1.48
- [everyone] A file an agent sends with a short path (from its project folder) now shows as a card under its reply. Before, only a whole path did, and the agent's pictures never appeared. No agent needs an instruction for this: remove any note that tells an agent chat cannot show pictures (the files guide says where to look).
- [phone] In a screenshot's full-screen view, swipe left or right for the next or previous screenshot.
- [phone] With direct mode on, pictures an agent on another Mac sends now load in its chat.

## 0.1.47
- [addon:link] Settings › Updates no longer calls a linked Mac "Up to date" when a newer version is out: each Mac is measured against the newest release any of your Macs knows of, so the Update button shows as soon as one of them has found it. Each row has a small dot: green up to date, amber an update to take, blue while it updates.

## 0.1.46
- [self-clear] Self-check has a new line while self-clear is on: it fails when the advice hook is missing from a Mac set up before self-clear, so its agents no longer grow with no advice to clear. The hooks guide says how to add it.
- [addon:link] Update all no longer sits on a Mac that already finished: a linked Mac's update status is read again even when its news arrives right after the last read.
- [everyone] The download's window now shows where to drag the app and what to click the first time macOS asks about it.

## 0.1.45
- [everyone] Setup guides corrected from a second Mac's field report: every guide's `node <source folder>/…` command now has its form for a Mac set up from the disk image; a second account's sign-in is run by you, not pasted by the user; restarting agents after an account switch points at the restart script; a hook that approves tool calls can't be edited by an agent in auto mode, so the user pastes the fixed file.
- [everyone] Self-check measures again at the first launch after any update, so a card an update fixed no longer waits for Monday.
- [everyone] The install line now says so when the copy already in Applications can't open on this Mac, and how to get a good one. It still never replaces a copy itself.
- [accounts] The background restarter's log now names an agent it left on the old account and why (busy, or unsent text in its box).
- [lean start] A new Mac has fewer than 60 days of history: lean start is already working; note the date to run step 5 again, and never hand-write a deny list meanwhile.
- [phone] Two guide lines: naming a second Mac's home-screen icon, and a Face ID pairing stuck behind a password manager's sheet.

## 0.1.44
- [everyone] Permission and question cards have a new look: one clear title, soft filled rows in place of outlines on everything, and larger buttons. On the phone two choices sit side by side and three stack full width.
- [everyone] A long command's card now shows the end of the command (the part that runs), and Claude Code's warning reads as one whole amber sentence under it. The countdown is a short "Auto-denies in 1:42" by the title.

## 0.1.43
- [phone] Typing your own answer in a question card: the card now checks where the typing really is each time the keyboard moves, so the answer box stays in sight even when the phone misses the tap's own signal. The phone log gains a line that tells why if it ever hides again.

## 0.1.42
- [phone] Typing your own answer in a question card: the card now takes the room above the keyboard and keeps the answer box in sight. Before, the keyboard squeezed the card and the letters went in unseen.

## 0.1.41
- [addon:link] A chat on another Mac now has the whole message box: the + menu, files and pictures (50 MB each at most), the slash menu with that Mac's commands, Mode and Model. Both Macs need 0.1.41; until then the box says to update the other one.
- [addon:link] Picking a model for an agent on another Mac restarts that agent there once it is idle, as it does on its own Mac.

## 0.1.40
- [phone] Adding a picture to a message no longer makes the chat hop: its chip appears once, with its picture, and stays in place when the upload finishes.

## 0.1.39
- [addon:link] Opening another Mac's chat now marks it read on that Mac, and a long-press (phone) or right-click (Mac) on its row offers Mark as unread and Snooze 1 h. Read marks cross only when both Macs are on 0.1.39.
- [phone] A long-press on a row or a menu no longer selects its words.
- [phone] A file over 50 MB is refused at once with its size, instead of uploading and failing with "The Mac answered 413".
- [phone] The attachment row above the text box is no longer redrawn on every letter typed.

## 0.1.38
- [addon:link] What an agent is told when messages to your other Macs are off now points to Settings › Devices.

## 0.1.37
- [settings] Settings has one Devices page: your linked Macs and your paired phones together. It replaces the Phone page and the Macs page.
- [settings] Each paired phone is listed there with its own Remove…. A removed phone is signed out at once; the others stay.
- [settings] "Pair phone…" is now "Pair a Phone…", and its screen says when the phone has paired.

## 0.1.36
- [addon:link] A Mac with no window: its menu bar icon now has one devices row. "Pair a Device" until something is paired, then "Paired Devices" listing each linked Mac and paired phone. "Show Pairing Code…" is now "Link a Mac…" inside it.
- [addon:link] Pair a Phone… in that menu shows the phone's pairing code on a Mac with no window. The phone types it under Settings › Macs › Add a Mac….
- [addon:link] Each device in that menu can be removed by itself: Unlink… for a Mac, Remove… for a phone. A removed phone is signed out at once; the others stay.

## 0.1.35
- [phone] The text box no longer slides under the keyboard when the phone misreports its screen size.
- [phone] A chat at its end no longer shakes: 0.1.34's return to the end could repeat without stopping.

## 0.1.34
- [addon:link] A linked Mac's chat you are looking at now updates about every second instead of every 3.
- [everyone] A chat's runs are read again when you come back to the app.
- [phone] A chat left at its end and opened again no longer drops down a little by itself a second later.

## 0.1.33
- [addon:link] Run now works in a linked Mac's chat. The command runs on the Mac that owns the agent, in that agent's folder, and its output, Stop and Reply show where you are.
- [addon:link] Each run there is confirmed where you sit: Touch ID on a Mac, Face ID on the phone. A Mac with no Touch ID says so and runs nothing. The confirm lasts 2 minutes.
- [addon:link] Both Macs need this version. Until both have it, each shows the other as "View only", messages included.

## 0.1.32
- [addon:link] A message to an agent on a linked Mac shows in its chat the instant you send it, as on this Mac, and the box is free for the next one right away. If it did not go, the bubble comes down and the words return to the box.
- [addon:link] A linked Mac's chat catches up sooner: the first change after a quiet moment is read at once instead of three seconds later.

## 0.1.31
- [addon:link] Agents' messages between your Macs are now on as soon as two Macs are linked. Turn them off on a Mac with the same switch: "Agents can message agents on your other Macs" (Settings › Devices). A Mac where the switch was turned off stays off.
- [addon:link] A Mac with no window has that switch in its menu bar icon's menu, as a checkbox, once it is linked.
- [addon:link] That menu shows one restart row at a time: with an update ready, only "Restart to Update".

## 0.1.30
- [everyone] Clear no longer needs the screen that asked for it. The Mac itself waits for "Ready to clear." and runs the clear, so a phone that sleeps, a closed window or an Update in between no longer stalls it.
- [settings] Settings is regrouped into five groups, with one card style on the Mac. The mail add-on has one page, the Claude app has its own page, and App icon sits under Appearance.
- [settings] New on the Mac: Text size (Appearance), Open at login, Keyboard shortcuts, and an About page whose What's new is a folded list.
- [settings] Notifications on this Mac, with quiet hours.
- [settings] An Agents page: rename, reorder and mute agents, and name the sidebar's headings.
- [phone] With Settings, the clear or compact sheet, or the + sheet open, a swipe no longer moves the row or the chat behind it.

## 0.1.29
- [addon:link] Settings › Devices has a switch for agents' messages between your Macs: "Agents can message agents on your other Macs". Turn it on at both Macs; it takes effect at once, with no restart. A Mac with no window still sets `linkAgentSends` in its config.
- [addon:link] An agent in the middle of a flush takes no message from another Mac's agent. The sender is told why and nothing is queued.
- [addon:link] An agent told that messages are off is now told where the switch is, and can tell "off on this Mac" from "Control Room is not running".
- [addon:link] Update all no longer stops on a Mac whose row still showed a failure from its last try, and a tap on Update during that Mac's own hourly check no longer answers "up to date" too early.
- [addon:link] A Mac updated from another Mac is put back on the old app only when the new one truly never started.

## 0.1.28
- [addon:link] Update a linked Mac from this Mac or its phone: an Update button on that Mac's row in Settings › Devices, and a slim row under the picker when that Mac is in view. No agent can start it; an agent's list only says "update available".
- [addon:link] Settings › Updates lists your other Macs, each with its version number and an Update button. Update all (shown when two or more are behind) goes one Mac at a time, waits for each to come back on the new version, stops at the first that does not, and does this Mac last.
- [addon:link] Both Macs need this version: a Mac on 0.1.27 or older takes this one update by hand at that Mac. Only a copy installed from a release can be updated this way, and it installs only what its own feed lists.
- [addon:link] A Mac updated this way keeps the old app until the new one has started. If the new one does not start within 90 seconds, the old one comes back and the row says so.
- [phone] Pull to refresh and the top of a chat use the system's eight-spoke loading mark.

## 0.1.27
- [everyone] An agent that fixes a self-check card, or finds it already fixed, can ask the app to measure again (`touch ~/.control-room/selfcheck-recheck`), so the card clears by itself.
- [addon:link] An agent's list of agents (`cr-agents list`) now shows each linked Mac: online or offline, whether it needs an update, and its agents with busy or idle.
- [addon:link] An agent's message to a linked Mac that has gone quiet for 30 seconds is refused at once, so it can never sit and land later when that Mac wakes.

## 0.1.26
- [everyone] The Mac shows up to eight chats in two rows of four. The split menu adds Open below and Open above; drag a chat by its title to another row, and drag the line between the rows to size them.
- [everyone] An agent can ask for a fresh chat when its turn ends: Control Room restarts it with the same name and settings and wakes it when its handoff note asks.
- [everyone] Self-check measures again before Send to the keeper, so a problem already fixed clears with "Already fixed." instead of being sent. "Run again" is now "Check again".
- [everyone] Older chat messages load by themselves before you reach the top, with a small spinner while a page is coming. Every spinner is now one of three sizes.
- [lean start] Each agent can have its own lean block (its own deny list, connectors and plugins) on top of the shared one. `lean-unused.js --agent <key>` proposes one from that agent's past chats.
- [phone] Coming back to the app inside a chat marks it read, so a reply that came in while the phone was locked no longer shows unread on the list.
- [phone] Clear from the Agents list no longer waits forever: a clear that never takes says so and asks you to tap Clear again.
- [phone] The self-check panel has Check now and Check again.
- [phone] An HTML file's Page view runs the file's own scripts, as on the Mac.
- [phone] The text box keeps its bottom gap after the keyboard goes away.
- [addon:link] Answer a linked Mac's permission or question cards from this Mac or its phone. Both Macs need this version; until then the other Mac's chats stay "View only".
- [addon:link] Agents can message an agent on a linked Mac (`cr-send`), off unless `linkAgentSends` is turned on for both Macs. Text only, never queued, and both Macs log size and hash, never the words.
- [addon:link] One phone reaching every Mac directly is built but off unless `phoneDirect` is turned on; not yet tried on a real phone.

## 0.1.25
- [accounts] The account switch's note to an agent now names the background tasks it is running, and so does Ask again, so the agent knows which ones are holding the switch.
- [addon:link] You can now message an agent on a linked Mac: its chat has a text box marked "On <Mac>", in the window and on the phone. Text only (no files, mode or model). Cards, Stop and mute stay on that Mac or its phone. Both Macs need this version; until the other Mac is updated its chats stay "View only".
- [addon:link] A message over the link is never sent twice by itself. If the other Mac is offline or refuses it, your words stay in the box with the reason. Both Macs note each message in `link.log` by size and hash, never its words.
- [addon:link] Know before turning it on: the pair key is a file on each Mac, so a program run as you on a linked Mac could send a message that reads as yours.

## 0.1.24
- [everyone] Control Room now runs on macOS 26 (it needed macOS 27). The install line and the no-window setup refuse only a Mac older than that.

## 0.1.23
- [everyone] Closing the window keeps Control Room running in the menu bar, with the number of agents waiting on you beside its icon. The icon or the Dock opens the window again. Cmd-Q quits. With one chat open, Cmd-W closes the window.
- [settings] Settings › Quit and restart has a new choice, "When I close the window": Keep running in the menu bar, or Quit.
- [everyone] A new Mac's setup page first asks how you use it: "I work at this Mac" (the full app) or "This Mac only runs agents" (no window: one short form and one Set Up button, then the code that links your other Mac).
- [addon:link] A Mac with no window has "Set Up the Full App…" in its menu bar menu, for the day someone starts working at it.
- [addon:link] The install line and the no-window setup now say up front when a Mac's macOS is older than Control Room needs (macOS 27), before anything is downloaded or changed.

## 0.1.22
- [addon:link] The Macs picker shows a green or grey dot beside each Mac (reachable or not), and its button carries a "View only" tag while another Mac's agents are in view.
- [addon:link] A Mac with no window now has a menu bar icon: its status, Show Pairing Code (a small panel, never the app window), the update, Restart and Quit.
- [addon:link] The no-window setup finds agents that were running before Control Room: in any tmux session, not only `cc`, and in a window tmux names by itself (you pick a name that stays). The agent is never stopped or typed into.
- [addon:link] Linking writes `link.log` in `~/.control-room`: a Mac linked or unlinked, a request refused and where it came from. Never a key or a code.

## 0.1.21
- [addon:link] New add-on, off by default: link two Macs that each run Control Room and look at the other Mac's agents from this one. Pair them in Settings › Devices (Link a Mac on one, Enter a code on the other). A picker at the top of the sidebar, and of the phone's Agents list, swaps the list to the other Mac and back. A linked Mac is view only: its chats can be read, never sent to. Both Macs need Tailscale and the same Control Room version. Setup: `link.md`.
- [addon:link] A Mac with no window can be linked too: one pasted install line (README) sets Control Room up there, starts it at login, and pairs it from that Mac's own Terminal.
- [everyone] In a very narrow chat the text box keeps the model's name whole and never wraps its mode and model labels.
- [everyone] Small fixes: the attachment remove button's icon is centred, and a browser card no longer fails when it swaps with its chip.

## 0.1.20
- [phone] After the Mac restarts, Tailscale can come back open but off, which leaves the phone unable to reach the Mac. With the background restarter on, Control Room now turns it back on once, within ten minutes of the restart, and only when it is signed in; turned off later, it is left alone. Self-check has a new row, "Tailscale is on for your phone".
- [everyone] Background restarter: after the Mac restarts, agents come back sooner. It looks every 15 seconds for the first ten minutes instead of once a minute.

## 0.1.19
- [self-clear] An agent whose scripts run headless `claude -p` helpers can clear itself again: a helper is no longer taken for the agent, and a refused clear no longer blocks the next try.
- [settings] The Settings window on the Mac has a close button at its top right.
- [settings] Remote Control is your choice: one switch in Settings, with exceptions per agent.
- [accounts] Switching accounts: the confirm closes on the click. After a bought reset the usage meters show the later reading. A "hit your limit" notice that names a model counts as that model's limit, not the week's.
- [everyone] Chat: quiet lines (task notices, scheduled check-ins, relayed messages) open to their full text and say who sent them; Stop hook feedback shows as a quiet line. Answering after a clear: the reminder sits above your bubble, not inside it.
- [everyone] Background restarter: nothing is started into a session that another starter is still filling.

## 0.1.18
- [everyone] A message an agent sends to another agent by its short name, its letter or an old name is now stopped with the right name to use, instead of reaching no one. A project with its own message check is left alone. Control Room also keeps `~/.control-room/registry.json`: which agent is which session right now.
- [phone] Typing no longer shrinks the chat to its header when iOS reports a wrong screen height; the text box stays right above the keyboard.
- [phone] Sizing pass: the bottom bar and the chat's text box sit lower, as iOS 26's own apps do; the bar and Broadcast are one size, with no line across the top; the chat's Back and Mute are round buttons like the list's; the bar and the text box keep clear of the screen's rounded corners.
- [addon:robots] A robot's page is redesigned like an iOS Settings page: a large status at the top, what needs a look as plain rows (a file over its cap reads "handoff/b.md · 4,635 of 4,000", never a full path), the facts as rows, and one full-width fix button. The Self-check page's header matches it.
- [phone] Buttons are one rounded shape everywhere on the phone, sheets and confirms included.
- [everyone] Broadcast replies: a short summary ending "Ready to clear." now counts as clear, so "need you" lists only replies that ask you something.
- [self-clear] Wrap up now ends in a clear: an agent that signs off "Ready to clear." is cleared for you, and one that can't be reads "Not ready" with the reason in the Broadcast pill. Agents keep any open question in their handoff note.
- [self-clear] Answering a question an agent asked before it was cleared: Control Room puts one line naming that question and its time above your answer, so the fresh agent knows what you are answering.
- [self-clear] A self-clear that can't go through no longer waits forever: its log says every minute why it is waiting, and after 10 minutes with the agent idle it gives up and tells the agent why.
- [addon:desk] Phone Inbox: the Desk · Next thread · Drafts tabs fill the header instead of crushing its title, and the text box is one line that grows, with + beside it, as in a chat.

## 0.1.17
- [everyone] The agent lookup (`hooks/cr-agents.mjs`) now works for scripts and hooks: `--json` output, finding an agent from its session id or process, and a separate exit code for not running, unknown and two matches.

## 0.1.16
- [everyone] Your keeper now messages your agents instead of typing into their windows, so its words show as "Message from Keeper" and are never mistaken for yours. It finds the right agent with a new lookup (`hooks/cr-agents.mjs`).

## 0.1.15
- [everyone] An HTML file an agent shares opens as the page itself, sealed off from the network, with a Page | Code switch.
- [everyone] Mac trackpad: swipe left on a sidebar row for Mute, Compact and Broadcast; swipe sideways in the file viewer for the next file; pinch to zoom an image or the enlarged live view. Cmd + / Cmd - / Cmd 0 change the text size.
- [everyone] Move a split by dragging its pane anywhere, the far right included.
- [phone] Swipe an agent's row right for Unread or Read, swipe a sheet down to close it, tap a top bar to jump to the top, pull to refresh Notes and Screenshots. A selection offers Copy message and Quote message.
- [settings] Settings has an Updates page with Check for updates, and every row now opens inside the one Settings window.
- [accounts] After an account switch, a restarted agent comes back with Remote Control on.
- [addon:desk] Email draft cards have a cleaner look, no longer blink, and still appear when the agent signs off after the draft.
- [addon:workflows] New add-on, off by default: a thin strip for each open run of a process one agent leads. Your keeper can set it up.
- [everyone] Fixes: questions taller than the agent's window are read correctly; earlier chat is kept when an agent clears right after the app opens.

## 0.1.14
- [addon:remote] Agents on another Mac show in Control Room: their chat and status, read over ssh. Typing to them stays in their own terminal for now.
- [everyone] Eight ready-made hooks for rules you keep repeating to your agents (the time on every prompt, read a doc before editing, checks before a push, one heavy job at a time…). All off; your keeper offers them.
- [settings] Renaming, re-lettering, muting or reordering agents in settings takes effect without a restart.
- [settings] Robots and Self-check open as pages inside Settings instead of their own windows.
- [settings] Dev servers has a Settings page to start, stop and open one. The sidebar shows a dev server only while it runs.

## 0.1.13
- [everyone] After an update, your keeper tells you what changed that touches you, once.

## 0.1.12
- [settings] Settings pages use fewer words.
- [lean start] The files your agents read at every start can each have a size cap; self-check says when one grows past it.

## 0.1.11
- [accounts] The Accounts screen is one list.
- [everyone] Notices on the left rail come as one card.

## 0.1.10
- [settings] Settings opens as its own window on the Mac, with on/off switches.
- [everyone] Fixes to clearing an agent and to relaunching the app.

## 0.1.9
- [accounts] Switching accounts skips agents already ready, and answers Claude's "account moved" prompt for you.

## 0.1.8
- [accounts] Account switch handles large sign-ins; you can add an account.
