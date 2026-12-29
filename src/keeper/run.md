# Run: commands the user runs from chat

Nothing to set up. Read this when the user asks why an agent's command has no Run button, or how Run works.

## What the user sees

- **Run** sits beside Copy on a code block in an agent's message when the block is a shell command: a fenced block
  tagged `bash` / `sh` / `zsh` / `shell` / `console`, or an untagged fenced block whose first word is a known command
  or a script path. Every run asks first: a confirm shows the whole command, and on the phone Face ID.
- **Run all N** sits above two or more runnable blocks in a row: one confirm, run in order, stops at the first failure.
- **Not runnable as written**: a command with a blank to fill in, or a path with a space left unquoted, never runs;
  its confirm offers Send back, which asks the agent to rewrite it.
- **Inline code** (single backticks, even alone on its own line) gets Copy only, never Run. That is the usual reason
  a command has no Run button.

## What agents are told

Every agent in a Switchboard pane hears one line at its first prompt, again after each clear, and again after each
compact: put a command alone in a fenced bash block, one command per block, quote any path with a space; inline code
gets Copy only; and that a run may ask the user for input (end the prompt with `:` or `?`; a secret through
`read -rs "VAR?<what> (secret): "`, the zsh form: a run is zsh, where `read -p` fails). Config `runHint: false` turns it off (`config.md` for how to change a setting).

## When a run asks the user something

- **A plain question**: the output's last line ends with `?` or `:` (or offers `[y/N]`) and nothing new prints for 3 s →
  an answer box (Yes / No when it offers y/n). One line, at most 200 characters.
- **A secret**: the script turns echo off (`read -rs`, sudo, ssh) and its last line ends with `:` or `?` → a hidden box,
  Face ID on the phone; nothing is kept. Echo still on and the line names a password, secret, token, PIN or key → no
  box at all (what is typed would show and be kept in the run's log): stop it and ask again with `read -rs`.
- **After a hidden answer** no box returns until the run prints something new.
- A card that looks stuck with no box: the last line does not end with `:` or `?`, or the script reads from a pipe
  rather than the terminal.

## When an agent still writes inline code

Check its project's own instructions (its `CLAUDE.md`) first: a rule there that says otherwise wins over the line.
Tell the user what you found. On their yes, add to that file: "To give the user a command to run, put it alone in a
fenced bash block, one command per block, paths with a space quoted; Switchboard shows Run on it." Read it back.
