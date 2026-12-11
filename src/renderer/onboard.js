"use strict";
// The first-open page (SPEC "First open"), the Mac window only: drawn on the empty stage while the snapshot's
// `onboard` says show. Six rows (seven where the background restarter is offered: optional, after the folders), each done on the user's click (main/onboard.js runs them): install Claude Code,
// sign in, tmux (a line only), let Control Room see the agents, let the agents open the folders (optional: Start
// does not wait for it), start the keeper (its folder-trust question answered
// here). Renderer scripts share one global scope: every name here starts with `ob`.
// Before the rows, one question (SPEC "First open" › The question): "I work at this Mac" → the rows; "This Mac only
// runs agents" → a short form and one Set Up click, then Control Room starts again with no window (no keeper).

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

// What the user typed or ticked in the "only runs agents" form; null or missing = what the Mac itself answered.
let obDev = { name: null, ticks: {}, keys: {}, restarter: null };
const obDevTick = (r) => (r.id in obDev.ticks ? obDev.ticks[r.id] : !!r.on);
const obDevKey = (r) => (r.id in obDev.keys ? obDev.keys[r.id] : r.key || "");
const obDevForm = (dv) => ({ name: obDev.name === null ? dv.name || "" : obDev.name, restarter: obDev.restarter === null ? !!dv.restarter : obDev.restarter,
  picks: (dv.rows || []).filter(obDevTick).map((r) => ({ id: r.id, key: r.rename ? obDevKey(r).trim() : r.key })) });
const obBack = (idle) => `<button type="button" class="ob-back" data-ob-back${idle ? "" : " disabled"}>Back</button>`;

function obAskHtml(err) {
  const choice = (mode, title, sub) => `<button type="button" class="ob-choice" data-ob-choose="${mode}"><span class="ob-choice-t">${esc(title)}</span><span class="ob-choice-s">${esc(sub)}</span></button>`;
  return `<div class="ob"><div class="ob-card"><h1 class="ob-h">Set up Control Room</h1><p class="ob-lede">How do you use this Mac?</p>` +
    `<div class="ob-choices">${choice("full", "I work at this Mac", "The full app, with a window.")}` +
    `${choice("device", "This Mac only runs agents", "No window. Its agents show on your other Mac.")}</div>` +
    `${err ? `<div class="ob-err">${esc(err)}</div>` : ""}</div></div>`;
}

function obDeviceHtml(v) {
  const p = v.phase, idle = p === "idle", dv = v.device, err = obErr || v.error;
  const wrap = (body, back = true) => `<div class="ob"><div class="ob-card"><div class="ob-head"><h1 class="ob-h">Set up this Mac to run agents</h1>${back ? obBack(idle) : ""}</div>${body}</div></div>`;
  if (p === "done") return wrap(`<div class="ob-busy">Restarting with no window…</div>`, false);
  if (!dv) return wrap(`<div class="ob-busy">Checking this Mac…</div>`);
  if (dv.problem) return wrap(`<p class="ob-lede">${esc(dv.problem)}</p>` + (p === "dev-check" ? `<div class="ob-busy">Checking this Mac…</div>` : `<div class="ob-acts">${obBtn("data-ob-dev-check", "Check Again", !idle)}</div>`));
  const f = obDevForm(dv), rows = dv.rows || [], off = idle ? "" : " disabled";
  const sessions = (dv.sessions || []).length > 1 ? `<div class="ob-field"><span class="ob-label">tmux session</span><div class="ob-seg">` +
    dv.sessions.map((n) => `<button type="button" class="btn${n === dv.session ? " on" : ""}" data-ob-dev-session="${esc(n)}" aria-pressed="${n === dv.session}"${off}>${esc(n)}</button>`).join("") + `</div></div>` : "";
  const odd = (dv.odd || []).map((n) => `<div class="ob-sub">Agents in the tmux session "${esc(n)}" can't be shown: its name needs letters, digits, spaces, _ and - only.</div>`).join("");
  const agent = (r) => `<li><label class="ob-agent"><input type="checkbox" data-ob-dev-pick="${esc(r.id)}"${obDevTick(r) ? " checked" : ""}${off}>` +
    `<span class="ob-agent-main">${r.rename ? `<input class="ob-input" type="text" data-ob-dev-key="${esc(r.id)}" value="${esc(obDevKey(r))}" maxlength="32" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Window name" aria-label="Window name for the agent in ${esc(r.dir)}"${off}>` : esc(r.key)}</span>` +
    `<span class="ob-agent-dir" title="${esc(r.dir)}">${esc(r.dir)}</span></label></li>`;
  const agents = `<div class="ob-field"><span class="ob-label">Agents to show</span>` +
    (rows.length ? `<ul class="ob-agents">${rows.map(agent).join("")}</ul>` : `<div class="ob-sub">No agents are running on this Mac yet.</div>`) +
    (rows.some((r) => r.rename) ? `<div class="ob-sub">A window tmux names by itself gets a name that stays. The agent keeps running.</div>` : "") + odd + `</div>`;
  const renames = rows.filter((r) => r.rename && obDevTick(r)).length;
  const will = [
    dv.serve ? `Turn on this Mac's private address, ${dv.host}, for your own Tailscale devices` : "",
    dv.hooks ? "Add Control Room's hooks to ~/.claude/settings.json (backed up)" : "",
    renames ? `Name ${renames === 1 ? "1 agent window" : `${renames} agent windows`} in tmux` : "",
    "Save this Mac's settings (backed up) and restart with no window",
    "Show the code that links your other Mac"].filter(Boolean);
  return wrap(`<div class="ob-form">` +
    `<label class="ob-field"><span class="ob-label">Name</span><input class="ob-input" type="text" data-ob-dev-name value="${esc(f.name)}" maxlength="40" autocomplete="off" spellcheck="false" placeholder="Studio Mac"${off}></label>` +
    sessions + agents +
    `<button type="button" class="ob-sw" role="switch" aria-checked="${f.restarter ? "true" : "false"}" data-ob-dev-restarter${off}><span>Bring agents back on their own</span><span class="sm-sw" aria-hidden="true"></span></button>` +
    `<div class="ob-field"><span class="ob-label">Set Up will</span><ul class="ob-changes">${will.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></div>` +
    (p === "dev-setup" ? `<div class="ob-busy">Setting up this Mac…</div>` : p === "dev-check" ? `<div class="ob-busy">Checking this Mac…</div>` : `<div class="ob-acts">${obBtn("data-ob-dev-setup", "Set Up", !idle)}</div>`) +
    `</div>${err ? `<div class="ob-err">${esc(err)}</div>` : ""}`);
}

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
  const switchWords = v.updateWhy === "off" ? "Updates are off."
    : "This copy doesn't self-update.";
  const install = current ? "" : `<div class="ob-sub">${claude ? esc(switchWords) : ""}</div>` +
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

  const tmux = v.tmux ? "" : `<div class="ob-sub">${v.tmuxBroken ? "tmux is here but won't run. Control Room needs macOS 26 or newer." : v.intel ? "Install Homebrew, then tmux." : "tmux isn't on this Mac."}</div>`;

  const hooks = v.hooksWired ? "" : `<div class="ob-sub">Adds hooks to ~/.claude/settings.json (backed up).</div>` +
    (p === "hooks" ? busy : `<div class="ob-acts">${obBtn("data-ob-hooks", "Allow", !idle)}</div>`);

  const f = v.folders || {}, fNames = { desktop: "Desktop", documents: "Documents", downloads: "Downloads" };
  const fKeys = Object.keys(fNames), fDone = fKeys.every((k) => f[k] === true);
  const fNo = fKeys.filter((k) => f[k] === false).map((k) => fNames[k]);
  let folders = "";
  if (p === "folders") folders = busy;
  else if (fNo.length) folders = `<div class="ob-sub">macOS blocked ${esc(fNo.join(", "))}. Turn them on in System Settings › Files and Folders.</div>` +
    `<div class="ob-acts">${obBtn("data-ob-folder-settings", "Open System Settings", !idle)}<button type="button" class="btn" data-ob-folders${idle ? "" : " disabled"}>Check again</button></div>`;
  else if (!fDone) folders = `<div class="ob-sub">macOS asks once per folder: click Allow.</div>` +
    `<div class="ob-acts">${obBtn("data-ob-folders", "Allow", !idle)}</div>`;

  // The background restarter (SPEC "Background restarter"): optional, offered only where no lanes watchdog restarts
  // (snapshot restarterOffer); the same setting as Settings › Quit and restart. Start does not wait for it.
  const rOffer = typeof restarterOffer !== "undefined" && restarterOffer, rOn = rOffer && settings.restarter === true;
  const rErr = typeof restarterError !== "undefined" ? restarterError : "";
  const restarter = !rOffer || rOn ? "" : obRestarterSkip
    ? `<div class="ob-sub">Later: Settings › Quit and restart.</div>`
    : `<div class="ob-sub">Restart agents after a reboot or account switch.</div>` +
      (rErr ? `<div class="ob-sub">${esc(rErr)}</div>` : "") +
      `<div class="ob-acts">${obBtn("data-ob-restarter", "Turn on", !idle)}<button type="button" class="btn" data-ob-restarter-skip${idle ? "" : " disabled"}>Not now</button></div>`;

  let keeper = "";
  if (p === "trust") keeper = `<div class="ob-sub">Claude asks if it may work in <b>${esc(v.trust)}</b>.</div><div class="ob-acts">${obBtn("data-ob-trust", "Yes")}</div>`;
  else if (p === "starting" || p === "trusting" || p === "saving") keeper = busy;
  else keeper = `<div class="ob-acts">${obBtn("data-ob-start", "Start", !idle || !claude || !signed || !v.tmux || !v.hooksWired)}</div>`;

  const err = obErr || v.error;
  if (!v.misplaced && !v.mode) return obAskHtml(err);
  if (!v.misplaced && v.mode === "device") return obDeviceHtml(v);
  // Opened from its disk image or straight from Downloads: everything set up from there would point at a copy that goes away.
  if (v.misplaced) return `<div class="ob"><div class="ob-card"><h1 class="ob-h">Set up Control Room</h1>` +
    `<p class="ob-lede">Drag Control Room to Applications, then open it from there.</p></div></div>`;
  return `<div class="ob"><div class="ob-card"><div class="ob-head"><h1 class="ob-h">Set up Control Room</h1>${p === "done" ? "" : obBack(idle)}</div>` +
    `<ol class="ob-list">` +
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
  else if (b.matches("[data-ob-choose]")) obCall(window.cr.onboardChoose, b.getAttribute("data-ob-choose"));
  else if (b.matches("[data-ob-back]")) { obDev = { name: null, ticks: {}, keys: {}, restarter: null }; obCall(window.cr.onboardChoose, null); }
  else if (b.matches("[data-ob-dev-check]")) obCall(window.cr.onboardDeviceCheck);
  else if (b.matches("[data-ob-dev-session]")) obCall(window.cr.onboardDeviceSession, b.getAttribute("data-ob-dev-session"));
  else if (b.matches("[data-ob-dev-restarter]")) { obDev.restarter = b.getAttribute("aria-checked") !== "true"; renderStage(); }
  else if (b.matches("[data-ob-dev-setup]")) { if (obView && obView.device) obCall(window.cr.onboardDeviceSetUp, obDevForm(obView.device)); }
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
// The form's boxes: kept as typed (a redraw draws them back); a tick redraws, since "Set Up will" counts the ticks.
document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.matches?.("#stage [data-ob-dev-name]")) obDev.name = t.value;
  else if (t.matches?.("#stage [data-ob-dev-key]")) obDev.keys[t.getAttribute("data-ob-dev-key")] = t.value;
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (!t.matches?.("#stage [data-ob-dev-pick]")) return;
  obDev.ticks[t.getAttribute("data-ob-dev-pick")] = !!t.checked;
  renderStage();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.matches?.("#stage [data-ob-code]")) { e.preventDefault(); document.querySelector("#stage [data-ob-code-go]")?.click(); }
});
