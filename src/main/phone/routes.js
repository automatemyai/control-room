"use strict";
// The window.cr calls the phone may make, by method name. Each is served by the SAME main-process function the
// app window reaches over IPC (`channel` names that IPC door; test/phone-routes.test.js checks both doors land
// on one function). Not here, so not on the phone: the Mac's Run door (runPrepare / runStart: no Face ID) and Open in
// Terminal (the Mac's screen), the file picker and attaching by path (file paths on the Mac), and the system clipboard
// (the phone copies itself). A run from the phone goes through phoneRunPrepare / phoneRunStart (run-actions.js): the
// same confirm plus a Face ID assertion bound to that run's token.
//
// oneWay: preload sends these without waiting for a reply; the phone gets 204.
// args(list): the JSON args checked and turned into the function's arguments, or null to refuse (400).
// passive: read automatically (on load, on return, by a poll), so it never counts as the user's activity (the 2-hour
//   idle clock, auth.touch). phoneOnly: the phone's own calls (its lock-screen alert subscription, its open-chat
//   report, its Face ID'd run door); no IPC door. The desktop's focus is not here: the phone's focus never clobbers the Mac's (phoneFocus).

const { UUID_RE } = require("../../lib/deeplink");

const MAX_JSON = 1 << 20;
const MAX_BLOB_JSON = 72 << 20; // a 50 MB photo as base64, plus room
const MAX_WAV_JSON = 16 << 20; // five minutes of dictation (lib/dictate.js MAX_WAV, 9.7 MB) as base64, plus room
const MAX_COMMAND = 100000;
const str = (v, max) => typeof v === "string" && v.length <= max;
// A mail thread id, or null/absent for the desk.
const NOTE_ID = /^n\d{1,9}$/; // a note's id (lib/notes.js)
const thr = (v) => v === null || v === undefined || (str(v, 36) && UUID_RE.test(v));

// Settings the phone may change: the alert kinds (Settings → Alerts, one switch on both doors). Theme and appearance
// are the phone's own (kept on the phone); layout and the sidebar width belong to the Mac's window; phoneServer is the Mac's switch.
const PHONE_SETTINGS = ["alertStuck", "alertDone", "alertNeeds", "alertWaiting", "alertNotify", "alertProposal", "alertSignedOut", "quietHours", "quietFrom", "quietTo", "remoteControl", "remoteControlAgents"];

const any = (list) => list;
// A linked chat's email call: [linked key, …that call's own arguments].
function linkMail(name, l) {
  const rest = str(l[0], 200) && l[0] ? ROUTES[name].args(l.slice(1)) : null;
  return rest ? [l[0], ...rest] : null;
}
const ROUTES = {
  snapshot: { channel: "cr:snapshot", passive: true, args: () => [] },
  transcriptItems: { channel: "cr:transcript-items", args: any },
  transcriptPage: { channel: "cr:transcript-page", args: any },
  // The link add-on's reads of the user's other Macs (addons/link/main.js `reads`; absent when it is off, so
  // the server answers 404). The rows are the screen's own read (passive); a chat is opened by a tap.
  linkSnapshot: { channel: "cr:link-snapshot", passive: true, args: (l) => (str(l[0], 40) ? [l[0]] : null) },
  // The user's answer to a linked agent's card (the user's tap, never passive); main checks the answer's shape again (link/lib.js answerArgs).
  linkAnswer: { channel: "cr:link-answer", maxBody: 64 << 10, args: (l) => (l.length === 3 && str(l[0], 200) && str(l[1], 200) && l[2] && typeof l[2] === "object" && !Array.isArray(l[2]) ? [l[0], l[1], l[2]] : null) },
  // The user's tap on Update for a linked Mac (never passive): that Mac's name, nothing else.
  linkUpdate: { channel: "cr:link-update", args: (l) => (l.length === 1 && str(l[0], 40) ? [l[0]] : null) },
  linkUpdateAll: { channel: "cr:link-update-all", args: (l) => (l.length === 0 ? [] : null) },
  // The user's message to a linked agent (the user's tap, never passive): text only, through this Mac to the Mac that owns it.
  linkSend: { channel: "cr:link-send", maxBody: 256 << 10, args: (l) => (l.length === 2 && str(l[0], 200) && str(l[1], 100000) && l[1].trim() ? [l[0], l[1]] : null) },
  // The user's read mark on a linked agent's row (opening its chat, or its long-press menu; never passive): main checks it again (link/lib.js markArgs).
  linkMark: { channel: "cr:link-mark", args: (l) => (l.length === 2 && str(l[0], 200) && ["read", "unread", "snooze", "mute", "unmute"].includes(l[1]) ? [l[0], l[1]] : null) },
  // The message box of a linked agent's chat (link/lib.js BOX; main checks each again). The command list is read when
  // the menu opens (the user's tap). linkAttach carries a PATH, never bytes: the file already came phone → this Mac by
  // attachBlob, and main sends on only a file inside this Mac's uploads folder (link/main.js linkAttach).
  linkCommands: { channel: "cr:link-commands", args: (l) => (l.length === 1 && str(l[0], 200) && l[0] ? [l[0]] : null) },
  linkAttach: { channel: "cr:link-attach", maxBody: 16 << 10, args: (l) => (l.length === 2 && str(l[0], 200) && l[0] && str(l[1], 4096) && l[1] ? [l[0], l[1]] : null) },
  linkSetMode: { channel: "cr:link-set-mode", args: (l) => (l.length === 2 && str(l[0], 200) && l[0] && ["auto", "acceptEdits"].includes(l[1]) ? [l[0], l[1]] : null) },
  linkRing: { channel: "cr:link-ring", args: (l) => (l.length === 2 && str(l[0], 200) && l[0] && ["compact", "clear"].includes(l[1]) ? [l[0], l[1]] : null) },
  linkSetModel: { channel: "cr:link-set-model", args: (l) => (l.length === 2 && str(l[0], 200) && l[0] && str(l[1], 20) && l[1] ? [l[0], l[1]] : null) },
  // Run in a linked agent's chat (addons/link/runs.js): the phone's own pair, as Run (prepare brings a Face ID
  // challenge bound to its token, the start carries the assertion); the window's pair (Touch ID on the Mac) is not here.
  // Listing and output are polled (passive); Stop, Reply and cancel are the user's taps. Main checks each again (link/lib.js runArgs).
  phoneLinkRunPrepare: { phoneOnly: true, maxBody: 512 << 10, args: (l) => (l.length === 2 && str(l[0], 200) && (str(l[1], MAX_COMMAND)
    || (Array.isArray(l[1]) && l[1].length >= 2 && l[1].length <= 20 && l[1].every((c) => str(c, MAX_COMMAND)) && l[1].join("\n").length <= MAX_COMMAND)) ? [l[0], l[1]] : null) },
  phoneLinkRunStart: { phoneOnly: true, maxBody: 64 << 10,
    args: (l) => (l.length === 2 && str(l[0], 200) && l[1] && typeof l[1] === "object" && !Array.isArray(l[1]) ? [l[0], l[1]] : null) },
  linkRunCancel: { channel: "cr:link-run-cancel", args: (l) => (l.length === 1 && str(l[0], 200) ? [l[0]] : null) },
  linkRuns: { channel: "cr:link-runs", passive: true, args: (l) => (l.length === 1 && str(l[0], 200) ? [l[0]] : null) },
  linkRunOutput: { channel: "cr:link-run-output", passive: true, args: (l) => (l.length === 2 && str(l[0], 200) && str(l[1], 40) ? [l[0], l[1]] : null) },
  linkRunStop: { channel: "cr:link-run-stop", args: (l) => (l.length === 2 && str(l[0], 200) && str(l[1], 40) ? [l[0], l[1]] : null) },
  linkRunReply: { channel: "cr:link-run-reply", args: (l) => ((l.length === 3 || (l.length === 4 && l[3] === true)) && str(l[0], 200) && str(l[1], 40) && str(l[2], 200) ? [...l] : null) },
  linkItems: { channel: "cr:link-items", args: (l) => (str(l[0], 200) ? [l[0]] : null) },
  linkPage: { channel: "cr:link-page", args: (l) => (str(l[0], 200) && (l[1] === null || l[1] === undefined || Number.isFinite(l[1])) && (l[2] === undefined || (Number.isInteger(l[2]) && l[2] > 0 && l[2] <= 500)) ? [l[0], l[1] ?? null, l[2]] : null) },
  searchChats: { channel: "cr:search-chats", args: any },
  dailyRecap: { channel: "cr:daily-recap", args: () => [] },
  robots: { channel: "cr:robots", args: () => [] }, // the Robots panel, read only (SPEC "Robots")
  // The feeding leaderboard (SPEC "Aquarium events"): the tank's own read and its fish's pellets ({ key: n }, checked
  // again in aquarium-fed.js), so passive. The old-tally import is the Mac window's only.
  aquariumFed: { channel: "cr:aquarium-fed", passive: true, args: () => [] },
  aquariumEat: { channel: "cr:aquarium-eat", passive: true, maxBody: 8 << 10,
    args: (l) => (l[0] && typeof l[0] === "object" && !Array.isArray(l[0]) && Object.keys(l[0]).length <= 40 ? [l[0]] : null) },
  // Notes (SPEC "Notes"): the same list as the Mac's sidebar. The read is the screen's own (as it shows, and when the
  // pushed counts change), so passive; add, tick, put back, remove and Send to lane are the user's taps.
  notes: { channel: "cr:notes", passive: true, args: () => [] },
  noteAdd: { channel: "cr:note-add", maxBody: 64 << 10, args: (l) => (str(l[0], 12000) ? [l[0]] : null) },
  noteEdit: { channel: "cr:note-edit", maxBody: 64 << 10, args: (l) => (str(l[0], 10) && NOTE_ID.test(l[0]) && str(l[1], 12000) ? [l[0], l[1]] : null) },
  noteTick: { channel: "cr:note-tick", args: (l) => (str(l[0], 10) && NOTE_ID.test(l[0]) ? [l[0]] : null) },
  noteDelete: { channel: "cr:note-delete", args: (l) => (str(l[0], 10) && NOTE_ID.test(l[0]) ? [l[0]] : null) },
  notePutBack: { channel: "cr:note-put-back", args: (l) => (str(l[0], 10) && NOTE_ID.test(l[0]) ? [l[0]] : null) },
  noteRemove: { channel: "cr:note-remove", args: (l) => (str(l[0], 10) && NOTE_ID.test(l[0]) ? [l[0]] : null) },
  noteWhen: { channel: "cr:note-when", args: (l) => (str(l[0], 10) && NOTE_ID.test(l[0]) && (l[1] === "" || (typeof l[1] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(l[1]))) ? [l[0], l[1]] : null) },
  noteDone: { channel: "cr:note-done", args: (l) => (str(l[0], 10) && NOTE_ID.test(l[0]) && str(l[1] ?? "", 2000) ? [l[0], l[1] ?? ""] : null) },
  noteFor: { channel: "cr:note-for", args: (l) => (str(l[0], 10) && NOTE_ID.test(l[0]) && (l[1] === "" || str(l[1], 80)) ? [l[0], l[1]] : null) },
  noteSend: { channel: "cr:note-send", args: (l) => (str(l[0], 10) && NOTE_ID.test(l[0]) && str(l[1], 80) && str(l[2] ?? "", 2000) ? (l[2] ? [l[0], l[1], l[2]] : [l[0], l[1]]) : null) },
  // Screenshots (SPEC "Screenshots" › Phone): the list is the screen's own read (passive), its thumbnails a yes/no only
  // (the bytes are GET /api/shot, server.js). Keep, Unkeep, Delete and Send to are the user's taps; main's phoneAct refuses
  // the Mac's Open, Copy and Finder. A bare name and Keep/ or not, never a path; main checks the name again.
  phoneShots: { phoneOnly: true, passive: true, args: () => [] },
  phoneShotAct: { phoneOnly: true,
    args: (l) => (["keep", "unkeep", "trash", "attach"].includes(l[0]) && str(l[1], 255) && typeof l[2] === "boolean" ? [l[0], l[1], l[2]] : null) },
  outsideAsk: { channel: "cr:outside-ask", args: (l) => (str(l[0], 40) ? [l[0]] : null) }, // The user's tap on an outside-messages chip
  robotFix: { channel: "cr:robot-fix", args: (l) => (str(l[0], 200) ? [l[0]] : null) }, // The user's tap on "Have X fix it"
  // An email draft card's read (SPEC "Email draft cards"): the page asks by itself while a card shows, so passive.
  // Open in the mail app is a plain link on the phone (no route).
  emailDraft: { channel: "cr:email-draft", passive: true,
    args: (l) => (str(l[0], 36) && /^[0-9a-f-]{36}$/.test(l[0]) ? [l[0], l[1] === true] : null) },
  emailDraftStatus: { channel: "cr:email-draft-status", passive: true,
    args: (l) => (str(l[0], 36) && /^[0-9a-f-]{36}$/.test(l[0]) ? [l[0], l[1] === true] : null) },
  // The user's Send / Save as a draft and Discard (the user's tap, never passive): the signed-in session is the door, no Face ID
  // (the user, 2026-11-05). Main checks the id, hash and body again.
  emailSend: { channel: "cr:email-send", maxBody: 5 << 20,
    args: (l) => {
      const o = l[1];
      if (!(str(l[0], 36) && /^[0-9a-f-]{36}$/.test(l[0])) || !o || typeof o !== "object" || Array.isArray(o) || !str(o.hash, 200)) return null;
      if (!(o.bodyHtml === null || o.bodyHtml === undefined || str(o.bodyHtml, 2 << 20))) return null;
      return [l[0], { hash: o.hash, bodyHtml: o.bodyHtml ?? null, save: o.save === true }];
    } },
  emailDiscard: { channel: "cr:email-discard",
    args: (l) => (str(l[0], 36) && /^[0-9a-f-]{36}$/.test(l[0]) && (l[1] === undefined || l[1] === null || str(l[1], 4000)) ? [l[0], l[1] ?? ""] : null) },
  // The same four for a card in a linked agent's chat: the linked key, then the arguments above (main checks again: link/lib.js BOX).
  linkEmailDraft: { channel: "cr:link-email-draft", passive: true, args: (l) => linkMail("emailDraft", l) },
  linkEmailDraftStatus: { channel: "cr:link-email-draft-status", passive: true, args: (l) => linkMail("emailDraftStatus", l) },
  linkEmailSend: { channel: "cr:link-email-send", maxBody: 5 << 20, args: (l) => linkMail("emailSend", l) },
  linkEmailDiscard: { channel: "cr:link-email-discard", args: (l) => linkMail("emailDiscard", l) },
  // Files in chat (SPEC "Files in chat"): by opaque id only. The card asks for its info by itself (passive); the viewer's
  // text is the user's tap. The bytes are GET /api/file/<id> (server.js); Open, Show in Finder and Save a copy are the Mac's.
  fileInfo: { channel: "cr:file-info", passive: true, args: (l) => (str(l[0], 32) && /^[0-9a-f]{32}$/.test(l[0]) ? [l[0]] : null) },
  fileText: { channel: "cr:file-text", args: (l) => (str(l[0], 32) && /^[0-9a-f]{32}$/.test(l[0]) ? [l[0]] : null) },
  // Browser live view (SPEC "Browser live view"): the page's own poll while it shows a browser, so passive. Frames reach
  // only the signed-in phone that asks, while it asks.
  browserFrame: { channel: "cr:browser-frame", passive: true,
    args: (l) => (str(l[0], 80) && str(l[1], 32) && (l[3] === null || l[3] === undefined || str(l[3], 64)) && (l[4] === undefined || Number.isInteger(l[4]))
      ? [l[0], l[1], l[2] === "large" ? "large" : "thumb", l[3] ?? null, l[4] ?? -1] : null) },
  browserUnwatch: { channel: "cr:browser-unwatch", passive: true, oneWay: true, args: (l) => (str(l[0], 80) && str(l[1], 32) ? [l[0], l[1]] : null) },
  // The user's tap or typing in the enlarged view while the browser waits on the user (never passive; the mail sidebar's door has none).
  browserInput: { channel: "cr:browser-input", maxBody: 8 << 10,
    args: (l) => (str(l[0], 80) && str(l[1], 32) && str(l[2], 64) && l[3] && typeof l[3] === "object" && !Array.isArray(l[3]) ? [l[0], l[1], l[2], l[3]] : null) },
  // The user's Take control / Give back in the enlarged view (the user's tap, never passive).
  browserControl: { channel: "cr:browser-control",
    args: (l) => (str(l[0], 80) && str(l[1], 32) && str(l[2], 64) && typeof l[3] === "boolean" ? [l[0], l[1], l[2], l[3]] : null) },
  // The user's Done in the enlarged view (the user's tap, never passive): ends the user's control or answers a Needs-you.
  browserDone: { channel: "cr:browser-done",
    args: (l) => (str(l[0], 80) && str(l[1], 32) && str(l[2], 64) ? [l[0], l[1], l[2]] : null) },
  // The Claude account switch (SPEC "Account switch"): cancel and dismiss as on the Mac; Prepare and the swap are the
  // phone's own (the swap carries a Face ID assertion over a challenge bound to the switch's token, as a phone Run does).
  // The check is fetched by the open flow ahead of the user's tap (iOS needs the tap to reach Face ID), so it is passive.
  accountCancel: { channel: "cr:account-cancel", args: () => [] },
  accountDismiss: { channel: "cr:account-dismiss", args: (l) => (["suggest", "result", "armError"].includes(l[0]) ? [l[0]] : null) },
  // Sign in from the card: the same three as the Mac (start, the page's code, cancel), each the user's tap.
  accountSignIn: { channel: "cr:account-signin", args: (l) => (str(l[0], 320) ? [l[0]] : null) },
  accountAdd: { channel: "cr:account-add", args: (l) => (str(l[0], 320) ? [l[0]] : null) },
  accountSignInCode: { channel: "cr:account-signin-code", args: (l) => (str(l[0], 1000) ? [l[0]] : null) },
  accountSignInCancel: { channel: "cr:account-signin-cancel", args: () => [] },
  accountAskAgain: { channel: "cr:account-ask", args: (l) => (str(l[0], 40) ? [l[0]] : null) },
  accountSkip: { channel: "cr:account-skip", args: (l) => (str(l[0], 40) && typeof l[1] === "boolean" ? [l[0], l[1]] : null) },
  accountDisarm: { channel: "cr:account-disarm", args: () => [] },
  // Switch when the flush ends: the arm's Face ID check is fetched ahead of the user's tap (passive), then the arm carries it.
  phoneAccountArmCheck: { phoneOnly: true, passive: true, args: (l) => (str(l[0], 320) ? [l[0]] : null) },
  phoneAccountArm: { phoneOnly: true, maxBody: 64 << 10,
    args: (l) => (str(l[0], 200) && l[1] && typeof l[1] === "object" && !Array.isArray(l[1]) ? [l[0], l[1]] : null) },
  phoneAccountPrepare: { phoneOnly: true, args: (l) => (str(l[0], 320) ? [l[0]] : null) },
  phoneAccountCheck: { phoneOnly: true, passive: true, args: (l) => (str(l[0], 200) ? [l[0]] : null) },
  phoneAccountSwitch: { phoneOnly: true, maxBody: 64 << 10,
    args: (l) => (str(l[0], 200) && l[1] && typeof l[1] === "object" && !Array.isArray(l[1]) ? [l[0], l[1]] : null) },
  // Open on laptop from a link's long-press (SPEC "Links"): the user's tap; main's laptop.js checks the link again.
  laptopOpen: { channel: "cr:laptop-open", maxBody: 16 << 10, args: (l) => (str(l[0], 4096) && /^https?:\/\//i.test(l[0]) ? [l[0]] : null) },
  // The user's desk's saved sidebar link, Settings only (seen as dots, removed), in the same private store the Mac's Settings uses.
  deskStatus: { channel: "cr:desk-status", args: () => [] },
  deskSetLink: { channel: "cr:desk-set-link", maxBody: 16 << 10, args: (l) => (typeof l[0] === "string" && l[0].length <= 4096 ? [l[0]] : null) },
  deskClear: { channel: "cr:desk-clear", args: () => [] },
  // The Inbox pane's Sidebar chat section (read only): the page's own 20 s poll while the pane is open, so passive.
  // null = the Next thread's current item; else a mail conversation uuid.
  sidebarChat: { channel: "cr:sidebar-chat", passive: true,
    args: (l) => (l[0] === null || l[0] === undefined ? [null] : str(l[0], 36) && UUID_RE.test(l[0]) ? [l[0]] : null) },
  // The native Inbox view (SPEC "Inbox" › Native Inbox view): the page's own reads while the pane shows (passive);
  // The user's message, an ask's answer and a Next thread button are the user's taps (never passive). Main checks every value again.
  inboxDesk: { channel: "cr:inbox-desk", passive: true, args: () => [] },
  inboxBatch: { channel: "cr:inbox-batch", passive: true, args: (l) => (str(l[0], 36) && UUID_RE.test(l[0]) ? [l[0]] : null) },
  inboxPeek: { channel: "cr:inbox-peek", passive: true, args: (l) => (str(l[0], 36) && UUID_RE.test(l[0]) ? [l[0]] : null) },
  inboxNext: { channel: "cr:inbox-next", passive: true, args: () => [] },
  inboxDrafts: { channel: "cr:inbox-drafts", passive: true, args: () => [] },
  inboxList: { channel: "cr:inbox-list", passive: true, args: () => [] },
  inboxSay: { channel: "cr:inbox-say", maxBody: 64 << 10, args: (l) => (str(l[0], 8000) && thr(l[1])
    && (l[2] == null || (Array.isArray(l[2]) && l[2].length <= 5 && l[2].every((x) => str(x, 200)))) ? [l[0], l[1] ?? null, l[2] ?? null] : null) },
  // The composer's controls (the user's mail sidebar's doors): the steps read is the page's own poll (passive); a model pick,
  // Clear, Stop and an attached file (base64, 10 MB) are the user's taps. Main checks every value again (lib/threadargs.js).
  inboxSteps: { channel: "cr:inbox-steps", passive: true, args: (l) => (l[0] === "desk" || (str(l[0], 36) && UUID_RE.test(l[0])) ? [l[0]] : null) },
  inboxModel: { channel: "cr:inbox-model", args: (l) => (thr(l[0]) && str(l[1], 20) ? [l[0] ?? null, l[1]] : null) },
  inboxClear: { channel: "cr:inbox-clear", args: (l) => (thr(l[0]) ? [l[0] ?? null] : null) },
  inboxStop: { channel: "cr:inbox-stop", args: (l) => (thr(l[0]) ? [l[0] ?? null] : null) },
  inboxUpload: { channel: "cr:inbox-upload", maxBody: 15 << 20, args: (l) => (thr(l[0]) && str(l[1], 200) && str(l[2], 14 << 20) ? [l[0] ?? null, l[1], l[2]] : null) },
  inboxAnswer: { channel: "cr:inbox-answer", maxBody: 64 << 10,
    args: (l) => (str(l[0], 100) && str(l[1], 2000) && (l[2] === undefined || (Array.isArray(l[2]) && l[2].length <= 20 && l[2].every((x) => str(x, 36))))
      ? [l[0], l[1], l[2] || []] : null) },
  inboxAct: { channel: "cr:inbox-act", args: (l) => (str(l[0], 36) && UUID_RE.test(l[0]) && str(l[1], 20) ? [l[0], l[1]] : null) },
  // Updates (SPEC "Updates"): the user's tap on "Update" when the Mac's main is newer relaunches the Mac app through the
  // same function as the Mac's button (updates.js apply; refused when nothing is pending, single-flight); the status
  // is the page's own 1 s poll while it waits for the new build (passive, never the user's activity).
  phoneUpdateApply: { phoneOnly: true, args: (l) => (l.length === 0 ? [] : null) },
  phoneUpdateStatus: { phoneOnly: true, passive: true, args: () => [] },
  phoneUpdateFetch: { phoneOnly: true, args: (l) => (l.length === 0 ? [] : null) },
  phoneUpdateCheck: { phoneOnly: true, args: (l) => (l.length === 0 ? [] : null) },
  // The self-check banner: its tap reads the stored result (read only, starts nothing), its × dismisses that run. A
  // robot's fix is the Mac's Settings only.
  selfCheckView: { channel: "cr:selfcheck-view", args: () => [] },
  whatsNew: { channel: "cr:whats-new", args: () => [] }, // Settings › About: read only
  selfCheckRun: { channel: "cr:selfcheck-run", args: () => [] }, // Check now: read-only measuring, nothing changed (his 2026-12-12)
  // The Claude Code card's own button: three fixed acts, no words of the phone's reach a command. Not the folder asks.
  claudeAct: { channel: "cr:claude-act", args: (l) => (l.length === 1 && ["update", "switch", "restart"].includes(l[0]) ? [l[0]] : null) },
  selfCheckKeeper: { channel: "cr:selfcheck-keeper", args: (l) => (str(l[0], 40) ? [l[0]] : null) },
  selfCheckDismiss: { channel: "cr:selfcheck-dismiss", oneWay: true, args: (l) => (Number.isFinite(l[0]) ? [l[0]] : null) },
  pushKey: { phoneOnly: true, args: (l) => (l.length === 0 ? [] : typeof l[0] === "string" ? [l[0]] : null) },
  // A third arg: the neutral page's own alert key pair (phonePages), { publicKey, privateKey }.
  pushSubscribe: { phoneOnly: true, maxBody: 8 << 10, args: (l) => (l[0] && typeof l[0] === "object"
    ? (l[2] && typeof l[2] === "object" ? [l[0], typeof l[1] === "string" ? l[1] : "", l[2]] : typeof l[1] === "string" ? [l[0], l[1]] : [l[0]]) : null) },
  pushUnsubscribe: { phoneOnly: true, args: (l) => (typeof l[0] === "string" ? [l[0]] : null) },
  commands: { channel: "cr:commands", args: any },
  // Run (SPEC "Run and Copy"): the confirm's prepare and its Face ID'd start are the phone's own; listing, output
  // (polled, so passive), Stop, Reply and cancel are the Mac's same functions. Never Open in Terminal.
  // l[1]: one command, or Run all's list of 2-20 (one Face ID covers the batch: it signs this one token).
  phoneRunPrepare: { phoneOnly: true, args: (l) => (str(l[0], 40) && (str(l[1], MAX_COMMAND)
    || (Array.isArray(l[1]) && l[1].length >= 2 && l[1].length <= 20 && l[1].every((c) => str(c, MAX_COMMAND)) && l[1].join("\n").length <= MAX_COMMAND)) ? [l[0], l[1]] : null) },
  phoneRunStart: { phoneOnly: true, maxBody: 64 << 10,
    args: (l) => (str(l[0], 200) && l[1] && typeof l[1] === "object" && !Array.isArray(l[1]) ? [l[0], l[1]] : null) },
  // A thread agent's proposals (SPEC "Thread agent proposals"): the list is the Inbox pane's own poll (passive). Confirm is the phone's
  // own pair, as Run: prepare (fetched ahead of the user's tap, so passive; it runs nothing) brings a Face ID challenge bound to
  // "proposal:" + its token, and the confirm carries the assertion. Decline is the user's tap (no Face ID: it starts nothing).
  proposals: { channel: "cr:proposals", passive: true, args: () => [] },
  proposalCancel: { channel: "cr:proposal-cancel", args: (l) => (str(l[0], 200) ? [l[0]] : null) },
  phoneProposalPrepare: { phoneOnly: true, passive: true, args: (l) => (str(l[0], 36) && UUID_RE.test(l[0]) && str(l[1], 64) && /^[0-9a-f]{64}$/.test(l[1]) ? [l[0], l[1]] : null) },
  // l[1]: the Face ID assertion, or null for a kind of command the user approved before (main refuses null for anything else).
  phoneProposalConfirm: { phoneOnly: true, maxBody: 64 << 10,
    args: (l) => (str(l[0], 200) && (l[1] === null || (l[1] && typeof l[1] === "object" && !Array.isArray(l[1]))) ? [l[0], l[1]] : null) },
  // Stop allowing one kind of command (it only takes power away: no Face ID).
  proposalForget: { channel: "cr:proposal-forget", args: (l) => (str(l[0], 41) && /^[a-z0-9][a-z0-9-]{1,40}$/.test(l[0]) ? [l[0]] : null) },
  phoneProposalDecline: { phoneOnly: true, args: (l) => (str(l[0], 36) && UUID_RE.test(l[0]) && str(l[1], 64) && /^[0-9a-f]{64}$/.test(l[1]) ? [l[0], l[1]] : null) },
  runCancel: { channel: "cr:run-cancel", args: (l) => (str(l[0], 200) ? [l[0]] : null) },
  runs: { channel: "cr:runs", passive: true, args: (l) => (str(l[0], 40) ? [l[0]] : null) },
  runOutput: { channel: "cr:run-output", passive: true, args: (l) => (str(l[0], 40) ? [l[0]] : null) },
  runStop: { channel: "cr:run-stop", args: (l) => (str(l[0], 40) ? [l[0]] : null) },
  runSentFull: { channel: "cr:run-sent-full", args: (l) => (str(l[0], 40) ? [l[0]] : null) },
  runReply: { channel: "cr:run-reply", args: (l) => (str(l[0], 40) && str(l[1], 200) ? (l[2] === true ? [l[0], l[1], true] : [l[0], l[1]]) : null) },
  // The chat open on the visible phone page (null when it leaves or hides), a heartbeat while it stays: passive.
  phoneFocus: { phoneOnly: true, passive: true, oneWay: true, args: (l) => (l[0] === null || typeof l[0] === "string" ? [l[0]] : null) },
  // The phone's scroll trace (chat.js scrollTrace): short machine lines, never message text, to phone-chat.log.
  phoneScrollNote: { phoneOnly: true, passive: true, oneWay: true,
    args: (l) => (Array.isArray(l[0]) && l[0].length <= 40 && l[0].every((s) => str(s, 200) && /^[\w .:=+\-,|>()]*$/.test(s)) ? [l[0]] : null) },
  markRead: { channel: "cr:mark-read", oneWay: true, args: any },
  markUnread: { channel: "cr:mark-unread", oneWay: true, args: (l) => (str(l[0], 80) ? [l[0]] : null) },
  snooze: { channel: "cr:snooze", oneWay: true, args: (l) => (str(l[0], 80) ? [l[0]] : null) },
  activity: { channel: "cr:activity", oneWay: true, args: () => [] },
  // The visible page's presence report every 30 s and on the user's input (lib/presence.js), passive: the page sends it itself.
  phonePresence: { phoneOnly: true, passive: true,
    args: (l) => (typeof l[0] === "boolean" && (l[1] === null || (Number.isFinite(l[1]) && l[1] >= 0)) ? [l[0], l[1] === null ? null : Math.min(l[1], 1e10)] : null) },
  setMuted: { channel: "cr:mute", oneWay: true, args: any },
  setSetting: { channel: "cr:setting", oneWay: true, args: (l) => (PHONE_SETTINGS.includes(l[0]) ? l : null) },
  send: { channel: "cr:send", args: any },
  stop: { channel: "cr:stop", args: any },
  background: { channel: "cr:background", args: (l) => (str(l[0], 80) ? [l[0]] : null) },
  clearBox: { channel: "cr:clear-box", args: (l) => (typeof l[0] === "string" ? [l[0]] : null) },
  clearLane: { channel: "cr:clear-lane", args: (l) => (typeof l[0] === "string" ? [l[0]] : null) },
  unholdClear: { channel: "cr:unhold-clear", args: (l) => (typeof l[0] === "string" ? [l[0]] : null) },
  restartAgent: { channel: "cr:restart-agent", args: (l) => (str(l[0], 80) ? [l[0]] : null) },
  reconnectTools: { channel: "cr:reconnect-tools", args: (l) => (typeof l[0] !== "string" ? null : l[1] === undefined ? [l[0]]
    : Array.isArray(l[1]) && l[1].length <= 20 && l[1].every((s) => typeof s === "string" && /^[\w.-]{1,80}$/.test(s)) ? [l[0], l[1]] : null) },
  setMode: { channel: "cr:set-mode", args: any },
  setModel: { channel: "cr:set-model", args: (l) => (str(l[0], 80) && str(l[1], 40) ? [l[0], l[1]] : null) },
  setModelPin: { channel: "cr:set-model-pin", args: (l) => (str(l[0], 80) && typeof l[1] === "boolean" ? [l[0], l[1]] : null) },
  answer: { channel: "cr:answer", args: any },
  broadcast: { channel: "cr:broadcast", args: any },
  broadcasts: { channel: "cr:broadcasts", passive: true, args: () => [] },
  broadcastSeen: { channel: "cr:broadcast-seen",
    args: (l) => (str(l[0], 40) && (l[1] === null || str(l[1], 80)) ? [l[0], l[1]] : null) },
  // The phone's attachFile: a photo's bytes (base64 in JSON), saved like a pasted file on the Mac.
  attachBlob: { channel: "cr:attach-blob", maxBody: MAX_BLOB_JSON,
    args: (l) => (typeof l[1] === "string" ? [String(l[0] ?? ""), Buffer.from(l[1], "base64")] : null) },
  // The phone's dictation (the user's tap on the mic, then on stop): one WAV as base64, read by this Mac's speech helper.
  transcribe: { channel: "cr:transcribe", maxBody: MAX_WAV_JSON,
    args: (l) => (l.length === 1 && typeof l[0] === "string" && l[0] ? [Buffer.from(l[0], "base64")] : null) },
};

module.exports = { ROUTES, MAX_JSON };
