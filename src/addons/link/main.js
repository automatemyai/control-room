"use strict";
// Linked Switchboards, main's side (SPEC "Linked Switchboards"): the saved peers (store.js), the door another Mac
// calls (door.js: reads, the user's message, the user's card answer, the user's tap on Update, the user's Run and the user's read mark) and the watcher of each linked Mac (client.js). Off unless config `addons` lists "link".
// Only the user's click on this Mac opens pairing or unlinks (registerIpc: the app window's top frame); the phone and
// the window both reach the three reads (`reads`) and the writes (`sends`: a message, a card answer, Update for a linked Mac, Run in a linked agent's chat: runs.js,
// and the message box's four calls: that agent's commands, a file, its Mode and its Model: lib.js BOX), nothing else.
// deps: { dir (the app's data dir), api (the window.cr functions), macName, host (config phoneHost),
//         send?(key, text) (this Mac's own send, for a linked Mac's message), answer?(key, fp, answer) (this Mac's
//         own card answer, for a linked Mac's click), sessionOf?(key) (the log's session id),
//         agents? (agents' messages across Macs: { on?() (the user's switch, read each time; none: on), setOn?(bool)
//         (saves the switch), roster(), isRunning(key), statusOf(key), blocked?(key), type(key, line), paneOf?(key) };
//         none: off both ways, and no socket),
//         update?() (this Mac's own updates.js remote(), for a linked Mac's tap on Update), updateStatus?() (its
//         status()), version? (this Mac's Switchboard version, for the rows' "older than mine"),
//         box? (this Mac's own attach, mode and model calls, for a linked Mac's message box: door.js `box`),
//         files? { own (this Mac's chatfiles.js, for a linked Mac's read of a file shown here), deps (what made it: files.js
//         `files`, for the copies of a linked Mac's) }; none: no file crosses, either way,
//         uploadsRoot? (the one folder a file may leave this Mac from, for linkAttach; tests),
//         runs? (this Mac's own run calls, for a linked Mac's Run: door.js `runs`), touchId? { can(), prompt(reason) }
//         (this Mac's Touch ID, asked before its window runs anything on a linked Mac), phoneAuth?() (phone/auth.js,
//         for the phone's Face ID over such a run),
//         alertKey?(peerHost) (this Mac's alert pair for a linked Mac, or null: door.js `alertKey`),
//         broadcasts?() (this Mac's own broadcasts, main/actions.js broadcasts(): its rows' Broadcast marks go with
//         the snapshot a linked Mac reads, lib.js bcastMarks; none: no marks cross),
//         onChange?(), fetch?, now?, base?, addressesOf? (tests), logFile? (link.log: linklog.js), log? (tests) }

const { createPeerStore } = require("./store");
const { createPairing, createLinkDoor } = require("./door");
const { createLinkClient } = require("./client");
const L = require("./lib");
const { createPairDoor } = require("./pairdoor");
const { createLinkLog } = require("./linklog");
const { createAgentInbox, createAgentOutbox } = require("./agentsend");
const { createLinkRuns } = require("./runs");
const { createLinkFiles } = require("./files");
const fs = require("fs");
const path = require("path");
const A = require("./lib-agentsend");
const D = require("./lib-devices");
const ALL_WAIT_MS = 15 * 60 * 1000; // Update all: how long one Mac may take to come back on its new version
const ALL_TICK_MS = 5000;

function createLink({ dir, api, macName, host, send, answer, sessionOf, agents = null, phoneDirect = null, update = null, updateStatus = null, alertKey = null, version = "", runs = null, box = null, broadcasts = null, files = null, uploadsRoot = null, touchId = null, phoneAuth = () => null, onChange = () => {}, fetch, now, base, addressesOf, logFile = null, log = createLinkLog(logFile), ...timing }) {
  const me = () => ({ name: macName, host });
  let client = null;
  const store = createPeerStore({ dir, log, onChange: () => { if (client) client.sync(); onChange(); } });
  const pairing = createPairing({ now, log });
  // The user's switch for agents' messages, read each time it matters: off → the door refuses by name and this
  // Mac's own agents are told it is off here. null: this Mac cannot have them at all (no deps).
  const phoneDirectView = () => { try { return phoneDirect ? { on: phoneDirect.on() === true, ready: phoneDirect.ready() === true } : null; } catch { return null; } };
  const agentsOn = () => !!agents && (typeof agents.on !== "function" || agents.on() === true);
  const { on: _on, setOn: _setOn, ...inboxDeps } = agents || {};
  const agentInbox = agents ? createAgentInbox({ me, sessionOf, log, ...inboxDeps }) : null;
  const clock = typeof now === "function" ? now : Date.now;
  // This Mac's Broadcast row marks now, or null (none showing, or no broadcasts on this Mac).
  const bcastMarks = () => { try { return typeof broadcasts === "function" ? L.bcastMarks(broadcasts(), clock()) : null; } catch { return null; } };
  const door = createLinkDoor({ api, store, pairing, me, send, answer, sessionOf, agentInbox, agentsOn, update, updateStatus, alertKey, runs, box, files: files ? files.own : null, bcastMarks, addressesOf, now, log, beatMs: timing.beatMs });
  client = createLinkClient({ store, me, fetch, now, onChange: () => { allStep(); onChange(); }, base, log, ...timing });
  const linkRuns = createLinkRuns({ client, log, now: clock, touchId, phoneAuth, ...(timing.runStartMs ? { startMs: timing.runStartMs } : {}) });

  const linkFiles = files ? createLinkFiles({ dir: path.join(dir, "linkfiles"), client, files: files.deps, now: clock, log }) : null;

  // Update all (the user's one tap): each linked Mac that is behind, ONE AT A TIME. The next is asked only once the
  // one before is back online on another version; the first that fails, or is not back in ALL_WAIT_MS, stops the run,
  // so a release that does not start never reaches every Mac. This Mac goes last (its own update, where it is a
  // release copy). Memory only. all: { queue, at, from, since, busy, stopped } | null.
  let all = null, allTimer = null;
  const allEnd = (stopped) => { clearInterval(allTimer); allTimer = null; all = stopped ? { queue: [], at: null, stopped } : null; if (stopped) log(`update all: stopped (${stopped})`); onChange(); };
  function allStep() {
    if (!all || all.stopped || all.busy) return;
    const rows = client.view();
    if (all.at) {
      const row = rows.find((r) => L.sameName(r.name, all.at));
      if (!row || row.gone) { allEnd(`Stopped: ${all.at} is no longer linked.`); return; }
      const st = row.online && row.upd ? row.upd.state : "";
      if (st === "failed") { allEnd(`Stopped: ${all.at} couldn't update${row.upd.error ? `: ${row.upd.error}` : "."}`); return; }
      if (row.online && row.version && row.version !== all.from && st === "none") all.at = null; // back, on another version
      else if (clock() - all.since > ALL_WAIT_MS) { allEnd(`Stopped: ${all.at} didn't come back on the new version.`); return; }
      else return;
    }
    const next = all.queue.shift();
    if (!next) {
      log("update all: every Mac done");
      allEnd("");
      if (typeof update === "function") Promise.resolve().then(update).catch(() => {}); // this Mac, last
      return;
    }
    const row = rows.find((r) => L.sameName(r.name, next));
    all.at = next; all.from = (row && row.version) || ""; all.since = clock(); all.busy = true;
    onChange();
    client.update(next).then((r) => {
      if (!all || all.at !== next) return;
      all.busy = false;
      if (!r || r.ok !== true) { allEnd(`Stopped: ${(r && r.error) || `${next} could not answer.`}`); return; }
      if (r.state === "current") all.at = null;
      allStep();
    }, () => { if (all && all.at === next) allEnd(`Stopped: ${next} could not answer.`); });
  }
  function updateAll() {
    if (all && !all.stopped) return { ok: true, already: true };
    const mine = D.newest({ version: L.versionOf(version), to: ownTo(), peers: client.view() });
    const queue = client.view().filter((r) => { const u = D.updateOf(r, mine); return u && u.button; }).map((r) => r.name);
    if (!queue.length) return { ok: false, error: "No linked Mac has an update waiting." };
    all = { queue, at: null, from: "", since: clock(), busy: false, stopped: "" };
    log(`update all: started, ${queue.length} ${queue.length === 1 ? "Mac" : "Macs"}`);
    allTimer = setInterval(allStep, ALL_TICK_MS); if (allTimer.unref) allTimer.unref();
    allStep();
    return { ok: true };
  }
  const allView = () => (all ? { at: all.at || "", left: all.queue.length, stopped: all.stopped || "" } : null);

  // This Mac's rows moved (main's state push): linked Macs read it again. A push that changed only this Mac's view
  // of other Macs (or nothing a row shows) tells nobody, so two linked Macs never wake each other in a loop.
  // Where this Mac's own update stands is part of what they read (its own part of the signature); so are its rows'
  // Broadcast marks, which are not in its snapshot (a dismissed pill moves no row).
  let lastSig = null;
  // The version this Mac's own update is heading to ("" with none, or for a copy not installed from a release).
  const ownTo = () => { try { const s = typeof updateStatus === "function" ? L.statusOf(updateStatus()) : null; return s && s.release ? s.to : ""; } catch { return ""; } };
  const updSig = () => { try { return typeof updateStatus === "function" ? JSON.stringify(L.statusOf(updateStatus())) : ""; } catch { return ""; } };
  function changed(snapshot) {
    if (snapshot !== undefined) { const m = bcastMarks(), sig = L.stateSig(snapshot) + updSig() + (m ? JSON.stringify(m.marks) : ""); if (sig === lastSig) return; lastSig = sig; }
    door.changed();
  }
  // A linked agent's chat, by the key this Mac draws it under ("<key>@<Mac>"). → what the owning Mac's own read
  // answers, or the empty answer when that Mac is offline or the key is not a linked one.
  async function read(method, linked, rest, none) {
    const k = L.splitKey(linked);
    if (!k) return none;
    client.looked(k.mac); // an open chat of that Mac: it is read once a second while it changes (client.js)
    const r = await client.call(k.mac, method, [k.key, ...rest]);
    if (r.ok && linkFiles) linkFiles.learn(k.mac, r.result);
    return r.ok ? r.result : { ...none, error: r.error };
  }
  // The reads both doors reach (the app window's IPC and the signed-in phone; registerIpc): three calls,
  // each one of lib.js LOOK on the other Mac. linkSnapshot → { ok, view: lib.js viewOf } | { ok: false, error }.
  const reads = {
    linkSnapshot(mac) {
      const peer = typeof mac === "string" ? L.peerNamed(store.peers(), mac) : null;
      if (!peer) return { ok: false, error: "That Mac isn't linked." };
      client.looked(peer.name); // that Mac is in view at a window or the phone (client.js: read faster)
      const s = client.snapshotOf(peer.name);
      return s ? { ok: true, view: L.viewOf(s, peer.name) } : { ok: false, error: `${peer.name} hasn't answered yet.` };
    },
    linkItems: async (key) => { const r = await read("transcriptItems", key, [], []); return Array.isArray(r) ? r : []; },
    linkPage: (key, before, count) => read("transcriptPage", key, [before ?? null, count], { items: [], more: false, before: null }),
  };
  async function boxSet(method, linked, want) {
    const k = L.splitKey(linked);
    if (!k || !L.boxArgs(method, [k.key, want])) return { ok: false, error: "That can't be changed over the link." };
    const r = await client.box(k.mac, method, [k.key, want], { wait: "answer", unsure: L.boxUnsure });
    if (!r.ok) return r;
    const out = r.result;
    if (!out || out.ok !== true) return { ok: false, error: (out && typeof out.error === "string" && out.error) || `${k.mac} could not answer.` };
    return method === "setMode" ? { ok: true, mode: L.BOX_MODES.includes(out.mode) ? out.mode : want } : { ok: true };
  }
  // An email draft card in a linked agent's chat (lib.js BOX; ruled 2026-12-31): `linked` names the Mac that owns the
  // chat, `id` the draft. A write with no clear answer comes back `unclear`, so the card holds its buttons; never retried.
  async function mail(method, linked, args) {
    const k = L.splitKey(linked), write = L.isMailWrite(method);
    if (!k || !L.boxArgs(method, args)) return { ok: false, error: "That can't be done over the link." };
    const r = await client.box(k.mac, method, args, { wait: write ? "mail" : "answer", unsure: write ? L.mailUnsure : L.boxOffline });
    if (!r.ok) return write && r.unsure ? { ...r, unclear: true } : r;
    return write ? L.mailWriteOf(r.result) : L.mailReadOf(r.result);
  }
  // The one write both doors reach: the user's message to a linked agent, by the key this Mac draws it under.
  // → { ok: true } · { ok: false, error, away?, unsure?, update?, gone? } (client.js send).
  const sends = {
    linkSend: async (linked, text) => {
      const k = L.splitKey(linked);
      if (!k || typeof text !== "string") return { ok: false, error: "That can't be sent over the link." };
      return client.send(k.mac, k.key, text);
    },
    // The user's click on a linked agent's card. → { ok: true, moved } · { ok: false, error, away?, unsure?, update?, gone? }
    linkAnswer: async (linked, fp, answer) => {
      const k = L.splitKey(linked);
      if (!k) return { ok: false, error: "That can't be answered over the link." };
      return client.answer(k.mac, k.key, fp, answer);
    },
    // The user's read mark on a linked agent's row (opening its chat: "read"; its row menu: "unread", "snooze"), by the
    // key this Mac draws it under. One try, nothing said back to the page: the row follows that Mac's next snapshot.
    // A Mac from before this call refuses it (403) and nothing changes there. → { ok: true } · { ok: false, error }
    linkMark: async (linked, what) => {
      const k = L.splitKey(linked);
      if (!k || !L.markArgs([k.key, what])) return { ok: false, error: "That can't be marked over the link." };
      const r = await client.call(k.mac, L.MARK[0], [k.key, what]);
      // A mute to a Mac from before it took one: its door's plain refusal becomes words the user can act on.
      if (!r.ok) return { ok: false, error: L.isMute(what) && r.error === "Not allowed over the link." ? L.boxUpdate(k.mac) : r.error };
      return r.result && r.result.ok === true ? { ok: true } : { ok: false, error: (r.result && typeof r.result.error === "string" && r.result.error) || "no answer." };
    },
    // The message box of a linked agent's chat (lib.js BOX; ruled 2026-12-13), by the key this Mac draws it under.
    // That agent's slash commands, read from the Mac that owns it. → the list, or [] (offline, an older Mac, no answer).
    linkCommands: async (linked) => {
      const k = L.splitKey(linked);
      if (!k) return [];
      const r = await client.box(k.mac, "commands", [k.key]);
      return r.ok ? L.commandsOf(r.result) : [];
    },
    // A file for a linked agent's message: its bytes go to the Mac that owns the agent, which saves them in its own
    // uploads and answers the path the message then names. → { ok: true, path } · { ok: false, error, … }
    // 🚨 `file` must be a real file INSIDE this Mac's uploads folder (the copy the box made when the file was
    // attached). The phone is a caller here: without this check a signed-in phone could send any file on this Mac
    // to another one. A link out of the folder is followed first (realpath), so it is refused too.
    linkAttach: async (linked, file) => {
      const k = L.splitKey(linked);
      if (!k || typeof file !== "string" || !file || file.length > 4096) return { ok: false, error: "That can't be sent over the link." };
      const bare = /^".*"$/.test(file) ? file.slice(1, -1) : file; // uploads.promptPath quotes a path with a space
      let bytes = null;
      try {
        const root = fs.realpathSync(uploadsRoot || require("../../main/uploads").ROOT), real = fs.realpathSync(bare);
        if (!real.startsWith(root + path.sep) || !fs.statSync(real).isFile()) return { ok: false, error: L.attachNotHere(k.mac) };
        if (fs.statSync(real).size > L.ATTACH_MAX) return { ok: false, error: L.attachTooBig(k.mac) };
        bytes = await fs.promises.readFile(real);
        if (!bytes.length || bytes.length > L.ATTACH_MAX) return { ok: false, error: bytes.length ? L.attachTooBig(k.mac) : L.attachNotHere(k.mac) };
      } catch { return { ok: false, error: L.attachNotHere(k.mac) }; }
      const mark = L.attachMark(bytes);
      const name = path.basename(bare).replace(/[\x00-\x1f\x7f]/g, "").slice(0, 200) || "file";
      const r = await client.box(k.mac, "attach", [name, bytes.toString("base64")], { wait: "send", unsure: L.attachUnsure });
      const out = r.ok ? r.result : null;
      const ok = !!(out && out.ok === true && typeof out.path === "string" && out.path && out.path.length <= 2000);
      log(`file to ${k.mac}: ${ok ? "saved there" : r.ok ? "refused there" : r.unsure ? "no answer" : "not sent"}, ${mark}`);
      if (ok) return { ok: true, path: out.path };
      if (!r.ok) return r;
      return { ok: false, error: (out && typeof out.error === "string" && out.error) || `${k.mac} could not answer.` };
    },
    // Mode and Model of a linked agent, as its own Mac's composer sets them. A model pick restarts that agent on its
    // own Mac once it is idle. → that Mac's answer ({ ok: true, mode? }) · { ok: false, error, … }
    linkSetMode: async (linked, mode) => boxSet("setMode", linked, mode),
    linkSetModel: async (linked, alias) => boxSet("setModel", linked, alias),
    // The context ring's Compact or Clear on a linked agent (ruled 2026-12-16): that Mac runs its own and keeps the
    // wait for the sign-off itself. → { ok: true } · { ok: false, error, … }
    linkRing: async (linked, word) => {
      const k = L.splitKey(linked);
      if (!k || !L.isRing(word)) return { ok: false, error: "That can't be done over the link." };
      const r = await client.box(k.mac, word, [k.key], { wait: "answer", unsure: L.boxUnsure });
      if (!r.ok) return r;
      const out = r.result;
      return out && out.ok === true ? { ok: true } : { ok: false, error: (out && typeof out.error === "string" && out.error) || `${k.mac} could not answer.` };
    },
    linkEmailDraft: async (linked, id, force) => mail("emailDraft", linked, [id, force === true]),
    linkEmailDraftStatus: async (linked, id, focus) => mail("emailDraftStatus", linked, [id, focus === true]),
    linkEmailSend: async (linked, id, o) => mail("emailSend", linked, [id, { hash: o && o.hash, bodyHtml: (o && o.bodyHtml) ?? null, save: !!o && o.save === true }]),
    linkEmailDiscard: async (linked, id, why) => mail("emailDiscard", linked, [id, String(why ?? "")]),
    // The user's tap on Update for a linked Mac, by its name. → { ok: true, state, version } · { ok: false, error, … }
    // Refused while Update all runs: one Mac at a time is its whole point.
    linkUpdate: async (mac) => {
      if (typeof mac !== "string" || !L.validName(mac)) return { ok: false, error: "That Mac isn't linked." };
      if (all && !all.stopped) return { ok: false, error: "Update all is running. It updates one Mac at a time." };
      if (all) { all = null; onChange(); } // a stopped run's line ends with the next tap
      return client.update(mac);
    },
    // The user's tap on Update all (Settings › Updates). → { ok: true } · { ok: false, error }
    linkUpdateAll: async () => updateAll(),
    // The user's Run in a linked agent's chat (runs.js): the window's pair asks this Mac's Touch ID, the phone's pair Face ID.
    ...linkRuns.api,
  };
  // The user's flip of "agents can message across Macs" (Settings › Macs in the Mac's window; the menu bar icon's
  // checkbox on a Mac with no window). The saved setting is the switch: main reads it again and the next push
  // carries it. `where` is the log's last words. → { ok: true } | { ok: false, error }
  function setAgentSends(on, where = "in Settings") {
    if (!agents || typeof agents.setOn !== "function" || typeof on !== "boolean") return { ok: false, error: "That can't be changed here." };
    let r = null;
    try { r = agents.setOn(on); } catch { r = null; }
    if (!r || r.ok !== true) return { ok: false, error: (r && typeof r.error === "string" && r.error) || "Couldn't save the setting." };
    log(`agents' messages: turned ${on ? "on" : "off"} ${where === "from the menu bar" ? where : "in Settings"}`);
    onChange();
    return { ok: true };
  }
  // The user's flip of "Phone can open this Mac directly" (Settings › Macs). Saved to config phoneDirect, read at start:
  // the save raises "Settings changed" → Restart (main.js watchConfig). → { ok: true } | { ok: false, error }
  function setPhoneDirect(on) {
    if (!phoneDirect || typeof phoneDirect.setOn !== "function" || typeof on !== "boolean") return { ok: false, error: "That can't be changed here." };
    let r = null;
    try { r = phoneDirect.setOn(on); } catch { r = null; }
    if (!r || r.ok !== true) return { ok: false, error: (r && typeof r.error === "string" && r.error) || "Couldn't save the setting." };
    log(`phone opens this Mac directly: turned ${on ? "on" : "off"} in Settings (takes effect at restart)`);
    onChange();
    return { ok: true };
  }
  // The app window's door. `into`: the table main hands the phone (the reads join it, so both doors run one function).
  // Pairing and Unlink answer the window's top frame only (fromApp), each the user's click.
  function registerIpc(ipc, fromApp, into = {}) {
    const NOT_APP = { ok: false, error: "Not from the app window." };
    Object.assign(into, reads, sends);
    ipc.handle("cr:link-snapshot", (_e, mac) => into.linkSnapshot(mac));
    ipc.handle("cr:link-items", (_e, key) => into.linkItems(key));
    ipc.handle("cr:link-page", (_e, key, before, count) => into.linkPage(key, before ?? null, count));
    ipc.handle("cr:link-send", (_e, key, text) => into.linkSend(key, text));
    ipc.handle("cr:link-mark", (_e, key, what) => into.linkMark(key, what));
    // The message box of a linked agent's chat: its command list is a read; a file, Mode and Model are the user's
    // own acts, so the window's top frame only (the phone reaches the same functions through its signed-in door).
    ipc.handle("cr:link-commands", (_e, key) => into.linkCommands(key));
    ipc.handle("cr:link-attach", (e, key, file) => (fromApp(e) ? into.linkAttach(key, file) : NOT_APP));
    ipc.handle("cr:link-set-mode", (e, key, mode) => (fromApp(e) ? into.linkSetMode(key, mode) : NOT_APP));
    ipc.handle("cr:link-set-model", (e, key, alias) => (fromApp(e) ? into.linkSetModel(key, alias) : NOT_APP));
    ipc.handle("cr:link-ring", (e, key, word) => (fromApp(e) ? into.linkRing(key, word) : NOT_APP));
    ipc.handle("cr:link-email-draft", (e, key, id, force) => (fromApp(e) ? into.linkEmailDraft(key, id, force) : NOT_APP)); // the window's top frame only, as cr:email-*
    ipc.handle("cr:link-email-draft-status", (e, key, id, focus) => (fromApp(e) ? into.linkEmailDraftStatus(key, id, focus) : NOT_APP));
    ipc.handle("cr:link-email-send", (e, key, id, opts) => (fromApp(e) ? into.linkEmailSend(key, id, opts) : NOT_APP));
    ipc.handle("cr:link-email-discard", (e, key, id, why) => (fromApp(e) ? into.linkEmailDiscard(key, id, why) : NOT_APP));
    ipc.handle("cr:link-answer", (e, key, fp, answer) => (fromApp(e) ? into.linkAnswer(key, fp, answer) : NOT_APP)); // as cr:answer: the window's top frame only
    ipc.handle("cr:link-update", (e, mac) => (fromApp(e) ? into.linkUpdate(mac) : NOT_APP)); // the window's top frame only
    ipc.handle("cr:link-update-all", (e) => (fromApp(e) ? into.linkUpdateAll() : NOT_APP));
    // Run in a linked agent's chat: the window's top frame only, as Run's own calls. Never the phone's pair here.
    ipc.handle("cr:link-run-prepare", (e, key, text) => (fromApp(e) ? into.linkRunPrepare(key, text) : NOT_APP));
    ipc.handle("cr:link-run-start", (e, token) => (fromApp(e) ? into.linkRunStart(token) : NOT_APP));
    ipc.handle("cr:link-run-cancel", (e, token) => (fromApp(e) ? into.linkRunCancel(token) : NOT_APP));
    ipc.handle("cr:link-runs", (e, key) => (fromApp(e) ? into.linkRuns(key) : NOT_APP));
    ipc.handle("cr:link-run-output", (e, key, id) => (fromApp(e) ? into.linkRunOutput(key, id) : NOT_APP));
    ipc.handle("cr:link-run-stop", (e, key, id) => (fromApp(e) ? into.linkRunStop(key, id) : NOT_APP));
    ipc.handle("cr:link-run-reply", (e, key, id, text, secret) => (fromApp(e) ? into.linkRunReply(key, id, text, secret === true) : NOT_APP));
    ipc.handle("cr:link-agent-sends", (e, on) => (fromApp(e) ? setAgentSends(on) : NOT_APP)); // never the phone: the window's top frame only
    ipc.handle("cr:link-phone-direct", (e, on) => (fromApp(e) ? setPhoneDirect(on) : NOT_APP)); // the window's top frame only
    ipc.handle("cr:link-open-pairing", (e) => (fromApp(e) ? { ok: true, ...pairing.open(), host } : NOT_APP));
    ipc.handle("cr:link-close-pairing", (e) => { if (fromApp(e)) pairing.close(); return { ok: true }; });
    ipc.handle("cr:link-pair", (e, to, code) => (fromApp(e) ? client.pairWith(String(to ?? "").trim().toLowerCase().replace(/^https:\/\//, "").replace(/\/+$/, ""), String(code ?? "")) : NOT_APP));
    ipc.handle("cr:link-unlink", (e, name) => (fromApp(e) ? client.unlink(String(name ?? "")) : NOT_APP));
  }

  return {
    door: door.door,             // the phone server's linkDoor: (req, res) → handled?
    changed,                     // main's state push, with its snapshot
    files: linkFiles,            // a linked Mac's files, by id (files.js); main/chatfiles.js withLinked asks it
    reads, sends, registerIpc,
    snapshotView: () => ({ me: macName, version: L.versionOf(version), to: ownTo(), peers: client.view(), all: allView(), agentSends: agents ? agentsOn() : null, phoneDirect: phoneDirectView() }), // the snapshot's `link`: names and states, never a key
    start() { if (linkFiles) linkFiles.start(); store.warm(); client.start(); },
    stop() { clearInterval(allTimer); allTimer = null; all = null; client.stop(); if (linkFiles) linkFiles.stop(); door.close(); pairing.close(); },
    // Device-only mode: the socket the Terminal pairing command talks to (pairdoor.js). → { server, close() }
    servePairing: ({ procs, agentPids, phone, sockPath, writeTty, timers } = {}) => createPairDoor({ pairing, store, me, procs, agentPids, phone: phone || null, now, log, ...(writeTty ? { writeTty } : {}), ...(timers ? { timers } : {}) }).serve(sockPath),
    // Agents' messages to other Macs: the socket hooks/cr-send.mjs and cr-agents.mjs talk to (agentsend.js). → { server,
    // close() }, or null on a Mac that cannot have them. Served on or off: off, it answers that they are off here.
    // procs() → ps text; owners() → Map pid → agent key.
    serveAgentSends: ({ procs, owners, sockPath } = {}) => (agents ? createAgentOutbox({ me, on: agentsOn, peers: () => store.peers().map((p) => p.name), macOf: (n) => { const p = L.peerNamed(store.peers(), n); return p ? p.name : null; }, roster: agents.roster, procs, owners,
      send: client.agentSend, macs: () => client.view().map((row) => A.macRow(row, client.snapshotOf(row.name), D.newest({ version: L.versionOf(version), to: ownTo(), peers: client.view() }))), log }).serve(sockPath) : null),
    agentSend: client.agentSend,
    setAgentSends,
    setPhoneDirect,
    openPairing: () => pairing.open(), // { code, expiresAt }: to the app window only, never a log or a file
    pairingHolds: pairing.holds,       // (code) → is that code still the open one
    peerNames: () => store.peers().map((p) => p.name),
    peerHosts: () => store.peers().map((p) => p.host), // read live: the phone door's direct mode trusts exactly these (phone/direct.js)
    pairingOpen: pairing.isOpen,
    closePairing: pairing.close,
    pairWith: client.pairWith,
    unlink: client.unlink,
    call: client.call,
    send: client.send,
    box: client.box,
    answer: client.answer,
    update: client.update,
    // The phone's home Mac's alert pair, asked over the link (door.js takeAlertKey). → pair or null; never logged.
    alertKeyFrom: async (homeHost) => {
      const peer = store.peers().find((p) => p.host === homeHost);
      if (!peer) return null;
      const r = await client.call(peer.name, L.ALERT_KEY, []);
      return r.ok && r.result && r.result.ok === true ? L.alertPairOf(r.result) : null;
    },
    updateAll, allStep,
    view: client.view,
    snapshotOf: client.snapshotOf,
    stored: store.state,
  };
}

module.exports = { createLink };
