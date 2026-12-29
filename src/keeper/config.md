# The settings file

For the keeper, never shown to the user. Everything about this user lives in one file, `~/.control-room/config.json`:
a JSON object, mode 600, never in any repo. You edit it for them; there is no settings form for these.

## How it behaves

- **Read again on every save.** `groupNames`, `compactPrep`, `prompts`, `holdSends`, `fish`, `selfClear`, `leanStart`, `linkAgentMessages` and `moveToSwitchboard` take effect at once,
  and so does a `roster` edit that only renames, re-letters, moves to or from the desk, mutes or reorders existing
  rows. Adding or removing a row, or changing a row's `dir`, `settings` or `env`, needs a restart, as does any other key:
  Switchboard shows "Settings changed" with Restart at the bottom of its sidebar.
  When the user asked you for the change, you may restart Switchboard yourself (quit it and open it again); otherwise
  leave the Restart button to them. Open it with `env -u ELECTRON_RUN_AS_NODE open -a "Control Room"`: your shell may
  carry `ELECTRON_RUN_AS_NODE=1`, `open -a` passes it on, and the app then exits at once with no window, while the
  background restarter, seeing Switchboard gone, stops every agent until it is back.
- **A missing or wrong value turns its part off, silently.** It is never guessed and nothing warns. So after every
  change: read the file back, restart, and look for the part.
- **A file that is not valid JSON counts as empty**: every part goes off at once. Back it up before each edit and
  parse what you wrote before you restart.
- **Paths are absolute.** A relative path, or one starting with `~`, counts as unset.

## Keys every user has

| Key | What it is | Unset |
|---|---|---|
| `sourceDir` | The source folder (`install.md`). The self-check's signals check starts its throwaway sessions there, because claude trusts that folder. | They start in the installed app's folder, which claude does not trust, and that check fails. |
| `userName` | Their first name, as agents read it in Switchboard's notes to them ("Sam declined this…") and on the phone's passkey. Letters, spaces, `.` `'` `-`; at most 40. | "The user". |
| `roster` | Their agents, one row each: `{ "key", "name", "letter"?, "desk"?, "muted"? }`. `key` is the agent's tmux window name. | No agents listed. |
| `tmuxSession` | The tmux session holding the agents' windows (`agents.md`). Letters, digits, `_`, `-`, spaces inside; at most 40. | `cc`. |
| `keeper` | Your own roster key. You own Switchboard's own two robot rows and get their "fix it" asks. | Those rows have no owner. |
| `addons` | The add-ons turned on: folder names under `src/addons/`, e.g. `["robots"]`. | None: core runs alone. |
| `keeperSeen` | The version you last told them what's new in (README § What's new). Only you write it. | You set it to the running version at your next start, saying nothing. |

## Keys that turn a part on

| Key | Part | Value |
|---|---|---|
| `screenshotsDir` | Screenshots (`screenshots.md`) | Their screenshots folder. |
| `devServers` | The shared dev servers (Dev servers on the rail; the lane command `src/bin/devserver.js up`) | A list of `{ "id", "name", "dir", "port", "readyPath", "stopLock" }`: `id` letters, digits, `-`; `name` the project's own name; `dir` the absolute folder holding `node_modules/next`; `readyPath` default `/`; `stopLock` an absolute lock folder its builds take. Unset = no Dev servers area. |
| `phoneHost` | The phone door, its lock-screen alerts, a mail add-on's sidebar address | A bare host name (`mac.example.ts.net`): no `https://`, port or path. |
| `deviceOnly` | A Mac nobody sits at: no window, no Dock icon, only a menu bar icon | `true`, and only with `link` in `addons` (ignored without it). Set up and linked by one pasted line at that Mac (`link.md`), which writes this. Restart to apply. |
| `agentRoster` | Each agent is told, at a conversation's first prompt, who the other agents are and how to reach them (`agents.md` § Talking to an agent) | `false` = off; unset or `true` = on. Read at each prompt, no restart. |
| `linkAgentMessages` | Agents on this Mac may message agents on a linked Mac, and take theirs (`link.md` › Agents' messages) | `false` = off; unset or `true` = on once a Mac is linked, and only with `link` in `addons`. Needed on both Macs. Takes effect at once, no restart; the user's own switch is in Settings › Macs, or the menu bar icon's menu on a Mac with no window. The old key `linkAgentSends` is ignored. |
| `phoneDirect` | The phone app served by another Mac of the tailnet may call this Mac itself, so one home-screen app shows every Mac | On by default with a Tailscale `phoneHost` (`mac.example.ts.net`); `false` turns it off. No link needed: a phone paired here from another Mac's app (Add a Mac…) lets that app in until the phone is removed. A phone paired while it is on gets a passkey under the tailnet's name. Read at start. |
| `deviceRestarter` | The background restarter on a `deviceOnly` Mac (it has no Settings to turn it on in) | `true` = on. Written by that Mac's setup (`link.md`); read only with `deviceOnly`. |
| `macName` | The line under "Switchboard" on the phone's sign-in page | What they call this Mac (`Office Mac`): letters, digits, spaces, `.` `'` `-`; at most 40. Unset = no line. |
| `moveToSwitchboard` | Offers this Mac the move to its new identity (`move.md`) | `true` = the Move row shows in Settings › Updates, or in the menu bar icon's menu on a Mac with no window. Unset = no row. Set it only when the user asks to move this Mac. Only for an app installed from a release. Takes effect at once, no restart. |
| `updateFeed` | Updates for a copy installed from the disk image (`install.md` › Updates) | The https link of the release list it checks (`https://api.github.com/repos/<owner>/<repo>/releases/latest`). Unset = the one the disk image was built with. |
| `linkBrowser` | The link router add-on (`linkrouter.md`): the browser links open in on this Mac | One bundle id (`com.google.Chrome`). Unset = Safari. |
| `browsersDir` | Browser live view | The folder their project's browser launcher registers its browsers in. |
| `parkedDirs` | Account switch | A list of folders, each signed in once (`accounts.md` step 3). |
| `weatherStation` | The aquarium's weather | A National Weather Service station, 4 letters or digits (`KORD`). |
| `fish` | The aquarium's creature per agent | `{ "<roster key>": "<species>" }`; unset = each roster agent its own creature, in roster order. |
| `groupNames` | The sidebar's two headings (also the phone's Agents screen, Find and Broadcast's quick pick) | `{ "agents": "Team", "desk": "Helpers" }`: the roster rows not on the desk, then the desk rows; unset = "Agents" and "Desk". Add `"one": "helper", "many": "helpers"` (both or neither) to change the word Self-check's sentences and Notes' labels ("From agents", "Set agent only", "No agent") and the account switch's sentences, Find, Broadcast's button and the Today page use for an agent; unset = "agent" and "agents". |
| `hookTemplates` | The hook templates (`hook-templates.md`) | `{ "<id>": true \| false \| { options } }`; a template runs only when it is also wired in Claude Code's settings. Any value answers the setup step; unset = never asked. |
| `compactPrep` | What Compact's message asks an agent to do before it signs off (`permissions.md`) | One plain line that follows "Before you compact: "; unset = "save anything from this session that must not be lost, wherever this project keeps its notes". |
| `dbWriteWords` | Which commands Run's confirm flags as "Writes to the database" | A list of their own script names that write to their database (`["db-push", "_sql.mjs"]`); unset = only the built-in signs (`psql`, `supabase db`, SQL write verbs). |
| `appIdPrefix` | The installed apps' hidden names (bundle ids) to macOS (`lib/appid.js`, read at install) | Reverse-DNS they own (`com.example`); unset = `local`. Changing it later makes macOS treat the app as new: keychain prompts, the phone passkey and the default-browser choice are granted again once. |
| `holdSends` | The wording of Broadcast's Hold message | One plain line naming their live sends; unset = "email, texts, payments, pushes". |
| `prompts` | The wording of Broadcast's saved messages and their card hints | A map by id (`wrap`, `back`, `tidy`, `hold`, `context`) of `{ "text": …, "hint": … }`, either part optional. A text is one line of at most 700 characters (`{sends}` and `{lead}` are filled in), a hint one line of at most 40; unset = the built-in wording. |
| `loginWords`, `loginTrim` | How a browser's login is named on a row | A map of lower-case part → written name; a list of parts dropped from either end. |
| `launchMarks` | Env names a Run carries over from its agent's launch | A list of names; unset = none. |
| `project`, `selfTests` | The project the shared-repo parts watch; its scripts the self-check runs with `--self-test` | A folder; up to 8 `.js`/`.mjs` paths inside it. |
| `watchdogDir`, `watchdogLogs`, `watchdogJob` | A program of their own that restarts agents (`accounts.md`): the model switch writes its requests to and reads its answers from `watchdogDir`, the account switch reads its `manifest.json` and the logs in `watchdogLogs`, and a model pick starts the launchd job `watchdogJob` | Two absolute folders and a launchd label. Almost no user has such a program: leave all three unset (the model switch is then off). |

An add-on's own keys (`linkRules`, `linkApps`, `robots`, `runDir`, …) are in its guide, not here.

## Add-ons

An add-on is a folder under `src/addons/` with a `manifest.json`: `needs` (config keys it cannot run without),
`settings` (keys it may also read), `conflicts` (add-ons it cannot run beside). To turn one on:

1. Read its manifest. Set every key in `needs` first.
2. Add its folder name to `addons`. Order matters: when two conflict, the earlier name wins and the later is off.
3. `npm run install-app` again if the add-on has a `build.mjs` (its install step runs only for add-ons the config
   lists), then restart.

An add-on stays off when its name is not a folder, its manifest is broken, a `needs` key is unset, or it conflicts
with one already on. The Mac's Settings list then ends with one line naming the add-on and which of those it is (the
phone shows none). If a part does not appear, read that line before anything else. A name in `addons` that is not
lower-case letters, digits and dashes is dropped with no line.

## Other files in `~/.control-room/`

Switchboard writes these itself; never edit them: `events/` and `status/` (what the hooks write), the socket files,
saved tokens and keys (mode 600: never print one), and its logs. What YOU learn about this user goes in files of your
own beside them, which updates never touch.

## Check

`python3 -m json.tool ~/.control-room/config.json` exits 0, `stat -f %Lp ~/.control-room/config.json` prints `600`,
and after the restart the part you turned on is there.
