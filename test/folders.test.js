"use strict";
// Folder access (SPEC "Folder access"): lib/folders.js, the self-check's folder check and its card's buttons.
const test = require("node:test");
const assert = require("node:assert/strict");
const FA = require("../src/lib/folders");
const SC = require("../src/lib/selfcheck");
const V = require("../src/lib/selfcheckview");

const reader = (codes) => async (p) => { const c = codes[p.split("/").pop()]; if (c) throw Object.assign(new Error(c), { code: c }); return []; };

test("askFolders reads each folder in turn: a no is false, a missing folder is fine, another error is null", async () => {
  const seen = [];
  const got = await FA.askFolders(reader({ Documents: "EPERM", Downloads: "ENOENT" }), "/Users/x", (k, v) => seen.push([k, v]));
  assert.deepEqual(got, { desktop: true, documents: false, downloads: true });
  assert.deepEqual(seen, [["desktop", true], ["documents", false], ["downloads", true]]);
  assert.deepEqual(await FA.askFolders(reader({ Desktop: "EIO", Downloads: "EACCES" }), "/Users/x"), { desktop: null, documents: true, downloads: false });
});

test("stateOf: unasked until stored, blocked on any no, allowed only when all three opened", () => {
  assert.equal(FA.stateOf(null), "unasked");
  assert.equal(FA.stateOf({ folders: FA.empty() }), "unasked");
  assert.equal(FA.stateOf({ folders: { desktop: true, documents: null, downloads: true } }), "unasked");
  assert.equal(FA.stateOf({ folders: { desktop: true, documents: false, downloads: true } }), "blocked");
  assert.equal(FA.stateOf({ folders: { desktop: true, documents: true, downloads: true } }), "allowed");
});

test("the folder check: never asked → fail with Allow; a no → fail naming it, with Settings; all yes → pass", () => {
  const a = SC.folderAccessCheck(null);
  assert.equal(a.result, "fail"); assert.equal(a.act, "folders"); assert.ok(!a.setup);
  const b = SC.folderAccessCheck({ folders: { desktop: false, documents: true, downloads: false } });
  assert.equal(b.result, "fail"); assert.equal(b.act, "fsettings"); assert.match(b.reason, /Desktop, Downloads/);
  const c = SC.folderAccessCheck({ folders: { desktop: true, documents: true, downloads: true } });
  assert.equal(c.result, "pass"); assert.equal(c.act, undefined);
});

test("the folder card: its own button, no \"Have X fix it\"", () => {
  const result = { at: 1, checks: [SC.folderAccessCheck(null)] };
  const m = V.model({ result }, 2, null);
  assert.equal(m.problems[0].act, "folders");
  assert.equal(m.problems[0].fixRobot, null);
  const h = V.bodyHtml(m, { fixes: { "control-room.selfcheck": { text: "Have H fix it" } } });
  assert.ok(h.includes('data-sk-act="folders"') && h.includes("Allow folders") && !h.includes("Have H fix it"));
  const blocked = V.bodyHtml(V.model({ result: { at: 1, checks: [SC.folderAccessCheck({ folders: { desktop: false } })] } }, 2, null), {});
  assert.ok(blocked.includes('data-sk-act="fsettings"') && blocked.includes("Open System Settings"));
  assert.ok(V.bodyHtml(m, { acting: "folders" }).includes("Click Allow on each ask…"));
});

test("the banner when folders are the only problem says so, not 'after Claude Code'", () => {
  const v = { runId: 1, failed: 1, setup: 0, folders: true, version: "2.1.337", dismissed: false };
  assert.match(SC.noticeText(v), /open your folders/);
  assert.deepEqual(V.banner({ ...v, notice: SC.noticeText(v) }), { title: "Let your agents open your folders", sub: "So macOS never stops them mid-work" });
  const two = { ...v, failed: 2 };
  assert.match(V.banner({ ...two, notice: SC.noticeText(two) }).title, /2 things need a look/);
});
