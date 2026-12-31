"use strict";
// The renderer's whole view of the system. No Node, no tmux, no file access beyond these calls.

const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("cr", {
  snapshot: () => ipcRenderer.invoke("cr:snapshot"),
  transcriptItems: (key) => ipcRenderer.invoke("cr:transcript-items", key),
  // { items, more, before }: the `count` items before cursor `before` (an item's seq; null = the newest).
  transcriptPage: (key, before, count) => ipcRenderer.invoke("cr:transcript-page", key, before, count),
  olderHistory: (key) => ipcRenderer.invoke("cr:older-history", key),
  // Every loaded chat searched: { query, lanes: [{ key, hits: [{ id, seq, ts, kind, before, match, after }], more }] }.
  searchChats: (query) => ipcRenderer.invoke("cr:search-chats", query),
  // Today's recap by lane.
  dailyRecap: () => ipcRenderer.invoke("cr:daily-recap"),
  // Robots (SPEC "Robots"): { at, robots: [{ id, name, schedule, health, why, lastRun, exit, runs, app }] }, read only.
  robots: () => ipcRenderer.invoke("cr:robots"),
  // The feeding leaderboard (SPEC "Aquarium events"): the store; pellets eaten here ({ key: n }) → the store; the
  // window's old localStorage tally, added once.
  aquariumFed: () => ipcRenderer.invoke("cr:aquarium-fed"),
  aquariumEat: (counts) => ipcRenderer.invoke("cr:aquarium-eat", counts),
  aquariumFedImport: (old) => ipcRenderer.invoke("cr:aquarium-fed-import", old),
  // Notes (SPEC "Notes"): notes() → { mine, lanes, history, counts }; each change → { ok, item } or { ok: false, error }.
  // noteSend(id, key, word) sends the note to that lane as the user's message, with their own words when given, and moves it to History when it went.
  notes: () => ipcRenderer.invoke("cr:notes"),
  noteAdd: (text) => ipcRenderer.invoke("cr:note-add", text),
  noteEdit: (id, text) => ipcRenderer.invoke("cr:note-edit", id, text),   // new words on an open note of the user's
  noteTick: (id) => ipcRenderer.invoke("cr:note-tick", id),
  noteDelete: (id) => ipcRenderer.invoke("cr:note-delete", id),   // gone, not finished; notePutBack undoes it for ten minutes
  notePutBack: (id) => ipcRenderer.invoke("cr:note-put-back", id),
  noteRemove: (id) => ipcRenderer.invoke("cr:note-remove", id),
  noteFor: (id, key) => ipcRenderer.invoke("cr:note-for", id, key),     // the lane a note is for: a roster key, or "" for none
  noteWhen: (id, day) => ipcRenderer.invoke("cr:note-when", id, day),   // a day "YYYY-MM-DD", or "" for no day
  noteSend: (id, key, word) => ipcRenderer.invoke("cr:note-send", id, key, word || ""),
  // The user's Done on a lane's item (word: optional): it reaches that lane as the user's message; the item moves to History when it went.
  noteDone: (id, word) => ipcRenderer.invoke("cr:note-done", id, word),
  outsideAsk: (key) => ipcRenderer.invoke("cr:outside-ask", key), // outside messages' button: the ask sent, the agent's mark moved
  robotFix: (id) => ipcRenderer.invoke("cr:robot-fix", id), // "Have X fix it": sent without opening the chat
  robotLogs: (id) => ipcRenderer.invoke("cr:robot-logs", id), // Show log: Finder, the Mac only
  // Email draft cards (SPEC "Email draft cards"), read only: emailDraft(id, force) → { ok, id, state: draft|sent|replaced|
  // discarded|gone|notours|failed, replacedBy?, draft?: { subject, to, cc, bodyHtml, aboveSignatureHtml, attachments,
  // draftedBy, its link in the mail app }, hash? }; emailDraftStatus(id) the same from the cheap --status check; emailDraftOpen(id)
  // opens its mail conversation in the mail app (the user's click).
  emailDraft: (id, force) => ipcRenderer.invoke("cr:email-draft", id, force),
  emailDraftStatus: (id, focus) => ipcRenderer.invoke("cr:email-draft-status", id, focus === true),
  emailDraftOpen: (id) => ipcRenderer.invoke("cr:email-draft-open", id),
  // The user's Send / Save as a draft: emailSend(id, { hash, bodyHtml?, save }) → { ok, sentId? | newDraftId? } or { ok: false,
  // refused?, error }; emailDiscard(id, why) → { ok } or { ok: false, refused?, error } (lane C's write doors, the user's click).
  emailSend: (id, opts) => ipcRenderer.invoke("cr:email-send", id, opts),
  emailDiscard: (id, why) => ipcRenderer.invoke("cr:email-discard", id, why),
  // Files in chat (SPEC "Files in chat"), by opaque id only (never a path): fileInfo(id) → { ok, id, name, ext, kind,
  // preview, size, where, canOpen } or { ok: false, reason }; fileText(id) → { ok, text, truncated } for the viewer. The
  // bytes are crfile://f/<id> (main's protocol). The user's clicks: fileOpen (default app), fileReveal (Finder), fileSave (a copy),
  // fileDownload (a copy straight into Downloads → { ok, savedAs }: a name, never a path).
  fileInfo: (id) => ipcRenderer.invoke("cr:file-info", id),
  fileText: (id) => ipcRenderer.invoke("cr:file-text", id),
  fileOpen: (id) => ipcRenderer.invoke("cr:file-open", id),
  fileReveal: (id) => ipcRenderer.invoke("cr:file-reveal", id),
  fileSave: (id) => ipcRenderer.invoke("cr:file-save", id),
  fileDownload: (id) => ipcRenderer.invoke("cr:file-download", id),
  // Page comments: the picture of the spot he clicked in an HTML file's Page view (rect: CSS px of the window) → { ok, png }.
  pageNoteShot: (rect) => ipcRenderer.invoke("cr:page-note-shot", rect),
  // A thread chip's Open in the mail app: the mail app on that conversation (main checks the uuid).
  mailThreadOpen: (id) => ipcRenderer.invoke("cr:mail-thread-open", id),
  // Browser live view (SPEC "Browser live view"), view only: asked about every 500 ms while a thumbnail or the enlarged
  // view shows → { state: live|starting|off|noview|empty|closed, host, tabs: [{ id, host }], target, seq, frame (a data
  // URL, only when newer than since) }; unwatch when it stops showing.
  browserFrame: (id, viewer, size, target, since) => ipcRenderer.invoke("cr:browser-frame", id, viewer, size, target, since),
  browserUnwatch: (id, viewer) => ipcRenderer.send("cr:browser-unwatch", id, viewer),
  browserInput: (id, viewer, target, ev) => ipcRenderer.invoke("cr:browser-input", id, viewer, target, ev),
  browserControl: (id, viewer, target, on) => ipcRenderer.invoke("cr:browser-control", id, viewer, target, on),
  browserDone: (id, viewer, target) => ipcRenderer.invoke("cr:browser-done", id, viewer, target),
  // Claude account switch (SPEC "Account switch"), on the user's clicks only: accountPrepare(email) asks every running lane to
  // get ready → { ok, token }; accountSwitch(token) swaps the sign-in (the app window only); accountCancel before the swap;
  // accountDismiss("suggest" | "result"). accountArm is the phone's Face ID fetch; the Mac needs none.
  accountPrepare: (email) => ipcRenderer.invoke("cr:account-prepare", email),
  accountSwitch: (token) => ipcRenderer.invoke("cr:account-switch", token),
  accountCancel: () => ipcRenderer.invoke("cr:account-cancel"),
  accountDismiss: (what) => ipcRenderer.invoke("cr:account-dismiss", what),
  // Sign in from the card: start (email), the code the sign-in page showed, cancel. The page opens as a link does.
  accountSignIn: (email) => ipcRenderer.invoke("cr:account-signin", email),
  accountAdd: (email) => ipcRenderer.invoke("cr:account-add", email),
  accountSignInCode: (code) => ipcRenderer.invoke("cr:account-signin-code", code),
  accountSignInCancel: () => ipcRenderer.invoke("cr:account-signin-cancel"),
  // The first-open page (SPEC "First open"): the app window only, each the user's click.
  onboardInstall: () => ipcRenderer.invoke("cr:onboard-install"),
  onboardSignIn: () => ipcRenderer.invoke("cr:onboard-signin"),
  onboardSignInCode: (code) => ipcRenderer.invoke("cr:onboard-signin-code", code),
  onboardSignInCancel: () => ipcRenderer.invoke("cr:onboard-signin-cancel"),
  onboardHooks: () => ipcRenderer.invoke("cr:onboard-hooks"),
  onboardFolders: () => ipcRenderer.invoke("cr:onboard-folders"),
  onboardFolderSettings: () => ipcRenderer.invoke("cr:onboard-folder-settings"),
  onboardStart: () => ipcRenderer.invoke("cr:onboard-start"),
  onboardTrust: () => ipcRenderer.invoke("cr:onboard-trust"),
  onboardChoose: (mode) => ipcRenderer.invoke("cr:onboard-choose", mode),
  onboardDeviceCheck: () => ipcRenderer.invoke("cr:onboard-device-check"),
  onboardDeviceSession: (name) => ipcRenderer.invoke("cr:onboard-device-session", name),
  onboardDeviceSetUp: (form) => ipcRenderer.invoke("cr:onboard-device-setup", form),
  // The Start card of an offline agent with a folder: the app window only, each the user's click.
  agentStart: (key) => ipcRenderer.invoke("cr:agent-start", key),
  agentTrust: (key) => ipcRenderer.invoke("cr:agent-trust", key),
  // Shared dev servers (SPEC "Dev servers"): the rail's Start, Stop and Open, the user's click.
  devStart: (id) => ipcRenderer.invoke("cr:dev-start", id),
  devStop: (id) => ipcRenderer.invoke("cr:dev-stop", id),
  devOpen: (id) => ipcRenderer.invoke("cr:dev-open", id),
  accountArm: () => Promise.resolve({ ok: true }),
  // Per lane while the lanes are asked: the note again to that lane only, or stop waiting for it (the user's click).
  accountAskAgain: (key) => ipcRenderer.invoke("cr:account-ask", key),
  accountSkip: (key, on) => ipcRenderer.invoke("cr:account-skip", key, on),
  // Switch when the flush ends (the user's click); the phone fetches a Face ID check first, the Mac needs none.
  accountArmFlush: (email) => ipcRenderer.invoke("cr:account-arm", email),
  accountArmFlushReady: () => Promise.resolve({ ok: true }),
  accountDisarm: () => ipcRenderer.invoke("cr:account-disarm"),
  // Slash commands for one agent's composer: [{ name, description, kind }] (read in main, names only).
  commands: (key) => ipcRenderer.invoke("cr:commands", key),
  focus: (key) => ipcRenderer.send("cr:focus", key),
  markRead: (key) => ipcRenderer.send("cr:mark-read", key),
  markUnread: (key) => ipcRenderer.send("cr:mark-unread", key),
  snooze: (key) => ipcRenderer.send("cr:snooze", key),
  // Any click in the window: the user is here, so the flush-delayed clock starts over (main's waitclock.js).
  activity: () => ipcRenderer.send("cr:activity"),
  setMuted: (key, muted) => ipcRenderer.send("cr:mute", key, muted),
  // Settings › Agents (the Mac only): a name, the order, a sidebar heading → { ok } | { ok: false, error }.
  agentRename: (key, name) => ipcRenderer.invoke("cr:agent-rename", key, name),
  agentsOrder: (keys) => ipcRenderer.invoke("cr:agents-order", keys),
  groupRename: (which, name) => ipcRenderer.invoke("cr:group-rename", which, name),
  setSetting: (name, value) => ipcRenderer.send("cr:setting", name, value),
  onState: (cb) => ipcRenderer.on("cr:state", (_e, s) => cb(s)),
  onTranscript: (cb) => ipcRenderer.on("cr:transcript", (_e, t) => cb(t)),
  // Keys main catches before the page (⌘W: the page decides between a split and the window): "close-split".
  // ⌘W with one pane: close the window. Main does it only where closing keeps Switchboard running in the menu bar.
  closeWindow: () => ipcRenderer.invoke("cr:close-window"),
  onShortcut: (cb) => ipcRenderer.on("cr:shortcut", (_e, name) => cb(String(name))),
  // Writes toward an agent: each returns { ok, error? } and is called only from a click or Enter.
  // Delivered at the agent's next step when it is busy (Claude Code's queue). Stop is its own click.
  send: (key, text, opts) => ipcRenderer.invoke("cr:send", key, text, opts),
  stop: (key) => ipcRenderer.invoke("cr:stop", key),
  background: (key) => ipcRenderer.invoke("cr:background", key),
  // "Clear the box": takes back only what Switchboard typed into that agent's box and left there (Backspace only).
  clearBox: (key) => ipcRenderer.invoke("cr:clear-box", key),
  // The ring's Clear, only after the lane signed off "Ready to clear." → { ok, code, line, note }.
  clearLane: (key) => ipcRenderer.invoke("cr:clear-lane", key),
  unholdClear: (key) => ipcRenderer.invoke("cr:unhold-clear", key),
  // The row menu's "Restart agent": an idle agent exits and resumes its own chat → { ok, restarted, note }.
  restartAgent: (key) => ipcRenderer.invoke("cr:restart-agent", key),
  // Connectors' Reconnect: every missing server of that lane, one after another (SPEC § Connectors).
  // only: [server slug] from a Connectors sheet row; omitted = every missing server.
  reconnectTools: (key, only) => ipcRenderer.invoke("cr:reconnect-tools", key, only),
  setMode: (key, mode) => ipcRenderer.invoke("cr:set-mode", key, mode),
  setModel: (key, model) => ipcRenderer.invoke("cr:set-model", key, model),
  setModelPin: (key, lock) => ipcRenderer.invoke("cr:set-model-pin", key, lock),
  // A click on a dialog card: { option: n } or { answers: [...] }, checked in main against the screen (fp).
  answer: (key, fp, answer) => ipcRenderer.invoke("cr:answer", key, fp, answer),
  // Run and Copy: prepare returns { token, command, cwd, lane, risks } for the confirm; start takes only
  // that token, sent by the confirm's Run click. Runs live in tmux session crrun. Reply types one line + Enter
  // into a running run's window, on the user's click.
  runPrepare: (key, text) => ipcRenderer.invoke("cr:run-prepare", key, text),
  runCancel: (token) => ipcRenderer.invoke("cr:run-cancel", token),
  runStart: (token) => ipcRenderer.invoke("cr:run-start", token),
  // A thread agent's proposals (SPEC "Thread agent proposals"): the list; proposalArm(id, hash) → { token } for the card's exact
  // bytes, fetched while the card shows (the phone's carries its Face ID challenge); proposalConfirm(token) on the user's click.
  proposals: () => ipcRenderer.invoke("cr:proposals"),
  proposalArm: (id, hash) => ipcRenderer.invoke("cr:proposal-prepare", id, hash),
  proposalConfirm: (token) => ipcRenderer.invoke("cr:proposal-confirm", token),
  proposalCancel: (token) => ipcRenderer.invoke("cr:proposal-cancel", token),
  proposalDecline: (id, hash) => ipcRenderer.invoke("cr:proposal-decline", id, hash),
  proposalForget: (entryId) => ipcRenderer.invoke("cr:proposal-forget", entryId),
  runs: (key) => ipcRenderer.invoke("cr:runs", key),
  runOutput: (id) => ipcRenderer.invoke("cr:run-output", id),
  runStop: (id) => ipcRenderer.invoke("cr:run-stop", id),
  runOpen: (id) => ipcRenderer.invoke("cr:run-open", id),
  laneOpen: (key) => ipcRenderer.invoke("cr:lane-open", key),
  runReply: (id, text, secret) => ipcRenderer.invoke("cr:run-reply", id, text, secret === true),
  runSentFull: (id) => ipcRenderer.invoke("cr:run-sent-full", id),
  copy: (text) => ipcRenderer.invoke("cr:copy", text),
  broadcast: (kind, text, keys, opts) => ipcRenderer.invoke("cr:broadcast", kind, text, keys, opts),
  broadcasts: () => ipcRenderer.invoke("cr:broadcasts"),
  broadcastSeen: (id, key) => ipcRenderer.invoke("cr:broadcast-seen", id, key),
  // Attachments: picked, dropped (a real file) or pasted (bytes only).
  pickFiles: () => ipcRenderer.invoke("cr:pick-files"),
  attachFile: (file) => {
    const p = webUtils.getPathForFile(file);
    if (p) return ipcRenderer.invoke("cr:attach-path", p);
    return file.arrayBuffer().then((buf) => ipcRenderer.invoke("cr:attach-blob", file.name, new Uint8Array(buf)));
  },
  // Voice dictation (SPEC "Voice dictation"): the page's recording (a WAV's bytes) → { ok, text } | { ok: false, error }.
  transcribe: (bytes) => ipcRenderer.invoke("cr:transcribe", bytes),
  // Screenshots (SPEC "Screenshots"), the Mac's right sidebar: the list → { items: [{ name, kind, at, kept, cloud, thumb }] };
  // shotAct(action, name, kept) for open | copy | keep | unkeep | reveal | trash | attach (→ { path }), the user's clicks;
  // shotDrag starts a native drag of that file. A bare name and Keep/ or not, never a path.
  shots: () => ipcRenderer.invoke("cr:shots"),
  shotAct: (action, name, kept) => ipcRenderer.invoke("cr:shot", action, name, kept === true),
  shotDrag: (name, kept) => ipcRenderer.send("cr:shot-drag", name, kept === true),
  // Linked Switchboards (the link add-on; SPEC "Linked Switchboards"): reads and the user's message. linkSnapshot(mac) → { ok, view:
  // { mac, roster, agents, muted, groups } } with every key "<key>@<Mac>"; linkItems / linkPage are that Mac's
  // transcriptItems / transcriptPage for such a key. The user's clicks in Settings › Macs, the app window only:
  // linkOpenPairing → { ok, code, expiresAt, host }; linkPair(the other Mac's address, its code) → { ok, name };
  // linkUnlink(name).
  linkSnapshot: (mac) => ipcRenderer.invoke("cr:link-snapshot", mac),
  linkItems: (key) => ipcRenderer.invoke("cr:link-items", key),
  linkPage: (key, before, count) => ipcRenderer.invoke("cr:link-page", key, before, count),
  // linkSend(key, text): the user's message to a linked agent → { ok } | { ok: false, error, away?, unsure?, update?, gone? }.
  linkSend: (key, text) => ipcRenderer.invoke("cr:link-send", key, text),
  // linkMark(key, "read" | "unread" | "snooze" | "mute" | "unmute"): the user's read mark or mute on a linked agent's row → { ok } | { ok: false, error }.
  linkMark: (key, what) => ipcRenderer.invoke("cr:link-mark", key, what),
  // The message box of a linked agent's chat (SPEC "Sends over the link"): linkCommands(key) → that agent's slash
  // commands or []; linkAttach(key, path) sends a file already in this Mac's uploads to the Mac that owns the agent →
  // { ok, path (there) } | { ok: false, error, … }; linkSetMode(key, mode) → { ok, mode }; linkSetModel(key, alias) → { ok }.
  linkCommands: (key) => ipcRenderer.invoke("cr:link-commands", key),
  linkAttach: (key, path) => ipcRenderer.invoke("cr:link-attach", key, path),
  linkSetMode: (key, mode) => ipcRenderer.invoke("cr:link-set-mode", key, mode),
  linkSetModel: (key, alias) => ipcRenderer.invoke("cr:link-set-model", key, alias),
  // linkRing(key, "compact" | "clear"): the context ring's button on a linked agent; that Mac runs its own → { ok } | { ok: false, error, … }.
  linkRing: (key, word) => ipcRenderer.invoke("cr:link-ring", key, word),
  // An email draft card in a linked agent's chat: emailDraft and its siblings, run on the Mac that owns the chat. Same
  // answers, plus { ok: false, error, away?, update?, gone? }; `unclear` when a send or discard may have gone through.
  linkEmailDraft: (key, id, force) => ipcRenderer.invoke("cr:link-email-draft", key, id, force === true),
  linkEmailDraftStatus: (key, id, focus) => ipcRenderer.invoke("cr:link-email-draft-status", key, id, focus === true),
  linkEmailSend: (key, id, opts) => ipcRenderer.invoke("cr:link-email-send", key, id, opts),
  linkEmailDiscard: (key, id, why) => ipcRenderer.invoke("cr:link-email-discard", key, id, why),
  // linkAnswer(key, fp, answer): the user's click on a linked agent's card → { ok, moved } | { ok: false, error, … }.
  linkAnswer: (key, fp, answer) => ipcRenderer.invoke("cr:link-answer", key, fp, answer),
  // Run in a linked agent's chat (SPEC "Run over the link"): Run's own calls, by the linked key. The command runs on
  // the Mac that owns the agent; linkRunStart first asks this Mac's Touch ID. Same answers as Run's, plus
  // { ok: false, error, away?, unsure?, update?, gone? } from the link.
  linkRunPrepare: (key, text) => ipcRenderer.invoke("cr:link-run-prepare", key, text),
  linkRunStart: (token) => ipcRenderer.invoke("cr:link-run-start", token),
  linkRunCancel: (token) => ipcRenderer.invoke("cr:link-run-cancel", token),
  linkRuns: (key) => ipcRenderer.invoke("cr:link-runs", key),
  linkRunOutput: (key, id) => ipcRenderer.invoke("cr:link-run-output", key, id),
  linkRunStop: (key, id) => ipcRenderer.invoke("cr:link-run-stop", key, id),
  linkRunReply: (key, id, text, secret) => ipcRenderer.invoke("cr:link-run-reply", key, id, text, secret === true),
  // linkUpdate(mac): the user's click on Update for a linked Mac → { ok, state, version } | { ok: false, error, … }.
  linkUpdate: (mac) => ipcRenderer.invoke("cr:link-update", mac),
  // linkUpdateAll(): Update all, one linked Mac at a time, this Mac last → { ok } | { ok: false, error }.
  linkUpdateAll: () => ipcRenderer.invoke("cr:link-update-all"),
  // linkAgentSends(on): the user's switch for agents' messages across Macs → { ok } | { ok: false, error }.
  linkAgentSends: (on) => ipcRenderer.invoke("cr:link-agent-sends", on === true),
  // linkPhoneDirect(on): the user's switch for the phone opening this Mac directly (saved; takes effect at restart).
  linkPhoneDirect: (on) => ipcRenderer.invoke("cr:link-phone-direct", on === true),
  linkOpenPairing: () => ipcRenderer.invoke("cr:link-open-pairing"),
  linkClosePairing: () => ipcRenderer.invoke("cr:link-close-pairing"),
  linkPair: (host, code) => ipcRenderer.invoke("cr:link-pair", host, code),
  linkUnlink: (name) => ipcRenderer.invoke("cr:link-unlink", name),
  // Phone (SPEC "Phone"), from Settings clicks only: pairPhone opens a 5-minute pairing window and returns
  // { code, url, expiresAt } for this window to show; forgetPhones removes every phone's passkey ({ forgot: n }).
  pairPhone: () => ipcRenderer.invoke("cr:pair-phone"),
  forgetPhones: () => ipcRenderer.invoke("cr:forget-phones"),
  // phones → { ok, phones: [{ id, device, addedAt, usedAt }] }; forgetPhone(id) removes that one phone → { ok }.
  phones: () => ipcRenderer.invoke("cr:phones"),
  forgetPhone: (id) => ipcRenderer.invoke("cr:forget-phone", String(id || "")),
  // The user's desk's saved sidebar link (SPEC "Inbox"). Settings: deskStatus → { set, masked (dots) }; deskSetLink(text) takes
  // the link the user pastes → { ok, masked } or { ok: false, error }; deskClear removes it.
  laptopStatus: () => ipcRenderer.invoke("cr:laptop-status"),
  laptopSetup: (host) => ipcRenderer.invoke("cr:laptop-setup", host),
  laptopForget: () => ipcRenderer.invoke("cr:laptop-forget"),
  laptopOpen: (url) => ipcRenderer.invoke("cr:laptop-open", url),
  linksStatus: () => ipcRenderer.invoke("cr:links-status"),
  linksSet: (on) => ipcRenderer.invoke("cr:links-set", on),
  linksDefault: (on) => ipcRenderer.invoke("cr:links-default", on),
  deskStatus: () => ipcRenderer.invoke("cr:desk-status"),
  deskSetLink: (text) => ipcRenderer.invoke("cr:desk-set-link", text),
  deskClear: () => ipcRenderer.invoke("cr:desk-clear"),
  // The inbox add-on's mail rules (its Settings page, the Mac only): status → { rules: [{ action, label, named,
  // set }] }; set(action, code word) → { ok, masked } | { ok: false, error }; clear(action). A code word never comes back.
  inboxRuleStatus: () => ipcRenderer.invoke("cr:inbox-rule-status"),
  inboxRuleSet: (action, text) => ipcRenderer.invoke("cr:inbox-rule-set", action, text),
  inboxRuleClear: (action) => ipcRenderer.invoke("cr:inbox-rule-clear", action),
  // The user's own mail sidebar, Settings on the Mac only:
  // mailSidebar → { ok, url } (the address to paste into the mail app, key included); mailSidebarRotate makes a new key.
  mailSidebar: () => ipcRenderer.invoke("cr:mail-sidebar"),
  mailSidebarRotate: () => ipcRenderer.invoke("cr:mail-sidebar-rotate"),
  // The two-window tank: both calls originate in this top frame. Open is the user's Settings click; sprites are inert PNGs.
  sideTankOpen: () => ipcRenderer.invoke("cr:side-tank-open"),
  sideTankSprites: (sprites) => ipcRenderer.invoke("cr:side-tank-sprites", sprites),
  sideTankGone: (key, from) => ipcRenderer.invoke("cr:side-tank-gone", key, from),
  sideTankFollow: (key) => ipcRenderer.invoke("cr:side-tank-follow", key),
  // The Inbox pane's Sidebar chat section, read only (SPEC "Assistant desk" › Sidebar chat): sidebarChat(id | null) →
  // { ok, id, source: "link" | "next", messages, at, stale? } or { ok: false, error, off?, none? }. Main reads lane C's
  // route (GET only, at most every 20 s per thread); the token never reaches the page.
  sidebarChat: (id) => ipcRenderer.invoke("cr:sidebar-chat", id ?? null),
  // The native Inbox view (SPEC "Inbox" › Native Inbox view): reads, and the user's clicks' writes; never the token.
  inboxDesk: () => ipcRenderer.invoke("cr:inbox-desk"),
  inboxBatch: (id) => ipcRenderer.invoke("cr:inbox-batch", id),
  inboxPeek: (id) => ipcRenderer.invoke("cr:inbox-peek", id),
  inboxNext: () => ipcRenderer.invoke("cr:inbox-next"),
  inboxDrafts: () => ipcRenderer.invoke("cr:inbox-drafts"),
  inboxList: () => ipcRenderer.invoke("cr:inbox-list"),
  inboxSay: (text, thread, files) => ipcRenderer.invoke("cr:inbox-say", text, thread ?? null, files ?? null),
  // The composer's controls (lane C's doors, as the user's mail sidebar): steps read; model, clear, stop, upload the user's clicks.
  inboxSteps: (key) => ipcRenderer.invoke("cr:inbox-steps", key),
  inboxModel: (thread, model) => ipcRenderer.invoke("cr:inbox-model", thread ?? null, model),
  inboxClear: (thread) => ipcRenderer.invoke("cr:inbox-clear", thread ?? null),
  inboxStop: (thread) => ipcRenderer.invoke("cr:inbox-stop", thread ?? null),
  inboxUpload: (thread, name, bytes) => ipcRenderer.invoke("cr:inbox-upload", thread ?? null, name, bytes),
  inboxAnswer: (id, choice, skip) => ipcRenderer.invoke("cr:inbox-answer", id, choice, skip),
  inboxAct: (id, action) => ipcRenderer.invoke("cr:inbox-act", id, action),
  // A deep link (SPEC "Deep links"): { kind: "inbox" } | { kind: "thread", id } | { kind: "lane", key }, already
  // checked in main. The page only navigates (lib/deeplink.js apply).
  onDeepLink: (cb) => ipcRenderer.on("cr:deeplink", (_e, link) => cb(link)),
  // The self-check (SPEC "Self-check"): details → { running, result: { atCentral, version, checks: [{ name, result,
  // reason }] } | null } and a run, from Settings only; dismiss hides the banner for that run (runId).
  selfCheckDetails: () => ipcRenderer.invoke("cr:selfcheck-details"),
  whatsNew: () => ipcRenderer.invoke("cr:whats-new"), // Settings › About: the version and what changed (both doors)
  selfCheckView: () => ipcRenderer.invoke("cr:selfcheck-view"), // the phone's read-only panel's read (both doors reach it)
  selfCheckRun: () => ipcRenderer.invoke("cr:selfcheck-run"),
  selfCheckKeeper: (id) => ipcRenderer.invoke("cr:selfcheck-keeper", id), // "Send to <keeper>" on a failing card
  selfCheckReviewed: (id) => ipcRenderer.invoke("cr:selfcheck-reviewed", id), // "Mark reviewed" on a log check's card
  selfCheckDismiss: (runId) => ipcRenderer.send("cr:selfcheck-dismiss", runId),
  // The "Claude Code up to date" card's button: "switch" (the installer, up to 10 min) | "restart" (idle lanes) → { ok, note }.
  claudeAct: (act) => ipcRenderer.invoke("cr:claude-act", act),
  // Settings › Claude Code updates: → { ok, pick: "off" | "stable" | "latest" }; set(pick) writes Claude Code's own keys.
  claudeUpdates: () => ipcRenderer.invoke("cr:claude-updates"),
  claudeUpdatesSet: (pick) => ipcRenderer.invoke("cr:claude-updates-set", pick),
  // Updates (SPEC "Updates"): the rail pill's "Update" click (main reloads the window or relaunches the app, as needed)
  // and its × for that build (id).
  updateApply: () => ipcRenderer.invoke("cr:update-apply"),
  settingsRestart: () => ipcRenderer.invoke("cr:settings-restart"),
  updateDismiss: (id) => ipcRenderer.send("cr:update-dismiss", id),
  // "Update available" (a copy built from the shared repo): pull, install, rebuild; "New version ready" follows.
  updateFetch: () => ipcRenderer.invoke("cr:update-fetch"),
  // Settings › Updates' "Check for updates": asks now instead of waiting for the hourly check; starts nothing.
  updateCheck: () => ipcRenderer.invoke("cr:update-check"),
  // The move to the new identity, Settings › Updates: act = "go" | "again" | "back". Main asks first.
  moveAct: (act) => ipcRenderer.invoke("cr:move", act),
  // The app is about to relaunch for an update (the user's click here, or the user's tap on the phone): show "Updating…".
  onUpdating: (cb) => ipcRenderer.on("cr:updating", () => cb()),
  // The veil has painted (main may now save and exit); and, in the relaunched window, it has faded out.
  updateShown: (handoff) => ipcRenderer.send("cr:update-shown", handoff ?? null),
  // The view the last app handed over across a relaunch (open chats, scroll places, the scene), once; null if none.
  updateHandoff: () => ipcRenderer.invoke("cr:update-handoff"),
  updateSettled: () => ipcRenderer.send("cr:update-settled"),
});
