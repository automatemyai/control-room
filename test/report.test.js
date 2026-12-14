"use strict";
// hooks/cr-report.mjs (SPEC "Report line"): the keeper's two-step line to the maker. The real script against a fake
// relay on this Mac that holds a report to the relay's own contract; never the real line, never the real state folder.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SCRIPT = path.join(__dirname, "..", "hooks", "cr-report.mjs");
const VERSION = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")).version;
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-rep-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function run(args, env) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SCRIPT, ...args], { env: { PATH: process.env.PATH, HOME: process.env.HOME, CR_REPORT_CLAUDE: "2.1.300 (Claude Code)", ...env } });
    let out = "", err = "";
    p.stdout.on("data", (c) => { out += c; }); p.stderr.on("data", (c) => { err += c; });
    p.on("close", (code) => resolve({ code, out: out.trim(), err: err.trim() }));
  });
}
// The relay's contract (its own repo's lib/relay.js): the header, JSON, the shapes. answer(report) → [status, body].
async function relay(t, answer = () => [201, { ok: true, number: 7 }]) {
  const got = [];
  const server = http.createServer((req, res) => {
    let text = "";
    req.on("data", (c) => { text += c; });
    req.on("end", () => {
      let r = null;
      try { r = JSON.parse(text); } catch { r = null; }
      const good = req.method === "POST" && req.url === "/api/report" && req.headers["x-control-room"] === "report" && /^application\/json\b/.test(req.headers["content-type"] || "") &&
        r && typeof r.title === "string" && r.title && r.title.length <= 120 && typeof r.body === "string" && r.body && r.body.length <= 20000 &&
        /^\d{1,3}\.\d{1,3}\.\d{1,4}$/.test(r.version) && /^[a-f0-9]{8,32}$/.test(r.install);
      const [status, body] = good ? answer(r) : [400, { ok: false, error: "Not a report the relay takes." }];
      if (good) got.push(r);
      res.writeHead(status, { "content-type": "application/json" }); res.end(typeof body === "string" ? body : JSON.stringify(body));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  return { got, url: `http://127.0.0.1:${server.address().port}/api/report` };
}

test("draft saves and shows exactly what would go; send posts it once; the file keeps the record", async (t) => {
  const dir = home(t), r = await relay(t);
  const env = { CR_REPORT_HOME: dir, CR_REPORT_URL: r.url };
  const d = await run(["draft", "Start again loops on the setup page", "Clicked Start.\nThe page said the trust question changed.", "--kind", "bug"], env);
  assert.equal(d.code, 0, d.err);
  assert.match(d.out, /^Draft r1, NOT sent\. Show the user exactly the text between the lines, then ask in plain words: "Send this to Control Room's maker\?"/);
  assert.match(d.out, /Kind: bug\nTitle: Start again loops on the setup page\nSent with it: Control Room \S+, .*Claude Code 2\.1\.300, \w+, install [a-f0-9]{16} \(a random id: it names no person and no Mac\)\n\nClicked Start\.\nThe page said the trust question changed\.\n-{10}/);
  assert.doesNotMatch(d.out, /Removed before saving/);
  assert.match(d.out, /On their yes: cr-report send r1 {5}On their no: cr-report delete r1$/);
  assert.equal(r.got.length, 0, "a draft sends nothing");
  assert.equal(fs.statSync(path.join(dir, "reports", "r1.json")).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.join(dir, "reports")).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(dir, "install-id")).mode & 0o777, 0o600);
  assert.equal((await run(["list"], env)).out, "r1  not sent  bug  Start again loops on the setup page");
  assert.match((await run(["show", "r1"], env)).out, /\n\nNot sent\.$/);

  const s = await run(["send", "r1"], env);
  assert.deepEqual([s.code, s.err], [0, ""]);
  assert.match(s.out, /^Sent: report #7\./);
  assert.equal(r.got.length, 1);
  const id = fs.readFileSync(path.join(dir, "install-id"), "utf8").trim();
  assert.deepEqual(r.got[0], { title: "Start again loops on the setup page", body: "Clicked Start.\nThe page said the trust question changed.", kind: "bug",
    version: VERSION, install: id, macos: r.got[0].macos, claude: "2.1.300", arch: process.arch });
  assert.deepEqual(Object.keys(r.got[0]).sort(), ["arch", "body", "claude", "install", "kind", "macos", "title", "version"], "nothing else leaves the Mac");

  const again = await run(["send", "r1"], env);
  assert.equal(again.code, 1); assert.match(again.err, /already sent as report #7/);
  const del = await run(["delete", "r1"], env);
  assert.equal(del.code, 1); assert.match(del.err, /stays as the record/);
  assert.equal(r.got.length, 1, "one report, one post");
  assert.equal((await run(["list"], env)).out, "r1  sent #7  bug  Start again loops on the setup page");

  const d2 = await run(["draft", "A dark mode for the phone", "They asked for one.", "--kind", "idea"], env);
  assert.match(d2.out, /^Draft r2, NOT sent/);
  assert.equal(fs.readFileSync(path.join(dir, "install-id"), "utf8").trim(), id, "one id per Mac, made once");
  assert.equal((await run(["delete", "r2"], env)).out, "Deleted r2. Nothing was sent.");
  assert.equal(fs.existsSync(path.join(dir, "reports", "r2.json")), false);
});

test("secrets, addresses and the home folder's name never reach the draft, and are cut again at send", async (t) => {
  const dir = home(t), r = await relay(t);
  const env = { CR_REPORT_HOME: dir, CR_REPORT_URL: r.url };
  const me = os.userInfo().username;
  // Each fake is put together here, so this file holds nothing a secret scanner would take for a real one.
  const fake = (...parts) => parts.join("");
  const jwt = fake("ey", "JhbGciOiJIUzI1NiJ9", ".", "ey", "JzdWIiOiIxMjM0NTY3ODkwIn0", ".", "abcDEF123456");
  const dashes = "-".repeat(5), keyName = fake("PRIV", "ATE KEY");
  const body = [`It failed reading /Users/${me}/.control-room/config.json`, fake("tok", "en: ", "abcd", "1234efgh"), fake('the "api_', 'key": "', "zzzz", '9999yyyy" line'), fake("Authorization: Bea", "rer abcdefghijklmnop1234"),
    fake("key s", "k-", "ant-api03-", "A".repeat(20), " and gh", "p_", "ABCDEFGHIJKLMNOPQRSTUVWX"), jwt, fake("hash ", "0123456789abcdef".repeat(2)), fake("blob Zm9vYmFy", "YmF6cXV4MTIzNDU2Nzg5MGFi", "Y2RlZmdoaWprbG1ub3A"),
    fake("pairing co", "de: 482913"), "write to sam.lee@example.com", `${dashes}BEGIN ${keyName}${dashes}\nMIIB\n${dashes}END ${keyName}${dashes}`, "exit code: 1 at src/main/main.js:42"].join("\n");
  const d = await run(["draft", "Config would not load for dana@example.org", body], env);
  assert.equal(d.code, 0, d.err);
  const kept = JSON.parse(fs.readFileSync(path.join(dir, "reports", "r1.json"), "utf8"));
  for (const text of [d.out, kept.title + "\n" + kept.body]) {
    for (const leak of ["abcd1234efgh", "zzzz9999yyyy", "abcdefghijklmnop1234", fake("s", "k-ant-"), fake("gh", "p_"), fake("ey", "JhbGci"), "0123456789abcdef".repeat(2), "Zm9vYmFy", "482913", "sam.lee", "dana@", "MIIB", "/Users/" + me])
      assert.ok(!text.includes(leak), "leaked: " + leak);
  }
  assert.equal(kept.title, "Config would not load for [address]");
  assert.match(kept.body, /^It failed reading ~\/\.control-room\/config\.json\ntoken: \[removed\]\n/);
  assert.match(kept.body, /exit code: 1 at src\/main\/main\.js:42$/, "plain words and paths inside the app stay");
  assert.match(d.out, /Removed before saving: 13 things that looked like a secret, an address or the user's folder name\./);

  // A draft file changed by hand after it was shown is cut again before it goes.
  fs.writeFileSync(path.join(dir, "reports", "r1.json"), JSON.stringify({ ...kept, body: kept.body + fake("\npass", "word=", "hunter2", "hunter2") }));
  assert.equal((await run(["send", "r1"], env)).code, 0);
  assert.ok(!r.got[0].body.includes("hunter2"));
  assert.match(r.got[0].body, /password=\[removed\]$/);
});

test("refusals change nothing: bad words, a long body, an unknown id", async (t) => {
  const dir = home(t), r = await relay(t);
  const env = { CR_REPORT_HOME: dir, CR_REPORT_URL: r.url };
  for (const bad of [[], ["peek"], ["draft"], ["draft", "only a title"], ["draft", "a", "b", "c"], ["draft", "a", "b", "--kind", "rant"], ["draft", "a", "b", "--kind"], ["send"], ["send", "r1", "r2"], ["send", "../r1"], ["list", "x"]]) {
    const x = await run(bad, env);
    assert.equal(x.code, 1, bad.join(" ")); assert.match(x.err, /^usage: cr-report/, bad.join(" "));
  }
  const long = await run(["draft", "A whole log", "line of a log\n".repeat(700)], env);
  assert.equal(long.code, 1); assert.match(long.err, /^Refused: too long \(\d+ characters, at most 8000\)\..*never a whole log\./);
  const title = await run(["draft", "t".repeat(121), "b"], env);
  assert.equal(title.code, 1); assert.match(title.err, /at most 120 characters/);
  assert.equal((await run(["draft", "A title", " \n "], env)).code, 1);
  const none = await run(["send", "r9"], env);
  assert.equal(none.code, 1); assert.match(none.err, /^No report r9 here/);
  assert.equal(fs.existsSync(path.join(dir, "reports")), false, "nothing saved");
  assert.equal(r.got.length, 0);
  assert.equal((await run(["list"], env)).out, "No reports on this Mac.");
});

test("not sent keeps the draft: the relay's own words, a busy relay, no relay, no line yet", async (t) => {
  const dir = home(t);
  let answer = () => [429, { ok: false, error: "Too many reports for now.\nTry again later." }];
  const r = await relay(t, (x) => answer(x));
  const env = { CR_REPORT_HOME: dir, CR_REPORT_URL: r.url };
  await run(["draft", "A question", "How do I pair a second phone?", "--kind", "question"], env);
  const busy = await run(["send", "r1"], env);
  assert.deepEqual([busy.code, busy.out], [2, ""]);
  assert.equal(busy.err, "Not sent: Too many reports for now. Try again later. The draft is kept (r1).");
  answer = () => [400, { ok: false, error: "A report names its install." }];
  assert.equal((await run(["send", "r1"], env)).code, 1);
  answer = () => [201, "<html>not json</html>"];
  const junk = await run(["send", "r1"], env);
  assert.equal(junk.code, 2); assert.match(junk.err, /didn't answer\. The draft is kept \(r1\)/);
  answer = () => [201, { ok: true }];
  assert.equal((await run(["send", "r1"], env)).code, 1, "a 201 with no number is not a sent report");
  assert.equal((await run(["list"], env)).out, "r1  not sent  question  A question");

  const dead = await run(["send", "r1"], { ...env, CR_REPORT_URL: "http://127.0.0.1:9/api/report" });
  assert.equal(dead.code, 2); assert.match(dead.err, /didn't answer/);
  // Only this Mac's own fake may stand in: any other address is ignored, and the shipped line decides.
  const shipped = /^const RELAY = "(.*)";$/m.exec(read("hooks/cr-report.mjs"))[1];
  assert.ok(shipped === "" || /^https:\/\/[a-z0-9.-]+\/api\/report$/.test(shipped), "the line is https, or not open yet");
  if (!shipped) {
    for (const u of [undefined, "https://example.com/api/report", "http://127.0.0.1.example.com/api/report"]) {
      const x = await run(["send", "r1"], { CR_REPORT_HOME: dir, CR_REPORT_URL: u });
      assert.equal(x.code, 2); assert.match(x.err, /^Not sent: the report line isn't open in this version yet\. The draft is kept \(r1\)\./);
    }
  }
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "reports", "r1.json"), "utf8")).sentAt, null);
});

test("the guides name the tool and its rule: nothing goes without the user's yes", () => {
  const guide = read("src/keeper/feedback.md");
  assert.match(guide, /cr-report\.mjs/);
  assert.match(guide, /never send .*without the user's yes/i);
  assert.match(read("src/keeper/README.md"), /`feedback\.md`/);
  assert.match(read("src/keeper/hooks.md"), /`cr-report\.mjs` is not a hook/);
});
