"use strict";
// The first-open page (SPEC "First open"), the Mac window only: drawn on the empty stage while the snapshot's
// `onboard` says show. Six rows (seven where the background restarter is offered: optional, after the folders), each done on the user's click (main/onboard.js runs them): install Claude Code,
// sign in, tmux (a line only), let Control Room see the agents, let the agents open the folders (optional: Start
// does not wait for it), start the keeper (its folder-trust question answered
// here). Renderer scripts share one global scope: every name here starts with `ob`.

let obView = null;     // the snapshot's onboard view, or null
let obErr = "";        // the last refused click, until the next click

function obTake(s) {
  const prev = JSON.stringify(obView);
  obView = s && s.onboard && s.onboard.show ? s.onboard : null;
  if (JSON.stringify(obView) !== prev && typeof panes !== "undefined" && !panes.length && typeof renderStage === "function") renderStage();
}
const obShown = () => !!obView;
let obKeptCode = "";   // a half-typed sign-in code, put back after a redraw
let obRestarterSkip = false; // the user said Not now to the background restarter (this page only; Settings still offers it)

const obBusyWords = { installing: "Installing Claude Code…", "signin-start": "Starting the sign-in…", "signin-check": "Checking the code…",
  hooks: "Changing ~/.claude/settings.json…", folders: "Waiting for macOS — click Allow on each ask…", starting: "Starting your keeper…", trusting: "Answering Claude…", saving: "Saving and restarting…" };

function obRow(done, title, body) {
  return `<li class="ob-row${done ? " ob-done" : ""}"><span class="ob-mark" aria-hidden="true">${done ? "✓" : ""}</span>` +
    `<div class="ob-main"><div class="ob-title">${esc(title)}</div>${body || ""}</div></li>`;
}
const obBtn = (attr, label, off) => `<button type="button" class="btn primary" ${attr}${off ? " disabled" : ""}>${esc(label)}</button>`;

function obHtml() {
  const v = obView;
  if (!v) return "";
  const p = v.phase, idle = p === "idle", claude = !!v.claude, signed = v.signedIn === true;
  const busy = obBusyWords[p] ? `<div class="ob-busy">${esc(obBusyWords[p])}</div>` : "";
  const out = v.installOut ? `<pre class="ob-out">${esc(v.installOut)}</pre>` : "";

  // Found but not updating itself (an npm copy, updates off): the same installer switches it; the old copy stays.
  const current = claude && v.selfUpdating !== false;
  const switchWords = v.updateWhy === "off" ? "Claude Code's updates are turned off, so it falls behind and agents stop with \u201ctoo old\u201d."
    : "This copy of Claude Code doesn't update itself, so it falls behind and agents stop with \u201ctoo old\u201d.";
  const install = current ? "" : `<div class="ob-sub">${claude ? esc(switchWords) + " " : ""}Anthropic's own installer, in the background.</div>` +
    (p === "installing" ? busy : `<div class="ob-acts">${obBtn("data-ob-install", claude ? "Switch to the self-updating version" : "Install", !idle)}</div>`) + out;

  let signin = "";
  if (claude && !signed) {
    if (p === "signin-open" && v.url) signin = `<ol class="ob-steps"><li><a class="btn primary" href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">Open the sign-in page</a></li>` +
      `<li>Sign in, then copy the code the last page shows.</li>` +
      `<li><span class="ob-code-row"><input class="ob-code" data-ob-code type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste the code here" aria-label="The code from the sign-in page">` +
      `${obBtn("data-ob-code-go", "Finish")}</span></li></ol><div class="ob-acts"><button type="button" class="btn" data-ob-cancel>Cancel</button></div>`;
    else if (p === "signin-start" || p === "signin-check") signin = busy + `<div class="ob-acts"><button type="button" class="btn" data-ob-cancel>Cancel</button></div>`;
    else signin = `<div class="ob-acts">${obBtn("data-ob-signin", "Sign in", !idle || !claude)}</div>`;
  }

  const tmux = v.tmux ? "" : `<div class="ob-sub">${v.tmuxBroken ? "tmux is here but won't run. Control Room needs macOS 27 or newer." : v.intel ? "Install Homebrew, then tmux." : "tmux isn't on this Mac."}</div>`;

  const hooks = v.hooksWired ? "" : `<div class="ob-sub">Adds Control Room's hooks to ~/.claude/settings.json, with a backup beside it.</div>` +
    (p === "hooks" ? busy : `<div class="ob-acts">${obBtn("data-ob-hooks", "Allow", !idle)}</div>`);

  const f = v.folders || {}, fNames = { desktop: "Desktop", documents: "Documents", downloads: "Downloads" };
  const fKeys = Object.keys(fNames), fDone = fKeys.every((k) => f[k] === true);
  const fNo = fKeys.filter((k) => f[k] === false).map((k) => fNames[k]);
  let folders = "";
  if (p === "folders") folders = busy;
  else if (fNo.length) folders = `<div class="ob-sub">macOS said no to ${esc(fNo.join(", "))}. In System Settings, under Files and Folders, turn on each one for Control Room, then check again.</div>` +
    `<div class="ob-acts">${obBtn("data-ob-folder-settings", "Open System Settings", !idle)}<button type="button" class="btn" data-ob-folders${idle ? "" : " disabled"}>Check again</button></div>`;
  else if (!fDone) folders = `<div class="ob-sub">Your agents work in your folders. macOS asks once for each of Desktop, Documents and Downloads — click Allow each time.</div>` +
    `<div class="ob-acts">${obBtn("data-ob-folders", "Allow", !idle)}</div>`;

  // The background restarter (SPEC "Background restarter"): optional, offered only where no lanes watchdog restarts
  // (snapshot restarterOffer); the same setting as Settings › Quit and restart. Start does not wait for it.
  const rOffer = typeof restarterOffer !== "undefined" && restarterOffer, rOn = rOffer && settings.restarter === true;
  const rErr = typeof restarterError !== "undefined" ? restarterError : "";
  const restarter = !rOffer || rOn ? "" : obRestarterSkip
    ? `<div class="ob-sub">Not now. You can turn it on later in Settings, under Quit and restart.</div>`
    : `<div class="ob-sub">After your Mac restarts, a power cut or an account switch, your agents start again and pick up where they left off.</div>` +
      (rErr ? `<div class="ob-sub">${esc(rErr)}</div>` : "") +
      `<div class="ob-acts">${obBtn("data-ob-restarter", "Turn on", !idle)}<button type="button" class="btn" data-ob-restarter-skip${idle ? "" : " disabled"}>Not now</button></div>`;

  let keeper = "";
  if (p === "trust") keeper = `<div class="ob-sub">Claude asks if it may work in <b>${esc(v.trust)}</b>.</div><div class="ob-acts">${obBtn("data-ob-trust", "Yes")}</div>`;
  else if (p === "starting" || p === "trusting" || p === "saving") keeper = busy;
  else keeper = `<div class="ob-acts">${obBtn("data-ob-start", "Start", !idle || !claude || !signed || !v.tmux || !v.hooksWired)}</div>`;

  const err = obErr || v.error;
  // Opened from its disk image or straight from Downloads: everything set up from there would point at a copy that goes away.
  if (v.misplaced) return `<div class="ob"><div class="ob-card"><h1 class="ob-h">Set up Control Room</h1>` +
    `<p class="ob-lede">Drag Control Room to Applications, then open it from there.</p></div></div>`;
  return `<div class="ob"><div class="ob-card"><h1 class="ob-h">Set up Control Room</h1>` +
    `<p class="ob-lede">A few steps, each on your click. Then Control Room restarts with your keeper.</p><ol class="ob-list">` +
    obRow(current, "Claude Code installed and keeping itself up to date", install) +
    obRow(signed, "Signed in to Claude Code", signin) +
    obRow(!!v.tmux, "tmux", tmux) +
    obRow(!!v.hooksWired, "Let Control Room see your agents", hooks) +
    obRow(fDone, "Let your agents open your folders", folders) +
    (rOffer ? obRow(rOn, "Bring agents back on their own", restarter) : "") +
    obRow(p === "done", "Start your keeper", keeper) +
    `</ol>${err ? `<div class="ob-err">${esc(err)}</div>` : ""}</div></div>`;
}

// The stage's page. A redraw keeps a half-typed code.
function obStageHtml() {
  const box = document.querySelector("#stage [data-ob-code]");
  obKeptCode = box ? box.value : "";
  return obHtml();
}
function obAfterDraw() {
  const box = document.querySelector("#stage [data-ob-code]");
  if (box && obKeptCode) box.value = obKeptCode;
}

async function obCall(fn, ...args) {
  obErr = "";
  const r = await fn(...args).catch((e) => ({ ok: false, error: String((e && e.message) || e) }));
  if (!r || !r.ok) { obErr = (r && r.error) || "That didn't work."; if (!panes.length) renderStage(); }
}

document.addEventListener("click", (e) => {
  const b = e.target.closest?.("#stage .ob button");
  if (!b || b.disabled) return;
  e.stopPropagation();
  if (b.matches("[data-ob-install]")) obCall(window.cr.onboardInstall);
  else if (b.matches("[data-ob-signin]")) obCall(window.cr.onboardSignIn);
  else if (b.matches("[data-ob-cancel]")) obCall(window.cr.onboardSignInCancel);
  else if (b.matches("[data-ob-hooks]")) obCall(window.cr.onboardHooks);
  else if (b.matches("[data-ob-folders]")) obCall(window.cr.onboardFolders);
  else if (b.matches("[data-ob-folder-settings]")) obCall(window.cr.onboardFolderSettings);
  else if (b.matches("[data-ob-start]")) obCall(window.cr.onboardStart);
  else if (b.matches("[data-ob-trust]")) obCall(window.cr.onboardTrust);
  else if (b.matches("[data-ob-restarter]")) { settings.restarter = true; restarterError = ""; window.cr.setSetting("restarter", true); renderStage(); }
  else if (b.matches("[data-ob-restarter-skip]")) { obRestarterSkip = true; renderStage(); }
  else if (b.matches("[data-ob-code-go]")) {
    const box = document.querySelector("#stage [data-ob-code]"), code = box ? box.value.trim() : "";
    if (!code) { if (box) box.focus(); return; }
    obKeptCode = ""; obCall(window.cr.onboardSignInCode, code);
  }
}, true);
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.matches?.("#stage [data-ob-code]")) { e.preventDefault(); document.querySelector("#stage [data-ob-code-go]")?.click(); }
});
