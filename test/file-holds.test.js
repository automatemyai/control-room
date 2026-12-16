"use strict";
// Template fileHolds (hooks/templates/file-holds.mjs): one agent may not edit a file another holds. Cases ported from
// the desk Mac project's own guard self-test (move list R3, item 8). Real git in a temp repo; never the real config.
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const FILE = path.join(__dirname, "..", "hooks", "templates", "file-holds.mjs");

function setup(t) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-fh-")));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const repo = path.join(d, "repo");
  fs.mkdirSync(path.join(repo, "docs"), { recursive: true });
  const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { stdio: "ignore" });
  git("init", "-q");
  for (const p of ["a.ts", "docs/c-doc.md", "docs/shared.md"]) fs.writeFileSync(path.join(repo, p), "x\n");
  fs.writeFileSync(path.join(repo, "owners.json"), JSON.stringify({ "docs/c-doc.md": "C", "docs/shared.md": "SHARED" }));
  git("add", "-A"); git("commit", "-qm", "x");
  const reg = path.join(d, "registry.json");
  fs.writeFileSync(reg, JSON.stringify({ version: 1, agents: [
    { key: "C", pane: "%2", sessionId: "sc", running: true }, { key: "D", pane: "%3", sessionId: "sd", running: true },
    { key: "Integrator", pane: "%8", sessionId: "si", running: true }] }));
  const opts = { projects: { [repo]: { owners: "owners.json", stateDir: path.join(d, "state"), shipping: { by: "Integrator" } } }, envAgents: { TEAM_FIXER: "FIXER" } };
  const env = (pane) => ({ CR_REGISTRY_FILE: reg, TMUX_PANE: pane });
  return { d, repo, git, opts, env, reg };
}
const ev = (repo, p, event = "PreToolUse", tool = "Edit") => ({ hook_event_name: event, tool_name: tool, session_id: "x", cwd: repo, tool_input: { file_path: path.join(repo, p) } });
const denied = (o) => !!(o && o.hookSpecificOutput && o.hookSpecificOutput.permissionDecision === "deny");
const C = "%2", D = "%3", I = "%8";

test("fileHolds: an unshipped edit holds the file until a commit ships it; owners; grants; fails open", async (t) => {
  const H = await import(FILE);
  const { repo, git, opts, env } = setup(t);
  const pre = (pane, p, now) => H.decide(ev(repo, p), opts, env(pane), now);
  assert.equal(pre(D, "a.ts"), null, "clean file is free");
  H.decide(ev(repo, "a.ts", "PostToolUse"), opts, env(C));
  fs.writeFileSync(path.join(repo, "a.ts"), "y\n");
  assert.equal(pre(C, "a.ts"), null, "C edits its own held file");
  const r = pre(D, "a.ts");
  assert.ok(denied(r), "D refused on C's unshipped file");
  assert.match(r.hookSpecificOutput.permissionDecisionReason, /C has unshipped changes in it: a\.ts\..*--grant D a\.ts 30/);
  git("add", "-A"); git("commit", "-qm", "ship");
  assert.equal(pre(D, "a.ts"), null, "shipped: hold void");
  fs.writeFileSync(path.join(repo, "a.ts"), "z\n");
  assert.equal(pre(D, "a.ts"), null, "shipped hold stays void after a later edit");
  git("checkout", "-q", "a.ts");
  H.decide(ev(repo, "a.ts", "PostToolUse"), opts, env(C));
  fs.writeFileSync(path.join(repo, "a.ts"), "w\n");
  assert.ok(denied(pre(D, "a.ts")), "a fresh hold after the ship still refuses D");
  git("checkout", "-q", "a.ts");
  assert.equal(pre(D, "a.ts"), null, "the change undone: free again");
  assert.ok(denied(pre(D, "docs/c-doc.md")), "D refused on C's owned file");
  assert.equal(pre(C, "docs/c-doc.md"), null, "the owner edits it");
  assert.equal(pre(D, "docs/shared.md"), null, "an owner that is no agent holds nothing");
  assert.equal(pre("%99", "docs/c-doc.md"), null, "unknown agent fails open");
  assert.equal(H.decide({ ...ev(repo, "docs/c-doc.md"), tool_name: "Read" }, opts, env(D)), null, "Read is never checked");
  assert.equal(H.decide(ev("/tmp", "x.ts"), opts, env(D)), null, "a file outside every listed project is free");
  assert.equal(H.decide({ ...ev(repo, "docs/c-doc.md"), session_id: "sd" }, opts, { CR_REGISTRY_FILE: env(D).CR_REGISTRY_FILE }) !== null, true, "no pane: found by session id");
  assert.ok(denied(H.decide(ev(repo, "docs/c-doc.md"), opts, { ...env(C), TEAM_FIXER: "1" })), "envAgents: the Fixer is not C");

  // Lending: only the holder; the lease is for that agent and runs out.
  const out = { log: () => {}, error: () => {} };
  assert.equal(H.cli(["--grant", "D", "docs/c-doc.md", "30"], opts, env(D), repo, Date.now(), out), 1, "D cannot lend C's file");
  assert.equal(H.cli(["--grant", "D", "docs/c-doc.md", "30"], opts, env(C), repo, Date.now(), out), 0);
  assert.equal(pre(D, "docs/c-doc.md"), null, "grant lets D in");
  assert.ok(denied(pre(D, "docs/c-doc.md", Date.now() + 31 * 60000)), "expired grant refuses");
  assert.equal(H.cli(["--grant", "D", "/tmp/nowhere.ts"], opts, env(C), repo, Date.now(), out), 2, "outside a project: usage");
});

test("fileHolds: a shipping file refuses every agent but shipping.by, until the base moves or 2 h pass; --fix", async (t) => {
  const H = await import(FILE);
  const { repo, git, opts, env } = setup(t);
  const pre = (pane, p, now) => H.decide(ev(repo, p), opts, env(pane), now);
  const out = { log: () => {}, error: () => {} };
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  fs.writeFileSync(path.join(repo, "b.ts"), "flush\n");
  git("add", "b.ts"); git("commit", "-qm", "flush entry");
  const r = pre(C, "b.ts");
  assert.ok(denied(r), "shipping file refuses its own agent");
  assert.match(r.hookSpecificOutput.permissionDecisionReason, /SHIPPING.*INTEGRATOR lends it: .*--fix C b\.ts 30/);
  assert.ok(denied(pre(D, "b.ts")), "and another");
  assert.equal(pre(I, "b.ts"), null, "shipping.by edits it");
  assert.equal(pre(D, "a.ts"), null, "other files stay free");
  assert.equal(pre(D, "b.ts", Date.now() + 7300 * 1000), null, "lock ends after 2 h");
  assert.equal(H.cli(["--fix", "D", "b.ts"], opts, env(D), repo, Date.now(), out), 2, "--fix refused from an agent");
  assert.equal(H.cli(["--fix", "D", "a.ts"], opts, env(I), repo, Date.now(), out), 1, "--fix refused on a file not shipping");
  assert.equal(H.cli(["--fix", "D", "b.ts"], opts, env(I), repo, Date.now(), out), 0);
  assert.equal(pre(D, "b.ts"), null, "--fix lease lets that agent in");
  assert.ok(denied(pre(C, "b.ts")), "--fix lease is for that agent only");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  fs.writeFileSync(path.join(opts.projects[repo].stateDir, "file-grants.json"), "{}");
  assert.equal(pre(D, "b.ts"), null, "base moved: lock gone");
  delete opts.projects[repo].shipping;
  git("update-ref", "refs/remotes/origin/main", "HEAD~1");
  assert.equal(pre(D, "b.ts"), null, "no shipping option: never a shipping lock");
});

test("fileHolds: end to end through the CLI, config on, Post records and Pre refuses", (t) => {
  const { d, repo, opts, env } = setup(t);
  const cfg = path.join(d, "config.json");
  fs.writeFileSync(cfg, JSON.stringify({ hookTemplates: { fileHolds: opts } }));
  const run = (pane, input, args = []) => spawnSync(process.execPath, [FILE, ...args], { input: JSON.stringify(input), cwd: repo, env: { ...process.env, ...env(pane), CR_CONFIG_FILE: cfg }, timeout: 10000 });
  assert.equal(run(C, ev(repo, "a.ts", "PostToolUse")).stdout.toString(), "");
  fs.writeFileSync(path.join(repo, "a.ts"), "y\n");
  const r = run(D, ev(repo, "a.ts"));
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout.toString()).hookSpecificOutput.permissionDecision, "deny");
  const g = run(C, {}, ["--grant", "D", "a.ts", "5"]);
  assert.equal(g.status, 0, g.stderr.toString());
  assert.match(g.stdout.toString(), /D may edit a\.ts for 5 minutes \(lent by C\)/);
  assert.equal(run(D, ev(repo, "a.ts")).stdout.toString(), "");
});
