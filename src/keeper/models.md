# A new model: review it with the user

Self-check's "New model to review" card fails when an agent runs a model version that is neither in the model
picker's list nor in config `modelsReviewed`. It sends you here. Claude Code moves a family name ("Opus") to its
newest version on an update, so an agent can start running a model the user never weighed. The user decides what
each agent runs; you research, explain and suggest.

## What the code does

- The check (`lib/selfcheck.js` `modelReviewCheck`) runs at each self-check and within a minute of an agent starting
  on an unreviewed version. Its Details name each new version, its full id and the agents running it.
- Known versions: the picker's list (`lib/ui.js` `MODEL_PICKS`, part of the app) plus config `modelsReviewed`, an
  array of bases such as `"opus-5-7"` (family and version, no `claude-` prefix, no `[1m]`).
- Config `modelReview: false` turns the card off. No keeper in config: no card.
- An agent's lock is Claude Code's own `"model"` in its project's `.claude/settings.local.json` (the picker's Lock /
  Unlock writes it). A locked agent keeps its version when the family moves; an unlocked one follows the family.

## Steps

1. **Read the card's Details** (or the ask you were sent): which version, which agents.
2. **Research it** from Anthropic's own pages first (the models overview, the release post, the migration notes),
   then independent benchmarks. Find: what it does better or worse than the version it replaces, changes in what it
   refuses or how careful it is, its price per token against the old one, and any behaviour Anthropic says to adjust
   prompts for. Name each source. A claim you could not find a source for is a guess: say so.
3. **Explain it in a few plain sentences**: what changed, what it costs, what could go wrong. No benchmark names
   unless asked.
4. **Ask what they want as the default**: follow the newest (leave agents unlocked), or stay on the version they
   know (lock them). One question, plain text.
5. **Suggest a choice per agent from its work** (read each agent's folder and what it has worked on lately): design or writing work may gain most from the newer model; money, data or anything that
   writes to a live system may want the known version until the new one has a track record. Offer a trial on one
   low-risk agent first: lock it to the new version, the others to the old, and check back after a few days of work.
   Only their click in the picker locks, unlocks or switches an agent; tell them which agent and which row.
6. **Record the review** once they have answered (any answer, "leave it" included): back up
   `~/.control-room/config.json`, add the base to `modelsReviewed` (keep every other key and entry), read it back,
   then `touch ~/.control-room/selfcheck-recheck`. The card clears within a minute if every running version is now
   known.

## Check

Self-check shows "New model to review" passing, and `modelsReviewed` holds the new base. Say whether a trial was
started and on which agent.
