"use strict";
// Answers a permission or question dialog by keystrokes, only on the user's click in the app window
// (actions.js checks the sender). Before the first key the screen must still show the SAME dialog the
// card showed (its fingerprint); between keys the screen is re-read and each step must have landed, else
// nothing more is sent. Never answers on a timer, never picks a default.

const { PaneLocks } = require("./panelock");
const { literalKeys } = require("../lib/prompt");
const { parseDialog, fingerprint, tabsFit, screenShows, planAnswers, planRefusal, reviewMatches, otherShows, tickedMatches } = require("../lib/dialog");

class AnswerError extends Error {}
const CHANGED = "The prompt changed. Look again.";
const PARTWAY = "The prompt did not move as expected, so nothing more was sent. Finish it in the terminal.";
// A click whose key did not land (ruled 2026-12-08 10:59 AM CST: an approve could look answered while the agent waited).
const MISSED = "Didn't land — tap again.";

class Answerer {
  // run(args) → Promise<stdout> runs tmux; sleep(ms) → Promise.
  // locks: the PaneLocks main shares with the composer, so an answer never interleaves with a send's keys.
  // beat: how long a prompt still on screen after its key gets before it counts as missed.
  constructor({ run, session = "cc", sleep = (ms) => new Promise((r) => setTimeout(r, ms)), settle = 400, beat = 1200, locks = new PaneLocks() }) {
    this.run = run;
    this.session = session;
    this.sleep = sleep;
    this.settle = settle;
    this.beat = beat;
    this.locks = locks;
  }

  target(key) { return `=${this.session}:=${key}`; }

  capture(key) { return this.run(["capture-pane", "-p", "-t", this.target(key)]); }

  async read(key) {
    return parseDialog(await this.capture(key));
  }

  // After the one key that answers (a digit, a menu's Enter): the prompt must leave. Still the same prompt after a beat →
  // the key once more, but only when the pane reads exactly as it did before the key (nothing happened, so the second key
  // cannot answer a new prompt that merely looks the same); still there → MISSED, so the card never looks answered while
  // the agent waits. before: the pane's text just before the key. → the dialog now on screen (null: none).
  async left(key, fp, before, again) {
    let screen = await this.capture(key);
    if (fingerprint(parseDialog(screen)) !== fp) return parseDialog(screen);
    await this.sleep(this.beat);
    screen = await this.capture(key);
    if (fingerprint(parseDialog(screen)) !== fp) return parseDialog(screen);
    if (screen !== before) throw new AnswerError(MISSED);
    await again();
    let d = await this.read(key);
    if (fingerprint(d) !== fp) return d;
    await this.sleep(this.beat);
    d = await this.read(key);
    if (fingerprint(d) !== fp) return d;
    throw new AnswerError(MISSED);
  }

  async keys(key, list) {
    for (const k of list) {
      if (k.literal !== undefined) { for (const args of literalKeys(this.target(key), k.literal)) await this.run(args); }
      else await this.run(["send-keys", "-t", this.target(key), k.key]);
    }
    await this.sleep(this.settle);
  }

  exclusive(key, fn) {
    return this.locks.with(key, "answer", fn, (what) =>
      new AnswerError(what === "answer" ? "Still answering the last click." : "A message is still being typed there. Nothing was sent."));
  }

  // Permission dialog: option n (1–9) by its digit, which picks it at once. The answers' review screen is answered the
  // same way (its card is permission-shaped, lib/dialog.js cardFor): 1 submits, Cancel declines the whole ask.
  permission(key, fp, n) {
    return this.exclusive(key, async () => {
      let before = await this.capture(key), shown = fp; // shown: the prompt the digit answers
      const d = parseDialog(before);
      if (!d || (d.kind !== "permission" && d.kind !== "review") || fingerprint(d) !== fp) throw new AnswerError(CHANGED);
      const opt = d.options.find((o) => o.n === n);
      if (!opt) throw new AnswerError(CHANGED);
      // A key first (the feedback card's Dismiss: Esc back to the card whose 0 dismisses, lib/dialog.js), then the digit
      // only once the screen shows that card offering it.
      if (opt.via) {
        await this.keys(key, [{ key: opt.via }]);
        before = await this.capture(key);
        const mid = parseDialog(before);
        if (!mid || !mid.card || !mid.options.some((o) => o.n === n && !o.via)) throw new AnswerError(CHANGED);
        shown = fingerprint(mid);
      }
      await this.keys(key, [{ literal: String(n) }]);
      const after = await this.left(key, shown, before, () => this.keys(key, [{ literal: String(n) }]));
      const label = opt.label;
      return { moved: fingerprint(after) !== shown, declined: /^(no\b|cancel$)/i.test(label), ...(d.card ? { card: label } : {}) };
    });
  }

  // A menu with no numbers: option i (0-based) by the arrow keys, then Enter only once ❯ sits on it.
  menu(key, fp, i) {
    return this.exclusive(key, async () => {
      const d = await this.read(key);
      if (!d || d.kind !== "menu" || fingerprint(d) !== fp || !(i >= 0 && i < d.options.length)) throw new AnswerError(CHANGED);
      const delta = i - d.cursor;
      if (delta) await this.keys(key, Array.from({ length: Math.abs(delta) }, () => ({ key: delta > 0 ? "Down" : "Up" })));
      const before = await this.capture(key), on = parseDialog(before);
      if (!on || on.kind !== "menu" || fingerprint(on) !== fp || on.cursor !== i) throw new AnswerError(PARTWAY);
      await this.keys(key, [{ key: "Enter" }]);
      const after = await this.left(key, fp, before, () => this.keys(key, [{ key: "Enter" }]));
      return { moved: fingerprint(after) !== fp, declined: false };
    });
  }

  // AskUserQuestion: ask = askFromInput(tool_input), fp = the fingerprint of question 1 as the card saw it.
  question(key, fp, ask, answers) {
    const plan = planAnswers(ask, answers);
    if (!plan) return Promise.reject(new AnswerError(planRefusal(ask, answers)));
    return this.exclusive(key, async () => {
      let d = await this.read(key);
      if (!d || fingerprint(d) !== fp || !tabsFit(d, ask) || !screenShows(d, ask[0], { fresh: true, ask })) throw new AnswerError(CHANGED);
      for (let i = 0; i < plan.steps.length; i++) {
        const s = plan.steps[i];
        if (i > 0 && !screenShows(d, s.q, { fresh: true, ask })) throw new AnswerError(PARTWAY);
        await this.keys(key, s.keys);
        if (s.confirm) {
          d = await this.read(key);
          const ok = s.confirm.ticked ? tickedMatches(d, s.confirm.ticked) : otherShows(d, s.confirm);
          if (!ok || !screenShows(d, s.q, { ask })) throw new AnswerError(PARTWAY);
          await this.keys(key, [{ key: s.then }]);
        }
        d = await this.read(key);
      }
      // 2.1.339's lone multiSelect question has no review: Right put ❯ on its Submit row; Enter sends, only while the
      // same question still shows exactly the planned ticks (lib/dialog.js onSubmit).
      if (plan.review && ask.length === 1 && d && d.kind === "question" && d.layout === "ask") {
        const s = plan.steps[0];
        if (!d.onSubmit || !tickedMatches(d, s.confirm.ticked) || !screenShows(d, s.q, { ask })) throw new AnswerError(PARTWAY);
        await this.keys(key, [{ key: "Enter" }]);
        d = await this.read(key);
      } else if (plan.review) {
        if (!reviewMatches(d, plan)) throw new AnswerError(PARTWAY);
        await this.keys(key, [{ literal: "1" }]);
        d = await this.read(key);
      }
      return { moved: !d || (d.kind !== "question" && d.kind !== "review") };
    });
  }

  // The card's Dismiss: Esc cancels the whole question, as its own footer says ("Esc to cancel"). Only on the same
  // question the card showed, still unanswered; the agent is told the user declined and its turn ends.
  dismiss(key, fp) {
    return this.exclusive(key, async () => {
      const d = await this.read(key);
      if (!d || d.kind !== "question" || fingerprint(d) !== fp) throw new AnswerError(CHANGED);
      await this.run(["send-keys", "-t", this.target(key), "Escape"]);
      await this.sleep(this.settle);
      const after = await this.read(key);
      const moved = !after || (after.kind !== "question" && after.kind !== "review");
      return { moved, declined: moved };
    });
  }
}

module.exports = { Answerer, CHANGED, MISSED };
