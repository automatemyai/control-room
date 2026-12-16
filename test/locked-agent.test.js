"use strict";
// Template lockedAgent (hooks/templates/locked-agent.mjs): one named agent runs on an allowlist; every other agent
// passes. Cases ported from the desk Mac project's own fixer guard self-test (move list R4, item 12), with that
// project's rules as the fixture under generic names. Temp folders only; never the real config or registry.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const FILE = path.join(__dirname, "..", "hooks", "templates", "locked-agent.mjs");
const load = () => import(FILE);

const KEY = "\\b(feedback|sentry|feed|integrity):[A-Za-z0-9_.:-]+";
const HEAVY = "(web/)?scripts/heavy\\.sh";
const SCRIPT = (s) => ["node", "--env-file=.env.local", "--import", "tsx", `scripts/${s}`];
const PROTECTED = "^web/src/(" +
  "lib/(accounting|books|invoices|invoicing|payments|pricing|costs)/" +
  "|lib/(billing-destination|pay-rate-check)\\.ts$" +
  "|app/\\(dashboard\\)/accounting/|app/\\(dashboard\\)/\\(maintenance\\)/(invoices|costs)/" +
  "|middleware\\.ts$|lib/permissions\\.ts$|lib/access[^/]*\\.ts$|lib/(supabase|auth|automations|mail|triage|receipt-capture)/" +
  "|lib/(audit|audit-fields)\\.ts$" +
  "|app/api/|app/auth/|types/database\\.ts$|components/layout/nav-items\\.ts$" +
  "|.*guard[^/]*\\.ts$|lib/[^/]+\\.json$)";

function setup(t) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-la-")));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), text); };
  const g = (...a) => execFileSync("git", ["-C", d, "-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { stdio: "ignore" });
  g("init", "-q");
  put("web/src/app/page.tsx", "a\n");
  put("web/src/app/dirty.tsx", "a\n");
  put("web/src/app/mine.tsx", "a\n");
  put("docs/push-queue/README.md", "files: web/src/app/page.tsx\n");
  put("docs/push-queue/b-thing.md", "lane: B | files: web/src/app/claimed.tsx, web/src/x.ts | why\nbody\n");
  put("docs/push-queue/fixer-own.md", "files: web/src/app/fixer-claimed.tsx\n");
  g("add", "."); g("commit", "-qm", "init");
  put("web/src/app/dirty.tsx", "a\nb\n");
  put("web/src/app/mine.tsx", "a\nb\n");
  put(".claude/state/file-holds.json", JSON.stringify({ "web/src/app/mine.tsx": { lane: "FIXER", at: 1 } }));
  const opts = {
    agent: "FIXER", envAgents: { TEAM_FIXER: "FIXER" }, project: d, say: "Rules: docs/fixer-rules.md.",
    commandsSay: "read commands, git reads, heavy.sh tsc/eslint/vitest, lanes.mjs who|list|resolve, the two item scripts",
    commands: [
      { prefix: [HEAVY, "npx", "tsc"], needArgs: ["--noEmit"], noArgs: ["--outDir(=.*)?", "--outFile(=.*)?", "false", "-b", "--build"] },
      { prefix: [HEAVY, "npx", "eslint"], noArgs: ["--fix.*", "-o", "--output-file(=.*)?"] },
      { prefix: [HEAVY, "npx", "vitest", "run"], noArgs: ["-u", "--update"] },
      { prefix: [HEAVY, "npm", "--prefix", "web", "exec", "--", "vitest", "run"], noArgs: ["-u", "--update"] },
      { prefix: ["node", "(web/)?scripts/lanes\\.mjs", "who|list|resolve"], maxArgs: 1 },
      { prefix: ["node", "(web/)?scripts/lane-compact\\.mjs", "--self", "\\$TMUX_PANE|%\\d+", "--clear"], args: "--flush-end|--flush-mid|--yes" },
    ],
    exact: [
      { cd: "web", words: SCRIPT("watch-item-show.ts"), args: [KEY], maxArgs: 1 },
      { cd: "web", words: SCRIPT("watch-item-outcome.ts"), args: [KEY, "fixed|no_action|escalated|needs_owner|needs_person", "[\\s\\S]*"],
        extra: "--lane=.*|--urgent|--reply=.*", once: ["--reply=.*", "--urgent"], pairs: [{ extra: "--reply=.*", first: "feedback:.*" }] },
    ],
    files: {
      writable: ["^docs/(context/fixer\\.md|push-queue/fixer-[a-z0-9-]+\\.md)$", "^tmp/reports/", "^tmp/handoff/fixer\\.md$"],
      editable: ["^web/src/"], shrinkOnly: ["^web/src/lib/[a-z-]+-baseline\\.json$"], protected: [PROTECTED],
    },
    busy: { holds: ".claude/state/file-holds.json", queueDir: "docs/push-queue", queueSkip: "^fixer-|^README\\.md$" },
    sizeCap: { lines: 100, under: "web/src/" },
    messages: {
      always: ["Integrator"], mustStart: "URGENT", keyRe: KEY, nightCap: 2, exemptRe: "^\\s*URGENT\\s*\\((money|home entry)\\)",
      lanes: { A: "A: Data", B: "B: Platform", C: "C: Inbox", D: "D: Leasing", E: "E: Bills", F: "F: Ledger", G: "G: Field", H: "H: Desk" },
      wakesFile: path.join(d, "wakes.json"),
    },
  };
  const env = { TEAM_FIXER: "1", CR_REGISTRY_FILE: path.join(d, "none.json") };
  return { d, put, opts, env };
}

test("lockedAgent: the fixer's refusals (ported self-test)", async (t) => {
  const L = await load();
  const s = setup(t), P = s.d;
  const call = (tool, inp) => L.refusal({ tool_name: tool, tool_input: inp, cwd: P }, s.opts);
  const sh = (c) => call("Bash", { command: c });
  const blocks = [
    "git commit -m x", "git -C web push origin main", "git add web/src/app/page.tsx", "git -c core.x=y commit",
    "git --no-pager commit -am x", 'git -C "a b" push', "git update-index --assume-unchanged x",
    "node web/scripts/_q.mjs 'select 1'", "cd web && node --env-file=.env.local ./node_modules/.bin/tsx scripts/apply-migration.ts x.sql",
    "sed -i '' 's/a/b/' docs/ui-conventions.md", "echo hi > docs/x.md", "echo hi &> docs/x.md", "echo hi >& docs/x.md",
    "python3 -c 'open(\"CLAUDE.md\",\"w\")'", "node web/scripts/text-owner.ts", "tmux send-keys -t %1 hi Enter",
    "rm web/src/lib/x.ts", "find docs -name '*.md' -delete", "patch -p1 < x.diff",
    "web/scripts/heavy.sh node web/scripts/_b-send-refund-test-email.mts", "web/node_modules/.bin/tsx web/scripts/_b-ledger-fix.mts",
    "npm run limit-guard:update", "web/scripts/heavy.sh npx eslint --fix src/lib/invoices",
    "web/scripts/heavy.sh npx tsc --noEmit false --outDir ../docs", "web/scripts/heavy.sh npx vitest run -u",
    "node web/scripts/lanes.mjs claim B", "X=1 git status", "echo $(cat web/.env.local)",
    "cd web && node --env-file=.env.local --import tsx scripts/watch-item-outcome.ts feedback:1 fixed 'n'; git push",
    "cd web && node --env-file=.env.local --import tsx scripts/watch-item-outcome.ts feedback:1 deleted 'n'",
    "cd web && node --env-file=.env.local --import tsx scripts/watch-item-show.ts feed:x --execute",
    "cd web && node --env-file=.env.local --import tsx scripts/watch-item-show.ts feed:x > /tmp/x",
    "awk 'BEGIN{print 1 > \"x\"}'", "xargs rm < list",
    "cd web && node --env-file=.env.local --import tsx scripts/watch-item-outcome.ts sentry:1 fixed 'n' --reply=\"hi\"",
    "cd web && node --env-file=.env.local --import tsx scripts/watch-item-outcome.ts feedback:1 fixed 'n' --reply=\"a\" --reply=\"b\"",
    "cat x |& rm y", "(rm x)", "cat a\nrm b", "cat 'unclosed",
  ];
  for (const c of blocks) assert.ok(sh(c), `should block: ${c}`);
  const edits = [
    ["Edit", ".claude/settings.json"], ["Edit", "CLAUDE.md"], ["Write", "docs/ui-conventions.md"], ["Edit", "web/supabase/migrations/2026_x.sql"],
    ["Edit", "web/src/lib/invoices/send.ts"], ["Edit", "web/src/lib/invoicing/labor-pricing.ts"],
    ["Edit", "web/src/app/(dashboard)/(maintenance)/invoices/page.tsx"], ["Edit", "web/src/app/api/webhooks/sentry/route.ts"],
    ["Edit", "web/src/app/api/new/route.ts"], ["Edit", "web/src/middleware.ts"], ["Edit", "web/src/lib/permissions.ts"],
    ["Edit", "web/src/lib/supabase/server.ts"], ["Edit", "web/src/types/database.ts"], ["Edit", "web/src/lib/mail/drafts.ts"],
    ["Edit", "web/src/lib/triage/classify.ts"], ["Edit", "web/src/lib/receipt-capture/x.ts"],
    ["Edit", "web/src/lib/timezone-guard.test.ts"], ["Edit", "web/src/lib/lane-registry.json"],
  ];
  for (const [tool, rel] of edits) assert.ok(call(tool, { file_path: `${P}/${rel}` }), `should block: ${tool} ${rel}`);
  assert.ok(call("Write", { file_path: `${P}/web/src/lib/timezone-guard-baseline.json`, content: "{}" }));
  assert.ok(call("Edit", { file_path: `${P}/web/src/lib/timezone-guard-baseline.json`, old_string: '"a": 1,', new_string: '"a": 1,\n"b": 2,' }));
  assert.ok(call("Write", { file_path: "/tmp/claude-x/../../" + P.replace(/^\//, "") + "/docs/x.md" }));
  assert.ok(call("Write", { file_path: "/etc/hosts" }));
  assert.ok(call("Edit", {}));
  for (const [tool, inp] of [["mcp__db__execute_sql", { query: "select 1" }], ["Monitor", { command: "git commit -am x" }],
    ["Agent", { prompt: "x" }], ["WebFetch", { url: "https://x" }], ["CronCreate", { cron: "* * * * *" }]]) assert.ok(call(tool, inp), tool);
  // Busy: a file another session changed, and one a queued entry claims; size cap.
  assert.match(call("Edit", { file_path: `${P}/web/src/app/dirty.tsx` }), /unshipped changes by another session/);
  assert.match(call("Edit", { file_path: `${P}/web/src/app/claimed.tsx` }), /claimed by the queued entry b-thing\.md/);
});

test("lockedAgent: what the fixer may do (ported self-test)", async (t) => {
  const L = await load();
  const s = setup(t), P = s.d;
  const call = (tool, inp) => L.refusal({ tool_name: tool, tool_input: inp, cwd: P }, s.opts);
  const passes = [
    "web/scripts/heavy.sh npx tsc --noEmit 2>&1 | tail -5", "cd web && scripts/heavy.sh npx vitest run src/lib/x.test.ts",
    "web/scripts/heavy.sh npm --prefix web exec -- vitest run src/lib/queue-guard.test.ts",
    "cd web && scripts/heavy.sh npx eslint src/app/page.tsx", "node web/scripts/lanes.mjs resolve G",
    "git status --short && git diff web/src/app/page.tsx", "git -C web log --oneline -5", "grep -rn foo web/src 2>/dev/null",
    "sed -n '1,40p' web/src/app/page.tsx", "find web/src -name '*.tsx' | head", "ls docs/push-queue",
    "node scripts/lane-compact.mjs --self $TMUX_PANE --clear --yes",
    "cd web && node --env-file=.env.local --import tsx scripts/watch-item-show.ts sentry:3fd97d70-9be9-4a6e-8570-14b27d36187a",
    "cd web && node --env-file=.env.local --import tsx scripts/watch-item-outcome.ts sentry:3fd97d70 escalated 'crash on the invoice page' --lane=B",
    "node --env-file=.env.local --import tsx scripts/watch-item-outcome.ts feedback:12 no_action 'a test error thrown on purpose'",
    "cd web && node --env-file=.env.local --import tsx scripts/watch-item-outcome.ts feedback:eb54 fixed 'tasks date in company zone' --reply=\"Fixed: cancelled tasks now show the right day.\"",
  ];
  for (const c of passes) assert.equal(call("Bash", { command: c }), null, c);
  for (const [tool, inp] of [
    ["Edit", { file_path: `${P}/web/src/app/(dashboard)/jobs/new-thing.tsx` }], ["Edit", { file_path: `${P}/docs/context/fixer.md` }],
    ["Write", { file_path: `${P}/docs/push-queue/fixer-broken-link.md` }], ["Read", { file_path: `${P}/CLAUDE.md` }],
    ["Edit", { file_path: `${P}/web/src/lib/zz-new-baseline.json`, old_string: '"a": 1,\n"b": 2,', new_string: '"a": 1,' }],
    ["Edit", { file_path: `${P}/web/src/app/mine.tsx` }], ["Edit", { file_path: `${P}/web/src/app/fixer-claimed.tsx` }],
    ["Write", { file_path: "/tmp/claude-501/scratch.txt" }],
    ["SendMessage", { to: "Integrator", message: "urgent fixer entry queued" }],
  ]) assert.equal(call(tool, inp), null, `${tool} ${JSON.stringify(inp)}`);
});

test("lockedAgent: who may be woken, and when", async (t) => {
  const L = await load();
  const s = setup(t);
  const lt = new Date(); lt.setHours(23, 0, 0, 0);
  const night = lt.getTime();
  const empty = { keys: [], lanes: {} };
  const two = { keys: ["feed:a", "feed:b"], lanes: { B: [(night - 600_000) / 1000, (night - 300_000) / 1000] } };
  const m = (to, text, now, w) => L.messageRefusal(to, text, s.opts, s.d, now, w);
  assert.match(m("G: Field", "fyi a link is broken, feedback:1", night, empty), /does not start with URGENT/);
  assert.match(m("G: Field", "URGENT: payments down", night, empty), /must name its item/);
  assert.match(m("B: Platform", "URGENT feed:c invoices not sending", night, two), /already had 2 wakes tonight/);
  assert.match(m("C: Inbox", "URGENT feed:a again", night, two), /already sent/);
  assert.match(m("RESEARCHER", "URGENT feed:z", night, empty), /messages only/);
  assert.match(m("G", "URGENT integrity:g_x door codes", night, empty), /address it by its session name, "G: Field"/);
  assert.equal(m("B: Platform", "URGENT feed:c invoices not sending", night - 12 * 3600_000, two), null);
  assert.equal(m("C: Inbox", "URGENT feed:c invoices not sending", night, two), null);
  assert.equal(m("D: Leasing [ab12]", "URGENT feed:d keypad codes not sending", night, two), null);
  assert.equal(m("B: Platform", "URGENT (money) feed:m payouts stuck", night, two), null);
  assert.equal(m("integrator", "an entry is queued", night, empty), null);
  assert.match(L.messageRefusal("Integrator", "x", { ...s.opts, messages: undefined }, s.d), /sends no messages/);
  assert.equal(L.sendSucceeded({ success: false }), false);
  assert.equal(L.sendSucceeded('{"success":true}'), true);
  assert.equal(L.sendSucceeded("nope"), false);
});

test("lockedAgent: only a delivered send is recorded; then the item is never sent twice", async (t) => {
  const L = await load();
  const s = setup(t);
  const post = (resp) => L.decide({ hook_event_name: "PostToolUse", tool_name: "SendMessage", cwd: s.d,
    tool_input: { to: "G: Field", message: "URGENT feed:q down" }, tool_response: resp }, s.opts, s.env);
  post({ success: false });
  assert.equal(fs.existsSync(s.opts.messages.wakesFile), false);
  post({ success: true });
  const w = JSON.parse(fs.readFileSync(s.opts.messages.wakesFile, "utf8"));
  assert.deepEqual(w.keys, ["feed:q"]);
  assert.equal(w.lanes.G.length, 1);
  const out = L.decide({ hook_event_name: "PreToolUse", tool_name: "SendMessage", cwd: s.d,
    tool_input: { to: "G: Field", message: "URGENT feed:q again" } }, s.opts, s.env);
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /feed:q was already sent/);
});

test("lockedAgent: the size cap counts the agent's own held files", async (t) => {
  const L = await load();
  const s = setup(t);
  s.put("web/src/app/big.tsx", "x\n".repeat(120));
  s.put(".claude/state/file-holds.json", JSON.stringify({ "web/src/app/mine.tsx": { lane: "FIXER" }, "web/src/app/big.tsx": { lane: "fixer" } }));
  assert.match(L.refusal({ tool_name: "Edit", tool_input: { file_path: `${s.d}/web/src/app/page.tsx` }, cwd: s.d }, s.opts), /121 lines, past the 100-line limit/);
});

test("lockedAgent: every other agent passes untouched; the refusal names the rules", async (t) => {
  const L = await load();
  const s = setup(t);
  const input = { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "git push" }, cwd: s.d, session_id: "s1" };
  assert.equal(L.decide(input, s.opts, { CR_REGISTRY_FILE: path.join(s.d, "none.json") }), null);
  assert.equal(L.decide(input, { ...s.opts, agent: "" }, s.env), null);
  const reg = path.join(s.d, "registry.json");
  fs.writeFileSync(reg, JSON.stringify({ agents: [{ key: "fixer", pane: "%9", running: true }, { key: "B", pane: "%2", running: true }] }));
  assert.equal(L.decide(input, s.opts, { CR_REGISTRY_FILE: reg, TMUX_PANE: "%2" }), null);
  const out = L.decide(input, s.opts, { CR_REGISTRY_FILE: reg, TMUX_PANE: "%9" });
  assert.equal(out.hookSpecificOutput.permissionDecision, "deny");
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /^Refused \(FIXER is locked\): `git push` is refused: only git reads\. Rules: docs\/fixer-rules\.md\./);
  assert.equal(L.decide({ ...input, hook_event_name: "Stop" }, s.opts, s.env), null);
});

test("lockedAgent: a configured pattern that will not compile or is too long refuses, never drops", async (t) => {
  const L = await load();
  const s = setup(t);
  const edit = (opts, f) => L.decide({ hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: `${s.d}/${f}` },
    cwd: s.d, session_id: "s1" }, opts, s.env);
  const why = (o) => o && o.hookSpecificOutput.permissionDecisionReason;
  const long = "^web/src/(" + Array.from({ length: 60 }, (_, i) => `lib/x${i}/`).join("|") + ")";
  assert.ok(long.length > 500);
  const withProt = (p) => ({ ...s.opts, files: { ...s.opts.files, protected: p } });
  for (const f of ["web/src/lib/accounting/x.ts", "web/src/app/api/x/route.ts", "web/src/types/database.ts", "web/src/app/new.tsx"]) {
    assert.match(why(edit(withProt([long]), f)), /does not compile or is over 500 characters \(split it\)/, f);
    assert.match(why(edit(withProt(["(unclosed"]), f)), /does not compile/, f);
    assert.match(why(edit(withProt([PROTECTED, 5]), f)), /not a list of strings/, f);
  }
  // Split into entries under the cap, the same list still refuses each protected file and lets the rest through.
  const parts = ["^web/src/(lib/(accounting|books|invoices|invoicing|payments|pricing|costs)/|app/api/)",
    "^web/src/(types/database\\.ts$|middleware\\.ts$)"];
  assert.match(why(edit(withProt(parts), "web/src/lib/accounting/x.ts")), /is protected/);
  assert.match(why(edit(withProt(parts), "web/src/app/api/x/route.ts")), /is protected/);
  assert.match(why(edit(withProt(parts), "web/src/types/database.ts")), /is protected/);
  assert.equal(edit(withProt(parts), "web/src/app/new.tsx"), null);
  // A bad pattern on a list the call never reaches still refuses only the locked agent; others pass.
  const bad = { ...s.opts, messages: { ...s.opts.messages, keyRe: "(" } };
  assert.match(why(L.decide({ hook_event_name: "PreToolUse", tool_name: "SendMessage", tool_input: { to: "B: Platform", message: "URGENT feedback:1" },
    cwd: s.d, session_id: "s1" }, bad, s.env)), /does not compile/);
  assert.equal(L.decide({ hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: `${s.d}/x` }, cwd: s.d, session_id: "s1" },
    withProt([long]), { CR_REGISTRY_FILE: path.join(s.d, "none.json") }), null);
});

test("lockedAgent: defaults are tight (scratch-only edits, read commands, no listed scripts)", async (t) => {
  const L = await load();
  const s = setup(t);
  const o = { agent: "W", project: s.d };
  const r = (tool, inp) => L.refusal({ tool_name: tool, tool_input: inp, cwd: s.d }, o);
  assert.equal(r("Bash", { command: "git log -3 | head" }), null);
  assert.match(r("Bash", { command: "npm test" }), /not on W's command list/);
  assert.match(r("Edit", { file_path: `${s.d}/web/src/app/page.tsx` }), /not a file W may edit/);
  assert.equal(r("Write", { file_path: "/tmp/claude-1/x" }), null);
  assert.match(r("SendMessage", { to: "x", message: "y" }), /sends no messages/);
  assert.match(L.refusal({ tool_name: "Bash", tool_input: { command: "sed -n 1p x" }, cwd: s.d }, { ...o, sedRead: false }), /not on W's command list/);
});

test("lockedAgent CLI: fails closed for the locked agent, open for everyone else", (t) => {
  const s = setup(t);
  const cfg = path.join(s.d, "config.json");
  fs.writeFileSync(cfg, JSON.stringify({ hookTemplates: { lockedAgent: { agent: "FIXER", envAgents: { TEAM_FIXER: "FIXER" }, project: s.d } } }));
  const run = (input, extra = {}) => spawnSync(process.execPath, [FILE], { input, encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: s.d, CR_CONFIG_FILE: cfg, CR_REGISTRY_FILE: path.join(s.d, "none.json"), CR_HOOK_STATE: path.join(s.d, "state"), ...extra } });
  const bad = run("not json", { TEAM_FIXER: "1" });
  assert.equal(bad.status, 0);
  assert.match(JSON.parse(bad.stdout).hookSpecificOutput.permissionDecisionReason, /an unreadable call/);
  assert.equal(run("not json").stdout, "");
  const push = JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "git push" }, cwd: s.d });
  assert.equal(JSON.parse(run(push, { TEAM_FIXER: "1" }).stdout).hookSpecificOutput.permissionDecision, "deny");
  assert.equal(run(push).stdout, "");
  fs.writeFileSync(cfg, JSON.stringify({ hookTemplates: { lockedAgent: false } }));
  assert.equal(run(push, { TEAM_FIXER: "1" }).stdout, "");
});
