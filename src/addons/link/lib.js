"use strict";
// Linked Switchboards, the pure half (SPEC "Linked Switchboards"): the pairing code, a peer's shape, the reads and
// the five writes a linked Mac may make (the user's message, the user's answer to a card, the user's tap on Update, the user's Run, the user's read mark),
// the message box's four calls (its commands, an attachment, Mode, Model: BOX below), and the words. No file, no network, no clock of its own.
// 🚨 A pair key is a secret: 32 random bytes, base64url. Nothing here logs one or puts one in a view.

const crypto = require("crypto");
const net = require("net");
const State = require("../../lib/state.js");
const { MODEL_PICKS } = require("../../lib/ui.js");
const B = require("../../lib/broadcast.js");

const PROTO = 4;                     // the link's protocol number, in every answer (2: a linked Mac's message is taken; 3: its card answer too; 4: its Run)
const CODE_LEN = 6;                  // digits
const PAIR_MS = 2 * 60 * 1000;       // the pairing window
const MAX_BAD_CODES = 5;             // the 5th wrong code closes the window
const BEAT_MS = 10 * 1000;           // the event stream's beat
const OFFLINE_MS = 30 * 1000;        // no beat this long: that Mac is offline
const MAX_PEERS = 8;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;                         // 32 bytes, base64url
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} .'-]{0,39}$/u;      // config macName's rule
const HOST_RE = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/; // a bare host name
// Look-only: the three reads a linked Mac may make (phone/routes.js names; the same functions the phone reaches).
const LOOK = ["snapshot", "transcriptItems", "transcriptPage"];
// The one write: the user's message to an agent, typed on a linked Mac (ruled 2026-12-11). An agent's key and the
// words, never a third value (no button tag, no option). A file goes first, by `attach` (BOX below), and the message
// then names it by the path this Mac saved it under, as this Mac's own composer writes a file into a message.
const SEND = ["send"];
const SEND_MAX_BYTES = 100 * 1000;   // one message, as UTF-8
const SEND_BODY_MAX = 256 << 10;     // its request, as JSON
// [key, text] exactly, or null: a key of 1-80 characters, words that are not blank and fit.
function sendArgs(list) {
  if (!Array.isArray(list) || list.length !== 2) return null;
  const [key, text] = list;
  if (typeof key !== "string" || !key || key.length > 80 || typeof text !== "string" || !text.trim()) return null;
  return text.length <= SEND_MAX_BYTES && Buffer.byteLength(text, "utf8") <= SEND_MAX_BYTES ? [key, text] : null;
}
// What a log may say of a message: its size and its hash, never a word of it.
const sendMark = (text) => `${Buffer.byteLength(String(text), "utf8")} bytes, sha256 ${crypto.createHash("sha256").update(String(text), "utf8").digest("hex")}`;

// The second write: the user's answer to a permission or question card, clicked on a linked Mac (ruled 2026-12-11).
// Exactly [key, fp, answer]: the agent's key, the card's fingerprint as that Mac's snapshot gave it (so that Mac's
// own screen check still refuses a card that changed), and ONE of the four things a card's click sends.
const ANSWER = ["answer"];
const ANSWER_BODY_MAX = 64 << 10;
const ANSWER_OTHER_MAX = 500;        // a typed answer (lib/askfreeze.js OTHER_MAX)
const small = (n) => Number.isInteger(n) && n >= 0 && n < 100;
// → { option: n } | { menu: i } | { dismiss: true } | { answers: [{ pick: [j…] } | { other: "words" }] }, made new
// (nothing else of what was sent goes on), or null.
function answerOf(a) {
  if (!a || typeof a !== "object" || Array.isArray(a)) return null;
  const keys = Object.keys(a);
  if (keys.length !== 1) return null;
  if (keys[0] === "option") return small(a.option) ? { option: a.option } : null;
  if (keys[0] === "menu") return small(a.menu) ? { menu: a.menu } : null;
  if (keys[0] === "dismiss") return a.dismiss === true ? { dismiss: true } : null;
  if (keys[0] !== "answers" || !Array.isArray(a.answers) || !a.answers.length || a.answers.length > 8) return null;
  const out = [];
  for (const x of a.answers) {
    if (!x || typeof x !== "object" || Array.isArray(x) || Object.keys(x).length !== 1) return null;
    if (typeof x.other === "string" && x.other.trim() && x.other.length <= ANSWER_OTHER_MAX && !/[\x00-\x08\x0e-\x1f\x7f-\x9f]/.test(x.other)) out.push({ other: x.other });
    else if (Array.isArray(x.pick) && x.pick.length <= 20 && x.pick.every(small)) out.push({ pick: [...x.pick] });
    else return null;
  }
  return { answers: out };
}
function answerArgs(list) {
  if (!Array.isArray(list) || list.length !== 3) return null;
  const [key, fp] = list, answer = answerOf(list[2]);
  if (typeof key !== "string" || !key || key.length > 80 || typeof fp !== "string" || !fp || fp.length > 200 || !answer) return null;
  return [key, fp, answer];
}
// What a log may say of an answer: which button, never a word (a typed answer is counted, not quoted).
function answerMark(a) {
  if (Number.isInteger(a.option)) return `option ${a.option}`;
  if (Number.isInteger(a.menu)) return `choice ${a.menu}`;
  if (a.dismiss === true) return "dismissed";
  return `${a.answers.length} ${a.answers.length === 1 ? "answer" : "answers"} (${a.answers.map((x) => (typeof x.other === "string" ? "typed" : x.pick.join("+") || "none")).join(", ")})`;
}

// The third write: the user's tap on a linked Mac makes this one get its newest release and start again as it (ruled
// 2026-12-12). Exactly no arguments: nothing in the request names a version, a file or an address, so this Mac
// installs only what ITS OWN feed lists, checked as its own Update checks it (main/release.js).
const UPDATE = ["update"];
const UPDATE_STATUS = "updateStatus"; // its read: where this Mac's own update stands
const UPDATE_BODY_MAX = 1 << 10;
const updateArgs = (list) => (Array.isArray(list) && list.length === 0 ? [] : null);
const UPDATE_STATES = ["none", "available", "working", "ready", "restarting", "failed"];
const VERSION_RE = /^[0-9][0-9A-Za-z.+-]{0,30}$/;
const versionOf = (v) => (typeof v === "string" && VERSION_RE.test(v) ? v : "");
// A Mac's update status, made new from what it (or its main) said: { release, version, state, to, error }, or null.
function statusOf(s) {
  if (!s || typeof s !== "object" || Array.isArray(s)) return null;
  return { release: s.release === true, version: versionOf(s.version), state: UPDATE_STATES.includes(s.state) ? s.state : "none",
    to: versionOf(s.to), error: typeof s.error === "string" ? s.error.replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, 200) : "" };
}
// What that Mac answers the tap with: { ok: true, state: "current" | "getting" | "restarting", version } or its refusal.
const UPDATE_ANSWERS = ["current", "getting", "restarting"];

// A read for the phone's alerts (SPEC "One phone, every Mac directly" › "Each Mac sends its own alerts"): a linked Mac
// of the same tailnet asks this Mac, the phone's home, for its alert (VAPID) pair, so its own alerts reach the phone's
// one subscription. No arguments. Answered only with direct mode and alerts on here. 🚨 The answer is a secret.
const ALERT_KEY = "alertKey";
const alertPairOf = (v) => (v && typeof v === "object" && typeof v.publicKey === "string" && /^[A-Za-z0-9_-]{40,200}$/.test(v.publicKey)
  && typeof v.privateKey === "string" && /^[A-Za-z0-9_-]{20,200}$/.test(v.privateKey) ? { publicKey: v.publicKey, privateKey: v.privateKey } : null);
const alertKeyOff = (mac) => `Alerts aren't on for the phone at ${mac}.`;
const notRelease = (mac) => `${mac} isn't updated from a release. Update it there.`;
const updateOffline = (mac) => `Not updated: ${mac} is offline.`;
const updateUnsure = (mac) => `${mac} stopped answering, so the update may not have started.`;
const updateNotFrom = (mac) => `${mac} didn't take it: this Mac reached it from an address it doesn't know. Try again.`;
const updateOld = (mac) => `${mac} runs an older Switchboard. Update it at that Mac once.`;

// The fourth write: the user's Run of a command block in a linked agent's chat (ruled 2026-12-12). The command runs
// on the Mac that owns the agent, through that Mac's own run engine, in two calls as its own Run takes: a prepare
// that stores the command and answers what will run, and a start that carries only the one-time token. The rest is
// what the phone may do with a run: list, read output, Stop, Reply. Never Open in Terminal, never a clipboard.
// Each call's arguments, exactly: anything else is refused.
const RUN_MAX = 100000;              // one command, or a batch joined (main/run-actions.js MAX_COMMAND)
const RUN_STEPS = 20;                // Run all's most (lib/runcard.js MAX_STEPS)
const RUN_BODY_MAX = 512 << 10;      // a prepare's request, as JSON
const RUN_REPLY_MAX = 200;
const short = (v, max) => typeof v === "string" && v.length > 0 && v.length <= max;
const commandOk = (t) => (short(t, RUN_MAX) && !!t.trim())
  || (Array.isArray(t) && t.length >= 2 && t.length <= RUN_STEPS && t.every((c) => short(c, RUN_MAX) && !!c.trim()) && t.join("\n").length <= RUN_MAX);
const RUN = {
  runPrepare: (l) => (l.length === 2 && short(l[0], 80) && commandOk(l[1]) ? [l[0], Array.isArray(l[1]) ? [...l[1]] : l[1]] : null),
  runStart: (l) => (l.length === 1 && short(l[0], 80) ? [l[0]] : null),
  runCancel: (l) => (l.length === 1 && short(l[0], 80) ? [l[0]] : null),
  runs: (l) => (l.length === 1 && short(l[0], 80) ? [l[0]] : null),
  runOutput: (l) => (l.length === 1 && short(l[0], 40) ? [l[0]] : null),
  runStop: (l) => (l.length === 1 && short(l[0], 40) ? [l[0]] : null),
  runReply: (l) => ((l.length === 2 || (l.length === 3 && l[2] === true)) && short(l[0], 40) && short(l[1], RUN_REPLY_MAX) ? [...l] : null),
};
// [..] exactly as that call takes it, or null (an unknown call, or arguments it does not take).
const runArgs = (name, list) => (Object.prototype.hasOwnProperty.call(RUN, name) && Array.isArray(list) ? RUN[name](list) : null);
const isRun = (name) => Object.prototype.hasOwnProperty.call(RUN, name);
const runOffline = (mac) => `Nothing ran: ${mac} is offline.`;
const runUpdate = (mac) => `Nothing ran: update Switchboard on ${mac} first.`;
// The start went out and no answer came back: it may be running there.
const runUnsure = (mac) => `${mac} stopped answering, so the command may have started. Check its chat before running it again.`;
const runNoTouch = (mac) => `This Mac has no Touch ID to confirm with. Run it at ${mac}, or from your phone.`;

// The fifth write: the user's read mark on a linked agent's row (their report 2026-12-13): opening its chat reads it,
// and the row's menu marks it unread or snoozes it, as on the Mac that owns it. Exactly [key, what]. Nothing else of
// a row's menu crosses but its mute (below): no Restart, no Stop. 🚨 No protocol bump for it (a bump would stop messages to a Mac
// not yet updated): a Mac from before this call answers its usual 403 and the mark is dropped there.
const MARK = ["mark"];
// "mute" and "unmute" (ruled 2026-12-15: a muted row says so on every list, and can be changed from a linked Mac) ride
// the same call, so they came without a protocol bump too: a Mac from before them answers 400 and nothing changes there.
const MARKS = ["read", "unread", "snooze", "mute", "unmute"];
const isMute = (what) => what === "mute" || what === "unmute";
const MARK_BODY_MAX = 1 << 10;
function markArgs(list) {
  if (!Array.isArray(list) || list.length !== 2) return null;
  const [key, what] = list;
  return typeof key === "string" && key && key.length <= 80 && MARKS.includes(what) ? [key, what] : null;
}

// The message box's four calls (ruled 2026-12-13: a linked agent's chat has the whole box: the + menu, attachments,
// the slash menu, Mode and Model). Each call's arguments, exactly; anything else is refused.
//   commands [key]           a read: that agent's slash commands, names and descriptions only.
//   attach [name, base64]    a file's bytes, saved by the owning Mac's own uploads (its folder, its safe name, its
//                            50 MB cap). 🚨 Nothing in the request names a folder or a path.
//   setMode [key, mode]      one of the two modes the composer's button flips between.
//   setModel [key, alias]    one of the composer's model picks. 🚨 The owning Mac restarts that agent once it is idle:
//                            the one restart a linked Mac can cause.
//   compact [key], clear [key]  the context ring's two buttons (ruled 2026-12-16 3:21 PM CST): the owning Mac runs its
//                            own (its checks, its notes message, its wait for the sign-off). Nothing else goes with them.
// 🚨 No protocol bump for them (as MARK): a Mac from before these answers its usual 403, and the box says to update it.
const BOX_MODES = ["auto", "acceptEdits"];
const ATTACH_MAX = 50 << 20;         // one file's bytes (main/uploads.js MAX_BLOB)
const ATTACH_B64_MAX = Math.ceil(ATTACH_MAX / 3) * 4;
const ATTACH_BODY_MAX = 72 << 20;    // its request, as JSON (main/phone/routes.js MAX_BLOB_JSON)
const BOX_BODY_MAX = 1 << 10;
const MAIL_BODY_MAX = 5 << 20;       // a send's request with the user's edit, as JSON (main/phone/routes.js emailSend)
const MAIL_EDIT_MAX = 2 << 20;       // that edit
const MAIL_READ_MAX = 8 << 20;       // a draft's body as read, its signature's pictures inline
const mailId = (v) => typeof v === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
const b64Ok = (t) => typeof t === "string" && t.length > 0 && t.length <= ATTACH_B64_MAX && t.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(t);
const BOX = {
  commands: (l) => (l.length === 1 && short(l[0], 80) ? [l[0]] : null),
  attach: (l) => (l.length === 2 && short(l[0], 200) && !/[\x00-\x1f\x7f]/.test(l[0]) && b64Ok(l[1]) ? [l[0], l[1]] : null),
  setMode: (l) => (l.length === 2 && short(l[0], 80) && BOX_MODES.includes(l[1]) ? [l[0], l[1]] : null),
  setModel: (l) => (l.length === 2 && short(l[0], 80) && MODEL_PICKS.some((m) => m.alias === l[1]) ? [l[0], l[1]] : null),
  compact: (l) => (l.length === 1 && short(l[0], 80) ? [l[0]] : null),
  clear: (l) => (l.length === 1 && short(l[0], 80) ? [l[0]] : null),
  // The email draft cards' calls (ruled 2026-12-31 8:16 AM CST: Send, Edit and Discard work on a card in a linked chat).
  //   emailDraft [id, force], emailDraftStatus [id, focus]   the card's two reads.
  //   emailSend [id, { hash, bodyHtml, save }]               the user's Send, or Save as a draft with their edit.
  //   emailDiscard [id, why]                                 the user's Discard.
  // The owning Mac runs its own: its hold, its hash check and its clean of an edit all apply. Made new here.
  emailDraft: (l) => (l.length === 2 && mailId(l[0]) && typeof l[1] === "boolean" ? [l[0], l[1]] : null),
  emailDraftStatus: (l) => (l.length === 2 && mailId(l[0]) && typeof l[1] === "boolean" ? [l[0], l[1]] : null),
  emailSend: (l) => {
    const o = l[1];
    if (l.length !== 2 || !mailId(l[0]) || !o || typeof o !== "object" || Array.isArray(o) || Object.keys(o).some((k) => !["hash", "bodyHtml", "save"].includes(k))) return null;
    if (!short(o.hash, 200) || !/^[^\s\x00-\x1f\x7f-][^\s\x00-\x1f\x7f]*$/.test(o.hash) || typeof o.save !== "boolean") return null;
    if (o.bodyHtml !== null && !(typeof o.bodyHtml === "string" && o.bodyHtml.length <= MAIL_EDIT_MAX)) return null;
    return [l[0], { hash: o.hash, bodyHtml: o.bodyHtml, save: o.save }];
  },
  emailDiscard: (l) => (l.length === 2 && mailId(l[0]) && typeof l[1] === "string" && l[1].length <= 4000 ? [l[0], l[1]] : null),
};
// A file an agent showed in one of the owning Mac's chats (SPEC "Files over the link"), by the id its chat read carried:
//   fileInfo [id]    its name, size, short folder and time; fileBytes [id] the bytes themselves (door.js takeFile).
// 🚨 Exactly an id. Nothing here names a path, and the owning Mac checks the file again before each answer.
const fileId = (l) => (l.length === 1 && typeof l[0] === "string" && /^[0-9a-f]{32}$/.test(l[0]) ? [l[0]] : null);
BOX.fileInfo = fileId;
BOX.fileBytes = fileId;
const FILE_MAX = 200 << 20;          // one file (lib/chatfiles.js MAX_BYTES)
const isFile = (name) => name === "fileInfo" || name === "fileBytes";
const FILE_NO = ["blocked", "outside", "missing", "notfile", "toobig", "changed", "expired"];
const fileNo = (r) => ({ ok: false, reason: r && FILE_NO.includes(r.reason) ? r.reason : "failed" });
// An info answer, made new on both Macs: { ok, id, name, size, where, mtime } or { ok: false, reason }. The name is one
// a folder can hold and nothing more: it becomes a file's name on the Mac that asked.
function fileInfoOf(r, id) {
  if (!r || typeof r !== "object" || r.ok !== true) return fileNo(r);
  const n = r.name;
  if (typeof n !== "string" || !n || n === "." || n === ".." || /[\/\x00-\x1f\x7f]/.test(n) || Buffer.byteLength(n, "utf8") > 255) return fileNo(null);
  if (r.id !== id || !Number.isSafeInteger(r.size) || r.size < 0 || r.size > FILE_MAX) return fileNo(null);
  return { ok: true, id, name: n, size: r.size, where: typeof r.where === "string" ? r.where.replace(/[\x00-\x1f\x7f]+/g, " ").slice(0, 300) : "", mtime: Number.isFinite(r.mtime) ? r.mtime : 0 };
}
const fileCut = (mac) => `${mac} stopped answering, so the file didn't open. Try again.`;
const isMail = (name) => name === "emailDraft" || name === "emailDraftStatus" || isMailWrite(name);
const isMailWrite = (name) => name === "emailSend" || name === "emailDiscard";
// What a log calls a write: never a word of the email.
const mailWord = (name, args) => (name === "emailDiscard" ? "email discard" : args[1].save ? "email save" : "email send");
// A read's answer, made new on both Macs: { ok, id, state, draft?, hash?, replacedBy?, at } or { ok: false, error }.
function mailReadOf(r) {
  if (!r || typeof r !== "object" || r.ok !== true || typeof r.state !== "string" || !/^[a-z_]{1,20}$/.test(r.state)) return { ok: false, error: said(r) };
  const list = (v) => (Array.isArray(v) ? v : []).filter((x) => typeof x === "string").slice(0, 200).map((x) => x.slice(0, 500));
  const d = r.draft && typeof r.draft === "object" && !Array.isArray(r.draft) ? r.draft : null;
  if (d && (typeof d.bodyHtml !== "string" || d.bodyHtml.length > MAIL_READ_MAX || (typeof d.aboveSignatureHtml === "string" && d.aboveSignatureHtml.length > MAIL_READ_MAX))) return { ok: false, error: "That draft can't be shown over the link." };
  return { ok: true, ...(mailId(r.id) ? { id: r.id } : {}), state: r.state,
    draft: d ? { subject: typeof d.subject === "string" ? d.subject.slice(0, 2000) : "", to: list(d.to), cc: list(d.cc), bodyHtml: d.bodyHtml,
      aboveSignatureHtml: typeof d.aboveSignatureHtml === "string" ? d.aboveSignatureHtml : null, attachments: list(d.attachments),
      draftedBy: typeof d.draftedBy === "string" ? d.draftedBy.slice(0, 200) : "", openUrl: typeof d.openUrl === "string" && /^https:\/\/[^\s"'<>]{1,2000}$/.test(d.openUrl) ? d.openUrl : null } : null,
    hash: short(r.hash, 200) ? r.hash : null, replacedBy: mailId(r.replacedBy) ? r.replacedBy : null, at: Number.isFinite(r.at) ? r.at : null };
}
// A write's answer, made new: { ok: true, newDraftId?, warning? } or { ok: false, error, unclear? }. `unclear`: it may
// have gone through, so the card holds its buttons.
function mailWriteOf(r) {
  if (!r || typeof r !== "object" || typeof r.ok !== "boolean") return { ok: false, unclear: true, error: "No clear answer. Check the draft before trying again: it may have gone through." };
  if (!r.ok) return { ok: false, error: said(r), ...(r.unclear === true ? { unclear: true } : {}) };
  return { ok: true, ...(mailId(r.newDraftId) ? { newDraftId: r.newDraftId } : {}), ...(typeof r.warning === "string" && r.warning ? { warning: r.warning.slice(0, 300) } : {}) };
}
const said = (r) => (r && typeof r.error === "string" && r.error ? r.error.slice(0, 500) : "no answer.");
const mailUnsure = (mac) => `${mac} stopped answering. Check the draft before trying again: it may have gone through.`;
const isRing = (name) => name === "compact" || name === "clear";
const isBox = (name) => Object.prototype.hasOwnProperty.call(BOX, name);
const boxArgs = (name, list) => (isBox(name) && Array.isArray(list) ? BOX[name](list) : null);
// A Mac's command list, made new: at most 500 rows of { name, description, kind }, each a cut string.
const COMMANDS_MAX = 500;
function commandsOf(list) {
  const cut = (v, n) => (typeof v === "string" ? v.replace(/[\x00-\x1f\x7f]+/g, " ").slice(0, n) : "");
  const out = [];
  for (const c of Array.isArray(list) ? list : []) {
    if (out.length >= COMMANDS_MAX) break;
    if (c && typeof c === "object" && typeof c.name === "string" && c.name && c.name.length <= 100 && !/[\s\x00-\x1f\x7f]/.test(c.name)) out.push({ name: c.name, description: cut(c.description, 300), kind: cut(c.kind, 20) });
  }
  return out;
}
// What a log may say of a file: its size and its hash, never its name or a byte.
const attachMark = (bytes) => `${bytes.length} bytes, sha256 ${crypto.createHash("sha256").update(bytes).digest("hex")}`;
const boxOffline = (mac) => `${mac} is offline.`;
const boxUpdate = (mac) => `Update Switchboard on ${mac} first.`;
const boxUnsure = (mac) => `${mac} stopped answering, so this may not have changed. Check its chat.`;
const attachUnsure = (mac) => `${mac} stopped answering, so the file wasn't added. Try again.`;
const attachNotHere = (mac) => `Only a file added in this box can go to ${mac}.`;
const attachTooBig = (mac) => `Too large to send to ${mac}: 50 MB at most.`;

const newKey = () => crypto.randomBytes(32).toString("base64url");
function newCode() {
  let c = "";
  for (let i = 0; i < CODE_LEN; i++) c += String(crypto.randomInt(10));
  return c;
}
const normCode = (s) => String(s ?? "").replace(/[\s-]/g, "");
// Constant time over equal lengths; a wrong length still does one compare.
function same(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length ? crypto.timingSafeEqual(x, y) : (crypto.timingSafeEqual(y, y), false);
}

const validName = (v) => typeof v === "string" && NAME_RE.test(v.trim());
const validHost = (v) => typeof v === "string" && HOST_RE.test(v);
const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// The names a Mac went by before its name now (`was`): valid ones, each once, never its name now, the newest first.
const WAS_MAX = 4;
function wasOf(list, name) {
  const out = [];
  for (const n of Array.isArray(list) ? list : []) if (validName(n) && !sameName(n, name) && !out.some((o) => sameName(o, n)) && out.length < WAS_MAX) out.push(n.trim());
  return out;
}
// One saved peer, or null: { name, host, key, was? (the names it went by before, when any) }.
function parsePeer(p) {
  if (!p || typeof p !== "object" || !validName(p.name) || !validHost(p.host) || typeof p.key !== "string" || !KEY_RE.test(p.key)) return null;
  const was = wasOf(p.was, p.name);
  return { name: p.name.trim(), host: p.host, key: p.key, ...(was.length ? { was } : {}) };
}
// The saved peer a name means: the one called that now, else the one that went by it before (so an address, an open
// chat or a note that still says the old name keeps reaching the same Mac). → the peer or null.
const peerNamed = (peers, name) => peers.find((p) => sameName(p.name, name)) || peers.find((p) => (p.was || []).some((n) => sameName(n, name))) || null;
// A linked Mac said its own name (door.js: the first event of its stream). → the row to save in place of `peer`
// (its new name, the old one kept in `was`), or null: the same name, no usable name, this Mac's own name, or the
// name of another linked Mac (the first one called that keeps it; nothing is renamed into a collision).
function renameOf(peer, said, me, peers) {
  if (!validName(said)) return null;
  const name = said.trim();
  if (name === peer.name || sameName(name, me.name) || peers.some((p) => p.key !== peer.key && sameName(p.name, name))) return null;
  const was = wasOf([peer.name, ...(peer.was || [])], name);
  return { name, host: peer.host, key: peer.key, ...(was.length ? { was } : {}) };
}
// The saved list: valid peers, one per name and per host (the first wins), at most MAX_PEERS.
function parsePeers(v) {
  const out = [];
  for (const raw of Array.isArray(v) ? v : []) {
    const p = parsePeer(raw);
    if (p && !out.some((o) => sameName(o.name, p.name) || o.host === p.host) && out.length < MAX_PEERS) out.push(p);
  }
  return out;
}

// May a Mac called `name` at `host` pair with this one? → "" (yes) or the refusal's words.
// The same host pairing again replaces its old row, so its own old name is no collision.
function pairRefusal({ name, host }, me, peers) {
  if (!validName(name) || !validHost(host)) return "That Mac sent a name or address Switchboard can't use.";
  if (host === me.host) return "A Mac can't be linked to itself.";
  if (sameName(name, me.name)) return `Both Macs are named ${me.name}. Rename one in Settings, then link again.`;
  const others = peers.filter((p) => p.host !== host);
  if (others.some((p) => sameName(p.name, name))) return `A linked Mac is already named ${name.trim()}. Rename one, then link again.`;
  if (others.length >= MAX_PEERS) return "This Mac is linked to as many Macs as it can be.";
  return "";
}

// The peer whose key this Authorization header carries, or null. Every peer is compared (no early exit on a match).
function peerOf(header, peers) {
  const m = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(String(header || ""));
  let hit = null;
  for (const p of peers) if (same(m ? m[1] : "", p.key) && !hit) hit = p;
  return hit;
}

// The calling device's tailnet address, as `tailscale serve` states it: the one X-Forwarded-For value, or "" when it
// is missing, repeated or no address. Measured 2026-12-11: serve overwrites a forged value with the caller's own
// address, always one. Nothing else says where a request came from (the socket is always 127.0.0.1; X-Real-Ip is
// passed through as sent, so it is never read).
function callerOf(headers) {
  const v = headers && headers["x-forwarded-for"];
  return typeof v === "string" && net.isIP(v) !== 0 ? v : "";
}

const notOverLink = (mac) => `${mac} takes only messages, attachments, card answers, runs, mode or model picks, email drafts, compact and clear over the link.`;
const answerOffline = (mac) => `Not answered: ${mac} is offline.`;
const answerUpdate = (mac) => `Not answered: update Switchboard on ${mac} first.`;
const answerUnsure = (mac) => `${mac} stopped answering, so this may not have gone through. Check its chat before answering again.`;
const sendOffline = (mac) => `Not sent: ${mac} is offline. Your message is still here.`;
const sendUpdate = (mac) => `Not sent: update Switchboard on ${mac} first.`;
// The request went out and no answer came back: it may have been typed there.
const sendUnsure = (mac) => `${mac} stopped answering, so this may not have been sent. Check its chat before sending again.`;
const updateLine = (mac) => `Update Switchboard on ${mac}`;

// A snapshot's three parts a row is drawn from, each checked: roster [{ key, name, letter? }], agents { key: record },
// muted { key: bool }; and its `fish` ({ key: creature id }, the aquarium's table: a row's creature). Anything else in a
// linked Mac's snapshot is never used.
function partsOf(snapshot) {
  const s = snapshot && typeof snapshot === "object" ? snapshot : {};
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const roster = (Array.isArray(s.roster) ? s.roster : []).filter((a) => a && typeof a.key === "string" && a.key && typeof a.name === "string");
  return { roster, agents: obj(s.agents), muted: obj(s.muted), groups: obj(s.groups), fish: obj(s.fish), workflows: Array.isArray(s.workflows) ? s.workflows : [], modelSwitch: s.modelSwitch === true,
    flush: obj(s.flush), lead: typeof s.lead === "string" ? s.lead : "", robots: Array.isArray(obj(s.robots).shown) ? s.robots.shown : [],
    browsers: Array.isArray(s.browsers) ? s.browsers : [], switches: Array.isArray(obj(s.account).switches) ? s.account.switches : [],
    bcMarks: obj(obj(s.bcMarks).marks) };
}

// How many of a Mac's agents wait on the user (the picker's quiet count), from its snapshot: the rows whose look is
// "needs" (lib/state.js look, the row's own rule), so a muted agent that needs the user still counts.
function quietCount(snapshot) {
  const { roster, agents, muted } = partsOf(snapshot);
  return roster.filter((a) => agents[a.key] && State.look(agents[a.key], !!muted[a.key]) === "needs").length;
}

// A linked agent's key on this Mac: "<its key>@<its Mac>" (the address form, SPEC "Agent lookup"), so two Macs' keys
// never collide. A Mac's name holds no "@" (NAME_RE), so the last "@" always splits it.
const FISH_ID = /^[a-z]{1,24}$/;
// A linked Mac's run strips (its workflows add-on's lib.js stripOf, already words): each field checked and cut, at most 8,
// so that Mac's open runs show atop its agents here. Read only there and here: a strip is not a button.
const STRIP_SEGS = /^[bcdst]{0,64}$/;
const STRIP_TIME = /^(<1m|\d{1,2}m|\d{1,2}h( \d{1,2}m)?|\d{1,4}d( \d{1,2}h)?)$/; // lib/ui.js runAgo's words, nothing else
function stripsOf(list) {
  const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
  const time = (v) => (typeof v === "string" && STRIP_TIME.test(v) ? v : "");
  return (Array.isArray(list) ? list : []).filter((w) => w && typeof w === "object" && !Array.isArray(w)).slice(0, 8).map((w) => ({
    name: str(w.name, 120), pos: str(w.pos, 40), line: str(w.line, 200), needs: w.needs === true, stale: w.stale === true, what: str(w.what, 200), lead: str(w.lead, 64),
    stepFor: time(w.stepFor), total: time(w.total), wait: time(w.wait),
    helpers: (Array.isArray(w.helpers) ? w.helpers : []).filter((h) => typeof h === "string").slice(0, 12).map((h) => h.slice(0, 80)),
    segs: typeof w.segs === "string" && STRIP_SEGS.test(w.segs) ? w.segs : "" })).filter((w) => w.name);
}
// A linked Mac's running flush (its flush add-on's snapshot part), checked and cut: the strip atop its agents (the one
// layout of every run strip; a plain strip here, the Flush screen stays each Mac's own) and the lanes in it (the
// aquarium's school). Null unless one is running: the done moment is for a window that watched it run.
const FLUSH_SEGS = 8;
function flushOf(f, keys) {
  if (!f || f.phase !== "running" || !Number.isFinite(f.n) || !Number.isInteger(f.step) || f.step < 0 || f.step > FLUSH_SEGS) return null;
  const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : ""), time = (v) => (typeof v === "string" && STRIP_TIME.test(v) ? v : "");
  const lanes = f.lanes && typeof f.lanes === "object" && !Array.isArray(f.lanes) ? f.lanes : {};
  return { n: f.n, step: f.step,
    strip: { name: str(f.title, 120) || "Flush " + f.n, pos: `Step ${Math.min(f.step, FLUSH_SEGS - 1) + 1} of ${FLUSH_SEGS}`, line: [str(f.label, 120), str(f.count, 60)].filter(Boolean).join(" · "),
      needs: false, stale: false, what: "", lead: "", stepFor: time(f.stepFor), total: time(f.total), wait: "", helpers: [], segs: Array.from({ length: FLUSH_SEGS }, (_, i) => (i < f.step ? "d" : i === f.step ? "c" : "t")).join("") },
    keys: Object.keys(lanes).filter((key) => keys.has(key) && lanes[key] && lanes[key].group === "flush") };
}
// A linked Mac's robots running or needing a look (its robots add-on's `shown`): a name, a health this page draws and
// a line each, at most 40. Never an id: a row here opens nothing.
const BOT_HEALTH = new Set(["failed", "notloaded", "stale", "running", "tested", "waiting"]);
function botsOf(list) {
  return (Array.isArray(list) ? list : []).filter((b) => b && typeof b === "object" && typeof b.name === "string" && b.name && BOT_HEALTH.has(b.health)).slice(0, 40)
    .map((b) => ({ name: b.name.slice(0, 120), health: b.health, line: typeof b.line === "string" ? b.line.slice(0, 200) : "" }));
}
// A linked Mac's browsers held for its agents (its snapshot's `browsers`), by chat: a name each, at most 8 a chat. Never
// an id, a host or a tab, and every one marked `noview`: a browser on another Mac is named here, never watched.
const BROWSERS_A_CHAT = 8;
function browsersOf(list, keys) {
  const out = new Map(), str = (v) => (typeof v === "string" ? v.slice(0, 80) : "");
  for (const b of Array.isArray(list) ? list : []) {
    if (!b || typeof b !== "object" || Array.isArray(b) || typeof b.chat !== "string" || !keys.has(b.chat) || !(str(b.name) || str(b.login))) continue;
    const l = out.get(b.chat) || out.set(b.chat, []).get(b.chat);
    if (l.length < BROWSERS_A_CHAT) l.push({ name: str(b.name), login: str(b.login), noview: true });
  }
  return out;
}
// When a linked Mac's Claude account switched (its snapshot's `account.switches`): a time and the short name each chat's
// note line says, the newest 20. Never the whole address, nor anything else of its account.
const SWITCHES_KEPT = 20;
function switchesOf(list) {
  return (Array.isArray(list) ? list : []).filter((e) => e && typeof e === "object" && Number.isFinite(e.at) && e.at > 0).slice(-SWITCHES_KEPT)
    .map((e) => ({ at: e.at, toShort: typeof e.toShort === "string" ? e.toShort.slice(0, 80) : "" }));
}
// A Mac's Broadcast row marks (ruled 2026-12-15: what a linked view could not see is carried, display only). They are
// not in a Mac's own snapshot (its window asks main for its broadcasts): its door adds `bcMarks` to the snapshot it
// answers a linked Mac with (door.js), so a Mac from before this sends none and its rows carry no mark: no new call,
// no protocol bump. Only the mark crosses: never the pill, a reply's words, or a way to send or dismiss a Broadcast.
// bcastMarks, on the Mac that owns the rows: from its own broadcasts (main/actions.js broadcasts(), newest first),
// the marks its own sidebar shows now (the newest one's, while its pill lives and was not dismissed, less each "need"
// whose thread the user opened) and how long they have left. → { marks: { key: "clear" | "need" }, left: ms } | null
const BMARKS = new Set(["clear", "need"]);
const BMARKS_MAX = 200;
function bcastMarks(list, now) {
  const b = Array.isArray(list) ? list[0] : null;
  if (!b || typeof b !== "object" || !b.rollup || !Array.isArray(b.keys) || b.dismissed || !B.pillLive(b, now)) return null;
  const seen = new Set(Array.isArray(b.seen) ? b.seen : []), marks = {};
  for (const [key, m] of Object.entries(B.rowMarks(b))) if (!(m === "need" && seen.has(key))) marks[key] = m;
  if (!Object.keys(marks).length) return null;
  const s = B.pillSummary(b), life = s.total > 0 && s.replied >= s.total && s.need === 0 ? B.PILL_CLEAR_MS : B.PILL_MS;
  return { marks, left: Math.max(0, life - (now - (Number(b.at) || 0))) };
}
// On the Mac looking: a linked Mac's marks, each checked: only a row of its roster, only the two marks, at most 200.
function marksOf(marks, keys) {
  const out = {};
  for (const [key, m] of Object.entries(marks && typeof marks === "object" && !Array.isArray(marks) ? marks : {}).slice(0, BMARKS_MAX)) if (keys.has(key) && BMARKS.has(m)) out[key] = m;
  return out;
}
// How long a linked Mac's marks have left, as it said (never longer than a pill lives), or null with none: nothing
// tells the looking Mac when a pill ages out there, so it drops them itself (client.js).
function marksLeft(snapshot) {
  const m = snapshot && typeof snapshot === "object" ? snapshot.bcMarks : null;
  return m && typeof m === "object" && !Array.isArray(m) && Number.isFinite(m.left) && m.left >= 0 ? Math.min(m.left, B.PILL_MS) : null;
}
const linkedKey = (key, mac) => `${key}@${mac}`;
function splitKey(k) {
  const i = typeof k === "string" ? k.lastIndexOf("@") : -1;
  if (i < 1) return null;
  const mac = k.slice(i + 1);
  return validName(mac) ? { key: k.slice(0, i), mac } : null;
}

// What this Mac draws of a linked Mac: its rows only, every key carrying the Mac. → { mac, roster, agents, muted,
// groups, modelSwitch? (true: that Mac can carry a model pick out, so the box's Model is a menu) }. A record's own pointers at other agents there (waitingOn) are re-keyed too; nothing else of
// the other Mac's snapshot (settings, usage, notes, its own linked Macs; of its account only when it switched) crosses into this Mac's page.
function viewOf(snapshot, mac) {
  const { roster, agents, muted, groups, fish, workflows, modelSwitch, flush, lead, robots, browsers, switches, bcMarks } = partsOf(snapshot);
  const keys = new Set(roster.map((a) => a.key)), k = (key) => linkedKey(key, mac);
  const own = (o, key) => Object.prototype.hasOwnProperty.call(o, key);
  const rekey = (o) => Object.fromEntries(Object.entries(o).map(([key, v]) => [keys.has(key) ? k(key) : key, v]));
  const out = { mac, roster: roster.map((a) => ({ key: k(a.key), name: a.name, ...(typeof a.letter === "string" ? { letter: a.letter } : {}), ...(a.desk === true ? { desk: true } : {}) })),
    agents: {}, muted: {}, groups: { ...(typeof groups.agents === "string" ? { agents: groups.agents } : {}), ...(typeof groups.desk === "string" ? { desk: groups.desk } : {}) }, ...(modelSwitch ? { modelSwitch: true } : {}) };
  for (const a of roster) {
    const r = agents[a.key];
    if (!r || typeof r !== "object") continue;
    out.agents[k(a.key)] = { ...r, ...(r.waitingOn && typeof r.waitingOn === "object" && !Array.isArray(r.waitingOn) ? { waitingOn: rekey(r.waitingOn) } : {}) };
    if (muted[a.key]) out.muted[k(a.key)] = true;
  }
  // Each row's creature there (a short id; the aquarium checks it is one it draws). Only when that Mac sent any.
  const theirs = {};
  for (const a of roster) if (own(fish, a.key) && typeof fish[a.key] === "string" && FISH_ID.test(fish[a.key])) theirs[k(a.key)] = fish[a.key];
  if (Object.keys(theirs).length) out.fish = theirs;
  // Its running flush: the strip leads its run strips; its lanes and its number (carrying the Mac, so it is never
  // taken for this Mac's own flush) are the aquarium's. Its lead agent: the school's leader. Its robots: plain rows.
  const fl = flushOf(flush, keys);
  const strips = [...(fl ? [fl.strip] : []), ...stripsOf(workflows)];
  if (strips.length) out.workflows = strips;
  if (fl) out.flush = { n: `${fl.n}@${mac}`, phase: "running", step: fl.step, keys: fl.keys.map(k) };
  if (lead && keys.has(lead)) out.lead = k(lead);
  const bots = botsOf(robots);
  if (bots.length) out.robots = bots;
  // Its agents' browsers, for each row's activity pill; its account switches, for the note lines in its chats.
  const bw = browsersOf(browsers, keys), sw = switchesOf(switches);
  if (bw.size) out.browsers = Object.fromEntries([...bw].map(([chat, l]) => [k(chat), l]));
  if (sw.length) out.switches = sw;
  // Its Broadcast marks, for each row (a mint check or a "reply" chip, as its own sidebar shows them).
  const bm = marksOf(bcMarks, keys);
  if (Object.keys(bm).length) out.bcMarks = Object.fromEntries(Object.entries(bm).map(([key, m]) => [k(key), m]));
  return out;
}

// What makes a linked Mac read this one again: its rows' state, never this Mac's own view of other Macs (else two
// linked Macs would wake each other for ever).
const stateSig = (snapshot) => { const p = partsOf(snapshot); return crypto.createHash("sha256").update(JSON.stringify([p.roster, p.agents, p.muted, ...(p.modelSwitch ? [true] : []), ...(Object.keys(p.fish).length ? [p.fish] : []), ...(p.workflows.length ? [stripsOf(p.workflows)] : []),
  ...(() => { const f = flushOf(p.flush, new Set(p.roster.map((a) => a.key))), b = botsOf(p.robots); return f || p.lead || b.length ? [{ f, lead: p.lead, b }] : []; })(),
  ...(() => { const bw = [...browsersOf(p.browsers, new Set(p.roster.map((a) => a.key)))], sw = switchesOf(p.switches); return bw.length || sw.length ? [{ bw, sw }] : []; })(),
  ...(() => { const bm = marksOf(p.bcMarks, new Set(p.roster.map((a) => a.key))); return Object.keys(bm).length ? [{ bm }] : []; })()])).digest("base64"); };

// One peer's row for the picker, never its key. c: the client's state for it.
function peerRow(peer, c, now, offlineMs = OFFLINE_MS) {
  const seen = c && Number.isFinite(c.seenAt) ? c.seenAt : null;
  const online = seen !== null && now - seen < offlineMs && !c.gone;
  const st = c && c.upd && typeof c.upd === "object" ? c.upd : null;
  return { name: peer.name, ...(peer.was && peer.was.length ? { was: peer.was } : {}), host: peer.host, online, lastSeen: seen, quiet: online ? c.quiet || 0 : 0,
    update: !!(c && Number.isFinite(c.proto) && c.proto !== PROTO), gone: !!(c && c.gone),
    // That Mac's Switchboard version, and where its own update stands (only for a copy installed from a release).
    version: st ? st.version : "", upd: st && st.release ? { state: st.state, to: st.to, error: st.error } : null };
}

module.exports = { PROTO, CODE_LEN, PAIR_MS, MAX_BAD_CODES, BEAT_MS, OFFLINE_MS, MAX_PEERS, KEY_RE, LOOK, SEND, SEND_MAX_BYTES, SEND_BODY_MAX, sendArgs, sendMark, sendOffline, sendUpdate, sendUnsure,
  ANSWER, ANSWER_BODY_MAX, answerArgs, answerMark, answerOffline, answerUpdate, answerUnsure,
  MARK, MARKS, MARK_BODY_MAX, markArgs, isMute, BOX_MODES, ATTACH_MAX, ATTACH_BODY_MAX, BOX_BODY_MAX, MAIL_BODY_MAX, isFile, fileInfoOf, fileNo, fileCut, FILE_MAX, isMail, isMailWrite, mailWord, mailReadOf, mailWriteOf, mailUnsure, isBox, boxArgs, commandsOf, attachMark, boxOffline, boxUpdate, boxUnsure, attachUnsure, attachNotHere, attachTooBig, RUN_MAX, RUN_BODY_MAX, runArgs, isRun, runOffline, runUpdate, runUnsure, runNoTouch,
  ALERT_KEY, alertPairOf, alertKeyOff, UPDATE, UPDATE_STATUS, UPDATE_BODY_MAX, UPDATE_STATES, UPDATE_ANSWERS, updateArgs, statusOf, versionOf, notRelease, updateOffline, updateUnsure, updateOld, updateNotFrom, newKey, newCode, normCode, same,
  isRing, validName, validHost, sameName, parsePeer, parsePeers, peerNamed, renameOf, pairRefusal, peerOf, callerOf, notOverLink, updateLine, partsOf, quietCount, linkedKey, splitKey, flushOf, botsOf, browsersOf, switchesOf, bcastMarks, marksOf, marksLeft, viewOf, stateSig, peerRow };
