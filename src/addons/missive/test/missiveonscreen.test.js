"use strict";
// The Mac's Inbox entry steps aside while Missive is on the current desktop (SPEC "Inbox" › Missive on screen): the
// window list's output → present (layer-0 Missive only; garbage → not present), the hide decision (setting, pane
// open), main's poller (Mac only, only while a window is visible and the setting on, one run at a time, an error →
// not present). The Inbox entry that steps aside is its add-on's.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const M = require("../lib-onscreen");
const { createMissiveOnScreen } = require("../missiveonscreen");

const SRC = path.join(__dirname, "..", "..", "..");
const read = (p) => fs.readFileSync(path.join(SRC, p), "utf8");
// Measured 2026-11-06 on his Mac (owner names and layers only).
const LIVE = '[["Window Server",24],["Control Room",0],["Missive",0],["Notification Center",-2147483601]]\n';

test("present: a layer-0 Missive window only; other layers, other apps and garbage are not present", () => {
  assert.equal(M.present(LIVE), true);
  assert.equal(M.present('[["Control Room",0],["Finder",0]]'), false);
  assert.equal(M.present('[["Missive",3]]'), false, "a Missive panel or menu above the normal layer does not count");
  assert.equal(M.present('[["missive",0]]'), false, "the owner name exactly");
  for (const bad of [undefined, null, "", "{", "null", "{}", '"Missive"', '[["Missive","0"]]', "[[0,\"Missive\"]]", "[null]", "execution error: -1743"]) {
    assert.equal(M.present(bad), false, String(bad));
  }
});

test("hide: setting on (absent = on), Missive present, and the Inbox pane not open", () => {
  assert.equal(M.hide({ setting: undefined, present: true, paneOpen: false }), true);
  assert.equal(M.hide({ setting: true, present: true, paneOpen: false }), true);
  assert.equal(M.hide({ setting: false, present: true, paneOpen: false }), false, "the toggle off");
  assert.equal(M.hide({ setting: true, present: false, paneOpen: false }), false);
  assert.equal(M.hide({ setting: true, present: true, paneOpen: true }), false, "an open Inbox pane is never yanked away");
  assert.equal(M.hide({ present: "yes" }), false);
  assert.equal(M.hide(), false);
});

test("the script reads owner names and layers only, never a window title", () => {
  assert.match(M.SCRIPT, /kCGWindowListOptionOnScreenOnly \| \$\.kCGWindowListExcludeDesktopElements/);
  assert.match(M.SCRIPT, /kCGWindowOwnerName/);
  assert.match(M.SCRIPT, /kCGWindowLayer/);
  assert.doesNotMatch(M.SCRIPT, /kCGWindowName|Title/i);
});

test("poller: Mac only, only while visible and the setting on, one run at a time, an error or timeout is not present", () => {
  let runs = 0, pending = null, changes = 0, visible = true, enabled = true;
  const w = createMissiveOnScreen({ platform: "darwin", visible: () => visible, enabled: () => enabled, onChange: () => changes++,
    run: (cb) => { runs++; pending = cb; } });
  w.tick();
  assert.equal(runs, 1);
  w.tick();
  assert.equal(runs, 1, "a run in flight: no second one");
  pending(null, LIVE);
  assert.equal(w.present(), true);
  assert.equal(changes, 1);
  w.tick(); pending(null, LIVE);
  assert.equal(changes, 1, "no change, no push");
  w.tick(); pending(Object.assign(new Error("timeout"), { killed: true }), "");
  assert.equal(w.present(), false, "an error: the entry shows");
  assert.equal(changes, 2);
  visible = false; w.tick();
  assert.equal(runs, 3, "the window hidden: no read");
  visible = true; enabled = false; w.tick();
  assert.equal(runs, 3, "the setting off: no read");
  let other = 0;
  const lin = createMissiveOnScreen({ platform: "linux", visible: () => true, run: () => other++ });
  lin.tick(); lin.start(); lin.stop();
  assert.equal(other, 0, "not a Mac: never runs");
  const fake = createMissiveOnScreen({ platform: "darwin", fake: true, visible: () => true, run: () => other++ });
  fake.tick();
  assert.equal(other, 0, "the dev snapshot: never runs");
  const thrower = createMissiveOnScreen({ platform: "darwin", visible: () => true, run: () => { throw new Error("spawn"); } });
  thrower.tick();
  assert.equal(thrower.present(), false);
});

test("main: the setting is allowed (true/false) only while the add-on is on, the snapshot carries a bool, the add-on's page half loads the rules", () => {
  const main = read("main/main.js");
  assert.match(main, /const MailOnScreen = MailMain \? MailMain\.onScreen : null;/);
  assert.match(main, /\.\.\.\(MailOnScreen \? \{ \[MailOnScreen\.SETTING\]: \[true, false\] \} : \{\}\)/);
  assert.match(main, /mailOnScreen: mailOnScreen \? mailOnScreen\.present\(\) : false/);
  assert.match(read("addons/missive/renderer.js"), /const SCRIPTS = \["lib-onscreen\.js", "page-sidebar\.js", "page-aquarium\.js"\];/, "on both doors; the phone never hides for it");
  for (const page of ["renderer/index.html", "phone/index.html"]) assert.doesNotMatch(read(page), /onscreen|page-sidebar|page-aquarium/, page + ": core loads none of the add-on's scripts");
});

test("main: the window-list read is made only while the desk add-on, the one reader of its answer, is on", () => {
  const main = read("main/main.js");
  assert.match(main, /if \(DeskAddon\) mailOnScreen = MailMain\.createOnScreen\(\{/);
  assert.match(main, /if \(mailOnScreen\) mailOnScreen\.start\(\);/);
  assert.equal((main.match(/MailMain\.createOnScreen\(/g) || []).length, 1);
});
