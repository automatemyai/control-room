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
| `~/.control-room/lean-settings.json` (generated) | Base + extra, rewritten by the app on every start when it differs. Never edit it: an app start overwrites it. A broken extra installs the base alone and logs to `~/.control-room/launch-profile.log`. |
| config `leanStart: { on, enforce }` | `on`: an agent whose roster row has no `settings` launches with the generated file (Start, the keeper's own launch, every restart). `enforce` (default on): the background restarter (Settings › Quit and restart) puts an agent running without it back on it, only while that agent is idle, once per 30 minutes. Restarter off = launches only. |

A project that already gives its agents a settings file (a roster row's `settings`, or config `launchSettings`) keeps
it: lean start never replaces a project's own profile.

## Turning it on (the onboarding step)

1. If config already has `launchSettings`, or every roster row has `settings`, the project has its own profile: say
   so, change nothing, skip to Check.
2. Ask once: **"Do you make mockups or shareable pages with Claude?"** No → write `~/.control-room/lean-extra.json`
   as `{ "enableArtifact": false }` (saves about 8k more per start; artifacts can't be turned back on mid-session,
   only by a relaunch). Yes → no extra file.
3. Back up `~/.control-room/config.json`, set `"leanStart": { "on": true }`, read it back. New launches pick it up;
   running agents switch at their next restart (or the restarter's, when it is idle).

To turn it off: `"on": false`. Running agents keep what they started with until they restart.

## Check

`~/.control-room/lean-settings.json` exists and parses (`node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' ~/.control-room/lean-settings.json`
exits 0). After the next Start of one agent, `ps -o command= -p <its claude pid>` shows `--settings` with that path.
Say plainly that a real lean start was not checked unless one agent was started with it.

## When a start grows (the self-check's "Fresh starts stay light")

The app records how big each agent is right after every start and clear (the first API call's input), shows it on the
context ring's hover ("started at 54k"), and the Monday self-check names an agent whose newest start is more than 20%
above its 7-day median. Sent to you from that line:

1. Open that agent's newest transcript (`~/.claude/projects/<project folder>/<session id>.jsonl`; the newest by time
   for that agent's folder) and list the files its FIRST turn read (`Read` tool calls before its first reply to the
   user), each with its size now (`wc -c`).
2. Tell the user in two lines: which agent, how much bigger it starts, and the two or three biggest of those files.
3. Offer to trim them; change a file only on the user's yes, one file at a time, showing what goes. Control Room never
   edits a user's docs on its own.
