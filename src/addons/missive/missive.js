"use strict";
const { crHome } = require("../../lib/home"); // the app's home folder (lib/home.js)
// His own Missive sidebar, main's side (SPEC "Missive and Switchboard as one place", item 6): the key in his personal
// integration's address, and what the sidebar page asks of main: lane C's desk chat and a thread's chat (read through
// main, so the desk token never reaches the page), the lanes on a thread, and his two writes to C's chat route.
// 🚨 The key is a secret, like the desk token (desk.js DESK_STORE "file"): a plain file only his account can read
// (0600, written atomically, read with O_NOFOLLOW, refused when not his or readable by others). Never logged, never in
// an error message, the snapshot or a phone route. It goes out only to the app window's Settings (the address to paste
// into Missive), and it is accepted only on /missive/ (phone-missive.js), never on /phone/ or any other API.
// 🚨 No Mac powers: no Run, lanes, browsers, switch or restart. The writes are lane C's own (a message to the desk or a
// thread's agent, an ask's tap), the same ones C's sidebar made with the token the old frame carried, and ONE of Control
// Room's own: "Note this email" adds a note to his list (add-only; his notes are never read here).

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const M = require("./lib-sidebar");
const R = require("./lib-replies");
const CF = require("../../lib/chatfiles");
const S = require("../../lib/shots");

const DIR = path.join(crHome(os.homedir()));
const KEY_FILE = "missive-sidebar.key";
const REPLIES_FILE = "missive-replies.json";
const NOT_PRIVATE = "The Missive sidebar key file isn't private to your account, so it wasn't used. Make a new key in Settings › Missive.";

// deps: { dir (default ~/.control-room), log(line) }
function createMissiveKey({ dir = DIR, log = (m) => console.error("missive: " + m) } = {}) {
  const file = path.join(dir, KEY_FILE);
  let cache = null;
  let refused = false;

  function write(key) {
    const tmp = path.join(dir, `.${KEY_FILE}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`);
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(tmp, key, { mode: 0o600, flag: "wx" });
      fs.chmodSync(tmp, 0o600);
      fs.renameSync(tmp, file);
      return true;
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch { /* not there */ }
      log(`could not save the sidebar key (${(e && e.code) || "error"})`);
      return false;
    }
  }
  // → the key, null (no file or not a key), or false (refused: not private)
  function readFile() {
    let fd;
    try { fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)); } catch (e) {
      if (e && e.code === "ENOENT") return null;
      log(`could not read the sidebar key (${(e && e.code) || "error"})`);
      return false;
    }
    try {
      const st = fs.fstatSync(fd);
      const mine = typeof process.getuid !== "function" || st.uid === process.getuid();
      if (!st.isFile() || !mine || (st.mode & 0o077)) { log("the sidebar key file can be read by other accounts; not used"); return false; }
      const k = fs.readFileSync(fd, "utf8").trim();
      return M.KEY_RE.test(k) ? k : null;
    } catch (e) {
      log(`could not read the sidebar key (${(e && e.code) || "error"})`);
      return false;
    } finally { try { fs.closeSync(fd); } catch { /* closed */ } }
  }
  // The key, made once when there is none. null when the file is refused or cannot be written.
  function key() {
    if (cache) return cache;
    if (refused) return null;
    const k = readFile();
    if (k) { cache = k; return k; }
    if (k === false) { refused = true; return null; }
    const n = M.newKey();
    if (!write(n)) return null;
    cache = n;
    return n;
  }
  // A new key: the old address stops working at once.
  function rotate() {
    const n = M.newKey();
    if (!write(n)) return { ok: false, error: "Could not save a new key." };
    cache = n;
    refused = false;
    return { ok: true };
  }
  // Only for /missive/ (phone-missive.js): constant time.
  function check(given) { const k = key(); return !!k && M.keyMatches(given, k); }
  return { key, rotate, check, file };
}

// "Replied" (lib-replies.js): the threads he wrote to from the sidebar, kept across restarts in a small 0600 file
// (thread ids, a hash of his words, a time; never the words). Written atomically; a bad file is read as empty.
// deps: { dir, now(), log(line) }
function createMissiveReplies({ dir = DIR, now = () => Date.now(), log = (m) => console.error("missive: " + m) } = {}) {
  const file = path.join(dir, REPLIES_FILE);
  let list = null;
  function load() {
    if (list) return list;
    try { list = R.clean(JSON.parse(fs.readFileSync(file, "utf8")), now()); } catch { list = []; }
    return list;
  }
  function save(next) {
    list = next;
    const tmp = path.join(dir, `.${REPLIES_FILE}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`);
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(tmp, JSON.stringify(next), { mode: 0o600, flag: "wx" });
      fs.renameSync(tmp, file);
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch { /* not there */ }
      log(`could not save the replied threads (${(e && e.code) || "error"})`);
    }
  }
  return {
    file,
    list: () => R.clean(load(), now()),
    track: (id, text) => save(R.track(load(), id, text, now())),
    drop: (id) => { const l = load(); if (l.some((e) => e.id === id)) save(l.filter((e) => e.id !== id)); },
  };
}

// The address to paste into Missive (Settings, the app window only), and a new key. origin: https://<config phoneHost>;
// "" → no address (the phone server that serves the sidebar is off).
const NO_HOST = "The phone address is not set up (phoneHost in ~/.control-room/config.json).";
function createMissiveSettings({ keys, origin }) {
  const status = () => { if (!origin) return { ok: false, error: NO_HOST }; const k = keys.key(); return k ? { ok: true, url: M.sidebarUrl(origin, k) } : { ok: false, error: NOT_PRIVATE }; };
  return { status, rotate: () => { const r = keys.rotate(); return r.ok ? status() : r; } };
}

// What the sidebar page asks of main (phone-missive.js, after the key and origin checks).
// deps: { keys, origin (the page's own origin: a write must come from it), inbox (inboxapi.js), chat (sidechat.js),
//   agents [{ key, letter, name }], itemsOf(key), skin() (his Switchboard theme id), steps (missivesteps.js: the agents'
//   thinking and tool calls from their local transcripts, read only), replies (createMissiveReplies, or null: off) }
//   files (main/chatfiles.js, or null: off): files an agent's reply shows him, by id. /missive/ serves only ids it handed
//   out in a desk or chat answer, and the bytes only with a ticket (HMAC of the id under a key made at each launch).
//   noteEmail({ id, subject }) (state-api.js, or null: off): "Note this email" adds one note to his list.
//   page ({ files, styles, scripts }, or null): a partner add-on's half of the /missive/ page (desk missive-page.js).
const SHOTS_MAX = 8; // the Mac + menu's own count (picker.js PLUS_SHOTS)
// A tap or key in the sidebar page (POST /missive/api/here) counts as him looking this long (ruled 2026-12-02 4:00 PM
// CST): main's nobodyLooking then lets lane C's polled reads go out, as the phone page's own input does (lib/presence.js).
const HERE_MS = 5 * 60 * 1000;
function createMissiveSidebar({ keys, origin, inbox, chat, agents, itemsOf, steps = null, replies = null, files = null, noteEmail = null, skin = () => null, page = null, shots = null, prompts = null, now = () => Date.now() }) {
  const secret = crypto.randomBytes(32);
  const issued = new Set(); // ids this door handed out (oldest first; at most 2000)
  const note = (r) => {
    if (r && r.ok && Array.isArray(r.messages)) for (const m of r.messages) {
      const fl = m && typeof m.body === "string" && m.body.includes("[cr-file:") ? CF.parseTail(m.body) : null;
      for (const id of fl ? fl.files : []) { issued.delete(id); issued.add(id); }
      for (const f of m && Array.isArray(m.files) ? m.files : []) if (f && CF.validId(f.id)) { issued.delete(f.id); issued.add(f.id); } // his own attachments
    }
    while (issued.size > 2000) issued.delete(issued.values().next().value);
    return r;
  };
  const ticketOf = (id) => crypto.createHmac("sha256", secret).update(id).digest("hex").slice(0, 32);
  const ticketOk = (id, t) => typeof t === "string" && /^[0-9a-f]{32}$/.test(t) && crypto.timingSafeEqual(Buffer.from(ticketOf(id)), Buffer.from(t));
  const known = (id) => !!files && CF.validId(id) && issued.has(id);
  const roster = (agents || []).map((a) => ({ key: a.key, name: a.letter ? `${a.letter} ${a.name}` : a.name }));
  const OFF = { ok: false, error: "Switchboard's inbox isn't running." };
  let hereAt = 0; // his last tap or key in the page (here())
  return {
    check: (given) => keys.check(given),
    // His tap or key in the page: he is looking for HERE_MS. Records the time only; reads nothing.
    here() { hereAt = now(); return { ok: true }; },
    looking: () => hereAt > 0 && now() - hereAt < HERE_MS,
    origin,
    skin,
    page, // a partner add-on's half of the page (phone-missive.js pageParts), or null
    // shots: whether Screenshots is on (config screenshotsDir), so the page draws its + menu row only then.
    desk: async () => (inbox ? { ...note(await inbox.deskChat()), shots: !!shots } : OFF),
    // Files in chat (SPEC "Files in chat" › The Missive door): what a card shows, the viewer's text, the bytes.
    fileInfo(id) {
      if (!known(id)) return { ok: false, id: CF.validId(id) ? id : null, reason: "expired" };
      const r = files.info(id);
      return r && r.ok ? { ...r, ticket: ticketOf(id) } : r;
    },
    fileText: (id) => (known(id) ? files.text(id) : { ok: false, reason: "expired" }),
    // → chatfiles serve() answer, or null (unknown id or a wrong ticket: 404).
    fileServe: (id, ticket, opts) => (known(id) && ticketOk(id, ticket) ? files.serve(id, opts) : null),
    // The page reading a thread's chat is him looking at it: a tracked thread that has its answer leaves Replied.
    async chat(thread) {
      const id = M.threadId(thread);
      if (!id) return { ok: false, error: "Not a thread." };
      if (!chat) return OFF;
      const r = note(await chat.read(id));
      const e = replies && r && r.ok && !r.stale ? replies.list().find((x) => x.id === id) : null;
      if (e && R.stateOf(e, r.messages).state === "replied") replies.drop(id);
      return r;
    },
    // → { ok, replied: [{ id, at }] newest answer first, working: n }. Reads only; never marks a thread seen.
    async replied() {
      if (!replies || !chat) return { ok: true, replied: [], working: 0 };
      const out = [], tracked = replies.list();
      let working = 0;
      for (const e of tracked) {
        const r = await chat.read(e.id);
        const st = r && r.ok ? R.stateOf(e, r.messages) : { state: "working" };
        if (st.state === "replied") out.push({ id: e.id, at: st.at }); else working++;
      }
      const t = (x) => { const v = Date.parse(x.at || ""); return Number.isFinite(v) ? v : 0; };
      return { ok: true, replied: out.sort((a, b) => t(b) - t(a)), working };
    },
    // "desk" or a thread id → { ok, steps, working }: names and one-line inputs only, never a tool's result.
    steps: (key) => (steps ? steps.read(key) : { ok: true, steps: [], working: false }),
    batch: (ask) => (inbox ? inbox.batch(String(ask ?? "").slice(0, 64)) : OFF),
    lanes(thread) {
      const id = M.threadId(thread);
      if (!id) return { ok: false, error: "Not a thread." };
      return { ok: true, items: M.lanesOnThread(id, { agents: roster, itemsOf, now: now() }) };
    },
    // His writes. A thread's chat is read again at once after one lands (sidechat's 20 s floor is per read, not his).
    async say(body) {
      const a = M.sayArgs(body);
      if (!a) return { ok: false, error: "Write 1 to 4000 characters." };
      if (!inbox) return OFF;
      const r = await (a.files ? inbox.say(a.text, a.thread, a.files) : inbox.say(a.text, a.thread));
      if (r && r.ok && a.thread && replies) replies.track(a.thread, a.text);
      if (r && r.ok && chat) chat.clear();
      return r;
    },
    async stop(body) {
      const a = M.stopArgs(body);
      if (!a) return { ok: false, error: "Not a thread." };
      if (!inbox || !inbox.stop) return OFF;
      const r = await inbox.stop(a.thread);
      if (r && r.ok && chat) chat.clear();
      return r;
    },
    // "Note this email" (SPEC "Notes"): 🚨 ADD-ONLY. The answer is ok or why not, never a note: nothing of his list is
    // ever read through this door.
    note(body) {
      const id = M.threadId(body && body.thread);
      if (!id) return { ok: false, error: "Not a thread." };
      if (!noteEmail) return { ok: false, error: "Notes are off." };
      const r = noteEmail({ id, subject: typeof body.subject === "string" ? body.subject.slice(0, 400) : "" });
      return r && r.ok ? { ok: true } : { ok: false, error: (r && typeof r.error === "string" && r.error) || "Not noted." };
    },
    // The composer's controls, lane C's own doors (2026-11-19); each from his click, none a Mac power.
    async model(body) {
      const a = M.modelArgs(body);
      if (!a) return { ok: false, error: "Not a model this agent can run." };
      if (!inbox || !inbox.model) return OFF;
      return inbox.model(a.thread, a.model);
    },
    async clear(body) {
      const a = M.stopArgs(body);
      if (!a) return { ok: false, error: "Not a thread." };
      if (!inbox || !inbox.clear) return OFF;
      return inbox.clear(a.thread);
    },
    // One attached file: { thread, name, buf } → { ok, id, name, bytes }.
    async upload({ thread, name, buf }) {
      const a = Buffer.isBuffer(buf) ? M.uploadArgs({ thread, name, bytes: buf.length }) : null;
      if (!a) return { ok: false, error: "Attach a PNG, JPEG, HEIC, WebP, PDF, TXT or CSV file of 10 MB or less." };
      if (!inbox || !inbox.upload) return OFF;
      return inbox.upload(a.thread, { name: a.name, type: a.type, buf });
    },
    // The + menu's Screenshots level (ruled 2026-12-01 9:18 AM CST): 🚨 a READ of his Mac through this key, kept to the
    // newest SHOTS_MAX pictures on the Screenshots folder's top level (never Keep/, a recording, or one still in
    // iCloud): each one's name, when, and its small thumbnail. → { ok, items: [{ name, when, thumb }] }.
    async shots() {
      if (!shots) return { ok: false, error: "Screenshots are off." };
      const r = await shots.list();
      const t = now();
      const items = ((r && r.items) || []).filter((i) => !i.kept && !i.cloud && i.kind !== "video" && M.uploadArgs({ thread: null, name: i.name, bytes: 1 }))
        .slice(0, SHOTS_MAX).map((i) => ({ name: i.name, when: S.timeLabel(i.at, t), thumb: typeof i.thumb === "string" ? i.thumb : null }));
      return { ok: true, items };
    },
    // His tap on one: main reads the file itself (main/shots.js serve: a bare name on the top level, opened O_NOFOLLOW)
    // and hands it to lane C's upload door as an attached file. Its bytes never pass through the page.
    async shot(body) {
      const name = body && typeof body.name === "string" ? body.name : "";
      if (!shots) return { ok: false, error: "Screenshots are off." };
      if (!inbox || !inbox.upload) return OFF;
      const a = M.uploadArgs({ thread: body.thread, name, bytes: 1 });
      if (!a || a.name !== name || S.kindOf(name) === "video") return { ok: false, error: "That is not a screenshot the sidebar can attach." };
      const f = await shots.serve(name, false, "full");
      if (!f || !f.ok) return { ok: false, error: "That screenshot is gone." };
      let buf = null;
      try {
        if (f.size >= 1 && f.size <= M.MAX_FILE_BYTES) {
          buf = Buffer.alloc(f.size);
          let n = 0;
          while (n < f.size) { const got = fs.readSync(f.fd, buf, n, f.size - n, n); if (!got) break; n += got; }
          if (n !== f.size) buf = null;
        }
      } catch { buf = null; } finally { try { fs.closeSync(f.fd); } catch { /* closed */ } }
      if (!buf) return { ok: false, error: f.size > M.MAX_FILE_BYTES ? "That screenshot is over 10 MB." : "That screenshot could not be read." };
      return inbox.upload(a.thread, { name: a.name, type: a.type, buf });
    },
    // The + menu's Prompts level: the saved messages (lib/broadcast.js promptsFor, the list the Mac's + shows). Fixed
    // words of his own; nothing of a lane's or of his mail.
    prompts() {
      let items = [];
      try { items = prompts ? prompts() : []; } catch { items = []; }
      return { ok: true, items: (Array.isArray(items) ? items : []).map((m) => ({ id: String(m.id), label: String(m.label), hint: String(m.hint || ""), text: String(m.text) })) };
    },
    async answer(body) {
      const a = M.answerArgs(body);
      if (!a) return { ok: false, error: "Not something the sidebar can send." };
      if (!inbox) return OFF;
      const r = await inbox.answer(a.id, a.choice, a.skip);
      if (r && r.ok && chat) chat.clear();
      return r;
    },
  };
}

module.exports = { createMissiveKey, createMissiveSettings, createMissiveSidebar, createMissiveReplies, DIR, HERE_MS };
