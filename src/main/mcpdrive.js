"use strict";
// Connectors' Reconnect (SPEC § Connectors, ruled 2026-11-13 10:02 AM CST): the user's click only. Types Claude Code's own
// `/mcp reconnect <name>` command, one missing server after another, under the pane's typing lock (panelock.js). Never
// a restart. Measured on 2.1.322 (fixtures test/fixtures/mcp-typed-*.txt): the command needs no menu; while it works a
// "Reconnecting to <name>" view replaces the box, then "❯ /mcp reconnect <name>" gets one "⎿" reply line
// ("Successfully reconnected to <name>", or e.g. `MCP server "<name>" not found`) and the box is back.
// Why not the /mcp menu: Claude Code folds a FAILED claude.ai connector under "Show unused connectors", so the very
// servers this is for never show as rows (2026-11-13 11:00 AM CST, lane C's mail app + Vercel: "not in its list").
// Rules: refused unless the lane is idle with an EMPTY box; no Esc ever (a stray Esc on the box opens rewind). Proof is
// the log, not the screen: a server counts as reconnected only once its process file's last connect line reads up.

const { inputBox, literalKeys, plain } = require("../lib/prompt");
const C = require("../lib/connectors");

const BUSY = "Busy — try when it stops.";
const SURPRISE = "The box did not take the command. Nothing was sent.";
const TYPED_MS = 2000;       // our command must show in the box within this
const RECONNECT_MS = 35000;  // the reply line must come within this
const LOG_MS = 15000;        // how long the log is re-read for the reconnects' lines
const STEP_MS = 150;
const HISTORY = 2000;        // scrollback lines read while waiting for the reply

const lines = (screen) => String(screen ?? "").split("\n").map(plain);

const cmdLines = (p, cmd) => p.reduce((n, l) => n + (l.replace(/\s+$/, "") === `❯ ${cmd}` ? 1 : 0), 0);

// The "⎿" reply right under the LAST "❯ <cmd>" line → its text, or null while none is drawn. atLeast: how many
// "❯ <cmd>" lines the pane must hold first — an earlier identical reconnect's reply is not this one's.
function replyTo(p, cmd, atLeast = 0) {
  let at = -1;
  p.forEach((l, i) => { if (l.replace(/\s+$/, "") === `❯ ${cmd}`) at = i; });
  if (at < 0 || cmdLines(p, cmd) < atLeast) return null;
  for (let i = at + 1; i < p.length && i <= at + 3; i++) {
    const m = p[i].match(/^\s*⎿\s+(.*?)\s*$/);
    if (m) return m[1];
  }
  return null;
}

class Surprise extends Error {}

class McpDrive {
  // deps: { run(tmuxArgs) → stdout, session, locks (PaneLocks), status(key) → "busy"|…, watch: { poll(force), of(key) },
  //         sleep?(ms), now?() }
  constructor(deps) {
    this.d = deps;
    this.sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = deps.now || Date.now;
  }

  target(key) { return `=${this.d.session}:=${key}`; }
  async screen(key) { return String(await this.d.run(["capture-pane", "-p", "-e", "-t", this.target(key)])); }
  // The screen plus scrollback: an old "❯ <cmd>" line scrolling off the screen must not lower the count.
  async history(key) { return String(await this.d.run(["capture-pane", "-p", "-e", "-S", `-${HISTORY}`, "-t", this.target(key)])); }
  async press(key, k) { await this.d.run(["send-keys", "-t", this.target(key), k]); }

  // Re-reads until test(screen, plainLines) is truthy or ms pass → the last screen, or null on time out.
  async waitFor(key, ms, test) {
    const end = this.now() + ms;
    for (;;) {
      const s = await this.screen(key);
      if (test(s, lines(s))) return s;
      if (this.now() >= end) return null;
      await this.sleep(STEP_MS);
    }
  }

  async idleBox(key) {
    if (this.d.status(key) === "busy") return false;
    const b = inputBox(await this.screen(key));
    return b.found && b.empty && !b.card;
  }

  // One server: → { ok: true } or { note } (Claude Code's own reply, or no answer). Throws Surprise (the run stops).
  async one(key, slug) {
    const name = C.serverName(slug), cmd = `/mcp reconnect ${name}`, bare = cmd.replace(/\s+/g, ""); // `typed` drops spaces
    for (const args of literalKeys(this.target(key), cmd)) await this.d.run(args);
    // Take back only what we typed, and only if the box holds nothing but a piece of it; never Esc.
    const takeBack = async () => {
      const typed = inputBox(await this.screen(key)).text || "";
      if (typed && cmd.startsWith(typed)) for (let i = 0; i < typed.length; i++) await this.press(key, "BSpace");
      throw new Surprise(SURPRISE);
    };
    if (!(await this.waitFor(key, TYPED_MS, (s) => inputBox(s).typed === bare))) await takeBack();
    // Read once more right before Enter, as the composer does: a prompt or card that opened since would take Enter as
    // its answer (a permission card's default is Yes).
    await this.sleep(STEP_MS);
    if (inputBox(await this.screen(key)).typed !== bare) await takeBack();
    // The box holding our command is one "❯ <cmd>" line; once Enter takes it, the transcript's copy keeps the count.
    // Fewer means the screen still shows only an earlier identical reconnect, whose reply is not this one's.
    const want = cmdLines(lines(await this.history(key)), cmd);
    await this.press(key, "Enter");
    const end = this.now() + RECONNECT_MS;
    let reply = null;
    for (;;) {
      reply = replyTo(lines(await this.history(key)), cmd, want);
      if (reply !== null || this.now() >= end) break;
      await this.sleep(STEP_MS);
    }
    if (reply === null) return { note: "No answer in 35 s" };
    if (/^Successfully reconnected to /i.test(reply)) return { ok: true };
    return { note: /not found/i.test(reply) ? "not in its list" : reply };
  }

  // → { reconnected: [names], failed: [{ name, note }] }. Throws BUSY or SURPRISE (the card shows the message).
  // only: server slugs from the Connectors sheet (one row's Reconnect); kept only if that lane's process lists them.
  // Omitted → every missing server (the card's Reconnect).
  async reconnect(key, only) {
    return this.d.locks.with(key, "send", async () => {
      if (!(await this.idleBox(key))) throw new Error(BUSY);
      const conn = this.d.watch.of(key);
      const listed = new Set(((conn && conn.servers) || []).map((s) => s.server));
      const missing = Array.isArray(only) ? [...new Set(only)].filter((s) => listed.has(s)) : (conn && conn.missing) || [];
      const tried = [], failed = [];
      for (const slug of missing) {
        if (!(await this.idleBox(key))) { failed.push({ name: C.displayName(slug), note: BUSY }); continue; }
        const r = await this.one(key, slug);
        if (r.ok) tried.push(slug); else failed.push({ name: C.displayName(slug), note: r.note });
      }
      const proof = await this.proof(key, tried);
      return { reconnected: proof.reconnected, failed: [...failed, ...proof.failed] };
    }, () => new Error(BUSY));
  }

  // The log decides: re-read (poll(true)) until every tried server's process file reads up, or LOG_MS pass.
  async proof(key, tried) {
    const end = this.now() + LOG_MS;
    let servers = [];
    for (;;) {
      if (!tried.length) break;
      try { await this.d.watch.poll(true); } catch { /* read again */ }
      const conn = this.d.watch.of(key);
      servers = (conn && conn.servers) || [];
      if (tried.every((s) => (servers.find((x) => x.server === s) || {}).state === "up")) break;
      if (this.now() >= end) break;
      await this.sleep(1000);
    }
    const reconnected = [], failed = [];
    for (const s of tried) {
      const st = servers.find((x) => x.server === s) || {};
      if (st.state === "up") reconnected.push(C.displayName(s));
      else failed.push({ name: C.displayName(s), note: st.state === "trying" ? "Still trying" : st.code ? `Still failing: ${st.code}` : "No log line yet" });
    }
    return { reconnected, failed };
  }
}

module.exports = { McpDrive, replyTo, BUSY, SURPRISE };
