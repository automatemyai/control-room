"use strict";
// Unlisted Chrome (SPEC "Browser live view › Unlisted Chrome"): an automation Chrome no registry entry covers is listed
// with its memory and age; his own Chrome, helpers and covered Chromes never are.
const test = require("node:test");
const assert = require("node:assert/strict");
const U = require("../src/lib/unlisted");

const CH = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PW = "/Users/x/Library/Caches/ms-playwright/chromium_headless_shell-1200/chrome-mac/headless_shell";
const ps = [
  `  100     1  200000  2-03:04:05 ${CH}`,                                                         // his own Chrome
  `  101   100   50000       10:00 ${CH} Helper --type=renderer`,
  `  200     1  300000    01:02:03 ${CH} --user-data-dir=/Users/x/.acme-chrome/my profile --remote-debugging-port=0 --no-startup-window`,
  `  201   200  100000    01:02:00 ${CH} Helper (Renderer) --type=renderer --user-data-dir=/Users/x/.acme-chrome/my profile`,
  `  202   201   10240       59:00 /some/child`,
  `  300   299  102400       05:00 ${PW} --headless --user-data-dir=/var/folders/ab/T/playwright_chromiumdev_profile-XyZ --remote-debugging-pipe`,
  `  400   399  102400       00:40 ${CH} --user-data-dir=/Users/x/.acme-chrome/held`,               // covered by its parent
  `  500     1  102400       00:40 ${CH} --user-data-dir=/Users/x/.acme-chrome/ledgerly/`,          // covered by its profile
  `  600     1  102400       00:40 /Applications/Slack.app/Contents/MacOS/Slack --user-data-dir=/x`, // not Chrome
  "garbage line",
].join("\n");

test("lists only automation Chromes no entry covers, oldest first, with tree memory", () => {
  const out = U.unlistedChromes(ps, [{ pid: 399, profileDir: "/elsewhere" }, { pid: 1, profileDir: "/Users/x/.acme-chrome/ledgerly" }].map((e, i) => (i === 1 ? { pid: 77, profileDir: e.profileDir } : e)));
  assert.deepEqual(out.map((u) => u.pid), [200, 300]);
  assert.equal(out[0].profile, "my profile"); assert.equal(out[0].headless, false);
  assert.equal(out[0].mb, Math.round((300000 + 100000 + 10240) / 1024));
  assert.equal(out[0].ageSecs, 3723);
  assert.equal(out[1].profile, "temporary"); assert.equal(out[1].headless, true);
});

test("no entries, bad input and a parent loop never throw", () => {
  assert.deepEqual(U.unlistedChromes("", []), []);
  assert.deepEqual(U.unlistedChromes(null, null), []);
  const loop = `  10 11 1 00:01 ${CH} --headless\n  11 10 1 00:01 /x`;
  assert.equal(U.unlistedChromes(loop, []).length, 1);
});

test("etime and age words", () => {
  assert.equal(U.etimeSecs("00:40"), 40); assert.equal(U.etimeSecs("1-00:00:00"), 86400); assert.equal(U.etimeSecs("x"), null);
  assert.equal(U.ageWords(40), "40 s"); assert.equal(U.ageWords(600), "10 min"); assert.equal(U.ageWords(7200), "2 h"); assert.equal(U.ageWords(null), "");
});

test("a flag value keeps spaces up to the next flag", () => {
  assert.equal(U.flagOf("x --user-data-dir=/a b/c --foo", "user-data-dir"), "/a b/c");
  assert.equal(U.flagOf("x --foo", "user-data-dir"), null);
});
