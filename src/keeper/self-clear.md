# Self-clear: agents that clear themselves when they grow big

For the keeper, never shown to the user. Every turn, an agent re-reads its whole conversation, so a long session gets
slow and spends the plan's limit fast. Self-clear has each agent write a short handoff note and clear itself once it
is big; the fresh session reads the note and carries on. Nothing of the work is lost that the note keeps.

**On by default.** At the onboarding step, tell the user in one short paragraph what it does (above), say it is on,
and turn it off only if they say no.

## The parts

| Part | What it does |
|---|---|
| `hooks/cr-context.mjs` | Claude Code runs it on every prompt and after every tool call. Once the agent's context passes 40% of the clear point it adds one line of advice for the agent; past the clear point it says clear now, unasked. Prints nothing unless `selfClear.on`, the agent runs in tmux, and the project has no `.claude/hooks/context-size.py` of its own. |
| `hooks/cr-clear.mjs` | The agent runs it as its turn's last act: `--self "$TMUX_PANE"` (add `--yes` when the user just said yes). It checks the note, prints `REFUSED <why>` (exit 65) or `STARTED`, then waits for the agent to go idle with an empty input box, types `/clear`, and types `Cleared. Read your handoff note and continue.` unless the note's line 1 is `CURRENT TASK: none`. Its result: `~/.control-room/selfclear/run-<pane>.log`. |
| The note | `~/.control-room/handoff/<window name>.md` (the agent's tmux window name, lower case). Line 1 `CURRENT TASK: …`. Written in this session, or the clear refuses. Never inside the user's repo. |
| The ring's Clear button | Shown for every agent in tmux while self-clear is on. It asks the agent for its note, waits for `Ready to clear.`, then runs `cr-clear.mjs`. |

The bands, at the default clear point of 250k tokens: 100k (clear at the next piece, or ask if the user is here),
150k (clear at the next step), 200k (clear now if the user is away), 250k (clear now). The ring reads "126k of 250k":
the clear point is 100%.

## Turning it on (the onboarding step)

1. Back up `~/.control-room/config.json`, set `"selfClear": { "on": true, "clearAt": 250000 }`, read it back. It
   takes effect at once (no restart). `clearAt` is 50000 to 2000000; another value means 250000.
2. **The backstop** (ask first: it edits `~/.claude/settings.json`). Claude Code compacts on its own near its limit;
   that must come after the clear point, never before. Set `"autoCompactWindow"` above `clearAt` (e.g. `333000`
   for 250000), back up the file first, read it back.
3. `hooks.md` step 3 or 4 wires `cr-context.mjs` (the first-open page and `add-listen-hooks.mjs` both add it). Agents
   pick it up when they restart.

To turn it off: `"on": false`. Nothing else changes.

## Check

Pipe a sample through the hook from inside one agent's tmux pane, with a transcript of that agent's:
`echo '{"hook_event_name":"UserPromptSubmit","prompt":"hi","transcript_path":"<its .jsonl>","cwd":"<its folder>"}' | <node> "<crDir>/hooks/cr-context.mjs"`
exits 0 and prints advice only when that transcript is past 40% of `clearAt`. Say plainly that a real clear was not
checked unless the user let one agent clear itself.

## Saving tokens (tell the user only when they ask why their limit runs out)

- A connector (MCP server) the project never uses still costs its tools' names every turn. Turn it off per project in
  `~/.claude.json` (`disabledMcpServers`); new sessions only.
- Mid-session, `/mcp disable <server>` frees its tools at once; `/mcp enable <server>` brings them back, no restart.
- A short CLAUDE.md costs less every turn than a long one.
- Never suggest starting with the artifacts connector off: measured, a session started that way cost more, not less.
