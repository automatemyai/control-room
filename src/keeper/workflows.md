# Workflows: a named process with steps, a lead agent and helpers

For the keeper, never shown to the user. The `workflows` add-on (`src/addons/workflows/`) is for a user whose agents
run the same multi-step process again and again (a release, a month-end close, a weekly report) with one agent
leading and others helping. It is off by default. While a run is open, a thin strip atop the agents (Mac window and
phone page) shows its name, the step it is on, a count, and a "Needs you" mark when the run waits on the user.

**It only reads.** The lead agent writes one small file per run; Control Room lists that folder every 5 seconds and
draws what the files say. It never writes a file, drives a step, types into an agent, commits anything or relays an
approval. Who is in a run, and every step's work, stay the lead's.

**Ask first.**
- Which process, which agent leads it, and which agents help. If no agent leads, stop: this is not for them.
- Where the lead may write its run files (a folder inside their project that git ignores is the usual choice).
- A restart of Control Room (config is read once, at start).

## Setting one up

Start from the shipped template, `src/addons/workflows/template.json` ("one lead, several helpers"): its `config`
is one entry for the list below, its `run` is an example run file.

1. Add the entry to the config's `workflows` list: `{ "id", "name", "dir" }`. `id`: lower-case letters, digits and
   dashes, at most 40. `name`: the strip's words, at most 40. `dir`: absolute, the folder the run files live in.
   Up to 12 entries; a bad one is dropped silently.
2. Add `"workflows"` to `addons`. The add-on stays off while `workflows` is unset.
3. Teach the LEAD agent, in its own instructions (never in Control Room's files), to write the run file. The lead
   alone writes it.

## The run file

One file per RUN: `<dir>/<run_id>.json`. Every file whose `status` is `open` gets its own strip, so two runs of one
workflow can be open at once. The lead writes the whole file to a temp name in the same folder and renames it over
the old one, and only when a step changes, never every turn.

```
{ "workflow": the entry's id, "run_id", "title"?, "status": "open" | "closed" | "cancelled",
  "lead": the lead's roster key or name,
  "helpers": [{ "name", "state"?, "for"? }],
  "current_step": a step's id,
  "steps": [{ "id", "title", "status": "todo" | "current" | "done" | "skipped" | "blocked",
              "applies_to"?, "done"?, "retry"?, "started_at"? }],
  "waiting_on": [{ "who": "user" | an agent, "step"?, "what", "since" }],
  "updated_at": an ISO time, "started_at"?: an ISO time }
```

- Unknown fields are ignored, so the lead may keep its own data in the same file.
- A step's `id` is a string ("1a", "8b"). `applies_to` and `done` are each a number or the list itself.
- Helpers are per run and may grow mid-run; a helper's `state` is the lead's own words ("asked", "ready").
- A step that loops (checked, fixed, checked again) keeps its place and counts `retry`.
- A file over 256 KB, a link, a name starting with a dot, bad JSON, or a `workflow` that is not the entry's id is
  skipped silently. At most 8 strips show.

## What the strip says

- **Name and run**: the entry's `name`, then the run's `title` (else its `run_id`).
- **Place**: "Step 5 of 11" at the right of the name, from `current_step` (else the first step marked `current`).
- **Step line**: "Gates · 5 of 7 · retry 2": the step's title, then its count, the current step's `done` of
  `applies_to` (what THAT step applies to, never everyone), "blocked", and its retry.
- **Bar**: one solid line the full width, a slice a step (done, skipped faint, current breathing, blocked amber).
- **Needs you**: while any `waiting_on` row's `who` is `user`; it takes the place's slot and the place leads the step line.
  With a `since` on that row it reads "Needs you · 47m".
- **Times**: a row under the bar, "12m on this step" and "1h 48m total". Both are optional: the first needs
  `started_at` on the current step (the lead writes it when the step begins), the second `started_at` on the run.
  A lead that writes neither gets no row.
- **Stale**: a file last updated more than a day before its lead's last finished turn reads "No update in N days"
  and is dimmed. When `lead` matches no roster key or name, the day is counted from now.

A run leaves the screen when the lead sets `status` to `closed` or `cancelled`, or removes the file.
