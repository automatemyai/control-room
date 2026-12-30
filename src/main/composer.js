"use strict";
// Every keystroke the app sends to a pane goes through here, and only on the user's click or Enter.
// Panes are addressed by session and window NAME (`=cc:=E`), never by %pane id. Before typing, the pane's
// screen must show Claude Code's input box, empty; before pressing Enter, it must show the box holding the
// typed text. A dialog or menu on screen (permission prompt, question, trust prompt) stops the send, so
// no path here can approve or answer anything. The screen is re-read before EVERY typed chunk and line break:
// a dialog can open mid-typing, and a digit typed into it picks an option at once (SPEC phase 3).
// A send that stops partway takes back what its own keys typed, by Backspace alone (never Esc or Ctrl+C, which stop a
// busy lane's turn), re-reading the box between keys; what it cannot take back it remembers, for "Clear the box".

const { inputBox, tailOurs, modeFromScreen, keystrokesFor, dropInvisible, literalKeys, boxCap, mayScroll, rowsAtLeast, ourPart, wholeIn, asWords, quitWord, menuPick, picksIt, piecesOf } = require("../lib/prompt");
const { PaneLocks } = require("./panelock");
const Button = require("../lib/buttontag");
const LongMsg = require("../lib/longmsg");

const MAX_TEXT = 100000;
const TYPE_CHUNK = 40, TYPE_PAUSE_MS = 30; // measured 2026-11-05: 1,200 characters arrive whole, never as a paste
const MODES_TOGGLE = ["auto", "acceptEdits"];
// The screen may lag our keys: a box showing a strict prefix of what we typed is re-read up to this many times.
const DRAW_TRIES = 10, DRAW_PAUSE_MS = 30;
// While typing, a box showing only the start of our text is waited for this long (ruled 2026-11-06 1:03 PM CST: a
// lane just out of a compact drew more than 300 ms behind; the send stopped, its text erased cleanly, nothing foreign).
// A dialog still stops at the first read. Other text is re-read for SETTLE_MS first, sending nothing meanwhile: a busy
// lane's screen caught mid-redraw showed one of our lines twice as its box scrolled (ruled 2026-11-10 10:28 AM CST,
// lane A, stop log "box 180 ours 143 same 142"; cause inferred from the lengths, not reproduced).
const LAG_MS = 3000;
const SETTLE_MS = 300;
const CLIP_SETTLE_MS = 1000; // a clipped box's visible start, unchanged this long, counts (stillOurs)
const NOTE_WAIT_MS = 15000;
// Taking typed text back: at most this many Backspaces between two reads of the box, never past a line break, each
// its own key press a few ms apart (a burst could arrive as one paste).
const ERASE_BATCH = 20, ERASE_PAUSE_MS = 8;
const PROMPT_OPENED = "Not sent: a prompt opened while typing.";
// Starts like the prompt refusal, so the page holds the user's draft and sends it once the card is gone (compose.js PROMPT_REFUSAL).
const CARD_OPEN = "A prompt or menu is open. It is a card above its input box: answer it here or in the terminal. Nothing was sent.";
const BOX_CHANGED = "Not sent: its input box changed while typing.";
// Its start left the box while typing (sent on its own, or cleared): what may have gone out cannot be taken back.
const START_LOST = "Not sent whole: the start of it left its input box while typing, so it may have gone out cut short. The rest was not sent.";
const LEFT_IN_BOX = " Part of it may still be in its input box in the terminal.";
const BOX_TAKEN = "Its input box already has text in it. Nothing was sent.";
const BUSY_BOX = "Its input box has text in it and it is working, so it can't be cleared yet. Nothing was sent.";
const WIPE_FAILED = "Its input box didn't clear. Nothing was sent.";
const WIPE_WAIT_MS = 1500, WIPE_COOLDOWN_MS = 5000;
// backOut: at most this many Backspaces a call, and this many batches in a row the screen showed no change for.
const BACK_OUT_MAX = 4000, BACK_OUT_BLIND = 3;
// fitWindow: a lane's window with no terminal attached is this size (tmux's default-size, read live; this when it says
// nothing), and after a resize the box is waited for this long.
const STD_SIZE = [80, 24], FIT_WAIT_MS = 3000;
const CLEAR_STOPPED = "Not cleared: its input box changed while clearing. The rest is still there.";
const QUITS = (w) => `Not sent: "${w}" on its own closes the agent. Add another word and send it again.`;
const NOT_SUBMITTED = "Not sent: Enter did not take. The text is still in its input box: press Enter in the terminal, or clear the box.";
const STOP_WAIT_MS = 20000, STOP_PAUSE_MS = 150;
const NOT_STOPPED = "It didn't stop within 20 seconds of Esc. Nothing was sent. Press Stop again, or Esc in the terminal.";
const SUBMIT_WAIT_MS = 3000; // after Enter, the box must empty within this (2026-11-12 11:12 AM CST: F kept a long paste)
// A pane left in paste mode (a paste-start marker with no end, from whatever typed into it before: field report
// 2026-12-08, a keeper's lane): every key after it is swallowed into the unfinished paste, Enter too, and the lane looks
// idle with an empty box. One paste-end sequence (ESC [201~) closes it and the swallowed text appears in the box; on a
// box not in paste mode it does nothing (both measured 2026-12-08 on a scratch pane, Claude Code 2.1.283). But on 2.1.337 a
// paste-end on a box NOT in paste mode pastes the clipboard's picture as "[Image #N]" (measured 2026-12-08 2:11 PM CST,
// scratch pane: "abc" → "abc[Image #1]"): sent before every send, it glued his clipboard screenshot to each message and
// broke its send. So it is never sent: a stuck paste now stops the send as "input box changed" (nothing glued, nothing sent).
const PASTE_END = ["1b", "5b", "32", "30", "31", "7e"];
const graphemesOf = (s) => Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s), (g) => g.segment);

// clearable: the box holds only what Switchboard typed (or the start of it): the page offers "Clear the box".
class SendError extends Error {
  constructor(message, { clearable = false } = {}) { super(message); if (clearable) this.clearable = true; }
}

class Composer {
  // run(args) → Promise<stdout> runs tmux; sleep(ms) → Promise; busy(key) → "busy" | other string | null,
  // Claude Code's own session status (null: unknown, so the screen decides).
  // locks: the PaneLocks main shares with the answerer (one typer per pane).
  // onCard(key): a digit card refused a send (main makes it the lane's needs-you, so its card shows and can be answered).
  // saveLong(name, bytes) → path: a message longer than LongMsg.LONG_AT is saved there and only a line naming it is typed
  // (main: uploads.saveBlob; null types everything, as tests do).
  constructor({ run, session = "cc", sleep = (ms) => new Promise((r) => setTimeout(r, ms)), busy = () => null, locks = new PaneLocks(), stopLog = null, onCard = null, saveLong = null }) {
    this.run = run;
    this.saveLong = saveLong;
    this.onCard = onCard;
    this.stopLog = stopLog; // a file path: noteMiss appends there (main only; tests leave it null)
    this.statusOf = busy;
    this.session = session;
    this.sleep = sleep;
    this.locks = locks;
    this.ours = new Map(); // key -> what our keys put in its box that is still there (in memory only)
    this.wiped = new Map(); // key -> when wipe last pressed Ctrl+C there (ms)
  }

  target(key) { return `=${this.session}:=${key}`; }

  async box(key) {
    const screen = await this.run(["capture-pane", "-p", "-e", "-t", this.target(key)]);
    return { ...inputBox(screen), mode: modeFromScreen(screen), screen };
  }

  // The box's height cap for this pane (prompt.js boxCap); null when tmux does not say.
  async capOf(key) {
    try { return boxCap(parseInt(await this.run(["display-message", "-p", "-t", this.target(key), "#{pane_height}"]), 10)); } catch { return null; }
  }

  // The pane's width in columns (prompt.js rowsAtLeast); null when tmux does not say.
  async widthOf(key) {
    try { const w = parseInt(await this.run(["display-message", "-p", "-t", this.target(key), "#{pane_width}"]), 10); return w > 0 ? w : null; } catch { return null; }
  }

  // what: "send" (the user's message, Stop, a mode change), "note" (the run note to the lane, runnotes.js) or "agent" (another
  // agent's message, typeAgentLine). The user's send that meets a note or an agent's message being typed waits for it (a
  // line or two; a long one goes as a file), never refused for it (his 12-19 11:41 PM CST: "Still sending the last
  // message" while a keeper's message was being typed).
  async exclusive(key, fn, what = "send") {
    const waitsFor = (h) => h === "note" || h === "agent";
    for (let i = 0; what === "send" && waitsFor(this.locks.held.get(key)) && i < NOTE_WAIT_MS / 100; i++) await this.sleep(100);
    return this.locks.with(key, what, fn, (held) =>
      new SendError(held === "answer" ? "Still answering its prompt. Nothing was sent." : held === "note" ? "Still telling it how a run went. Nothing was sent."
        : held === "agent" ? "Still typing another agent's message to it. Nothing was sent." : "Still sending the last message."));
  }

  // Before every chunk: the box must be on screen (no dialog) and hold exactly what we typed so far — all of it, or, once
  // the box is at its height cap and scrolled to the cursor, the end of it (prompt.js mayScroll / ourPart).
  // view: { cap, tallest } for this send. → null (go on), "prompt" (no box: a dialog or menu took the screen) or
  // "changed" (other text in the box).
  // A stopped send, for the next look (2026-11-06 2:18 PM CST: one stopped that no test reproduces): lengths and counts
  // only, never the text, one line per stop in stopLog (main: ~/.control-room/composer-stops.log, 0600).
  noteMiss(b, typed, view, lag, reads, kind = lag ? "lag" : "other") {
    const ours = typed.replace(/\s+/g, "");
    let same = 0; while (same < b.typed.length && b.typed[same] === ours[same]) same++;
    const line = `${new Date().toISOString()} ${kind} rows ${b.rows} hidden ${b.hidden || 0} cap ${view.cap} tallest ${view.tallest} box ${b.typed.length} ours ${ours.length} same ${same} reads ${reads}\n`;
    if (this.stopLog) try { require("fs").appendFileSync(this.stopLog, line, { mode: 0o600 }); } catch { /* best effort */ }
  }
  notePrompt(typed, view, reads, card) {
    const line = `${new Date().toISOString()} prompt${card ? " card" : ""} cap ${view.cap} tallest ${view.tallest} ours ${typed.replace(/\s+/g, "").length} reads ${reads}\n`;
    if (this.stopLog) try { require("fs").appendFileSync(this.stopLog, line, { mode: 0o600 }); } catch { /* best effort */ }
  }
  noteStop(kind, ms) {
    if (this.stopLog) try { require("fs").appendFileSync(this.stopLog, `${new Date().toISOString()} stop-${kind} ms ${ms}\n`, { mode: 0o600 }); } catch { /* best effort */ }
  }

  // A clipped box (a tall card above it pushed its last rows below the pane, prompt.js inputBox) shows only the start of
  // our text: that start, unchanged for CLIP_SETTLE_MS, counts; the rest cannot be read (ruled 2026-11-10 9:39 PM CST,
  // H's run note: "box 65 ours 74", the 9 missing characters on the box's hidden second row).
  async stillOurs(key, typed, view) {
    let held = null, heldAt = 0, gone = 0, lost = 0;
    for (let i = 0; ; i++) {
      const b = await this.box(key);
      // No box: a digit card stops at once; otherwise re-read for SETTLE_MS, sending nothing, so one frame caught
      // mid-redraw is not "a prompt opened" (field report 2026-12-08). Logged like a changed box: lengths only.
      if (!b.found) {
        // The screen's last box rows are the end of what we typed: our box, whatever the text quotes (prompt.js tailOurs).
        if (!b.card && tailOurs(b.screen, typed)) { gone = 0; return null; }
        if (b.card || ++gone * DRAW_PAUSE_MS >= SETTLE_MS) { this.notePrompt(typed, view, i + 1, !!b.card); return "prompt"; }
        await this.sleep(DRAW_PAUSE_MS);
        continue;
      }
      gone = 0;
      const at = ourPart(b.typed, typed, mayScroll(b, view.cap, view.tallest, rowsAtLeast(typed, view.width)), Infinity, b.rows);
      // Its end matches: the box must also still hold its start (wholeIn), or the start left it (sent on its own, or gone).
      if (at && at.k === typed.length && wholeIn(b, typed, view.cap, view.width, view.tallest)) { view.tallest = Math.max(view.tallest, b.rows); return null; }
      if (at && at.k === typed.length) {
        if (++lost * DRAW_PAUSE_MS >= SETTLE_MS) { this.noteMiss(b, typed, view, false, i + 1, "lost"); return "lost"; }
        await this.sleep(DRAW_PAUSE_MS);
        continue;
      }
      lost = 0;
      if (at && b.clipped && at.m > 0) {
        if (held !== b.typed) { held = b.typed; heldAt = i; }
        else if ((i - heldAt) * DRAW_PAUSE_MS >= CLIP_SETTLE_MS) return null;
      }
      if (i >= (at ? LAG_MS : SETTLE_MS) / DRAW_PAUSE_MS) { this.noteMiss(b, typed, view, !!at, i + 1); return "changed"; }
      await this.sleep(DRAW_PAUSE_MS); // still drawing our last keys
    }
  }

  // Takes back `text` (what our keys typed, still in the box) from its end, by Backspace alone: never Esc, Ctrl+C,
  // Ctrl+U, Enter or a digit. Before every batch the box is re-read and must show only our text, or the start of it (a
  // scrolled box: a run of it) and must have caught up with our last batch; a batch never reaches past the line it is
  // on, so what it removes was on screen. A dialog, other text, or a screen that stops following → not one more key.
  // → { cleared, ours }: ours, the box showed only our text at the last read. Keeps this.ours[key] at what is left.
  async erase(key, text, cap, width = null) {
    const t = this.target(key), nonSpace = (s) => s.replace(/\s+/g, "").length;
    let left = null, prev = text, tallest = 0, waits = 0, ours = false, gone = 0;
    for (;;) {
      const b = await this.box(key);
      if (!b.found) { // as stillOurs: a card stops at once, a missing box is re-read for SETTLE_MS first (no key meanwhile)
        if (b.card || ++gone * DRAW_PAUSE_MS >= SETTLE_MS) break;
        await this.sleep(DRAW_PAUSE_MS);
        continue;
      }
      gone = 0;
      if (!tallest) tallest = b.rows; // a box only shrinks while we erase: one shorter than at the start is not scrolled
      const at = ourPart(b.typed, text, mayScroll(b, cap, tallest, rowsAtLeast(left ?? text, width)), nonSpace(prev), b.rows);
      if (!at) { ours = false; break; }
      ours = true;
      // A clipped box hides its end: there only our own Backspaces shrink what is left, never a shorter screen (the
      // 9:39 PM stop erased the hidden row while counting it gone, and stopped with 57 characters left). The box was
      // empty before our keys, so what those Backspaces reach off screen is ours too.
      if (b.clipped && at.m < nonSpace(left ?? text)) { if (left === null) left = text; }
      else if (left === null || at.m < nonSpace(left)) left = text.slice(0, at.k); // (what the screen shows is the most left)
      else if (at.m > nonSpace(left)) { // the screen has not shown our last Backspaces yet
        if (++waits > DRAW_TRIES) break;
        await this.sleep(DRAW_PAUSE_MS);
        continue;
      }
      waits = 0;
      this.ours.set(key, left);
      if (!b.typed && !nonSpace(left)) { // nothing left on screen; blank lines or spaces we typed go too
        for (let i = 0; i < left.length; i++) await this.run(["send-keys", "-t", t, "BSpace"]);
        this.ours.delete(key);
        return { cleared: true, ours: true };
      }
      const nl = left.lastIndexOf("\n");
      const tail = nl === left.length - 1 ? ["\n"] : graphemesOf(left.slice(Math.max(nl + 1, left.length - 200)));
      const n = Math.min(ERASE_BATCH, tail.length);
      for (let i = 0; i < n; i++) {
        if (i) await this.sleep(ERASE_PAUSE_MS);
        await this.run(["send-keys", "-t", t, "BSpace"]);
      }
      prev = left;
      left = left.slice(0, left.length - tail.slice(-n).join("").length);
      this.ours.set(key, prev); // until the screen shows them gone, the record keeps the larger
      await this.sleep(DRAW_PAUSE_MS);
    }
    return { cleared: false, ours };
  }

  // "Clear the box" (the user's click, either door): takes back what Switchboard typed into this box and left there, by
  // Backspace; any other text, by wipe (one Ctrl+C on an idle agent) or backOut (Backspace on a working one).
  clearBox(key) {
    return this.exclusive(key, async () => {
      const b = await this.readyBox(key);
      if (b.empty) { this.ours.delete(key); return { ok: true }; }
      const text = this.ours.get(key), cap = await this.capOf(key), width = await this.widthOf(key);
      if (!text || !ourPart(b.typed, text, mayScroll(b, cap, 0, rowsAtLeast(text, width)))) { await this.clearOther(key); return { ok: true }; }
      const r = await this.erase(key, text, cap, width);
      if (!r.cleared) throw new SendError(CLEAR_STOPPED, { clearable: r.ours });
      return { ok: true };
    });
  }

  // A lane's window left wider or taller than the rest (ruled 2026-11-13 3:50 PM CST: lane A at 200x49, the others
  // 80x24): Claude Code 2.1.322 then draws a diff side panel and a box inputBox cannot find, so every send read as "a
  // prompt is open" and was held with nothing to answer. Sets the window back to tmux's default size. No key is sent.
  // Never while a terminal is attached to the session (its size is that terminal's). → true when it resized.
  async fitWindow(key) {
    try {
      const t = this.target(key);
      const [w, h, attached] = String(await this.run(["display-message", "-p", "-t", t, "#{window_width} #{window_height} #{session_attached}"])).trim().split(/\s+/).map(Number);
      if (!(w > 0) || !(h > 0) || attached !== 0) return false;
      const m = /^(\d+)x(\d+)$/.exec(String(await this.run(["show-options", "-gv", "default-size"]).catch(() => "")).trim());
      const [sw, sh] = m ? [Number(m[1]), Number(m[2])] : STD_SIZE;
      if (w === sw && h === sh) return false;
      await this.run(["resize-window", "-t", t, "-x", String(sw), "-y", String(sh)]);
      await this.run(["set-option", "-wu", "-t", t, "window-size"]); // resize-window pins the size: back to automatic
      return true;
    } catch { return false; }
  }

  async readyBox(key) {
    let b = await this.box(key);
    if (!b.found && !b.card && await this.fitWindow(key)) {
      for (let i = 0; i * DRAW_PAUSE_MS < FIT_WAIT_MS && !b.found && !b.card; i++) { await this.sleep(DRAW_PAUSE_MS); b = await this.box(key); }
    }
    if (!b.found && b.card) {
      if (this.onCard) this.onCard(key);
      throw new SendError(CARD_OPEN);
    }
    if (!b.found) throw new SendError("A prompt or menu is open. Nothing was sent.");
    return b;
  }

  // Stop (and the Hold broadcast): when a turn is running, press Esc once and wait for it to stop before
  // typing. Esc is never pressed on an idle agent, where a second Esc would open Claude Code's rewind menu.
  // Running = Claude Code's session status says "busy"; only when it says nothing, the screen's
  // "esc to interrupt" hint (gone under a custom status line).
  async running(key) {
    let st = null;
    try { st = this.statusOf(key); } catch { st = null; }
    if (typeof st === "string") return st === "busy";
    return /esc to interrupt/i.test(await this.run(["capture-pane", "-p", "-t", this.target(key)]));
  }

  // Empties a box holding text, whoever typed it: ONE Ctrl+C, only on an idle agent with text in its box (the user
  // 2026-11-12 1:31 PM CST: the user never types in tmux, so text left there is never the user's draft). Measured 2026-11-12 in a
  // scratch pane: one Ctrl+C on an idle box holding two lines (with "\ufffd" marks) empties it and shows "Press Ctrl-C
  // again to exit", so a second press would quit Claude Code: never pressed twice, never on an empty box. A running
  // turn would stop on Ctrl+C: refused. Caller holds the pane lock and has read b (found, not empty).
  async wipe(key) {
    if (await this.running(key)) throw new SendError(BUSY_BOX, { clearable: true }); // it started working since the caller looked
    // Two presses inside Claude Code's "again to exit" window would quit the lane: one press per pane per COOLDOWN.
    const last = this.wiped.get(key) || 0;
    if (Date.now() - last < WIPE_COOLDOWN_MS) throw new SendError(WIPE_FAILED);
    this.wiped.set(key, Date.now());
    await this.run(["send-keys", "-t", this.target(key), "C-c"]);
    for (let i = 0; i * DRAW_PAUSE_MS < WIPE_WAIT_MS; i++) {
      await this.sleep(DRAW_PAUSE_MS);
      const b = await this.box(key);
      if (!b.found) throw new SendError("A prompt or menu is open. Nothing was sent.");
      if (b.empty) { this.ours.delete(key); return; }
    }
    throw new SendError(WIPE_FAILED);
  }

  // Empties a WORKING agent's box of text Switchboard has no record of (ruled 2026-11-13 3:48 PM CST: lane A's box
  // had text, the send was refused and nothing offered to clear it). Same ruling as wipe (never the user's draft), but Ctrl+C
  // would stop the turn, so Backspace alone, as erase does: the box re-read before every batch, a batch no longer than
  // the characters it shows, a dialog → not one more key. Blank space shows no change when it goes, so a batch may
  // follow an unchanged screen, BACK_OUT_BLIND times in a row at most. Caller holds the pane lock.
  async backOut(key) {
    const t = this.target(key);
    const press = async (n) => { for (let i = 0; i < n; i++) { if (i) await this.sleep(ERASE_PAUSE_MS); await this.run(["send-keys", "-t", t, "BSpace"]); } };
    let prev = null, waits = 0, blind = 0;
    for (let keys = 0; keys < BACK_OUT_MAX;) {
      const b = await this.box(key);
      if (!b.found) throw new SendError("A prompt or menu is open. Nothing was sent.");
      if (b.empty) { await press(Math.min(ERASE_BATCH, b.rows - 1)); this.ours.delete(key); return; } // blank lines left behind
      const sig = `${b.rows}:${b.typed}`;
      if (sig === prev) {
        if (++waits <= DRAW_TRIES) { await this.sleep(DRAW_PAUSE_MS); continue; } // the screen may lag our keys
        if (++blind > BACK_OUT_BLIND) break;
      } else blind = 0;
      waits = 0; prev = sig;
      const n = Math.min(ERASE_BATCH, b.typed.length || 1); // a box holding only an image chip: one key at a time
      await press(n); keys += n;
      await this.sleep(DRAW_PAUSE_MS);
    }
    throw new SendError(WIPE_FAILED, { clearable: true });
  }

  // Text in the box that is not ours: wipe on an idle agent, backOut on a working one.
  async clearOther(key) { return (await this.running(key)) ? this.backOut(key) : this.wipe(key); }

  // → true when its Esc ended a running turn, false when nothing was running (no key pressed).
  async interrupt(key) {
    const running = () => this.running(key);
    if (!(await running())) return false;
    await this.run(["send-keys", "-t", this.target(key), "Escape"]);
    // STOP_WAIT_MS, not 6 s (2026-12-07 8:30 AM CST: C's Esc took, but on a Mac at load 40 its session read idle only
    // after the 6 s wait, so a working Stop said it failed). One line per slow or missed stop in stopLog: wait only.
    const began = Date.now();
    for (let i = 0; i * STOP_PAUSE_MS < STOP_WAIT_MS; i++) {
      await this.sleep(STOP_PAUSE_MS);
      if (!(await running())) {
        if (i * STOP_PAUSE_MS >= 3000) this.noteStop("slow", Date.now() - began);
        return true;
      }
    }
    this.noteStop("missed", Date.now() - began);
    throw new SendError(NOT_STOPPED);
  }

  // Run in background (SPEC § Run in background): ONE Ctrl+B, only while a turn runs. send-keys hands it to the pane
  // itself, so tmux's own prefix never sees it. → true when pressed, false when nothing was running.
  background(key) {
    return this.exclusive(key, async () => {
      if (!(await this.running(key))) return false;
      await this.run(["send-keys", "-t", this.target(key), "C-b"]);
      return true;
    });
  }

  // The Stop button. Same Esc-and-wait as interrupt, one at a time per agent.
  stop(key) { return this.exclusive(key, () => this.interrupt(key)); }

  // Types text and presses Enter. Refuses when the prompt is not an empty input box.
  // opts.interrupt: stop the running turn first (otherwise Claude Code delivers it at the next step).
  // opts.note: the run note (runnotes.js), sent under its own lock name so the user's send waits for it; opts.agent: another
  // agent's message, the same.
  // A message longer than LongMsg.LONG_AT is saved as a file and only a line naming it is typed (longmsg.js).
  // opts.button: { name, his } (lib/buttontag.js): a button's pre-written text. 🚨 THE ONE DOOR that adds the tag line; no
  // feature builds the tag line itself (test/buttontag.test.js pins every send site).
  sendText(key, text, opts = {}) {
    const said = dropInvisible(text).replace(/\s+$/, "");
    if (!said.trim()) return Promise.reject(new SendError("Nothing to send."));
    if (quitWord(said)) return Promise.reject(new SendError(QUITS(said.trim())));
    let body = Button.tag(Button.clean(opts.button), said);
    if (body.length > MAX_TEXT) return Promise.reject(new SendError("Message is too long to type."));
    if (this.saveLong) {
      try { body = LongMsg.shorten(body, this.saveLong); } catch (e) { return Promise.reject(new SendError(`Not sent: it is long, and saving it as a file failed (${e && e.message || e}).`)); }
    }
    return this.exclusive(key, async () => {
      if (opts.interrupt) await this.interrupt(key);
      // opts.idleOnly (an agent's message over the link): refused once the lock is held if a turn is running, so it is never
      // typed into a turn another send started while it waited (SPEC: refused, never held or queued).
      if (opts.idleOnly && await this.running(key)) throw new SendError("it is working.");
      let before = await this.readyBox(key); // first: it may set the window's size back (fitWindow)
      const view = { cap: await this.capOf(key), width: await this.widthOf(key), tallest: 0 };
      if (!before.empty) {
        // Our own earlier send's leftovers on a working agent (the box shows what we typed, or the start of it): refused,
        // offering "Clear the box". Anything else is cleared first (wipe / backOut), then the message is typed.
        const mine = this.ours.get(key);
        const isMine = !!mine && !!ourPart(before.typed, mine, mayScroll(before, view.cap, 0, rowsAtLeast(mine, view.width)));
        const working = await this.running(key);
        if (working && isMine) throw new SendError(BOX_TAKEN, { clearable: true });
        if (working) await this.backOut(key); else await this.wipe(key);
        before = await this.readyBox(key);
        if (!before.empty) throw new SendError(BOX_TAKEN, { clearable: true });
      }
      this.ours.delete(key);
      const t = this.target(key);
      // Typed in small pieces with short pauses: one long burst reads as a paste to Claude Code, which kept only
      // its last 13 characters (2026-11-05 8:06 AM CST, lane A); a real paste is fenced as <pasted_content> and the
      // lane is told to distrust it, which the user's own words must never be.
      let typed = ""; // what our keys have put in the box so far
      const stop = async (why) => {
        const r = await this.erase(key, typed, view.cap, view.width).catch(() => ({ cleared: false, ours: false }));
        throw new SendError((why === "prompt" ? PROMPT_OPENED : why === "lost" ? START_LOST : BOX_CHANGED) + (r.cleared ? "" : LEFT_IN_BOX), { clearable: !r.cleared && r.ours });
      };
      const type = async (words) => {
        const pieces = [];
        for (const step of keystrokesFor(words)) {
          if (!step.literal) { pieces.push({ key: step.key, adds: "\n" }); continue; }
          for (const literal of piecesOf(step.literal, TYPE_CHUNK)) pieces.push({ literal });
        }
        for (let n = 0; n < pieces.length; n++) {
          if (n > 0) {
            const why = await this.stillOurs(key, typed, view);
            if (why) await stop(why);
          }
          const p = pieces[n];
          // Recorded before the key goes: a key that reaches the box always has its record (erase / clearBox).
          if (p.key) { this.ours.set(key, typed + p.adds); await this.run(["send-keys", "-t", t, p.key]); typed += p.adds; continue; }
          this.ours.set(key, typed + p.literal);
          for (const args of literalKeys(t, p.literal)) await this.run(args);
          typed += p.literal;
          if (n + 1 < pieces.length && pieces[n + 1].literal) await this.sleep(TYPE_PAUSE_MS);
        }
        await this.sleep(150);
        const why = await this.stillOurs(key, typed, view);
        if (why) await stop(why);
      };
      await type(asWords(body));
      // A lone /word no command is named by: Enter would run the menu's nearest one ("/compac" → /compact). Taken back and
      // typed as words instead.
      let words = false;
      if (/^\/\S+$/.test(body)) {
        const pick = menuPick((await this.box(key)).screen);
        if (pick !== null && !picksIt(pick, body)) {
          if (!(await this.erase(key, typed, view.cap, view.width)).cleared) throw new SendError(BOX_CHANGED + LEFT_IN_BOX, { clearable: true });
          typed = ""; words = true;
          await type(asWords(body, { command: false }));
        }
      }
      await this.run(["send-keys", "-t", t, "Enter"]);
      // Enter can be swallowed (F, 11:12 AM CST: a long message drawn as sent stayed in the box). Sent = the box
      // empties or leaves the screen; still our text after SUBMIT_WAIT_MS = not sent, kept clearable.
      for (let i = 0; ; i++) {
        const b = await this.box(key);
        if (!b.found && !b.card && tailOurs(b.screen, typed)) { if (i * DRAW_PAUSE_MS >= SUBMIT_WAIT_MS) throw new SendError(NOT_SUBMITTED, { clearable: true }); await this.sleep(DRAW_PAUSE_MS); continue; }
        if (!b.found || b.empty) break;
        if (!ourPart(b.typed, typed, mayScroll(b, view.cap, view.tallest, rowsAtLeast(typed, view.width)), Infinity, b.rows)) break;
        if (i * DRAW_PAUSE_MS >= SUBMIT_WAIT_MS) throw new SendError(NOT_SUBMITTED, { clearable: true });
        await this.sleep(DRAW_PAUSE_MS);
      }
      this.ours.delete(key);
      return { ok: true, ...(words ? { words: true } : {}) };
    }, opts.note ? "note" : opts.agent ? "agent" : "send");
  }

  // Shift+Tab until the footer shows the wanted mode (Claude Code cycles auto → manual → accept edits → plan).
  setMode(key, want) {
    if (!MODES_TOGGLE.includes(want)) return Promise.reject(new SendError("Unknown mode."));
    return this.exclusive(key, async () => {
      for (let i = 0; i < 5; i++) {
        const b = await this.readyBox(key);
        if (b.mode === want) return { ok: true, mode: want };
        await this.run(["send-keys", "-t", this.target(key), "BTab"]);
        await this.sleep(250);
      }
      const b = await this.box(key);
      return { ok: b.mode === want, mode: b.mode };
    });
  }

}

module.exports = { Composer, SendError, PROMPT_OPENED };
