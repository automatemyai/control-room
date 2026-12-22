"use strict";
// Pair a Mac on the neutral page (SPEC "Phone pairing redesign", step 3): the pairing code's fragment, the network
// rule, the per-Mac token key (lib/phonemacs.js), and the page's own parts (phone/pair.js, phone/resign.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const M = require("../src/lib/phonemacs");

const frag = (o) => "#pair=" + Buffer.from(JSON.stringify(o)).toString("base64url");

test("a pairing fragment gives the Mac's host and code, nothing else passes", () => {
  assert.deepEqual(M.parsePair(frag({ h: "Desk.Example.ts.net", c: "abcd2345" })), { host: "desk.example.ts.net", code: "ABCD2345" });
  // The whole scanned address works too (the QR holds the page URL).
  assert.deepEqual(M.parsePair("https://automatemyai.github.io/control-room/app/" + frag({ h: "desk.example.ts.net", c: "ABCD2345" })),
    { host: "desk.example.ts.net", code: "ABCD2345" });
  for (const bad of [frag({ h: "desk.example.com", c: "ABCD2345" }), frag({ h: "example.ts.net", c: "ABCD2345" }),
    frag({ h: "desk.example.ts.net", c: "ABCD0123" }), frag({ h: "desk.example.ts.net" }), "#pair=%%%", "", null, "#other=1"]) {
    assert.equal(M.parsePair(bad), null, String(bad));
  }
});

test("pages mode calls only Macs of the first Mac's tailnet; each token has its own key", () => {
  assert.equal(M.pagesAllowed("laptop.example.ts.net", "example.ts.net"), true);
  assert.equal(M.pagesAllowed("laptop.tail1234.ts.net", "example.ts.net"), false);
  assert.equal(M.pagesAllowed("laptop.example.ts.net", ""), false);
  assert.equal(M.pagesAllowed("evil.com", "example.ts.net"), false);
  assert.equal(M.tokenKey("Desk.Example.ts.net"), "cr.phone.token.desk.example.ts.net");
  assert.ok(M.TOKEN_RE.test("a".repeat(64)) && !M.TOKEN_RE.test("a".repeat(63)) && !M.TOKEN_RE.test("A".repeat(64)));
});

const SRC = (f) => fs.readFileSync(path.join(__dirname, "..", "src", "phone", f), "utf8");

test("pair.js is inert off the neutral page and never signs in right after making the passkey", () => {
  const s = SRC("pair.js");
  assert.match(s, /if \(!m \|\| !m\.pages \|\| !M\) return;/);
  assert.doesNotMatch(s, /startAuthentication/); // the 12-22 probe: iOS can miss a key 1Password just saved
  assert.match(s, /crNet\(host, "\/auth\/register"/);
  // The first Mac sets the network only when none is kept; the token is kept under that Mac's key.
  assert.match(s, /if \(!tailnet\) keep\(M\.K\.tailnet, M\.tailnetOf\(p\.host\)\)/);
  assert.match(s, /keep\(M\.tokenKey\(p\.host\), done\.token\)/);
});

test("resign.js on the neutral page keeps the Mac's new token and retries Face ID once", () => {
  const s = SRC("resign.js");
  assert.match(s, /if \(pages\(\)\) keepToken\(done && done\.token\)/);
  assert.match(s, /if \(!pages\(\) \|\| !e \|\| e\.name !== "NotAllowedError"\) throw e;/);
  assert.match(s, /window\.crNet\(B \? m\.view : "", "\/auth\/login", init\)/);
});
