"use strict";
// The first-open page's drawing (src/renderer/onboard.js, SPEC "First open") in a sandbox: which row offers which
// button in each phase, that Start waits for the four rows above it, that text from main is escaped, and that a click
// calls the matching window.cr door.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "onboard.js"), "utf8");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function make() {
  const handlers = {}, calls = [];
  const door = (name) => async (...a) => { calls.push([name, ...a]); return { ok: true }; };
  const cr = Object.fromEntries(["onboardInstall", "onboardSignIn", "onboardSignInCode", "onboardSignInCancel", "onboardHooks",
    "onboardFolders", "onboardFolderSettings", "onboardStart", "onboardTrust", "onboardChoose", "onboardDeviceCheck", "onboardDeviceSession", "onboardDeviceSetUp"].map((n) => [n, door(n)]));
  const ctx = { esc, panes: [1], renderStage() {}, window: { cr }, JSON,
    document: { querySelector: () => null, addEventListener: (n, f) => { (handlers[n] = handlers[n] || []).push(f); } } };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  const html = (v) => { ctx.obTake({ onboard: v ? { show: true, ...v } : null }); return ctx.obHtml(); };
  // attrs: what the clicked button's other attributes answer (its own attribute answers `value`).
  const click = (attr, value = "", attrs = {}) => handlers.click.forEach((f) => f({ stopPropagation() {}, target: { closest: () => ({ disabled: false, matches: (s) => s === `[${attr}]`, getAttribute: (n) => (n === attr ? value : n in attrs ? attrs[n] : null) }) } }));
  // A typed box or a ticked checkbox of the form: `attr` is its data attribute, `id` that attribute's value.
  const box = (kind, attr, id, props) => handlers[kind].forEach((f) => f({ target: { matches: (s) => s === `#stage [${attr}]`, getAttribute: (n) => (n === attr ? id : null), ...props } }));
  return { ctx, html, click, box, calls };
}
const plain = (v) => JSON.parse(JSON.stringify(v)); // an object made inside the sandbox, as this file's own
const BASE = { mode: "full", phase: "idle", claude: false, signedIn: false, tmux: "/opt/homebrew/bin/tmux", intel: false, hooksWired: false };
const has = (h, attr, disabled) => new RegExp(`<button[^>]*${attr}${disabled ? " disabled" : ">"}`).test(h);

test("nothing drawn when the snapshot does not ask for the page", () => {
  const { html, ctx } = make();
  assert.equal(html(null), "");
  assert.equal(vm.runInContext("obShown()", ctx), false);
});

test("a fresh Mac: Install and Allow offered, Sign in hidden until Claude is there, Start disabled", () => {
  const { html } = make();
  const h = html(BASE);
  assert.ok(has(h, "data-ob-install"));
  assert.ok(!h.includes("data-ob-signin"));
  assert.ok(has(h, "data-ob-hooks"));
  assert.ok(has(h, "data-ob-start", true));
});

test("installing shows the busy words in place of the button, and every other button waits", () => {
  const { html } = make();
  const h = html({ ...BASE, phase: "installing", installOut: "<downloading>" });
  assert.ok(h.includes("Installing Claude Code…"));
  assert.ok(!h.includes("data-ob-install"));
  assert.ok(h.includes("&lt;downloading&gt;") && !h.includes("<downloading>"));
  assert.ok(has(h, "data-ob-hooks", true));
});

test("sign-in open: the link, the code box and Cancel; the url is escaped", () => {
  const { html } = make();
  const h = html({ ...BASE, claude: true, phase: "signin-open", url: "https://claude.ai/oauth?a=1&b=\"x\"" });
  assert.ok(h.includes('href="https://claude.ai/oauth?a=1&amp;b=&quot;x&quot;"'));
  assert.ok(h.includes("data-ob-code ") && h.includes("data-ob-code-go") && h.includes("data-ob-cancel"));
});

test("Intel without tmux says to install Homebrew; Apple silicon without it says it is missing", () => {
  const { html } = make();
  assert.ok(html({ ...BASE, tmux: null, intel: true }).includes("Install Homebrew, then tmux."));
  assert.ok(html({ ...BASE, tmux: null, intel: false }).includes("tmux isn't on this Mac."));
});

test("tmux that won't run names macOS 26; opened from the disk image, only the Applications line shows", () => {
  const { html } = make();
  assert.ok(html({ ...BASE, tmux: null, tmuxBroken: true }).includes("needs macOS 26 or newer"));
  const out = html({ ...BASE, misplaced: true });
  assert.ok(out.includes("Drag Control Room to Applications, then open it from there."));
  assert.ok(!out.includes("data-ob-hooks") && !out.includes("data-ob-start"));
});

test("Start enables only when Claude, sign-in, tmux and hooks are all done", () => {
  const { html } = make();
  const ready = { ...BASE, claude: true, signedIn: true, hooksWired: true };
  assert.ok(has(html(ready), "data-ob-start"));
  for (const k of ["claude", "signedIn", "hooksWired"]) assert.ok(has(html({ ...ready, [k]: false }), "data-ob-start", true), k);
  assert.ok(has(html({ ...ready, tmux: null }), "data-ob-start", true));
});

test("trust phase names the folder (escaped) and offers Yes; the error line is escaped", () => {
  const { html } = make();
  const h = html({ ...BASE, claude: true, signedIn: true, hooksWired: true, phase: "trust", trust: "/home/a/<k>", error: "no <b>" });
  assert.ok(h.includes("<b>/home/a/&lt;k&gt;</b>") && has(h, "data-ob-trust"));
  assert.ok(h.includes('<div class="ob-err">no &lt;b&gt;</div>'));
});

test("folders: Allow until asked; a no names the folder and offers Settings and Check again; all yes is a tick", () => {
  const { html } = make();
  const h = html(BASE);
  assert.ok(has(h, "data-ob-folders") && h.includes("once per folder"));
  assert.ok(html({ ...BASE, phase: "folders" }).includes("Waiting for macOS"));
  const no = html({ ...BASE, folders: { desktop: false, documents: true, downloads: false } });
  assert.ok(no.includes("macOS blocked Desktop, Downloads.") && has(no, "data-ob-folder-settings") && has(no, "data-ob-folders"));
  const yes = html({ ...BASE, folders: { desktop: true, documents: true, downloads: true } });
  assert.ok(!yes.includes("data-ob-folders") && /ob-done[^]*Let your agents open your folders/.test(yes));
});

test("Start does not wait for the folders row", () => {
  const { html } = make();
  assert.ok(has(html({ ...BASE, claude: true, signedIn: true, hooksWired: true, folders: { desktop: false } }), "data-ob-start"));
});

test("each button calls its own door", () => {
  const { click, calls } = make();
  for (const a of ["data-ob-install", "data-ob-signin", "data-ob-cancel", "data-ob-hooks", "data-ob-folders", "data-ob-folder-settings", "data-ob-start", "data-ob-trust"]) click(a);
  assert.deepEqual(calls.map((c) => c[0]), ["onboardInstall", "onboardSignIn", "onboardSignInCancel", "onboardHooks", "onboardFolders", "onboardFolderSettings", "onboardStart", "onboardTrust"]);
});

test("a copy that doesn't update itself: row 1 offers the switch (same installer door), title says up to date", () => {
  const { html, click, calls } = make();
  const h = html({ ...BASE, claude: "/opt/homebrew/bin/claude", selfUpdating: false, updateWhy: "npm" });
  assert.ok(h.includes("Switch to the self-updating version"));
  assert.ok(h.includes("doesn&#39;t self-update") || h.includes("doesn't self-update"));
  assert.ok(h.includes("Claude Code installed and keeping itself up to date"));
  assert.ok(!/ob-row ob-done[^]*?keeping itself up to date/.test(h.split("Signed in")[0]));
  assert.ok(html({ ...BASE, claude: "/x", selfUpdating: false, updateWhy: "off" }).includes("Updates are off."));
  click("data-ob-install");
  assert.equal(calls[0][0], "onboardInstall");
  const ok = html({ ...BASE, claude: "/x", selfUpdating: true });
  assert.ok(!ok.includes("data-ob-install"));
});

// ---- The question, and "This Mac only runs agents" (SPEC "First open" › The question) ----
const DEV = { problem: "", host: "mac.example.ts.net", name: "Studio Mac", session: "cc", sessions: [], odd: [], restarter: false, serve: true, hooks: true,
  rows: [{ id: "k:web", key: "web", dir: "/home/sam/web", rename: false, on: true },
    { id: "%1", key: "songs", was: "2.1.336", dir: "/home/sam/<songs>", rename: true, on: true },
    { id: "k:notes", key: "notes", dir: "/home/sam/x", rename: false, on: false }] };
const dev = (over = {}, view = {}) => ({ ...BASE, mode: "device", device: { ...DEV, ...over }, ...view });

test("no answer yet: only the question, two choices, none of the rows", () => {
  const { html, click, calls } = make();
  const h = html({ ...BASE, mode: null });
  assert.ok(h.includes("How do you use this Mac?"));
  assert.ok(h.includes('data-ob-choose="full"') && h.includes('data-ob-choose="device"'));
  assert.ok(!h.includes("data-ob-start") && !h.includes("data-ob-back") && !h.includes("data-ob-dev-setup"));
  assert.ok(html({ ...BASE, mode: null, error: "no <b>" }).includes('<div class="ob-err">no &lt;b&gt;</div>'));
  click("data-ob-choose", "device");
  assert.deepEqual(calls, [["onboardChoose", "device"]]);
});

test("from the disk image the Applications line wins over the question and over the form", () => {
  const { html } = make();
  for (const v of [{ ...BASE, mode: null, misplaced: true }, dev({}, { misplaced: true })]) {
    const h = html(v);
    assert.ok(h.includes("Drag Control Room to Applications, then open it from there."));
    assert.ok(!h.includes("data-ob-choose") && !h.includes("data-ob-dev-setup"));
  }
});

test("Back: on the rows and the form, waits while a step runs, gone once done, and asks for no answer", () => {
  const { html, click, calls } = make();
  assert.ok(has(html(BASE), "data-ob-back"));
  assert.ok(has(html({ ...BASE, phase: "installing" }), "data-ob-back", true));
  assert.ok(!html({ ...BASE, claude: true, signedIn: true, hooksWired: true, phase: "done" }).includes("data-ob-back"));
  assert.ok(has(html(dev()), "data-ob-back"));
  assert.ok(has(html(dev({}, { phase: "dev-setup" })), "data-ob-back", true));
  assert.ok(!html(dev({}, { phase: "done" })).includes("data-ob-back"));
  click("data-ob-back");
  assert.deepEqual(calls, [["onboardChoose", null]]);
});

test("only runs agents: checking, then a problem is one sentence with Check Again and no form", () => {
  const { html, click, calls } = make();
  const wait = html({ ...BASE, mode: "device", device: null });
  assert.ok(wait.includes("Checking this Mac…") && !wait.includes("data-ob-dev-setup"));
  const h = html(dev({ problem: "Tailscale is <off>." }));
  assert.ok(h.includes('<p class="ob-lede">Tailscale is &lt;off&gt;.</p>') && has(h, "data-ob-dev-check"));
  assert.ok(!h.includes("data-ob-dev-name") && !h.includes("data-ob-dev-setup") && !h.includes("data-ob-start"));
  const busy = html(dev({ problem: "Tailscale is off." }, { phase: "dev-check" }));
  assert.ok(busy.includes("Checking this Mac…") && !busy.includes("data-ob-dev-check"));
  click("data-ob-dev-check");
  assert.deepEqual(calls, [["onboardDeviceCheck"]]);
});

test("the form: the Mac's own answers drawn, text escaped, and what Set Up will change", () => {
  const { html } = make();
  const h = html(dev());
  assert.ok(/data-ob-dev-name value="Studio Mac"/.test(h));
  assert.ok(/data-ob-dev-pick="k:web" checked>/.test(h) && /data-ob-dev-pick="%1" checked>/.test(h) && /data-ob-dev-pick="k:notes">/.test(h), "ticked where an agent runs");
  assert.ok(/data-ob-dev-key="%1" value="songs"/.test(h) && !h.includes('data-ob-dev-key="k:web"'), "a name box only on a window that gets a name");
  assert.ok(h.includes("/home/sam/&lt;songs&gt;") && !h.includes("<songs>"));
  assert.ok(h.includes("A window tmux names by itself gets a name that stays."));
  assert.ok(/role="switch" aria-checked="false" data-ob-dev-restarter/.test(h));
  const will = [...h.matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1]);
  assert.deepEqual(will, ["Turn on this Mac&#39;s private address, mac.example.ts.net, for your own Tailscale devices", "Add Control Room&#39;s hooks to ~/.claude/settings.json (backed up)",
    "Name 1 agent window in tmux", "Save this Mac&#39;s settings (backed up) and restart with no window", "Show the code that links your other Mac"]);
  assert.ok(has(h, "data-ob-dev-setup"));
  assert.ok(!h.includes("data-ob-dev-session"), "one session: nothing to pick");
  const done = html(dev({ serve: false, hooks: false, rows: [] }));
  assert.deepEqual([...done.matchAll(/<li>([^<]*)<\/li>/g)].length, 2, "only what is left to change is listed");
  assert.ok(done.includes("No agents are running on this Mac yet."));
});

test("the form waits while it sets up, and says it is restarting when done", () => {
  const { html } = make();
  const h = html(dev({}, { phase: "dev-setup" }));
  assert.ok(h.includes("Setting up this Mac…") && !h.includes("data-ob-dev-setup"));
  assert.ok(/data-ob-dev-name[^>]* disabled>/.test(h) && /data-ob-dev-pick="k:web" checked disabled>/.test(h) && /data-ob-dev-restarter disabled>/.test(h));
  const d = html(dev({}, { phase: "done" }));
  assert.ok(d.includes("Restarting with no window…") && !d.includes("data-ob-dev-name"));
  assert.ok(html(dev({}, { error: "no <b>" })).includes('<div class="ob-err">no &lt;b&gt;</div>'));
});

test("agents in several tmux sessions: one is picked; a session Control Room can't watch is said", () => {
  const { html, click, calls } = make();
  const h = html(dev({ sessions: ["cc", "te<am"], odd: ["a.b"] }));
  assert.ok(/class="btn on" data-ob-dev-session="cc" aria-pressed="true"/.test(h) && /class="btn" data-ob-dev-session="te&lt;am" aria-pressed="false"/.test(h));
  assert.ok(h.includes("Agents in the tmux session \"a.b\" can't be shown"));
  click("data-ob-dev-session", "team");
  assert.deepEqual(calls, [["onboardDeviceSession", "team"]]);
});

test("Set Up sends what was typed and ticked; untouched boxes send the Mac's own answers; Back forgets it", () => {
  const { html, click, box, calls } = make();
  html(dev());
  click("data-ob-dev-setup");
  assert.deepEqual(plain(calls[0]), ["onboardDeviceSetUp", { name: "Studio Mac", restarter: false, picks: [{ id: "k:web", key: "web" }, { id: "%1", key: "songs" }] }]);
  box("input", "data-ob-dev-name", "", { value: "Church Mac" });
  box("input", "data-ob-dev-key", "%1", { value: " Songs " });
  box("change", "data-ob-dev-pick", "k:web", { checked: false });
  box("change", "data-ob-dev-pick", "k:notes", { checked: true });
  click("data-ob-dev-restarter", "", { "aria-checked": "false" });
  const h = html(dev());
  assert.ok(/data-ob-dev-name value="Church Mac"/.test(h) && /data-ob-dev-pick="k:web">/.test(h) && /aria-checked="true" data-ob-dev-restarter/.test(h), "a redraw draws them back");
  click("data-ob-dev-setup");
  assert.deepEqual(plain(calls[1]), ["onboardDeviceSetUp", { name: "Church Mac", restarter: true, picks: [{ id: "%1", key: "Songs" }, { id: "k:notes", key: "notes" }] }]);
  box("change", "data-ob-dev-pick", "%1", { checked: false });
  assert.ok(!html(dev()).includes("agent window"), "an unticked window is not named");
  click("data-ob-back");
  assert.ok(/data-ob-dev-name value="Studio Mac"/.test(html(dev())));
});
