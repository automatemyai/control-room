"use strict";
// The app's only write paths toward the agents: composer sends, mode changes, broadcasts, attachments,
// and answers to a permission or question dialog. Every one is a window.cr call the page makes on
// The user's click or Enter (or the user's tap on the phone). Only answer() can answer a dialog (the composer refuses
// whenever one is on screen); its IPC door accepts the app's own window only, its phone door a signed-in phone.
// Each body is one named function in the returned api; the IPC handlers and the phone API both call it.

const { replyFor, rollUp, wrapClearsDue } = require("../lib/broadcast");
const ClearAsk = require("../lib/clearask");
const ClearHold = require("../lib/clearhold");
const Central = require("../lib/central");
const uploads = require("./uploads");
const { askFromInput } = require("../lib/dialog");
const { clearFlushBack } = require("../lib/state");
const { unknownCommand } = require("../lib/commands");
const Button = require("../lib/buttontag");
const MCP_RE = /^\s*\/mcp\s*$/i; // SPEC § "/mcp in Switchboard": the sheet, never Claude Code's menu

const MAX_BROADCASTS = 20;
const BROADCAST_KINDS = new Set(["wrap", "back", "tidy", "hold", "context", "free", "switch"]);
// The account switch's note goes out through this path (account.js) but its answers live in the switch's own card, so
// it never shows in the replies pill. "switch" since 2026-11-05; the first real switch's note was stored as "free".
const isSwitchNote = (b) => !!b && (b.kind === "switch" || /^Account switch coming:/.test(String(b.text || "")));

// deps: { composer, answerer, fromApp(event), validKey, records, isRunning, transcripts, store,
//         setLiveMode(key, mode), requestModel(key, model), dialogChanged(key), clearNeeds(key), changed()?, ipc?, pickDialog?, clearLane?(key), restartAgent?(key), reconnectTools?(key),
//         commandsOf?(key) → the agent's slash-command list, cardAnswered?(key, "Send" | "Dismiss"),
//         chatItems?(key) → its chat with earlier sessions (main.js), dictate? (dictate.js: { on, transcribe(bytes) }) }
function registerActions(deps) {
  const fileId = (p) => (deps.fileId && deps.fileId(p)) || null;
  const attached = (p) => { const id = fileId(p); return id ? { path: p, id } : { path: p }; };
  const { composer, validKey, records, isRunning, transcripts, store } = deps;
  const ipc = deps.ipc || require("electron").ipcMain;

  function check(key) {
    if (!validKey(key)) throw new Error("Unknown agent.");
    if (!isRunning(key)) throw new Error("That agent is not running.");
    const r = records[key];
    if (r && r.status === "needs") throw new Error("Waiting on your answer to a prompt. Nothing was sent.");
  }
  // The user's message reached the lane (composer or broadcast, phone or desktop): its "Back from flush" ends (lib/state.js).
  function sentByHim(key) {
    const next = clearFlushBack(records[key]);
    if (next === records[key]) return;
    records[key] = next; store.set("agents", records);
    if (deps.changed) deps.changed();
  }
  const wrap = (fn) => async (...args) => {
    try { return { ok: true, ...(await fn(...args)) }; } catch (e) {
      // clearable (composer.js): the box holds only what Switchboard typed there; the page offers "Clear the box".
      return { ok: false, error: String(e && e.message || e), ...(e && e.clearable ? { clearable: true } : {}) };
    }
  };

  // A lane's chat with its earlier sessions (main.js chatItems), so a reply survives the clear it led to.
  const itemsOf = (key) => deps.chatItems ? deps.chatItems(key) : (transcripts[key] ? transcripts[key].items : []);

  // Wrap up ends in a clear (ruled 2026-12-11 8:11 AM CST): a Wrap up reply signed off "Ready to clear." clears that agent
  // through the Clear button's path (deps.clearLane: the project's self-clear script, never a flush flag). Each clear's
  // state is kept on the broadcast ({ state: running | cleared | refused, why }); a refusal reads "Not ready" in the pill.
  const clearing = new Set();
  function markClear(id, key, v) {
    const list = store.get("broadcasts") || [], b = list.find((x) => x.id === id);
    if (!b) return;
    b.clears = { ...(b.clears || {}), [key]: v };
    store.set("broadcasts", list);
    if (deps.changed) deps.changed();
  }
  function wrapClears(now = Date.now()) {
    if (!deps.clearLane) return;
    for (const b of (store.get("broadcasts") || []).slice(0, 5)) {
      for (const key of wrapClearsDue(b, (k) => replyFor(itemsOf(k), b, records[k]), now, (k) => records[k])) {
        if (clearing.has(key)) continue;
        clearing.add(key);
        const tries = ((b.clears && b.clears[key] && b.clears[key].tries) || (b.clears && b.clears[key] ? 1 : 0)) + 1;
        markClear(b.id, key, { state: "running", at: now, tries });
        (async () => { check(key); return deps.clearLane(key); })()
          .then((r) => markClear(b.id, key, r && r.code === 0 && /^CLEARED /.test(r.line || "")
            ? { state: "cleared", at: Date.now(), tries }
            : { state: "refused", at: Date.now(), tries, why: String((r && (r.note || r.line)) || "no answer").slice(0, 200) }))
          .catch((e) => markClear(b.id, key, { state: "refused", at: Date.now(), tries, why: String(e && e.message || e).slice(0, 200) }))
          .finally(() => clearing.delete(key));
      }
    }
  }

  // The Clear button's wait lives here, not in the page that was tapped (lib/clearhold.js): a sleeping phone, a closed
  // window or an Update no longer stalls it. holds: key -> { note, after, at }, saved so a restart keeps them.
  const holds = ClearHold.fromStore(store.get("clearHolds"));
  const holdRunning = new Set(); // its clear is running now (the ring spins on every door)
  const said = {};               // key -> { at, text }: why the last one did not clear, for every door's chat
  const saveHolds = () => store.set("clearHolds", ClearHold.toStore(holds));
  const nameOf = (key) => (deps.nameOf && deps.nameOf(key)) || key;
  function sayClear(key, text) {
    if (text) said[key] = { at: Date.now(), text: String(text).slice(0, 300) }; else delete said[key];
    if (deps.changed) deps.changed();
  }
  function clearHoldTick(now = Date.now()) {
    if (!deps.clearLane) return;
    for (const key of Object.keys(said)) if (now - said[key].at > ClearHold.SAID_TTL_MS) delete said[key];
    for (const key of Object.keys(holds)) {
      if (clearing.has(key)) continue; // a Wrap up clear of the same agent is running: look again after it
      const h = holds[key];
      const s = !validKey(key) ? { act: "drop", note: "" }
        : !isRunning(key) ? { act: "drop", note: `Didn't clear: ${nameOf(key)} is not running.` }
        : ClearHold.step(h, { items: itemsOf(key), rec: records[key], now, name: nameOf(key) });
      if (s.act === "wait") { h.idleSeen = s.idleSeen; continue; }
      delete holds[key]; saveHolds();
      if (s.act === "drop") { sayClear(key, s.note); continue; }
      clearing.add(key); holdRunning.add(key);
      // A Compact asked over the link (ringFromLink): "/compact" through this Mac's own send, as the ring's shortcut sends it.
      if (s.act === "compact") {
        if (deps.changed) deps.changed();
        (async () => api.send(key, "/compact"))()
          .then((r) => sayClear(key, r && r.ok === false ? "Not compacted: " + (r.error || "no answer.") : ""))
          .catch((e) => sayClear(key, "Not compacted: " + String(e && e.message || e)))
          .finally(() => { clearing.delete(key); holdRunning.delete(key); if (deps.changed) deps.changed(); });
        continue;
      }
      if (deps.changed) deps.changed();
      (async () => deps.clearLane(key))()
        .then((r) => sayClear(key, (r && r.note) || ""))
        .catch((e) => sayClear(key, "Not cleared: " + String(e && e.message || e)))
        .finally(() => { clearing.delete(key); holdRunning.delete(key); if (deps.changed) deps.changed(); });
    }
  }

  function summarize(b) {
    const entries = b.keys.map((key) => {
      if (b.results[key] !== "sent") return { key, error: b.results[key] || "Not sent." };
      return { key, ...replyFor(itemsOf(key), b, records[key]), ...(b.clears && b.clears[key] ? { clear: b.clears[key] } : {}) };
    });
    return { id: b.id, kind: b.kind, text: b.text, at: b.at, keys: b.keys, rollup: rollUp(b.kind, entries),
      dismissed: !!b.dismissed, seen: Array.isArray(b.seen) ? b.seen : [] };
  }

  const refusedTypo = new Map(); // key -> the text last refused as an unknown command

  let broadcasting = 0; // broadcasts still typing (updates.js busy)
  const api = {
    // opts.button: a button's pre-written text (lib/buttontag.js); the composer adds its tag line.
    send: wrap(async (key, text, opts) => {
      const button = Button.clean(opts && opts.button);
      check(key);
      const t = String(text ?? "");
      // The Clear button's notes message (compact.js runClear): the Mac keeps the wait from here on (clearHoldTick).
      // holdCompact: the same wait for a Compact (ringFromLink only); it needs no clear runner.
      const holdClear = !!(opts && opts.holdClear === true && deps.clearLane), holdCompact = !holdClear && !!(opts && opts.holdCompact === true);
      if ((holdClear || holdCompact) && (holds[key] || holdRunning.has(key))) throw new Error("A compact or clear is already waiting for this turn to end.");
      const after = Date.now();
      // At one model's own limit the lane can't answer: a send (his, a robot fix, a note) would only stop again. Only /model passes.
      const stop = deps.modelStop ? deps.modelStop(key) : null;
      if (stop && !/^\/model\b/.test(t.trim())) throw new Error(`It is stopped at its ${stop} limit, so nothing was sent. Move it to Opus first: + then Model then Opus (or the banner above the list).`);
      if (MCP_RE.test(t)) throw new Error("/mcp opens Connectors in Switchboard; it is never sent to the agent.");
      // An unknown /word is refused once; the same text sent again right after goes (lib/commands.js unknownCommand).
      const again = refusedTypo.get(key) === t;
      const list = deps.commandsOf && !again ? deps.commandsOf(key) : null;
      const typo = Array.isArray(list) ? unknownCommand(t, list) : null;
      if (typo) { refusedTypo.set(key, t); throw new Error(typo); }
      refusedTypo.delete(key);
      // Sent anyway: Claude Code refuses an unknown /word on screen and writes no transcript row, so the doors' pending
      // echo of it would sit at the chat's bottom for 10 minutes ("/claer", the user 2026-12-17 4:12 PM CST). unknown: drop it.
      const unknown = again && !button;
      // His answer to a question asked before the lane's latest clear carries Switchboard's first line naming it (lib/clearask.js).
      const out = button || !deps.chatItems ? t : ClearAsk.withAsk(t, deps.chatItems(key), Central.time, Central.label);
      const went = await composer.sendText(key, out, button ? { button } : {}); sentByHim(key);
      if (!holdClear && !holdCompact) return unknown && !(went && went.words) ? { unknown: true } : {};
      holds[key] = { note: t, after, at: Date.now(), ...(holdCompact ? { word: "compact" } : {}) }; saveHolds(); sayClear(key, "");
      return { held: true };
    }),
    // The × on the waiting "/clear" bubble (either door): the wait ends; its notes message already went.
    unholdClear: wrap(async (key) => {
      if (!holds[key]) throw new Error("Already sent");
      delete holds[key]; saveHolds();
      if (deps.changed) deps.changed();
      return {};
    }),
    // For the agent's row on every door: { state: "waiting" | "running", at } | null, and the last failure's line.
    clearHoldOf: (key) => { const w = holds[key] && holds[key].word === "compact" ? { word: "compact" } : {}; return holdRunning.has(key) ? { state: "running" } : holds[key] ? { state: "waiting", at: holds[key].at, ...w } : null; },
    // The ring's Compact or Clear, tapped on a LINKED Mac (ruled 2026-12-16 3:21 PM CST, "why not full interaction
    // remote?"): this Mac runs its own, exactly as its ring would: the same checks, the same notes message, and the
    // wait kept here (clearHoldTick), never by the Mac that asked. deps.ring(key, word) → { note, canClear, flushing }.
    ringFromLink: wrap(async (key, word) => {
      check(key);
      if (word !== "compact" && word !== "clear") throw new Error("Not allowed over the link.");
      const info = deps.ring ? deps.ring(key, word) : null;
      if (!info || typeof info.note !== "string" || !info.note) throw new Error("Not allowed over the link.");
      if (info.dialog) throw new Error("A permission prompt or question is open. Answer it first.");
      if (holds[key] || holdRunning.has(key) || clearing.has(key)) throw new Error("A compact or clear is already waiting for this turn to end.");
      if (word === "clear" && (!info.canClear || !deps.clearLane)) throw new Error("Clear is not set up for this agent's project.");
      if (word === "clear" && info.flushing) throw new Error("A flush is running. Clear after it ends.");
      return api.send(key, info.note, { button: Button.of(word), ...(word === "clear" ? { holdClear: true } : { holdCompact: true }) });
    }),
    clearSaidOf: (key) => said[key] || null,
    clearHoldTick,
    // "Clear the box" (the user's click on a refusal that offered it): Backspaces only what Switchboard typed and left there.
    clearBox: wrap(async (key) => { check(key); await composer.clearBox(key); return {}; }),
    // The ring's Clear, after the lane said "Ready to clear." (compact.js): main's clearLane runs the project's self-clear
    // script from outside the pane (clearlane.js) → { code, line, note }.
    clearLane: wrap(async (key) => {
      check(key);
      if (!deps.clearLane) throw new Error("Clear is not available here.");
      return await deps.clearLane(key);
    }),
    // The row menu's "Restart agent" (SPEC "Restart agent"), the user's click only: main /exits the idle agent and resumes
    // its own current session (main.js restartAgent) → { restarted, note }. A refusal is a note, never an error.
    restartAgent: wrap(async (key) => {
      if (!validKey(key)) throw new Error("Unknown agent.");
      if (!deps.restartAgent) throw new Error("Restart is not available here.");
      return await deps.restartAgent(key);
    }),
    // Connectors' Reconnect (SPEC § Connectors), the user's click only: main drives Claude Code's /mcp menu by keys
    // (mcpdrive.js) → { reconnected: [names], failed: [{ name, note }] }.
    reconnectTools: wrap(async (key, only) => {
      check(key);
      if (!deps.reconnectTools) throw new Error("Reconnect is not available here.");
      return await deps.reconnectTools(key, Array.isArray(only) ? only.map(String) : undefined);
    }),
    // Run in background (SPEC § Run in background): Ctrl+B, only while a turn runs; his click only.
    background: wrap(async (key) => {
      if (!validKey(key)) throw new Error("Unknown agent.");
      if (!isRunning(key)) throw new Error("That agent is not running.");
      if (!(await composer.background(key))) throw new Error("Nothing is running now.");
      return {};
    }),
    // The Stop button: Esc, only while the screen shows a turn running.
    stop: wrap(async (key) => {
      if (!validKey(key)) throw new Error("Unknown agent.");
      if (!isRunning(key)) throw new Error("That agent is not running.");
      // Its own Esc ended the turn: "working" ends now, not at the idle record's settle (state.js applyStopped).
      if ((await composer.stop(key)) === true && deps.stopped) deps.stopped(key);
      return {};
    }),

    // A click on the dialog card. answer: { option: n } (permission) or { answers: [...] } (question; the
    // questions themselves come from the hook log here in main, never from the page). The answerer re-reads
    // the screen and requires the same dialog fingerprint before it sends a key.
    async answer(key, fp, answer) {
      try {
        if (!validKey(key)) throw new Error("Unknown agent.");
        if (!isRunning(key)) throw new Error("That agent is not running.");
        const a = answer && typeof answer === "object" ? answer : {};
        let r;
        // A hook card (fp "hook:<id>"): the decision goes back on its own connection (permit.js), never as keys.
        if (/^hook:/.test(String(fp ?? ""))) {
          if (!deps.permit || !Number.isInteger(a.option)) throw new Error("The prompt changed. Look again.");
          r = deps.permit.answer(key, String(fp), a.option);
        } else if (Number.isInteger(a.option)) r = await deps.answerer.permission(key, String(fp ?? ""), a.option);
        else if (Number.isInteger(a.menu)) r = await deps.answerer.menu(key, String(fp ?? ""), a.menu);
        else if (a.dismiss === true) r = await deps.answerer.dismiss(key, String(fp ?? ""));
        else {
          const ask = askFromInput(records[key] && records[key].ask);
          if (!ask) throw new Error("Answer this one in the terminal.");
          r = await deps.answerer.question(key, String(fp ?? ""), ask, a.answers);
        }
        // "No" on a permission ends the turn with no PostToolUse or Stop, so needs-you is cleared here.
        if (r.moved && r.declined) deps.clearNeeds(key);
        // The feedback-draft card: the lane drafted it, so it hears what the user did with it (ruled 2026-11-11 10:23 AM CST).
        if (r.moved && r.card && deps.cardAnswered) deps.cardAnswered(key, r.card);
        return { ok: true, moved: r.moved };
      } catch (err) {
        return { ok: false, error: String(err && err.message || err) };
      } finally {
        deps.dialogChanged(key);
      }
    },

    setMode: wrap(async (key, mode) => {
      check(key);
      const r = await composer.setMode(key, mode);
      if (r.mode) deps.setLiveMode(key, r.mode);
      if (!r.ok) throw new Error("Could not switch the mode; it is now " + (r.mode || "unknown") + ".");
      return { mode: r.mode };
    }),

    // The user's model pick: a request the lanes watchdog runs when the lane is idle (main.js requestModel). Never a restart here.
    setModel: wrap(async (key, model) => {
      check(key);
      return deps.requestModel(key, model);
    }),

    // Lock the lane to the model it runs now, or unlock (his click; main.js setModelPin).
    setModelPin: wrap(async (key, lock) => {
      check(key);
      return deps.setModelPin(key, !!lock);
    }),

    // ---------- attachments ----------
    // Each answer carries the copy's file id too (chatfiles.js idFor), so his bubble can draw it before the transcript has it.
    pickFiles: wrap(async () => {
      const { dialog, BrowserWindow } = require("electron");
      const r = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), { properties: ["openFile", "multiSelections"] });
      if (r.canceled) return { paths: [] };
      const paths = r.filePaths.map(uploads.copyIn);
      return { paths, ids: paths.map((p) => fileId(p)) };
    }),
    attachPath: wrap(async (p) => attached(uploads.copyIn(p))),
    attachBlob: wrap(async (name, bytes) => attached(uploads.saveBlob(name, bytes))),

    // ---------- voice dictation ----------
    // A recording the page made (a WAV; lib/dictate.js) → { text }: its words, for the draft. Sends nothing to any agent.
    transcribe: wrap(async (bytes) => {
      if (!deps.dictate || !deps.dictate.on) throw new Error("Dictation is off on this Mac.");
      return { text: await deps.dictate.transcribe(bytes) };
    }),

    // ---------- broadcast ----------
    // onEach(key, result) (the account switch only, account.js): told as each lane's send finishes, so a lane that
    // already got the note stops showing "Sending…" while the rest are still being typed.
    // Every broadcast is a button's send: opts.button names it (the card, or "Broadcast"); the stored text stays untagged.
    // The doors pass (kind, text, keys, opts); the account switch passes onEach fourth and opts fifth.
    broadcast: wrap(async (kind, text, keys, a, b2) => {
      const onEach = typeof a === "function" ? a : null, opts = a && typeof a === "object" ? a : b2;
      const button = Button.clean(opts && opts.button) || Button.of("broadcast");
      const body = String(text ?? "").trim();
      if (!body) throw new Error("Nothing to send.");
      // The account switch only: one agent's own text (its note naming its background tasks). A function, so no door's
      // arguments can carry it; the stored text stays the shared one.
      const textOf = opts && typeof opts.textOf === "function" ? opts.textOf : null;
      const bodyFor = (key) => { let t = ""; try { t = String((textOf && textOf(key)) ?? "").trim(); } catch { t = ""; } return t || body; };
      const list = [...new Set(Array.isArray(keys) ? keys : [])].filter(validKey);
      if (!list.length) throw new Error("Tick at least one agent.");
      const b = { id: Date.now().toString(36), kind: BROADCAST_KINDS.has(kind) ? kind : "free", text: body, at: Date.now(), keys: list, results: {} };
      b.clear = !!(opts && opts.clear === true) && b.kind !== "hold"; // "Clear when done": the switch alone decides (lib/broadcast.js clearsOn)
      // One at a time: each send reads that pane's screen first, then types. An Update relaunch waits while any runs.
      broadcasting++;
      try { for (const key of list) {
        try { check(key); await composer.sendText(key, bodyFor(key), { interrupt: b.kind === "hold", button }); b.results[key] = "sent"; sentByHim(key); } catch (e) { b.results[key] = String(e && e.message || e); }
        if (typeof onEach === "function") { try { onEach(key, b.results[key]); } catch { /* the card's own bookkeeping */ } }
      } } finally { broadcasting--; }
      store.set("broadcasts", [b, ...(store.get("broadcasts") || [])].slice(0, MAX_BROADCASTS));
      return { broadcast: summarize(b) };
    }),
    broadcasting: () => broadcasting > 0,
    wrapClears,
    broadcasts: () => (store.get("broadcasts") || []).filter((b) => !isSwitchNote(b)).slice(0, 5).map(summarize),
    // The user's dismiss of a broadcast's pill (key null) or the user's opening one recipient's thread, kept on the broadcast so
    // the Mac and the phone agree (the user's 11:38 AM CST report, 2026-11-11: a Mac dismiss stayed on the phone).
    broadcastSeen: (id, key) => {
      const list = store.get("broadcasts") || [], b = list.find((x) => x.id === id);
      if (!b) return;
      if (key == null) b.dismissed = true;
      else if (b.keys.includes(key) && !(b.seen || []).includes(key)) b.seen = [...(b.seen || []), key];
      else return;
      store.set("broadcasts", list);
      if (deps.changed) deps.changed(); // a linked Mac's view of these rows drops the mark too (the link add-on reads it with this push)
    },
  };

  // The app window's door. Handlers look the function up at call time, so both doors always run the same one.
  ipc.handle("cr:send", (_e, ...a) => api.send(...a));
  ipc.handle("cr:stop", (_e, ...a) => api.stop(...a));
  ipc.handle("cr:background", (_e, ...a) => api.background(...a));
  ipc.handle("cr:clear-box", (_e, ...a) => api.clearBox(...a));
  ipc.handle("cr:clear-lane", (_e, ...a) => api.clearLane(...a));
  ipc.handle("cr:unhold-clear", (_e, ...a) => api.unholdClear(...a));
  ipc.handle("cr:restart-agent", (_e, ...a) => api.restartAgent(...a));
  ipc.handle("cr:reconnect-tools", (_e, ...a) => api.reconnectTools(...a));
  ipc.handle("cr:answer", async (e, ...a) => {
    if (!deps.fromApp(e)) return { ok: false, error: "Not from the app window." };
    return api.answer(...a);
  });
  ipc.handle("cr:set-mode", (_e, ...a) => api.setMode(...a));
  ipc.handle("cr:set-model", (_e, ...a) => api.setModel(...a));
  ipc.handle("cr:set-model-pin", (_e, ...a) => api.setModelPin(...a));
  ipc.handle("cr:pick-files", () => api.pickFiles());
  ipc.handle("cr:attach-path", (_e, ...a) => api.attachPath(...a));
  ipc.handle("cr:attach-blob", (_e, ...a) => api.attachBlob(...a));
  ipc.handle("cr:transcribe", (_e, ...a) => api.transcribe(...a));
  ipc.handle("cr:broadcast", (_e, ...a) => api.broadcast(...a));
  ipc.handle("cr:broadcasts", () => api.broadcasts());
  ipc.handle("cr:broadcast-seen", (_e, ...a) => api.broadcastSeen(...a));

  return api;
}

module.exports = { registerActions };
