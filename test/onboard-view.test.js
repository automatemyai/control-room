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
    "onboardFolders", "onboardFolderSettings", "onboardStart", "onboardTrust"].map((n) => [n, door(n)]));
  const ctx = { esc, panes: [1], renderStage() {}, window: { cr }, JSON,
    document: { querySelector: () => null, addEventListener: (n, f) => { (handlers[n] = handlers[n] || []).push(f); } } };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  const html = (v) => { ctx.obTake({ onboard: v ? { show: true, ...v } : null }); return ctx.obHtml(); };
  const click = (attr) => handlers.click.forEach((f) => f({ stopPropagation() {}, target: { closest: () => ({ disabled: false, matches: (s) => s === `[${attr}]` }) } }));
  return { ctx, html, click, calls };
}
const BASE = { phase: "idle", claude: false, signedIn: false, tmux: "/opt/homebrew/bin/tmux", intel: false, hooksWired: false };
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

test("tmux that won't run names macOS 27; opened from the disk image, only the Applications line shows", () => {
  const { html } = make();
  assert.ok(html({ ...BASE, tmux: null, tmuxBroken: true }).includes("needs macOS 27 or newer"));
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
  assert.ok(has(h, "data-ob-folders") && h.includes("Desktop, Documents and Downloads"));
  assert.ok(html({ ...BASE, phase: "folders" }).includes("Waiting for macOS"));
  const no = html({ ...BASE, folders: { desktop: false, documents: true, downloads: false } });
  assert.ok(no.includes("macOS said no to Desktop, Downloads.") && has(no, "data-ob-folder-settings") && has(no, "data-ob-folders"));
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
  assert.ok(h.includes("doesn&#39;t update itself") || h.includes("doesn't update itself"));
  assert.ok(h.includes("Claude Code installed and keeping itself up to date"));
  assert.ok(!/ob-row ob-done[^]*?keeping itself up to date/.test(h.split("Signed in")[0]));
  assert.ok(html({ ...BASE, claude: "/x", selfUpdating: false, updateWhy: "off" }).includes("updates are turned off"));
  click("data-ob-install");
  assert.equal(calls[0][0], "onboardInstall");
  const ok = html({ ...BASE, claude: "/x", selfUpdating: true });
  assert.ok(!ok.includes("data-ob-install"));
});
