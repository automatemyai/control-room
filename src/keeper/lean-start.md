# Lean start: agents that start light

For the keeper, never shown to the user. Every fresh agent session (a Start, a restart, a clear) first loads Claude
Code's tools, skills and instructions before it reads a word of the user's task. Most of that is never used. Lean
start launches agents with a settings file that leaves out what they don't use; measured on one Mac, a fresh start went
from 45.7k to 28.2k tokens, about a third less on every start and every clear.

**On by default.** At the onboarding step, tell the user in one short paragraph what it does (above) and that it is
on; turn it off only if they say no.

## The parts

| Part | What it does |
|---|---|
| `src/keeper/lean-settings.json` (ships with the app) | The base: git instructions off, Anthropic's built-in skills that agents rarely use off or name-only, three unused built-in tools off. Same for every user. |
| `~/.control-room/lean-extra.json` (the user's) | Their own keys, merged on top: objects key by key (theirs win), lists joined. Optional. |
| `~/.control-room/lean-settings.json` (generated) | Base + extra, rewritten by the app on every start and within seconds of an extra edit, when it differs. Never edit it. A broken extra installs the base alone and logs to `~/.control-room/launch-profile.log`. |
| `~/.control-room/lean-mockups.json` (generated) | The same file with artifacts left on, for the agents named in `leanStart.mockups`. |
| `~/.control-room/lean-agent-<key>.json` (generated) | One agent's own file: base + extra + its `leanStart.agents.<key>` block (artifacts on if it is in `mockups`). Removed when the block is. |
| config `leanStart: { on, enforce, mockups }` | `on`: an agent whose roster row has no `settings` launches with the generated file (Start, the keeper's own launch, every restart). `mockups`: the agent keys that launch with the mockups copy. `enforce` (default on): the background restarter (Settings › Quit and restart) puts an agent running on the wrong file back on its own, only while that agent is idle, once per 30 minutes. Restarter off = launches only. |

A project that already gives its agents a settings file (a roster row's `settings`, or config `launchSettings`) keeps
it: lean start never replaces a project's own profile.

## Turning it on (the onboarding step)

1. If config already has `launchSettings`, or every roster row has `settings`, the project has its own profile: say
   so, change nothing, skip to Check.
2. **Measure before.** Pick one idle agent; note the start size on its context ring's hover ("started at 54k") after
   its last start or clear. None yet: say so and measure only after.
3. Ask once: **"Which of your agents make mockups or shareable pages with Claude?"** Artifacts cost about 8k on every
   start of every agent that has them on.
   - None → write `{ "enableArtifact": false }` into `~/.control-room/lean-extra.json`.
   - All → no change to the extra.
   - Some → `{ "enableArtifact": false }` in the extra AND their keys in config `leanStart.mockups`.
4. Back up `~/.control-room/config.json`, set `"leanStart": { "on": true }` (with `mockups` from step 3), read it back.
   New launches pick it up; running agents switch when idle (the restarter) or at their next restart.
5. **The 60-day deny list.** Run `node <source folder>/src/bin/lean-unused.js` (about a minute; reads tool names
   only). It prints which connector tools were offered and never called in 60 days, and the Mac's
   `cleanupPeriodDays`.
   - **Keep 90 days of transcripts**, whatever else it says: Claude Code deletes transcripts older than
     `cleanupPeriodDays` in `~/.claude/settings.json` (30 when unset), so on fewer than 90 a later re-run comes up
     short. When it is unset or under 90, offer once, in plain words: "keep 90 days of your Claude history so this
     check can see 60 days back". Their file, so on their yes only: check free disk space first (`df -h ~`; tell them
     the size of `~/.claude/projects` and that it will grow, roughly by what its last 14 days took per two weeks),
     copy `settings.json` to a dated backup beside it, set `cleanupPeriodDays: 90` with every other key kept, read the
     value back and diff against the backup (only that line may differ). A "no" is final; never offer again.
   - `"short": true` (the transcripts reach back fewer than 60 days; every new Mac): build nothing. Lean start
     itself is already on and working without the list; the list only trims more. Tell the user the date 60 days
     after their first transcript, and put a line in Notes for that date ("run lean start step 5"), so this step
     is run again then. Do not hand-write a deny list meanwhile.
   - Otherwise show the user its `groups`: one line per connector, "whole" or how many of its tools go. The list is
     a suggestion and the user decides. Before they answer, tell them about any connector they likely still need
     although unused: one a project's plan names as a next step (check each project's own docs), their mockups
     connector (`claude-artifacts`) when step 3 kept mockups for anyone, and a connector they have not signed in to
     yet but mean to. Ask which to keep, and whether any connector an agent did use belongs to work they no longer
     do here (another business, an old project): those go off whole too.
   - Re-run with their picks: `--keep "n8n,Canva"` (connector names as shown, or one `mcp__` tool) and
     `--deny "Slack"`; a name matching nothing is listed in `unknown` (and refuses the write). Show the new
     `groups`; on their yes add `--write` (it backs up the extra and reads it back). Built-in tools are never denied:
     each costs one name, and the rare one (plan mode, a review's report tool) breaks a command when missing.
   - Never build it from fewer than 60 days: 14 days missed a third of the tools in real use. An agent can still get
     a tool back by asking you (below).
5b. **Per-agent lists** (after the shared one, and only when lean start is on). Some agents never use a plugin,
   connector or tool the others need; the shared list can't take it from one agent alone. For each roster row with a
   folder, run `node <source folder>/src/bin/lean-unused.js --agent <key>`. Its `block` is what that agent alone could
   drop beyond the shared list (`plugins`: plugins its folder never used; hooks don't show in transcripts, so ask);
   `sameFolder` names agents that share its folder and so its answer. Empty `block` → nothing to offer for it. Show
   the user one line per agent (its `groups` and `plugins`); same picks as above (`--keep`/`--deny` take plugin names
   too); on their yes add `--write`: it puts the block in config `leanStart.agents.<key>` (backup, read back), the app
   writes `~/.control-room/lean-agent-<key>.json` within seconds, and the agent moves onto it when idle. Never offer
   this when a project has its own profile.
6. **Measure after.** Once that agent has started or cleared on the new file, read its hover again and tell the user
   the two numbers.

To turn it off: `"on": false`. Running agents keep what they started with until they restart.

## When an agent needs mockups (or a denied tool) back

The user asks you, or an agent says it needs mockups and the user agrees. Add its key to `leanStart.mockups` (back up,
read back). The restarter moves it onto the mockups copy within a minute or two of it going idle; with `enforce` off,
at its next restart. Tell the user it restarts once and keeps its conversation. Taking mockups away again is the same
edit the other way, on the user's word. A denied tool: remove its name from the extra's `permissions.deny` (or its
server from `deniedMcpServers`), on the user's yes; every agent picks it up at its next restart. One agent's own: the
same removal in its `leanStart.agents.<key>` block in config (a plugin: delete its `false`), then it restarts once.

## Check

Config has `leanStart.on: true` (or `launchSettings`): without it the file exists and no agent launches with it.
`~/.control-room/lean-settings.json` exists, parses (`node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' ~/.control-room/lean-settings.json`
exits 0) and holds the extra's deny list (the app rewrites it within seconds of an extra edit; an older app only at
its next start). After the next Start of one agent, `ps -o command= -p <its claude pid>` shows `--settings` with that path.
A `~/.control-room/lean-extra.json` written by hand: every name in its deny list starts with `mcp__`. A built-in
tool's name there is passed through and breaks commands that need it: remove it, with the user's yes.
Say plainly that a real lean start was not checked unless one agent was started with it.

## When a start grows (the self-check's "Fresh starts stay light")

The app records how big each agent is right after every start and clear (the first API call's input), shows it on the
context ring's hover ("started at 54k"), and the Monday self-check names an agent whose newest start is more than 20%
above its 7-day median. It compares only like starts: ones where Claude Code added the same lists of its own (tools,
skills, connector notes, auto-mode rules) to the first call, so the growth it names is in the agent's own files, its
skills' descriptions or its auto-mode rules. Sent to you from that line:

1. Open that agent's newest transcript (`~/.claude/projects/<project folder>/<session id>.jsonl`; the newest by time
   for that agent's folder) and list the files its FIRST turn read (`Read` tool calls before its first reply to the
   user), each with its size now (`wc -c`).
2. Tell the user in two lines: which agent, how much bigger it starts, and the two or three biggest of those files.
3. Offer to trim them; change a file only on the user's yes, one file at a time, showing what goes. Control Room never
   edits a user's docs on its own.

## Size caps (its own step: config `startCaps`)

Every start and clear reads the same files before the user's task: the global `~/.claude/CLAUDE.md`, each project's
`CLAUDE.md`, and the handoff or notes files a project tells its agents to read at start. They grow a line at a time
until every start is heavy. A cap per file stops that. Run this after lean start, and on a Mac that ran lean start
before this step shipped (the self-check's "Setup steps from updates" names it).

1. **Measure.** List every file a fresh start reads: the global and project `CLAUDE.md` files, then, per project, the
   files its first turn reads (the newest transcript's `Read` calls before its first reply, as in "When a start
   grows"). Each with its length now in characters (`wc -m`).
2. **Agree a cap with each project's own agent**, never alone: you never edit a project's files. Send that project's
   agent its list and ask for a cap per file, about 10% above today's size for a file that is already lean, lower
   for one with obvious fat. The global `CLAUDE.md` is the user's: propose its cap to them directly.
3. **Show the user** one line per file: now, the cap. A file already over its cap: the project's agent offers the
   trim, and the user approves each one, seeing what goes.
4. Back up `~/.control-room/config.json`, set `"startCaps": { "files": [{ "path": "~/.claude/CLAUDE.md", "cap": 9000 }, …] }`
   (full paths or `~/`), read it back. The user's no: `"startCaps": { "on": false }`.
5. **The live warning (optional; recommend it).** The weekly check below can let a file run far past its cap for
   days. `hooks/cr-caps.mjs` runs after each Write or Edit and, when the file just written is capped and now over its
   cap, tells that agent at once to move the detail into a task doc before it finishes. It warns, never blocks (a
   block could cut a handoff off halfway through saving), and costs one quick node start per Write or Edit, silent
   otherwise. Ask the user; it edits `~/.claude/settings.json`, so only on their yes: back the file up, ADD this group
   to `hooks.PostToolUse` (keep every group there), read it back, then set `startCaps.live: true` in the config.
   `{{node}}` and `{{crDir}}` as in `hooks.md` step 1:
   `{ "matcher": "Write|Edit|MultiEdit", "hooks": [{ "type": "command", "command": "{{node}} \"{{crDir}}/hooks/cr-caps.mjs\"", "timeout": 5 }] }`.
   Their no: `startCaps.live: false`. Either answer clears the self-check's setup row. Check: pipe
   `{"hook_event_name":"PostToolUse","tool_input":{"file_path":"<a capped file>"}}` into the command: it exits 0, and
   prints one line only when that file is over its cap. Running agents pick it up at their next restart.
6. **The stop check (optional; recommend it).** Step 5 sees only Write and Edit; an agent that edits a capped file
   with a shell command (sed, python) never hears it. The same hook on Stop refuses an agent's stop once when a capped
   file this session named in a tool call and changed is over its cap, so it trims before it stops; the next stop goes
   through whatever. Ask the user (it edits `~/.claude/settings.json`); on their yes back the file up, ADD this group
   to `hooks.Stop` (keep every group there), read it back, set `startCaps.stop: true`:
   `{ "hooks": [{ "type": "command", "command": "{{node}} \"{{crDir}}/hooks/cr-caps.mjs\"", "timeout": 5 }] }`.
   Their no: `startCaps.stop: false`. Check: pipe `{"hook_event_name":"Stop","transcript_path":"<this agent's .jsonl>"}`
   into the command: it exits 0 and prints a block only when a file this session touched is over its cap.

**Weekly:** the Monday self-check's "Start files within their caps" fails naming each file over its cap. Sent to you
from that line: tell the user which file and by how much, then ask its project's agent for a trim (the user approves
it) or, on the user's word, a new cap. Never raise a cap on your own.
