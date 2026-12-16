"use strict";
// Template quietBrowser (hooks/templates/quiet-browser.mjs) with every option on: the generic cases ported from the
// desk Mac project's own browser guard (move list R4, item 10). Temp files only; never the real config.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const FILE = path.join(__dirname, "..", "hooks", "templates", "quiet-browser.mjs");
const load = () => import(FILE);

// Launch calls built by joining, so no editor guard reads this file as a raw launch.
const CH = "chromium";
const L = (args) => `${CH}.launch(${args})`;
const LP = (args) => `${CH}.launchPersistentContext(${args})`;
const CDP = (args) => `${CH}.connectOverCDP(${args})`;

function setup(t) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-qb-")));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const s = path.join(d, "web", "scripts");
  fs.mkdirSync(s, { recursive: true });
  fs.mkdirSync(path.join(d, "web", "src", "lib", "crawler"), { recursive: true });
  const put = (name, text) => fs.writeFileSync(path.join(s, name), text + "\n");
  put("front.mts", `const b = await ${L("{ headless: false }")}`);
  put("flag.mts", LP("dir, { headless: !headed }"));
  put("headless.mts", L("{ headless: true }"));
  put("default.mts", L("{}"));
  put("bg.mts", `if (headed) await launchQuietly({}); else ${L("{ headless: false }")}`);
  put("old.mts", L("{ headless: false }"));
  put("signin-by-hand.mts", L("{ headless: false }"));
  const opts = {
    forUser: false,
    noOpenUrl: true,
    oneDoor: { say: "the team's browser door." },
    scripts: { doorWords: ["launchQuietly"], exempt: [path.join(s, "old.mts")], byHand: [path.join(s, "signin-by-hand.mts")], runners: ["heavy.sh"] },
    codeDoor: { words: ["launchQuietly", "startRun"], skip: ["/lib/crawler/"] },
    say: "Ask the site's owner.",
  };
  return { d, s, opts };
}

const bash = (command, cwd) => ({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd, session_id: "s1" });
const denied = (o) => !!(o && o.hookSpecificOutput && o.hookSpecificOutput.permissionDecision === "deny");

test("quietBrowser, all options on: scripts, Playwright, open and Chrome from the shell", async (t) => {
  const { decide } = await load();
  const { d, s, opts } = setup(t);
  const cases = [
    [`npx tsx ${s}/front.mts`, true],
    [`cd ${d}/web && npx tsx scripts/front.mts`, true],
    [`web/scripts/heavy.sh npx tsx ${s}/flag.mts`, true],
    [`node --env-file=.env.local ${s}/front.mts`, true],
    [`npx tsx ${s}/headless.mts`, false],
    [`npx tsx ${s}/default.mts`, false],
    [`npx tsx ${s}/bg.mts`, false],
    [`npx tsx ${s}/old.mts`, false],
    [`npx tsx ${s}/signin-by-hand.mts`, true],
    [`FOR_USER=1 npx tsx ${s}/front.mts`, true],
    [`node -e 'await ${L("{ headless: false }")}'`, true],
    [`node -e 'await ${L("{ headless: true }")}'`, false],
    ["web/scripts/heavy.sh npx playwright test --headed", true],
    ["npx playwright test --ui", true],
    ["PWDEBUG=1 npx playwright test e2e/x.spec.ts", true],
    ["npx playwright test e2e/x.spec.ts", false],
    ["FOR_USER=1 npx playwright test --headed", true],
    [`cat ${s}/front.mts`, false],
    ["grep -rn 'headless: false' web/scripts", false],
    ["git commit -F msg.txt", false],
    // Inert text: a commit message, a heredoc written by cat.
    ['git commit -m "e2e: never npx playwright test --headed"', false],
    [`git commit -m "$(cat <<'EOF'\nno playwright test --ui; node -e ${L("{ headless: false }")}\nEOF\n)"`, false],
    ["cat <<'EOF' > docs/x.md\nnpx playwright test --debug\nEOF", false],
    ['git commit -m "x" && npx playwright test --headed', true],
    [`git commit -m 'x' && npx tsx ${s}/front.mts`, true],
    [`node - <<'EOF'\nawait ${L("{ headless: false }")}\nEOF`, true],
    ['echo "cd web && npx playwright test --headed x.spec.ts" | bash', true],
    ['bash -c "npx playwright test --ui x.spec.ts"', true],
    // forUser: false — FOR_USER=1 exempts nothing, wherever it sits.
    ["FOR_USER=1 HEADED=1 npx playwright test", true],
    ["cd web && FOR_USER=1 npx playwright test --headed", true],
    ["env FOR_USER=1 npx playwright test --headed", true],
    [`cd ${d}/web && FOR_USER=1 npx tsx scripts/front.mts`, true],
    [`FOR_USER=1 node -e 'await ${L("{ headless: false }")}'`, true],
    ["npx playwright test --headed # FOR_USER=1", true],
    ["echo FOR_USER=1 && npx playwright test --headed", true],
    ["FOR_USER=1 true; npx playwright test --headed", true],
    ["export FOR_USER=1 && npx playwright test --ui", true],
    [`npx tsx ${s}/front.mts --note FOR_USER=1`, true],
    [`FOR_USER=1 echo ok && npx tsx ${s}/front.mts`, true],
    [`node -e 'await ${L("{ headless: false }")} // FOR_USER=1'`, true],
    ['git commit -m "FOR_USER=1" && npx playwright test --headed', true],
    // noOpenUrl: a link goes to the user's default browser.
    ["open https://example.com", true],
    ["open -a 'Google Chrome' https://example.org", true],
    ["cd web && open http://localhost:3000", true],
    ["open -g https://example.com", true],
    ["open tmp/reports/x.html", false],
    ["curl -s https://example.com/login", false],
    ['git commit -m "never open https://x.com"', false],
    // oneDoor: Chrome from the shell, and a desktop binding for Chrome.
    ['open -a "Google Chrome"', true],
    ["open -na 'Google Chrome' --args --remote-debugging-port=9333", true],
    ["open -b com.google.Chrome", true],
    ["open -g -n /Applications/Google\\ Chrome.app --args --no-startup-window", true],
    ["'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' --remote-debugging-port=9222 &", true],
    ["nohup /Applications/Chromium.app/Contents/MacOS/Chromium --headless &", true],
    ["defaults write com.apple.spaces app-bindings -dict-add com.google.chrome AXUUID", true],
    ["defaults read com.apple.spaces app-bindings", false],
    ["ps aux | grep remote-debugging-port", false],
    ["pgrep -fl 'Google Chrome'", false],
    ["curl -s localhost:9222/json/version", false],
    ["open -a Preview tmp/reports/x.pdf", false],
    ["grep -rn 'open -a \"Google Chrome\"' docs", false],
  ];
  const wrong = cases.filter(([c, want]) => denied(decide(bash(c, d), opts)) !== want).map(([c, want]) => (want ? "missed: " : "false block: ") + c);
  assert.deepEqual(wrong, []);
});

test("quietBrowser codeDoor: an edit that adds a raw launch with no door word is refused", async (t) => {
  const { decide } = await load();
  const { d, s, opts } = setup(t);
  const sf = path.join(s, "new-scrape.mts");
  const cases = [
    ["Write", { file_path: sf, content: `const b = await ${L("{ headless: true }")}\n` }, true],
    ["Write", { file_path: sf, content: `const b = await ${CDP("url")}\n` }, true],
    ["Write", { file_path: sf, content: "await launchQuietly({})\n" }, false],
    ["Write", { file_path: sf, content: `import { startRun } from 'x'\n${L("{}")}\n` }, false],
    ["Write", { file_path: path.join(s, "x.test.ts"), content: `${L("{}")}\n` }, false],
    ["Write", { file_path: path.join(d, "docs.md"), content: `${L("{}")}\n` }, false],
    ["Edit", { file_path: path.join(s, "old.mts"), old_string: "headless: false", new_string: "headless: true" }, false],
    ["Edit", { file_path: path.join(s, "headless.mts"), old_string: L("{ headless: true }"), new_string: `${L("{ headless: true }")}\n${L("{}")}` }, true],
    ["MultiEdit", { file_path: path.join(s, "headless.mts"), edits: [{ old_string: L("{ headless: true }"), new_string: `${L("{ headless: true }")}\n${LP("d, {}")}` }] }, true],
    ["Edit", { file_path: path.join(d, "web", "src", "lib", "crawler", "held.ts"), old_string: "a", new_string: LP("dir, {}") }, false],
  ];
  const wrong = cases.filter(([tool, ti, want]) => denied(decide({ hook_event_name: "PreToolUse", tool_name: tool, tool_input: ti }, opts)) !== want)
    .map(([tool, ti, want]) => `${want ? "missed" : "false block"}: ${tool} ${path.basename(ti.file_path)}`);
  assert.deepEqual(wrong, []);
  // Without codeDoor the same edit passes.
  assert.equal(decide({ hook_event_name: "PreToolUse", tool_name: "Write", tool_input: cases[0][1] }, { ...opts, codeDoor: undefined }), null);
});

test("quietBrowser: FOR_USER=1 exempts only a leading assignment on the segment that opens the window (default)", async (t) => {
  const { decide } = await load();
  const { d, s } = setup(t);
  const opts = { scripts: { runners: ["heavy.sh"] } };
  for (const c of ["FOR_USER=1 npx playwright test --headed", "cd web && FOR_USER=1 npx playwright test --headed", `FOR_USER=1 npx tsx ${s}/front.mts`, "FOR_USER=1 open https://example.com"])
    assert.equal(decide(bash(c, d), opts), null, c);
  for (const c of ["echo FOR_USER=1 && npx playwright test --headed", "FOR_USER=1 true; npx playwright test --headed", "export FOR_USER=1 && npx playwright test --ui", `npx tsx ${s}/front.mts --note FOR_USER=1`, "npx playwright test --headed # FOR_USER=1"])
    assert.ok(denied(decide(bash(c, d), opts)), c);
  // Options off: open -g of a link and Chrome from the shell pass; scripts are not read.
  for (const c of ["open -g https://example.com", "open -g -a 'Google Chrome'", `npx tsx ${s}/front.mts`])
    assert.equal(decide(bash(c, d), {}), null, c);
});

test("quietBrowser: refusal words name the door and the say line, and offer FOR_USER only when it works", async (t) => {
  const { decide } = await load();
  const { d, opts } = setup(t);
  const reason = (c, o) => decide(bash(c, d), o).hookSpecificOutput.permissionDecisionReason;
  const door = reason('open -a "Google Chrome"', opts);
  assert.match(door, /ONE browser door[\s\S]*The door: the team's browser door\.[\s\S]*Ask the site's owner\.$/);
  assert.doesNotMatch(reason("npx playwright test --headed", opts), /FOR_USER/);
  assert.match(reason("npx playwright test --headed", {}), /start the command with FOR_USER=1/);
});
