"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { McpDrive, replyTo, BUSY, SURPRISE } = require("../src/main/mcpdrive");
const { PaneLocks } = require("../src/main/panelock");
const C = require("../src/lib/connectors");

const FX = (n) => fs.readFileSync(path.join(__dirname, "fixtures", n), "utf8");
const DONE = FX("mcp-typed-reconnected.txt"), WORKING = FX("mcp-typed-reconnecting.txt");
const CMD_LINE = "❯ /mcp reconnect claude.ai Vercel", REPLY_LINE = "  ⎿  Successfully reconnected to claude.ai Vercel";
// The measured screen with the box holding `text` and the transcript holding `log` (lines above the box).
const screenOf = (text, log = []) =>
  DONE.replace(`${CMD_LINE}\n${REPLY_LINE}\n`, log.length ? log.join("\n") + "\n" : "").replace(/\n❯ \n/, `\n❯ ${text}\n`);

// A fake Claude Code pane. opts: { box, takes (box shows typing; default true), reply(name) → reply text | null (no
// answer), workingReads (screens of "Reconnecting…" before the reply) }.
function fakePane(opts = {}) {
  const st = { box: opts.box || "", log: [], keys: [], working: 0, esc: 0 };
  const run = async (args) => {
    if (args[0] === "capture-pane") {
      if (st.working > 0) { st.working--; return WORKING; }
      return screenOf(opts.takes === false ? "" : st.box, st.log);
    }
    if (args[0] !== "send-keys") throw new Error("unexpected " + args[0]);
    const lit = args.includes("-l"), k = args[args.length - 1];
    st.keys.push(lit ? `"${k}"` : k);
    if (lit) { st.box += k; return ""; }
    if (k === "Escape") st.esc++;
    if (k === "BSpace") st.box = st.box.slice(0, -1);
    if (k === "Enter") {
      const cmd = st.box; st.box = "";
      const name = cmd.replace(/^\/mcp reconnect /, "");
      const reply = opts.reply ? opts.reply(name) : `Successfully reconnected to ${name}`;
      if (reply === null) return "";
      st.log.push(`❯ ${cmd}`, `  ⎿  ${reply}`);
      st.working = opts.workingReads || 0;
    }
    return "";
  };
  return { run, st };
}

function watchOf(missing) {
  const state = {};
  for (const s of missing) state[s] = { state: "down", code: "CONNECT_TIMEOUT" };
  return {
    polls: 0, state,
    async poll() { this.polls++; },
    of() { return { missing: missing.filter((s) => state[s].state !== "up"), servers: missing.map((s) => ({ server: s, ...state[s] })) }; },
  };
}
const upOn = (watch) => (name) => { watch.state["claude-ai-" + name.replace("claude.ai ", "").replace(/ /g, "-")] = { state: "up" }; return `Successfully reconnected to ${name}`; };

function drive(pane, watch, extra = {}) {
  let t = 0;
  return new McpDrive({ run: pane.run, session: "acme", locks: extra.locks || new PaneLocks(), status: () => extra.status || "idle", watch,
    sleep: async (ms) => { t += ms; }, now: () => t });
}

test("server names: the log slug → the name /mcp reconnect matches", () => {
  assert.equal(C.serverName("claude-ai-Claude-Data"), "claude.ai Claude Data");
  assert.equal(C.serverName("claude-ai-Dropbox"), "claude.ai Dropbox");
  assert.equal(C.serverName("claude-artifacts"), "claude-artifacts");
});

test("the reply line is read from the measured screen; none while it still works", () => {
  const p = DONE.split("\n");
  assert.equal(replyTo(p, "/mcp reconnect claude.ai Vercel"), "Successfully reconnected to claude.ai Vercel");
  assert.equal(replyTo(WORKING.split("\n"), "/mcp reconnect claude.ai Vercel"), null);
  assert.equal(replyTo(p, "/mcp reconnect claude.ai Dropbox"), null);
});

test("types /mcp reconnect for each missing server (never the menu, never Esc); the log proves it", async () => {
  const watch = watchOf(["claude-ai-Dropbox", "claude-ai-Vercel"]);
  const pane = fakePane({ reply: upOn(watch), workingReads: 3 });
  const r = await drive(pane, watch).reconnect("C");
  assert.deepEqual(r, { reconnected: ["Dropbox", "Vercel"], failed: [] });
  assert.deepEqual(pane.st.keys, ['"/mcp reconnect claude.ai Dropbox"', "Enter", '"/mcp reconnect claude.ai Vercel"', "Enter"]);
  assert.equal(pane.st.esc, 0);
  assert.ok(watch.polls >= 1);
});

test("still down in the log → Still failing with its code, even after the screen said reconnected", async () => {
  const r = await drive(fakePane(), watchOf(["claude-ai-Supabase"])).reconnect("C");
  assert.deepEqual(r, { reconnected: [], failed: [{ name: "Supabase", note: "Still failing: CONNECT_TIMEOUT" }] });
});

test("Claude Code's own failure words are shown; not found → not in its list; the rest go on", async () => {
  const watch = watchOf(["claude-ai-Nope", "claude-ai-Vercel", "claude-ai-Dropbox"]);
  const pane = fakePane({ reply: (name) => name.endsWith("Nope") ? `MCP server "${name}" not found`
    : name.endsWith("Vercel") ? "Failed to reconnect to claude.ai Vercel: timed out" : upOn(watch)(name) });
  const r = await drive(pane, watch).reconnect("C");
  assert.deepEqual(r, { reconnected: ["Dropbox"], failed: [
    { name: "Nope", note: "not in its list" }, { name: "Vercel", note: "Failed to reconnect to claude.ai Vercel: timed out" }] });
});

test("no reply in 35 s → No answer, nothing else pressed", async () => {
  const pane = fakePane({ reply: () => null });
  const r = await drive(pane, watchOf(["claude-ai-Dropbox"])).reconnect("C");
  assert.deepEqual(r.failed, [{ name: "Dropbox", note: "No answer in 35 s" }]);
  assert.deepEqual(pane.st.keys, ['"/mcp reconnect claude.ai Dropbox"', "Enter"]);
});

test("refused while busy, with text in the box, or while the pane is held — nothing pressed", async () => {
  for (const [pane, extra] of [[fakePane(), { status: "busy" }], [fakePane({ box: "half a thought" }), {}]]) {
    await assert.rejects(drive(pane, watchOf(["claude-ai-Dropbox"]), extra).reconnect("C"), new RegExp(BUSY));
    assert.deepEqual(pane.st.keys, []);
  }
  const locks = new PaneLocks(), pane = fakePane();
  locks.held.set("C", "send");
  await assert.rejects(drive(pane, watchOf(["claude-ai-Dropbox"]), { locks }).reconnect("C"), new RegExp(BUSY));
  assert.deepEqual(pane.st.keys, []);
});

test("the box never shows the command → no Enter, no Esc, run stops", async () => {
  const pane = fakePane({ takes: false });
  await assert.rejects(drive(pane, watchOf(["claude-ai-Dropbox"])).reconnect("C"), new RegExp(SURPRISE));
  assert.ok(!pane.st.keys.includes("Enter"));
  assert.equal(pane.st.esc, 0);
});

test("no missing servers → nothing typed", async () => {
  const pane = fakePane();
  assert.deepEqual(await drive(pane, watchOf([])).reconnect("C"), { reconnected: [], failed: [] });
  assert.deepEqual(pane.st.keys, []);
});

test("the sheet's one-row Reconnect: only that server; a server the lane does not list is skipped", async () => {
  const watch = watchOf(["claude-ai-Dropbox", "claude-ai-Vercel"]);
  const pane = fakePane({ reply: upOn(watch) });
  const r = await drive(pane, watch).reconnect("C", ["claude-ai-Vercel", "claude-ai-NotThere"]);
  assert.deepEqual(r, { reconnected: ["Vercel"], failed: [] });
  assert.deepEqual(pane.st.keys, ['"/mcp reconnect claude.ai Vercel"', "Enter"]);
});

test("a prompt that opens between the typed check and Enter: no Enter, Surprise, nothing pressed into it", async () => {
  const watch = watchOf(["claude-ai-Dropbox"]);
  // Reads: idleBox (reconnect), idleBox (loop) → our box; then the typed check sees our text; the pre-Enter read sees
  // a permission prompt (no input box).
  const prompt = "Do you want to proceed?\n❯ 1. Yes\n  2. No\n";
  const pane = fakePane({ reply: upOn(watch) });
  let n = 0;
  const run0 = pane.run;
  pane.run = async (args) => (args[0] === "capture-pane" && ++n >= 4 ? prompt : run0(args));
  await assert.rejects(drive(pane, watch).reconnect("C"), (e) => e.message === SURPRISE);
  assert.deepEqual(pane.st.keys, ['"/mcp reconnect claude.ai Dropbox"'], "no Enter, no BSpace, no Esc");
});

test("an earlier identical reconnect still on screen is not taken as this one's answer", async () => {
  const watch = watchOf(["claude-ai-Vercel"]);
  const pane = fakePane({ reply: upOn(watch) });
  pane.st.log.push("❯ /mcp reconnect claude.ai Vercel", '  ⎿  MCP server "claude.ai Vercel" not found');
  // Right after Enter the screen has not drawn our line yet: box empty, only the old reconnect above it.
  let lag = 0;
  const stale = screenOf("", pane.st.log.slice());
  const run = async (args) => {
    if (args[0] === "capture-pane" && lag > 0) { lag--; return stale; }
    const out = await pane.run(args);
    if (args[0] === "send-keys" && args[args.length - 1] === "Enter") lag = 2;
    return out;
  };
  const r = await drive({ run, st: pane.st }, watch).reconnect("C");
  assert.deepEqual(r, { reconnected: ["Vercel"], failed: [] });
});
