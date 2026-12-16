"use strict";
// The hook templates (hooks/templates/, keeper hook-templates.md): each is off unless config hookTemplates.<id> turns
// it on, fails open, and does exactly its one job. Never reads the real config or state.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const DIR = path.join(__dirname, "..", "hooks", "templates");
const load = (f) => import(path.join(DIR, f));

function sandbox(t, hookTemplates) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-ht-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cfg = path.join(dir, "config.json");
  fs.writeFileSync(cfg, typeof hookTemplates === "string" ? hookTemplates : JSON.stringify({ hookTemplates }));
  return { dir, env: { ...process.env, CR_CONFIG_FILE: cfg, CR_HOOK_STATE: path.join(dir, "state"), CR_RUN_ONE_LOCK: path.join(dir, "lock") } };
}
function run(sb, file, input) {
  const r = spawnSync(process.execPath, [path.join(DIR, file)], { input: typeof input === "string" ? input : JSON.stringify(input), env: sb.env, timeout: 10000 });
  return { status: r.status, out: r.stdout.toString(), json: r.stdout.toString().trim() ? JSON.parse(r.stdout.toString()) : null };
}
const bash = (command, cwd = "/tmp") => ({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd, session_id: "s1" });
const denied = (o) => o && o.hookSpecificOutput && o.hookSpecificOutput.permissionDecision === "deny";

test("_lib: optionsFor reads true, an object or off; segments keep quoted text whole", async () => {
  const L = await load("_lib.mjs");
  assert.deepEqual(L.optionsFor({ hookTemplates: { now: true } }, "now"), {});
  assert.deepEqual(L.optionsFor({ hookTemplates: { now: { timeZone: "UTC" } } }, "now"), { timeZone: "UTC" });
  for (const v of [false, { on: false }, [], "yes", undefined]) assert.equal(L.optionsFor({ hookTemplates: { now: v } }, "now"), null);
  assert.equal(L.optionsFor({}, "now"), null);
  assert.deepEqual(L.segments(`git commit -m "then git push" && git push; echo 'a|b' | wc`),
    [["git", "commit", "-m", "then git push"], ["git", "push"], ["echo", "a|b"], ["wc"]]);
  assert.deepEqual(L.leadingEnv(["A=1", "B=x y", "cmd", "C=2"]), { env: { A: "1", B: "x y" }, rest: ["cmd", "C=2"] });
});

test("every template: off in config, a broken config or a broken input → exit 0, silent", (t) => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".mjs") && f !== "_lib.mjs" && f !== "run-one.mjs");
  assert.equal(files.length, 12);
  const off = sandbox(t, {}), broken = sandbox(t, "{not json"), on = sandbox(t, Object.fromEntries(["now", "noBlanks", "readFirst", "shellReads", "quietBrowser", "pushGate", "oneHeavy", "webSafety", "fileHolds", "flushHeld", "workflowStep", "lockedAgent"].map((k) => [k, true])));
  for (const f of files) {
    for (const sb of [off, broken]) assert.deepEqual([f, run(sb, f, bash("npx vitest")).out], [f, ""]);
    assert.deepEqual([f, run(on, f, "not json").status, run(on, f, "not json").out], [f, 0, ""]);
  }
});

test("now: one line with the weekday, time, zone and UTC; a bad zone falls back", async (t) => {
  const N = await load("now.mjs");
  const d = new Date("2026-12-10T12:41:00Z");
  assert.equal(N.nowLine(d, "America/Chicago"), "Now: Thu Dec 10, 6:41 AM CST (12:41 UTC)");
  assert.match(N.decide({}, { timeZone: "Not/AZone" }, d).hookSpecificOutput.additionalContext, /^Now: Thu Dec 10, \d+:41 [AP]M .+ \(12:41 UTC\)$/);
  const sb = sandbox(t, { now: { timeZone: "UTC" } });
  const r = run(sb, "now.mjs", { hook_event_name: "UserPromptSubmit", prompt: "hi" });
  assert.equal(r.json.hookSpecificOutput.hookEventName, "UserPromptSubmit");
  assert.match(r.json.hookSpecificOutput.additionalContext, /^Now: \w{3} \w{3} \d+, \d+:\d\d [AP]M UTC \(\d\d:\d\d UTC\)$/);
});

test("noBlanks: a shell block with a blank is sent back; prose, other languages and a re-run pass", async () => {
  const B = await load("no-blanks.mjs");
  for (const t of ["```bash\ncurl -H 'Authorization: Bearer YOUR_API_TOKEN' https://x\n```", "```\nexport K=<your-key-here>\n```", "```zsh\necho PASTE_HERE\n```"])
    assert.equal(B.decide({ last_assistant_message: t }).decision, "block", t);
  for (const t of ["Paste it where it says PASTE_HERE", "```ts\nconst k = process.env.YOUR_KEY\n```", "```bash\nread -rs \"V?Paste: \" && x \"$V\"\n```"])
    assert.equal(B.decide({ last_assistant_message: t }), null, t);
  assert.equal(B.decide({ stop_hook_active: true, last_assistant_message: "```bash\nYOUR_TOKEN\n```" }), null);
});

test("noBlanks keyHelpers: in a listed project a key written into an env file by hand is sent back, naming the helper", async (t) => {
  const B = await load("no-blanks.mjs");
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), "cr-kh-"));
  t.after(() => fs.rmSync(proj, { recursive: true, force: true }));
  fs.mkdirSync(path.join(proj, "web"));
  const helper = path.join(fs.realpathSync(proj), "web/scripts/set-key.sh");
  const opts = { keyHelpers: { [proj]: { helper: "web/scripts/set-key.sh", say: "Rule: docs/x.md." } } };
  const go = (text, cwd = proj) => B.decide({ last_assistant_message: text, cwd }, opts);
  // Ported from a project Stop guard's self-test.
  const blocked = [
    "```bash\nprintf 'PAYMENTS_SECRET_KEY=%s\\n' 'rk_live_PASTE_HERE' >> \"/a/web/.env.local\"\n```",
    "```\ncurl -H 'Authorization: Bearer YOUR_API_TOKEN' https://x\n```",
    "```zsh\nexport KEY=<your-key-here>\n```",
    "```bash\necho 'FOO_KEY=abc' >> /a/web/.env.local\n```",
    "```bash\nsed -i '' 's/^FOO_KEY=.*/FOO_KEY=abc/' /a/web/.env.local\n```",
  ];
  const passed = [
    "```bash\n\"/x/web/scripts/set-key.sh\" STRIPE_KEY\n```",
    "```bash\nread -rs \"V?Paste the secret key: \" && \"/x/web/scripts/set-key.sh\" K\n```",
    "```bash\nnode \"/a/web/scripts/lanes.mjs\" who\n```",
    "```ts\nconst k = process.env.YOUR_KEY\n```",
    "Paste it where it says PASTE_HERE",
    "```bash\ngrep -c '^API_KEY=' \"/a/web/.env.local\"\n```",
  ];
  for (const x of blocked) assert.equal(go(x)?.decision, "block", x);
  for (const x of passed) assert.equal(go(x), null, x);
  const hand = go(blocked[3]).reason;
  assert.match(hand, /writes a key into an env file by hand/);
  assert.ok(hand.includes(`"${helper}" NAME`), "names the helper by absolute path");
  assert.match(hand, /Rule: docs\/x\.md\./);
  assert.ok(go(blocked[1], path.join(proj, "web")).reason.includes(helper), "a subfolder of the project counts");
  // Outside a listed project (and with no keyHelpers at all) the hand-env check is off; blanks still block.
  assert.equal(go(blocked[3], "/tmp"), null);
  assert.equal(B.decide({ last_assistant_message: blocked[3], cwd: proj }, {}), null);
  assert.equal(go(blocked[1], "/tmp").decision, "block");
  assert.ok(!go(blocked[1], "/tmp").reason.includes("set-key"));
  // A broken entry turns that project off, never the hook.
  assert.equal(B.decide({ last_assistant_message: blocked[3], cwd: proj }, { keyHelpers: { [proj]: { helper: 5 } } }), null);
  assert.equal(B.decide({ last_assistant_message: blocked[1], cwd: proj }, { keyHelpers: "x" }).decision, "block");
});

test("readFirst: a matching edit is refused until the doc is Read in full; a slice does not count; compact forgets", async (t) => {
  const R = await load("read-first.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-rf-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "RULES.md"), "rules");
  const opts = { rules: [{ doc: "RULES.md", path: "\\.tsx$" }, { doc: "RULES.md", command: "^git commit" }, { doc: "bad", path: "(" }] };
  let state = {};
  const go = (input) => R.decide({ cwd: dir, session_id: "s", ...input }, opts, state, (s) => { state = s; });
  const edit = { hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: path.join(dir, "a.tsx") } };
  assert.ok(denied(go(edit)));
  assert.match(go(edit).hookSpecificOutput.permissionDecisionReason, /Read RULES\.md in full/);
  assert.equal(go({ ...edit, tool_input: { file_path: path.join(dir, "a.ts") } }), null, "path regex not matched");
  assert.ok(denied(go({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "git commit -m x" } })));
  assert.equal(go({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "git status" } }), null);
  go({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: path.join(dir, "RULES.md"), limit: 10 } });
  assert.ok(denied(go(edit)), "a slice is not a full read");
  go({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: "RULES.md" } });
  assert.equal(go(edit), null, "read in full: allowed");
  go({ hook_event_name: "SessionStart", source: "compact" });
  assert.ok(denied(go(edit)), "a compact forgets the read");
});

test("readFirst: a prompt rule makes the doc owed from that prompt on", async () => {
  const R = await load("read-first.mjs");
  let state = {};
  const go = (input) => R.decide({ cwd: "/tmp", session_id: "s", ...input }, { rules: [{ doc: "/tmp/cr-none-DEPLOY.md", prompt: "\\bdeploy" }] }, state, (s) => { state = s; });
  const edit = { hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: "/tmp/x" } };
  assert.equal(go(edit), null, "not owed before the prompt");
  assert.match(go({ hook_event_name: "UserPromptSubmit", prompt: "Please DEPLOY it" }).hookSpecificOutput.additionalContext, /cr-none-DEPLOY\.md/);
  assert.ok(denied(go(edit)));
  go({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: "/tmp/cr-none-DEPLOY.md" } });
  assert.equal(go(edit), null);
});

test("shellReads: a plain head/tail/sed -n of a file in the folder is steered; searches, pipes and outside files pass", async (t) => {
  const S = await load("shell-reads.mjs");
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-sr-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "doc.md"), "x");
  for (const c of ["head -5 doc.md", "tail -20 doc.md", "sed -n 1,4p doc.md", `less ${dir}/doc.md`]) assert.ok(denied(S.decide(bash(c, dir))), c);
  for (const c of ["grep -n x doc.md", "cat doc.md", "head doc.md | wc", "sed -i '' s/a/b/ doc.md", "head -5 /etc/hosts", "head -5 nofile.md", "ls && head doc.md"])
    assert.equal(S.decide(bash(c, dir)), null, c);
});

test("quietBrowser: a window in front is refused; headless, background and the user's own ask pass", async () => {
  const Q = await load("quiet-browser.mjs");
  for (const c of ["npx playwright test --headed", "PWDEBUG=1 npx playwright test", "open https://example.com", "open -a \"Google Chrome\" https://x", "cd x && open -a Safari"])
    assert.ok(denied(Q.decide(bash(c))), c);
  for (const c of ["npx playwright test", "open -g https://example.com", "FOR_USER=1 open https://example.com", "open README.md", "grep -- --headed notes.md", "git commit -m \"open https://x\""])
    assert.equal(Q.decide(bash(c)), null, c);
});

test("pushGate: a push runs the check in that repo; a failure or a timeout refuses with its tail; other commands never run it", async () => {
  const P = await load("push-gate.mjs");
  assert.equal(P.pushDir("git -C /r push origin main", "/tmp"), "/r");
  assert.equal(P.pushDir("FOO=1 git push", "/w"), "/w");
  assert.equal(P.pushDir("git commit -m \"then git push\"", "/w"), null);
  assert.equal(P.pushDir("echo git push", "/w"), null);
  const calls = [];
  const fake = (r) => (gate, cwd, ms) => { calls.push([gate, cwd, ms]); return r; };
  assert.equal(P.decide(bash("git push", "/w"), { gate: "npm test" }, fake({ status: 0 })), null);
  assert.deepEqual(calls[0], ["npm test", "/w", 120000]);
  const no = P.decide(bash("git push", "/w"), { gate: "npm test", timeoutSec: 9999 }, fake({ status: 1, stdout: "a\n".repeat(30) + "boom\n", stderr: "" }));
  assert.ok(denied(no));
  assert.match(no.hookSpecificOutput.permissionDecisionReason, /failed \(exit 1\)[\s\S]*boom$/);
  assert.equal(calls[1][2], 540000, "capped at 540 s");
  assert.match(P.decide(bash("git push", "/w"), { gate: "x" }, fake({ status: null, error: { code: "ETIMEDOUT" } })).hookSpecificOutput.permissionDecisionReason, /ran past 120 s/);
  const before = calls.length;
  assert.equal(P.decide(bash("git status", "/w"), { gate: "x" }, fake({ status: 1 })), null);
  assert.equal(P.decide(bash("git push", "/w"), {}, fake({ status: 1 })), null, "no gate set: nothing");
  assert.equal(calls.length, before);
});

test("pushGate end to end: a real failing check in a temp folder refuses", (t) => {
  const sb = sandbox(t, { pushGate: { gate: "echo nope; exit 3" } });
  const r = run(sb, "push-gate.mjs", bash("git push", sb.dir));
  assert.ok(denied(r.json));
  assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /exit 3[\s\S]*nope/);
  const ok = sandbox(t, { pushGate: { gate: "true" } });
  assert.equal(run(ok, "push-gate.mjs", bash("git push", ok.dir)).out, "");
});

test("oneHeavy: a heavy job without the runner is refused with the runner's line; through it, a mention or --version pass", async () => {
  const H = await load("one-heavy.mjs");
  for (const c of ["npx vitest run a.test.ts", "npm test", "cd web && npx tsc --noEmit", "CI=1 npm run build", "pnpm exec jest"]) {
    const d = H.decide(bash(c), {});
    assert.ok(denied(d), c);
    assert.match(d.hookSpecificOutput.permissionDecisionReason, /run-one\.mjs" in front of the command/);
  }
  for (const c of ["node /x/hooks/templates/run-one.mjs npx vitest", "grep vitest package.json", "npx tsc --version", "git commit -m \"npm test\"", "npm install"])
    assert.equal(H.decide(bash(c), {}), null, c);
  assert.match(H.decide(bash("node --max-old-space-size=12000 x.js"), { maxHeapMb: 6144 }).hookSpecificOutput.permissionDecisionReason, /12000 MB is above this Mac's cap of 6144 MB/);
  assert.equal(H.decide(bash("npm test"), { commands: ["^make\\b"] }), null, "the user's own list replaces the default");
  assert.ok(denied(H.decide(bash("make all"), { commands: ["^make\\b"] })));
});

test("oneHeavy: words are normalised, shell-fed text is checked, a project's runner passes, the dev server door", async () => {
  const H = await load("one-heavy.mjs");
  const opts = { runners: ["heavy.sh"], devServer: { door: "node /x/devserver.js up" } };
  for (const c of ["npx tsc --noEmit", "cd web && npx tsc --noEmit -p .", "npm --prefix web run test", "npm run test:unit", "node ./node_modules/.bin/tsc --noEmit",
    "npx next build", "npx playwright test e2e/x.spec.ts", "nohup npx tsc --noEmit &", "env CI=1 time npm test", "nice -n 5 npx vitest run",
    "bash -c 'cd web && npx tsc --noEmit'", "eval \"npm run build\"", "echo 'a' && npx vitest run", "pnpm --filter web test"])
    assert.ok(denied(H.decide(bash(c), opts)), c);
  for (const c of ["web/scripts/heavy.sh npm --prefix web run test", "scripts/heavy.sh npx tsc --noEmit", "bash web/scripts/heavy.sh npx vitest run x",
    "web/scripts/heavy.sh bash -c 'npx tsc --noEmit'", "ELECTRON_RUN_AS_NODE=1 \"/A/Electron\" \"/x/run-one.mjs\" npx tsc", "grep -n tsc web/package.json",
    "npm run lint", "git log --oneline -1", 'grep -rn "bash" docs | head', "npm run devtools", "node /x/devserver.js up", "curl -s http://localhost:3000"])
    assert.equal(H.decide(bash(c), opts), null, c);
  for (const c of ["cd web && npm run dev", "npm --prefix web run dev", "npx next dev -p 3001", "node node_modules/.bin/next dev", "web/scripts/heavy.sh npm --prefix web run dev"]) {
    const d = H.decide(bash(c), opts);
    assert.match(d.hookSpecificOutput.permissionDecisionReason, /never start their own dev server[\s\S]*node \/x\/devserver\.js up/, c);
  }
  assert.equal(H.decide(bash("npm run dev"), {}), null, "no door set: dev servers are not this template's business");
});

test("run-one: runs the command with its exit code; a second waits for the first", (t) => {
  const sb = sandbox(t, {});
  const RUN = path.join(DIR, "run-one.mjs");
  const r = spawnSync(process.execPath, [RUN, "sh", "-c", "echo hi; exit 4"], { env: sb.env, timeout: 10000 });
  assert.equal(r.status, 4);
  assert.equal(r.stdout.toString(), "hi\n");
  assert.ok(!fs.existsSync(path.join(sb.dir, "lock")), "lock released");
  // A lock held by a live process makes the next run wait; held by a dead pid, it is taken at once.
  fs.mkdirSync(path.join(sb.dir, "lock"));
  fs.writeFileSync(path.join(sb.dir, "lock", "owner.json"), JSON.stringify({ pid: 999999, cmd: "old" }));
  assert.equal(spawnSync(process.execPath, [RUN, "true"], { env: sb.env, timeout: 10000 }).status, 0, "a stale lock is taken");
  fs.mkdirSync(path.join(sb.dir, "lock"));
  fs.writeFileSync(path.join(sb.dir, "lock", "owner.json"), JSON.stringify({ pid: process.pid, cmd: "busy" }));
  const w = spawnSync(process.execPath, [RUN, "true"], { env: sb.env, timeout: 1500 });
  assert.equal(w.signal, "SIGTERM", "still waiting when killed");
  assert.match(w.stderr.toString(), /waiting for pid \d+: busy/);
});

test("run-one: shares a shell runner's lock format, --status names holder and waiters, a dead or pid-less lock is taken", async (t) => {
  const sb = sandbox(t, {});
  const RUN = path.join(DIR, "run-one.mjs");
  const R = await load("run-one.mjs");
  const lock = path.join(sb.dir, "lock");
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, "pid"), String(process.pid));
  fs.writeFileSync(path.join(lock, "cmd"), "npx tsc --noEmit");
  fs.writeFileSync(path.join(lock, "start"), String(Math.floor(Date.now() / 1000) - 5));
  fs.mkdirSync(lock + ".wait");
  fs.writeFileSync(path.join(lock + ".wait", String(process.pid)), "npm test");
  fs.writeFileSync(path.join(lock + ".wait", "999999"), "gone");
  const st = spawnSync(process.execPath, [RUN, "--status"], { env: sb.env, timeout: 5000 }).stdout.toString();
  assert.match(st, new RegExp(`^heavy: pid ${process.pid} for \\d+s: npx tsc --noEmit`, "m"));
  assert.match(st, /^  waiting: pid \d+: npm test$/m);
  assert.match(st, /^browser: free$/m);
  assert.ok(!fs.existsSync(path.join(lock + ".wait", "999999")), "a dead waiter is cleared");
  fs.writeFileSync(path.join(lock, "pid"), "999999");
  assert.equal(spawnSync(process.execPath, [RUN, "true"], { env: sb.env, timeout: 10000 }).status, 0, "a dead holder is taken over");
  fs.mkdirSync(lock);
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(lock, old, old);
  assert.equal(spawnSync(process.execPath, [RUN, "true"], { env: sb.env, timeout: 10000 }).status, 0, "no pid after 30 s is taken over");
  assert.equal(R.browserLockFor("/tmp/team-heavy.lock"), "/tmp/team-heavy-browser.lock");
  const big = ["--max-old-space-size", "12288"].join("=");
  assert.equal(R.withHeap(`--x ${big}`, 6144), "--x --max-old-space-size=6144");
});

test("run-one: past its time limit the job stops with 124 and leaves nothing; a busy queue gives up with 75", (t) => {
  const sb = sandbox(t, {});
  const RUN = path.join(DIR, "run-one.mjs");
  const tag = `cr-ro-${process.pid}-${Date.now()}`;
  const r = spawnSync(process.execPath, [RUN, "sh", "-c", `sleep 30 & exec -a ${tag} sleep 30`], { env: { ...sb.env, CR_RUN_ONE_MAX_S: "1" }, timeout: 15000 });
  assert.equal(r.status, 124);
  assert.match(r.stderr.toString(), /TIMED OUT after 1s/);
  assert.equal(spawnSync("pgrep", ["-f", tag]).status, 1, "nothing left running");
  assert.ok(!fs.existsSync(path.join(sb.dir, "lock")), "lock released");
  fs.mkdirSync(path.join(sb.dir, "lock"));
  fs.writeFileSync(path.join(sb.dir, "lock", "pid"), String(process.pid));
  const w = spawnSync(process.execPath, [RUN, "true"], { env: { ...sb.env, CR_RUN_ONE_WAIT_S: "1" }, timeout: 10000 });
  assert.equal(w.status, 75);
  assert.match(w.stderr.toString(), /gave up after 1s/);
});

test("run-one: a browser job takes its own queue beside a heavy one; maxHeapMb sets node's cap", (t) => {
  const sb = sandbox(t, {});
  const lock = path.join(sb.dir, "q.lock");
  fs.writeFileSync(path.join(sb.dir, "config.json"), JSON.stringify({ hookTemplates: { oneHeavy: { on: false, lock, maxHeapMb: 2048 } } }));
  const env = { ...sb.env };
  delete env.CR_RUN_ONE_LOCK;
  const RUN = path.join(DIR, "run-one.mjs");
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, "pid"), String(process.pid));
  const b = spawnSync(process.execPath, [RUN, "sh", "-c", "echo playwright >/dev/null; echo ran"], { env, timeout: 10000 });
  assert.equal(b.stdout.toString(), "ran\n", "the browser queue is free while the heavy one is held");
  fs.rmSync(lock, { recursive: true });
  const h = spawnSync(process.execPath, [RUN, process.execPath, "-e", "console.log(require('v8').getHeapStatistics().heap_size_limit/1048576|0)"],
    { env: { ...env, NODE_OPTIONS: ["--max-old-space-size", "12288"].join("=") }, timeout: 10000 });
  assert.ok(Number(h.stdout.toString()) <= 2048 + 512, h.stdout.toString());
});

test("webSafety: once per session per kind, by tool name only", async () => {
  const W = await load("web-safety.mjs");
  let state = {};
  const go = (tool, opts = {}) => W.decide({ hook_event_name: "PostToolUse", tool_name: tool, session_id: "s" }, opts, state, (s) => { state = s; });
  assert.match(go("mcp__gmail__get_thread").hookSpecificOutput.additionalContext, /^You just read mail/);
  assert.equal(go("mcp__gmail__search"), null, "once per session");
  assert.match(go("WebFetch").hookSpecificOutput.additionalContext, /^You just read a web page/);
  assert.equal(go("Bash"), null, "a command never counts");
  state = {};
  assert.equal(go("mcp__inbox_app__get_conversations"), null);
  assert.equal(go("mcp__inbox_app__get_conversations", { mail: "inbox_app", text: { mail: "Own words." } }).hookSpecificOutput.additionalContext, "Own words.");
});
