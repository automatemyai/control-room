"use strict";
// Files in chat (SPEC "Files in chat"): the end-of-reply markers, the allow/block rule (his ruling 2026-11-06 7:59 AM
// CST), the path → opaque id map (24 h, unknown or expired = gone), the re-check at every use, the headers, and that no
// path ever reaches a page. Real files in a temp "home"; no Electron.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const CF = require("../src/lib/chatfiles");
// A made-up mail app: core takes the marker word, the name and both links from a mail add-on (setMailApp).
const POSTBOX = { word: "postbox", name: "Postbox", app: "postbox://app.example/#c/", web: "https://mail.example/#c/" };
CF.setMailApp(POSTBOX);
const { fileRule } = require("../src/lib/fileallow");
const { createChatFiles, resolveFile } = require("../src/main/chatfiles");

const T1 = "5f0c2a9e-1b3d-4c5e-8f70-9a1b2c3d4e5f", T2 = "0a1b2c3d-4e5f-4a7b-8c9d-0e1f2a3b4c5d";
const ID1 = "0123456789abcdef0123456789abcdef", ID2 = "fedcba9876543210fedcba9876543210";
const ED = "[email-draft postbox:01a1ad82-0acd-7ea9-9e73-a1a78fff96b6]";

function tmpHome(t) {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "cr-files-")));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const put = (rel, body = "x") => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); return p; };
  return { home, put };
}

const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");

// ---------- the markers ----------

test("markers count only as bare lines at the very end of a reply", () => {
  const r = CF.parseTail(`Here are the files.\n\n[cr-file:${ID1}]\n[cr-file:${ID2}]\n[postbox-thread:${T1}]`);
  assert.deepEqual(r, { text: "Here are the files.", files: [ID1, ID2], threads: [T1], subjects: {} });
  // Blank lines between, trailing spaces, a repeat: one each.
  assert.deepEqual(CF.parseTail(`a\n\n[cr-file:${ID1}]  \n\n[cr-file:${ID1}]\n`).files, [ID1]);
  // Mid-reply: plain text.
  assert.equal(CF.parseTail(`[cr-file:${ID1}]\nthen more words`), null);
  assert.equal(CF.parseTail(`See [cr-file:${ID1}] here`), null);
  // Malformed: stays text, and stops the block above it.
  assert.equal(CF.parseTail(`a\n[cr-file:${ID1.slice(1)}]`), null);
  assert.equal(CF.parseTail(`a\n[cr-file:${ID1.toUpperCase()}]`), null);
  assert.deepEqual(CF.parseTail(`a\n[cr-file:${ID1}]\n[cr-file:nope]\n[cr-file:${ID2}]`).files, [ID2]);
  // A lane's sign-off after the markers: still a block, the sign-off kept as the text's last line.
  assert.deepEqual(CF.parseTail(`Done.\n\n[cr-file:${ID1}]\nReady to clear.`), { text: "Done.\n\nReady to clear.", files: [ID1], threads: [], subjects: {} });
  assert.deepEqual(CF.parseTail(`[cr-file:${ID1}]\n\nReady to compact.\n`).files, [ID1]);
  assert.equal(CF.parseTail(`[cr-file:${ID1}]\nReady to clear. Thanks`), null);
  assert.deepEqual(CF.parseTail(`Done.\n\n[cr-file:${ID1}]\n\nClearing now — back on the next step.`), { text: "Done.\n\nClearing now — back on the next step.", files: [ID1], threads: [], subjects: {} });
  assert.equal(CF.swapFiles(`a\n[file:/Users/x/a.png]\nReady to clear.`, () => "[cr-file:X]"), "a\n[cr-file:X]\nReady to clear.");
  // An uppercase thread id is not ours (lowercase only); indented 4 spaces is markdown code.
  assert.equal(CF.parseTail(`a\n[postbox-thread:${T1.toUpperCase()}]`), null);
  assert.equal(CF.parseTail(`a\n\n    [cr-file:${ID1}]`), null);
  // A reply that is only markers.
  assert.deepEqual(CF.parseTail(`[postbox-thread:${T2}]`), { text: "", files: [], threads: [T2], subjects: {} });
});

test("a thread marker may carry its subject after the uuid: one cleaned line, capped, per thread", () => {
  const r = CF.parseTail(`Two threads.\n[postbox-thread:${T1} Onboarding: 123 Main St]\n[postbox-thread:${T2}]`);
  assert.deepEqual(r, { text: "Two threads.", files: [], threads: [T1, T2], subjects: { [T1]: "Onboarding: 123 Main St" } });
  // Brackets inside a subject are its own; the line still ends the marker.
  assert.deepEqual(CF.parseTail(`a\n[postbox-thread:${T1} Re: [EXT] rent [2]]`).subjects, { [T1]: "Re: [EXT] rent [2]" });
  // The first subject for a thread wins; a repeat adds no second chip.
  const twice = CF.parseTail(`a\n[postbox-thread:${T1} First]\n[postbox-thread:${T1} Second]`);
  assert.deepEqual([twice.threads, twice.subjects], [[T1], { [T1]: "First" }]);
  // Email text is untrusted: markup stays text for the page to escape, hidden and direction characters go, long ones are cut.
  assert.equal(CF.parseTail(`a\n[postbox-thread:${T1} <img src=x onerror=1>]`).subjects[T1], "<img src=x onerror=1>");
  assert.equal(CF.threadSubject("a\u202eb\tc\u200b  d"), "a b c d");
  assert.equal(CF.threadSubject(" \u200b "), "");
  const long = CF.threadSubject("x".repeat(300));
  assert.equal(Array.from(long).length, CF.SUBJECT_MAX);
  assert.ok(long.endsWith("…"));
  // Only blanks after the uuid, two spaces, or no space: not the marker (plain text), and an uppercase uuid still is not ours.
  assert.equal(CF.parseTail(`a\n[postbox-thread:${T1}Subject]`), null);
  assert.equal(CF.parseTail(`a\n[postbox-thread:${T1.toUpperCase()} Subject]`), null);
  assert.deepEqual(CF.parseTail(`a\n[postbox-thread:${T1}   ]`).subjects, {});
});

test("markers inside a code block are text; after a closed block they count", () => {
  assert.equal(CF.parseTail("Example:\n```\n[cr-file:" + ID1 + "]\n```"), null);
  assert.equal(CF.parseTail("Example:\n```text\nnot closed\n[cr-file:" + ID1 + "]"), null);
  assert.equal(CF.parseTail("~~~\n[cr-file:" + ID1 + "]"), null);
  assert.deepEqual(CF.parseTail("```\ncode\n```\n[cr-file:" + ID1 + "]").files, [ID1]);
  // A shorter fence inside a longer one does not close it.
  assert.equal(CF.parseTail("````\n```\n[cr-file:" + ID1 + "]"), null);
});

test("an email-draft line among the markers stays the text's last line, so its card still draws", () => {
  const r = CF.parseTail(`Drafted.\n${ED}\n[cr-file:${ID1}]\n[postbox-thread:${T1}]`);
  assert.equal(r.text, `Drafted.\n\n${ED}`);
  assert.deepEqual(r.files, [ID1]);
  assert.equal(CF.parseTail(`Drafted.\n${ED}`), null); // the email card's own parser handles that one
});

test("main swaps [file:<path>] lines at the end (only there) for ids; raw paths never pass as page markers", () => {
  const out = CF.swapFiles("Look.\n[file:/Users/j/a b.pdf]\n[postbox-thread:" + T1 + "]\n[file:/Users/j/c.png]", (p) => `[cr-file:${p.length.toString(16).padStart(32, "0")}]`);
  assert.doesNotMatch(out, /\/Users\/j/);
  assert.deepEqual(CF.parseTail(out).threads, [T1]);
  assert.equal(CF.parseTail(out).files.length, 2);
  // Mid-reply, relative, in a fence: untouched.
  for (const s of ["[file:/Users/j/a.pdf]\nmore", "a\n[file:relative/a.pdf]", "a\n[file:~/a.pdf]", "```\n[file:/Users/j/a.pdf]"]) assert.equal(CF.swapFiles(s, () => "X"), s);
  // A page never treats a raw [file:] line as a card.
  assert.equal(CF.parseTail("a\n[file:/Users/j/a.pdf]"), null);
  // At most 20 files.
  const many = "a\n" + Array.from({ length: 25 }, (_, i) => `[file:/Users/j/${i}.txt]`).join("\n");
  assert.equal((CF.swapFiles(many, () => `[cr-file:${ID1}]`).match(/cr-file/g) || []).length, 20);
});

// ---------- the rule ----------

test("the rule: kept private (his list)", () => {
  const H = "/Users/jane", no = (rel) => fileRule(`${H}/${rel}`, { home: H });
  for (const rel of [".ssh/config", ".ssh/known_hosts", "x/.SSH/notes.txt", ".gnupg/pubring.kbx", "Library/Keychains/login.keychain-db",
    "Keychains/a.txt", ".aws/config", ".netrc", ".npmrc", "proj/.npmrc", ".pgpass", "proj/.env", "proj/.env.local", "proj/.ENV.production",
    ".claude.json", ".claude.json.backup", ".claude/.credentials.json", ".claude/auth/x.json", ".claude/statsig/token-cache", ".claude/oauth_credentials",
    ".control-room/desk-token", ".control-room/sidebar.key", ".control-room/passkeys.json", ".control-room/events/events.jsonl",
    "Library/Application Support/Google/Chrome/Default/Cookies", "Library/Application Support/Google/Chrome/Default/Login Data",
    "Library/Application Support/Slack/Local Storage/leveldb/000003.log", "Library/Cookies/Cookies.binarycookies",
    "Documents/my-secret-plan.txt", "a/api_token.txt", "a/Credentials.csv", "a/passwords.xlsx", "a/server.pem", "a/server.key",
    "a/cert.p12", "a/id_rsa.pub", "a/id_ed25519", "a/backup.pem.bak"]) {
    assert.deepEqual(no(rel), { ok: false, reason: "blocked" }, rel);
  }
});

test("the rule: allowed under home; outside home is refused", () => {
  const H = "/Users/jane", rule = (p) => fileRule(p, { home: H });
  for (const rel of ["Downloads/report.pdf", "Developer/Work/Acme Maintenance V2/docs/data-model.md", ".control-room/uploads/2026-11-06/photo.png",
    "Desktop/Screenshot 2026-11-06 at 8.01.02 AM.png", "Library/Application Support/Foo/notes.txt", ".claude/projects/x/notes.md", "env.txt", ".environment"]) {
    assert.deepEqual(rule(`${H}/${rel}`), { ok: true }, rel);
  }
  for (const p of ["/etc/passwd", "/Users/other/a.txt", "/Users/janeX/a.txt", H, `${H}/`, "relative/a.txt", "", null]) {
    assert.deepEqual(rule(p), { ok: false, reason: "outside" }, String(p));
  }
  // Not normalized: refused.
  for (const p of [`${H}/a/../.ssh/id_rsa`, `${H}/./a.txt`, `${H}//a.txt`]) assert.equal(rule(p).ok, false, p);
});

// ---------- resolving a real file ----------

test("resolveFile: symlinks can't escape home or reach a private file; .. and missing, folders, big files are refused", (t) => {
  const { home, put } = tmpHome(t);
  const ok = put("Downloads/report.pdf", "%PDF");
  const key = put(".ssh/id_ed25519", "PRIVATE");
  const outside = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "cr-out-")));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, "x.txt"), "outside");
  fs.symlinkSync(key, path.join(home, "notes.txt"));                   // to a key file
  fs.symlinkSync(path.join(outside, "x.txt"), path.join(home, "out.txt")); // out of home
  fs.symlinkSync(outside, path.join(home, "linkdir"));                  // a folder link out of home
  fs.symlinkSync(ok, path.join(home, "alias.pdf"));                     // inside, allowed
  const r = (p, o) => resolveFile(p, { home, ...o });
  assert.equal(r(ok).ok, true);
  assert.equal(r(ok).size, 4);
  assert.deepEqual(r(path.join(home, "notes.txt")), { ok: false, reason: "blocked" });
  assert.deepEqual(r(path.join(home, "out.txt")), { ok: false, reason: "outside" });
  assert.deepEqual(r(path.join(home, "linkdir", "x.txt")), { ok: false, reason: "outside" });
  assert.equal(r(path.join(home, "alias.pdf")).real, ok);
  assert.deepEqual(r(key), { ok: false, reason: "blocked" });
  assert.deepEqual(r(`${home}/Downloads/../.ssh/id_ed25519`), { ok: false, reason: "blocked" });
  assert.deepEqual(r(`${home}/Downloads/../Downloads/report.pdf`), { ok: false, reason: "blocked" }); // never resolved, refused
  assert.deepEqual(r(path.join(home, "nope.pdf")), { ok: false, reason: "missing" });
  assert.deepEqual(r(path.join(home, "Downloads")), { ok: false, reason: "notfile" });
  assert.deepEqual(r(path.join(outside, "x.txt")), { ok: false, reason: "outside" });
  assert.deepEqual(r("Downloads/report.pdf"), { ok: false, reason: "blocked" });
  assert.deepEqual(r(ok, { max: 3 }), { ok: false, reason: "toobig" });
});

// ---------- the id map ----------

test("ids: opaque and stable per path; unknown or expired ids are gone; info carries no path", (t) => {
  const { home, put } = tmpHome(t);
  const p = put("Developer/reports/q3 summary.csv", "a,b\n1,2\n");
  let now = 1000;
  const files = createChatFiles({ home, now: () => now });
  const text = `Done.\n[file:${p}]`;
  const out = files.rewrite(text);
  const id = /\[cr-file:([0-9a-f]{32})\]$/.exec(out)[1];
  assert.doesNotMatch(out, new RegExp(home.replace(/[/.]/g, "\\$&")));
  assert.equal(files.rewrite(text), out, "the same path keeps its id");
  const info = files.info(id);
  assert.deepEqual(info, { ok: true, id, name: "q3 summary.csv", ext: "csv", kind: "sheet", preview: "csv", size: 8, where: "~/…/reports", canOpen: true });
  assert.ok(!JSON.stringify(info).includes(home), "no path in the answer");
  assert.deepEqual(files.text(id), { ok: true, text: "a,b\n1,2\n", truncated: false });
  // Unknown, malformed, expired.
  assert.deepEqual(files.info("0".repeat(32)), { ok: false, id: "0".repeat(32), reason: "expired" });
  assert.deepEqual(files.info("../../etc"), { ok: false, id: null, reason: "expired" });
  now += 24 * 3600 * 1000;
  assert.equal(files.info(id).reason, "expired");
  assert.equal(files.serve(id).ok, false);
  // Named again after it expired: a new id.
  const again = /\[cr-file:([0-9a-f]{32})\]$/.exec(files.rewrite(text))[1];
  assert.notEqual(again, id);
  assert.equal(files.info(again).ok, true);
});

test("a blocked or missing file still gets an id, and its card says why; never its content", (t) => {
  const { home, put } = tmpHome(t);
  const key = put(".aws/credentials", "AKIA...");
  const files = createChatFiles({ home });
  const ids = [...files.rewrite(`x\n[file:${key}]\n[file:${home}/later.txt]\n[file:/etc/hosts]\n[file:${home}/Library]`).matchAll(/\[cr-file:([0-9a-f]{32})\]/g)].map((m) => m[1]);
  fs.mkdirSync(path.join(home, "Library"));
  assert.deepEqual(ids.map((id) => files.info(id).reason), ["blocked", "missing", "outside", "notfile"]);
  assert.equal(files.text(ids[0]).ok, false);
  assert.equal(files.serve(ids[0]).ok, false);
  assert.equal(CF.reasonWords("blocked"), "Kept private: looks like a password or key file");
  // A missing file that appears later is shown.
  put("later.txt", "hello");
  assert.equal(files.info(ids[1]).ok, true);
});

test("every use re-checks the file: moved, swapped for a symlink, or grown past the cap", (t) => {
  const { home, put } = tmpHome(t);
  const a = put("a.txt", "one"), b = put("b.txt", "two"), big = put("big.log", "12345");
  const files = createChatFiles({ home, max: 10 });
  const [ia, ib, ig] = [a, b, big].map((p) => /\[cr-file:([0-9a-f]{32})\]$/.exec(files.rewrite(`x\n[file:${p}]`))[1]);
  // a.txt becomes a symlink to b.txt: same path, a different realpath → refused.
  fs.rmSync(a); fs.symlinkSync(b, a);
  assert.deepEqual(files.info(ia), { ok: false, id: ia, reason: "changed" });
  // b.txt deleted.
  fs.rmSync(b);
  assert.equal(files.info(ib).reason, "missing");
  assert.equal(files.serve(ib).ok, false);
  fs.writeFileSync(big, "x".repeat(20));
  assert.equal(files.info(ig).reason, "toobig");
});

test("serve: headers by type; HTML and SVG as plain text; the bytes come through a descriptor", (t) => {
  const { home, put } = tmpHome(t);
  const files = createChatFiles({ home });
  const id = (rel, body) => /\[cr-file:([0-9a-f]{32})\]$/.exec(files.rewrite(`x\n[file:${put(rel, body)}]`))[1];
  const s = files.serve(id("pic.svg", "<svg onload=alert(1)>"), { download: false });
  assert.equal(s.ok, true);
  assert.equal(s.headers["Content-Type"], "text/plain; charset=utf-8");
  assert.equal(s.headers["X-Content-Type-Options"], "nosniff");
  assert.match(s.headers["Content-Security-Policy"], /^sandbox; default-src 'none'/);
  assert.equal(fs.readFileSync(s.fd, "utf8"), "<svg onload=alert(1)>");
  fs.closeSync(s.fd);
  const pdf = files.serve(id("Q3 report — final.pdf", "%PDF"));
  assert.equal(pdf.headers["Content-Type"], "application/pdf");
  assert.equal(pdf.headers["Content-Security-Policy"], undefined); // the PDF views do not load under a sandbox
  assert.equal(pdf.headers["Content-Disposition"], `inline; filename="Q3 report _ final.pdf"; filename*=UTF-8''Q3%20report%20%E2%80%94%20final.pdf`);
  fs.closeSync(pdf.fd);
  const dl = files.serve(id("page.html", "<b>"), { download: true });
  assert.match(dl.headers["Content-Disposition"], /^attachment;/);
  assert.equal(dl.headers["Content-Type"], "text/plain; charset=utf-8");
  fs.closeSync(dl.fd);
  const img = files.serve(id("a.png", "png"));
  assert.equal(img.headers["Cache-Control"], "private, max-age=300");
  fs.closeSync(img.fd);
  // A binary file has no text preview.
  assert.equal(files.text(id("data.json", Buffer.from([0x7b, 0, 0x7d]))).reason, "binary");
  assert.equal(files.text(id("x.zip", "PK")).reason, "binary");
});

test("an HTML file as the page: text/html under the seal, only for .html/.htm, never a download", (t) => {
  const { home, put } = tmpHome(t);
  const files = createChatFiles({ home });
  const id = (rel, body) => /\[cr-file:([0-9a-f]{32})\]$/.exec(files.rewrite(`x\n[file:${put(rel, body)}]`))[1];
  const close = (s) => { if (s.fd != null) fs.closeSync(s.fd); return s.headers; }; // a Page view answers a held body (its comments helper)
  const h = close(files.serve(id("report.html", "<script>1</script>"), { page: true }));
  assert.equal(h["Content-Type"], "text/html; charset=utf-8");
  assert.equal(h["Content-Security-Policy"], CF.PAGE_CSP);
  assert.equal(h["X-Content-Type-Options"], "nosniff");
  assert.equal(close(files.serve(id("old.HTM", "<b>"), { page: true }))["Content-Type"], "text/html; charset=utf-8");
  // The seal: an opaque origin (no allow-same-origin), nothing fetched, no frames, forms, workers or base.
  assert.match(CF.PAGE_CSP, /^sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline';/);
  assert.doesNotMatch(CF.PAGE_CSP, /allow-same-origin|allow-top-navigation|allow-popups|allow-forms|allow-downloads|https?:|\*|'self'|'unsafe-eval'/);
  for (const d of ["connect-src 'none'", "frame-src 'none'", "worker-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "img-src data: blob:", "font-src data:"]) assert.ok(CF.PAGE_CSP.includes(d), d);
  // Scripts off (the phone): the same seal with no script at all; who may frame it rides along only for a page.
  const still = close(files.serve(id("report.html"), { page: true, scripts: false, frameAncestors: "'none'", pageAncestors: "'self'" }));
  assert.equal(still["Content-Security-Policy"], `${CF.PAGE_CSP_STILL}; frame-ancestors 'self'`);
  assert.match(CF.PAGE_CSP_STILL, /^sandbox; default-src 'none'; script-src 'none';/);
  assert.doesNotMatch(CF.PAGE_CSP_STILL, /allow-|unsafe-inline'; style-src 'unsafe-inline'; img.*script/);
  // Never a download, never SVG, XHTML, XML or anything else: the plain answer.
  const dl = close(files.serve(id("report.html"), { page: true, download: true }));
  assert.equal(dl["Content-Type"], "text/plain; charset=utf-8");
  assert.match(dl["Content-Security-Policy"], /^sandbox; default-src 'none'/);
  for (const n of ["pic.svg", "doc.xhtml", "feed.xml", "note.txt", "a.html.txt", "page.mhtml", "x.shtml"]) {
    const o = close(files.serve(id(n, "<svg onload=alert(1)>"), { page: true, pageAncestors: "'self'", frameAncestors: "'none'" }));
    assert.equal(o["Content-Type"], "text/plain; charset=utf-8", n);
    assert.match(o["Content-Security-Policy"], /^sandbox; default-src 'none'.*frame-ancestors 'none'$/, n);
    assert.equal(CF.pageable(n), false, n);
  }
  assert.equal(CF.previewOf("a.html"), "html");
  assert.equal(files.text(id("report.html")).ok, true, "Code still reads the source");
});

test("the Mac's byte address and the frame lock: a page frame never navigates, no frame leaves for the network", () => {
  const u = `crfile://f/${ID1}`;
  assert.deepEqual(CF.crfileUrl(u), { id: ID1, download: false, page: false, thumb: false });
  assert.deepEqual(CF.crfileUrl(u + "?dl=1"), { id: ID1, download: true, page: false, thumb: false });
  assert.deepEqual(CF.crfileUrl(u + "?page=1"), { id: ID1, download: false, page: true, thumb: false });
  assert.deepEqual(CF.crfileUrl(u + "?thumb=1"), { id: ID1, download: false, page: false, thumb: true });
  for (const bad of [u + "?page=1&dl=1", u + "?page=2", u + "?thumb=2", u + "?thumb=1&dl=1", u + "#x", u + "/", "crfile://g/" + ID1, "crfile://f/" + ID1.toUpperCase(), "https://f/" + ID1, "", null, u + "?page=1\n"]) assert.equal(CF.crfileUrl(bad), null, String(bad));
  // A frame's first load (from "") and a PDF's own viewer are allowed; a page frame goes nowhere, not even to another file.
  assert.equal(CF.frameNavOk("", u + "?page=1"), true);
  assert.equal(CF.frameNavOk("", u), true);
  assert.equal(CF.frameNavOk(u, "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html"), true);
  assert.equal(CF.frameNavOk(u, "about:blank"), true);
  for (const to of [`crfile://f/${ID2}`, `crfile://f/${ID2}?page=1`, u + "?page=1", "about:blank", "https://example.com/", "http://127.0.0.1:4180/", "file:///etc/passwd", "data:text/html,x", "javascript:1", ""]) {
    assert.equal(CF.frameNavOk(u + "?page=1", to), false, to);
  }
  for (const to of ["https://example.com/", "http://127.0.0.1:4180/", "file:///etc/passwd", "data:text/html,x", "blob:null/1", "about:srcdoc", "", null]) assert.equal(CF.frameNavOk("", to), false, String(to));
  // Main uses both, on its window and its protocol; the session is proxied to the sink before a page is served.
  const main = read("main/main.js");
  assert.match(main, /on\("will-frame-navigate", \(e\) => \{ if \(!e\.isMainFrame && !CRFiles\.frameNavOk\(e\.frame \? e\.frame\.url : "", e\.url\)\) e\.preventDefault\(\); \}\)/);
  assert.match(main, /setWebRTCIPHandlingPolicy\("disable_non_proxied_udp"\)/);
  assert.match(main, /setProxy\(\{ mode: "fixed_servers", proxyRules: `http:\/\/127\.0\.0\.1:\$\{sink\.address\(\)\.port\}`, proxyBypassRules: "<-loopback>" \}\)/);
  assert.match(main, /chatFiles\.serve\(u\.id, \{ download: u\.download, page: u\.page && pageSeal \}\)/);
  assert.ok(main.indexOf("pageSeal = devSnapshot.snapshotMode() ? true : await sealNetwork();") < main.indexOf('protocol.handle("crfile"'), "sealed before the protocol answers");
});

test("the viewer draws an HTML file as a sealed frame with Page | Code; the mail sidebar's door shows the source only", () => {
  const page = read("renderer/files.js");
  // Every frame the viewer makes for a page: its own scripts (both doors, ruled 2026-12-11), never allow-same-origin or any other power.
  const frames = page.match(/<iframe class="fv-page"[^>]*>/g);
  assert.deepEqual(frames, ['<iframe class="fv-page" sandbox="allow-scripts" referrerpolicy="no-referrer" src="${fcUrl(id, false, true)}" title="${esc(i.name)}">']);
  assert.doesNotMatch(page, /allow-same-origin|allow-top-navigation|allow-popups|allow-forms|srcdoc/);
  assert.match(page, /const fvPages = \(i\) => !!i && i\.preview === "html" && !window\.CR_MAIL_DOOR;/);
  assert.match(page, /data-fv-view="page" aria-pressed="\$\{!v\.code\}">Page<\/button>/);
  assert.match(page, /data-fv-view="code" aria-pressed="\$\{v\.code\}">Code<\/button>/);
  assert.match(page, /\(dl \? "\?dl=1" : page \? "\?page=1" : thumb \? "\?thumb=1" : ""\)/);
  assert.doesNotMatch(page, /Scripts are off on the phone/);
  // The mail door's own byte address never asks for a page.
  // (An add-on file the shared copy does not carry: found by its ending, checked where it exists.)
  const deskDir = path.join(__dirname, "..", "src", "addons", "desk");
  const mailFiles = fs.existsSync(deskDir) ? fs.readdirSync(deskDir).filter((n) => /-files\.js$/.test(n)) : [];
  for (const n of mailFiles) assert.doesNotMatch(read("addons/desk/" + n), /page/);
});

test("the Mac's buttons take an id: Open refuses what would run something; Show in Finder and Save a copy use the realpath", async (t) => {
  const { home, put } = tmpHome(t);
  const opened = [], shown = [];
  const dest = path.join(home, "Saved", "copy.pdf");
  fs.mkdirSync(path.dirname(dest));
  const files = createChatFiles({ home, shell: { openPath: async (p) => { opened.push(p); return ""; }, showItemInFolder: (p) => shown.push(p) },
    pickSave: async () => dest });
  const id = (p) => /\[cr-file:([0-9a-f]{32})\]$/.exec(files.rewrite(`x\n[file:${p}]`))[1];
  const pdf = put("r.pdf", "%PDF"), cmd = put("run.command", "rm -rf ~"), exe = put("tool", "bin");
  fs.chmodSync(exe, 0o755);
  assert.deepEqual(await files.open(id(pdf)), { ok: true });
  assert.deepEqual(opened, [pdf]);
  for (const p of [cmd, exe]) {
    assert.equal((await files.open(id(p))).ok, false);
    assert.equal(files.info(id(p)).canOpen, false);
  }
  assert.equal(opened.length, 1);
  assert.deepEqual(await files.reveal(id(pdf)), { ok: true });
  assert.deepEqual(shown, [pdf]);
  assert.deepEqual(await files.saveCopy(id(pdf)), { ok: true });
  assert.equal(fs.readFileSync(dest, "utf8"), "%PDF");
  assert.equal((await files.open("0".repeat(32))).ok, false);
});

test("Save to Downloads: a copy without a dialog, never over a file there; the answer names it, never a path", async (t) => {
  const { home, put } = tmpHome(t);
  const dl = path.join(home, "Downloads");
  fs.mkdirSync(dl);
  const files = createChatFiles({ home, downloadsDir: () => dl });
  const id = (p) => /\[cr-file:([0-9a-f]{32})\]$/.exec(files.rewrite(`x\n[file:${p}]`))[1];
  const pdf = put("r.pdf", "%PDF");
  fs.writeFileSync(path.join(dl, "r.pdf"), "his own");
  assert.deepEqual(await files.saveToDownloads(id(pdf)), { ok: true, savedAs: "r (2).pdf" });
  assert.deepEqual(await files.saveToDownloads(id(pdf)), { ok: true, savedAs: "r (3).pdf" });
  assert.equal(fs.readFileSync(path.join(dl, "r.pdf"), "utf8"), "his own");
  assert.equal(fs.readFileSync(path.join(dl, "r (2).pdf"), "utf8"), "%PDF");
  assert.equal((await files.saveToDownloads("0".repeat(32))).ok, false);
  assert.equal((await createChatFiles({ home }).saveToDownloads("0".repeat(32))).ok, false);
});

// ---------- the pages see ids only ----------

test("no path reaches a page: main rewrites before keeping an item; the page files hold no path calls", () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");
  const main = read("main/main.js");
  // The swap is the first thing done to an item (before the flush watch, search, previews, drafts and the send).
  const i = main.indexOf("item.text = chatFiles.rewrite(item.text, item.cwd)");
  assert.ok(i > 0);
  for (const later of ["flushWatch.item(key, item)", "chat.item(key, item)", "added.push(item)"]) assert.ok(main.indexOf(later, i) > i, later);
  // The doors take ids: the preload and the phone routes name no path argument for files.
  const preload = read("main/preload.js");
  for (const ch of ["cr:file-info", "cr:file-text", "cr:file-open", "cr:file-reveal", "cr:file-save", "cr:file-download"]) assert.match(preload, new RegExp(`\\(id\\) => ipcRenderer\\.invoke\\("${ch}", id\\)`));
  const { ROUTES } = require("../src/main/phone/routes");
  for (const n of ["fileInfo", "fileText"]) {
    assert.deepEqual(ROUTES[n].args([ID1]), [ID1]);
    assert.equal(ROUTES[n].args(["/Users/jane/a.txt"]), null);
  }
  for (const n of ["fileOpen", "fileReveal", "fileSave", "fileDownload", "mailThreadOpen"]) assert.equal(ROUTES[n], undefined, `${n} is the Mac's only`);
  // The page renders by id and builds its URLs from the id alone.
  const page = read("renderer/files.js");
  assert.match(page, /crfile:\/\/f\/\$\{id\}/);
  assert.match(page, /\/api\/file\/\$\{id\}/);
});

// ---------- small shapes ----------

test("names, sizes, folders, kinds, CSV and the mail app's link", () => {
  assert.equal(CF.midName("short.pdf"), "short.pdf");
  const m = CF.midName("a-very-long-quarterly-owner-distribution-report-final-v2.xlsx", 30);
  assert.equal(m.length, 30);
  assert.ok(m.startsWith("a-very-long") && m.endsWith("final-v2.xlsx") && m.includes("…"), m);
  assert.deepEqual([0, 900, 1536, 10 << 20, 3.5 * (1 << 30)].map(CF.fmtSize), ["0 B", "900 B", "1.5 KB", "10 MB", "3.5 GB"]);
  const H = "/Users/j";
  assert.deepEqual([`${H}/a.txt`, `${H}/Downloads/a.txt`, `${H}/x/y/reports/a.txt`, "/tmp/a.txt"].map((p) => CF.shortDir(p, H)), ["~", "~/Downloads", "~/…/reports", "/tmp"]);
  assert.deepEqual(["a.PNG", "b.pdf", "c.xlsx", "d.docx", "e.log", "f.zip", "g.bin", "noext"].map(CF.kindOf), ["image", "pdf", "sheet", "doc", "text", "archive", "other", "other"]);
  assert.deepEqual(["a.png", "b.pdf", "c.md", "d.csv", "e.json", "f.html", "g.docx"].map(CF.previewOf), ["image", "pdf", "markdown", "csv", "text", "html", "none"]);
  assert.equal(CF.mimeOf("x.svg"), "text/plain; charset=utf-8");
  assert.equal(CF.mimeOf("x.bin"), "application/octet-stream");
  assert.deepEqual(CF.csvRows('a,"b,c"\n"say ""hi""",2\r\n3,"multi\nline"').rows, [["a", "b,c"], ['say "hi"', "2"], ["3", "multi\nline"]]);
  const big = CF.csvRows(Array.from({ length: 600 }, (_, i) => `${i},x`).join("\n"));
  assert.equal(big.rows.length, 500);
  assert.equal(big.more, true);
  assert.equal(CF.mailAppUrl(T1), `postbox://app.example/#c/${T1}`);
  assert.equal(CF.mailWebUrl(T1), `https://mail.example/#c/${T1}`);
  assert.equal(CF.mailAppName(), "Postbox");
  for (const bad of [T1.toUpperCase(), `${T1}/x`, "javascript:alert(1)", "", null]) { assert.equal(CF.mailAppUrl(bad), null, String(bad)); assert.equal(CF.mailWebUrl(bad), null, String(bad)); }
});

test("a reply's files as one card: its header, total size, Download all's words and when the phone can share them all", () => {
  const img = (size) => ({ ok: true, preview: "image", size }), pdf = (size) => ({ ok: true, preview: "pdf", size });
  assert.deepEqual(CF.groupWords([img(1024), img(2048), img(1024)]), { title: "3 images", size: "4 KB" });
  assert.deepEqual(CF.groupWords([img(1024), pdf(1024)]), { title: "2 files", size: "2 KB" });
  // One still loading, or one that can't be shown: "files", and the size counts only the readable ones.
  assert.deepEqual(CF.groupWords([img(1024), undefined]), { title: "2 files", size: "1 KB" });
  assert.deepEqual(CF.groupWords([img(1024), { ok: false, reason: "blocked" }]), { title: "2 files", size: "1 KB" });
  assert.deepEqual(CF.groupWords([undefined, undefined]), { title: "2 files", size: "" });
  assert.equal(CF.savedAllWords(3, 3), "Saved 3 files to Downloads");
  assert.equal(CF.savedAllWords(1, 1), "Saved 1 file to Downloads");
  assert.equal(CF.savedAllWords(2, 4, "Not found"), "Saved 2 of 4. Not found");
  assert.equal(CF.savedAllWords(0, 2), "Saved 0 of 2. That didn't work.");
  const MB = 1 << 20;
  assert.equal(CF.shareAllFits([10 * MB, 20 * MB]), true);
  assert.equal(CF.shareAllFits([26 * MB]), false, "one over 25 MB");
  assert.equal(CF.shareAllFits([25 * MB, 25 * MB, 25 * MB, 25 * MB, MB]), false, "together over 100 MB");
  assert.equal(CF.shareAllFits([]), false);
});

test("no mail add-on: a thread or email-draft line is plain text, and nothing links; a bad definition is none", () => {
  try {
    assert.equal(CF.setMailApp(null), null);
    assert.equal(CF.parseTail(`a\n[postbox-thread:${T1}]`), null);
    assert.deepEqual(CF.parseTail(`a\n${ED}\n[cr-file:${ID1}]`), { text: `a\n${ED}`, files: [ID1], threads: [], subjects: {} }, "the draft line is the reply's own words now");
    assert.equal(CF.mailAppUrl(T1), null); assert.equal(CF.mailWebUrl(T1), null); assert.equal(CF.mailAppName(), "");
    for (const bad of [undefined, "postbox", {}, { ...POSTBOX, word: "Post box" }, { ...POSTBOX, word: "a|b" }, { ...POSTBOX, name: "<b>" }, { ...POSTBOX, name: "" },
      { ...POSTBOX, app: "javascript://x/" }, { ...POSTBOX, app: "postbox:x" }, { ...POSTBOX, app: 'postbox://x/"><' }, { ...POSTBOX, web: "http://mail.example/#c/" }, { ...POSTBOX, web: 7 }])
      assert.equal(CF.mailAppFrom(bad), null, JSON.stringify(bad));
    assert.deepEqual(CF.mailAppFrom({ ...POSTBOX, extra: 1 }), POSTBOX, "only the four parts are kept");
    // Another app's word is not this one's marker.
    CF.setMailApp({ ...POSTBOX, word: "other" });
    assert.equal(CF.parseTail(`a\n[postbox-thread:${T1}]`), null);
    assert.deepEqual(CF.parseTail(`a\n[other-thread:${T1}]`).threads, [T1]);
  } finally { CF.setMailApp(POSTBOX); }
});

test("Open in the mail app on the Mac: a strict lowercase uuid, through openExternal only", async () => {
  const { createStateApi } = require("../src/main/state-api");
  const opened = [];
  const api = createStateApi({ openExternal: async (u) => { opened.push(u); } });
  assert.deepEqual(await api.mailThreadOpen(T1), { ok: true });
  for (const bad of [T1.toUpperCase(), `${T1}#x`, "https://evil.example", 42]) assert.equal((await api.mailThreadOpen(bad)).ok, false);
  assert.deepEqual(opened, [`postbox://app.example/#c/${T1}`]);
  CF.setMailApp(null);
  try { assert.deepEqual(await api.mailThreadOpen(T1), { ok: false, error: "Not a mail thread." }, "no mail add-on: nothing opens"); }
  finally { CF.setMailApp(POSTBOX); }
  // No files module: answers off, never throws.
  assert.equal((await api.fileInfo(ID1)).ok, false);
});

test("the command-line tools' sign-in folders are kept private too", () => {
  const { fileRule } = require("../src/lib/fileallow");
  const home = "/Users/x";
  for (const p of ["/Users/x/.config/gh/hosts.yml", "/Users/x/.docker/config.json", "/Users/x/.kube/config",
    "/Users/x/.config/gcloud/application_default_credentials.json", "/Users/x/.azure/msal_token_cache.json"]) {
    assert.deepEqual(fileRule(p, { home }), { ok: false, reason: "blocked" }, p);
  }
  assert.deepEqual(fileRule("/Users/x/Developer/report.pdf", { home }), { ok: true });
});

// ---------- his own attachments (his ask 2026-12-01 11:23 AM CST: thumbnails in his bubble, not the path text) ----------

test("his attachments: trailing uploads paths are the block; anything else stays his words", () => {
  const up = "/Users/x/.control-room/uploads/2026-12-01";
  const t = `look at these\n\n${up}/a.png\n${up}/b.pdf`;
  assert.deepEqual(CF.hisTail(t), { text: "look at these", items: [{ path: `${up}/a.png` }, { path: `${up}/b.pdf` }] });
  assert.deepEqual(CF.hisTail(`${up}/a.png`), { text: "", items: [{ path: `${up}/a.png` }] }, "attachments only");
  assert.equal(CF.hisTail("see /Users/x/Downloads/a.png"), null);
  assert.equal(CF.hisTail("words\n\n/Users/x/Downloads/a.png"), null, "a path outside uploads is his own typing");
  assert.equal(CF.hisTail(`${up}/a.png\nand then words`), null, "only the END of the message");
  const id = "0123456789abcdef0123456789abcdef";
  assert.deepEqual(CF.hisTail(`hi\n\n[cr-file:${id}]\n${up}/b.pdf`), { text: "hi", items: [{ id }, { path: `${up}/b.pdf` }] });
  assert.equal(CF.swapHis(t, (p) => (p.endsWith("a.png") ? "[cr-file:" + id + "]" : null)), `look at these\n\n[cr-file:${id}]\n${up}/b.pdf`);
  assert.equal(CF.swapHis("no files", () => "x"), "no files");
});

test("his attachments: main gives an id only to a file inside the uploads folder, and no path stays in his text", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-his-")));
  const day = path.join(home, ".control-room", "uploads", "2026-12-01");
  fs.mkdirSync(day, { recursive: true });
  fs.writeFileSync(path.join(day, "a.png"), "png");
  fs.writeFileSync(path.join(home, "other.png"), "png");
  const files = createChatFiles({ home, uploads: path.join(home, ".control-room", "uploads") });
  const out = files.rewriteHis(`here\n\n${day}/a.png`);
  const m = /^here\n\n\[cr-file:([0-9a-f]{32})\]$/.exec(out);
  assert.ok(m, out);
  assert.equal(files.info(m[1]).name, "a.png");
  assert.equal(files.idFor(`${day}/a.png`), m[1], "the attach answer and the transcript give one id");
  assert.equal(files.idFor(path.join(home, "other.png")), null);
  assert.equal(files.idFor(`${day}/../../../other.png`), null);
  assert.equal(files.idFor(`"${day}/a.png"`), null);
  const typed = `here\n\n${home}/other.png`;
  assert.equal(files.rewriteHis(typed), typed);
  assert.deepEqual(CF.hisTail(out), { text: "here", items: [{ id: m[1] }] });
});

test("his long message: the pointer line shows as the file's text, only for a message*.txt inside uploads", () => {
  const LongMsg = require("../src/lib/longmsg");
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-long-")));
  const day = path.join(home, ".control-room", "uploads", "2026-12-20");
  fs.mkdirSync(day, { recursive: true });
  const body = "w".repeat(1300) + "\n\n" + path.join(day, "a.png");
  fs.writeFileSync(path.join(day, "message.txt"), body);
  fs.writeFileSync(path.join(day, "a.png"), "png");
  fs.writeFileSync(path.join(day, "notes.txt"), body);
  const files = createChatFiles({ home, uploads: path.join(home, ".control-room", "uploads") });
  const out = files.rewriteHis(LongMsg.pointer("", body.length, path.join(day, "message.txt")));
  assert.ok(out.startsWith("w".repeat(1300) + "\n\n[cr-file:"), out.slice(1290));
  assert.ok(!out.includes(home), "no path left in his text");
  const other = LongMsg.pointer("", body.length, path.join(day, "notes.txt"));
  assert.ok(!files.rewriteHis(other).includes("w".repeat(10)), "only a message*.txt is opened");
});

test("a moved Mac: messages and attachments from before the move, named by the old folder, and new ones read alike", () => {
  const LongMsg = require("../src/lib/longmsg");
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-moved-")));
  const day = path.join(home, ".switchboard", "uploads", "2026-12-29"), old = path.join(home, ".control-room", "uploads", "2026-12-29");
  fs.mkdirSync(day, { recursive: true });
  fs.symlinkSync(path.join(home, ".switchboard"), path.join(home, ".control-room"));
  const body = "w".repeat(1955);
  fs.writeFileSync(path.join(day, "message-5.txt"), body);
  fs.writeFileSync(path.join(day, "a.png"), "png");
  const files = createChatFiles({ home, uploads: path.join(home, ".switchboard", "uploads") });
  for (const d of [old, day]) {
    assert.equal(files.rewriteHis(LongMsg.pointer("", body.length, path.join(d, "message-5.txt"))), body, d);
    assert.match(files.rewriteHis(`look\n\n${d}/a.png`), /^look\n\n\[cr-file:[0-9a-f]{32}\]$/, d);
  }
  assert.equal(files.idFor(`${old}/a.png`), files.idFor(`${day}/a.png`), "one file, one id");
  assert.equal(files.idFor(`${old}/../../../x.png`), null);
  const gone = files.rewriteHis(LongMsg.pointer("", 1955, path.join(old, "message-9.txt")));
  assert.match(gone, /^You sent a long message\n\n\[cr-file:[0-9a-f]{32}\]$/);
  assert.equal(files.rewriteHis(LongMsg.pointer("", 1955, "/Users/other/.switchboard/uploads/2026-12-29/message.txt")), "You sent a long message");
});

// ---------- files named, not sent ----------

test("named files: a link to a local file or a whole path in a code span, looked-at kinds only, nothing inside code", () => {
  const o = { cwd: "/u/proj", home: "/u" };
  assert.deepEqual(CF.namedFiles("See [the report](tmp/r.pdf) and `~/a b/x.html`.", o), ["/u/proj/tmp/r.pdf", "/u/a b/x.html"]);
  assert.deepEqual(CF.namedFiles("[fold](src/lib/fold.js) and `src/lib/fold.js`", o), [], "a source file is no card");
  assert.deepEqual(CF.namedFiles("![pic](a.png)", o), [], "a picture is already drawn");
  assert.deepEqual(CF.namedFiles("`ls -la` `r.pdf` [w](https://x.example/a.pdf)", o), [], "a command, a bare name, a web link");
  assert.deepEqual(CF.namedFiles("`tmp/r.pdf` [again](tmp/r.pdf) [abs](/u/proj/tmp/r.pdf)", o), ["/u/proj/tmp/r.pdf"], "each once");
  assert.deepEqual(CF.namedFiles("```\n`in/fence.pdf`\n```\n    `ind/ent.pdf`\n\t[t](tab/x.pdf)\n~~~sh\n[x](in/tilde.pdf)\n~~~\n`out/side.csv`", o), ["/u/proj/out/side.csv"]);
  assert.deepEqual(CF.namedFiles("words\n```\n`open/fence.pdf`", o), []);
  assert.deepEqual(CF.namedFiles('[t](<tmp/a b.pdf> "title") [u](tmp/c.PDF "t")', o), ["/u/proj/tmp/a b.pdf", "/u/proj/tmp/c.PDF"]);
  assert.equal(CF.NAMED_MAX, 6);
  assert.equal(CF.namedFiles(Array.from({ length: 9 }, (_, i) => `\`tmp/f${i}.pdf\``).join(" "), o).length, 6);
  assert.deepEqual(CF.namedFiles("`tmp/r.pdf`", {}), [], "a relative path with no folder");
  for (const t of [null, 7, "", "plain words tmp/r.pdf"]) assert.deepEqual(CF.namedFiles(t, o), []);
});

test("named files: their lines go after the reply's other markers and before a sign-off, which stays last", () => {
  const A = `[cr-file:${ID1}]`, B = `[cr-file:${ID2}]`;
  assert.equal(CF.addRefs("words", [A]), `words\n\n${A}`);
  assert.equal(CF.addRefs("words\n\nReady to clear.", [A]), `words\n\n${A}\n\nReady to clear.`);
  assert.equal(CF.addRefs(`words\n\n${B}`, [A]), `words\n\n${B}\n${A}`);
  assert.equal(CF.addRefs(`words\n\n${B}\nReady to clear.`, [A]), `words\n\n${B}\n${A}\n\nReady to clear.`);
  assert.equal(CF.addRefs("words\n```\nopen", [A]), "words\n```\nopen", "a reply ending inside an open fence is unchanged");
  assert.equal(CF.addRefs("words", []), "words");
  assert.equal(CF.addRefs("words", ["[file:/etc/hosts]", "junk"]), "words", "only main's own markers");
  assert.deepEqual(CF.parseTail(CF.addRefs("words\n\nReady to clear.", [A, B])).files, [ID1, ID2]);
});

test("main gives a named file its card only when it exists, is allowed and is not already a card or a picture of the reply", (t) => {
  const { home, put } = tmpHome(t);
  const cwd = path.join(home, "proj");
  const pdf = put("proj/tmp/report.pdf"), sent = put("proj/tmp/sent.csv", "a\n");
  put("proj/tmp/shot.png"); put("proj/src/fold.js"); put(".aws/secret.pdf");
  const files = createChatFiles({ home });
  const ids = (out) => [...out.matchAll(/\[cr-file:([0-9a-f]{32})\]/g)].map((m) => m[1]);
  // one named file → one card line at the end; the reply's words stay as written
  let out = files.rewrite("Wrote [the report](tmp/report.pdf).", cwd);
  assert.match(out, /^Wrote \[the report\]\(tmp\/report\.pdf\)\.\n\n\[cr-file:[0-9a-f]{32}\]$/);
  assert.equal(files.info(ids(out)[0]).name, "report.pdf");
  assert.equal(ids(files.rewrite(`x\n[file:${pdf}]`))[0], ids(out)[0], "the same file, the same id");
  // missing, refused, a source file: nothing added
  for (const text of ["See `tmp/gone.pdf`.", `See \`${home}/.aws/secret.pdf\`.`, "See [fold](src/fold.js).", "See `/etc/hosts.pdf`."])
    assert.equal(files.rewrite(text, cwd), text, text);
  // already sent, or drawn as a picture: no second card
  out = files.rewrite(`Saved \`tmp/sent.csv\`.\n\n[file:${sent}]`, cwd);
  assert.equal(ids(out).length, 1);
  out = files.rewrite("![shot](tmp/shot.png)\n\nSee `tmp/shot.png` and `tmp/report.pdf`.", cwd);
  assert.equal(ids(out).filter((id) => files.info(id).name === "shot.png").length, 0, "the picture is drawn in place: no card");
  assert.equal(ids(out).filter((id) => files.info(id).name === "report.pdf").length, 1);
  assert.equal(new Set(ids(out)).size, ids(out).length, "no id twice");
  // a sign-off stays the last line; an open fence gets nothing; no path of the home reaches the page from the added line
  out = files.rewrite("Done: `tmp/report.pdf`\n\nReady to clear.", cwd);
  assert.match(out, /\n\[cr-file:[0-9a-f]{32}\]\n\nReady to clear\.$/);
  const open = "Done: `tmp/report.pdf`\n```\nstill typing";
  assert.equal(files.rewrite(open, cwd), open);
  assert.equal(files.rewrite(7, cwd), 7);
});

test("his PDF, doc or sheet: a first-page picture from Quick Look, kept per file version; anything else or a failure: none", async (t) => {
  const { home, put } = tmpHome(t);
  const pdf = put("Developer/reports/scan.pdf", "%PDF-1.4 x"), txt = put("Developer/reports/notes.txt", "hi");
  const calls = [];
  let answer = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const files = createChatFiles({ home, thumbnail: async (p) => { calls.push(p); return answer; } });
  const idOf = (p) => /\[cr-file:([0-9a-f]{32})\]$/.exec(files.rewrite(`x\n[file:${p}]`))[1];
  const a = await files.serveThumb(idOf(pdf));
  assert.equal(a.ok, true);
  assert.equal(a.headers["Content-Type"], "image/jpeg");
  assert.equal(a.headers["X-Content-Type-Options"], "nosniff");
  assert.match(a.headers["Content-Security-Policy"], /^sandbox; default-src 'none'$/);
  assert.equal(a.headers["Cache-Control"], "private, max-age=300");
  assert.deepEqual(a.body, answer);
  await files.serveThumb(idOf(pdf));
  assert.equal(calls.length, 1, "the same version is drawn once");
  assert.deepEqual(await files.serveThumb(idOf(txt)), { ok: false, reason: "binary" }, "a text file has no first-page picture");
  assert.equal(calls.length, 1);
  assert.equal((await files.serveThumb("0".repeat(32))).reason, "expired");
  // Quick Look has nothing: no answer, and it is asked again next time (a failure is never kept).
  const doc = put("Developer/reports/memo.docx", "PK");
  answer = null;
  assert.equal((await files.serveThumb(idOf(doc))).ok, false);
  answer = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  assert.equal((await files.serveThumb(idOf(doc))).ok, true);
  assert.equal(CF.thumbable("a.PDF"), true);
  assert.equal(CF.thumbable("a.xlsx"), true);
  assert.equal(CF.thumbable("a.png"), false);
  assert.equal(CF.thumbable("a.zip"), false);
  // No drawer (a test or snapshot Mac): none.
  assert.equal((await createChatFiles({ home }).serveThumb(idOf(pdf))).ok, false);
});
