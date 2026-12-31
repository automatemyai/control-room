"use strict";
// Switchboard main process:
// - polls `tmux list-panes` (the agents' session only: config tmuxSession, default cc) to learn which pane is which agent,
// - tails ~/.control-room/events/events.jsonl (written by hooks/cr-hook.mjs) to drive agent states,
// - tails each agent's session transcript to feed its chat pane and activity line,
// - tracks each lane's running sub-agents from its transcript (lib/subagents.js),
// - lists slash commands for the composer (lib/commands.js; names and descriptions only),
// - reads each agent's status file (hooks/cr-status.mjs) for its context ring and the plan-usage meters,
// - reads the screen of an agent in needs-you to show its permission or question dialog as a card
//   (kept in memory only, never written to disk),
// - types into a pane only through actions.js (composer.js, answerer.js), on the user's click or Enter,
// - runs a command from a chat code block only on the user's click in the Run confirm, in tmux session crrun
//   (runner.js, run-actions.js), never in cc,
// - derives the flush view from transcripts and the project's queue commits, and clocks how long a lane in the
//   flush has waited on the user (addons/flush; it sends no text message),
// - counts D, F, G and Researcher's unread bot-board posts for the mail chips, read-only (mailwatch.js),
// - serves the phone page and the same window.cr functions to a passkey-signed-in phone on 127.0.0.1:4180
//   (phone/server.js, phone/auth.js; published to the user's tailnet by `tailscale serve`),
// - sends lock-screen alerts to that phone only while the user is away from the Mac (alertwatch.js, phone/push.js),
// - pages, searches and recaps the loaded chats for both doors (chattools.js),
// - keeps the user's mail sidebar token for the native Inbox view: the token kept in a 0600 file in the app's
//   data dir (desk.js DESK_STORE "file"; the keychain only for a one-time migration), the Inbox entry's count read from the Mail lane's route (inbox.js),
// - checks weekly, and after a Claude Code update, that the signals it reads still have their shapes (selfcheck.js),
// - notices a new install and offers one "Update" (window reload or app relaunch), acting only on the user's click or tap (updates.js),
// - lists the user's Mac automations (launchd jobs under config robots.prefix) with schedule, last run and health, read only (robots.js),
// - shows a held Chrome login as a view-only live thumbnail while someone looks (browsers.js; cdp.js is the one
//   allowlisted door to Chrome: screencast start, ack and stop on 127.0.0.1, nothing else),
// - switches the user's Claude account on the user's click: asks the lanes, swaps the sign-in, guards it, watches the lane watchdog
//   bring every lane back (account.js; the sign-ins stay in main's memory, keychain to keychain).

// A Mac app starts with no LANG, so every child inherited none and tmux printed a tab in a "#{…}\t#{…}" format as
// "_" (measured 12-17: every Wrap up clear said "no live session"). Its children get a UTF-8 locale unless one is set.
if (!process.env.LC_ALL && !process.env.LC_CTYPE && !process.env.LANG) process.env.LC_CTYPE = "en_US.UTF-8";
const { app, BrowserWindow, ipcMain, screen, shell, clipboard, powerMonitor, safeStorage, session, dialog, protocol, nativeImage, systemPreferences } = require("electron");
// First, before any module of ours: a dev snapshot never shows an error dialog (snapshot-guard.js).
require("./snapshot-guard").install({ dialog, exit: (code) => app.exit(code) });
const path = require("path");
const os = require("os");
// A rehearsal of the move on a scratch home (lib/rehearsal.js; CR_REHEARSAL): its own port, its own tmux servers, no
// link schemes, launchd left alone. Read first: a switch that is not whole ends this start before anything is touched.
const REHEARSAL = require("../lib/rehearsal").read();
if (REHEARSAL.refused) { console.error("rehearsal: " + REHEARSAL.refused); process.exit(1); }
if (REHEARSAL.on) { require("fs").mkdirSync(REHEARSAL.tmuxDir, { recursive: true, mode: 0o700 }); process.env.TMUX_TMPDIR = REHEARSAL.tmuxDir; }
// The move's first start (move.js; SPEC "The move: the switch"): the new app, opened by the move's shell, takes the
// settings in HERE, before anything of ours reads a folder. Any other start returns at once. A take-in that failed
// has put everything back and exits non-zero: the shell then reopens the old app.
if (!process.env.CR_SNAPSHOT) require("./move").firstStart({ home: os.homedir(), appData: app.getPath("appData"), appDir: path.join(__dirname, "..", ".."), version: app.getVersion(), exit: (c) => app.exit(c),
  refuse: (why) => dialog.showErrorBox("Switchboard", why) }); // Switchboard opened by hand on a Mac whose Control Room has not moved
// A moved Mac keeps its settings under the new name (lib/home.js); an unmoved one is left on Electron's own choice.
const { crHome, movedDataDir, SCHEMES } = require("../lib/home"); // the app's home folder and link schemes
{ const moved = movedDataDir(app.getPath("appData")); if (moved) app.setPath("userData", moved); }
const Button = require("../lib/buttontag");
const Broadcast = require("../lib/broadcast");
const fs = require("fs");
const { execFile, execFileSync, spawn } = require("child_process");

const { createRoster, TMUX_SESSION, PANE_FORMAT, looksLikeClaude, buildSockMap, resolveAgentKey, peerFromPrompt } = require("../lib/agents");
// The user's agents, from private config (config.js roster); read once at launch, a change needs a restart.
const { agents: AGENTS, defaultMuted: DEFAULT_MUTED, update: updateRoster, parsePaneList, keyFromAddress, keyFromPeer, keyFromLabel } =
  createRoster(require("./config").rosterRows());
const { initialRecord, applyEvent, applyCompacted, applyPeerAsk, applyPeerNotes, applyHisMessage, applyPeerDone, doneAtOf, setLastTool, replyLine, lookingAt, limitPaused, hookLimit, laneRunning, applyLaneSession, applyIdleSession, applyStopped, adoptVerdict, wakeSnooze } = require("../lib/state");
const { stepLimit, noticeText, modelName } = require("../lib/limits");
const FA = require("../lib/folders");
const Registry = require("../lib/registry");
// Folder access (SPEC "Folder access"): the answer of the user's last folder click, kept for the self-check card and
// Settings. Only a click reads a folder (askFoldersNow); nothing on a timer does.
const saveFolders = (folders) => { if (store) store.set("folderAccess", { at: Date.now(), folders }); schedulePush(); };
const askFoldersNow = async () => { const got = await FA.askFolders((p) => fs.promises.readdir(p), os.homedir()); saveFolders(got); return got; };
const { parseLines } = require("../lib/transcript");
const { fold } = require("../lib/fold");
const { sessionsByKey, keyFromSessionName, sessionStatus, trustedStatus, projectDirName, pidsFromSessionFiles, mergeSockMaps, needsPs } = require("../lib/sessions");
const { openEventLog } = require("../lib/eventlog");
const { createSubs, applySubItem, endSubByAgent, pruneSubs, listSubs } = require("../lib/subagents");
const { createBg, applyBgItem, pruneBg, listBg, withCount, bgCount } = require("../lib/bgtasks");
const { CommandReader } = require("../lib/commands");
const { LineTailer } = require("../lib/tailer");
const PastChats = require("../lib/pastchats");
const LastAsk = require("../lib/lastask");
const { StatusReader, latestUsage, sessionIdOf } = require("../lib/status");
const modelPick = require("../lib/modelpick");
const { modelFamily, modelMatches } = require("../lib/ui");
const modelPin = require("../lib/modelpin");
const pinOf = (key) => modelPin.readPin((sessionInfo.get(key) || {}).cwd); // the lane's locked model id, or null (SPEC § Model switch › Locked lanes)
const { Store } = require("./store");
const { Composer } = require("./composer");
const { Answerer } = require("./answerer");
const { PaneLocks } = require("./panelock");
const { fromAppWindow } = require("./guard");
const { clampBounds } = require("../lib/bounds");
const { badgeCount, badgeText } = require("../lib/ui");
const VisibleNote = require("../lib/visiblenote");
const { parseDialog, cardFor, cardNote, promptWatch, phantomHold, phantomHead, cantReadEntry, CANT_READ_SCREENS_MAX, stampBlock, chromeRefusal, CHROME_REFUSED, fingerprint } = require("../lib/dialog");
const { inputBox, modeFromScreen, typeKeys } = require("../lib/prompt");
const { registerActions } = require("./actions");
const { startPermit } = require("./permit");
const { startNotesDoor } = require("./notesdoor");
const { clearLane, clearNote, clearKind } = require("./clearlane");
const { ringCtx, noteName, projectsOf, projectFor, notePathFor } = require("../lib/selfclear");
// The selfClear.projects entry an agent's folder is in (move list R1), and the note Switchboard's runner reads for it.
const scProjectOf = (key) => projectFor(projectsOf(CONFIG.config()), (sessionInfo.get(key) || {}).cwd);
const crNoteOf = (key) => notePathFor({ home: os.homedir(), name: noteName((tmuxAgents.get(key) || {}).windowName), project: scProjectOf(key) });
const StartRead = require("../lib/startread");
const { McpDrive } = require("./mcpdrive");
const { serial } = require("../lib/serial");
const { startRuns } = require("./run-actions");
const devSnapshot = require("./snapshot");
const { createWeatherWatch } = require("./weatherwatch");
const { createConnectorsWatch } = require("./connectors");
const { createStateApi, registerStateIpc } = require("./state-api");
const { createFed } = require("./aquarium-fed");
const { createNotes } = require("./notes");
const { createShots, registerShotsIpc } = require("./shots");
const { createPhoneDoor } = require("./phone/door");
const { createAlertWatch } = require("./alertwatch");
const { noticeAlert, noticeIsNew } = require("../lib/alerts");
const { createChatTools } = require("./chattools");
const CONFIG = require("./config"); // The user's private settings (main/config.js)
const LanePower = require("./lanepower");
const LANE_POWER_FILE = path.join(path.dirname(CONFIG.FILE), "lane-power.json"); // the lanes watchdog reads it (SPEC "Quit and restart")
let comingWatch = null;   // "coming up" words per row while the background restarter is on (comingwatch.js)
let restarterJob = null;   // the background restarter's launchd job (restarterjob.js); null where a lanes watchdog restarts
let macNotify = null, notifyError = ""; // Settings › Alerts › This Mac (macnotify.js): the notifier, and why the last Turn on didn't take
let openLoginJob = null, loginError = ""; // Settings › Quit and restart › Open at login (loginjob.js, name "login"): the job, and why the last Turn on didn't take
let restarterError = "";   // why the last Turn on didn't take ("" = none), for Settings › Quit and restart
let settingsRestart = 0; // how many saves changed a startup-only setting since this app started ("Settings changed" pill)
require("../lib/aquarium").setAssign(CONFIG.fish()); // the creature per agent, for main's own mail tank and the mail sidebar's page
const { createDeepLinks, isBuiltApp } = require("./deeplinks");

// A click in the page: through the link router (the laptop when the user's switch is on and it is here, else this Mac's
// browser: Dia in the link's profile, linkrouter.js openOnMac). Before the router is up: the default browser.
function openLink(url) {
  if (linkRouter) { linkRouter.route(url, "app"); return; }
  shell.openExternal(url);
}
const { createSelfCheck, claudeVersion } = require("./selfcheck");
const ADDONS = require("./addons");
const ADDONS_NOW = ADDONS.resolve(require("./config").addons(), require("./config").config());
const ADDON_ON = new Set(ADDONS_NOW.on.map((a) => a.name));
const ADDON_PAGES = ADDONS.pages(ADDONS_NOW.on);
// Device-only mode (SPEC "Device-only mode"): config deviceOnly with the link add-on on. No window, no Dock icon, no
// first-open page; everything main does for the phone and for linked Macs runs as usual. Without the link add-on the
// key is ignored (a Mac with no window and no linked Mac to show it would have no way in). Never in the dev snapshot.
// The menu bar's shade for its coloured icon (SPEC "Menu bar icon" › "The icon's colour"): the bar's own, asked of
// macOS while a coloured picture is up (barshade.js: the wallpaper decides it, not the mode). Until it answers, or
// when it cannot, the Mac's own appearance; never the app theme's (nativeTheme follows the theme picked in Settings).
const barShade = require("./barshade").createBarShade({ execFile,
  fallback: () => { try { return require("electron").systemPreferences.getUserDefault("AppleInterfaceStyle", "string") === "Dark"; } catch { return false; } },
  onChange: () => { if (menuBar) menuBar.refresh(); } });
const menuBarDark = barShade.dark;
const DEVICE_ONLY = require("./config").deviceOnly() && ADDON_ON.has("link") && !devSnapshot.snapshotMode();
// The mail add-on's on-screen rules (its setting's name); null while the add-on is off, so the setting is not one.
// The mail add-on's main half (the add-on whose manifest role is "mail": its folder's main.js), or null.
const MailMain = ADDONS.mainOf(ADDONS_NOW.on, "mail");
const MailOnScreen = MailMain ? MailMain.onScreen : null;
// The private desk add-on (src/addons/desk, one user's own, not shipped): the Inbox, desk and desk agents, sidebar
// chat, email draft cards, thread proposals and steps, mail chips. Off = every one of them null; each consumer treats null as off.
const DeskAddon = ADDONS.mainOf(ADDONS_NOW.on, "desk"); // its folder's main.js (manifest role "desk")
const { createSignalCheck } = require("./signalcheck");
const { createBrowsers } = require("./browsers");
const { createUpdates, registerUpdateIpc, veilColor } = require("./updates");
const { createAccountSwitch } = require("./account");
let signedOutNow = null; // the lanes watchdog's confirmed signed-out outage { since, alertedAt } or null (readSignedOut)
const { createRelaunch } = require("./relaunch");
const { clearStaleHolders } = require("./stalelock");
const { accountLaneDeps } = require("./account-lanes");
const { createChatFiles, withLinked } = require("./chatfiles");
const CRFiles = require("../lib/chatfiles");
const MAIL_APP = CRFiles.setMailApp(ADDONS.mailApp(ADDONS_NOW.on)); // the mail app a thread marker names; null = no mail add-on, no thread chips
// The tmux session holding the agents: config tmuxSession, else "cc". The hidden dev snapshot may point it at a throwaway session.
const SESSION = (devSnapshot.snapshotMode() && process.env.CR_TMUX_SESSION) || CONFIG.tmuxSession() || TMUX_SESSION;

const EVENTS_FILE = path.join(crHome(os.homedir()), "events", "events.jsonl");
const EVENTS_ROTATE_BYTES = 20 << 20;
const TRANSCRIPT_TAIL_BYTES = 4 << 20;
const MAX_ITEMS = 1000;
const TMUX_CANDIDATES = ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux", "/usr/bin/tmux"]; // the usual folders; then the app's PATH; then the tmux inside the app (lib/bundled.js)
const KEYS = new Set(AGENTS.map((a) => a.key));
// The lead agent (the integrator add-on), else null.
const LEAD = ADDON_ON.has("integrator") ? require("../addons/integrator/main").leadKey(CONFIG.config(), AGENTS) : null;
const LETTERS = AGENTS.map((a) => a.letter).filter(Boolean); // the roster's lane letters
const Themes = require("../lib/themes");
const SETTINGS = { theme: Themes.ids(), appearance: Themes.APPEARANCES, railWidth: null, railShut: [true, false], layout: null, phoneServer: [true, false],
  alertStuck: [true, false], alertDone: [true, false], alertNeeds: [true, false], alertWaiting: [true, false], alertNotify: [true, false], alertProposal: [true, false], alertSignedOut: [true, false], ...(MailOnScreen ? { [MailOnScreen.SETTING]: [true, false] } : {}),
  notesOpen: [true, false], notesWidth: null, paneWeights: null, rowShare: null, zoom: null, sideSplit: null, sideFold: ["", "notes", "shots", "notes shots"], sideOrder: ["notes", "shots"],
  lanesWhenQuit: ["keep", "stop"], lanesAfterRestart: ["resume", "wait"], restarter: [true, false],
  openAtLogin: [true, false], // open Switchboard when the user logs in to this Mac (SPEC "Quit and restart" › Open at login; loginjob.js); Mac only, unset = off
  macNotify: [true, false], quietHours: [true, false], quietFrom: null, quietTo: null, // Settings › Alerts: this Mac's own notifications (unset = off; macnotify.js) and quiet hours ("HH:MM", lib/alerts.js validClock; both doors)
  whenClosed: ["menubar", "quit"], // closing the window: keep running in the menu bar (unset) or quit (SPEC "Menu bar icon" › "A Mac with a window"); Mac only
  remoteControl: ["on", "off"], remoteControlAgents: null, appIcon: require("../lib/appicons").IDS }; // Remote Control as the user's choice (SPEC "Remote Control"): the app's answer and each agent's exception, mirrored to lane-power.json too; // restarter: the background restarter's job on or off (restarterjob.js; never where watchdogDir is set); lanes*: Settings › Quit and restart, mirrored to lane-power.json (main/lanepower.js)

// Light or dark for the whole window (vibrancy and the page's prefers-color-scheme follow it): a dark-only theme
// forces dark, else the user's Appearance setting. The dev snapshot's CR_SNAPSHOT_THEME wins there.
function applyAppearance() {
  if (devSnapshot.snapshotMode() && process.env.CR_SNAPSHOT_THEME) return;
  const s = store.get("settings") || {};
  require("electron").nativeTheme.themeSource = Themes.themeSource(s.theme, s.appearance);
}

// Text size (SPEC "Polish › Text size"): the whole window at the saved step, 1 when none. The dev snapshot never
// reads the saved step: it is 1 there, or CR_SNAPSHOT_ZOOM.
function savedZoom() {
  const z = devSnapshot.snapshotMode() ? Number(process.env.CR_SNAPSHOT_ZOOM) : ((store && store.get("settings")) || {}).zoom;
  return require("../lib/sizes").validZoom(z) ? z : 1;
}
// The page scales, the window's own three buttons do not: they are re-centred in the title row, and the page is told
// the step (--zoom) so the row keeps their room clear (styles.css .titlebar, .railopen).
function applyZoom() {
  if (!win || win.isDestroyed()) return;
  const z = savedZoom();
  win.webContents.setZoomFactor(z);
  win.setWindowButtonPosition(require("../lib/sizes").zoomLights(z));
  win.webContents.executeJavaScript(`document.documentElement.style.setProperty("--zoom", "${z}"); true`).catch(() => {});
}

let win = null;
let store = null;
let remote = null;                  // the remote add-on (src/addons/remote/link.js): agents on another Mac, read over ssh; null when off
let appIcon = null;                 // this Mac's app icon (main/appicon.js; SPEC "App icon")
// Files in chat (SPEC "Files in chat"): a reply's trailing [file:<path>] lines become opaque ids before anything keeps or
// sends the item; the page asks by id (state-api.js), the Mac's bytes come from crfile://f/<id>, the phone's from
// GET /api/file/<id>. Open / Show in Finder / Save a copy: the user's clicks in the app window.
const chatFileDeps = { shell, pdfPages: require("./pdfpages").createPdfPages(),
  thumbnail: async (p) => { const img = await require("electron").nativeImage.createThumbnailFromPath(p, { width: 480, height: 480 }); return img && !img.isEmpty() ? img.toJPEG(80) : null; },
  pickSave: async (name) => {
    const opts = { defaultPath: path.join(app.getPath("downloads"), name) };
    const r = await (win && !win.isDestroyed() ? dialog.showSaveDialog(win, opts) : dialog.showSaveDialog(opts));
    return r.canceled || !r.filePath ? null : r.filePath;
  },
  downloadsDir: () => app.getPath("downloads") };
const chatFiles = createChatFiles(chatFileDeps);
const allFiles = withLinked(chatFiles, () => link && link.files); // what the window and the phone ask: a linked Mac's ids too
// Registered before ready (Electron's rule): standard + secure so an <img> or the PDF viewer's frame can load it.
protocol.registerSchemesAsPrivileged([{ scheme: "crfile", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
// The sink the window's session is proxied to (see whenReady): a server on this Mac that drops every connection.
// → true once the session's proxy points at it.
let pageSeal = false;
function sealNetwork() {
  return new Promise((resolve) => {
    const sink = require("net").createServer((c) => c.destroy());
    sink.on("error", () => resolve(false));
    sink.listen(0, "127.0.0.1", () => {
      session.defaultSession.setProxy({ mode: "fixed_servers", proxyRules: `http://127.0.0.1:${sink.address().port}`, proxyBypassRules: "<-loopback>" })
        .then(() => resolve(true), () => resolve(false));
    });
  });
}
let focusedKey = null;              // the desktop's focused pane (window.cr.focus)
let phoneFocus = null;              // { key, at }: the chat open on a visible phone page, as last reported (phoneFocus)

const records = {};                 // key -> state record
let paneToKey = new Map();          // tmux pane id -> agent key, replaced wholesale on every poll
let tmuxAgents = new Map();         // key -> { paneId, panePid, title, command }
let filedKeys = new Set();          // keys whose pane a live Claude Code session file names (lib/sessions.js pidsFromSessionFiles)
let sockMap = new Map();            // claude pid -> key (peer addresses are uds:/tmp/cc-socks/<pid>.sock)
const laneStatus = (key) => trustedStatus(sessionStatus(sockMap, key, SESSIONS_DIR), records[key]); // lib/sessions.js
let tmuxOk = false;
const transcripts = {};             // key -> { path, tailer, ctx, items[], todo, mode, model, subs, pid, lastReply }
const sessionInfo = new Map();      // key -> { pid, sessionId, cwd } from ~/.claude/sessions
const liveModes = {};               // key -> mode read off the screen after a mode change
const screenModes = {};             // key -> mode last read off the pane's footer (pollDialogs); the composer never shows a bare "Mode" for a running lane
const dialogs = {};                 // key -> card for the dialog on screen (memory only)
let chromeRefuser = null;           // (key, fp, i) → Promise: the Claude in Chrome offer refused by keys (whenReady; refuseChrome)
let permit = null;                  // the hook-fed permission cards (permit.js; SPEC § Prompts from the hook)
const statuses = {};                // key -> parsed status file of its current session
// The model switch (lib/modelpick.js): key -> { want, file, requestedAt, result? } until the lane reports the new model.
// Its folders are the watchdog's (config watchdogDir); unset → "" and the switch is off.
const MODEL_REQ_DIR = CONFIG.watchdogDir() && path.join(CONFIG.watchdogDir(), "model-requests");
const MODEL_RES_DIR = CONFIG.watchdogDir() && path.join(CONFIG.watchdogDir(), "model-results");
const laneModel = (key) => (statuses[key] && statuses[key].modelId) || (transcripts[key] && transcripts[key].model) || null;
let usage = null;                   // account-wide plan usage, or null when the plan reports none
let planLimit = null;               // the app-wide plan limit (lib/limits.js stepLimit): { scope, resetsAt, since } or null
let flushWatch = null;              // the flush view (flushwatch.js); null until the store is read
let waitClock = null;               // how long a flush lane has waited on the user (waitclock.js)
let connectorsWatch = null;         // each lane's MCP servers from Claude Code's logs (connectors.js; SPEC § Connectors)
let weatherWatch = null;            // the user's weather for the aquarium (weatherwatch.js)
let mailWatch = null;               // unread bot-board counts for the mail chips (mailwatch.js)
let phone = null;                   // the phone door (phone/door.js): its server, passkeys and pairing
let phoneDirectWhy = "";            // the self-check's words when config phoneDirect is set and ignored (phone/direct.js mode), set at start
let link = null;                    // the link add-on (src/addons/link/main.js): the user's other Macs (reads and the user's message); null when off
let alertWatch = null;              // lock-screen alerts while the user is away (alertwatch.js)
let mailSidebar = null;             // the mail add-on's sidebar door (MailMain.createSidebar): looking() after a tap there
// Nobody is looking (the Mac locked or idle 5 min, the phone not in use, no tap in the mail sidebar for 5 min): lane C's
// polled sidebar reads hold (ruled 2026-12-02, the hosting bill; the sidebar tap ruled 4:00 PM CST).
const nobodyLooking = () => !!alertWatch && alertWatch.away() && !(mailSidebar && mailSidebar.looking());
let chat = null;                    // paging, search and today's recap (chattools.js)
let desk = null;                    // The user's desk page (the Inbox pane): its saved token and calls (desk.js)
let mailSettings = null;         // The user's own mail sidebar's address and key, Settings on the Mac only (the mail add-on)
let inbox = null;                   // the Inbox entry's count and line (inbox.js)
let mailOnScreen = null;         // whether the mail app has a window on the current desktop (the Mac's Inbox entry steps aside)
let sideTank = null;         // detached CSS-only holder and the one-tank trip clock; launched only by the user's click
let deskAgents = null;              // the Inbox card's Desk and thread-agent counts, from lane C's registry, read only (deskagents.js)
let inboxList = null;               // the inbox add-on's Inbox rows (watch.items), else null
let inboxDraftList = null;          // the inbox add-on's Drafts read (drafts.read), else null
let inboxRules = null;              // the inbox add-on's Clear and Snooze (rules.js), else null
let inboxApi = null;               // the native Inbox view's reads and the user's-click writes (inboxapi.js)
let agentSteps = null;             // the desk's and thread agents' steps and controls (the desk add-on): the mail app's sidebar and CR's Inbox
let sideChat = null;                // the Inbox pane's read-only Sidebar chat section (sidechat.js)
let started = false;                // the window may be made (whenReady's setup is done)
let selfCheck = null;               // the self-check of Claude Code's signals (selfcheck.js)
let freshRestart = null;            // Start yourself over (lib/freshrestart.js): { tick() } (whenReady)
let updateQueue = null;             // Restart at next idle (lib/updatequeue.js): { add(lanes, version), tick() } (whenReady)
let selfSwitch = null;              // no lanes watchdog: the model switch's own restarter { tick(), result(key) } (whenReady)
let claudeAct = null;               // the self-check card's Switch / Restart idle buttons (claudeact.js), set at whenReady
let claudeUpdates = null;           // Settings › Claude Code updates (claudeupdates.js): { get(), set(pick), ensureDefault() }, set at whenReady (Mac only)
let workflows = null;               // the workflows add-on (src/addons/workflows/main.js): open runs read from their folders; null when off
let robots = null;                  // The user's Mac automations, read only (robots.js)
let outside = null;                 // outside messages: partners' message services sorted to agents, read only (addons/messages)
let signalCheck = null;             // Claude Code's hook signals re-measured on a mock API (signalcheck.js)
let laptop = null;                  // Open on laptop: the user's laptop opens a link over SSH (laptop.js)
let linkRouter = null;              // every link → the laptop when it is here (linkrouter.js; Link Router.app hands links in)
let browsers = null;                // held Chrome logins and their view-only screencasts (browsers.js)
let updates = null;                 // the installed build vs the running one (updates.js)
let menuBar = null;                 // the menu bar icon while it is up (menubar.js): always in device-only mode; on a Mac with a window, while closing the window keeps the app running
let closedBar = null;               // a Mac with a window: { sync() } puts that icon up or takes it down with the setting whenClosed
let leaving = false;                // a real quit or the Update relaunch is under way: the windows closing now are not the user closing the window
// Started by the Update button's relaunch (relaunchApp): the first window fades in (renderer/update.js).
let freshFromUpdate = process.argv.includes("--cr-updated"); // relaunch.js UPDATED_FLAG
let account = null;                 // the Claude account switch (account.js)
let onboard = null;                 // the first-open page (onboard.js): only while the config names no keeper
let agentStart = null;              // the Start card of an offline agent with a folder (agentstart.js)
let devServers = null;              // shared dev servers (lib/devservers.js, SPEC "Dev servers"): null when the config sets none
let emailDrafts = null;             // email draft cards and Drafts waiting (emaildrafts.js)
let runNotes = null;                // run notes (runnotes.js): also carries the Sent note from emaildrafts.js
let itemSeq = 0;                    // every transcript item's number (seq): the paging cursor
let olderFloor = 0;                 // the lowest seq handed out: older sessions read on scroll-up number below it (pastchats.js seqsBelow)

// ---------- tmux ----------

const tmuxFound = require("../lib/bundled").pickTmux(TMUX_CANDIDATES, { env: process.env, execPath: process.execPath, isFile: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } } }); // null: none (the first-open page says so)
const tmuxBin = tmuxFound || "tmux";

// envPath: the PATH for what the command starts (an agent's tmux window takes the tmux command's PATH).
function exec(bin, args, envPath) {
  const env = envPath ? { ...process.env, PATH: envPath } : undefined;
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: 3000, maxBuffer: 8 << 20, env }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}
// A key or paste aimed at a remote agent's window is refused here, whoever asked (SPEC § Remote agents: sends stay off).
const runTmux = (args, opts) => { const no = require("./snapshot-guard").tmuxRefusal(args) || (remote && remote.blockedCall(args)); return no ? Promise.reject(new Error(no)) : exec(tmuxBin, args, opts && opts.path); };

async function pollTmux() {
  // Only the pane list failing means tmux is down; a fault after it (session files, ps, adopting transcripts) keeps
  // the lanes as listed and is logged, instead of blanking every lane as "not running".
  let parsed;
  try { parsed = parsePaneList(await runTmux(["list-panes", "-a", "-F", PANE_FORMAT]), SESSION); }
  catch { tmuxOk = false; tmuxAgents = new Map(); paneToKey = new Map(); filedKeys = new Set(); schedulePush(); return; }
  tmuxOk = true;
  paneToKey = parsed.panes;
  tmuxAgents = parsed.agents;
  if (remote) { const r = remote.merged(); for (const [k, v] of r.panes) paneToKey.set(k, v); for (const [k, v] of r.agents) tmuxAgents.set(k, v); remoteNow = r; }
  try {
    // Claude Code's session files name their pane ("tmux": "cc:@7.%7"); ps (the pane's child process) covers the rest.
    const fromFiles = pidsFromSessionFiles(SESSIONS_DIR, paneToKey, SESSION);
    filedKeys = new Set(fromFiles.values());
    const running = [...tmuxAgents].filter(([k, a]) => looksLikeClaude(a.command) || filedKeys.has(k)).map(([k]) => k);
    if (!needsPs(fromFiles, running)) sockMap = fromFiles;
    else {
      try { sockMap = mergeSockMaps(fromFiles, buildSockMap(await exec("/bin/ps", ["-A", "-o", "pid=,ppid="]), tmuxAgents)); }
      catch { if (fromFiles.size) sockMap = mergeSockMaps(fromFiles, sockMap); /* else keep the last map */ }
    }
    adoptSessionTranscripts();
  } catch (e) { console.error("tmux:", e && e.message); }
  schedulePush();
}

// A chat shows on app open (and follows a resume) without waiting for the agent's next hook event.
const SESSIONS_DIR = path.join(os.homedir(), ".claude", "sessions");
let remoteNow = null; // the remote add-on's last merge (pollTmux)
function adoptSessionTranscripts() {
  let dirty = false;
  sessionInfo.clear();
  const remoteSessions = remoteNow ? [...remoteNow.sessions] : [];
  for (const [key, info] of [...sessionsByKey(sockMap, SESSIONS_DIR, new Map([...tmuxAgents].map(([k, a]) => [k, a && a.paneId]))), ...remoteSessions]) {
    if (!validKey(key)) continue;
    sessionInfo.set(key, info);
    // A restarted process took its sub-agents with it, even when it resumed the same transcript.
    const cur = transcripts[key];
    if (cur && cur.pid && cur.pid !== info.pid && (cur.subs.size || cur.bg.size)) { cur.subs.clear(); cur.bg.clear(); schedulePush(); }
    if (cur) cur.pid = info.pid;
    // A session opened before its process was known (the app restarted mid-session): its start pid is the first one seen
    // running THIS transcript, so a later /clear in the same process is labeled "Cleared", not "New session".
    if (cur && !cur.startPid && info.pid && info.sessionId && path.basename(cur.path, ".jsonl") === info.sessionId) cur.startPid = info.pid;
    // A stranger's end or failure (another tmux server's %0) or a left session's: not the lane's now.
    const cleared = applyLaneSession(records[key], info.sessionId);
    if (cleared !== records[key]) { records[key] = cleared; dirty = true; schedulePush(); }
    // A stopped turn sends no Stop hook: Claude Code's own "idle" ends "working" (state.js applyIdleSession).
    const idled = applyIdleSession(records[key], info);
    if (idled !== records[key]) { records[key] = idled; dirty = true; schedulePush(); }
    const file = info.remoteTranscript !== undefined ? info.transcript : path.join(PROJECTS_DIR, projectDirName(info.cwd), `${info.sessionId}.jsonl`); // a remote one: its local mirror
    if (!file || !fs.existsSync(file)) continue;
    const rec = records[key] || initialRecord();
    if (rec.transcriptPath === file) continue;
    records[key] = { ...rec, transcriptPath: file };
    if (!transcripts[key] || transcripts[key].path !== file) openTranscript(key, file);
    dirty = true;
  }
  if (dirty) store.set("agents", records);
  saveRegistry();
}

// registry.json (lib/registry.js): rewritten only when an agent's session changed since the last poll.
const REGISTRY_FILE = path.join(crHome(os.homedir()), "registry.json");
let lastRegistry = "";
function saveRegistry() {
  try {
    const rows = Registry.registryRows(AGENTS, sessionInfo), body = JSON.stringify(rows);
    if (body === lastRegistry) return;
    Registry.writeRegistry(REGISTRY_FILE, CONFIG.macName() || os.hostname().replace(/\.local$/, ""), rows);
    lastRegistry = body;
  } catch (e) { console.error("registry:", e && e.message); }
}

// The ids of a thread agent's live proposals, for the lock-screen alert (alertwatch.js ticks once a second; the folder
// is read at most every 5 s).
function liveProposalIds(door, every = 5000) {
  let at = 0, ids = [];
  return () => {
    const t = Date.now();
    if (t - at >= every) { at = t; try { ids = door.list().filter((v) => v.state === "live").map((v) => v.id); } catch { ids = []; } }
    return ids;
  };
}

function isRunning(key) {
  const t = tmuxAgents.get(key);
  return !!t && (looksLikeClaude(t.command) || filedKeys.has(key)); // a native install's pane reports its version
}

// ---------- events log ----------

let eventsTailer = null;
// Events from a session no lane record or session file confirms yet, in log order (state.js adoptVerdict). In memory
// only: a restart inside the hold drops them.
let heldEvents = [];

async function pollEvents() {
  const { lines } = await eventsTailer.poll();
  const queue = heldEvents;
  heldEvents = [];
  const remoteEvs = remote ? remote.takeEvents() : []; // already parsed, pane and transcript renamed (remote/lib-remote.js rewriteEvent)
  for (const line of [...lines, ...remoteEvs]) {
    let ev;
    if (typeof line !== "string") ev = line;
    else try { ev = JSON.parse(line); } catch { continue; }
    if (!ev || typeof ev !== "object") continue;
    if (typeof line === "string" && ev.remoteHost !== undefined) continue; // only the add-on may say an event is remote
    const key = resolveAgentKey(ev, paneToKey, records);
    if (!key) continue; // not one of the tmux agents (e.g. the desktop app)
    enrich(ev);
    queue.push({ key, ev });
  }
  const now = Date.now();
  for (const { key, ev } of queue) {
    const verdict = adoptVerdict(records[key], ev, { laneSessionId: (sessionInfo.get(key) || {}).sessionId || null, laneRunning: isRunning(key) }, now);
    if (verdict === "hold") heldEvents.push({ key, ev });
    if (verdict !== "apply") continue;
    // A peer no lane answers to messaged this lane: a working thread agent's fish meets it at the mail app's edge.
    if (ev.event === "UserPromptSubmit" && ev.from_peer && !ev.peer_key && sideTank) {
      const p = peerFromPrompt(ev.prompt_head); if (p && !p.idle) sideTank.peer(key, p.from, p.name);
    }
    // SubagentStop ends a helper the transcript tracker holds, by agent_id; one that matches none is ignored (SPEC "Hook signals").
    if (ev.event === "SubagentStop" && transcripts[key] && endSubByAgent(transcripts[key].subs, ev.agent_id)) dirty = true;
    const before = records[key];
    const ctx = { key, focused: looking(key), laneSessionId: (sessionInfo.get(key) || {}).sessionId || null, lead: LEAD };
    let after = applyEvent(before, ev, ctx);
    if (after !== before && transcripts[key]) after = applyPeerAsk(after, transcripts[key].items);
    if (after !== before) {
      records[key] = after;
      if (after.transcriptPath && after.transcriptPath !== (transcripts[key] && transcripts[key].path)) openTranscript(key, after.transcriptPath);
      dirty = true;
    }
  }
  if (lines.length) store.set("eventsOffset", eventsTailer.committedOffset);
  if (dirty) { store.set("agents", records); schedulePush(); }
}

// The user is looking at this lane's chat now, on either door (lib/state.js lookingAt; SPEC "When statuses appear and clear").
function looking(key) {
  return lookingAt(key, { desktopKey: focusedKey, windowFocused: !!win && !win.isDestroyed() && win.isFocused(),
    away: alertWatch ? alertWatch.macAway() : false, phone: phoneFocus, now: Date.now() });
}

// Resolve who a SendMessage went to and who a peer prompt came from, by name or by socket pid.
function enrich(ev) {
  if (ev.event === "PostToolUse" && ev.tool_name === "SendMessage" && ev.send_to) ev.target_key = keyFromAddress(ev.send_to, sockMap) || byName(ev.send_to);
  // The hook's from_peer only sees a prompt that STARTS with the wrapper; the app's own read also knows the lead-in line.
  if (ev.event === "UserPromptSubmit" && !ev.from_peer) { const p = peerFromPrompt(ev.prompt_head); if (p && !p.idle) ev.from_peer = true; }
  // An idle notice names the peer that stopped (a label or a uds: address): it ends a wait on that peer (state.js nextWaiting).
  if (ev.event === "UserPromptSubmit") { const p = peerFromPrompt(ev.prompt_head); if (p && p.idle) ev.idle_key = keyFromPeerName(p.name); }
  if (ev.event === "UserPromptSubmit" && ev.from_peer) {
    const peer = peerFromPrompt(ev.prompt_head);
    if (peer && !peer.idle) ev.peer_key = keyFromPeer(peer, sockMap) || byName(peer.name);
  }
}

// A peer's name as an idle notice or a note quotes it ("C: Mail", "Researcher", or "uds:/tmp/cc-socks/<pid>.sock") → key.
const keyFromPeerName = (name) => keyFromLabel(name) || keyFromAddress(name, sockMap) || byName(name);
// A lane named by its session name ("acme-app-c6"), not its label: the live session files say whose it is.
const byName = (name) => keyFromSessionName(name, sessionInfo);

// ---------- transcripts ----------

const PROJECTS_DIR = path.join(os.homedir(), ".claude", "projects") + path.sep;

// Only Claude Code session transcripts, never an arbitrary path that landed in the events log.
// A remote agent's transcript is read from its local mirror (the remote add-on's folder).
const REMOTE_DIR = path.join(crHome(os.homedir()), "remote") + path.sep;
const transcriptFile = (file) => { const r = path.resolve(String(file)); return (r.startsWith(PROJECTS_DIR) || (remote && r.startsWith(REMOTE_DIR))) && r.endsWith(".jsonl") ? r : null; };

function openTranscript(key, file) {
  const resolved = transcriptFile(file);
  if (!resolved) return;
  // A new session in the lane (a /clear, a restart): its chat keeps the earlier ones above a divider (lib/pastchats.js).
  const info = sessionInfo.get(key) || {}, old = transcripts[key], pid = info.pid || null;
  let prior = [], load = null, older = [];
  if (old && old.path !== file) {
    const label = PastChats.labelFor(old.startPid, pid, { switches: store.get("accountSwitches"), started: info.startedAt || 0 }), at = Date.now(), tokens = old.ctx && old.ctx.tokens;
    const entry = { path: old.path, label, at, ...(Number.isFinite(tokens) ? { tokens } : {}) };
    // Replaced before its start's read finished (a /clear a second after the app opened): nothing of it is held yet, so
    // the sessions that read was for, and the replaced one, are read for the new session instead (pastchats.js carryLoad).
    load = PastChats.carryLoad(old.load || old.loading, entry);
    if (load) { prior = old.prior; older = old.older || []; }
    else {
      const divider = PastChats.dividerItem(label, at, ++itemSeq, tokens);
      dividerPast.set(divider, entry);
      const kept = capPrior([...old.prior, ...old.items, divider]);
      prior = kept.prior; older = [...(old.older || []), ...kept.back];
    }
    const past = store.get("pastChats") || {};
    store.set("pastChats", { ...past, [key]: PastChats.remember(past[key], old.path, label, at, undefined, tokens) });
  } else if (old) { prior = old.prior; older = old.older || []; }
  else ({ load, older } = PastChats.splitLoad(((store.get("pastChats") || {})[key] || []).filter((p) => p.path !== file)));
  transcripts[key] = { path: file, tailer: new LineTailer(resolved, { tailBytes: TRANSCRIPT_TAIL_BYTES }), ctx: {}, items: [], todo: null, mode: null, model: null,
    // A /clear keeps the process and its background tasks: carry them over; a new process starts empty.
    subs: createSubs(), bg: old && pid && old.pid === pid ? old.bg : createBg(), pid, startPid: pid, lastReply: null, limit: null, prior, load: load && load.length ? load : null,
    older }; // earlier sessions not read yet, oldest first: read one at a time as the user scrolls up (loadOlderSession)
  if (flushWatch) flushWatch.reset(key, !!old && old.path !== file);
  send("cr:transcript", { key, items: prior, reset: true });
}

// Start-read meter (lib/startread.js): a transcript's first call, when it was read from its first byte, is a start.
function noteStart(key, t, item) {
  const tokens = StartRead.startTokens(item.usage), all = store.get("startReads") || {};
  const next = StartRead.record(all[key], { sid: path.basename(t.path, ".jsonl"), at: item.ts || Date.now(), tokens, shape: StartRead.shapeText(t.startShape) }, Date.now());
  if (next !== all[key]) { store.set("startReads", { ...all, [key]: next }); dirty = true; }
}
// The ring's hover with "· started at 54k" added (ctxTip's own words first).
function withStart(ctx, key) {
  if (!ctx || typeof ctx !== "object") return ctx;
  const tip = StartRead.tipOf((store.get("startReads") || {})[key], Date.now());
  return tip ? { ...ctx, start: tip } : ctx;
}

// What the chat shows: the earlier sessions, then this one. Everything that reads the lane's state uses items alone.
const chatItems = (key) => (transcripts[key] ? [...transcripts[key].prior, ...transcripts[key].items] : []);

// One earlier session read back from its transcript, its divider last (display only: no statuses, drafts or fish).
// No seqs: the caller numbers them. A transcript gone from disk reads as nothing.
const dividerPast = new WeakMap(); // divider item → its stored entry ({ path, label, at, tokens }), never sent anywhere
async function readPast(p) {
  const resolved = transcriptFile(p.path);
  if (!resolved || !fs.existsSync(resolved)) return [];
  const { lines } = await new LineTailer(resolved, { tailBytes: TRANSCRIPT_TAIL_BYTES }).poll();
  const out = [];
  for (const item of parseLines(lines, {})) {
    if (PAST_SKIP.has(item.kind)) continue;
    if (item.kind === "assistant") item.text = chatFiles.rewrite(item.text, item.cwd);
    else if (item.kind === "user") item.text = chatFiles.rewriteHis(item.text);
    out.push(item);
  }
  const divider = PastChats.dividerItem(p.label || "New session", p.at || 0, 0, p.tokens);
  dividerPast.set(divider, p);
  out.push(divider);
  return out;
}

// At app start: the lane's newest earlier sessions, numbered after nothing yet (so below every live item).
async function loadPast(list) {
  const out = [];
  for (const p of list) for (const item of await readPast(p)) { item.seq = ++itemSeq; out.push(item); }
  return out;
}

// The earlier sessions held kept to MAX_ITEMS, whole sessions only (pastchats.js capSessions).
const capPrior = (list) => PastChats.capSessions(list, MAX_ITEMS, (d) => dividerPast.get(d));

// Scrolled to the top of a lane: the next older session read in front of what is held, with no cap (SPEC § Chat ›
// Past chats). The app window gets the whole chat again; a phone or the mail app's door pages it (transcriptPage).
// → { more: older sessions still wait }
async function loadOlderSession(key) {
  const t = transcripts[key];
  if (!t) return { more: false };
  if (t.load) return { more: true }; // the start's read goes first
  if (t.olderBusy) return t.olderBusy;
  t.olderBusy = (async () => {
    let got = [];
    while (!got.length && t.older.length) {
      const p = t.older[t.older.length - 1];
      got = await readPast(p);
      if (transcripts[key] !== t) return { more: false }; // replaced meanwhile: the new one holds the list
      t.older = t.older.filter((x) => x !== p);
    }
    if (got.length) {
      const { seqs, floor } = PastChats.seqsBelow(olderFloor, got.length);
      olderFloor = floor;
      got.forEach((it, i) => { it.seq = seqs[i]; });
      t.prior = [...got, ...t.prior];
      trackAsk(key, t);
      dirty = true; schedulePush();
    }
    // Always: a window that dropped its oldest items (app.js keeps 1000 while pinned) gets them back.
    if (win && !win.isDestroyed()) win.webContents.send("cr:transcript", { key, items: chatItems(key), reset: true });
    return { more: t.older.length > 0 };
  })().finally(() => { t.olderBusy = null; });
  return t.olderBusy;
}
// Once (store "pastBackfilled"): each lane's earlier sessions the store never kept, from the events log (pastchats.js
// backfill). Runs after the start's transcripts open; what it finds joins the oldest end of t.older (read on scroll-up).
async function backfillPast() {
  if (store.get("pastBackfilled") === 1) return;
  const lines = [], firsts = new Set();
  for (const name of ["events.1.jsonl", "events.jsonl"]) {
    const file = path.join(path.dirname(EVENTS_FILE), name);
    if (!fs.existsSync(file)) continue;
    const rl = require("readline").createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
    for await (const line of rl) { // only each pane + transcript's first line is kept (the log runs to ~30 MB)
      const pane = /"pane":"([^"]*)"/.exec(line), tp = /"transcript_path":"([^"]*)"/.exec(line);
      if (!pane || !tp || /"agent_id":"/.test(line) || firsts.has(pane[1] + "\n" + tp[1])) continue;
      firsts.add(pane[1] + "\n" + tp[1]); lines.push(line);
    }
  }
  const byPane = PastChats.panePaths(lines, (p) => !!transcriptFile(p));
  const past = { ...(store.get("pastChats") || {}) };
  for (const [pane, seen] of byPane) {
    const key = paneToKey.get(pane), t = key && transcripts[key];
    if (!t) continue;
    const before = past[key] || [], next = PastChats.backfill(before, seen, t.path);
    if (next === before) continue;
    past[key] = next;
    const known = new Set(before.map((p) => p.path)), add = next.filter((p) => !known.has(p.path));
    t.older = [...add, ...t.older];
    dirty = true;
  }
  store.set("pastChats", past);
  store.set("pastBackfilled", 1);
  schedulePush();
}
const olderLeft = (key) => !!(transcripts[key] && (transcripts[key].load || transcripts[key].older.length));
const PAST_SKIP = new Set(["todo", "mode", "ctx", "model", "taskdone"]);

// "↑ You" (lastask.js): his last message in a chat and the reply to it, kept in the store across every clear and restart.
// t.askHere: the chat still holds it, so the doors jump to it instead of showing the card.
function trackAsk(key, t) {
  const found = LastAsk.lastAsk(chatItems(key));
  const all = store.get("lastAsks") || {}, next = LastAsk.keep(all[key], found);
  if (!LastAsk.same(all[key], next)) { store.set("lastAsks", { ...all, [key]: next }); dirty = true; }
  const here = !!found && !!next && found.ts === next.ts;
  if (t.askHere !== here) { t.askHere = here; dirty = true; }
}

async function pollTranscripts() {
  for (const key of Object.keys(transcripts)) {
    const t = transcripts[key];
    if (t.load) { // first, so the earlier sessions' items take the lower seqs (paging reads them in order)
      const list = t.load; t.load = null; t.loading = list; // loading: openTranscript carries it if this session is replaced mid-read
      const kept = capPrior(await loadPast(list));
      t.loading = null;
      if (transcripts[key] !== t) continue;
      t.prior = kept.prior;
      t.older = [...t.older, ...kept.back];
      send("cr:transcript", { key, items: chatItems(key), reset: true });
      trackAsk(key, t);
    }
    const { lines, reset } = await t.tailer.poll();
    if (transcripts[key] !== t) continue; // replaced while reading
    if (reset) { t.items = []; t.ctx = {}; t.startSeen = false; t.startShape = null; t.subs.clear(); t.bg.clear(); t.lastReply = null; t.limit = null; if (flushWatch) flushWatch.reset(key); }
    const added = [];
    // What rode along on the first call (lib/startread.js shape), read before the lines are parsed: only like starts are compared.
    if (!t.startSeen && t.tailer.fromStart) t.startShape = StartRead.shapeFeed(t.startShape || StartRead.newShape(), lines);
    for (const item of parseLines(lines, t.ctx)) {
      item.seq = ++itemSeq;
      // Files in chat: [file:<path>] lines at a reply's end become [cr-file:<id>] here, first, so no path is ever kept or sent.
      if (item.kind === "assistant") item.text = chatFiles.rewrite(item.text, item.cwd);
      else if (item.kind === "user" || item.kind === "echo") item.text = chatFiles.rewriteHis(item.text); /* his attachments' paths, the same way */ else if (item.kind === "note" && item.limit && item.limit.scope === "model") { item.limit = { ...item.limit, model: modelName(t.model || laneModel(key)) }; item.text = noticeText(item.limit); } // a model limit names the model of the lane's last real reply ("Fable limit reached")
      if (flushWatch) flushWatch.item(key, item); // kept apart from items[], which drops all but the last 1000
      if (chat) chat.item(key, item);
      if (applySubItem(t.subs, item)) dirty = true;
      if (applyBgItem(t.bg, item)) dirty = true; // background shells (bgtasks.js)
      if (item.kind === "taskdone") continue;
      // The agent's own notification, read live: one alert (lib/alerts.js noticeIsNew; never on a first read or a re-read).
      if (alertWatch && noticeIsNew(item, { live: t.polled && !reset, now: Date.now() })) alertWatch.event(noticeAlert(key, item.id, agentName(key)));
      // Who a send went to and which peer a note is from, as keys: the chat names them and pairs an ask with its answer.
      if (item.kind === "tool" && item.to) item.peerKey = keyFromAddress(item.to, sockMap) || byName(item.to) || undefined;
      if (item.kind === "note" && item.peer && item.from) item.peerKey = keyFromPeerName(item.from) || undefined;
      if (item.kind === "todo") { t.todo = item.text || null; dirty = true; continue; }
      if (item.kind === "mode") { if (t.mode !== item.mode) { t.mode = item.mode; delete liveModes[key]; delete screenModes[key]; dirty = true; } continue; }
      if (item.kind === "ctx") {
        if (t.ctxTokens !== item.tokens) { t.ctxTokens = item.tokens; dirty = true; }
        if (!t.startSeen) { t.startSeen = true; if (t.tailer.fromStart) noteStart(key, t, item); } // the transcript's first call
        continue;
      }
      if (item.kind === "model") { if (t.model !== item.model) { t.model = item.model; dirty = true; } continue; }
      if (item.kind === "note" && item.text === "Compacted" && item.ts) {
        const next = applyCompacted(records[key], item.ts, { focused: looking(key) });
        if (next !== records[key]) { records[key] = next; store.set("agents", records); }
      }
      // The plan-limit notice while it is the newest thing in the transcript (anything rendered after it is a new turn).
      if (item.kind === "note" && item.limit) { t.limit = { ...item.limit, at: item.ts || Date.now() }; dirty = true; }
      else if (t.limit && LIMIT_ENDERS.has(item.kind) && !item.hook) { t.limit = null; dirty = true; }
      // The user's message mid-turn in a turn a peer started: the turn is the user's from here (no more "Helping E").
      if (item.kind === "user" && records[key] && records[key].fromPeer && records[key].status === "working") {
        const next = applyHisMessage(records[key], item.ts);
        if (next !== records[key]) { records[key] = next; store.set("agents", records); dirty = true; }
      }
      // The row's preview (state.js rowPreview): the newest reply's plain first line, kept as items arrive.
      // A trailing block of file and thread markers is not the reply's words (lib/chatfiles.js parseTail; its email line kept last).
      const tail = item.kind === "assistant" ? CRFiles.parseTail(item.text) : null;
      if (item.kind === "assistant") { const text = replyLine(tail ? tail.text : item.text); if (text) t.lastReply = { text, at: item.ts || Date.now() }; }
      // a reply ending [email-draft <mail>:<id>] lists it in Drafts waiting; a fresh one also sends the lane's fish to meet
      // its thread at the mail app's edge (the thread from the reply's own thread marker, when it has one)
      if (emailDrafts && emailDrafts.note(key, tail ? { ...item, text: tail.text } : item) && sideTank && Date.now() - (Number(item.ts) || 0) < 120000)
        sideTank.draft(key, tail && tail.threads[0]);
      if (item.kind === "tool" && records[key] && records[key].status === "working") {
        const next = setLastTool(records[key], item.summary ? `${item.name} ${item.summary}` : item.name);
        if (next !== records[key]) { records[key] = next; dirty = true; }
      }
      added.push(item);
    }
    t.polled = true;
    if (added.length || reset) {
      dirty = true; // the sidebar live line follows every transcript change (working, compacting)
      t.items.push(...added);
      if (t.items.length > MAX_ITEMS) t.items.splice(0, t.items.length - MAX_ITEMS);
      // The Stop can land before the reply it ends: a peer turn asking "For you" turns unread once the text arrives.
      const answered = applyPeerNotes(records[key], added, keyFromPeerName); // a reply or idle notice that came mid-turn ends the wait too
      if (answered !== records[key]) { records[key] = answered; store.set("agents", records); }
      const asked = applyPeerAsk(records[key], t.items);
      if (asked !== records[key]) { records[key] = asked; store.set("agents", records); }
      send("cr:transcript", { key, items: reset ? chatItems(key) : added, reset });
      if (reset || added.some((it) => it.kind === "user" || it.kind === "assistant")) trackAsk(key, t);
    }
  }
  if (dirty) schedulePush();
}

// Every stored wait re-checked against the peer's own record (state.js applyPeerDone): stale ones clear, on start too.
function sweepWaits() {
  let changed = false;
  for (const a of AGENTS) {
    const r = records[a.key], next = applyPeerDone(r, (k) => doneAtOf(records[k]));
    if (next !== r) { records[a.key] = next; changed = true; }
  }
  if (changed) { store.set("agents", records); dirty = true; }
}

const LIMIT_ENDERS = new Set(["user", "assistant", "tool", "thinking", "note", "notice", "plan", "findings"]);

// A lane's limit notice, only while it belongs to the live account (a switch since then leaves it behind).
function laneLimit(key) {
  const t = transcripts[key], l = t && t.limit;
  return l && l.at >= (store.get("accountSwitchedAt") || 0) && !movedOff(key, l) ? l : null; // a model's limit ends once the lane runs another model (12-02: C on Opus still read "Paused · Fable limit")
}
// The lane's pause: its transcript's limit notice (it carries the reset time), else a StopFailure limit error that came
// first (state.js hookLimit; no reset time). Lane only: the app-wide limit (refreshLimit) waits for the notice.
function lanePause(key) {
  const l = laneLimit(key);
  if (l) return l;
  const h = hookLimit(records[key]);
  return h && h.at >= (store.get("accountSwitchedAt") || 0) && !movedOff(key, h) ? h : null;
} const movedOff = (key, l) => { const now = modelFamily(statuses[key] && statuses[key].modelId); return l.scope === "model" && !!l.model && !!now && now !== modelFamily(l.model); }; // the live status line's model, never the last reply's

// The app-wide limit: the meters (the live account's) and every lane stopped by a notice (lib/limits.js stepLimit).
function refreshLimit() {
  const notices = AGENTS.map((a) => laneLimit(a.key)).filter(Boolean);
  const next = stepLimit(planLimit, { usage, notices, now: Date.now() });
  if (JSON.stringify(next) !== JSON.stringify(planLimit)) { planLimit = next; dirty = true; }
}

// ---------- dialogs ----------

// Only agents in needs-you are read (every 300 ms, so a card follows its needs-you within a moment); a card goes away
// as soon as its screen shows no dialog, and needs-you itself once the input box has shown for a second
// (lib/dialog.js promptWatch): it never outlives the prompt on screen.
const promptGoneSince = {};          // key -> when the input box was first seen while in needs-you
const phantomLogged = {};            // key -> the needs-you (since) already written to phantom-holds.log
const needsCardAt = {};              // key -> when a needs-you lane last had a card drawn (phantomHold's clock)
function clearNeedsNow(key, status) {
  const r = records[key];
  if (!r || r.status !== "needs") return;
  records[key] = { ...r, status, needsKind: null, needsAgent: null, ask: null, ...(status === "working" ? { since: Date.now() } : {}) };
  store.set("agents", records); schedulePush();
}
// A dialog the hooks no longer say is open: a background sub-agent's MCP Accept/Decline sent elicitation_dialog, then the
// main turn's own hooks moved the lane on, so no card drew while the pane held the dialog and every send was held "until
// you answer A" (ruled 2026-11-12 9:50 AM CST). So every UNSEEN_EVERY polls the other running panes are read too:
// no input box and a dialog this app reads → its card, kept until a later read shows it gone.
// The same reads carry the footer's permission mode (ruled 2026-11-14 7:14 AM CST: the mode control read a bare
// "Mode" until the user tapped it). A footer that names a mode is the newest word on it, so it replaces a switch's own read;
// a screen with no footer (a dialog is up) keeps the last one.
function noteScreenMode(key, screen) {
  let m = null;
  try { m = screen === null ? null : modeFromScreen(screen); } catch { m = null; }
  if (!m) return;
  if (liveModes[key] && liveModes[key] !== m) { delete liveModes[key]; dirty = true; }
  if (screenModes[key] !== m) { screenModes[key] = m; dirty = true; }
}
// One pass at a time: the 300 ms tick and every "something changed" request share this guard (lib/serial.js).
const dialogPoll = serial(() => pollDialogs(), (e) => console.error("dialogs:", e && e.message));
const tmuxPoll = serial(() => pollTmux(), (e) => console.error("tmux:", e && e.message));
const UNSEEN_EVERY = 7;
let unseenTick = 0;
// The Claude in Chrome offer ("Claude wants to use your browser"): no lane may ever use that extension (ruled
// 2026-11-24). Switchboard picks "Don't ask again" itself, draws no card, keeps the lane out of needs-you (so nothing
// is held for it) and tells the lane (CHROME_REFUSED). true = d is that offer and is being handled; after CHROME_TRIES
// failed refusals of one lane it falls back to the ordinary card, so a lane is never stuck on a prompt nobody sees.
const chromeBusy = new Set(), chromeFails = {}, CHROME_TRIES = 3;
function refuseChrome(key, d) {
  const i = chromeRefusal(d);
  if (i < 0 || !chromeRefuser || (chromeFails[key] || 0) >= CHROME_TRIES) return false;
  clearNeedsNow(key, "working");
  if (chromeBusy.has(key)) return true;
  chromeBusy.add(key);
  chromeRefuser(key, fingerprint(d), i)
    .then((r) => { if (r && r.moved) delete chromeFails[key]; else chromeFails[key] = (chromeFails[key] || 0) + 1; })
    .catch((e) => { chromeFails[key] = (chromeFails[key] || 0) + 1; console.error("chrome refusal:", e && e.message); })
    .finally(() => { chromeBusy.delete(key); dialogPoll.request(); });
  return true;
}
// The screen each lane's dialog was read from this poll, for a new "can't read" card's evidence (saveCantRead).
const screens = {};
// Appends the pane, its size and the lane's running Claude Code version to cant-read-screens.log (lib/dialog.js
// cantReadEntry). Best effort, async, once per new "can't read" card; never blocks the poll.
function saveCantRead(key, screen) {
  if (typeof screen !== "string") return;
  const file = path.join(crHome(os.homedir()), "cant-read-screens.log"), at = Date.now();
  (async () => {
    try { if ((await fs.promises.stat(file)).size >= CANT_READ_SCREENS_MAX) return; } catch { /* no file yet */ }
    let size = null, version = null;
    try { size = (await runTmux(["display", "-p", "-t", `=${SESSION}:=${key}`, "#{pane_width}x#{pane_height}"])).trim(); } catch { size = null; }
    const s = sessionInfo.get(key);
    try { version = s ? JSON.parse(await fs.promises.readFile(path.join(SESSIONS_DIR, `${s.pid}.json`), "utf8")).version || null : null; } catch { version = null; }
    await fs.promises.appendFile(file, cantReadEntry({ at, key, size, version, screen }), { mode: 0o600 });
  })().catch(() => { /* evidence only */ });
}
async function pollDialogs() {
  const scanUnseen = ++unseenTick % UNSEEN_EVERY === 0;
  for (const a of AGENTS) {
    const key = a.key, r = records[key];
    let card = null;
    delete screens[key];
    if (r && r.status !== "needs" && isRunning(key)) {
      delete promptGoneSince[key];
      card = dialogs[key] || null;
      if (scanUnseen) {
        let screen = null;
        try { screen = await runTmux(["capture-pane", "-p", "-t", `=${SESSION}:=${key}`]); } catch { screen = null; }
        let d = null;
        noteScreenMode(key, screen);
        screens[key] = screen;
        try { d = screen === null || inputBox(screen).found ? null : parseDialog(screen); } catch { d = null; }
        if (refuseChrome(key, d)) d = null;
        card = d && ["permission", "question", "menu"].includes(d.kind) ? cardFor(d, null) : null;
      }
    } else if (r && r.status === "needs" && isRunning(key)) {
      let screen = null;
      try { screen = await runTmux(["capture-pane", "-p", "-t", `=${SESSION}:=${key}`]); } catch { screen = null; }
      let d = null;
      try { d = screen === null ? null : parseDialog(screen); } catch { d = null; }
      noteScreenMode(key, screen);
      screens[key] = screen;
      if (refuseChrome(key, d)) delete promptGoneSince[key];
      else {
        try { card = screen === null ? null : cardFor(d, r.ask); } catch { card = null; }
        if (card || (permit && permit.cardOf(key))) needsCardAt[key] = Date.now();
        const w = promptWatch(promptGoneSince[key] ?? null, { needsAt: r.since, box: screen !== null && inputBox(screen).found, now: Date.now() });
        promptGoneSince[key] = w.since;
        if (w.clear && !(permit && permit.cardOf(key))) { delete promptGoneSince[key]; card = null; clearNeedsNow(key, laneStatus(key) === "busy" ? "working" : "read"); }
        else if (screen !== null && phantomHold({ needsAt: r.since, now: Date.now(), card: card || (permit && permit.cardOf(key)), loggedAt: phantomLogged[key], cardAt: needsCardAt[key] })) {
          phantomLogged[key] = r.since;
          const tail = screen.split("\n").slice(-40).join("\n");
          try { fs.appendFileSync(path.join(crHome(os.homedir()), "phantom-holds.log"), `${phantomHead({ at: Date.now(), key, r, now: Date.now(), box: inputBox(screen).found })}\n${tail}\n---\n`, { mode: 0o600 }); } catch { /* evidence only */ }
        }
      }
    } else { delete promptGoneSince[key]; if (!isRunning(key)) delete screenModes[key]; }
    // A hook card outranks the screen's: the screen read keeps only its countdown (blockIn). Its connection, not the
    // screen, ends it (permit.js), so the input-box watch does not clear needs-you while it is held.
    const hooked = permit && isRunning(key) ? permit.cardOf(key) : null;
    if (hooked) {
      if (promptGoneSince[key] !== undefined) delete promptGoneSince[key];
      card = { ...hooked, ...(card && card.kind === "permission" && card.blockIn !== undefined ? { blockIn: card.blockIn } : {}) };
    }
    card = stampBlock(card, dialogs[key] || null, Date.now());
    if (JSON.stringify(card) !== JSON.stringify(dialogs[key] || null)) {
      // A new "can't read" card: one line (time, lane, never the screen) for the self-check's daily count.
      if (card && card.kind === "unknown" && !(dialogs[key] && dialogs[key].kind === "unknown")) {
        try { fs.appendFileSync(path.join(crHome(os.homedir()), "cant-read.log"), `${new Date().toISOString()} ${key}\n`, { mode: 0o600 }); } catch { /* count only */ }
        saveCantRead(key, screens[key]);
      }
      if (card) dialogs[key] = card; else delete dialogs[key];
      dirty = true;
    }
  }
  if (dirty) schedulePush();
}

// ---------- status line ----------

const STATUS_DIR = path.join(crHome(os.homedir()), "status");
const statusReader = new StatusReader(STATUS_DIR);

// Stats one small file per agent; re-reads only on a new mtime.
async function pollStatus() {
  for (const a of AGENTS) {
    const t = transcripts[a.key];
    const s = t ? statusReader.get(sessionIdOf(t.path)) : null;
    if (JSON.stringify(s) !== JSON.stringify(statuses[a.key] || null)) {
      if (s) statuses[a.key] = s; else delete statuses[a.key];
      dirty = true;
    }
  }
  for (const t of Object.values(transcripts)) if (pruneSubs(t.subs) | pruneBg(t.bg)) dirty = true; // sub-agents past 2 hours, shells past 6
  // The live account's meters only: readings from processes started after it went live (account.js usageFor).
  const u = account ? account.usageFor(AGENTS.filter((a) => statuses[a.key]).map((a) => ({ ...statuses[a.key], startedAt: (sessionInfo.get(a.key) || {}).startedAt || 0 })))
    : latestUsage(Object.values(statuses));
  if (JSON.stringify(u) !== JSON.stringify(usage)) { usage = u; dirty = true; }
  // A snoozed row whose hour is up comes back unread (lib/state.js wakeSnooze).
  let woke = false;
  for (const a of AGENTS) {
    const r = records[a.key], next = r && r.snoozedUntil ? wakeSnooze(r, Date.now(), looking(a.key)) : r;
    if (next !== r) { records[a.key] = next; woke = true; }
  }
  if (woke) { store.set("agents", records); dirty = true; }
  pollModelPicks();
  refreshLimit();
  sweepWaits();
  if (flushWatch) { await flushWatch.pollGit(); if (flushWatch.update()) dirty = true; }
  if (workflows && await workflows.poll()) dirty = true;
  if (alertWatch) alertWatch.tick();
  if (dirty) schedulePush();
}

// Each pending model pick against the watchdog's result file and the lane's own report.
function pollModelPicks() {
  const picks = store.get("modelPicks") || {}, now = Date.now();
  let changed = false;
  for (const [key, p] of Object.entries(picks)) {
    const next = modelPick.settle(p, p.result ? null : p.self ? (selfSwitch && selfSwitch.result(key)) || null : (MODEL_RES_DIR ? modelPick.readResult(MODEL_RES_DIR, p.file) : null), laneModel(key), now);
    if (JSON.stringify(next) === JSON.stringify(p)) continue;
    if (next) picks[key] = next; else delete picks[key];
    changed = true;
  }
  if (changed) { store.set("modelPicks", picks); dirty = true; }
  if (selfSwitch) selfSwitch.tick();
  if (freshRestart) freshRestart.tick();
  if (updateQueue) updateQueue.tick();
  // Each lane's newest ok switch, whoever asked for it, becomes a note line in its chat (modelpick.js logSwitch).
  if (!MODEL_RES_DIR) return;
  const logs = store.get("modelSwitches") || {};
  let logged = false;
  for (const a of AGENTS) {
    const name = (sessionInfo.get(a.key) || {}).name;
    if (!name) continue;
    const next = modelPick.logSwitch(logs[a.key], modelPick.readResult(MODEL_RES_DIR, `${modelPick.slug(name)}.json`));
    if (next !== logs[a.key] && next.length !== (logs[a.key] || []).length) { logs[a.key] = next; logged = true; }
  }
  if (logged) { store.set("modelSwitches", logs); dirty = true; }
}

// The user's pick (either door): the request file for the watchdog. Refused when the session's name is unknown (the watchdog
// finds the lane by it) or the lane already runs that model with nothing pending.
// Lock the lane to the model it runs now, or unlock (his click; lib/modelpin.js). Takes effect at the lane's next start.
function setModelPin(key, lock) {
  const cwd = (sessionInfo.get(key) || {}).cwd, now = laneModel(key);
  if (lock && !now) throw new Error("This lane's model is not known yet. Try again in a minute.");
  const r = modelPin.writePin(cwd, lock ? String(now) : null);
  schedulePush();
  return r;
}

function requestModel(key, model) {
  if (!MODEL_REQ_DIR && !selfSwitch) throw new Error("Switchboard is still starting.");
  if (!modelPick.isPick(model)) throw new Error("Pick one of the listed models.");
  const info = sessionInfo.get(key) || {}, picks = store.get("modelPicks") || {};
  if (!picks[key] && modelMatches(model, laneModel(key))) throw new Error("Already on that model.");
  if (!MODEL_REQ_DIR) { // no lanes watchdog: Switchboard restarts the lane itself once it is idle (selfSwitch)
    if (!info.sessionId) throw new Error("This lane's session is not known yet. Try again in a minute.");
    picks[key] = { want: model, file: null, requestedAt: Date.now(), self: true };
    store.set("modelPicks", picks);
    schedulePush();
    selfSwitch.tick();
    return {};
  }
  if (!info.name) throw new Error("This lane's session name is not known yet. Try again in a minute.");
  const { file, requestedAt } = modelPick.writeRequest(MODEL_REQ_DIR, { name: info.name, sessionId: info.sessionId || null, model });
  picks[key] = { want: model, file, requestedAt };
  store.set("modelPicks", picks);
  schedulePush();
  nudgeWatchdog();
  return {};
}

// Start the lanes watchdog now and every 10 s while a fresh pick waits (SPEC "Model switch"). kickstart without -k
// only starts a job that is not running, and the watchdog holds its own lock, so an extra start is harmless.
let nudgeTimer = null;
function nudgeWatchdog() {
  const job = CONFIG.watchdogJob();
  if (!job || REHEARSAL.on) return;
  const kick = () => execFile("/bin/launchctl", ["kickstart", `gui/${process.getuid()}/${job}`], { timeout: 5000 }, () => {});
  kick();
  if (nudgeTimer) return;
  nudgeTimer = setInterval(() => {
    if (modelPick.wantsNudge(store.get("modelPicks"), Date.now())) return kick();
    clearInterval(nudgeTimer); nudgeTimer = null;
  }, modelPick.NUDGE_EVERY_MS);
}

// The background restarter's pass now (the account swap), not at its next minute: kickstart without -k only starts a job
// that is not running, and its tick holds its own lock (2026-12-09: the laptop's agents sat "restarts by" a full minute).
function kickRestarter() {
  if (!restarterJob || REHEARSAL.on) return;
  execFile("/bin/launchctl", ["kickstart", `gui/${process.getuid()}/${restarterJob.label}`], { timeout: 5000 }, () => {});
}

// launchctl for the app's own jobs (restarterjob.js, loginjob.js). A rehearsal loads, unloads and starts nothing:
// launchd is one domain per user whatever HOME says, so a scratch copy's job would run beside the real ones.
const jobRun = (bin, args) => (REHEARSAL.on ? Promise.reject(new Error("a rehearsal leaves launchd alone"))
  : new Promise((resolve, reject) => execFile(bin, args, { timeout: 10000 }, (err, out) => (err ? reject(err) : resolve(String(out))))));

// ---------- renderer sync ----------

let dirty = false;
let pushTimer = null;

// The phone gets the same state and transcript pushes over Server-Sent Events.
const PHONE_EVENTS = { "cr:state": "state", "cr:transcript": "transcript" };
function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  if (phone && PHONE_EVENTS[channel]) phone.push(PHONE_EVENTS[channel], payload);
  if (link && channel === "cr:state") link.changed(payload);
}

function firstLine(s) {
  return String(s || "").split("\n").find((l) => l.trim()) || "";
}

// The sidebar's live line matches the chat's: the running call or "Thinking", with when it started.
function liveOf(t, working) {
  if (!t || !t.items.length) return null;
  const last = fold(t.items.slice(-120), { working }).filter((b) => b.type === "live").pop();
  return last ? { label: last.label, since: last.since || 0, ...(last.compacting ? { compacting: true } : {}) } : null;
}

// When an agent has no status file yet, the ring comes from the transcript's last usage. Window sizes measured 2026-11-04: Haiku 200k; Opus/Sonnet
// lanes 1M (a compact ran at 722,920 tokens). A "[1m]" model id is 1M too.
function transcriptCtx(t) {
  if (!t || !t.ctxTokens) return null;
  const size = /haiku/i.test(t.model || "") && !/\[1m\]/i.test(t.model || "") ? 200000 : 1000000;
  return { pct: Math.min(100, (t.ctxTokens / size) * 100), size, tokens: t.ctxTokens };
}

// The newest chat item's seq (this session's last, else the earlier sessions' last), 0 with none. Never builds chatItems().
function lastSeqOf(t) {
  if (!t) return 0;
  const last = t.items.length ? t.items[t.items.length - 1] : t.prior.length ? t.prior[t.prior.length - 1] : null;
  return (last && last.seq) || 0;
}

// A remote agent's link when it is not up: "On <host>: <why>". Up, or a local agent: null.
function remoteLine(key) {
  const l = remote && remote.remoteKeys.has(key) ? remote.linkOf(key) : null;
  if (!l || l.state === "up") return null;
  return l.state === "connecting" ? `On ${l.host}: connecting…` : `On ${l.host}: ${l.why || "not connected"}`;
}

function snapshot() {
  const agents = {}, SC = CONFIG.selfClear();
  for (const a of AGENTS) {
    const t = transcripts[a.key];
    // Cut off by the plan limit: the turn it ended never sent Stop, so "working" is stale (no timer, no Thinking…).
    const limit = lanePause(a.key), raw = records[a.key] || initialRecord(), paused = !!limit && limitPaused({ ...raw, limit });
    const rec = paused && raw.status === "working" ? { ...raw, status: "read" } : raw;
    const ta = tmuxAgents.get(a.key) || {}, ck = clearKind((sessionInfo.get(a.key) || {}).cwd, { selfClearOn: SC.on && !!ta.paneId, listed: !!scProjectOf(a.key) });
    const crNote = ck === "cr" ? crNoteOf(a.key) : null;
    agents[a.key] = {
      ...rec,
      limit: paused ? limit : null,
      running: laneRunning(raw, isRunning(a.key)), // the pane, or offline at once on a SessionEnd (state.js laneRunning)
      // Automatic subtitle: the in-progress todo when there is one, else the user's latest prompt. A remote agent whose
      // link is not up says so instead (SPEC § Remote agents).
      subtitle: remoteLine(a.key) || (comingWatch && (comingWatch.of(a.key) || {}).words) || (t && t.todo) || firstLine(rec.lastPrompt) || "",
      mode: liveModes[a.key] || screenModes[a.key] || (t && t.mode) || null,
      model: laneModel(a.key),
      modelPick: (store.get("modelPicks") || {})[a.key] || null, // ui.js modelPickShown
      pin: pinOf(a.key), // the lane's model lock (lib/modelpin.js): the picker shows it and asks before a pick that differs
      modelSwitches: modelPick.switchNotes((store.get("modelSwitches") || {})[a.key]), // note lines in the chat (chat.js logHtml)
      dialog: dialogs[a.key] || null, canClear: !!devSnapshot.snapshotMode() || !!ck, clearNotePath: crNote, clearHold: actionsApi ? actionsApi.clearHoldOf(a.key) : null, clearSaid: actionsApi ? actionsApi.clearSaidOf(a.key) : null, // Clear: the project's self-clear script, or Switchboard's own when selfClear is on (clearlane.js); crNote: the note that runner reads
      live: liveOf(t, rec.status === "working"),
      ctx: withStart(ringCtx((statuses[a.key] && statuses[a.key].ctx) || transcriptCtx(t), { ...SC, bands: (scProjectOf(a.key) || {}).bands || null }), a.key), // one scale for label and percent (lib/selfclear.js ringCtx)
      subagents: t ? listSubs(t.subs) : [],
      // Background tasks still running (the row's "1 task" chip; the account switch), padded to the lane's own Stop count.
      bgTasks: withCount(t ? listBg(t.bg) : [], bgCount(t ? t.bg : null, raw.lastStop, (sessionInfo.get(a.key) || {}).startedAt || 0), raw.lastStop && raw.lastStop.bgIds && raw.lastStop.bgIds.filter((id) => !(t && t.bg && t.bg.ended && t.bg.ended.has(id))), raw.lastStop && raw.lastStop.bgNames),
      lastReply: (t && t.lastReply) || null, // the row's preview; the user's side is rec.lastPrompt / lastPromptAt
      lastAsk: LastAsk.view((store.get("lastAsks") || {})[a.key], !!(t && t.askHere)), // "↑ You": a jump target, or his words for the card when the chat no longer holds them
      olderMore: olderLeft(a.key), // earlier sessions not read yet: the top of the chat asks for the next (loadOlderSession)
      lastSeq: lastSeqOf(t), // the newest chat item's seq: the phone refetches an open chat that falls behind it (shim.js)
      tripAway: (sideTank && sideTank.away(a.key)) || false, // "left" | "right": the edge its fish swims out of
      connectors: (connectorsWatch && connectorsWatch.of(a.key)) || null, // { iso, servers, missing }: names and states only
      tripPath: (sideTank && sideTank.trip(a.key)) || null, // the path its fish swims in the mail app: Switchboard's copy plays it at the seam
      tripAim: (sideTank && sideTank.aim(a.key)) || null, // { x, fromBottom }: the user's cursor in the mail app, where a fish sent after it heads
      tripDoor: (sideTank && sideTank.door(a.key)) || null, // { hi, lo }: the doorway's heights above this window's bottom, while its fish swims out
      tripSunk: !!(sideTank && sideTank.sunk(a.key)), // the doorway is gone: its fish is shrinking into the background
      tripReturn: (sideTank && sideTank.back(a.key)) || null, // ms: when it was sent home, to grow back out of the background
      start: (agentStart && agentStart.view(a.key)) || null, // { phase, error, folder }: the Start card's, only for a row with a folder
      coming: (comingWatch && comingWatch.of(a.key)) || null, // { kind, words }: the background restarter is starting it (SPEC § Coming up)
    };
  }
  return { roster: AGENTS, lead: LEAD, holdSends: CONFIG.holdSends(), prompts: CONFIG.prompts(), groups: CONFIG.groupNames(), compactPrep: CONFIG.compactPrep(), phoneSet: !!CONFIG.phoneHost(), modelSwitch: !!(MODEL_REQ_DIR || selfSwitch), restarts: !!MODEL_REQ_DIR || restarterOn(), restarterOffer: !MODEL_REQ_DIR, restarterError, loginError, notifyError, fish: CONFIG.fish(), mailApp: MAIL_APP, agents, usage, limit: planLimit, muted: store.get("muted"), tmuxOk, settings: store.get("settings"),
    flush: flushWatch ? flushWatch.view() : null, mail: mailWatch ? mailWatch.view() : null,
    weather: weatherWatch ? weatherWatch.view() : null, // { at, sky, rain, storm, wind }: the aquarium's weather at the user's station
    desk: desk ? desk.view() : { set: false }, // never the token
    inbox: inbox ? inbox.view() : null, // { count, subtitle, at } (+ more: the inbox add-on) while a token is saved: never the token or the address
    deskAgents: deskAgents ? deskAgents.view() : null, // { desk, working, waiting } counts (+ model labels, context %): never an id or a subject
    mailOnScreen: mailOnScreen ? mailOnScreen.present() : false, // the Mac only: a bool, never a window title
    sideTank: sideTank ? sideTank.view() : null,
    folders: { state: FA.stateOf(store.get("folderAccess")), blocked: FA.names((store.get("folderAccess") || {}).folders, false) }, // Settings › Folder access: names only
    selfcheck: selfCheck ? selfCheck.view() : null, update: updates ? updates.view() : null, move: moveDoor ? moveDoor.view() : null, settingsRestart,
    addons: [...ADDON_ON], addonsOff: ADDONS_NOW.off, // why a configured add-on is off, for Settings' line; names only
    addonPages: ADDON_PAGES, // the ones with a page half: the page loads each one's renderer (renderer/addons.js)
    link: link ? link.snapshotView() : null, // the link add-on: { me, peers: [{ name, host, online, lastSeen, quiet, update, gone }] }, never a key
    workflows: workflows ? workflows.view() : null, // one strip's words per open run (addons/workflows/lib.js stripOf)
    robots: robots ? robots.view() : null, // counts only: the menu row's badge and the gear's dot
    outside: outside ? outside.view() : null, // outside messages: { agent: { n, parts: [{ name, n }], who } }, never a message or a key
    browsers: browsers ? browsers.view() : [], // who holds a browser and its tab's host: never a URL or a frame
    browsersUnlisted: browsers ? browsers.unlisted() : [], // Chromes no registry entry covers: profile name, memory, age only
    emailDrafts: emailDrafts ? emailDrafts.view() : [], // Drafts waiting: ids, lanes and times only, never content
    notes: { ...notes.counts(), rev: notes.rev() }, // { mine, lanes, rev }: open counts and a change stamp only, never a note's words
    dictate: dictate.on, // voice dictation: this Mac has its speech helper (dictate.js); false = no view draws the mic
    shots: shots.on ? { rev: shots.rev() } : null, // the Screenshots folder's change stamp only: an open tab reads the list again. null = Screenshots is off: the page draws none of it
    account: account ? account.view() : null, // emails and words only, never a sign-in
    devServers: devServers ? devServers.view() : null, // names, ports and words only: the rail's Dev servers area
    onboard: onboard ? onboard.view() : null }; // the first-open page's steps: paths and words, never a sign-in code
}

// A dev server's Open goes to the laptop: Open on laptop is set up (link router add-on) and reachable now (its fresh check).
function devLaptopHere() {
  if (!devServers || !laptop || !linkRouter) return false;
  try { return laptop.status().ready && linkRouter.status().here; } catch { return false; }
}

// The background restarter (SPEC "Background restarter"): on only where no lanes watchdog restarts and the user said so.
// Remote Control as the user's choice (SPEC "Remote Control"): true | false | null (nothing chosen) for one agent.
const rcWantOf = (key) => { const S = require("../lib/settingsmenu"); return S.rcWant(S.rcPick((store && store.get("settings")) || {}), key); };
const restarterOn = () => !MODEL_REQ_DIR && (DEVICE_ONLY ? CONFIG.deviceRestarter() : !!(store && (store.get("settings") || {}).restarter === true)); // device-only: no Settings to turn it on in, so config deviceRestarter (the setup command's own step) decides
// The self-check's Tailscale row (lib/selfcheck.js tailnetCheck): one read of its status where the phone door is set
// up; null elsewhere (no row). Never changed from here: the background restarter turns it on after a boot.
async function tailnetNow() {
  if (!CONFIG.phoneHost()) return null;
  const TN = require("../lib/tailnet");
  const bin = TN.BINS.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
  const backend = !bin ? null : await new Promise((resolve) => require("child_process").execFile(bin, ["status", "--json"], { timeout: 5000, maxBuffer: 8 << 20 }, (err, stdout) => resolve(TN.backendOf(stdout))));
  let rec = null;
  try { rec = JSON.parse(fs.readFileSync(path.join(crHome(os.homedir()), "restarter", TN.FILE), "utf8")); } catch { rec = null; }
  return { backend, rec, restarter: restarterOn() || (!!MODEL_REQ_DIR && CONFIG.restarterShadow()) };
}
// Settings › Quit and restart or first open turned it on or off: the job follows; a Turn on that didn't take is undone.
// Open at login turned on or off: the launchd job follows; a Turn on that didn't take flips the setting back and says why.
function setOpenAtLogin(value) {
  if (!openLoginJob) return;
  loginError = "";
  (value === true ? openLoginJob.on() : openLoginJob.off()).then((r) => {
    if (!r.ok && value === true) { store.set("settings", { ...(store.get("settings") || {}), openAtLogin: false }); loginError = r.error || "It didn't turn on."; }
    schedulePush();
  }, () => {});
}

// Settings › Alerts › This Mac turned on: one notification at once, so macOS asks its question at the user's own
// click; a Mac that shows none flips the setting back and says why.
function setMacNotify(value) {
  notifyError = "";
  if (value !== true) return;
  const r = macNotify ? macNotify.hello() : { ok: false, error: "This Mac does not show notifications" };
  if (!r.ok) { store.set("settings", { ...(store.get("settings") || {}), macNotify: false }); notifyError = r.error || "It didn't turn on"; }
}
// A clicked notification: the window comes forward and opens what the alert names (a chat or the Inbox; else the app).
function openAlert(target) {
  if (DEVICE_ONLY) return;
  reveal(win, createWindow);
  const m = /^chat:([A-Za-z]{1,20})$/.exec(String(target || ""));
  const link = m && KEYS.has(m[1]) ? { kind: "lane", key: m[1] } : target === "inbox" ? { kind: "inbox" } : null;
  if (link && win && !win.isDestroyed()) win.webContents.send("cr:deeplink", link);
}

function setRestarter(value) {
  if (!restarterJob) return;
  restarterError = "";
  (value === true ? restarterJob.on() : restarterJob.off()).then((r) => {
    if (!r.ok && value === true) { store.set("settings", { ...(store.get("settings") || {}), restarter: false }); restarterError = r.error || "It didn't turn on."; }
    schedulePush();
  }, () => {});
}

function schedulePush() {
  dirty = false;
  if (pushTimer) return;
  pushTimer = setTimeout(() => { pushTimer = null; const s = snapshot(); send("cr:state", s); setBadge(s.agents); if (menuBar) menuBar.refresh({ agents: s.agents, ...menuAgents(), link: s.link, update: s.update, move: s.move }); }, 80);
}

// Dock badge: how many agents wait on the user (needs-you only); no badge at zero. No notifications.
let badge = "";
function setBadge(agents) {
  const text = badgeText(badgeCount(agents));
  if (text === badge || !app.dock || devSnapshot.snapshotMode()) return;
  badge = text;
  app.dock.setBadge(text);
}

function validKey(k) { return typeof k === "string" && KEYS.has(k); }
// The menu bar's agent rows (lib/menubar.js agentRows): shown names in roster order, remote agents left out, and the
// keys with a pane on this Mac (only those open in Terminal).
function menuAgents() {
  const list = AGENTS.filter((a) => !(remote && remote.remoteKeys.has(a.key)));
  return { names: Object.fromEntries(list.map((a) => [a.key, agentName(a.key)])), local: list.filter((a) => (tmuxAgents.get(a.key) || {}).paneId).map((a) => a.key) };
}
function agentName(key) { const a = AGENTS.find((x) => x.key === key); return a ? (a.letter ? `${a.letter} ${a.name}` : a.name) : key; }

// The window.cr state calls (state-api.js): one function each, for the window's IPC door and the phone's.
const commandReader = new CommandReader({ home: os.homedir() });
const fed = createFed({ file: path.join(crHome(os.homedir()), "aquarium-fed.json") });   // the feeding leaderboard's one store
// The notes store (SPEC "Notes"). The dev snapshot gets a throwaway list, never the user's.
const notes = createNotes({ file: devSnapshot.snapshotMode() ? path.join(os.tmpdir(), `cr-snapshot-notes-${process.pid}.json`)
  : path.join(crHome(os.homedir()), "notes.json"), letters: LETTERS });
// Screenshots (SPEC "Screenshots"): the folder the user's config names (screenshotsDir; none = off, and no folder is
// read or watched); the dev snapshot gets an empty folder of its own.
const shots = createShots({ dir: devSnapshot.snapshotMode() ? path.join(os.tmpdir(), `cr-snapshot-shots-${process.pid}`) : CONFIG.screenshotsDir(),
  nativeImage, shell, clipboard, copyIn: require("./uploads").copyIn, fileId: (p) => chatFiles.idFor(p), spawn, onChange: () => schedulePush() });
// Voice dictation (SPEC "Voice dictation"): the helper inside the app reads a recording the page made; no helper = off.
const dictate = require("./dictate").makeDictate({ helper: require("../lib/bundled").bundledDictate(process.execPath), fs, tmpDir: os.tmpdir(),
  execFile: require("child_process").execFile, random: () => require("crypto").randomBytes(8).toString("hex") });
let actionsApi = null;   // actions.js, made in whenReady: Send to lane reaches the composer's own send through it
const stateApi = createStateApi({
  snapshot, validKey, commandReader, records, schedulePush, settings: SETTINGS,
  get store() { return store; },
  cwdOf: (key) => (sessionInfo.get(key) || {}).cwd || null,
  itemsOf: chatItems,
  olderMore: olderLeft,
  loadOlder: loadOlderSession,
  setFocus: (key) => { focusedKey = key; },
  setPhoneFocus: (key) => { phoneFocus = key ? { key, at: Date.now() } : null; },
  onActivity: () => { if (waitClock) waitClock.click(Date.now()); if (alertWatch) alertWatch.seen(); },
  onPresence: (visible, ago) => (alertWatch ? alertWatch.phoneBeat(visible, ago) : []),
  get chat() { return chat; },
  get push() { return phone && phone.alerts; },
  get desk() { return desk; },
  get mailSettings() { return mailSettings; },
  get sideChat() { return sideChat; },
  get inboxApi() { return inboxApi; },
  get inboxList() { return inboxList; },
  get inboxDraftList() { return inboxDraftList; },
  get inboxRules() { return inboxRules; },
  get inboxSteps() { return agentSteps; },
  get selfCheck() { return selfCheck; },
  // Settings › About: the running version (Settings › Updates' own, else package.json's) and whats-new.md for this user.
  whatsNew() {
    const appDir = path.join(__dirname, "..", "..");
    const v = updates && updates.view() && updates.view().version;
    let version = typeof v === "string" ? v : "", text = "";
    if (!version) try { const p = JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8")).version; if (typeof p === "string" && /^[0-9][0-9A-Za-z.+-]{0,30}$/.test(p)) version = p; } catch {}
    try { text = fs.readFileSync(path.join(__dirname, "..", "keeper", "whats-new.md"), "utf8"); } catch {}
    return { version, news: require("../lib/whatsnew").news(text, { version, addons: [...ADDON_ON], phone: !!CONFIG.phoneHost() }) };
  },
  claudeAct: (act) => (claudeAct ? claudeAct(act) : { ok: false, error: "Switchboard is still starting." }),
  // why: the found copy's install state (claudebin.install(): null = keeps itself up to date, "npm" / "other" / "off" /
  // "missing"); the row offers the switch when a channel is chosen and the copy can't update itself.
  claudeUpdatesGet: () => {
    if (!claudeUpdates) return { ok: false, error: "Switchboard is still starting." };
    const g = claudeUpdates.get();
    if (!g.ok) return g;
    let why = null;
    try { why = require("./claudebin").install().why; } catch { why = null; }
    return { ...g, why };
  },
  claudeUpdatesSet: async (pick) => {
    if (!claudeUpdates) return { ok: false, error: "Switchboard is still starting." };
    const r = await claudeUpdates.set(pick);
    if (r.ok && selfCheck) selfCheck.run("manual").catch(() => {}); // the up-to-date card compares against the chosen channel
    return r;
  },
  get robots() { return robots; },
  get outside() { return outside; },
  fed, notes,
  sendToLane: (key, text, button) => (actionsApi ? actionsApi.send(key, text, { button }) : { ok: false, error: "Switchboard is still starting." }),
  laneLabel: (key) => { const a = AGENTS.find((x) => x.key === key); return a ? a.letter || a.name : key; },
  laneKey: (label) => { const a = AGENTS.find((x) => (x.letter || x.name) === label); return a ? a.key : null; },
  letters: LETTERS, lead: LEAD,
  get browsers() { return browsers; },
  get emailDrafts() { return emailDrafts; },
  get account() { return account; },
  get onboard() { return onboard; },
  get agentStart() { return agentStart; },
  get devServers() { return devServers; },
  files: allFiles,
  openExternal: (url) => shell.openExternal(url),
  get laptop() { return laptop; },
  get linkRouter() { return linkRouter; },
  devLaptopHere,
  devRemoteHost: () => require("../lib/devservers").remoteHost(CONFIG.phoneHost(), os.networkInterfaces()),
  // Settings › Agents: one key of the settings file, from its value in the file now. Never in the dev snapshot.
  configEdit: (key, fn) => (devSnapshot.snapshotMode() ? { ok: false, error: "Not in the dev snapshot" } : CONFIG.editKey(key, fn)),
  afterSetting: (name, value) => {
    if (name === "theme" || name === "appearance") applyAppearance();
    if (name === "zoom") applyZoom();
    if (name === "phoneServer" && phone) (value ? phone.start() : phone.stop());
    if (LanePower.KEYS.includes(name)) LanePower.writeLanePower(LANE_POWER_FILE, store.get("settings"));
    if (name === "remoteControl" || name === "remoteControlAgents") schedulePush(); // one switch on both doors (SPEC "Remote Control")
    if (name === "restarter") setRestarter(value);
    if (name === "openAtLogin") setOpenAtLogin(value);
    if (name === "macNotify") setMacNotify(value);
    if (name === "macNotify" || name.startsWith("quiet")) schedulePush(); // quiet hours: one setting on both doors
    if (name === "whenClosed" && closedBar) closedBar.sync();
    if (name === "appIcon" && appIcon) appIcon.change(value); // SPEC "App icon": the Dock and Finder now; the phone serves it from the setting
    if (name.startsWith("alert")) schedulePush(); // one switch on both doors: the other door's menu reads it from the state
    if (mailOnScreen && name === MailOnScreen.SETTING) { mailOnScreen.tick(); schedulePush(); }
  },
});
registerStateIpc(ipcMain, stateApi, { fromApp: (e) => fromAppWindow(e, win), clipboard });
registerShotsIpc(ipcMain, shots, { fromApp: (e) => fromAppWindow(e, win) });
// ⌘W with one pane (keys.js): the window closes only where that keeps Switchboard running; else nothing, as before.
ipcMain.handle("cr:close-window", (e) => {
  if (!fromAppWindow(e, win) || !menuBar || require("../lib/settingsmenu").closePick(store.get("settings")) !== "menubar") return { ok: false };
  win.close();
  return { ok: true };
});
ipcMain.handle("cr:side-tank-open", (e) => fromAppWindow(e, win) && sideTank ? sideTank.launch() : { ok: false, error: "Not available." });
ipcMain.handle("cr:side-tank-sprites", (e, value) => fromAppWindow(e, win) && sideTank ? { ok: sideTank.setSprites(value) } : { ok: false });
// from: { fromBottom, vx, vy } as the fish's nose reaches the edge, each a bounded finite number, else ignored; x (its
// centre, Switchboard's px) and faceA (its drawn turn) ride along when they are bounded numbers too.
const goneFrom = (f) => f && typeof f === "object" && [f.fromBottom, f.vx, f.vy].every(Number.isFinite) && Math.abs(f.fromBottom) < 10000
  && Math.abs(f.vx) < 1000 && Math.abs(f.vy) < 1000 ? { fromBottom: f.fromBottom, vx: f.vx, vy: f.vy, near: f.near === true,
    x: Number.isFinite(f.x) && Math.abs(f.x) < 20000 ? f.x : NaN, faceA: Number.isFinite(f.faceA) && Math.abs(f.faceA) <= 1 ? f.faceA : NaN } : null;
ipcMain.handle("cr:side-tank-follow", (e, key) => fromAppWindow(e, win) && sideTank && typeof key === "string" && key.length < 200 ? { ok: sideTank.follow(key) } : { ok: false });
ipcMain.handle("cr:side-tank-gone", (e, key, from) => fromAppWindow(e, win) && sideTank && typeof key === "string" && key.length < 200 ? { ok: sideTank.gone(key, goneFrom(from)) } : { ok: false });

// ---------- app ----------

const MIN_W = 720, MIN_H = 480;

// The last size and position, clamped onto a display attached now (the dev snapshot keeps the default).
function savedBounds() {
  if (devSnapshot.snapshotMode()) return { width: 1320, height: 860 };
  return clampBounds(store.get("bounds"), screen.getAllDisplays().map((d) => d.workArea), { minWidth: MIN_W, minHeight: MIN_H }) ||
    { width: 1320, height: 860 };
}

const { reveal, showBackstop } = require("./reveal");

function createWindow() {
  win = new BrowserWindow({
    // Shown on ready-to-show: a transparent window shows bare vibrancy until the page paints.
    show: false,
    ...savedBounds(), minWidth: MIN_W, minHeight: MIN_H,
    title: "Switchboard",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: require("../lib/sizes").zoomLights(savedZoom()),
    // Frosted sidebar: native vibrancy behind a transparent page. The page paints everything but the
    // sidebar opaque, and the sidebar's own tint (--side-glass) keeps it mostly solid.
    vibrancy: "sidebar",
    visualEffectState: "followWindow",
    // Relaunched by an update: opens opaque in the theme's tank color under the page's veil (transparent again once
    // the veil has faded: cr:update-settled), never a bare dark fill.
    backgroundColor: freshFromUpdate ? veilColor(Themes.byId((store.get("settings") || {}).theme).id, require("electron").nativeTheme.shouldUseDarkColors) : "#00000000",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      zoomFactor: savedZoom(), // the first paint is already at the saved text size; did-finish-load sets it again
      webviewTag: false, // no page is embedded: the Inbox pane is drawn natively (inboxview.js)
      // Chromium's built-in PDF view, for a PDF in the file viewer (SPEC "Files in chat"); no other plugin exists.
      plugins: true,
    },
  });
  // A deep link waits for the page (SPEC "Deep links"); a reload or a closed window holds the next one again.
  deepLinks.notReady();
  win.webContents.on("did-start-loading", () => deepLinks.notReady());
  win.webContents.on("did-finish-load", () => { applyZoom(); deepLinks.ready(); }); // Chromium may remember another level for the page: the setting wins
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) openLink(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  // The Page view's locks (lib/chatfiles.js frameNavOk; whenReady's sink): a frame showing a page never goes anywhere
  // else, no frame leaves for the network, and WebRTC opens no socket of its own.
  win.webContents.on("will-frame-navigate", (e) => { if (!e.isMainFrame && !CRFiles.frameNavOk(e.frame ? e.frame.url : "", e.url)) e.preventDefault(); });
  win.webContents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  if (!devSnapshot.snapshotMode()) {
    win.once("ready-to-show", () => win.show());
    win.webContents.once("did-finish-load", () => showBackstop(win)); // ready-to-show never came (11-13): show anyway
    // Size and place survive a restart (the keeper restarts for a setting change), and full screen does too, as
    // Apple's own apps do (2026-12-08): quit full screen, open full screen. Zoom is only a size, kept as one.
    const keep = () => {
      if (!win || win.isDestroyed() || win.isMinimized()) return;
      store.set("fullScreen", win.isFullScreen());
      // Zoomed: getNormalBounds is the size BEFORE the zoom (measured 12-08 on Electron: 1320x860 while 3840x1050 showed),
      // so the zoomed size is kept from getBounds.
      if (!win.isFullScreen()) store.set("bounds", win.isMaximized() ? win.getBounds() : win.getNormalBounds());
    };
    for (const ev of ["resize", "move", "enter-full-screen", "leave-full-screen"]) win.on(ev, keep);
    win.on("close", () => { keep(); store.flush(); });
    if (store.get("fullScreen") === true) win.once("ready-to-show", () => { if (win && !win.isDestroyed()) win.setFullScreen(true); });
  }
  // The tank's doorway follows this window the instant it moves (SPEC item 7 "Where the windows are").
  const tank = () => { if (sideTank) sideTank.refresh(); };
  for (const ev of ["resize", "move", "minimize", "restore", "enter-full-screen", "leave-full-screen", "show", "hide"]) win.on(ev, tank);
  // ⌘W: caught here before the default menu's Close Window. The page closes the focused split, or with one pane asks
  // for the window to close (cr:close-window: only where that keeps Switchboard running).
  win.webContents.on("before-input-event", (e, input) => {
    if (input.type === "keyDown" && input.meta && !input.control && !input.alt && !input.shift && String(input.key).toLowerCase() === "w") {
      e.preventDefault();
      send("cr:shortcut", "close-split");
    }
    // Text size: Cmd + / Cmd - / Cmd 0, caught here so the default menu's own zoom never also steps. The page
    // decides what it scales: an open image in the file viewer, else the window (keys.js).
    const zk = require("../lib/sizes").zoomKey(input);
    if (zk) { e.preventDefault(); send("cr:shortcut", "zoom-" + zk); }
  });
  win.on("focus", () => { if (mailWatch) mailWatch.poll(true); if (outside) outside.poll(true); if (mailOnScreen) mailOnScreen.tick(); });
  win.on("closed", () => { win = null; deepLinks.notReady(); });
  if (updates) updates.windowLoaded();
  // The saved theme rides in the URL so themer.js paints it before the first state arrives.
  const query = { skin: (store.get("settings") || {}).theme || Themes.DEFAULT };
  if (freshFromUpdate) { query.updated = updates && updates.quietStart() ? "settings" : "1"; freshFromUpdate = false; }
  win.loadFile(path.join(__dirname, "..", "renderer", "index.html"), { query });
  if (devSnapshot.snapshotMode()) devSnapshot.run(win, app, { chatFiles });
}

if (devSnapshot.snapshotMode()) devSnapshot.prepare(app);
if (DEVICE_ONLY && app.dock) app.dock.hide();

// ---------- deep links (SPEC "Deep links") ----------
// controlroom://inbox · controlroom://thread/<mail conversation id> · controlroom://lane/<KEY>. Navigation only:
// the window comes forward and the page opens a pane (deeplinks.js, lib/deeplink.js). The built app only registers
// the scheme (Info.plist CFBundleURLTypes from scripts/build-app.mjs, plus setAsDefaultProtocolClient) and holds the
// single-instance lock; a dev run and the dev snapshot do neither.
const linkActions = new Map(); // action link name → what its add-on does for it (set once that add-on starts)
const deepLinks = createDeepLinks({
  keys: AGENTS.map((a) => a.key),
  show: () => {
    if (!started || DEVICE_ONLY) return; // at launch: the window is made by whenReady, and the link waits for its page; device-only: no window, ever
    reveal(win, createWindow);
  },
  actions: ADDONS.links(ADDONS_NOW.on), // the add-ons' own action links (e.g. a Dock app one installs)
  deliver: (link) => { if (link && link.kind === "action") { const act = linkActions.get(link.name); if (act) act(); return; }
    if (win && !win.isDestroyed()) win.webContents.send("cr:deeplink", link); },
});
// macOS hands a clicked link to the running app (or the launching one, before ready): registered at once.
app.on("open-url", (e, url) => { e.preventDefault(); deepLinks.handle(url); });
// The move to the app's new identity (move.js; SPEC "The move: the switch"). Built app only. Started by the user's
// click (moveDoor below) or, in a rehearsal, by the hidden flag (whenReady).
const moveLog = (m) => { try { fs.appendFileSync(path.join(crHome(os.homedir()), "move.log"), `${new Date().toISOString()} ${m}\n`, { mode: 0o600 }); } catch { /* log only */ } };
// The readiness check, by the app's own runtime (hooks/cr-move.mjs: read-only, exit 0 whether ready or not).
const moveCheck = () => new Promise((resolve, reject) => execFile(process.execPath, [path.join(__dirname, "..", "..", "hooks", "cr-move.mjs"), "check", "--json"],
      { timeout: 60000, maxBuffer: 4 << 20, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } },
      (err, out) => { if (err) return reject(new Error("the readiness check did not run")); try { const r = JSON.parse(String(out)); resolve({ ready: r.ready === true, fix: typeof r.fix === "string" ? r.fix : "" }); } catch { reject(new Error("the readiness check did not answer")); } }));
const move = !isBuiltApp() || devSnapshot.snapshotMode() ? null : (() => {
  const Mv = require("../lib/move"), appDir = path.join(__dirname, "..", ".."), home = os.homedir();
  const settingsFile = path.join(home, ".claude", "settings.json");
  const bundleId = (bundle) => execFileSync("/usr/bin/plutil", ["-extract", "CFBundleIdentifier", "raw", "-o", "-", path.join(bundle, "Contents", "Info.plist")], { encoding: "utf8", timeout: 5000 }).trim();
  return require("./move").createMove({ home, appData: app.getPath("appData"), appDir, execPath: process.execPath, uid: process.getuid(), version: app.getVersion(),
    port: require("./phone/server").PORT, hidden: DEVICE_ONLY, installDir: process.env.CR_INSTALL_TO || "", settingsFile,
    check: moveCheck,
    // The new app is this app's own new identity, signed by the certificate this build names (move.js verifyNew).
    verify: async (newApp) => {
      if (!fs.existsSync(path.join(newApp, "Contents", "Info.plist"))) throw new Error("the new app is not there");
      let stamp = {};
      try { stamp = JSON.parse(fs.readFileSync(path.join(appDir, "build.json"), "utf8")) || {}; } catch { /* no stamp: no certificate named */ }
      require("./move").verifyNew({ ownId: bundleId(path.join(appDir, "..", "..", "..")), newId: bundleId(newApp), leaf: stamp.move && stamp.move.leaf, release: !!stamp.release, newApp,
        codesign: (args) => execFileSync("/usr/bin/codesign", args, { stdio: "ignore", timeout: 180000 }) });
    },
    swap: (src, dest) => require("../lib/swapinstall").swapInstall(src, dest, (from, to) => execFileSync("/usr/bin/ditto", [from, to], { timeout: 180000 }), moveLog),
    hold: (bundle) => (REHEARSAL.on ? { held: [], jobs: [], release() {} } : require("../lib/jobhold").holdJobs(bundle, { log: moveLog })), // a rehearsal loaded none
    openEnv: REHEARSAL.on ? REHEARSAL.carry : [],
    spawn, save: () => saveToLeave(), exit: (c) => app.exit(c), log: moveLog, onSaid: () => schedulePush(),
    onMoving: () => { schedulePush(); return new Promise((r) => setTimeout(r, 1200)); }, // long enough to read "Moving…"
    agentsUp: () => AGENTS.filter((a) => isRunning(a.key)).length,
    // Healthy enough for the old app to step aside: no hook command still names it, and every hook script named is
    // there, and, when agents were running as the move began, this app sees at least one.
    healthy: () => {
      const t = Mv.readTicket(home);
      let s = null;
      try { s = JSON.parse(fs.readFileSync(settingsFile, "utf8")); } catch (e) { if (!e || e.code !== "ENOENT") return { ok: false, why: "Claude Code's settings file couldn't be read." }; }
      const cmds = Mv.hookCommands(s);
      if (t && cmds.some((c) => c.includes(t.from + "/"))) return { ok: false, why: "A hook command still names the old app." };
      const gone = cmds.flatMap(Mv.hookScripts).find((f) => !fs.existsSync(f));
      if (gone) return { ok: false, why: `A hook's script is missing: ${path.basename(gone)}.` };
      return t && t.agents > 0 && !AGENTS.some((a) => isRunning(a.key)) ? { ok: false, why: "None of your agents has shown up here yet." } : { ok: true };
    } });
})();
// The rows that start it, or go back from it (movedoor.js; SPEC "The move: the rows").
const moveDoor = !move ? null : (() => {
  const appDir = path.join(__dirname, "..", "..");
  let stamp = null;
  try { stamp = JSON.parse(fs.readFileSync(path.join(appDir, "build.json"), "utf8")); } catch { /* no stamp: nothing to offer */ }
  return require("./movedoor").createMoveDoor({ move, stamp, bundle: path.join(appDir, "..", "..", ".."), offered: () => CONFIG.moveOffered(), feed: require("../lib/identity").NEW.feed,
    workDir: path.join(crHome(os.homedir()), "move-download"), check: moveCheck, onChange: () => schedulePush(), log: moveLog,
    busy: () => { const u = updates && updates.view(); return u && (u.relaunching || (u.source && u.source.state === "working")) ? "An update is under way. Try again when it's done." : ""; },
    ask: async (q) => {
      const { dialog } = require("electron"), box = { type: "question", message: q.message, detail: q.detail, buttons: q.buttons, defaultId: 0, cancelId: 1 };
      const r = win && !win.isDestroyed() && win.isVisible() ? await dialog.showMessageBox(win, box) : await dialog.showMessageBox(box);
      return r.response === 0;
    } });
})();
if (move) {
  // The kept old app, opened by hand after this Mac moved: the new app opens instead.
  const now = move.supersededBy();
  if (now) { try { spawn("/usr/bin/open", [...(REHEARSAL.on ? REHEARSAL.carry.flatMap((v) => ["--env", v]) : []), now], { detached: true, stdio: "ignore" }).unref(); } catch { /* it still must not run */ } app.exit(0); }
}
if (isBuiltApp() && !devSnapshot.snapshotMode()) {
  // Another Switchboard is running: it gets the link and this launch quits. Unless that copy is older than the
  // display server (it can never draw again, stalelock.js): then it is ended and this launch takes the lock.
  if (!app.requestSingleInstanceLock()) {
    const cleared = clearStaleHolders({ exec: (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", timeout: 5000, maxBuffer: 16 * 1024 * 1024 }),
      kill: (pid, sig) => process.kill(pid, sig), alive: (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } },
      exe: process.execPath, selfPid: process.pid });
    if (!cleared || !app.requestSingleInstanceLock()) app.exit(0);
  }
  app.on("second-instance", (_e, argv) => deepLinks.fromArgv(argv));
  if (!REHEARSAL.on) for (const scheme of SCHEMES) if (!app.isDefaultProtocolClient(scheme)) app.setAsDefaultProtocolClient(scheme); // both names read; a rehearsal never takes them from the real app
}

app.whenReady().then(async () => {
  shots.watch(); // the Screenshots folder's changes bump the state push's stamp
  // Files in chat on the Mac: crfile://f/<id>[?dl=1 | ?page=1 | ?thumb=1], GET only, for the window's own session; the same checks and
  // headers as the phone's route (chatfiles.js serve). Anything else answers 404.
  // 🚨 The Page view's last lock (SPEC "Files in chat" › HTML as the page; measured 2026-12-10): Chromium does not know
  // the CSP `webrtc` directive, so a framed page could still send STUN packets. Every connection Chromium would make
  // for this session goes to a sink on this Mac that drops it, and WebRTC may use nothing but that proxy (createWindow
  // sets its half). The app's own page loads only its files and crfile:, and main never uses Chromium's network.
  // Not in the dev snapshot (its windows load the local phone server; made-up files only) unless CR_SNAPSHOT_SEAL=1
  // asks for it (the files snapshot, to look at the app with the sink on). No sink: `?page=1` answers the source as
  // plain text.
  pageSeal = devSnapshot.snapshotMode() && !process.env.CR_SNAPSHOT_SEAL ? true : await sealNetwork();
  protocol.handle("crfile", async (req) => {
    const u = CRFiles.crfileUrl(req.url);
    // ?page=1 of a picture or PDF: inside a page of ours, so comments work on it (chatfiles.js servePage).
    const s = !u || req.method !== "GET" ? null : u.thumb ? await allFiles.serveThumb(u.id) : u.page && pageSeal ? await allFiles.servePage(u.id, { page: true, wrap: true })
      : await allFiles.serve(u.id, { download: u.download, page: u.page && pageSeal });
    if (!s || !s.ok) return new Response("Not found.", { status: 404, headers: { "Content-Type": "text/plain", "X-Content-Type-Options": "nosniff" } });
    const body = s.body || require("stream").Readable.toWeb(fs.createReadStream(null, { fd: s.fd, autoClose: true })); // body: a Page view with its comments helper
    return new Response(body, { status: 200, headers: s.headers });
  });
  const defaultsMuted = Object.fromEntries(AGENTS.map((a) => [a.key, DEFAULT_MUTED.includes(a.key)]));
  store = new Store(app.getPath("userData"), { muted: defaultsMuted, agents: {}, eventsOffset: null, broadcasts: [], settings: { theme: "studio", railWidth: 272 }, bounds: null, fullScreen: false, flushWaits: {} });
  LanePower.writeLanePower(LANE_POWER_FILE, store.get("settings"), { force: false }); // the file follows the app's choice if it went missing
  if (!devSnapshot.snapshotMode() && !DEVICE_ONLY) {
    appIcon = require("./appicon").createAppIcon({ dock: app.dock || null, nativeImage: require("electron").nativeImage, execPath: process.execPath,
      run: (bin, args) => new Promise((resolve, reject) => execFile(bin, args, { timeout: 15000 }, (err, out) => (err ? reject(err) : resolve(String(out))))),
      log: (m) => console.error("app icon: " + m) });
    appIcon.start((store.get("settings") || {}).appIcon).catch(() => {}); // an install or Update dropped Finder's mark: put it back
  }
  const jobsSet = []; // the restarter's and the no-window login job's reconcile: the move's after-start waits for them (those job files name the new app by then)
  if (!devSnapshot.snapshotMode()) {
    const job = require("./restarterjob").createRestarterJob({ home: os.homedir(), appDir: path.join(__dirname, "..", ".."), execPath: process.execPath, cfg: CONFIG.config(), uid: process.getuid(),
      run: jobRun,
      files: { read: (p) => fs.readFileSync(p, "utf8"), write: (p, t) => fs.writeFileSync(p, t, { mode: 0o644 }), unlink: (p) => fs.unlinkSync(p), mkdir: (p) => fs.mkdirSync(p, { recursive: true, mode: 0o700 }) } });
    if (!MODEL_REQ_DIR) {
      restarterJob = job;
      jobsSet.push(restarterJob.reconcile(restarterOn()).then((r) => { if (!r.ok) { restarterError = r.error || ""; schedulePush(); } }, () => {})); // the job follows the setting (an app moved or updated gets its plist rewritten)
    } else jobsSet.push(job.reconcile(CONFIG.restarterShadow()).catch(() => {})); // beside a lanes watchdog: only the plan-only shadow run (config restarterShadow), never the setting; off → a former shadow job removed
  }
  if (!devSnapshot.snapshotMode()) { // start at login follows device-only mode (loginjob.js): on there, a former job removed on a Mac with a window
    const loginDeps = { home: os.homedir(), appDir: path.join(__dirname, "..", ".."), cfg: CONFIG.config(), uid: process.getuid(),
      run: jobRun,
      files: { read: (p) => fs.readFileSync(p, "utf8"), write: (p, t) => fs.writeFileSync(p, t, { mode: 0o644 }), unlink: (p) => fs.unlinkSync(p), mkdir: (p) => fs.mkdirSync(p, { recursive: true, mode: 0o700 }) } };
    jobsSet.push(require("./loginjob").createLoginJob(loginDeps)
      .reconcile(DEVICE_ONLY).then((r) => { if (!r.ok) console.error("link: start at login: " + r.error); }, () => {}));
    // A Mac with a window: Open at login is the user's switch (Settings › Quit and restart). The job follows the setting
    // at every start (an app that moved gets its plist rewritten; off or never chosen removes a former job).
    if (!DEVICE_ONLY) {
      openLoginJob = require("./loginjob").createLoginJob({ ...loginDeps, name: "login", flags: ["-g"] });
      openLoginJob.reconcile((store.get("settings") || {}).openAtLogin === true).then((r) => { if (!r.ok) { loginError = r.error || ""; schedulePush(); } }, () => {});
    }
  }
  if (move) {
    // The move (move.js). The old app put back by the move's shell: its hook commands name it again, and the one
    // sentence saying why is kept in move.view() (Settings › Updates shows it). The new app at its first start: the hook
    // commands, then the old app steps aside once healthy. Each does nothing on any other start.
    try { move.cameBack(); } catch (e) { moveLog(`came back: ${String((e && e.message) || e).split("\n")[0]}`); }
    Promise.allSettled(jobsSet).then(() => { try { move.afterStart(); } catch (e) { moveLog(`after start: ${String((e && e.message) || e).split("\n")[0]}`); } });
    // The hidden flag (rehearsals only): this process's own arguments, never a second launch's. relaunch.js drops it
    // from an Update's relaunch.
    const moveTo = require("./move").flagApp(process.argv);
    if (moveTo) setTimeout(() => { move.start({ newApp: moveTo }).then((r) => moveLog(`flag: ${r.ok ? "handed over" : r.error}`), (e) => moveLog(`flag: ${String((e && e.message) || e).split("\n")[0]}`)); }, 5000);
  }
  for (const [k, rec] of Object.entries(store.get("agents") || {})) if (validKey(k)) records[k] = { ...initialRecord(), ...rec };
  // Chips saved before only reply-wanted asks counted (2026-11-04) were mostly FYIs: drop them once.
  if (store.get("waitRule") !== 2) { for (const k of Object.keys(records)) records[k] = { ...records[k], waitingOn: {} }; store.set("agents", records); store.set("waitRule", 2); }
  if (ADDON_ON.has("flush")) ({ flushWatch, clock: waitClock } = require("../addons/flush/main").createFlushWatch({ store, records, isRunning })); // the shared-repo queue add-on: off = no flush view, no clock
  // The workflows add-on: read only. A run's lead is matched to a roster key or name; its last finished turn dates a stale file.
  if (ADDON_ON.has("workflows")) workflows = require("../addons/workflows/main").createWorkflows({ entries: CONFIG.workflows(),
    leadTurnAt: (lead) => { const l = String(lead || "").toLowerCase(), a = l && AGENTS.find((x) => String(x.key).toLowerCase() === l || String(x.name || "").toLowerCase() === l);
      return (a && records[a.key] && records[a.key].lastStop && records[a.key].lastStop.at) || null; } });
  // The dev snapshot gets fake counts and never touches the network.
  mailWatch = DeskAddon && DeskAddon.createMailWatch({ onChange: schedulePush,
    looking: () => !nobodyLooking() && ((!!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()) || !!(phone && phone.watching())),
    fake: !!devSnapshot.snapshotMode() });
  weatherWatch = createWeatherWatch({ onChange: schedulePush, fake: !!devSnapshot.snapshotMode() });
  connectorsWatch = createConnectorsWatch({ sessions: () => [...sessionInfo], onChange: schedulePush, fake: !!devSnapshot.snapshotMode() });
  chat = createChatTools({ keys: AGENTS.map((a) => a.key), itemsOf: chatItems,
    records, nameOf: agentName, store });
  // Email draft cards: made before the transcripts open, so a replayed reply's marker lists its draft. The dev snapshot
  // never runs the reader (no network); its cards are faked in the page.
  // A lane's draft first seen Sent: that lane hears it once, through Run notes (made below with the runs; none in the dev snapshot).
  emailDrafts = DeskAddon && DeskAddon.createEmailDrafts({ store, onChange: schedulePush, open: (url) => shell.openExternal(url),
    who: CONFIG.userName(), onSent: ({ id, key, text }) => { if (runNotes) runNotes.tell("sent:" + id, key, text, Button.of("emailSent")); },
    ...(devSnapshot.snapshotMode() ? { exec: (_f, _a, _o, cb) => cb(Object.assign(new Error("snapshot"), { code: 1 }), "", "") } : {}) });
  for (const [k, rec] of Object.entries(records)) if (rec.transcriptPath) openTranscript(k, rec.transcriptPath);
  let deskTokens = null;
  if (DeskAddon) {
    // A change in the link's state (read from its file; during the one-time migration from the keychain store: waiting on
    // the keychain prompt, denied, relink) redraws the Inbox line on both doors, and a loaded link starts the reads at once.
    deskTokens = DeskAddon.createDeskToken({ dir: app.getPath("userData"), safeStorage,
      onChange: () => { schedulePush(); if (inbox) Promise.resolve(inbox.tick()).catch(() => {}); } });
    desk = DeskAddon.createDesk({ tokens: deskTokens, origin: CONFIG.appOrigin() });
    // The Inbox entry's reads: only once the link is loaded in this run (the reads never open the keychain), 20 s while
    // The user can see it, 60 s otherwise. The dev snapshot shows fake numbers and never touches the network.
    inbox = DeskAddon.createInboxWatch({ origin: CONFIG.appOrigin(), tokens: deskTokens, fetch: (...a) => fetch(...a), onChange: schedulePush, fake: !!devSnapshot.snapshotMode(),
      visible: () => !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized(),
      phone: () => !!(phone && phone.watching()), away: nobodyLooking });
    // The Inbox card's status line: the Desk and thread agents working or waiting, read from lane C's registry (never
    // written). The dev snapshot never reads it (its numbers are set in the page).
    deskAgents = DeskAddon.createDeskAgentsWatch({ onChange: schedulePush, fake: !!devSnapshot.snapshotMode() });
    deskAgents.start();
  }
  // The inbox add-on (manifest role "inbox"; never beside desk): the user's own API token, pasted on its Settings page
  // through the same desk calls; its Inbox read from the mail app's API with it (the snapshot's `inbox`, the same slot
  // desk fills: 60 s while a door is looked at, 5 min otherwise); its Drafts tab's read; and Clear and Snooze through
  // core's inboxAct (a Mac click or a paired-phone tap only).
  const InboxMain = ADDONS.mainOf(ADDONS_NOW.on, "inbox");
  if (InboxMain) {
    const own = InboxMain.start({ dir: app.getPath("userData"), config: () => CONFIG.config(), fetch: (...a) => fetch(...a),
      onChange: schedulePush, fake: !!devSnapshot.snapshotMode(),
      visible: () => !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized(),
      phone: () => !!(phone && phone.watching()) });
    desk = own.desk; inbox = own.inbox; inboxList = own.list; inboxDraftList = own.drafts; inboxRules = own.rules;
  }
  // The mail add-on (MailMain): off = no on-screen read, no tank holder, no mail sidebar door.
  if (MailMain) {
    // The Mac's Inbox entry steps aside while the mail app is on the current desktop: one window-list read every 3 s, only
    // while this window is on screen and the setting is on. Never in the dev snapshot.
    if (DeskAddon) mailOnScreen = MailMain.createOnScreen({ // only the desk add-on's Inbox entry uses the answer: without it, no read onChange: schedulePush, fake: !!devSnapshot.snapshotMode(),
      visible: () => !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized(),
      enabled: () => (store.get("settings") || {})[MailOnScreen.SETTING] !== false });
    if (mailOnScreen) mailOnScreen.start();
    linkActions.set(MailMain.TANK_LINK, () => { if (sideTank) sideTank.launch(); }); // its Dock app's click
    sideTank = MailMain.createTank({ dir: app.getPath("userData"), electron: process.execPath, weather: () => (weatherWatch ? weatherWatch.view() : null),
      onChange: schedulePush,
      // The project's thread agents swim too: the registry is desk's; off = none.
      registry: DeskAddon ? DeskAddon.threadRegistry : null,
      threadState: DeskAddon ? DeskAddon.threadState : null, deskKey: DeskAddon ? DeskAddon.deskKey : null, proposals: DeskAddon ? DeskAddon.proposalsDir : null,
      cursor: () => screen.getCursorScreenPoint(),   // the screen point only: a fish follows it into the mail app
      // This window's own rectangle, straight from Electron; false while it shows no tank to swim into.
      ownBounds: () => (!win || win.isDestroyed() ? null : !win.isVisible() || win.isMinimized() || win.isFullScreen() ? false : win.getBounds()),
      displays: () => screen.getAllDisplays().map((d) => d.workArea),   // a doorway is only what shows on one screen
      inbox: () => { const v = inbox && inbox.view(); return v && Number.isInteger(v.count) ? v.count : null; }, // the count only: the crowd and the cleaner
      agents: () => Object.entries(snapshot().agents).map(([key, a]) => ({ key, running: a.running,
        look: a.status === "working" ? "working" : a.status === "needs" ? "needs" : a.status === "compacted" ? "compacted" : "read" })) });
    sideTank.start();
  }
  if (DeskAddon) {
    // The Inbox pane's Sidebar chat section: lane C's read-only chat route, the same token (never the keychain).
    // His attachments in those chats: fetched once from C's file door, kept in the composer's uploads folder.
    const hisFiles = DeskAddon.createHisFiles({ origin: CONFIG.appOrigin(), putOrigin: CONFIG.uploadOrigin(), tokens: deskTokens, fetch: (...a) => fetch(...a),
      dir: path.join(require("./uploads").ROOT, "sidebar"), idFor: (p) => chatFiles.idFor(p) }).swap;
    sideChat = DeskAddon.createSideChat({ origin: CONFIG.appOrigin(), tokens: deskTokens, fetch: (...a) => fetch(...a), nextId: () => inbox.nextId(), away: nobodyLooking, rewrite: chatFiles.rewrite, hisFiles });
    // The native Inbox view: the same routes and token; its Next thread queue is the Inbox read's items (no new read).
    inboxApi = DeskAddon.createInboxApi({ origin: CONFIG.appOrigin(), putOrigin: CONFIG.uploadOrigin(), tokens: deskTokens, fetch: (...a) => fetch(...a), items: () => inbox.items(), away: nobodyLooking, rewrite: chatFiles.rewrite, hisFiles,
      // The app's stderr is /dev/null when opened from Finder: a failed tap's status or error name goes to a file (never a body or address).
      log: (m) => { try { fs.appendFileSync(path.join(crHome(os.homedir()), "inboxapi.log"), `${new Date().toISOString()} ${m}\n`, { mode: 0o600 }); } catch { /* best effort */ } } });
  }
  // At launch warm() reads the token file, or runs the one-time migration from the old keychain store (async, never
  // awaited: its keychain prompt, if macOS shows one that last time, blocks nothing), so the Inbox works from the phone
  // without the desk being opened here. Never in the dev snapshot.
  if (deskTokens && !devSnapshot.snapshotMode()) deskTokens.warm();
  // Read only, off startup: the running lanes' session, transcript and panes, and every transcript the app has open.
  // The signals check runs in a child process (3-minute cap): on a new Claude Code version (hourly), Mondays, by hand.
  signalCheck = createSignalCheck({ store, onChange: schedulePush, version: () => claudeVersion(), signedIn: () => require("./account-io").signedIn() });
  selfCheck = createSelfCheck({ store, appVersion: app.getVersion(), words: CONFIG.groupNames, onChange: schedulePush, signals: signalCheck,
    lanes: () => [...sessionInfo].filter(([key]) => isRunning(key)).map(([key, s]) => ({ key, pid: s.pid, sessionId: s.sessionId,
      transcriptPath: path.join(PROJECTS_DIR, projectDirName(s.cwd), `${s.sessionId}.jsonl`),
      panes: [...paneToKey].filter(([, k]) => k === key).map(([p]) => p) })),
    tracked: () => Object.values(transcripts).map((t) => t.path), folderAccess: () => store.get("folderAccess") || null,
    setupConfig: () => CONFIG.config(),
    tailnet: () => tailnetNow(),
    phoneDirect: () => phoneDirectWhy,
    tools: () => require("./selfcheck").toolsNow(),
    models: () => AGENTS.filter((a) => isRunning(a.key)).map((a) => ({ name: a.letter || a.name || a.key, model: laneModel(a.key) })),
    startReads: () => { const all = store.get("startReads") || {}; return AGENTS.map((a) => ({ name: a.letter || a.name || a.key, list: all[a.key] || [] })); },
    keeper: () => { const k = CONFIG.keeper(); return k && AGENTS.some((a) => a.key === k) ? k : null; } });
  // Robots: launchd's agents under config robots.prefix plus the self-check, read every minute (list, print, plist and log mtimes only).
  // "Have X fix it" sends through the composer's own send (actionsApi, made below; called only later) and never opens the chat.
  if (ADDON_ON.has("robots")) robots = require("../addons/robots/main").createRobots({ store, onChange: schedulePush,
    selfCheck: () => { const r = selfCheck.details(); return { at: r.result ? r.result.at : null, running: r.running, version: r.result ? r.result.version || null : null,
      fails: ((r.result && r.result.checks) || []).filter((c) => c.result === "fail").map((c) => ({ name: c.name, reason: c.reason })) }; },
    signals: () => signalCheck.robot(),
    lanes: { send: (key, text, button) => actionsApi.send(key, text, { button }), items: (key) => (transcripts[key] ? transcripts[key].items : []),
      lane: (key) => (validKey(key) && isRunning(key) && records[key] ? { status: records[key].status, since: records[key].since } : null) },
    reveal: (p) => shell.showItemInFolder(p), owners: { keys: AGENTS.map((a) => a.key), keeper: CONFIG.keeper() } });
  // Outside messages: config messageServices read every minute, keys from the keychain, sorted to agents by messageRoutes.
  // Its button sends through the composer's own send (actionsApi, made below) and never opens the chat.
  if (ADDON_ON.has("messages")) { const OM = require("../addons/messages/main"); outside = OM.createOutside({ config: () => CONFIG.config(),
    keys: () => AGENTS.map((a) => a.key), keychain: require("./keychain").createKeychain(), store, onChange: schedulePush,
    lanes: { send: (key, text, button) => actionsApi.send(key, text, { button }) }, fetch: (...a) => fetch(...a), exec: OM.execJson,
    log: (line) => console.error(line), fake: !!devSnapshot.snapshotMode() }); }

  // A restart re-applies the roster's session name (agents.js sessionName) as --name.
  const rosterSessionName = (key) => require("../lib/agents").sessionName(AGENTS.find((x) => x.key === key)) || null;
  // Every launch from here carries the row's launch profile (launchprofile.js): its env markers and --settings file.
  const launchLog = path.join(crHome(os.homedir()), "launch-profile.log");
  const launchProfile = require("./launchprofile").createLaunchProfile({ home: os.homedir(), get template() { return CONFIG.launchSettings(); },
    lean: (key) => require("../lib/leanstart").fileFor(CONFIG.leanStart(), path.join(crHome(os.homedir())), key),
    exists: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } },
    run: (argv) => new Promise((resolve, reject) => execFile(argv[0], argv.slice(1), { timeout: require("./launchprofile").RUN_TIMEOUT_MS, maxBuffer: 1 << 20,
      env: { ...process.env, PATH: require("../lib/onboard").agentPath({ claude: require("./claudebin").findClaude(), home: os.homedir(), envPath: process.env.PATH }) } },
      (err, stdout, stderr) => (err ? reject(new Error(`${err.message} ${String(stderr || "").trim()}`.trim())) : resolve(stdout)))),
    log: (line) => fs.promises.appendFile(launchLog, `${new Date().toISOString()} ${line}\n`).catch(() => {}) });
  const launchProfileOf = (key) => launchProfile.of(AGENTS.find((x) => x.key === key));
  // Lean start (lib/leanstart.js): the installed profile follows the shipped base + the user's extra on every app start,
  // so an update carries new base keys. It is only a file: nothing launches with it until config leanStart is on.
  // The keeper's edits to lean-extra.json (a deny list, artifacts off) install within seconds, no app restart; an edit
  // to config leanStart (an agent's own block) installs on the config save (watchConfig below).
  const installLean = () => {
    try {
      const crDir = path.join(crHome(os.homedir()));
      const r = require("../lib/leanstart").install({ dir: crDir, baseText: fs.readFileSync(path.join(__dirname, "..", "keeper", "lean-settings.json"), "utf8"),
        read: (p) => fs.readFileSync(p, "utf8"), write: (p, t) => fs.writeFileSync(p, t, { mode: 0o644 }), rename: (a, b) => fs.renameSync(a, b),
        // Per-agent blocks (config leanStart.agents): one lean-agent-<key>.json each; a block taken out leaves no file.
        agents: CONFIG.leanStart().agents, mockups: CONFIG.leanStart().mockups,
        list: () => fs.readdirSync(crDir), remove: (p) => fs.unlinkSync(p) });
      if (r.error) fs.promises.appendFile(launchLog, `${new Date().toISOString()} lean start: ${r.error}; installed the base alone\n`).catch(() => {});
    } catch (e) { fs.promises.appendFile(launchLog, `${new Date().toISOString()} lean start: not installed (${String((e && e.message) || e).slice(0, 160)})\n`).catch(() => {}); }
  };
  if (!devSnapshot.snapshotMode()) {
    installLean();
    fs.watchFile(path.join(crHome(os.homedir()), require("../lib/leanstart").EXTRA_NAME), { interval: 5000, persistent: false }, installLean);
  }
  const paneLocks = new PaneLocks(); // one typer per pane: a send and a dialog answer never interleave
  const laneIdleNow = (key) => { const st = records[key] && records[key].status; return laneStatus(key) === "idle" && st !== "working" && st !== "needs"; };
  // The model switch without a lanes watchdog (SPEC "Model switch"): a waiting pick restarts its lane on its own session
  // with --model once the lane is idle (claudeact.js restartOne, the pane's typing lock); a busy lane waits. The result
  // feeds modelPick.settle like the watchdog's file, and an ok one is logged as the chat's "Switched to …" line.
  if (!MODEL_REQ_DIR && !devSnapshot.snapshotMode()) {
    const results = {}, running = new Set();
    selfSwitch = {
      result: (key) => results[key] || null,
      tick() {
        const due = modelPick.selfDue(store.get("modelPicks") || {}, { running, isRunning, idle: laneIdleNow, results,
          session: (key) => sessionInfo.get(key), pane: (key) => { const t = tmuxAgents.get(key); return t && t.paneId; }, name: rosterSessionName });
        for (const { key, want, lane } of due) {
          const p = { want };
          running.add(key);
          const CA = require("./claudeact"), claude = require("./claudebin").findClaude();
          // Text in its box (or a dialog over it): /exit is never typed onto it; the pick waits for the next tick.
          const WAIT = "box not clear";
          // The agent's PATH: respawn-pane gives the pane the caller's, and an app opened from Finder has launchd's bare one.
          const pathEnv = require("../lib/onboard").agentPath({ claude, home: os.homedir(), envPath: process.env.PATH });
          const deps = { tmux: (args) => runTmux(args, { path: pathEnv }), now: Date.now, sleep: (ms) => new Promise((res) => setTimeout(res, ms)) };
          (claude ? paneLocks.with(key, "model", async () => {
            if (!lane.pane || require("../lib/clearlock").waitingClear(path.join(crHome(), "selfclear"), lane.pane) || !(await CA.boxClear(deps, lane.pane))) throw new Error(WAIT);
            // Remote Control (SPEC "Remote Control"): the user's choice, else kept when this session has a link.
            let linked = false;
            try { linked = !!JSON.parse(await fs.promises.readFile(path.join(SESSIONS_DIR, `${(sessionInfo.get(key) || {}).pid}.json`), "utf8")).bridgeSessionId; } catch { linked = false; }
            const RA = require("../lib/restartagent");
            return CA.restartOne({ ...lane, ...(await launchProfileOf(key)) }, claude, deps, ["--model", p.want, ...RA.extra({ rc: require("../lib/settingsmenu").rcFlag(rcWantOf(key), linked), name: lane.name || rosterSessionName(key) })]);
          }, (what) => new Error(`busy (${what})`))
            : Promise.reject(new Error("Claude Code isn't found.")))
            .then(() => {
              results[key] = { model: p.want, ok: true, at: new Date().toISOString() };
              const logs = store.get("modelSwitches") || {};
              logs[key] = modelPick.logSwitch(logs[key], results[key]);
              store.set("modelSwitches", logs);
            })
            // A pane lock held for a moment (a send being typed) is a wait too, never a final "failed" (same report).
            .catch((e) => { const why = String((e && e.message) || e); if (why === WAIT || /^busy \(/.test(why)) return; results[key] = { model: p.want, ok: false, at: new Date().toISOString(), error: `Couldn't restart it: ${String((e && e.message) || e)}` }; })
            .finally(() => { running.delete(key); dirty = true; schedulePush(); });
        }
      },
    };
  }
  // Settings › Claude Code updates (SPEC "Settings menu"): Claude Code's own channel keys in ~/.claude/settings.json.
  // A Mac where nobody chose yet gets Switchboard's default, Stable, once (his ruling 2026-12-22 4:55 PM).
  if (!devSnapshot.snapshotMode() && !DEVICE_ONLY) {
    claudeUpdates = require("./claudeupdates").createClaudeUpdates({ home: os.homedir(), files: require("./account-io").files,
      exists: (p) => fs.existsSync(p), mkdir: (p) => fs.mkdirSync(p, { recursive: true, mode: 0o700 }),
      version: () => Promise.resolve(require("./selfcheck").claudeVersion()).catch(() => null) });
    claudeUpdates.ensureDefault().catch(() => {});
  }
  // The "Claude Code up to date" card's buttons (claudeact.js), the user's click only; the self-check runs again after.
  let acting = false;
  claudeAct = async (act) => {
    const CA = require("./claudeact"), CB = require("./claudebin");
    if (!CA.ACTS.includes(act)) return { ok: false, error: "Unknown action." };
    if (acting) return { ok: false, error: "Wait for the step that's running." };
    acting = true;
    try {
      // The folder card (SPEC "Folder access"): the macOS asks, one folder at a time, now that the user is here.
      if (act === "fsettings") { shell.openExternal(FA.FOLDER_SETTINGS).catch(() => {}); return { ok: true, note: "Turn on each folder for Switchboard under Files and Folders, then Run again." }; }
      if (act === "folders") {
        const got = await askFoldersNow();
        const no = FA.names(got, false);
        return { ok: !no.length, note: no.length ? `macOS said no to ${no.join(", ")}. Open System Settings to turn them on.` : "Allowed. Your agents can open Desktop, Documents and Downloads." };
      }
      if (act === "update") {
        const r = await CA.updateNpm({ install: () => CB.install(), newest: () => require("./selfcheck").newestVersion(), realpath: (p) => fs.realpathSync(p), isFile: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } },
          run: (bin, args, opts) => new Promise((resolve, reject) => execFile(bin, args, { timeout: opts.timeout, maxBuffer: 8 << 20, env: opts.env },
            (err, stdout, stderr) => (err ? reject(Object.assign(err, { stdout, stderr })) : resolve(stdout)))) }, process.env);
        return { ok: r.ok, note: r.ok ? `Updated to ${r.version}.` : r.error };
      }
      if (act === "switch") {
        // The installer's TARGET is the chosen channel (stable / latest); then every usual launcher still running npm's
        // copy is pointed at the self-updating one (claudeact.js repointLaunchers).
        const channel = require("./selfcheck").chosenChannel();
        const r = await CA.switchInstall({ install: () => CB.install(), home: os.homedir(), env: process.env,
          launchers: require("../lib/onboard").claudeBins(os.homedir(), {}),
          realpath: (p) => fs.realpathSync(p), isFile: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } },
          symlink: (target, p) => { try { fs.unlinkSync(p); } catch (e) { if (e.code !== "ENOENT") throw e; } fs.symlinkSync(target, p); },
          run: (bin, args, opts) => new Promise((resolve, reject) => execFile(bin, args, { timeout: opts.timeout, maxBuffer: 8 << 20, env: opts.env },
            (err, stdout, stderr) => (err ? reject(Object.assign(err, { stdout, stderr })) : resolve(stdout)))) }, `${require("./onboard").INSTALL_CMD} -s ${channel}`);
        return { ok: r.ok, note: r.ok ? "Switched: Claude Code now keeps itself up to date." : r.error };
      }
      // A lane restarts onto what is installed, which can run ahead of stable (npm: 2.1.337 vs 2.1.332, 12-08): the newer.
      // The click only queues (lib/updatequeue.js): updateQueue's tick restarts each as it goes idle, so this returns at once.
      if (!updateQueue) return { ok: false, error: "Restart is not available here." };
      const MS = require("./selfcheck"), stable = await MS.newestVersion(), installed = await Promise.resolve(MS.claudeVersion()).catch(() => null);
      if (!stable || !CB.findClaude()) return { ok: false, note: !CB.findClaude() ? "Claude Code isn't found." : "The newest version couldn't be fetched." };
      const newest = installed && require("../lib/selfcheck").compareVersions(installed, stable) > 0 ? installed : stable;
      const lanes = await Promise.all([...sessionInfo].filter(([key]) => isRunning(key)).map(async ([key, s]) => {
        let version = null;
        try { version = JSON.parse(await fs.promises.readFile(path.join(SESSIONS_DIR, `${s.pid}.json`), "utf8")).version || null; } catch { version = null; }
        return { key, pane: (tmuxAgents.get(key) || {}).paneId, sessionId: s.sessionId, pid: s.pid, version };
      }));
      const r = await updateQueue.add(lanes, newest);
      return { ok: !r.failed.length, note: require("../lib/updatequeue").queuedWords(r, CONFIG.groupNames()) };
    } finally {
      acting = false;
      selfCheck.run("manual").catch(() => {});
    }
  };
  // The model whose own limit stopped this lane, or null: nothing sent to it would be answered (actions.js send).
  const modelStopOf = (key) => { const l = lanePause(key); return l && l.scope === "model" && limitPaused({ ...(records[key] || initialRecord()), limit: l }) ? (l.model || "model") : null; };
  // An agent's message from a linked Mac (addons/link/agentsend.js tags and logs it): typed as it came, by the composer
  // alone, so nothing marks it as the user's send. A working agent takes it as it takes his own send mid-turn.
  const typeAgentLine = async (key, line) => {
    const stop = modelStopOf(key);
    if (stop) throw new Error(`it is stopped at its ${stop} limit.`);
    await composer.sendText(key, line, { agent: true }); // busy or not, as the user's own send (his 2026-12-20)
  };
  const composer = new Composer({ run: runTmux, session: SESSION, busy: (key) => laneStatus(key), locks: paneLocks,
    saveLong: (name, bytes) => require("./uploads").saveBlob(name, bytes),
    stopLog: path.join(crHome(os.homedir()), "composer-stops.log"),
    // The feedback-draft card sends no hook, so nothing else marks the lane needs-you: without this the user's held message
    // waited on a prompt Switchboard never showed (2026-11-11). promptWatch clears it once the box is back.
    onCard: (key) => {
      const r = records[key];
      if (!r || r.status === "needs") return;
      records[key] = { ...r, status: "needs", needsKind: "permission", needsAgent: null, needsTool: null, ask: null, since: Date.now() };
      store.set("agents", records); schedulePush();
      dialogPoll.request();
    } });
  // The user's answer to a feedback-draft card goes to the lane as a note once its box is back (a few tries a second apart;
  // the composer refuses while the card or any text is there). Never in the dev snapshot.
  const cardAnswered = devSnapshot.snapshotMode() ? null : (key, label) => {
    let tries = 0;
    const go = () => composer.sendText(key, cardNote(label, CONFIG.userName()), { note: true, button: Button.of(/^send$/i.test(label) ? "feedbackSent" : "feedbackDismissed") })
      .catch(() => { if (++tries < 20) setTimeout(go, 1000); });
    setTimeout(go, 1000);
  };
  // The Chrome offer's refusal (refuseChrome): the same fingerprint-checked keys a card's click sends, then one line to the
  // lane once its box is back (as cardAnswered) and a line in chrome-refusals.log. Never in the dev snapshot.
  const answerer = new Answerer({ run: runTmux, session: SESSION, locks: paneLocks });
  if (!devSnapshot.snapshotMode()) chromeRefuser = async (key, fp, i) => {
    const r = await answerer.menu(key, fp, i);
    if (!r.moved) return r;
    try { fs.appendFileSync(path.join(crHome(os.homedir()), "chrome-refusals.log"), `${new Date().toISOString()} ${key} refused\n`); } catch { /* log only */ }
    let tries = 0;
    const go = () => composer.sendText(key, CHROME_REFUSED, { note: true, button: Button.of("chromeRefused") }).catch(() => { if (++tries < 20) setTimeout(go, 1000); });
    setTimeout(go, 1000);
    return r;
  };
  permit = devSnapshot.snapshotMode() ? null : startPermit({
    sockPath: path.join(crHome(os.homedir()), "permit.sock"), who: CONFIG.userName(),
    laneOf: (sid) => { for (const [key, s] of sessionInfo) if (s && s.sessionId === sid && isRunning(key)) return key; return null; },
    changed: () => { dialogPoll.request(); },
  });
  // The lanes' door to Notes (notesdoor.js ← hooks/cr-note.mjs): the caller's lane comes from its own session.
  if (!devSnapshot.snapshotMode()) startNotesDoor({
    sockPath: path.join(crHome(os.homedir()), "notes.sock"),
    laneOf: (sid) => { for (const [key, s] of sessionInfo) if (s && s.sessionId === sid && isRunning(key)) return key; return null; },
    handle: (key, req) => stateApi.laneNote(key, req),
  });
  // Start yourself over (SPEC "Restart agent" › Start yourself over; lib/freshrestart.js): an agent's
  // `restart-agent.js --fresh` asks on restart.sock, found from its own session; once its turn ends and its box is
  // clear it is restarted in a NEW chat (restartOne fresh) under the pane's lock, then woken with self-clear's line
  // when its handoff note asks. Nothing is typed into a chat on a refusal after "Queued": the log has it.
  if (!devSnapshot.snapshotMode()) {
    const FR = require("../lib/freshrestart"), SC = require("../lib/selfclear"), CA = require("./claudeact");
    const LOG = path.join(crHome(os.homedir()), "restart-fresh.log");
    const log = (key, line) => fs.promises.appendFile(LOG, `${new Date().toISOString()} ${key} ${line}\n`, { mode: 0o600 }).catch(() => {});
    const queue = new Map(); // key → { at, sessionId, blockedSince, phase: "wait" | "going" | "waking", wakeBy?, oldPid? }
    const paneOf = (key) => (tmuxAgents.get(key) || {}).paneId || null;
    const noteOf = crNoteOf;
    const claudePath = () => require("./claudebin").findClaude();
    const depsFor = (claude) => { const pathEnv = require("../lib/onboard").agentPath({ claude, home: os.homedir(), envPath: process.env.PATH });
      return { tmux: (args) => runTmux(args, { path: pathEnv }), now: Date.now, sleep: (ms) => new Promise((res) => setTimeout(res, ms)) }; };
    startNotesDoor({
      sockPath: path.join(crHome(os.homedir()), "restart.sock"),
      laneOf: (sid) => { for (const [key, s] of sessionInfo) if (s && s.sessionId === sid && isRunning(key)) return key; return null; },
      handle: (key, req) => {
        if (!req || req.verb !== "fresh") return { ok: false, error: "Unknown request." };
        const row = AGENTS.find((x) => x.key === key), name = agentName(key);
        const why = FR.refusal({ remote: !!(row && row.remote), running: isRunning(key), claude: claudePath(), pane: paneOf(key) });
        if (why) return { ok: false, error: FR.refusedLine(name, why) };
        queue.set(key, { at: Date.now(), sessionId: (sessionInfo.get(key) || {}).sessionId || null, phase: "wait", turnSince: (records[key] && records[key].status === "working" && records[key].since) || 0 });
        log(key, "queued");
        return { ok: true, out: FR.queuedLine(name) };
      },
    });
    freshRestart = { tick() {
      for (const [key, q] of queue) {
        if (q.phase === "going") continue;
        const pane = paneOf(key), s = sessionInfo.get(key) || {};
        if (q.phase === "waking") {
          if (Date.now() > q.wakeBy) { queue.delete(key); log(key, "restarted; not woken (the new chat never showed idle with an empty box)"); continue; }
          if (!s.sessionId || s.sessionId === q.sessionId || s.pid === q.oldPid || !laneIdleNow(key) || !pane) continue;
          q.phase = "going";
          const d = depsFor(claudePath());
          paneLocks.with(key, "wake", async () => {
            if (!(await CA.boxClear(d, pane))) throw new Error("box");
            for (const args of typeKeys(pane, SC.crWakeLine({ who: (tmuxAgents.get(key) || {}).windowName, note: crNoteOf(key), dir: (scProjectOf(key) || {}).dir || s.cwd }))) await d.tmux(args);
            await d.tmux(["send-keys", "-t", pane, "Enter"]);
          }, (what) => new Error(`busy (${what})`))
            .then(() => { queue.delete(key); log(key, `woken in ${s.sessionId}`); })
            .catch(() => { q.phase = "waking"; });
          continue;
        }
        const idle = laneIdleNow(key);
        if (idle && !q.blockedSince) q.blockedSince = Date.now(); // idle since; the 10 min give-up counts from here
        if (!idle) q.blockedSince = 0;
        if (idle) q.turnEnded = true; // a later working tick is a new turn: FR.step drops the request
        const v = FR.step(q, { now: Date.now(), running: isRunning(key), idle, boxClear: true, sessionId: s.sessionId });
        if (v === "done") { queue.delete(key); log(key, "its chat already changed; nothing done"); continue; }
        if (v.startsWith("drop:")) { queue.delete(key); log(key, `dropped: ${v.slice(5)}`); continue; }
        if (v !== "go") continue;
        // The box is read under the pane's lock: text or a question in it waits (FR.step drops it after 10 min idle).
        const claude = claudePath(), d = depsFor(claude);
        if (!claude || !pane) { queue.delete(key); log(key, "dropped: Claude Code or its window wasn't found"); continue; }
        q.phase = "going";
        const BOX = "box not clear";
        paneLocks.with(key, "restart", async () => {
          if (!(await CA.boxClear(d, pane))) throw new Error(BOX);
          let rc = false;
          try { rc = !!JSON.parse(await fs.promises.readFile(path.join(SESSIONS_DIR, `${s.pid}.json`), "utf8")).bridgeSessionId; } catch { rc = false; }
          const name = rosterSessionName(key);
          await CA.restartOne({ key, pane, cwd: s.cwd, name, fresh: true, ...(await launchProfileOf(key)) }, claude, d,
            require("../lib/restartagent").extra({ rc: require("../lib/settingsmenu").rcFlag(rcWantOf(key), rc), name }));
        }, (what) => new Error(`busy (${what})`)).then(async () => {
          log(key, `restarted fresh (was ${q.sessionId})`);
          const np = noteOf(key);
          let text = null, mt = 0;
          try { [text, mt] = await Promise.all([fs.promises.readFile(np, "utf8"), fs.promises.stat(np).then((st) => st.mtimeMs)]); } catch { text = null; }
          if (!FR.wakeWanted(text, mt, q.at, SC.noteIdle, q.turnSince)) { queue.delete(key); log(key, "not woken (no handoff note written since the request, or it says CURRENT TASK: none)"); return; }
          Object.assign(q, { phase: "waking", wakeBy: Date.now() + FR.WAKE_WAIT_MS, oldPid: s.pid });
        }, (e) => {
          const why = String((e && e.message) || e);
          if (why === BOX || /^busy \(/.test(why)) { q.phase = "wait"; const v2 = FR.step(q, { now: Date.now(), running: true, idle: true, boxClear: false, sessionId: q.sessionId });
            if (v2.startsWith("drop:")) { queue.delete(key); log(key, `dropped: ${v2.slice(5)}`); } return; }
          queue.delete(key); log(key, `failed: ${require("../lib/restartagent").failWords(e)}`);
        });
      }
    } };
  }
  // Restart at next idle (SPEC "Self-check" › Restart; lib/updatequeue.js): the self-check's Restart writes one marker per
  // older agent; each tick restarts a marked agent once it is idle with an empty box (restartOne, its current session,
  // under the pane's lock), never waking it unless it touched its .wake file. Background work → left as is, logged.
  if (!devSnapshot.snapshotMode()) {
    const UQ = require("../lib/updatequeue"), CA = require("./claudeact"), RA = require("../lib/restartagent");
    const DIR = path.join(crHome(os.homedir()), UQ.DIR);
    const LOG = path.join(crHome(os.homedir()), "update-restart.log");
    const log = (key, line) => fs.promises.appendFile(LOG, `${new Date().toISOString()} ${key} ${line}\n`, { mode: 0o600 }).catch(() => {});
    const rm = (name) => fs.promises.unlink(path.join(DIR, name)).catch(() => {});
    const phase = new Map(); // pane → { going } | { waking, key, oldPid, wakeBy }
    const idleFrom = new Map(); // pane → when the tick first saw its agent idle (UQ.QUIET_MS); a turn starts it over
    const bgHold = new Map(); // pane → when to try again after /exit saw background work (UQ.BG_RETRY_MS); never dropped for it
    const laneFrom = new Map(); // pane → when its agent's turn ended (background tasks aside): the pause ask's quiet clock
    const asking = new Set(); // panes whose pause ask is being typed
    const askTries = new Map(); // pane → pause asks typed (UQ.ASK_TRIES)
    const askedAt = (pane) => { try { return Number(fs.readFileSync(path.join(DIR, UQ.files(pane).pause), "utf8")) || 0; } catch { return 0; } };
    const paneOfKey = (key) => (tmuxAgents.get(key) || {}).paneId || null;
    const depsFor = (claude) => { const pathEnv = require("../lib/onboard").agentPath({ claude, home: os.homedir(), envPath: process.env.PATH });
      return { tmux: (args) => runTmux(args, { path: pathEnv }), now: Date.now, sleep: (ms) => new Promise((res) => setTimeout(res, ms)) }; };
    const finish = (pane, key, line) => { const f = UQ.files(pane); phase.delete(pane); askTries.delete(pane); idleFrom.delete(pane); bgHold.delete(pane); laneFrom.delete(pane); log(key, line);
      Promise.all([rm(f.marker), rm(f.told), rm(f.wake), rm(f.pause)]).then(() => { if (!fs.readdirSync(DIR).some((n) => n.endsWith(".json"))) selfCheck.run("manual").catch(() => {}); }).catch(() => {}); };
    let ticking = false;
    updateQueue = {
      async add(lanes, version) {
        const p = UQ.plan(lanes, version, require("../lib/selfcheck").compareVersions, Date.now());
        await fs.promises.mkdir(DIR, { recursive: true, mode: 0o700 });
        for (const { pane, marker } of p.queue) { await fs.promises.writeFile(path.join(DIR, UQ.files(pane).marker), JSON.stringify(marker), { mode: 0o600 }); log(marker.key, `queued for ${version}`); }
        setImmediate(() => updateQueue.tick());
        return { queued: p.queue.length, failed: p.failed };
      },
      tick() {
        if (ticking) return;
        ticking = true;
        try {
          let names = [];
          try { names = fs.readdirSync(DIR); } catch { names = []; }
          // The wakes in flight: the resumed chat idle with an empty box (a new pid), then one line under the lock.
          for (const [pane, w] of phase) {
            if (!w.waking || w.busy) continue;
            const s = sessionInfo.get(w.key) || {};
            if (Date.now() > w.wakeBy) { finish(pane, w.key, "restarted; not woken (the resumed chat never showed idle with an empty box)"); continue; }
            if (!s.pid || s.pid === w.oldPid || !laneIdleNow(w.key) || paneOfKey(w.key) !== pane) continue;
            w.busy = true;
            const d = depsFor(require("./claudebin").findClaude());
            paneLocks.with(w.key, "wake", async () => {
              if (!(await CA.boxClear(d, pane))) throw new Error("box");
              for (const args of typeKeys(pane, w.rearm ? UQ.REARM_LINE : UQ.WAKE_LINE)) await d.tmux(args);
              await d.tmux(["send-keys", "-t", pane, "Enter"]);
            }, (what) => new Error(`busy (${what})`)).then(() => finish(pane, w.key, "woken"), () => { w.busy = false; });
          }
          for (const name of names) {
            const m = /^(\d+)\.(json|wake|told|pause)$/.exec(name);
            if (!m) continue;
            const pane = `%${m[1]}`;
            if (m[2] !== "json") { if (!names.includes(`${m[1]}.json`) && !phase.has(pane)) rm(name); continue; } // a leftover
            if (phase.has(pane)) continue;
            let mk = null;
            try { mk = UQ.readMarker(JSON.parse(fs.readFileSync(path.join(DIR, name), "utf8"))); } catch { mk = null; }
            if (!mk) { rm(name); continue; }
            const key = mk.key, s = sessionInfo.get(key) || {};
            // Field report 2026-12-20: E idle with a background task was queued, hit "Background work is running" at /exit,
            // was left as is and DROPPED, so the card came back after every Restart tap. Background work = not idle yet:
            // it stays queued (the card passes, "restart as each goes idle") until its tasks end.
            const t = transcripts[key], bg = bgCount(t ? t.bg : null, (records[key] || {}).lastStop, s.startedAt || 0);
            // His design 2026-12-21: background work holding it → ask the agent once to pause its tasks (UQ.PAUSE_LINE);
            // its READY TO RESTART reply makes it idle, and the restart stops whatever is left and wakes it to re-arm.
            let asked = askedAt(pane);
            // The ask never showed in its chat (field report 2026-12-22): typed again, at most UQ.ASK_TRIES times in all.
            if (asked > 0 && !asking.has(pane) && UQ.askAgain({ landed: UQ.askLanded(t ? t.items : null, asked), askedFor: Date.now() - asked, tries: askTries.get(pane) || 1 })) {
              try { fs.unlinkSync(path.join(DIR, UQ.files(pane).pause)); } catch { /* gone already */ }
              if (!askTries.has(pane)) askTries.set(pane, 1);
              log(key, "its pause ask never showed in its chat; asking again");
              asked = 0;
            }
            const clearing = !!require("../lib/clearlock").waitingClear(path.join(crHome(), "selfclear"), pane); // its own clear waits: not idle yet, nothing typed
            const laneIdle = laneIdleNow(key) && !clearing, known = isRunning(key) && paneOfKey(key) === pane && !!s.pid;
            const ready = asked > 0 && laneIdle && UQ.readyAfter(t ? t.items : null, asked);
            const idle = laneIdle && (!(bg > 0) || ready);
            if (!idle) idleFrom.delete(pane); else if (!idleFrom.has(pane)) idleFrom.set(pane, Date.now());
            if (!laneIdle) laneFrom.delete(pane); else if (!laneFrom.has(pane)) laneFrom.set(pane, Date.now());
            if (!asking.has(pane) && UQ.askPause(mk, { known, pid: s.pid, laneIdle, laneIdleFor: laneIdle ? Date.now() - laneFrom.get(pane) : 0, bg, held: bgHold.has(pane), asked: asked > 0 })) {
              asking.add(pane);
              const d = depsFor(require("./claudebin").findClaude()), f = UQ.files(pane), at = Date.now();
              paneLocks.with(key, "update-pause", async () => {
                if (!(await CA.boxClear(d, pane))) throw new Error("box");
                for (const args of typeKeys(pane, UQ.PAUSE_LINE)) await d.tmux(args);
                await d.tmux(["send-keys", "-t", pane, "Enter"]);
              }, (what) => new Error(`busy (${what})`)).then(async () => {
                await fs.promises.writeFile(path.join(DIR, f.pause), String(at), { mode: 0o600 });
                await fs.promises.writeFile(path.join(DIR, f.wake), "", { mode: 0o600 });
                askTries.set(pane, (askTries.get(pane) || 0) + 1);
                log(key, "asked to pause its background tasks; restarts on READY TO RESTART");
              }, () => {}).finally(() => asking.delete(pane));
              continue;
            }
            const v = UQ.step(mk, { alive: require("../lib/selfclear").pidAlive(mk.pid), known, pid: s.pid, idle, idleFor: idle ? Date.now() - idleFrom.get(pane) : 0, holdUntil: ready ? 0 : bgHold.get(pane) || 0, now: Date.now() });
            if (v === "done") { finish(pane, key, "its process already changed; nothing done"); continue; }
            if (v.startsWith("drop:")) { finish(pane, key, `dropped: ${v.slice(5)}`); continue; }
            if (v !== "go") continue;
            const claude = require("./claudebin").findClaude();
            if (!claude) { finish(pane, key, "dropped: Claude Code isn't found"); continue; }
            const d = depsFor(claude), BOX = "box not clear";
            phase.set(pane, { going: true });
            paneLocks.with(key, "restart", async () => {
              if (!(await CA.boxClear(d, pane))) throw new Error(BOX);
              let rc = false;
              try { rc = !!JSON.parse(await fs.promises.readFile(path.join(SESSIONS_DIR, `${s.pid}.json`), "utf8")).bridgeSessionId; } catch { rc = false; }
              const rname = rosterSessionName(key);
              await CA.restartOne({ key, pane, sessionId: s.sessionId, cwd: s.cwd, name: rname, stopTasks: ready, ...(await launchProfileOf(key)) }, claude, d, RA.extra({ rc: require("../lib/settingsmenu").rcFlag(rcWantOf(key), rc), name: rname }));
            }, (what) => new Error(`busy (${what})`)).then(() => {
              const wake = fs.existsSync(path.join(DIR, UQ.files(pane).wake));
              if (!wake) { finish(pane, key, `restarted (was ${mk.pid})`); return; }
              log(key, `restarted (was ${mk.pid}); waking`);
              phase.set(pane, { waking: true, key, oldPid: mk.pid, wakeBy: Date.now() + UQ.WAKE_WAIT_MS, rearm: asked > 0 });
            }, (e) => {
              const why = String((e && e.message) || e);
              if (why === BOX || /^busy \(/.test(why)) { phase.delete(pane); return; } // text in its box or the pane in use: next tick
              if (why === "background work running") { // still queued: tried again in 5 min, logged once per hold
                phase.delete(pane); idleFrom.delete(pane);
                if (!bgHold.has(pane)) log(key, `still queued: background work running; tries again every ${UQ.retryMs(askedAt(pane) > 0) / 60000} min`);
                bgHold.set(pane, Date.now() + UQ.retryMs(askedAt(pane) > 0)); return;
              }
              finish(pane, key, `failed: ${RA.failWords(e)}`);
            });
          }
        } finally { ticking = false; }
      },
    };
  }
  const mcpDrive = new McpDrive({ run: runTmux, session: SESSION, locks: paneLocks, status: (key) => laneStatus(key), watch: connectorsWatch });
  actionsApi = registerActions({
    composer, cardAnswered, permit, fileId: (p) => chatFiles.idFor(p), dictate,
    answerer,
    fromApp: (e) => fromAppWindow(e, win),
    commandsOf: (key) => { try { return commandReader.list((sessionInfo.get(key) || {}).cwd || null); } catch { return null; } },
    dialogChanged: () => { dialogPoll.request(); },
    changed: () => schedulePush(),
    clearNeeds: (key) => clearNeedsNow(key, "read"),
    stopped: (key) => { const r = applyStopped(records[key]); if (r !== records[key]) { records[key] = r; store.set("agents", records); schedulePush(); } },
    validKey, records, isRunning, transcripts, store, chatItems, nameOf: (key) => agentName(key),
    setLiveMode: (key, mode) => { liveModes[key] = mode; schedulePush(); },
    requestModel, setModelPin, modelStop: modelStopOf,
    // A Compact or Clear asked over the link (actions.js ringFromLink): the same facts this Mac's own ring reads from its row.
    ring: (key, word) => {
      const a = AGENTS.find((x) => x.key === key);
      if (!a) return null;
      const ta = tmuxAgents.get(key) || {}, ck = clearKind((sessionInfo.get(key) || {}).cwd, { selfClearOn: CONFIG.selfClear().on && !!ta.paneId, listed: !!scProjectOf(key) });
      const RN = require("../lib/ringnotes");
      const note = word === "clear" ? RN.clearNote({ path: ck === "cr" ? crNoteOf(key) : null, letter: a.letter, name: a.name, key }) : RN.compactNote(CONFIG.compactPrep());
      const fl = flushWatch ? flushWatch.view() : null;
      return { note, canClear: !!devSnapshot.snapshotMode() || !!ck, dialog: !!dialogs[key], flushing: !!fl && fl.phase === "running" };
    },
    clearLane: async (key) => {
      const r = await clearLane({ pane: (tmuxAgents.get(key) || {}).paneId, cwd: (sessionInfo.get(key) || {}).cwd }, { selfClearOn: CONFIG.selfClear().on, listed: !!scProjectOf(key) });
      return { ...r, note: clearNote(agentName(key), r) };
    },
    // The row menu's "Restart agent" (SPEC "Restart agent"): an idle agent with an empty box /exits and resumes its CURRENT
    // session (sessionInfo: its session file, never its process's command line) under the pane's typing lock, with its
    // launch profile, Remote Control kept when linked. A refusal comes back as the chat's quiet line.
    restartAgent: devSnapshot.snapshotMode() ? null : async (key) => {
      const RA = require("../lib/restartagent"), CA = require("./claudeact"), claude = require("./claudebin").findClaude();
      const s = sessionInfo.get(key) || {}, pane = (tmuxAgents.get(key) || {}).paneId, row = AGENTS.find((x) => x.key === key);
      const facts = { running: isRunning(key), remote: !!(row && row.remote), claude, pane, sessionId: s.sessionId, idle: laneIdleNow(key) };
      const no = (why) => ({ restarted: false, note: RA.note(agentName(key), { why }) });
      const pre = RA.refusal({ ...facts, boxClear: true });
      if (pre) return no(pre);
      const pathEnv = require("../lib/onboard").agentPath({ claude, home: os.homedir(), envPath: process.env.PATH });
      const d = { tmux: (args) => runTmux(args, { path: pathEnv }), now: Date.now, sleep: (ms) => new Promise((res) => setTimeout(res, ms)) };
      const BOX = "box not clear";
      try {
        await paneLocks.with(key, "restart", async () => {
          if (!(await CA.boxClear(d, pane))) throw new Error(BOX);
          let rc = false;
          try { rc = !!JSON.parse(await fs.promises.readFile(path.join(SESSIONS_DIR, `${s.pid}.json`), "utf8")).bridgeSessionId; } catch { rc = false; }
          const name = rosterSessionName(key);
          await CA.restartOne({ key, pane, sessionId: s.sessionId, cwd: s.cwd, name, ...(await launchProfileOf(key)) }, claude, d, RA.extra({ rc: require("../lib/settingsmenu").rcFlag(rcWantOf(key), rc), name }));
        }, (what) => new Error(`busy (${what})`));
      } catch (e) { return no(String((e && e.message) || e) === BOX ? RA.refusal({ ...facts, boxClear: false }) : RA.failWords(e)); }
      return { restarted: true, note: "" };
    },
    // Connectors' Reconnect (mcpdrive.js): /mcp by keys under the same pane lock; the log proves it (connectorsWatch).
    reconnectTools: devSnapshot.snapshotMode() ? null : (key, only) => mcpDrive.reconnect(key, only),
  });

  // Run and Copy: commands the user approved run in session crrun on the app's own tmux server (-L crrun); records from earlier launches are read back.
  // Cleanup (finished windows after 15 min unattached, old files) runs now and every minute; it never starts tmux (run-actions.js startRuns).
  // The Run click's one-time token (handrun.js): a project's runner redeems it on ~/.control-room/hand-run.sock. Never in the dev snapshot.
  const handRun = devSnapshot.snapshotMode() ? null : require("./handrun").createHandRun();
  if (handRun) { try { const hr = handRun.serve(); hr.server.on("error", (e) => console.error("hand-run:", e.message)); app.on("will-quit", () => { hr.close(); }); } catch (e) { console.error("hand-run:", e.message); } }
  const runs = startRuns({
    run: runTmux, handRun, fromApp: (e) => fromAppWindow(e, win), validKey, tmuxBin, clipboard, session: SESSION,
    cwdOf: (key) => (sessionInfo.get(key) || {}).cwd || null,
    paneOf: (key) => (tmuxAgents.get(key) || {}).paneId || null, // a run acts as in the lane's pane (runner.js WRAPPER)
    sessionOf: (key) => (sessionInfo.get(key) || {}).sessionId || null, // and as that lane's session: its held browser lets it in
    envOf: (key) => require("./account-io").laneEnv((tmuxAgents.get(key) || {}).paneId), // and with its launch markers (runner.js laneMarks)
    marks: CONFIG.launchMarks(), dbWords: CONFIG.dbWriteWords, // which of them: config launchMarks
    nameOf: agentName,
    phoneAuth: () => (phone && phone.auth) || null, // a phone run's Face ID check (the door is made below)
    // The lane hears how a run went once it ends and the lane is free (runnotes.js): the composer's own send, which
    // refuses a dialog or any text in its box. Never in the dev snapshot.
    note: devSnapshot.snapshotMode() ? null : { store,
      who: CONFIG.userName(),
      send: (key, text, button) => composer.sendText(key, text, { note: true, ...(button ? { button } : {}) }).catch((e) => ({ ok: false, error: String(e && e.message || e) })),
      lane: (key) => (validKey(key) && isRunning(key) && records[key] ? { status: records[key].status, since: records[key].since } : null) },
  });
  // A thread agent's proposals (proposals.js): the user's Confirm runs on the same runner as Run; one table with Run's calls.
  runNotes = runs.notes;
  const proposalDoor = DeskAddon && DeskAddon.registerProposals({ into: runs.api, runner: runs.runner, fromApp: (e) => fromAppWindow(e, win), onChange: () => schedulePush(),
    phoneAuth: () => (phone && phone.auth) || null, ...(devSnapshot.snapshotMode() ? { dir: path.join(app.getPath("userData"), "no-proposals") } : {}) });
  const runApi = runs.api;

  updates = createUpdates({ appDir: path.join(__dirname, "..", ".."), onChange: schedulePush, relaunch: relaunchApp, busy: () => !!(actionsApi && actionsApi.broadcasting()), feed: CONFIG.updateFeed(),
    handoffFile: devSnapshot.snapshotMode() ? null : path.join(app.getPath("userData"), "update-handoff.json"), // the view across a relaunch
    comebackFile: devSnapshot.snapshotMode() ? null : path.join(crHome(os.homedir()), "update-comeback.json"), // an update a linked Mac asked for (release.js settleComeback)
    reloadWindow: () => { if (win && !win.isDestroyed()) win.webContents.reloadIgnoringCache(); },
    onRelaunching: () => { if (win && !win.isDestroyed()) win.webContents.send("cr:updating"); } }); // whoever asked: the window shows "Updating…"
  const updateApi = updates.phoneApi;
  const shotsApi = shots.phoneApi; // phone only: no IPC door
  registerUpdateIpc(ipcMain, updates, { fromApp: (e) => fromAppWindow(e, win),
    onSettled: () => { if (win && !win.isDestroyed()) win.setBackgroundColor("#00000000"); } });
  // The move's buttons in Settings › Updates: this window only, never the phone (SPEC "The move: the rows").
  ipcMain.handle("cr:move", (e, act) => (fromAppWindow(e, win) && moveDoor ? moveDoor.act(act) : { ok: false }));
  // Live settings (SPEC "Settings take effect"): a saved config.json is read again; its live keys show on the next push,
  // any other changed key raises "Settings changed" → Restart (the same relaunch as an update). Never in the dev snapshot.
  if (!devSnapshot.snapshotMode()) {
    CONFIG.watchConfig((old, next) => {
      const ch = require("../lib/configlive").configChange(old, next);
      // A roster save that only renames, re-letters, moves to or from the desk, mutes or reorders is applied in place.
      if (ch.restart.includes("roster") && updateRoster(next.roster)) {
        LETTERS.splice(0, LETTERS.length, ...AGENTS.map((a) => a.letter).filter(Boolean));
        ch.restart = ch.restart.filter((k) => k !== "roster");
        ch.live.push("roster");
      }
      if (ch.live.includes("fish")) require("../lib/aquarium").setAssign(CONFIG.fish());
      if (ch.live.includes("leanStart")) installLean(); // an agent's own block (SPEC "Lean start" › Per-agent blocks)
      if (ch.restart.length) settingsRestart += 1;
      if (ch.live.length || ch.restart.length) schedulePush();
    });
  }

  // One table of functions for both doors (phone/routes.js picks the ones the phone may call). Never in the dev snapshot.
  // The user's own mail sidebar: on the mail sidebar's page with its key, no Mac powers.
  agentSteps = !DeskAddon || devSnapshot.snapshotMode() ? null : DeskAddon.createAgentSteps(); // one reader for both views
  const mailKeys = MailMain && MailMain.createKeys();
  mailSettings = MailMain && MailMain.createSettings({ keys: mailKeys, origin: CONFIG.phoneOrigin() });
  const sidebar = MailMain && MailMain.createSidebar({ keys: mailKeys, origin: CONFIG.phoneOrigin(), inbox: inboxApi, chat: sideChat, agents: AGENTS,
    itemsOf: (key) => (transcripts[key] ? transcripts[key].items : []), steps: agentSteps,
    replies: devSnapshot.snapshotMode() ? null : MailMain.createReplies(), files: chatFiles, noteEmail: (thread) => stateApi.noteEmail(thread),
    skin: () => (store.get("settings") || {}).theme || Themes.DEFAULT, page: DeskAddon ? DeskAddon.mailPage : null,
    shots: devSnapshot.snapshotMode() || !shots.on ? null : shots, prompts: () => Broadcast.promptsFor(LEAD, CONFIG.holdSends(), CONFIG.prompts()) });
  mailSidebar = sidebar || null;
  // The link add-on: its door rides the phone server (so no phone host, no link); the same read functions the phone reaches.
  if (ADDON_ON.has("link") && !devSnapshot.snapshotMode()) link = require("../addons/link/main").createLink({ dir: app.getPath("userData"), api: stateApi, files: { own: chatFiles, deps: chatFileDeps },
    send: (key, text) => actionsApi.send(key, text), answer: (key, fp, answer) => actionsApi.answer(key, fp, answer), sessionOf: (key) => (sessionInfo.get(key) || {}).sessionId || null,
    // Agents' messages across Macs (SPEC "Agents' messages across Macs"): on unless config linkAgentMessages is false, read
    // each time (a live key), so the switch (Settings › Macs, or the menu bar on a Mac with no window) takes effect with no restart.
    // Typed through the composer itself, never actionsApi.send: that marks a send as the user's own.
    // The phone opening this Mac directly (config phoneDirect, read at start): the switch in Settings › Macs, shown only
    // with a Tailscale phone address (phone/direct.js tailnetOf).
    phoneDirect: { on: () => CONFIG.phoneDirect() !== false, setOn: (on) => CONFIG.saveKey("phoneDirect", on === true), ready: () => !!require("./phone/direct").tailnetOf(CONFIG.phoneHost()) },
    agents: { on: () => CONFIG.linkAgentSends(), setOn: (on) => CONFIG.saveKey("linkAgentMessages", on === true), roster: () => AGENTS, isRunning, statusOf: (key) => (require("../addons/link/lib-agentsend").takesMessage(laneStatus(key), records[key] && records[key].status) ? "idle" : "asking"), paneOf: (key) => (tmuxAgents.get(key) || {}).paneId || null,
      // Never typed into an agent whose part in a running flush is open (the flush add-on; off: nobody is held).
      blocked: (key) => (flushWatch ? flushWatch.holdOf(key) : ""),
      type: (key, line) => typeAgentLine(key, line) },
    // The user's tap on Update on a linked Mac (SPEC "Linked Switchboards" › Update a linked Mac): this Mac's own update, nothing named by the caller.
    update: () => updates.remote(), updateStatus: () => updates.status(), version: (updates.view() || {}).version || "",
    // Run over the link (SPEC "Run over the link"). `runs`: this Mac's own run calls, for a linked Mac's Run of a block
    // in one of this Mac's chats. `touchId`: asked on THIS Mac before its window runs anything on a linked one.
    runs: { prepare: (key, text) => runApi.peerRunPrepare(key, text), start: (token) => runApi.peerRunStart(token), cancel: (token) => runApi.runCancel(token),
      list: (key) => runApi.runs(key), output: (id) => runApi.runOutput(id), stop: (id) => runApi.runStop(id), reply: (id, text, secret) => runApi.runReply(id, text, secret === true) },
    // The message box over the link (SPEC "Sends over the link"): this Mac's own attach, mode and model calls, for a
    // linked Mac's box in one of this Mac's chats. A model pick is this Mac's own request: it restarts the agent once idle.
    box: { attach: (name, bytes) => actionsApi.attachBlob(name, bytes), setMode: (key, mode) => actionsApi.setMode(key, mode), setModel: (key, alias) => actionsApi.setModel(key, alias),
      // The ring's Compact and Clear (ruled 2026-12-16): this Mac's own, with its checks, its notes message and its wait.
      compact: (key) => actionsApi.ringFromLink(key, "compact"), clear: (key) => actionsApi.ringFromLink(key, "clear") },
    // This Mac's rows' Broadcast marks go with the snapshot a linked Mac reads (the link's lib.js bcastMarks): display only there.
    broadcasts: () => actionsApi.broadcasts(),
    // The phone's alerts from every Mac (SPEC "Each Mac sends its own alerts"): this Mac's alert pair, to a linked Mac
    // of this tailnet, only with direct mode on and a phone's alerts on here. Read at the call (phone is made below).
    alertKey: (peerHost) => {
      try {
        if (!phone || !phone.alerts || !phone.alerts.count() || !directMode || !directMode.on) return null;
        return require("./phone/direct").others(CONFIG.phoneHost(), [peerHost], directMode.tailnet).length ? phone.alerts.pair() : null;
      } catch { return null; } // asked before directMode is set: not yet
    },
    touchId: { can: () => process.platform === "darwin" && systemPreferences.canPromptTouchID(), prompt: (reason) => systemPreferences.promptTouchID(reason) },
    phoneAuth: () => (phone && phone.auth) || null,
    macName: CONFIG.macName(), host: CONFIG.phoneHost(), logFile: path.join(crHome(os.homedir()), "link.log"), onChange: () => schedulePush() });
  if (link) link.registerIpc(ipcMain, (e) => fromAppWindow(e, win), runApi); // its three reads, its send, its card answer and its Update join Run's table, as the desk add-on's proposals do
  // One phone app, every Mac directly (SPEC "One phone, every Mac directly"): on unless config phoneDirect is false,
  // with a Tailscale phone address (phone/direct.js mode); else null and the door is as it always was.
  const directMode = require("./phone/direct").mode({ flag: CONFIG.phoneDirect(), host: CONFIG.phoneHost() });
  phoneDirectWhy = directMode.why;
  if (directMode.why) console.error("phone: " + directMode.why);
  const phoneDirect = directMode.on ? { tailnet: directMode.tailnet, addonPages: () => ADDON_PAGES,
    others: () => (link ? require("./phone/direct").others(CONFIG.phoneHost(), link.peerHosts(), directMode.tailnet) : []) } : null;
  phone = createPhoneDoor({ ipc: ipcMain, fromApp: (e) => fromAppWindow(e, win), store, api: { ...stateApi, ...actionsApi, ...runApi, ...updateApi, ...shotsApi },
    off: !!devSnapshot.snapshotMode(), dir: app.getPath("userData"), build: () => updates.pageNow(), mailDoor: sidebar && MailMain.door(sidebar), linkDoor: link && link.door, files: allFiles, shots: shots.on ? shots : null, host: CONFIG.phoneHost(), user: CONFIG.userName(), macName: CONFIG.macName(), direct: phoneDirect,
    homeKey: phoneDirect && link ? (h) => link.alertKeyFrom(h) : null, pages: CONFIG.phonePages() });
  // The dev snapshot's phone harness (snapshot-browser.js) serves the real phone page over these same functions.
  if (devSnapshot.snapshotMode()) global.__crSnapshotApi = { ...stateApi, ...actionsApi, ...runApi };
  // The lanes watchdog's signed-out file, or the background restarter's while it is on, read every 5 s (account-io.js
  // signedOutPath/signedOutFile): a new or ended outage redraws
  // both doors; read before the alert watch starts, so an outage already on at app start never alerts again; alertwatch.js sends one lock-screen alert per outage (its alertedAt).
  const readSignedOut = () => {
    const io = require("./account-io");
    const o = devSnapshot.snapshotMode() ? null : io.signedOutFile(io.signedOutPath(restarterOn()));
    if ((o && o.alertedAt) !== (signedOutNow && signedOutNow.alertedAt)) { signedOutNow = o; schedulePush(); }
  };
  readSignedOut();
  setInterval(readSignedOut, 5000);
  // Coming up (SPEC § Background restarter › Coming up): only where the restarter is on, never in the dev snapshot.
  comingWatch = require("./comingwatch").createComingWatch({ home: os.homedir(), on: () => restarterOn() && !devSnapshot.snapshotMode(),
    rows: () => AGENTS.map((a) => ({ key: a.key, running: laneRunning(records[a.key] || initialRecord(), isRunning(a.key)), pid: (sessionInfo.get(a.key) || {}).pid || 0, name: agentName(a.key) })),
    changed: schedulePush });
  comingWatch.tick(); comingWatch.start();
  // Alerts never go from the dev snapshot (no phone door there).
  // This Mac's own notifications: never from the dev snapshot or a Mac with no window.
  if (!devSnapshot.snapshotMode() && !DEVICE_ONLY) macNotify = require("./macnotify").createMacNotify({ Notification: require("electron").Notification, open: openAlert });
  alertWatch = createAlertWatch({ notify: macNotify ? (a) => macNotify.send(a) : null, focused: () => !!win && !win.isDestroyed() && win.isFocused(), powerMonitor, push: phone.alerts, clock: waitClock, settings: () => store.get("settings"), flushView: () => (flushWatch ? flushWatch.view() : null),
    records, isRunning, muted: () => store.get("muted") || {}, nameOf: agentName, keys: AGENTS.map((a) => a.key), proposals: proposalDoor ? liveProposalIds(proposalDoor) : null,
    signedOut: () => (signedOutNow ? signedOutNow.alertedAt : ""),
    // A sign-in ending within 7 days (lib/acctview.js endsCard): one alert per account and date.
    ending: () => { try { const c = account ? require("../lib/acctview").endsCard(account.view().ends) : null; return c ? { tag: c.tag, title: c.title } : null; } catch { return null; } } });

  if (ADDON_ON.has("remote") && AGENTS.some((a) => a.remote)) { // agents on another Mac (SPEC § Remote agents)
    remote = require("../addons/remote/link").createRemote(AGENTS.filter((a) => a.remote), { store, onChange: () => schedulePush() });
    remote.start();
    app.on("will-quit", () => remote.stop());
  }
  await pollTmux(); // pane ids must be known before replaying events
  // Rotated only here, at start; lines a hook appended across the rename are still read (lib/eventlog.js).
  eventsTailer = openEventLog(EVENTS_FILE, { offset: store.get("eventsOffset") ?? 0, rotateBytes: EVENTS_ROTATE_BYTES });
  await pollEvents();
  backfillPast().catch((e) => console.error("backfill:", e && e.message));

  applyAppearance();
  started = true;
  if (!DEVICE_ONLY) createWindow();
  setInterval(() => tmuxPoll.tick(), 2000);
  // Four reads a second; a poll still running skips the next tick instead of overlapping it (lib/serial.js).
  const guarded = (fn, label) => { const s = serial(fn, (e) => console.error(label, e && e.message)); return () => s.tick(); };
  setInterval(guarded(pollEvents, "events:"), 250);
  const pollT = guarded(pollTranscripts, "transcripts:");   // one guard for the first pass and the ticks: two passes at once misnumber history
  setInterval(pollT, 250);
  setInterval(guarded(pollStatus, "status:"), 1000);
  setInterval(() => dialogPoll.tick(), 300);
  // Wrap up ends in a clear (actions.js wrapClears): a signed-off Wrap up reply starts its lane's clear.
  if (!devSnapshot.snapshotMode()) setInterval(() => { try { actionsApi && actionsApi.wrapClears(); } catch (e) { console.error("wrap-clear:", e && e.message); } }, 2000);
  // The Clear button's wait, kept here so no page has to stay awake for it (actions.js clearHoldTick).
  if (!devSnapshot.snapshotMode()) setInterval(() => { try { actionsApi && actionsApi.clearHoldTick(); } catch (e) { console.error("clear-hold:", e && e.message); } }, 1000);
  // Checked every 5 s; it reads at most once a minute and only while someone can see a chip, or at once when the window gains focus.
  if (mailWatch) { mailWatch.poll(); setInterval(() => mailWatch.poll(), 5000); }
  if (outside) { outside.poll(); setInterval(() => outside.poll(), 5000); }
  weatherWatch.poll();
  setInterval(() => weatherWatch.poll(), 60000);   // reads every 15 min; each minute only checks a reading has not gone stale
  // Read at most every 30 s (connectors.js).
  setInterval(() => connectorsWatch.poll().catch((e) => console.error("connectors:", e.message)), 5000);
  pollT();
  if (DEVICE_ONLY || (store.get("settings") || {}).phoneServer !== false) phone.start(); // device-only: the link's door rides this server, and no Settings could turn it back on
  if (link) link.start();
  // The socket hooks/cr-send.mjs and cr-agents.mjs talk to (addons/link/agentsend.js). Served whether agents' messages
  // are on or off, so a command is told "off on this Mac" by the app itself; a send is refused while they are off.
  if (link) {
    try {
      const as = link.serveAgentSends({ procs: () => exec("/bin/ps", ["-A", "-o", "pid=,ppid=,tty=,comm="]),
        owners: () => new Map([...sockMap, ...[...tmuxAgents].map(([key, a]) => [Number(a.panePid), key]).filter(([pid]) => pid > 1)]) });
      if (as) app.on("will-quit", () => as.close());
    } catch (e) { console.error("link: agents' message socket:", e && e.message); }
  }
  // The phone door's pairing, as the no-window Mac's two doors take it (the pairing panel, the Terminal command): each
  // closes only the code it opened. null: this Mac has no phone door.
  // phonePages: open() also carries the QR as an image (phone/pages.js), and the panel is drawn taller for it.
  const phonePairing = () => (phone && phone.auth ? { open: () => { const p = phone.auth.openPairing(); return p.qr ? { ...p, qrImage: require("./phone/pages").qrImage(p.qr) } : p; },
    holds: phone.auth.pairingHolds, close: phone.auth.closePairing, ids: () => phone.auth.phones().map((p) => p.id), direct: phone.auth.direct, pages: phone.auth.pages === true } : null);
  // Device-only: the pairing code is asked for from this Mac's own Terminal (addons/link/pairdoor.js), never an agent's shell.
  if (link && DEVICE_ONLY) {
    try {
      const pd = link.servePairing({ phone: phonePairing(), procs: () => exec("/bin/ps", ["-A", "-o", "pid=,ppid=,tty=,comm="]),
        agentPids: () => new Set([...sockMap.keys(), ...[...tmuxAgents.values()].map((a) => Number(a.panePid)).filter(Boolean)]) });
      app.on("will-quit", () => pd.close());
    } catch (e) { console.error("link: pairing socket:", e && e.message); }
  }
  // Device-only: the menu bar icon is the one thing on screen (SPEC "Menu bar icon"; menubar.js, the rows' words in
  // lib/menubar.js). Its pairing panel is a small window of its own (addons/link/pairpanel.js), made only on that click
  // and gone when closed, so nothing draws while the menu is shut.
  if (link && DEVICE_ONLY) {
    const { Tray, Menu, nativeImage, dialog, nativeTheme } = require("electron");
    const pairPanel = require("../addons/link/pairpanel").createPairPanel({ BrowserWindow, ipcMain, app, nativeTheme, link, phone: phonePairing(),
      me: () => ({ name: CONFIG.macName(), host: CONFIG.phoneHost() }) });
    const say = (a) => { if (!a) return; app.focus({ steal: true }); dialog.showMessageBox({ type: "none", message: a.message, detail: a.detail || "", buttons: ["OK"] }).catch(() => {}); };
    const failed = (r) => { if (r && r.ok === false) say({ message: "Couldn't update Switchboard", detail: r.error || "" }); };
    let checking = false, asking = false;
    const phonesNow = () => (phone && phone.auth ? phone.auth.phones() : null);
    // Paired Devices › a device › Unlink… / Remove…: the user's yes in a native dialog, one at a time, then the removal.
    const confirmThen = (q, go) => {
      if (asking) return;
      asking = true;
      app.focus({ steal: true });
      dialog.showMessageBox({ type: "none", message: q.message, detail: q.detail, buttons: q.buttons, defaultId: 0, cancelId: 1 }).then((r) => {
        asking = false;
        if (r && r.response === 0) go();
      }, () => { asking = false; });
    };
    const MBW = require("../lib/menubar");
    const unlinkMac = (name) => confirmThen(MBW.unlinkConfirm(name), () => {
      Promise.resolve(link.unlink(name)).then((r) => r, () => null).then((r) => { if (!r || r.ok !== true) say({ message: `Couldn't unlink ${name}`, detail: (r && r.error) || "" }); schedulePush(); });
    });
    const removePhone = (row) => confirmThen(MBW.forgetPhoneConfirm(row.device), () => {
      if (!phone || !phone.auth || !phone.auth.forget(row.cred)) say({ message: "Couldn't remove that phone", detail: "It is no longer paired with this Mac." });
      bar.refresh({ phones: phonesNow() });
    });
    // "Set Up the Full App…": the user's yes in a dialog, then config deviceOnly off (a backup first, read back) and the
    // same relaunch as Restart. The new start has a window, and with no keeper named it opens on first-open.
    const setUpFullApp = () => {
      if (asking) return;
      asking = true;
      const MB = require("../lib/menubar"), q = MB.FULL_APP_CONFIRM;
      app.focus({ steal: true });
      dialog.showMessageBox({ type: "none", message: q.message, detail: q.detail, buttons: q.buttons, defaultId: 0, cancelId: 1 }).then((r) => {
        asking = false;
        if (!r || r.response !== 0) return;
        const w = MB.saveFullApp({ files: require("./account-io").files, configFile: CONFIG.FILE, now: Date.now });
        if (!w.ok) return say({ message: "Couldn't set up the full app", detail: w.error || "" });
        store.set("firstOpenMode", "full"); // this click answers first-open's question: the next start opens on the keeper's rows
        failed(updates.restart());
      }, () => { asking = false; });
    };
    const bar = require("./menubar").createMenuBar({ Tray, Menu, nativeImage, iconFile: path.join(__dirname, "..", "icons", "menubar", "menubarTemplate.png"), dark: menuBarDark, watch: barShade.watch,
      title: MBW.waitingTitle, // how many agents wait on the user, beside the icon (nothing at zero)
      onClick: (id, row) => {
        // An agent's row: Terminal on its tmux window, or the one already showing it brought forward (run-actions laneOpen).
        if (id === "agent") Promise.resolve(runs.api.laneOpen(row.key)).then((r) => { if (!r || r.ok !== true) say({ message: `Couldn't open ${row.label}`, detail: (r && r.error) || "" }); });
        else if (id === "pair") pairPanel.show("mac");
        else if (id === "pairPhone") pairPanel.show("phone");
        else if (id === "unlink") unlinkMac(row.name);
        else if (id === "forgetPhone") removePhone(row);
        // The user's click on the agents' messages checkbox (this Mac has no Settings). macOS has already flipped the
        // row; a save that failed draws it back and says so. A good save shows on the config watch's push.
        else if (id === "sends") { const r = link.setAgentSends(row.checked !== true, "from the menu bar"); if (!r || r.ok !== true) { bar.refresh(null, true); say({ message: "Couldn't change that", detail: (r && r.error) || "" }); } }
        else if (id === "move" && moveDoor) moveDoor.act(row.act).then((r) => { if (r && r.error) say({ message: row.act === "back" ? "Couldn't go back" : "The move stopped", detail: r.error }); });
        else if (id === "restart") updates.restart();
        else if (id === "quit") app.quit();
        else if (id === "full") setUpFullApp();
        else if (id === "update" && row.act === "apply") failed(updates.apply());
        else if (id === "update" && row.act === "fetch") failed(updates.fetch());
        else if (id === "update" && row.act === "check" && !checking) {
          checking = true; bar.refresh({ checking });
          updates.checkNow().then((r) => r, (e) => ({ ok: false, error: String((e && e.message) || e).slice(0, 160) }))
            .then((r) => { checking = false; bar.refresh({ checking, update: updates.view() }); say(require("../lib/menubar").checkAnswer(r, (updates.view() || {}).version)); });
        }
      } });
    const s = snapshot();
    if (bar.start({ agents: s.agents, ...menuAgents(), link: s.link, update: s.update, move: s.move, phones: phonesNow() })) menuBar = bar;
    if (phone && phone.auth) phone.auth.onPhones(() => bar.refresh({ phones: phonesNow() })); // a phone paired or removed: the list follows
    app.on("will-quit", () => { pairPanel.close(); bar.stop(); });
    // Set up from the first-open page ("This Mac only runs agents"): its last step is the code, shown once.
    if (store.get("pairOnStart")) { store.set("pairOnStart", null); pairPanel.show(); }
  }
  // A Mac with a window: while closing the window keeps Switchboard running (setting whenClosed, unset = it does), the
  // same glyph sits in the menu bar with the waiting count beside it: a status line, Open Switchboard, Quit (SPEC
  // "Menu bar icon" › "A Mac with a window"). Drawn by macOS; nothing of ours draws while the window is closed.
  if (!DEVICE_ONLY && !devSnapshot.snapshotMode()) {
    const { Tray, Menu, nativeImage } = require("electron");
    const MB = require("../lib/menubar");
    const bar = require("./menubar").createMenuBar({ Tray, Menu, nativeImage, iconFile: path.join(__dirname, "..", "icons", "menubar", "menubarTemplate.png"), dark: menuBarDark, watch: barShade.watch,
      model: MB.fullMenuModel, title: MB.waitingTitle,
      onClick: (id) => { if (id === "open") reveal(win, createWindow); else if (id === "quit") app.quit(); } });
    closedBar = { sync() {
      if (require("../lib/settingsmenu").closePick(store.get("settings")) === "menubar") { if (bar.start({ agents: snapshot().agents })) menuBar = bar; }
      else { bar.stop(); if (menuBar === bar) menuBar = null; }
    } };
    closedBar.sync();
    app.on("will-quit", () => bar.stop());
  }
  if (!devSnapshot.snapshotMode()) { selfCheck.start(); signalCheck.start(); } // launch checks wait 30 / 45 s; never during startup
  // The bar's shade can move with the Space (its own wallpaper) or the Mac's appearance: ask again a moment after
  // either (barshade.js nudge; nothing is asked while no coloured picture is up).
  try {
    const again = () => setTimeout(() => barShade.nudge(), 1500);
    systemPreferences.subscribeWorkspaceNotification("NSWorkspaceActiveSpaceDidChangeNotification", again);
    systemPreferences.subscribeNotification("AppleInterfaceThemeChangedNotification", again);
  } catch (e) { console.error("bar shade:", e && e.message); }
  if (!devSnapshot.snapshotMode()) updates.start();
  if (inbox) inbox.start();
  if (robots) robots.start(); // read only, so the dev snapshot reads the real list too
  // The live view: never in the dev snapshot (a scan deletes dead-pid entries; the snapshot fakes its own).
  if (ADDON_ON.has("linkrouter")) { // the link router add-on (src/addons/linkrouter): off = every link opens plainly
    const LR = require("../addons/linkrouter/router");
    const rules = require("../addons/linkrouter/linkroute").parseLinkRules(CONFIG.config().linkRules);
    laptop = require("../addons/linkrouter/laptop").createLaptop({ store, rules });
    if (!devSnapshot.snapshotMode()) { linkRouter = LR.createLinkRouter({ store, laptop, log: (m) => console.log(m) }); linkRouter.start(); }
  }
  // The user's Take control / Done tells the lane in its chat (a note once its box is back, a few tries a second apart), so a
  // lane between commands knows whether the agent may drive. Never in the dev snapshot.
  const loginName = (login) => require("../lib/activity").shortLogin(login, CONFIG.loginNamesNow());
  const onHand = devSnapshot.snapshotMode() ? null : ({ chat, login }, what) => {
    const name = loginName(login);
    const who = CONFIG.userName() || "The user";
    const text = what === "took" ? `${who} took control of the ${name} browser — wait until they are done.`
      : `${who} is done with the ${name} browser.`;
    let tries = 0;
    const go = () => composer.sendText(chat, text, { note: true, button: Button.of(what === "took" ? "tookBrowser" : "doneBrowser") })
      .then((r) => { if (r && r.ok === false && ++tries < 20) setTimeout(go, 1000); })
      .catch(() => { if (++tries < 20) setTimeout(go, 1000); });
    go();
  };
  // Off without config browsersDir: no live view, no Unlisted Chrome (snapshot and state-api treat null as none).
  if (CONFIG.browsersDir()) {
    // The visible-window note (lib/visiblenote.js): one labelled line per browser entry, at its agent's turn end. Never in
    // the dev snapshot. State in the store, so a relaunch never repeats a note.
    const onVisible = devSnapshot.snapshotMode() ? undefined : ({ live, headed }) => {
      const r = VisibleNote.step(store.get("visibleNotes") || {}, { live, headed, now: Date.now(), user: CONFIG.userName(),
        statusOf: (key) => (validKey(key) && isRunning(key) ? laneStatus(key) : null) });
      store.set("visibleNotes", r.state);
      for (const n of r.send) {
        composer.sendText(n.chat, n.text, { idleOnly: true, button: Button.of("visibleWindow") })
          .catch(() => { store.set("visibleNotes", VisibleNote.unsent(store.get("visibleNotes") || {}, n.id)); });
      }
    };
    browsers = createBrowsers({ dir: CONFIG.browsersDir(), keys: AGENTS.map((a) => a.key), nameOf: loginName, robotPrefix: CONFIG.robots().prefix, onChange: schedulePush, onHand: onHand || undefined, onVisible });
    if (!devSnapshot.snapshotMode()) browsers.start();
  }

  // The Claude account switch. The dev snapshot reads which email is where and never a keychain item.
  const accountIo = require("./account-io");
  account = createAccountSwitch({ home: accountIo.HOME, parkedDirs: accountIo.PARKED_DIRS, files: accountIo.files,
    keychain: require("./keychain").createKeychain(), authStatus: accountIo.authStatus, loginWorks: accountIo.loginWorks, startLogin: accountIo.startLogin, newParkedDir: accountIo.newParkedDir, rememberParked: accountIo.rememberParked, sessions: accountIo.sessions, words: CONFIG.groupNames,
    statusReadings: accountIo.statusReadings, // the account screen's backfill (an account with no kept reading)
    alive: accountIo.alive, rcOff: (key) => restarterOn() && rcWantOf(key) === false, watchdog: () => accountIo.watchdog(restarterOn()), watchdogLine: accountIo.watchdogLine, kickWatchdog: () => (restarterOn() ? kickRestarter() : nudgeWatchdog()),
    // lanes, idleOf, broadcast, itemsOf, quietMsOf, bgOf, laneNow: main's live state (account-lanes.js).
    ...accountLaneDeps({ agents: AGENTS, nameOf: agentName, sessionOf: (key) => sessionInfo.get(key), isRunning, projectsDir: PROJECTS_DIR,
      records, transcripts, capture: (key) => runTmux(["capture-pane", "-p", "-e", "-t", `=${SESSION}:=${key}`]),
      statusOf: (key) => laneStatus(key), broadcast: actionsApi.broadcast, store, lanePause, liveOf }),
    scheduleLines: accountIo.scheduleLines, // live session-only schedules at the swap (lib/schedules.js)
    usage: () => usage, phoneAuth: () => (phone && phone.auth) || null, store, onChange: schedulePush,
    flushView: () => (flushWatch ? flushWatch.view() : null), // "Switch when the flush ends"
    limit: () => planLimit, // switching at the limit (lib/account.js limitLane)
    signedOut: () => signedOutNow, // the lanes watchdog's signed-out file: the rail card any time
    off: !!devSnapshot.snapshotMode() });
  account.start();

  // The Start card (agentstart.js): the user's click starts an offline agent in its roster folder.
  if (!devSnapshot.snapshotMode()) {
    agentStart = require("./agentstart").createAgentStart({ rcOf: (k) => k !== CONFIG.keeper() && rcWantOf(k) === true, roster: AGENTS, keeper: CONFIG.keeper(), home: os.homedir(),
      appDir: path.join(__dirname, "..", ".."), session: SESSION, tmux: runTmux, isRunning,
      findClaude: () => require("./claudebin").findClaude(), envPath: process.env.PATH, launchOf: (k) => launchProfileOf(k),
      isDir: (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } },
      // The row's own last chat, only while its transcript is still in that folder (records: kept across app starts).
      lastSession: (k, cwd) => { const id = records[k] && records[k].sessionId; try { return /^[0-9a-f-]{36}$/i.test(String(id || "")) && fs.statSync(path.join(os.homedir(), ".claude", "projects", projectDirName(cwd), `${id}.jsonl`)).isFile() ? id : null; } catch { return null; } },
      hasHistory: (cwd) => { try { return fs.readdirSync(path.join(os.homedir(), ".claude", "projects", projectDirName(cwd))).some((f) => f.endsWith(".jsonl")); } catch { return false; } },
      onChange: schedulePush, now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) });
  }

  // Shared dev servers (SPEC "Dev servers"): the rail's Start/Stop/Open and, every 60 s, use read from our log and the
  // 30-minute idle stop. The lane command (src/bin/devserver.js) starts them the same way.
  if (!devSnapshot.snapshotMode() && CONFIG.devServers().length) {
    const DS = require("../lib/devservers");
    devServers = DS.createDevServers(DS.nodeDeps({ servers: CONFIG.devServers(), home: os.homedir(), launchMarks: CONFIG.launchMarks(), selfCmd: "Switchboard dev server stop" }));
    let ticking = false;
    setInterval(() => {
      if (ticking) return;
      ticking = true;
      devServers.tick().then((changed) => { if (changed) schedulePush(); }, () => {}).finally(() => { ticking = false; schedulePush(); });
    }, 60000);
  }

  // The first-open page (SPEC "First open"): only while the config names no keeper; each step runs on the user's click.
  if (!devSnapshot.snapshotMode() && !DEVICE_ONLY && require("../lib/onboard").needsOnboarding(CONFIG.config())) {
    onboard = require("./onboard").createOnboard({ home: os.homedir(), appDir: path.join(__dirname, "..", ".."), execPath: process.execPath,
      configFile: CONFIG.FILE, tmuxBin: tmuxFound || null, intel: process.arch === "x64", session: SESSION,
      findClaude: () => require("./claudebin").findClaude(), install: () => require("./claudebin").install(), envPath: process.env.PATH,
      launchOf: (k) => launchProfileOf(k),
      signedIn: accountIo.signedIn, startLogin: accountIo.startLogin, files: accountIo.files,
      run: (bin, args, opts = {}) => new Promise((resolve, reject) => execFile(bin, args, { timeout: opts.timeout || 5000, maxBuffer: 8 << 20, env: opts.path ? { ...process.env, PATH: opts.path } : undefined },
        (err, stdout, stderr) => (err ? reject(Object.assign(err, { stdout, stderr })) : resolve(stdout)))),
      exists: fs.existsSync, mkdir: (p) => fs.mkdirSync(p, { recursive: true, mode: 0o700 }),
      hookWired: (s) => require("../lib/selfcheck").hookWiringCheck(s).result === "pass",
      relaunch: () => relaunchApp(), onChange: schedulePush, now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      readDir: (p) => fs.promises.readdir(p), openSettings: (u) => { shell.openExternal(u).catch(() => {}); }, saveFolders,
      // The page's first question: its answer is kept, and "This Mac only runs agents" ends by opening the pairing
      // panel once at the next start (the no-window wiring above reads pairOnStart).
      savedMode: store.get("firstOpenMode"), saveMode: (m) => store.set("firstOpenMode", m || null), pairOnStart: () => store.set("pairOnStart", Date.now()) });
    onboard.refresh().catch(() => {});
  }

  app.on("activate", () => { if (!DEVICE_ONLY) reveal(win, createWindow); }); // a Dock click always ends with the window on screen (reveal.js)
});

// The Update pill's relaunch (updates.js apply: the user's click, or the user's tap on the phone; relaunch.js): save what is in memory,
// free the phone's port (its sign-ins stay: the session table is on disk), then start again with an 8 s kill backstop.
const relaunchApp = createRelaunch({ app, spawn,
  // Only after an update a linked Mac asked for (updates.js comeback: the kept old app and its note are both there).
  // That request came in through the link door, which rides the phone server: its port answering is the new app's sign of life.
  comeback: () => { const c = updates && updates.comeback(); return c ? { ...c, port: require("./phone/server").PORT, hidden: DEVICE_ONLY } : null; },
  save: () => saveToLeave() });
// What a relaunch and the move's hand-over both do before this process ends.
function saveToLeave() { leaving = true; if (chat) chat.flush(); if (store) store.flush(); fed.flush(); notes.flush(); if (link) link.stop(); if (phone) phone.close(); }

app.on("before-quit", () => { leaving = true; shots.stop(); if (chat) chat.flush(); if (store) store.flush(); fed.flush(); notes.flush(); });
// The last window closed. Device-only: its one window is the pairing panel, and closing that never quits. A Mac with
// a window: Switchboard stays in the menu bar while its icon is up (setting whenClosed; the page's process is gone,
// the phone, links and agents are untouched), and says so once; else it quits, as it always did. ⌘Q is a real quit:
// Electron never sends this event for one.
app.on("window-all-closed", () => {
  if (store) store.flush();
  if (DEVICE_ONLY || leaving) return;
  if (!menuBar || !menuBar.up()) { app.quit(); return; }
  if (store.get("closeNoticeAt")) return;
  store.set("closeNoticeAt", Date.now());
  const { dialog } = require("electron"), n = require("../lib/menubar").CLOSE_NOTICE;
  dialog.showMessageBox({ type: "none", message: n.message, detail: n.detail, buttons: ["OK"] }).catch(() => {});
});
