# Self-clear: agents that clear themselves when they grow big

For the keeper, never shown to the user. Every turn, an agent re-reads its whole conversation, so a long session gets
slow and spends the plan's limit fast. Self-clear has each agent write a short handoff note and clear itself once it
is big; the fresh session reads the note and carries on. Nothing of the work is lost that the note keeps.

**On by default.** At the onboarding step, tell the user in one short paragraph what it does (above), say it is on,
and turn it off only if they say no.

## The parts

| Part | What it does |
|---|---|
| `hooks/cr-context.mjs` | Claude Code runs it on every prompt and after every tool call. Once the agent's context passes 40% of the clear point it adds one line of advice for the agent; past the clear point it says clear now, unasked. Prints nothing unless `selfClear.on` and the agent runs in tmux. A project with its own `.claude/hooks/context-size.py` stays silent unless it is listed (below). |
| `hooks/cr-clear.mjs` | The agent runs it as its turn's last command, then writes its full reply (text before a command is hidden from the user): `--self "$TMUX_PANE"` (add `--yes` when the user just said yes). It checks the note, prints `REFUSED <why>` (exit 65; the pane gets `[Clear refused] <why>…`) or `STARTED`, then waits for the agent to go idle with an empty input box, types `/clear` (the user wrote meanwhile: it waits for a re-saved note, and the agent is told so), and types `[Cleared] Read your handoff note and continue.` unless the note's line 1 is `CURRENT TASK: none`. When the user's last message had no turn end before the clear (they are waiting on it), it wakes the agent even on `CURRENT TASK: none`, telling it to give them the answer or question. The advice tells the agent the note is not a reply: it answers in the clearing reply, after the command. If the reply was hidden anyway, the run types `Reply not seen` once and waits for the agent to write it out (not for the Clear button). Its result: `~/.control-room/selfclear/run-<pane>.log`. |
| The note | `~/.control-room/handoff/<window name>.md` (the agent's tmux window name, lower case), unless the project is listed (below). Line 1 `CURRENT TASK: …`. Written in this session, or the clear refuses. |
| The ring's Clear button | Shown for every agent in tmux while self-clear is on. It asks the agent for its note, waits for `Ready to clear.`, then runs `cr-clear.mjs`. |

The bands are 40/60/80/100% of the clear point; at 250k tokens: 100k (clear at the next piece, or ask if the user is
here), 150k (clear at the next step), 200k (clear now if the user is away), 250k (clear now). The ring reads "126k of
250k": the clear point is 100%.

**The clear point is per Mac** (`config.json` is this Mac's own). It must sit below the point where Claude Code
compacts on its own here, or it never fires. Find that point: `autoCompactWindow` in `~/.claude/settings.json` if
set, else the agents' context window (the ring's "of N" with self-clear off; 200k on most plans). Clear point = 75%
of it, rounded down to 10k, at most 250000 (200k → 150000; 333000 → 240000; 1M → 250000).
Smaller is cheaper: every turn re-sends the whole conversation, so a lower clear point spends less of the plan.

**The rule is a suggestion; the user picks.** Offer the number above and the trade-off in one line: lower = cheaper
turns but more clears (each start rereads the agent's notes), higher = fewer clears but each turn costs more and
answers slow down. Any clear point from 50000 to 2000000 is theirs to set; one above 75% of their compact point also
needs step 2. They can change it later the same way (back up, set, read back; live, no restart). One clear point
covers every agent on that Mac.

## A project with its own rules (`selfClear.projects`)

A project that kept its own handoff notes (in its repo, with its own headings) or runs a merge cycle can be served by
Switchboard instead of its own copy. List it in `config.json`, keyed by its absolute folder:

```json
"selfClear": { "on": true, "clearAt": 240000, "projects": {
  "/Users/me/code/app": { "note": "tmp/handoff/{name}.md", "heads": "OPEN ASKS, UNCOMMITTED FILES",
                          "rules": "docs/self-clear.md", "flush": "Integrator" } } }
```

- `note` (required, must hold `{name}`): relative to the folder, or absolute. `{name}` = the window name, lower case.
- `bands`: the project's own thresholds in tokens, e.g. `[130000, 200000, 250000]` (1 to 4, rising; the last is
  where it clears unasked and the ring's 100%). Fewer than four drop the mildest steps: with three, the first one
  means "clear at the next step" (ask the user each turn when they are here). Unset = the four parts of `clearAt`.
- `heads`: the note's headings after IN FLIGHT. `rules`: a doc the advice points at. Both optional.
- `flush`: the agent name whose `flush N: full|notes|released` messages mean a merge cycle is running (the flush
  add-on's words; a flush with no word for 1 hour counts as over). While one runs, the advice never asks the user and
  the agent clears with `--flush-end` (signing off, not woken) or `--flush-mid` (a pivot mid-step, woken). A plain
  clear mid-flush waits for it to end and says `HELD` at launch.
- A listed project is served even when it has its own context hook: drop that hook from its settings in the same step,
  or the agent gets advice twice. An unlisted project with its own hook stays silent, as before.
- The ring's Clear button uses `cr-clear.mjs` for a listed project, never the project's own script.

- `reads`: docs an agent must read in full after a clear, a compact or a resume before it may Edit, Write or
  SendMessage, e.g. `["docs/rules.md", "docs/context/{name}.md"]` (relative, up to 12). After a clear its fresh note
  (written in the last hour) is owed too. The read gate (`hooks/cr-canon.mjs`) is wired by the hooks step; with no
  `reads` it does nothing. A project that had its own gate for this drops that part in the same step, or the agent is
  told twice.

Two rules hold everywhere: an agent whose turn ended with a background task still running counts as idle (a watcher
left running never blocks its clear), and a typed `/clear` that did not go through is tried once more before the
agent is told.

## Turning it on (the onboarding step)

1. Work out this Mac's clear point (above). Back up `~/.control-room/config.json`, set
   `"selfClear": { "on": true, "clearAt": <that number> }`, read it back. It takes effect at once (no restart).
   `clearAt` is 50000 to 2000000; another value means 250000.
2. **The backstop**. Claude Code's own compact must come after the clear point, never before. Already true when the
   clear point came from the rule above: change nothing. Only a user who wants a clear point higher than 75% of their
   window needs `"autoCompactWindow"` raised (ask first: it edits `~/.claude/settings.json`; back it up, read it back).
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
- Never suggest `/mcp disable` for the artifacts connector at start: measured, a session started that way cost more
  (Claude Code loads its own Artifact tool instead). `enableArtifact:false` removes both; that is `lean-start.md`'s
  mockups question.

## After the label's new name (0.1.140; once per Mac)

The label the app types into a chat was `[Control Room · …]` and is now `[Switchboard · …]`. Something the user wrote
themselves may still expect the old words:

1. Search for `[Control Room` in `~/.claude/settings.json`, `~/.claude/CLAUDE.md`, and each agent folder's
   `.claude/` (settings and hooks), `CLAUDE.md` and scripts. Nothing found: done, say nothing.
2. **An auto mode rule that allows self-clear and quotes the wake line**: change only the name, to
   `[Switchboard · automatic: Cleared]`. Left as it is, auto mode may refuse the agent's clear.
3. **A hook or script that looks for the label**: make it accept both names; older chats still hold the old one.
4. These files are the user's: show the line before and after, ask, and on their yes back up, apply, read it back.
   Auto mode refuses your edit: give them the changed line to paste, never a way around it.
