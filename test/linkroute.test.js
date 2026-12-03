"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const R = require("../src/addons/linkrouter/linkroute");
const L = require("../src/addons/linkrouter/laptoplib");

// Sample rules (the user's own come from config linkRules).
const RULES = R.parseLinkRules([
  { host: "books.example.com", space: "Work" },
  { host: "other.example.com", space: "Second Co" },
  { host: "Example.org", space: "Work" },
  { host: "hosting.example", space: "side.project" },
  { host: "n8n.cloud", space: "side.project" },
]);

test("parseLinkRules: good rows kept (host lowercased), bad rows dropped", () => {
  assert.deepEqual(RULES.map((r) => r.host), ["books.example.com", "other.example.com", "example.org", "hosting.example", "n8n.cloud"]);
  for (const bad of [{ host: "x", space: "A" }, { host: "a..b", space: "A" }, { host: "https://a.com", space: "A" }, { host: "a.com/x", space: "A" },
    { host: "a.com", space: "" }, { host: "a.com", space: "it's" }, { host: "a.com", space: "$(x)" }, { host: "a.com", space: "x".repeat(61) },
    { host: "a.com" }, { space: "A" }, null, "a.com", 3]) assert.deepEqual(R.parseLinkRules([bad]), [], JSON.stringify(bad));
  for (const none of [undefined, null, {}, "x"]) assert.deepEqual(R.parseLinkRules(none), []);
});

test("spaceFor: each host opens in its own profile; no rules → none", () => {
  assert.equal(R.spaceFor("https://books.example.com/reports", RULES), "Work");
  assert.equal(R.spaceFor("https://other.example.com/x", RULES), "Second Co");
  assert.equal(R.spaceFor("https://app.example.org/jobs", RULES), "Work", "a subdomain of a rule");
  assert.equal(R.spaceFor("https://evil-books.example.com/", RULES), null, "not a subdomain");
  assert.equal(R.spaceFor("https://books.example.com.evil.com/", RULES), null);
  assert.equal(R.spaceFor("https://example.com/", RULES), null);
  assert.equal(R.spaceFor("https://hosting.example/team/web", RULES), "side.project");
  assert.equal(R.spaceFor("https://someone.app.n8n.cloud/workflow/1", RULES), "side.project");
  assert.equal(R.spaceFor("file:///etc/passwd", RULES), null);
  assert.equal(R.spaceFor("https://books.example.com/"), null, "no rules given");
});

test("laptop: remote command, host and setup line", () => {
  assert.equal(L.remoteCommand("https://books.example.com/a b", RULES), "https://books.example.com/a%20b Work");
  assert.equal(L.remoteCommand("https://example.com/", RULES), "https://example.com/");
  assert.equal(L.remoteCommand("javascript:alert(1)", RULES), null);
  assert.equal(L.laptopHost("Janes-MacBook-Air.local"), "Janes-MacBook-Air.local");
  assert.equal(L.laptopHost("me@laptop.local"), "me@laptop.local");
  assert.equal(L.laptopHost("-oProxyCommand=x"), null);
  assert.equal(L.laptopHost("a b"), null);
  assert.equal(L.setupLine("ssh-ed25519 AAAA'x control-room-open-link"), null, "no quote can reach the line");
  const line = L.setupLine("ssh-ed25519 AAAAC3Nz control-room-open-link");
  assert.match(line, /restrict,command="\/bin\/zsh \$HOME\/\.control-room\/open-link\.zsh" ssh-ed25519 AAAAC3Nz control-room-open-link/);
  assert.ok(line.includes(Buffer.from(L.LAPTOP_SCRIPT).toString("base64")));
});

test("the laptop's script opens only a web link, in its space when it has one", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crlt-")), log = path.join(dir, "log");
  fs.writeFileSync(path.join(dir, "osascript"), `#!/bin/zsh\nprint -r -- "osascript \${@[-2]} | \${@[-1]}" >> ${log}\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "open"), `#!/bin/zsh\nprint -r -- "open $*" >> ${log}\n`, { mode: 0o755 });
  const script = path.join(dir, "s.zsh");
  fs.writeFileSync(script, L.LAPTOP_SCRIPT.replaceAll("/usr/bin/", dir + "/"));
  const run = (cmd) => { try { execFileSync("/bin/zsh", [script], { env: { SSH_ORIGINAL_COMMAND: cmd }, stdio: "pipe" }); return 0; } catch (e) { return e.status; } };
  const last = () => fs.readFileSync(log, "utf8").trim().split("\n").pop();
  assert.equal(run("https://acme.ledgerly.example/x Second Profile"), 0);
  assert.equal(last(), "osascript https://acme.ledgerly.example/x | Second Profile");
  assert.equal(run("https://example.com/"), 0);
  assert.equal(last(), "open https://example.com/");
  assert.equal(run("https://example.com/ $(touch pwned); x"), 0, "an odd space name opens the plain way");
  assert.equal(last(), "open https://example.com/");
  assert.equal(fs.existsSync(path.join(dir, "pwned")), false);
  // Dia's profile (-l JavaScript); Dia failing (no such profile, no Dia) → the plain way. Never Arc.
  fs.writeFileSync(path.join(dir, "osascript"), `#!/bin/zsh\nprint -r -- "dia failed $1" >> ${log}; exit 1\n`, { mode: 0o755 });
  assert.equal(run("https://vercel.com/x automatemy.ai"), 0);
  assert.deepEqual(fs.readFileSync(log, "utf8").trim().split("\n").slice(-2), ["dia failed -l", "open https://vercel.com/x"]);
  assert.equal(/\bArc\b/.test(L.LAPTOP_SCRIPT), false);
  assert.ok(R.DIA_SCRIPT.every((l) => !l.includes("'")), "no single quote: the laptop script wraps each line in '…'");
  assert.equal(run("rm -rf ~"), 2, "not a web link: nothing runs");
  assert.equal(run("/Applications/Calculator.app"), 2);
  fs.rmSync(dir, { recursive: true, force: true });
});
