# The lead agent and the shared-repo queue (two add-ons)

For the keeper, never shown to the user. Two add-ons, both off by default, for a user who runs several agents on
ONE project:

- **`integrator`** (`src/addons/integrator/`): names one agent as the *lead*. Small, and safe for any team of agents.
- **`flush`** (`src/addons/flush/`): a progress view of a *flush*: the lead gathers every agent's finished work and
  pushes it to the shared repo in one go, while the other agents wait. It only works for a team that follows the
  exact protocol below. Read "What the flush view expects" before offering it.

**Both only read.** The lead add-on reads one config key. The flush add-on reads the agents' transcripts, runs
`git log` in the project (never a fetch, never a write, never the index lock), and lists one folder's file names.
Neither one sends a message, runs a push, or tells an agent to do anything.

**Ask first.**
- Whether one of their agents coordinates the others. If none does, stop: neither add-on is for them.
- Whether their team already works by the flush protocol below. If not, turn on `integrator` only and say plainly
  that the flush view is not for their setup. Never rename their agents, commits or folders to fit it.
- A restart of Control Room (config is read once, at start).

## The lead agent (`integrator`)

One key, `integrator`: the lead's roster key (`agents.md`). The add-on is on when `"integrator"` is in `addons`
and the key is set. A key that matches no roster row gives no lead, silently. With a lead, core changes in five
places and nowhere else:

- **Broadcast** gains the "Context check" card, whose text names the lead (agents low on context tell the lead
  "compact me"). Without a lead that card is not shown. "Wrap up" leaves the lead out while it is working, and says so.
- **A wait on the lead ends** when the lead types its answer into the waiting agent's pane (a typed prompt, not a
  peer message), so that agent stops reading "Waiting on" the lead.
- **Notes › From agents** (the fold's name follows config `groupNames`): the lead may leave an item there, as a roster letter may.
- **The aquarium**: the lead leads the school.
- **The flush add-on** will not load without the key (below).

## What the flush view expects

All of this is fixed in the add-on's code (`lib.js`, `main.js`). It is one team's protocol, not a setting.

- **Roster keys.** The lead's roster key is exactly `Integrator`, and its Claude session name starts with
  `Integrator`. The other agents' keys are single capital letters `A` to `H`. An optional agent keyed `Researcher`
  is counted in the clearing step. Queue entries are matched for those keys and for `Assistant` and `Fixer`; an
  agent under any other key can be in a flush but its entry is never counted.
- **`project`**: an absolute path to the shared repo. The add-on will not load without it.
- **The branch** is `origin/main`. A repo whose shared branch has another name never shows a push.
- **The lead's messages.** The lead tells each agent its part with a peer message whose FIRST line is
  `flush <number>: <word>`. The words: `full` (hold your work for this push), `notes` (write your notes only),
  `released` (your part is over), `docs` (the notes round has begun), `fix` (a fix push; held like `full`),
  `cancelled`. The highest number wins; flushes never overlap.
- **The lead's commits**, read from `git log` every 5 seconds, the newest 120 on `HEAD` and on `origin/main`:
  `chore(queue): read flush <n>` and `chore(queue): close flush <n>`. A flush is two pushes: its own, then a
  notes round numbered n+1 whose subjects carry `docs round after <n>`. A third push carries `fix after <n>`.
  A commit on `HEAD` only means "testing"; the same commit on `origin/main` means "pushed".
- **Queue entries.** Files in `<project>/docs/push-queue/` named `<key>-<anything>.md`, the key in lower case
  (`c-new-report.md`, `integrator-….md`). Only names are read. They give the "3 of 5" count while agents get ready.
- **Sign-off.** An agent ends its part with a reply whose last line is `Ready to clear.` (or `Ready to compact.`),
  then is cleared or compacted. The hooks (`hooks.md`) report both at once; the transcript is the fallback.

A team missing any one of these gets a view that is empty or stuck on one step. It is never wrong in a way that
changes their repo, since nothing here writes.

## What the user sees while a flush runs

- **The sidebar** gets a one-line tracker ("FLUSH 12 · Committing · 3 of 5") with an 8-part bar, and the rows regroup
  under IN THIS FLUSH, NOTES ONLY and FREE. Each row shows its own stage: Getting ready, Waiting on commit, Committed, Notes
  round, Signed off, Compacting, Compacted or Cleared; Writing notes for a notes-only agent.
- **The steps**, in order: Getting ready, Committing, Pushing, Checks, Notes round, Pushing notes, Clearing lanes,
  Clearing Integrator, Done. On Done the bar fills, "Flush 12 done" shows a summary line for about 6 seconds, and
  the rows go back.
- **The lead's own row** reads "Running the flush". If its tmux window is gone it reads "Integrator not running";
  if it has had no turn for 5 minutes mid-flush, "Integrator idle N min".
- **The composer of a held agent** shows one line: "Waiting on the commit" beside a softly pulsing amber dot, or
  "Signed off · …". Send then asks "Send now" or "Send when free"; the second holds the message until that agent's
  part is over, then sends it by itself.
- **After its part**, an agent's first turn reads "Back from flush" and does not mark the row unread, until the
  user sends it something.
- **The phone** (`phone.md`) gets a Flush strip above the agents and a Flush screen with every step and each
  agent's stage.
- **Lock-screen alerts** (phone only, and only while the user is away from the Mac): "Flush N done", and "Flush N
  is waiting on you" when an agent in the flush has needed them for 15 minutes with no click in Control Room. Each
  has its own switch in Settings › Alerts: "Flush done", "Flush delayed".
- **The account switch** (`accounts.md`) gains "Switch when the flush ends".

**When it ends by itself.** A flush is Done once its notes round has been on `origin/main` for 30 minutes, cleared
or not. A flush with nothing new for 6 hours leaves the view. A flush seen Done never reopens, except for a fix push.

## Steps

1. Read the user's roster (`agents.md`) and confirm which row is the lead.
2. Back up `~/.control-room/config.json`. Set `integrator` to the lead's roster key and add `"integrator"` to `addons`.
3. Only for a team that meets every line of "What the flush view expects": set `project` (if unset) and add
   `"flush"` to `addons`. Check first, with the user: `git -C <project> rev-parse origin/main` answers, and
   `ls <project>/docs/push-queue` exists.
4. Parse the config (`python3 -m json.tool`), read it back, then ask for the restart.

## Known limits (tell the user when one applies)

- **The flush view cannot be fitted to another team's protocol by config.** The names `Integrator` and
  `Researcher`, the letters A to H, the branch, the commit subjects and the queue folder are in its code. A team
  that works differently needs an add-on of its own.
- **The key `integrator` does not rename the flush view's lead.** With `integrator` set to another key, the lead
  add-on works and the flush view still looks for `Integrator`.
- **A missing key turns an add-on off without a word in the app.** `flush` listed with `project` or `integrator`
  unset simply does not load. If the view never appears, read the config first.

## Check

- **Lead:** open Broadcast: the "Context check" card is there and its text names the lead. Remove the add-on and
  it is gone.
- **Flush, off a real flush only.** Do not send a `flush N:` line or make a queue commit to test it: the other
  agents would act on it. Until the team's next flush, say plainly that the view was not checked.
- **At the next flush:** the tracker appears when the lead's first `flush N: full` message lands; the count moves
  as queue entries appear; "Committing" follows the `read flush N` commit on `HEAD` (its count and each agent's release from
  "Waiting on commit" come from `web/src/lib/flush-manifest.json` as committed at that read: `{ entries: [{ agent,
  msg }] }`, an entry done once `HEAD` has a commit whose subject is its `msg`; with no such file an agent stays held
  until the close); "Checks" follows the `close flush N` commit reaching `origin/main`; every held agent ends on Cleared or Compacted; the bar ends on Done.
- **Stuck on Getting ready** with commits made: compare one commit subject against the two patterns above, letter
  for letter, and `git -C <project> log -n 3 origin/main`.
- **An agent missing from IN THIS FLUSH:** the first line of the lead's message to it was not `flush N: …`, or the
  sender's session name does not start with `Integrator`.

## Turning it off

Remove `"flush"` (and `"integrator"`, if they want no lead) from `addons` and restart. The tracker, the groups,
the composer line, the phone's strip and screen, both alerts and "Switch when the flush ends" go; the sidebar
shows its normal groups. `flush` needs the `integrator` key, not the `integrator` add-on, so the lead can be turned
off alone and the key left set. Nothing in the project changes either way.
