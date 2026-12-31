"use strict";
// The window.cr reads and small writes that live in main.js's state: the snapshot, transcript items, slash
// commands, focus, activity, read marks, mutes and settings. One named function each; the app window reaches
// them over IPC (registerStateIpc) and the phone over its signed-in API (phone/server.js). There is no second
// implementation of any of them.

const { markRead: markReadRecord, markUnread: markUnreadRecord, snooze: snoozeRecord, canSnooze } = require("../lib/state");
const Sizes = require("../lib/sizes");

const NO_DESK = Object.freeze({ ok: false, error: "The desk is not set up on the Mac." });
const NOT_APP = Object.freeze({ ok: false, error: "Not from the app window." });
const NO_ACCOUNT = Object.freeze({ ok: false, error: "Account switching is off." });
const NO_ONBOARD = Object.freeze({ ok: false, error: "Already set up." });
const NO_DEV = Object.freeze({ ok: false, line: "No dev servers are set up." });
const NO_START = Object.freeze({ ok: false, error: "This agent can't be started from here." });
const NO_INBOX = Object.freeze({ ok: false, error: "The Inbox is not set up on the Mac." });
const NO_LAPTOP = Object.freeze({ ok: false, error: "Open on laptop is not on this Mac." });
const NO_MAIL = Object.freeze({ ok: false, error: "The mail sidebar is not set up on the Mac." });
const { validId: validBrowserId } = require("../lib/browsers");
const VIEWER_RE = /^[A-Za-z0-9]{8,32}$/;
const { mailAppUrl, mailAppName } = require("../lib/chatfiles");
const M = require("../lib/threadargs");
const FILES_OFF = Object.freeze({ ok: false, reason: "off", error: "Files are off." });
const Notes = require("../lib/notes");
const Button = require("../lib/buttontag");
const NO_NOTES = Object.freeze({ ok: false, error: "Notes are off." });
const NO_NOTES_VIEW = Object.freeze({ mine: [], lanes: [], history: [], counts: { mine: 0, lanes: 0, due: 0 } });
const LANE_VERBS = ["post", "reword", "delete", "done", "list"];
const noteId = (id) => (typeof id === "string" ? id.slice(0, 12) : "");
const Settings = require("../lib/settingsmenu"), Agents = require("../lib/agents");
// Settings › Agents: why a save did not happen, in the page's words.
const AG_NAME = "Use letters, numbers, spaces and , . & ' -", AG_GONE = "The list changed. Try again.";
const agSaved = (r) => (r && r.ok ? { ok: true } : { ok: false, error: r && r.error && r.error !== "refused" ? r.error : AG_GONE });

function noteChange(d, fn) {
  if (!d.notes) return NO_NOTES;
  const r = fn(d.notes);
  if (r.ok) d.schedulePush();
  return r;
}

// deps: { snapshot(), validKey(k), commandReader, cwdOf(k), itemsOf(k), setFocus(k|null), setPhoneFocus(k|null), onActivity(), onPresence(visible, ago) → notes,
//         records, store, schedulePush(), settings: { name: allowed[] | null }, afterSetting(name, value),
//         chat (chattools.js: page, search, today), push (phone/push.js, or null when alerts are off),
//         desk (desk.js: the user's desk page, the Inbox pane, or null), selfCheck (selfcheck.js, or null), robots (robots.js, or null),
//         account (account.js: the Claude account switch, or null), browsers (browsers.js: the live view, or null),
//         emailDrafts (emaildrafts.js: email draft cards, or null), sideChat (sidechat.js: the Sidebar chat section, or null),
//         mailSettings (the mail add-on's settings: the user's own mail sidebar's address and key, or null),
//         files (chatfiles.js: files in chat, by id, or null), openExternal(url) (the Mac's shell),
//         laptop (laptop.js: Open on laptop, or null), inboxSteps (the desk add-on: the agents' steps, or null),
//         notes (notes.js: the notes store, or null), sendToLane(key, text) → { ok, error? } (actions.js send),
//         laneLabel(key) (the lane's letter, else its name), laneKey(label) → key | null (its reverse),
//         devServers (lib/devservers.js, or null) }
function createStateApi(d) {
  const devCall = async (id, fn) => {
    const ds = d.devServers;
    if (!ds || typeof id !== "string" || !ds.ids().includes(id)) return NO_DEV;
    try { return await fn(ds); } finally { if (d.schedulePush) d.schedulePush(); }
  };
  return {
    snapshot: () => d.snapshot(),
    // Slash commands for one agent's composer: built-ins, personal, and its project's (cwd from its session file).
    commands(key) {
      if (!d.validKey(key)) return [];
      try { return d.commandReader.list(d.cwdOf(key)); } catch { return []; }
    },
    transcriptItems: (key) => (d.validKey(key) ? d.itemsOf(key) : []),
    // A page of one chat's history: the `count` items before the cursor `before` (an item's seq; null = newest).
    // The oldest page held, with older sessions not read yet: the next one is read first (main.js loadOlderSession),
    // so paging up runs back through every remembered session.
    async transcriptPage(key, before, count) {
      if (!d.validKey(key)) return { items: [], more: false, before: null };
      const b = before === null || before === undefined || Number.isFinite(before) ? before ?? null : NaN;
      const n = Number.isInteger(count) ? count : undefined;
      let page = d.chat.page(key, b, n);
      for (let i = 0; i < 3 && b !== null && !page.more && page.items.length < (n || 1) && d.olderMore && d.olderMore(key); i++) {
        await d.loadOlder(key);
        page = d.chat.page(key, b, n);
      }
      // more: older sessions still wait; the cursor is this page's first item (or the asked one when it came back empty).
      if (!page.more && d.olderMore && d.olderMore(key)) return { ...page, more: true, before: page.items.length ? page.items[0].seq : b };
      return page;
    },
    // The app window's chat at its top: read the next older session (the window gets the whole chat back). → { more }
    olderHistory: (key) => (d.validKey(key) && d.loadOlder ? d.loadOlder(key) : { more: false }),
    // Search every lane's loaded chat; results grouped by lane, the match split out for highlighting.
    searchChats: (query) => d.chat.search(typeof query === "string" ? query.slice(0, 200) : ""),
    // Today's turns, time working and tokens by lane (Central day).
    dailyRecap: () => d.chat.today(),
    // Lock-screen alerts, the phone's door only (routes.js phoneOnly): the VAPID public key, and its subscription.
    // on: the Mac holds this phone's subscription (endpoint) and will alert it.
    pushKey(endpoint) {
      if (!d.push) return { ok: false, error: "Alerts are off on the Mac." };
      try { return { ok: true, key: d.push.publicKey(), on: typeof endpoint === "string" && d.push.has(endpoint) }; }
      catch { return { ok: false, error: "Alerts could not start on the Mac." }; }
    },
    // home: the phone's home Mac's host when this is a direct Mac (push.js signs with that Mac's key); none: this Mac's own.
    pushSubscribe: (sub, home, key) => (d.push ? d.push.subscribe(sub, typeof home === "string" ? home.slice(0, 253) : null, ...(key && typeof key === "object" ? [key] : [])) : { ok: false, error: "Alerts are off on the Mac." }),
    pushUnsubscribe: (endpoint) => (d.push ? d.push.unsubscribe(String(endpoint ?? "")) : { ok: true, count: 0 }),
    // The user's desk's saved sidebar link (desk.js). Settings, either door: the link in once (deskSetLink), seen as dots
    // (deskStatus, from the file's presence), removed (deskClear). The token never goes back out to a page.
    deskStatus: () => (d.desk ? d.desk.status() : NO_DESK),
    async deskSetLink(text) {
      if (!d.desk) return NO_DESK;
      const r = await d.desk.setLink(typeof text === "string" ? text.slice(0, 4096) : "");
      if (r.ok) d.schedulePush(); // the snapshot's desk.set and inbox: the Inbox entry follows on both doors
      return r;
    },
    deskClear() {
      if (!d.desk) return NO_DESK;
      const r = d.desk.clear();
      if (r.ok) d.schedulePush();
      return r;
    },
    // The user's own mail sidebar (the mail add-on): the address to paste into the mail app, key included, and a new key (the old
    // address stops working). Settings on the Mac only: the app window's IPC door, never a phone route.
    mailSidebar: () => (d.mailSettings ? d.mailSettings.status() : NO_MAIL),
    mailSidebarRotate: () => (d.mailSettings ? d.mailSettings.rotate() : NO_MAIL),
    // The Inbox pane's Sidebar chat section, read only (sidechat.js): a thread's id from a deep link, or null for the
    // Next thread's current item. GET only, at most every 20 s per thread; never the token or the route's topic.
    sidebarChat: async (id) => {
      if (!d.sideChat) return { ok: false, error: "The sidebar chat is off." };
      if (id === null || id === undefined) return d.sideChat.read(null);
      return typeof id === "string" && id.length <= 64 ? d.sideChat.read(id) : { ok: false, error: "Not a thread." };
    },
    // The native Inbox view (SPEC "Inbox" › Native Inbox view; inboxapi.js). Reads: the desk chat, a batch's progress,
    // one thread's peek, the Next thread queue (the Inbox read's items), all drafts. Writes, the user's click or tap only: the user's
    // message to the desk agent, an ask's answer, a Next thread button. Never the token.
    inboxDesk: async () => (d.inboxApi ? d.inboxApi.deskChat() : NO_INBOX),
    inboxBatch: async (id) => (d.inboxApi ? d.inboxApi.batch(String(id ?? "").slice(0, 64)) : NO_INBOX),
    inboxPeek: async (id) => (d.inboxApi ? d.inboxApi.peek(String(id ?? "").slice(0, 64)) : NO_INBOX),
    inboxNext: async () => (d.inboxApi ? d.inboxApi.next() : NO_INBOX),
    // desk's drafts, else the inbox add-on's (step 5: { ok, drafts: { id, subject, to, preview, at }[] | null, reading, error, at }).
    inboxDrafts: async () => (d.inboxApi ? d.inboxApi.drafts() : d.inboxDraftList ? d.inboxDraftList() : NO_INBOX),
    // The inbox add-on's Inbox list: { id, subject, author, at, guest } rows, newest first.
    inboxList: async () => (d.inboxList ? { ok: true, items: d.inboxList() } : NO_INBOX),
    // thread: null for the desk, else a conversation id (the user's Thread chat); files: what inboxUpload answered (the mail app's rules).
    inboxSay: async (text, thread, files) => {
      if (!d.inboxApi) return NO_INBOX;
      const a = M.sayArgs({ text: typeof text === "string" ? text.slice(0, 8000) : "", thread: thread ?? null, files: files ?? null });
      if (!a) return { ok: false, error: "Write 1 to 4000 characters." };
      return a.files ? d.inboxApi.say(a.text, a.thread, a.files) : d.inboxApi.say(a.text, a.thread);
    },
    // The composer's controls on CR's Inbox (the user's 2:25 PM CST 11-19 ruling: the Desk and Thread tabs as a CR agent chat):
    // the same reader and lane C's same doors as the user's mail sidebar (the mail add-on), each write the user's click.
    // "desk" or a thread id → { ok, steps, working, model, context[, controls, models, modelPick] }.
    inboxSteps: async (key) => (d.inboxSteps ? d.inboxSteps.read(key) : { ok: true, steps: [], working: false }),
    inboxModel: async (thread, model) => {
      const a = M.modelArgs({ thread: thread ?? null, model });
      if (!a) return { ok: false, error: "Not a model this agent can run." };
      return d.inboxApi && d.inboxApi.model ? d.inboxApi.model(a.thread, a.model) : NO_INBOX;
    },
    inboxClear: async (thread) => {
      const a = M.stopArgs({ thread: thread ?? null });
      if (!a) return { ok: false, error: "Not a thread." };
      return d.inboxApi && d.inboxApi.clear ? d.inboxApi.clear(a.thread) : NO_INBOX;
    },
    inboxStop: async (thread) => {
      const a = M.stopArgs({ thread: thread ?? null });
      if (!a) return { ok: false, error: "Not a thread." };
      return d.inboxApi && d.inboxApi.stop ? d.inboxApi.stop(a.thread) : NO_INBOX;
    },
    // One attached file: bytes from the Mac's IPC (a Uint8Array) or the phone's JSON (base64) → { ok, id, name, bytes }.
    inboxUpload: async (thread, name, data) => {
      let buf = null;
      try { buf = typeof data === "string" ? Buffer.from(data, "base64") : data instanceof Uint8Array || data instanceof ArrayBuffer ? Buffer.from(data) : null; } catch { buf = null; }
      const a = buf ? M.uploadArgs({ thread: thread ?? null, name, bytes: buf.length }) : null;
      if (!a) return { ok: false, error: "Attach a PNG, JPEG, HEIC, WebP, PDF, TXT or CSV file of 10 MB or less." };
      return d.inboxApi && d.inboxApi.upload ? d.inboxApi.upload(a.thread, { name: a.name, type: a.type, buf }) : NO_INBOX;
    },
    inboxAnswer: async (id, choice, skip) => (d.inboxApi && typeof id === "string" && typeof choice === "string"
      ? d.inboxApi.answer(id.slice(0, 100), choice.slice(0, 2000), Array.isArray(skip) ? skip.slice(0, 20).map(String) : []) : NO_INBOX),
    // desk's Next thread buttons, else the inbox add-on's Clear and Snooze (step 6: the user's own mail rules).
    inboxAct: async (id, action) => (typeof id !== "string" || typeof action !== "string" ? NO_INBOX
      : d.inboxApi ? d.inboxApi.act(id.slice(0, 64), action.slice(0, 20))
      : d.inboxRules ? d.inboxRules.act(id.slice(0, 64), action.slice(0, 20)) : NO_INBOX),
    // The inbox add-on's Settings page › mail rules (its step 6), the Mac only: each action's code word in once, seen as dots.
    inboxRuleStatus: () => (d.inboxRules ? d.inboxRules.status() : NO_INBOX),
    inboxRuleSet(action, text) {
      if (!d.inboxRules) return NO_INBOX;
      const r = d.inboxRules.set(String(action ?? "").slice(0, 20), typeof text === "string" ? text.slice(0, 256) : "");
      if (r.ok) d.schedulePush();
      return r;
    },
    inboxRuleClear(action) {
      if (!d.inboxRules) return NO_INBOX;
      const r = d.inboxRules.clear(String(action ?? "").slice(0, 20));
      if (r.ok) d.schedulePush();
      return r;
    },
    // The self-check (SPEC "Self-check"). Details and a run: Settings on the Mac only (the app window's door). Dismiss:
    // the banner's ×, either door, for that run only.
    selfCheckDetails: () => (d.selfCheck ? (d.selfCheck.open ? d.selfCheck.open() : d.selfCheck.details()) : { running: false, result: null }),
    // The phone's read-only panel (the banner's tap, his 2026-12-08): what is stored, starting nothing (no freshen).
    selfCheckView: () => (d.selfCheck ? d.selfCheck.details() : { running: false, result: null }),
    // Settings › About (SPEC "Settings menu" › About): this Mac's version and what each version changed for its user.
    // Read only, either door. → { version, news: [{ v, lines: [text] }] }
    whatsNew: () => (d.whatsNew ? d.whatsNew() : { version: "", news: [] }),
    // "Send to <keeper>" (the Mac's panel only): the check's ask into the keeper's lane as a button send (actions.js send:
    // a busy lane takes it after its turn; an open prompt refuses it and the card says so).
    async selfCheckKeeper(id) {
      const a = d.selfCheck && d.selfCheck.keeperAsk ? await d.selfCheck.keeperAsk(String(id ?? "").slice(0, 40)) : { error: "The self-check is off." };
      if (a.cleared) return { ok: true, cleared: true }; // measured again first: already fixed, nothing sent
      if (a.error) return { ok: false, error: a.error };
      if (!d.sendToLane) return { ok: false, error: "Sending is off." };
      try { return await d.sendToLane(a.key, a.text, Button.of("keeper")); } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    },
    // "Mark reviewed" (the Mac's panel only): held-sends / cant-read count from now on → { ok } | { ok: false, error }.
    selfCheckReviewed: async (id) => (d.selfCheck && d.selfCheck.markReviewed ? d.selfCheck.markReviewed(String(id ?? "").slice(0, 40)) : { ok: false, error: "The self-check is off." }),
    selfCheckRun: async () => (d.selfCheck ? { ok: true, result: await d.selfCheck.run("manual") } : { ok: false, error: "The self-check is off." }),
    // The "Claude Code up to date" card's button, either door: "update" | "switch" | "restart" (the folder card's are the app window's) → { ok, note }.
    claudeAct: async (act) => (d.claudeAct ? d.claudeAct(String(act || "").slice(0, 10)) : { ok: false, error: "The self-check is off." }),
    // Settings › Claude Code updates (the Mac's window only): → { ok, pick: "off" | "stable" | "latest", unset } / set → { ok, pick }.
    claudeUpdatesGet: async () => (d.claudeUpdatesGet ? d.claudeUpdatesGet() : { ok: false, error: "Not available here." }),
    claudeUpdatesSet: async (pick) => (d.claudeUpdatesSet ? d.claudeUpdatesSet(String(pick || "").slice(0, 10)) : { ok: false, error: "Not available here." }),
    selfCheckDismiss(runId) { if (d.selfCheck && Number.isFinite(runId)) d.selfCheck.dismiss(runId); },
    // Robots (SPEC "Robots"): the user's Mac automations, read only, both doors; asked when the panel opens.
    robots: async () => (d.robots ? d.robots.list() : { at: Date.now(), robots: [] }),
    // "Have X fix it" (the user's click or tap, both doors): main sends the robot's ask to its lane without opening the chat
    // and follows it (lib/robotfix.js). Show log: the Mac's Finder, the app window only.
    // The feeding leaderboard (aquarium-fed.js): the store, and pellets eaten on this surface ({ key: n }) → the store.
    aquariumFed: () => (d.fed ? d.fed.get() : null),
    aquariumEat: (counts) => (d.fed ? d.fed.eat(counts) : null),
    aquariumFedImport: (old) => (d.fed ? d.fed.importOld(old) : null),
    // Notes (SPEC "Notes"; notes.js): the one list. Every change answers { ok, item } or { ok: false, error } and
    // pushes the state, whose `notes` counts tell an open panel to read the list again.
    notes: () => (d.notes ? d.notes.view() : NO_NOTES_VIEW),
    noteAdd: (text) => noteChange(d, (n) => n.add(typeof text === "string" ? text : "")),
    // Edit: new words on one of the user's open notes (the same id and place). The user's click only.
    noteEdit: (id, text) => noteChange(d, (n) => n.setText(noteId(id), typeof text === "string" ? text : "")),
    noteTick: (id) => noteChange(d, (n) => n.tick(noteId(id))),
    // Delete: one of the user's open notes is gone, never in History; notePutBack undoes it for ten minutes. The user's click or key only.
    noteDelete: (id) => noteChange(d, (n) => n.discard(noteId(id))),
    notePutBack: (id) => noteChange(d, (n) => n.putBack(noteId(id))),
    noteRemove: (id) => noteChange(d, (n) => n.remove(noteId(id))),
    // "When": a day ("YYYY-MM-DD") on any open item, or "" for no day. The user's click only.
    noteWhen: (id, day) => noteChange(d, (n) => n.setWhen(noteId(id), typeof day === "string" ? day.slice(0, 10) : "")),
    // "For": the lane one of the user's open notes is for (key: a roster key, "" = none). The user's click only; a lane's jot is
    // for that lane from the start (lib/notes.js cleanItem) and no lane call can tag another lane.
    noteFor(id, key) {
      const k = typeof key === "string" ? key.slice(0, 80) : "";
      if (k && !d.validKey(k)) return { ok: false, error: "Unknown agent." };
      return noteChange(d, (n) => n.setFor(noteId(id), k ? (d.laneLabel ? d.laneLabel(k) : k) : ""));
    },
    // The mail app's "Note this email" (the mail add-on's note, the mail sidebar's door's one note call): ADD-ONLY. Not an IPC
    // channel and not a phone route. thread: { id (a conversation's uuid), subject (the sender's words) }.
    noteEmail(thread) {
      const id = M.threadId(thread && thread.id);
      if (!id) return { ok: false, error: "Not a thread." };
      return noteChange(d, (n) => n.add(Notes.emailText(thread.subject), { thread: { id, subject: typeof thread.subject === "string" ? thread.subject : "" } }));
    },
    // Send to lane SENDS (the user's ruling): the note goes to that lane as the user's message, through the composer's own send, and
    // moves to History only when the send answered ok. A refusal (lane not running, waiting on a prompt) leaves it.
    async noteSend(id, key, word) {
      if (!d.notes || !d.sendToLane) return NO_NOTES;
      if (!d.validKey(key)) return { ok: false, error: "Unknown agent." };
      const item = d.notes.item(noteId(id));
      if (!item || item.closed || item.kind !== "mine") return { ok: false, error: "That note is no longer in the list." };
      let r;
      try { r = await d.sendToLane(key, Notes.forLane(item, typeof word === "string" ? word.slice(0, 2000) : ""), Button.of("note", !item.thread /* an email's subject is the sender's words */)); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
      if (!r || r.ok !== true) return { ok: false, error: (r && r.error) || "Not sent." };
      return noteChange(d, (n) => n.sent(item.id, d.laneLabel ? d.laneLabel(key) : key));
    },
    // The user's Done on a lane's item, with an optional word back: it reaches that lane as the user's ordinary prompt (the composer's
    // own send), and the item moves to History only when that went. A refusal (lane not running, held on a prompt)
    // leaves the item.
    async noteDone(id, word) {
      if (!d.notes || !d.sendToLane) return NO_NOTES;
      const item = d.notes.item(noteId(id));
      if (!item || item.closed || item.kind !== "lane") return { ok: false, error: "That note is no longer in the list." };
      const key = d.laneKey ? d.laneKey(item.lane) : null, w = typeof word === "string" ? word.slice(0, 2000) : "";
      if (!key || !d.validKey(key)) return { ok: false, error: `${item.lane} is not one of the agents now, so Done cannot reach it.` };
      let r;
      try { r = await d.sendToLane(key, Notes.doneText(item, w), Button.of("noteDone", !!w.trim())); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
      if (!r || r.ok !== true) return { ok: false, error: (r && r.error) || "Not sent." };
      return noteChange(d, (n) => n.done(item.id, w));
    },
    // The lanes' door (notesdoor.js ← hooks/cr-note.mjs). key is the CALLER's roster key, found by the door from the
    // caller's own session, never from an argument, so a lane touches only its own items. Not an IPC channel and not a
    // phone route. 🚨 The answer is { ok, out } or { ok: false, error }: words for the lane's terminal, never one of
    // The user's notes (jot answers the new id only).
    laneNote(key, req) {
      if (!d.notes) return NO_NOTES;
      const r = req && typeof req === "object" ? req : {}, label = d.laneLabel ? d.laneLabel(key) : key;
      const text = typeof r.text === "string" ? r.text : "", id = noteId(r.id), why = typeof r.why === "string" ? r.why : undefined;
      // --when: the day the user named, read here so a day that does not read refuses the whole call (nothing half noted).
      let when;
      if (typeof r.when === "string" && r.when.trim()) {
        if (!["jot", "post", "reword"].includes(r.verb)) return { ok: false, error: "--when goes with jot, post and reword." };
        const w = d.notes.readWhen(r.when);
        if (w.error) return { ok: false, error: w.error };
        when = w.day;
      }
      const day = (i) => (i.when ? `, when ${Notes.whenLong(i.when)}` : "");
      if (r.verb === "jot") {
        const a = noteChange(d, (n) => n.add(text, { by: label, facts: r.facts, when }));
        return a.ok ? { ok: true, out: `Jotted on the user's list (${a.item.id}${day(a.item)}).` } : a;
      }
      if (!LANE_VERBS.includes(r.verb)) return { ok: false, error: "Verbs: jot, post, reword, delete, done, list." };
      const leadLabel = d.lead && d.laneLabel ? d.laneLabel(d.lead) : null;
      if (!Notes.mayPost(label, d.letters, leadLabel)) return { ok: false, error: "Only lanes" + (leadLabel ? ` and the ${leadLabel}` : "") + " leave items under From lanes. jot is open to you." };
      const open = () => `${d.notes.laneOpen(label).length} of ${Notes.LANE_MAX} open`;
      if (r.verb === "list") {
        const items = d.notes.laneOpen(label);
        return { ok: true, out: items.length ? items.map((i) => `${i.id}  ${i.text}${i.why ? `  (why: ${i.why})` : ""}${i.when ? `  (when: ${i.when})` : ""}`).join("\n") : "No open items." };
      }
      const a = r.verb === "post" ? noteChange(d, (n) => n.post(label, text, why, when))
        : r.verb === "reword" ? noteChange(d, (n) => n.reword(label, id, text, why, when))
        : r.verb === "delete" ? noteChange(d, (n) => n.laneDelete(label, id))
        : noteChange(d, (n) => n.laneDone(label, id));
      if (!a.ok) return a;
      const did = { post: "Posted", reword: "Reworded", delete: "Deleted", done: "Marked done:" }[r.verb];
      return { ok: true, out: `${did} ${a.item.id} (${open()}${r.verb === "delete" || r.verb === "done" ? "" : day(a.item)}).` };
    },
    outsideAsk: async (key) => (d.outside && typeof key === "string" ? d.outside.ask(key.slice(0, 40)) : { ok: false, error: "Outside messages are off." }),
    robotFix: async (id) => (d.robots && typeof id === "string" ? d.robots.fix(id.slice(0, 200)) : { ok: false, error: "Robots are off." }),
    robotLogs: async (id) => (d.robots && typeof id === "string" ? d.robots.reveal(id.slice(0, 200)) : { ok: false, error: "Robots are off." }),
    // Email draft cards (SPEC "Email draft cards"): one draft as the card shows it, read through the project's read-only script
    // (cached a minute; force = the user's Retry), both doors. Open in the mail app is the Mac's (its app link); the phone uses a link.
    emailDraft: async (id, force) => (d.emailDrafts ? d.emailDrafts.preview(String(id ?? ""), force === true) : { ok: false, error: "Email drafts are off." }),
    emailDraftOpen: async (id) => (d.emailDrafts ? d.emailDrafts.open(String(id ?? "")) : { ok: false, error: "Email drafts are off." }),
    // The cheap check a showing card polls (draft-preview.mts --status), at most once a minute per draft.
    emailDraftStatus: async (id, focus) => (d.emailDrafts ? d.emailDrafts.status(String(id ?? ""), focus === true) : { ok: false, error: "Email drafts are off." }),
    // The user's Send / Save as a draft (opts { hash, bodyHtml?, save }) and Discard (why): lane C's write doors, on the user's click
    // (the app window's top frame) or the user's tap (the signed-in phone). One write per draft at a time.
    emailSend: async (id, opts) => (d.emailDrafts ? d.emailDrafts.send(String(id ?? ""), opts) : { ok: false, error: "Email drafts are off." }),
    emailDiscard: async (id, why) => (d.emailDrafts ? d.emailDrafts.discard(String(id ?? ""), why) : { ok: false, error: "Email drafts are off." }),
    // Files in chat (SPEC "Files in chat"): by opaque id only (main/chatfiles.js), never a path. Info and the viewer's
    // text on both doors; Open, Show in Finder and Save a copy are the Mac's (the app window's door only).
    fileInfo: async (id) => (d.files ? d.files.info(String(id ?? "")) : FILES_OFF),
    fileText: async (id) => (d.files ? d.files.text(String(id ?? "")) : FILES_OFF),
    fileOpen: async (id) => (d.files ? d.files.open(String(id ?? "")) : FILES_OFF),
    fileReveal: async (id) => (d.files ? d.files.reveal(String(id ?? "")) : FILES_OFF),
    fileSave: async (id) => (d.files ? d.files.saveCopy(String(id ?? "")) : FILES_OFF),
    fileDownload: async (id) => (d.files ? d.files.saveToDownloads(String(id ?? "")) : FILES_OFF),
    // A thread chip's "Open in the mail app" on the Mac: the mail app on that conversation (lowercase uuid only).
    mailThreadOpen: async (id) => {
      const url = mailAppUrl(id);
      if (!url || !d.openExternal) return { ok: false, error: "Not a mail thread." };
      try { await d.openExternal(url); return { ok: true }; } catch { return { ok: false, error: `Could not open ${mailAppName() || "the mail app"}.` }; }
    },
    // Links (SPEC "Links"): Open on laptop (laptop.js: the user's laptop opens it, in its Dia profile) and its Settings setup.
    laptopStatus: async () => (d.laptop ? d.laptop.status() : { host: "", ready: false }),
    laptopSetup: async (host) => (d.laptop ? d.laptop.setup(String(host ?? "")) : NO_LAPTOP),
    laptopForget: async () => (d.laptop ? d.laptop.forget() : NO_LAPTOP),
    laptopOpen: async (url) => (d.laptop ? d.laptop.open(String(url ?? "")) : NO_LAPTOP),
    // Every link → the laptop (linkrouter.js): the user's switch, whether the laptop is here, and the default-browser swap.
    linksStatus: async () => (d.linkRouter ? d.linkRouter.status() : { on: false, here: false }),
    linksSet: async (on) => (d.linkRouter ? d.linkRouter.set(on === true) : NO_LAPTOP),
    linksDefault: async (on) => (d.linkRouter ? d.linkRouter.makeDefault(on === true) : NO_LAPTOP),
    // Browser live view (SPEC "Browser live view"): a page showing a browser asks about every 500 ms; each ask keeps
    // that viewer's screencast alive (browsers.js). viewer: a random id per page view. Frames only: never a URL, never
    // page text.
    browserFrame: async (id, viewer, size, target, since) => {
      if (!d.browsers || !validBrowserId(id) || !VIEWER_RE.test(String(viewer))) return { ok: true, state: "closed" };
      return d.browsers.frame(id, viewer, size === "large" ? "large" : "thumb", typeof target === "string" ? target : null,
        Number.isInteger(since) ? since : -1);
    },
    browserUnwatch(id, viewer) { if (d.browsers && validBrowserId(id) && VIEWER_RE.test(String(viewer))) d.browsers.unwatch(id, viewer); },
    // The user's click or key in the enlarged view, while that browser waits on the user (browsers.js input checks the rest).
    browserInput: async (id, viewer, target, ev) => {
      if (!d.browsers || !validBrowserId(id) || !VIEWER_RE.test(String(viewer)) || typeof target !== "string") return { ok: false, error: "Browser closed." };
      return d.browsers.input(id, viewer, target, ev);
    },
    // The user's Take control / Give back in the enlarged view (browsers.js control checks the lease and the entry).
    browserControl: async (id, viewer, target, on) => {
      if (!d.browsers || !validBrowserId(id) || !VIEWER_RE.test(String(viewer)) || typeof target !== "string") return { ok: false, error: "Browser closed." };
      return d.browsers.control(id, viewer, target, on === true);
    },
    // The user's Done in the enlarged view: ends the user's control, or answers the agent's Needs-you (browsers.js done checks the rest).
    browserDone: async (id, viewer, target) => {
      if (!d.browsers || !validBrowserId(id) || !VIEWER_RE.test(String(viewer)) || typeof target !== "string") return { ok: false, error: "Browser closed." };
      return d.browsers.done(id, viewer, target);
    },
    // The Claude account switch (SPEC "Account switch"). Prepare and the swap come in two doors each: the Mac's (IPC, the
    // app window only: accountPrepare, accountSwitch) and the phone's (phoneAccountPrepare; the swap needs a Face ID
    // assertion over a challenge bound to the switch's token: phoneAccountCheck, then phoneAccountSwitch). Cancel and
    // dismiss are the same on both. Its state rides in the snapshot (`account`): emails and words, never a sign-in.
    accountPrepare: async (email) => (d.account ? d.account.prepare(typeof email === "string" ? email.slice(0, 320) : "", "mac") : NO_ACCOUNT),
    accountSwitch: async (token) => (d.account ? d.account.switchNow(String(token ?? ""), null, false) : NO_ACCOUNT),
    phoneAccountPrepare: async (email) => (d.account ? d.account.prepare(typeof email === "string" ? email.slice(0, 320) : "", "phone") : NO_ACCOUNT),
    phoneAccountCheck: async (token) => (d.account ? d.account.phoneCheck(String(token ?? "")) : NO_ACCOUNT),
    phoneAccountSwitch: async (token, assertion) => (d.account ? d.account.switchNow(String(token ?? ""), assertion, true) : NO_ACCOUNT),
    accountCancel: async () => (d.account ? d.account.cancel() : NO_ACCOUNT),
    accountDismiss: async (what) => (d.account ? d.account.dismiss(["result", "armError"].includes(what) ? what : "suggest") : NO_ACCOUNT),
    // Sign an account in from the card (SPEC "Sign in from the card"), both doors, on the user's tap: start, the code the
    // sign-in page showed, cancel. The address it returns is in the snapshot; the code is typed in and never kept.
    accountSignIn: async (email) => (d.account ? d.account.signInStart(typeof email === "string" ? email.slice(0, 320) : "") : NO_ACCOUNT),
    // "Add an account": a new email, a fresh folder, the same sign-in card (kept only once it signs in and answers).
    accountAdd: async (email) => (d.account ? d.account.addStart(typeof email === "string" ? email.slice(0, 320) : "") : NO_ACCOUNT),
    accountSignInCode: async (code) => (d.account ? d.account.signInCode(typeof code === "string" ? code.slice(0, 1000) : "") : NO_ACCOUNT),
    accountSignInCancel: async () => (d.account ? d.account.signInCancel() : NO_ACCOUNT),
    // The first-open page (SPEC "First open"), the app window only: each step on the user's click. The sign-in code is
    // typed in and never kept.
    onboardInstall: async () => (d.onboard ? d.onboard.installClaude() : NO_ONBOARD),
    onboardSignIn: async () => (d.onboard ? d.onboard.signIn() : NO_ONBOARD),
    onboardSignInCode: async (code) => (d.onboard ? d.onboard.signInCode(typeof code === "string" ? code.slice(0, 1000) : "") : NO_ONBOARD),
    onboardSignInCancel: async () => (d.onboard ? d.onboard.signInCancel() : NO_ONBOARD),
    onboardHooks: async () => (d.onboard ? d.onboard.wireHooks() : NO_ONBOARD),
    onboardFolders: async () => (d.onboard ? d.onboard.askFolders() : NO_ONBOARD),
    onboardFolderSettings: async () => (d.onboard ? d.onboard.openFolderSettings() : NO_ONBOARD),
    onboardStart: async () => (d.onboard ? d.onboard.startKeeper() : NO_ONBOARD),
    onboardTrust: async () => (d.onboard ? d.onboard.trustYes() : NO_ONBOARD),
    // The page's first question and its "This Mac only runs agents" form (SPEC "First open" › The question): the
    // answer, a fresh look at the Mac, which tmux session, and the one Set Up click with what the form holds.
    onboardChoose: async (mode) => (d.onboard ? d.onboard.choose(mode === "full" || mode === "device" ? mode : null) : NO_ONBOARD),
    onboardDeviceCheck: async () => (d.onboard ? d.onboard.deviceCheck() : NO_ONBOARD),
    onboardDeviceSession: async (name) => (d.onboard ? d.onboard.deviceSession(typeof name === "string" ? name.slice(0, 64) : "") : NO_ONBOARD),
    onboardDeviceSetUp: async (form) => {
      if (!d.onboard) return NO_ONBOARD;
      const f = form && typeof form === "object" ? form : {};
      const word = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
      return d.onboard.deviceSetUp({ name: word(f.name, 80), restarter: f.restarter === true,
        picks: (Array.isArray(f.picks) ? f.picks : []).slice(0, 200).map((p) => ({ id: word(p && p.id, 40), key: word(p && p.key, 40) })) });
    },
    // The Start card (SPEC "Start button"), the app window only, each the user's click: start an offline agent in its
    // folder; Yes to Claude Code's trust question for that folder.
    agentStart: async (key) => (d.agentStart && d.validKey(key) ? d.agentStart.start(key) : NO_START),
    agentTrust: async (key) => (d.agentStart && d.validKey(key) ? d.agentStart.trust(key) : NO_START),
    // Shared dev servers (SPEC "Dev servers"), the app window only, each the user's click. Start/Stop push the rail's
    // phases as they go. Open: the laptop when the link router finds it here (it opens this Mac's address, never its
    // own localhost; refused → here), else this Mac's localhost.
    devStart: async (id) => devCall(id, (ds) => { const p = ds.start(id); d.schedulePush && setTimeout(d.schedulePush, 50); return p; }),
    devStop: async (id) => devCall(id, (ds) => { const p = ds.stop(id, { wait: true }); d.schedulePush && setTimeout(d.schedulePush, 50); return p; }),
    devOpen: async (id) => devCall(id, async (ds) => {
      const row = ds.view().find((r) => r.id === id);
      if (!row || !row.running) return { ok: false, line: "It isn't running." };
      const host = d.devLaptopHere && d.devLaptopHere() && d.devRemoteHost ? d.devRemoteHost() : "";
      if (host && d.laptop) {
        const r = await d.laptop.open(`http://${host}:${row.port}`).catch(() => null);
        if (r && r.ok) return { ok: true };
      }
      await d.openExternal(`http://localhost:${row.port}`);
      return { ok: true };
    }),
    // Per lane while the lanes are asked (the user's click or tap): the note again to that lane only, or stop waiting for it.
    accountAskAgain: async (key) => (d.account ? (d.validKey(key) ? d.account.askAgain(key) : { ok: false, error: "Unknown lane." }) : NO_ACCOUNT),
    accountSkip: async (key, on) => (d.account ? (d.validKey(key) ? d.account.skip(key, on !== false) : { ok: false, error: "Unknown lane." }) : NO_ACCOUNT),
    // Switch when the flush ends: the Mac's arm is its click; the phone's is a Face ID assertion over an arm token.
    accountArmFlush: async (email) => (d.account ? d.account.arm(typeof email === "string" ? email.slice(0, 320) : "") : NO_ACCOUNT),
    phoneAccountArmCheck: async (email) => (d.account ? d.account.phoneArmCheck(typeof email === "string" ? email.slice(0, 320) : "") : NO_ACCOUNT),
    phoneAccountArm: async (token, assertion) => (d.account ? d.account.armPhone(String(token ?? ""), assertion) : NO_ACCOUNT),
    accountDisarm: async () => (d.account ? d.account.disarm() : NO_ACCOUNT),
    // The desktop's focused pane (the app window's door only: the phone has its own, phoneFocus).
    focus(key) { d.setFocus(d.validKey(key) ? key : null); },
    // The phone's open chat while its page is visible (null: left the chat or hidden), re-sent as a heartbeat; main
    // forgets it after PHONE_FOCUS_MS without one. Never touches the desktop's focus.
    phoneScrollNote() { /* the phone server writes the lines to phone-chat.log */ },
    phoneFocus(key) { if (d.setPhoneFocus) d.setPhoneFocus(d.validKey(key) ? key : null); },
    // Any click: the user is at the desk (or on the user's phone), so the flush-delayed clock starts over (waitclock.js).
    activity() { d.onActivity(); },
    // The phone page's presence report (lib/presence.js): visible, ms since the user's last touch, key or send there
    // (null: none known). → the in-app notes held for it (alerts not pushed while the user had the phone in hand).
    phonePresence(visible, ago) { return { notes: d.onPresence ? d.onPresence(visible === true, Number.isFinite(ago) && ago >= 0 ? ago : null) : [] }; },
    markRead(key) {
      if (!d.validKey(key) || !d.records[key]) return;
      const next = markReadRecord(d.records[key]);
      if (next !== d.records[key]) { d.records[key] = next; d.store.set("agents", d.records); d.schedulePush(); }
    },
    // The user's "Mark as unread" (lib/state.js markUnread): stays until the user next opens the lane.
    markUnread(key) {
      if (!d.validKey(key) || !d.records[key]) return;
      const next = markUnreadRecord(d.records[key]);
      if (next !== d.records[key]) { d.records[key] = next; d.store.set("agents", d.records); d.schedulePush(); }
    },
    // The user's "Snooze 1 h" (lib/state.js snooze): read now, unread again in an hour (main's pollStatus wakes it).
    snooze(key) {
      if (!d.validKey(key) || !d.records[key] || !canSnooze(d.records[key], !!(d.store.get("muted") || {})[key])) return;
      d.records[key] = snoozeRecord(d.records[key]); d.store.set("agents", d.records); d.schedulePush();
    },
    // Settings › Agents (the Mac's window only; SPEC "Settings menu" › Agents): a name, the order and the sidebar's two
    // headings are the settings file's (config roster, groupNames), saved there key by key; the file's watch applies
    // them in place. d.configEdit(key, fn) → { ok } | { ok: false, error } (main: config.js editKey).
    agentRename(key, name) {
      const n = Settings.agentName(name);
      if (!d.configEdit || !d.validKey(key) || !n) return { ok: false, error: AG_NAME };
      return agSaved(d.configEdit("roster", (rows) => Agents.renameRow(rows, key, n)));
    },
    agentsOrder(keys) {
      if (!d.configEdit || !Array.isArray(keys) || !keys.every((k) => typeof k === "string" && d.validKey(k))) return { ok: false, error: AG_GONE };
      return agSaved(d.configEdit("roster", (rows) => Agents.reorderRows(rows, keys)));
    },
    groupRename(which, name) {
      const n = Settings.groupName(name);
      if (!d.configEdit || (which !== "agents" && which !== "desk") || !n) return { ok: false, error: AG_NAME };
      return agSaved(d.configEdit("groupNames", (g) => ({ ...(g && typeof g === "object" && !Array.isArray(g) ? g : {}), [which]: n })));
    },
    setMuted(key, muted) {
      if (!d.validKey(key)) return;
      d.store.set("muted", { ...d.store.get("muted"), [key]: !!muted });
      d.schedulePush();
    },
    setSetting(name, value) {
      if (!Object.prototype.hasOwnProperty.call(d.settings, name)) return;
      const allowed = d.settings[name];
      if (allowed && !allowed.includes(value)) return;
      if (name === "railWidth" && !Sizes.validRail(value)) return;   // CRSizes (lib/sizes.js)
      if (name === "notesWidth" && !Sizes.validSide(value)) return;
      if (name === "zoom" && !Sizes.validZoom(value)) return;
      if ((name === "quietFrom" || name === "quietTo") && !require("../lib/alerts").validClock(value)) return; // "HH:MM"
      if (name === "paneWeights") { if (!Sizes.validWeights(value, d.validKey)) return; value = { ...value }; }
      if (name === "sideSplit" && !(Number.isFinite(value) && value >= 0.2 && value <= 0.8)) return;   // CRShots.SPLIT_MIN / SPLIT_MAX
      if (name === "remoteControlAgents") { // { agent key: "on" | "off" } (SPEC "Remote Control")
        if (!value || typeof value !== "object" || Array.isArray(value) || !Object.keys(value).every((k) => d.validKey(k) && (value[k] === "on" || value[k] === "off"))) return;
        value = { ...value };
      }
      if (name === "rowShare" && !Sizes.validRowShare(value)) return; // the grid's top row (CRSizes.ROW)
      if (name === "layout") { // up to eight chats, `top` of them in the top row (CRSizes.validLayout)
        if (!Sizes.validLayout(value, d.validKey)) return;
        value = { panes: value.panes.slice(), focused: value.focused, ...(Number.isInteger(value.top) ? { top: value.top } : {}) };
      }
      d.store.set("settings", { ...d.store.get("settings"), [name]: value });
      d.afterSetting(name, value);
    },
  };
}

// The app window's door. Handlers look the function up at call time, so both doors always run the same one.
// fromApp(event): the desk calls (the address carries the token) answer the app window's top frame only; registered
// without it they refuse.
function registerStateIpc(ipc, api, { fromApp, clipboard } = {}) {
  ipc.handle("cr:snapshot", () => api.snapshot());
  ipc.handle("cr:commands", (_e, key) => api.commands(key));
  ipc.handle("cr:transcript-items", (_e, key) => api.transcriptItems(key));
  ipc.handle("cr:transcript-page", (_e, key, before, count) => api.transcriptPage(key, before, count));
  ipc.handle("cr:older-history", (e, key) => (app(e) ? api.olderHistory(key) : NOT_APP));
  ipc.handle("cr:search-chats", (_e, query) => api.searchChats(query));
  ipc.handle("cr:daily-recap", () => api.dailyRecap());
  ipc.handle("cr:robots", () => api.robots());
  ipc.handle("cr:robot-fix", (_e, id) => api.robotFix(id));
  ipc.handle("cr:outside-ask", (_e, key) => api.outsideAsk(key));
  const app = (e) => !!(fromApp && fromApp(e));
  ipc.handle("cr:aquarium-fed", () => api.aquariumFed());
  ipc.handle("cr:aquarium-eat", (_e, counts) => api.aquariumEat(counts));
  ipc.handle("cr:aquarium-fed-import", (e, old) => (app(e) ? api.aquariumFedImport(old) : NOT_APP));
  // The user's notes are private: over IPC the app window's top frame only (the signed-in phone reaches the same functions
  // through phone/routes.js; the mail sidebar's door never reads them).
  ipc.handle("cr:notes", (e) => (app(e) ? api.notes() : NOT_APP));
  ipc.handle("cr:note-add", (e, text) => (app(e) ? api.noteAdd(text) : NOT_APP));
  ipc.handle("cr:note-edit", (e, id, text) => (app(e) ? api.noteEdit(id, text) : NOT_APP));
  ipc.handle("cr:note-tick", (e, id) => (app(e) ? api.noteTick(id) : NOT_APP));
  ipc.handle("cr:note-delete", (e, id) => (app(e) ? api.noteDelete(id) : NOT_APP));
  ipc.handle("cr:note-put-back", (e, id) => (app(e) ? api.notePutBack(id) : NOT_APP));
  ipc.handle("cr:note-remove", (e, id) => (app(e) ? api.noteRemove(id) : NOT_APP));
  ipc.handle("cr:note-when", (e, id, day) => (app(e) ? api.noteWhen(id, day) : NOT_APP));
  ipc.handle("cr:note-for", (e, id, key) => (app(e) ? api.noteFor(id, key) : NOT_APP));
  ipc.handle("cr:note-send", (e, id, key, word) => (app(e) ? api.noteSend(id, key, word) : NOT_APP));
  ipc.handle("cr:note-done", (e, id, word) => (app(e) ? api.noteDone(id, word) : NOT_APP));
  ipc.handle("cr:robot-logs", (e, id) => (app(e) ? api.robotLogs(id) : NOT_APP));
  ipc.handle("cr:email-draft", (e, id, force) => (app(e) ? api.emailDraft(id, force) : NOT_APP));
  ipc.handle("cr:email-draft-status", (e, id, focus) => (app(e) ? api.emailDraftStatus(id, focus) : NOT_APP));
  ipc.handle("cr:email-draft-open", (e, id) => (app(e) ? api.emailDraftOpen(id) : NOT_APP));
  ipc.handle("cr:email-send", (e, id, opts) => (app(e) ? api.emailSend(id, opts) : NOT_APP));
  ipc.handle("cr:email-discard", (e, id, why) => (app(e) ? api.emailDiscard(id, why) : NOT_APP));
  ipc.handle("cr:file-info", (e, id) => (app(e) ? api.fileInfo(id) : NOT_APP));
  ipc.handle("cr:file-text", (e, id) => (app(e) ? api.fileText(id) : NOT_APP));
  ipc.handle("cr:file-open", (e, id) => (app(e) ? api.fileOpen(id) : NOT_APP));
  ipc.handle("cr:file-reveal", (e, id) => (app(e) ? api.fileReveal(id) : NOT_APP));
  ipc.handle("cr:file-save", (e, id) => (app(e) ? api.fileSave(id) : NOT_APP));
  ipc.handle("cr:file-download", (e, id) => (app(e) ? api.fileDownload(id) : NOT_APP));
  // Page comments (SPEC "Files in chat" › Comments on a page): the picture of the spot he clicked, cut from the app
  // window itself (what he saw, the pin drawn) → { ok, png } (bytes). The rect is CSS px of the window, bounded here.
  ipc.handle("cr:page-note-shot", async (e, rect) => {
    if (!app(e)) return NOT_APP;
    const n = (v, hi) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.min(hi, Math.max(0, v))) : 0);
    const r = rect && typeof rect === "object" ? { x: n(rect.x, 20000), y: n(rect.y, 20000), width: n(rect.width, 1200), height: n(rect.height, 1200) } : null;
    if (!r || r.width < 8 || r.height < 8) return { ok: false, error: "No picture." };
    try { const img = await e.sender.capturePage(r); return img.isEmpty() ? { ok: false, error: "No picture." } : { ok: true, png: img.toPNG() }; } catch { return { ok: false, error: "No picture." }; }
  });
  ipc.handle("cr:mail-thread-open", (e, id) => (app(e) ? api.mailThreadOpen(id) : NOT_APP));
  // The live view's frames go to the app window's top frame only.
  ipc.handle("cr:browser-frame", (e, id, viewer, size, target, since) => (app(e) ? api.browserFrame(id, viewer, size, target, since) : NOT_APP));
  ipc.on("cr:browser-unwatch", (e, id, viewer) => { if (app(e)) api.browserUnwatch(id, viewer); });
  // {kind:"paste"} is the Mac's ⌘V: main reads its own clipboard here (the phone pastes into its Type here box instead).
  ipc.handle("cr:browser-input", async (e, id, viewer, target, ev) => {
    if (!app(e)) return NOT_APP;
    if (ev && ev.kind === "paste") {
      const p = await require("../lib/browsers").pasteFrom(clipboard);
      if (p.error) return { ok: false, error: p.error };
      ev = p.ev;
    }
    return api.browserInput(id, viewer, target, ev);
  });
  ipc.handle("cr:browser-control", (e, id, viewer, target, on) => (app(e) ? api.browserControl(id, viewer, target, on) : NOT_APP));
  ipc.handle("cr:browser-done", (e, id, viewer, target) => (app(e) ? api.browserDone(id, viewer, target) : NOT_APP));
  ipc.handle("cr:account-prepare", (e, email) => (app(e) ? api.accountPrepare(email) : NOT_APP));
  ipc.handle("cr:account-switch", (e, token) => (app(e) ? api.accountSwitch(token) : NOT_APP));
  ipc.handle("cr:account-cancel", () => api.accountCancel());
  ipc.handle("cr:account-dismiss", (_e, what) => api.accountDismiss(what));
  ipc.handle("cr:account-signin", (_e, email) => api.accountSignIn(email));
  ipc.handle("cr:account-add", (_e, email) => api.accountAdd(email));
  ipc.handle("cr:account-signin-code", (_e, code) => api.accountSignInCode(code));
  ipc.handle("cr:account-signin-cancel", () => api.accountSignInCancel());
  ipc.handle("cr:onboard-install", (e) => (app(e) ? api.onboardInstall() : NOT_APP));
  ipc.handle("cr:onboard-signin", (e) => (app(e) ? api.onboardSignIn() : NOT_APP));
  ipc.handle("cr:onboard-signin-code", (e, code) => (app(e) ? api.onboardSignInCode(code) : NOT_APP));
  ipc.handle("cr:onboard-signin-cancel", (e) => (app(e) ? api.onboardSignInCancel() : NOT_APP));
  ipc.handle("cr:onboard-hooks", (e) => (app(e) ? api.onboardHooks() : NOT_APP));
  ipc.handle("cr:onboard-folders", (e) => (app(e) ? api.onboardFolders() : NOT_APP));
  ipc.handle("cr:onboard-folder-settings", (e) => (app(e) ? api.onboardFolderSettings() : NOT_APP));
  ipc.handle("cr:onboard-start", (e) => (app(e) ? api.onboardStart() : NOT_APP));
  ipc.handle("cr:onboard-trust", (e) => (app(e) ? api.onboardTrust() : NOT_APP));
  ipc.handle("cr:onboard-choose", (e, mode) => (app(e) ? api.onboardChoose(mode) : NOT_APP));
  ipc.handle("cr:onboard-device-check", (e) => (app(e) ? api.onboardDeviceCheck() : NOT_APP));
  ipc.handle("cr:onboard-device-session", (e, name) => (app(e) ? api.onboardDeviceSession(name) : NOT_APP));
  ipc.handle("cr:onboard-device-setup", (e, form) => (app(e) ? api.onboardDeviceSetUp(form) : NOT_APP));
  ipc.handle("cr:agent-start", (e, key) => (app(e) ? api.agentStart(key) : NOT_APP));
  ipc.handle("cr:agent-trust", (e, key) => (app(e) ? api.agentTrust(key) : NOT_APP));
  ipc.handle("cr:dev-start", (e, id) => (app(e) ? api.devStart(id) : NOT_APP));
  ipc.handle("cr:dev-stop", (e, id) => (app(e) ? api.devStop(id) : NOT_APP));
  ipc.handle("cr:dev-open", (e, id) => (app(e) ? api.devOpen(id) : NOT_APP));
  ipc.handle("cr:account-ask", (e, key) => (app(e) ? api.accountAskAgain(key) : NOT_APP));
  ipc.handle("cr:account-skip", (e, key, on) => (app(e) ? api.accountSkip(key, on) : NOT_APP));
  ipc.handle("cr:account-arm", (e, email) => (app(e) ? api.accountArmFlush(email) : NOT_APP));
  ipc.handle("cr:account-disarm", () => api.accountDisarm());
  ipc.handle("cr:laptop-status", (e) => (app(e) ? api.laptopStatus() : NOT_APP));
  ipc.handle("cr:laptop-setup", (e, host) => (app(e) ? api.laptopSetup(host) : NOT_APP));
  ipc.handle("cr:laptop-forget", (e) => (app(e) ? api.laptopForget() : NOT_APP));
  ipc.handle("cr:laptop-open", (e, url) => (app(e) ? api.laptopOpen(url) : NOT_APP));
  ipc.handle("cr:links-status", (e) => (app(e) ? api.linksStatus() : NOT_APP));
  ipc.handle("cr:links-set", (e, on) => (app(e) ? api.linksSet(on) : NOT_APP));
  ipc.handle("cr:links-default", (e, on) => (app(e) ? api.linksDefault(on) : NOT_APP));
  ipc.handle("cr:desk-status", (e) => (app(e) ? api.deskStatus() : NOT_APP));
  ipc.handle("cr:desk-set-link", (e, text) => (app(e) ? api.deskSetLink(text) : NOT_APP));
  ipc.handle("cr:desk-clear", (e) => (app(e) ? api.deskClear() : NOT_APP));
  ipc.handle("cr:inbox-rule-status", (e) => (app(e) ? api.inboxRuleStatus() : NOT_APP));
  ipc.handle("cr:inbox-rule-set", (e, action, text) => (app(e) ? api.inboxRuleSet(action, text) : NOT_APP));
  ipc.handle("cr:inbox-rule-clear", (e, action) => (app(e) ? api.inboxRuleClear(action) : NOT_APP));
  ipc.handle("cr:mail-sidebar", (e) => (app(e) ? api.mailSidebar() : NOT_APP));
  ipc.handle("cr:mail-sidebar-rotate", (e) => (app(e) ? api.mailSidebarRotate() : NOT_APP));
  for (const [ch, fn] of [["cr:inbox-desk", "inboxDesk"], ["cr:inbox-batch", "inboxBatch"], ["cr:inbox-peek", "inboxPeek"], ["cr:inbox-next", "inboxNext"],
    ["cr:inbox-drafts", "inboxDrafts"], ["cr:inbox-list", "inboxList"], ["cr:inbox-say", "inboxSay"], ["cr:inbox-answer", "inboxAnswer"], ["cr:inbox-act", "inboxAct"],
    ["cr:inbox-steps", "inboxSteps"], ["cr:inbox-model", "inboxModel"], ["cr:inbox-clear", "inboxClear"], ["cr:inbox-stop", "inboxStop"], ["cr:inbox-upload", "inboxUpload"]]) {
    ipc.handle(ch, (e, ...args) => (app(e) ? api[fn](...args) : NOT_APP));
  }
  ipc.handle("cr:sidebar-chat", (e, id) => (app(e) ? api.sidebarChat(id) : NOT_APP));
  ipc.handle("cr:selfcheck-details", (e) => (app(e) ? api.selfCheckDetails() : NOT_APP));
  ipc.handle("cr:selfcheck-view", () => api.selfCheckView());
  ipc.handle("cr:whats-new", () => api.whatsNew());
  ipc.handle("cr:selfcheck-run", (e) => (app(e) ? api.selfCheckRun() : NOT_APP));
  ipc.handle("cr:selfcheck-keeper", (e, id) => (app(e) ? api.selfCheckKeeper(id) : NOT_APP));
  ipc.handle("cr:selfcheck-reviewed", (e, id) => (app(e) ? api.selfCheckReviewed(id) : NOT_APP));
  ipc.handle("cr:claude-act", (e, act) => (app(e) ? api.claudeAct(act) : NOT_APP));
  ipc.handle("cr:claude-updates", (e) => (app(e) ? api.claudeUpdatesGet() : NOT_APP));
  ipc.handle("cr:claude-updates-set", (e, pick) => (app(e) ? api.claudeUpdatesSet(pick) : NOT_APP));
  ipc.on("cr:selfcheck-dismiss", (_e, runId) => api.selfCheckDismiss(runId));
  ipc.on("cr:focus", (_e, key) => api.focus(key));
  ipc.on("cr:activity", () => api.activity());
  ipc.on("cr:mark-read", (_e, key) => api.markRead(key));
  ipc.on("cr:mark-unread", (_e, key) => api.markUnread(key));
  ipc.on("cr:snooze", (_e, key) => api.snooze(key));
  ipc.handle("cr:agent-rename", (e, key, name) => (app(e) ? api.agentRename(key, name) : NOT_APP)); // the Mac's window only: never the phone
  ipc.handle("cr:agents-order", (e, keys) => (app(e) ? api.agentsOrder(keys) : NOT_APP));
  ipc.handle("cr:group-rename", (e, which, name) => (app(e) ? api.groupRename(which, name) : NOT_APP));
  ipc.on("cr:mute", (_e, key, muted) => api.setMuted(key, muted));
  ipc.on("cr:setting", (_e, name, value) => api.setSetting(name, value));
}

module.exports = { createStateApi, registerStateIpc };
