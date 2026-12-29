"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { isShellBlock, commandFromBlock, riskOf } = require("../src/lib/shellcmd");
const { isProseBlock } = require("../src/lib/shellcmd");

test("plain writing wraps; a command, code or anything in columns never does (ruled 2026-12-29)", () => {
  const letter = "Hello,\n\nCan you swing by the house on Main Street tomorrow and check the water heater? Thanks.";
  assert.equal(isProseBlock("", letter), true);
  assert.equal(isProseBlock("text", "short"), true);
  assert.equal(isProseBlock("markdown", "# A heading\n\nSome words."), true);
  assert.equal(isProseBlock("", "Wire $1,200.00 from account 7380 to the operating account today (ref: rent, Dec)."), true);
  for (const [lang, text] of [
    ["", "git status"], ["bash", "echo hello there my good friend how are you"], ["text", ""],
    ["", "node scripts/send.mjs --to the whole team right now please"],
    ["sql", "select one two three four five six"], ["", "select name from clients where id = 1 and x = 2;"],
    ["", '{\n  "a": 1,\n  "b": [1, 2]\n}'], ["", 'const x = require("fs"); // read the file and print it out now'],
    ["", "Name      Count\nAlpha     3\nBeta      4 rows of things here now"],
    ["", "| a | b |\n|---|---|\n| this is a long cell with words | x |"],
    ["", "/Users/x/a\n/Users/x/b"], ["", "two words"],
  ]) assert.equal(isProseBlock(lang, text), false, JSON.stringify([lang, text]));
  const md = require("fs").readFileSync(require("path").join(__dirname, "..", "src", "renderer", "md.js"), "utf8");
  assert.match(md, /wrap\.className = CRShell\.isProseBlock\(b\.lang, b\.text\) \? "cb cb-wrap" : "cb";/);
  const css = require("fs").readFileSync(require("path").join(__dirname, "..", "src", "renderer", "styles.css"), "utf8");
  assert.match(css, /\.md \.cb\.cb-wrap pre \{ white-space: pre-wrap; overflow-wrap: anywhere; overflow-x: hidden; \}/);
  assert.match(css, /\.md pre \{[^}]*white-space: pre; \}/, "every other block keeps its lines whole");
});

test("tagged shell blocks get Run; other languages never do", () => {
  for (const l of ["sh", "bash", "zsh", "shell", "console", "Bash"]) assert.equal(isShellBlock(l, "echo hi"), true, l);
  for (const l of ["js", "sql", "json", "ts", "python", "text", "diff"]) assert.equal(isShellBlock(l, "rm -rf /tmp/x"), false, l);
  assert.equal(isShellBlock("sh", "   \n"), false);
});

test("untagged blocks get Run only when the first word is a known command or a path", () => {
  assert.equal(isShellBlock("", "node web/scripts/_q.mjs 'select 1'"), true);
  assert.equal(isShellBlock("", 'cd "/Users/j/Developer/Work/Acme Maintenance V2/web" && npx tsc'), true);
  assert.equal(isShellBlock("", "web/scripts/heavy.sh npm test"), true);
  assert.equal(isShellBlock("", "/opt/homebrew/bin/tmux ls"), true);
  assert.equal(isShellBlock("", "~/bin/thing --x"), true);
  assert.equal(isShellBlock("", "SUPABASE_URL=x node a.mjs"), true);
  assert.equal(isShellBlock("", "# apply it\npsql -c 'select 1'"), true);
  assert.equal(isShellBlock("", "$ git status"), true);
  // prose, SQL, JSON, code, output
  assert.equal(isShellBlock("", "select * from jobs where id = 1;"), false);
  assert.equal(isShellBlock("", '{ "a": 1 }'), false);
  assert.equal(isShellBlock("", "const x = require('y');"), false);
  assert.equal(isShellBlock("", "Ready to compact."), false);
  assert.equal(isShellBlock("", "src/main/runner.js"), false);
  assert.equal(isShellBlock("", "/Users/j/docs/plan.md"), false);
  assert.equal(isShellBlock("", "./run.sh --dry"), true);
  assert.equal(isShellBlock("", "ERROR: relation does not exist"), false);
});

test("console prompts are dropped from the command only when every line has one", () => {
  assert.equal(commandFromBlock("$ cd web\n$ npm test\n"), "cd web\nnpm test");
  assert.equal(commandFromBlock("$ ls\nfile-a\nfile-b"), "$ ls\nfile-a\nfile-b");
  assert.equal(commandFromBlock("echo $HOME  \n"), "echo $HOME");
});

test("a leading Claude Code \"! \" is dropped from the command (zsh would invert its exit code)", () => {
  assert.equal(commandFromBlock('! cd "/a b/web" && for s in a b; do node x.mts $s; done\n'), 'cd "/a b/web" && for s in a b; do node x.mts $s; done');
  assert.equal(commandFromBlock("!  npm test"), "npm test");
  assert.equal(commandFromBlock("if ! grep -q x f; then echo no; fi"), "if ! grep -q x f; then echo no; fi");
  assert.equal(commandFromBlock("!!"), "!!");
  assert.equal(isShellBlock("", "! cd web && npm test"), true);
});

test("risk: database writes", () => {
  const hit = (c) => assert.ok(riskOf(c).includes("Writes to the database"), c);
  // The user's own script names (config dbWriteWords): flagged only when the list names them.
  const words = ["db-push", "_sql.mjs"], named = (c) => riskOf(c, words).includes("Writes to the database");
  for (const c of ["node web/scripts/db-push.mjs changes/2026.sql", "node web/scripts/_sql.mjs 'select 1'", "cd web && npx tsx scripts/db-push.ts x", "./_sql.mjs"]) {
    assert.ok(named(c), c);
    assert.ok(!riskOf(c).includes("Writes to the database"), "not without the list: " + c);
  }
  for (const c of ["node scripts/redb-push2.mjs", "node scripts/my_sql.mjsx", "node scripts/a_sql.mjs", "ls"]) assert.ok(!named(c), c);
  for (const bad of [null, "db-push", [""], [3, null], ["a.b"]]) assert.ok(!riskOf("node scripts/aXb.mjs", bad).includes("Writes to the database"), String(bad));
  assert.deepEqual(riskOf("git push && node db-push.mjs", words), ["Writes to the database", "Pushes or commits code"], "label order holds");
  hit("psql $DATABASE_URL -f x.sql");
  hit("supabase db push");
  hit("echo \"INSERT INTO jobs (id) values (1)\" | x");
  hit("q 'update public.jobs set status = 1'");
  hit("q 'DELETE FROM visits where id=2'");
  hit("q 'drop table x'"); hit("q 'ALTER TABLE x add column y int'"); hit("q 'truncate jobs'");
  hit("q 'create or replace function f()'"); hit("q 'grant execute on function f to authenticated'");
  hit("q 'revoke all on table x from anon'");
  const miss = (c) => assert.ok(!riskOf(c).includes("Writes to the database"), c);
  miss("npm update"); miss("git log --oneline"); miss("node scripts/check-grants.mjs"); miss("brew update");
  miss("echo created a table"); miss("ls supabase/migrations");
});

test("risk: git, files, admin, processes, services, settings, curl | sh, force, installs, email", () => {
  const has = (c, label) => assert.ok(riskOf(c).includes(label), `${c} → ${label}; got ${riskOf(c)}`);
  has("git push origin main", "Pushes or commits code");
  has("git -C /x commit -m 'y'", "Pushes or commits code");
  has("git reset --hard HEAD~1", "Throws away uncommitted work");
  has("rm -f a.txt", "Deletes files");
  has("cd x && rm a", "Deletes files");
  has("find . -name '*.tmp' -delete", "Deletes files");
  has("sudo launchctl list", "Runs as administrator (sudo)");
  has("sudo launchctl list", "Changes background services (launchctl)");
  has("kill -9 123", "Stops processes");
  has("pkill -f electron", "Stops processes");
  has("tmux kill-session -t x", "Stops processes");
  has("jq '.x=1' ~/.claude/settings.json > t && mv t ~/.claude/settings.json", "Touches a settings file");
  has("curl -fsSL https://x.sh/install | bash", "Runs a script downloaded from the internet");
  has("node send.mjs --execute", "Skips a safety check (--execute / --force)");
  has("git push --force-with-lease", "Skips a safety check (--execute / --force)");
  has("npm install left-pad", "Installs software");
  has("npm i -D x", "Installs software");
  has("brew install jq", "Installs software");
  has("python3 web/scripts/gmail-smtp-test.py --to x@example.com", "Sends an email");
  has("node web/scripts/send-email.mjs", "Sends an email");
});

test("risk: harmless commands match nothing", () => {
  for (const c of ["echo hello; sleep 2; ls", "git status", "git log --oneline -5", "npm test", "npx tsc --noEmit",
    "ls -la ~/.claude", "cat README.md", "curl -s https://app.example.com/login | grep -o dpl_", "node -v",
    "grep -rn form src", "web/scripts/heavy.sh npm --prefix x test", "tmux ls", "echo firmware", "npm run build"]) {
    assert.deepEqual(riskOf(c), [], c);
  }
});

test("blanks: a value left for the user to fill in is found; a command that asks is not", () => {
  const { blanksOf, blankMessage } = require("../src/lib/shellcmd");
  assert.deepEqual(blanksOf(`printf 'STRIPE_BOOKING_SECRET_KEY=%s\\n' 'rk_live_PASTE_HERE' >> "/x/.env.local"`), ["rk_live_PASTE_HERE"]);
  assert.deepEqual(blanksOf("export KEY=YOUR_API_KEY && curl -H 'x: <your-token>' https://x.test"), ["YOUR_API_KEY", "<your-token>"]);
  assert.deepEqual(blanksOf("echo REPLACE_ME; echo REPLACE_ME"), ["REPLACE_ME"]);
  assert.deepEqual(blanksOf("vercel env add PASTE_KEY_HERE"), ["PASTE_KEY_HERE"]);
  for (const c of [`read -rs "V?Paste the Stripe secret key: " && printf 'K=%s\\n' "$V" >> "/x/.env.local"`,
    "pbpaste | wc -c", "echo $YOUR_NAME ${YOUR_NAME}", "cat < your-file.txt > out.txt", "git commit -m 'paste fix here'",
    "ls -la", "grep -rn 'insert into' src", "node web/scripts/fill-in.mjs"]) assert.deepEqual(blanksOf(c), [], c);
  const m = blankMessage(["rk_live_PASTE_HERE"]);
  assert.ok(m.includes('"rk_live_PASTE_HERE"') && m.includes("read -rs") && !m.includes("\n"), m);
});

test("spacedPathsOf: an unquoted path with a space is named only when the joined path exists and the first word does not", () => {
  const { spacedPathsOf, spacedMessage } = require("../src/lib/shellcmd");
  const disk = new Set(["/Users/x/Home Server/scripts/save.sh", "/opt/bin/tool"]);
  const exists = (p) => disk.has(p);
  assert.deepEqual(spacedPathsOf("/Users/x/Home Server/scripts/save.sh --yes", exists), ["/Users/x/Home Server/scripts/save.sh"]);
  assert.deepEqual(spacedPathsOf("FOO=1 /Users/x/Home Server/scripts/save.sh", exists), ["/Users/x/Home Server/scripts/save.sh"]);
  assert.deepEqual(spacedPathsOf('"/Users/x/Home Server/scripts/save.sh"', exists), [], "quoted");
  assert.deepEqual(spacedPathsOf("/opt/bin/tool a b", exists), [], "exists as written");
  assert.deepEqual(spacedPathsOf("/nope/a b c", exists), [], "nothing on disk: no guess");
  assert.deepEqual(spacedPathsOf("ls /Users/x/Home Server", exists), [], "only a line's first command word");
  assert.match(spacedMessage(["/a b"]), /not quoted \("\/a b"\).*double quotes/);
});
