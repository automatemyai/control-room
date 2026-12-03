# Permissions: what Control Room may do to an agent

For the keeper, never shown to the user. Control Room has no power of its own over an agent. It reads the agent's
tmux screen and presses keys in it, and only on the user's click, Enter or tap. So nothing has to be allowed in
Claude Code's settings for Send, the prompt cards, the mode switch or Compact to work: there is no allow rule to add
and no file to edit. What has to be true is on the screen.

**Ask first.** There is nothing to install here. If the user asks you to loosen what an agent may do without asking
(an allow rule, a permission mode in `~/.claude/settings.json`), that is their yes, one rule at a time, backed up and
read back. Never widen an agent's permissions to make a Control Room button work: no button needs it.

## What the code expects

- **Every key goes to the pane `=cc:=<key>`** (`agents.md`; `cc` is the session, `tmuxSession` when set), from `src/main/composer.js` (typing) or
  `src/main/answerer.js` (answering a card). One at a time per agent: an answer never mixes with a message being typed.
- **Send** types only when the screen shows Claude Code's input box, empty, and presses Enter only when the box holds
  exactly what it typed. It is refused when:
  - the agent is not running ("That agent is not running.");
  - the agent is waiting on a prompt ("Waiting on your answer to a prompt. Nothing was sent.");
  - a prompt or menu is on screen, or opens while typing (nothing is sent; what was typed is taken back by Backspace);
  - the box already holds text Control Room did not type ("Its input box already has text in it. Nothing was sent.").
  A message is at most 100,000 characters.
- **A prompt card** (a permission question, a menu, the agent's own question to the user) is answered only by the
  user's click on that card. Before the first key the screen must still show the same prompt the card showed;
  otherwise the card says "The prompt changed. Look again." and nothing is pressed. No timer, no default.
- **The mode switch** presses Shift+Tab until the screen's footer reads the wanted mode, five presses at most. It
  offers two: auto and accept edits. It reads the footer's own words ("auto mode on", "accept edits on"), so a mode
  Claude Code does not offer that agent is never reached, and the switch reports the mode it ended on.
- **Slash commands** typed in the composer go out as typed. The list offers the built-ins that run with no menu
  (`/compact`, `/clear`, `/context`, `/cost`, `/usage`, `/recap`, `/list-agents`, `/reload-skills`), then the user's
  and the project's skills and commands. Commands that open a menu (`/model`, `/config`, `/permissions`, `/login`…)
  are left out of the list on purpose.

## Compact (the ring beside the composer)

Works for any agent. On the user's click:

1. Control Room sends a message: "Before you compact: save anything from this session that must not be lost,
   wherever this project keeps its notes. Then reply only 'Ready to compact.' …" with the way out, a reply starting
   "Not ready:" and a one-line reason.
2. It holds `/compact` until that turn ends, and sends it only if the LAST line of the agent's final reply is exactly
   `Ready to compact.` (text above it is fine; extra full stops are fine).
3. "Not ready: …" drops it and shows the reason. Any other reply drops it with "replied instead". So does a new
   message sent before the turn ends.

The step before the sign-off is config `compactPrep` (`config.md`): one plain line that follows "Before you
compact: ", such as "update NOTES.md for everything you changed this session". Name the file your agents keep their
running notes in. An agent that does not know where to save may ask instead of signing off, and the compact is
dropped.

When the agent's latest reply already ends `Ready to compact.` and nothing happened since, Compact sends `/compact`
at once, with no message first.

## Clear (the same popup's other button)

**Not built for anyone but the app's first user. Do not offer it, and do not wire it.** Today the button:

1. sends a fixed message asking the agent to write a handoff note at `tmp/handoff/<letter or name>.md` in a set shape
   and reply `Ready to clear.`; then
2. runs `<the agent's folder>/web/scripts/lane-compact.mjs`, a script Control Room does not ship. Where that file
   does not exist it stops with "Clear works only for the project's lanes."

So for this user the button costs the agent a turn and then fails. Tell them, in your own words, once: to start an
agent fresh, type `/clear` in its composer (it goes out as typed and needs no menu), and use Compact to keep a
summary. Do not write a `lane-compact.mjs` of your own to make the button work: its contract is not stable.

## Not live: prompts from the hook

`hooks/cr-permit.mjs` and `src/main/permit.js` (a prompt card fed by Claude Code's PermissionRequest hook instead
of the screen) are built and not turned on. `hooks.md` does not install it. Leave it out.

## Check

- Send one agent "Reply with the single word ok." from the composer: the row shows it working, then its reply.
- Ask an agent to run something it must ask about (for example `touch` on a new file outside its folder): a card
  appears in Control Room; the user clicks an answer; the terminal's prompt is gone and the agent goes on.
- With the user's yes (it shortens the agent's memory of the session): click the ring, Compact. The agent signs off
  `Ready to compact.` and `/compact` goes in by itself.
- Say plainly that Clear was not checked, because it is not built for them.

## Turning it off

There is no switch: nothing is sent unless the user clicks. To keep Control Room from ever typing to one agent,
remove its row from the roster (`agents.md`); the agent itself keeps running in tmux.
