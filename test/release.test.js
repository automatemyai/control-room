"use strict";
// The release update source (src/main/release.js; SPEC "Updates" › From a release): the feed, the version compare,
// and the click's download → checksum → open the image → check the app → swap → close, all with fakes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createRelease, parseRelease, pickRelease, newerVersion } = require("../src/main/release");

const SHA = "c".repeat(64);
const FEED = "https://api.example.com/repos/someone/cr-releases/releases/latest";
const feedJson = (over = {}) => ({ tag_name: "v1.3.0", draft: false, prerelease: false,
  assets: [{ name: "Control.Room-1.3.0.dmg", browser_download_url: "https://example.com/d/cr.dmg", size: 1000, digest: "sha256:" + SHA }], ...over });
const STAMP = { id: "x", files: {}, release: { version: "1.2.0", feed: FEED } };
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

// A fake Mac: a bundle on disk, an hdiutil that "mounts" a folder holding the new app, codesign and plutil answers.
function fakeMac({ newVersion = "1.3.0", newId = "app.controlroom", sha = SHA, fail = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-release-"));
  const bundle = path.join(dir, "Control Room.app");
  fs.mkdirSync(path.join(bundle, "Contents"), { recursive: true });
  fs.writeFileSync(path.join(bundle, "Contents", "old"), "1");
  const calls = [], swaps = [], logs = [];
  const exec = async (cmd, args) => {
    const key = cmd + " " + args[0];
    calls.push(key);
    if (fail[key]) { const e = new Error("exit 1"); e.stderr = fail[key]; throw e; }
    if (key === "hdiutil attach") {
      const mount = args[args.indexOf("-mountpoint") + 1];
      const app = path.join(mount, "Control Room.app", "Contents", "Resources", "app");
      fs.mkdirSync(app, { recursive: true });
      fs.writeFileSync(path.join(app, "build.json"), JSON.stringify({ id: "y", files: {}, release: { version: newVersion, feed: FEED } }));
    }
    if (key === "plutil -extract") return { stdout: (args[5].startsWith(bundle) ? "app.controlroom" : newId) + "\n" };
    return { stdout: "" };
  };
  const download = async (url, file) => { calls.push("download " + url); fs.writeFileSync(file, "dmg"); if (fail.download) throw new Error(fail.download); return sha; };
  const swap = (src, dest) => { swaps.push({ src: path.basename(src), dest }); };
  return { dir, bundle, calls, swaps, logs, deps: { bundle, workDir: path.join(dir, "work"), exec, download, swap, log: (l) => logs.push(l) } };
}

test("release: versions compare as numbers; the stamp's release needs a version", () => {
  assert.equal(newerVersion("1.10.0", "1.9.9"), true);
  assert.equal(newerVersion("v1.2.0", "1.2.0"), false);
  assert.equal(newerVersion("1.2", "1.1.0"), false, "not a version: never newer");
  assert.equal(parseRelease({ id: "x", files: {} }), null);
  assert.equal(parseRelease({ release: { version: "beta" } }), null);
  assert.deepEqual(parseRelease({ release: { version: "v0.2.0", feed: "http://plain" } }), { version: "0.2.0", feed: "" });
});

test("release: the feed's latest needs a version tag, exactly one .dmg, an https link and a SHA-256 digest", () => {
  assert.equal(pickRelease(feedJson()).version, "1.3.0");
  assert.equal(pickRelease(feedJson()).asset.sha256, SHA);
  for (const [over, why] of [
    [{ draft: true }, /draft/], [{ tag_name: "nightly" }, /not a version/], [{ assets: [] }, /0 disk images/],
    [{ assets: [{ ...feedJson().assets[0] }, { ...feedJson().assets[0], name: "b.dmg" }] }, /2 disk images/],
    [{ assets: [{ ...feedJson().assets[0], browser_download_url: "http://x/y.dmg" }] }, /https/],
    [{ assets: [{ ...feedJson().assets[0], digest: undefined }] }, /digest/],
  ]) assert.match(pickRelease(feedJson(over)).why, why, JSON.stringify(over));
});

test("release: no feed (build or config), no release in the stamp, or not inside a .app: nothing runs", async () => {
  let asked = 0;
  for (const opts of [{ stamp: { id: "x", files: {} } }, { stamp: { ...STAMP, release: { version: "1.2.0", feed: "" } } }, { stamp: STAMP, bundle: "" }]) {
    const r = createRelease({ bundle: "/b/Control Room.app", fetchJson: async () => { asked++; return feedJson(); }, ...opts });
    assert.equal(r.on, false); assert.equal(r.view(), null);
    await r.check();
    assert.equal(r.fetch().ok, false);
  }
  assert.equal(asked, 0);
  // config updateFeed gives a build with no feed one, and wins over the build's.
  const urls = [];
  const r = createRelease({ stamp: { ...STAMP, release: { version: "1.2.0", feed: "" } }, bundle: "/b/Control Room.app", feed: "https://mine.example/latest", fetchJson: async (u) => { urls.push(u); return feedJson(); }, log: () => {} });
  await r.check();
  assert.deepEqual(urls, ["https://mine.example/latest"]);
});

test("release: a newer version is available; the same or older, or a failed read, shows nothing", async () => {
  for (const [tag, want] of [["v1.3.0", "available"], ["1.2.0", "none"], ["v1.1.9", "none"]]) {
    const r = createRelease({ stamp: STAMP, bundle: "/b/Control Room.app", fetchJson: async () => feedJson({ tag_name: tag }), log: () => {} });
    await r.check();
    assert.equal(r.view().state, want, tag);
  }
  const logs = [];
  const r = createRelease({ stamp: STAMP, bundle: "/b/Control Room.app", fetchJson: async () => { throw new Error("the feed answered 404"); }, log: (l) => logs.push(l) });
  await r.check();
  assert.equal(r.view().state, "none");
  assert.match(logs[0], /check failed: the feed answered 404/);
});

test("release: the click downloads, checks, opens, verifies and swaps the app in, then closes the image", async () => {
  const m = fakeMac();
  let changes = 0;
  const r = createRelease({ stamp: STAMP, fetchJson: async () => feedJson(), onChange: () => changes++, ...m.deps });
  assert.equal(r.fetch().ok, false, "nothing checked yet");
  await r.check();
  assert.deepEqual(r.view(), { state: "available", id: "1.3.0", error: null, dismissed: false });
  assert.deepEqual(r.fetch(), { ok: true });
  assert.deepEqual(r.fetch(), { ok: true, already: true });
  await flush();
  assert.equal(r.view().state, "done", JSON.stringify(r.view()));
  assert.deepEqual(m.calls, ["download https://example.com/d/cr.dmg", "hdiutil attach", "codesign --verify", "plutil -extract", "plutil -extract", "hdiutil detach"]);
  assert.deepEqual(m.swaps, [{ src: "Control Room.app", dest: m.bundle }]);
  assert.equal(fs.existsSync(m.deps.workDir), false, "the download folder is removed");
  assert.ok(changes >= 3);
  m.calls.length = 0; await r.check();
  assert.equal(m.calls.length, 0, "installed: no more checks until the relaunch");
});

test("release: a wrong checksum, another app's id, a mislabeled version or a bad signature never swaps; the image is closed", async () => {
  for (const [opts, why] of [
    [{ sha: "d".repeat(64) }, /checksum does not match/],
    [{ newId: "com.other.app" }, /not this app \(com\.other\.app\)/],
    [{ newVersion: "1.2.5" }, /version is not 1\.3\.0/],
    [{ fail: { "codesign --verify": "a sealed resource is missing or invalid" } }, /sealed resource/],
    [{ fail: { download: "the download answered 403" } }, /403/],
  ]) {
    const m = fakeMac(opts);
    const r = createRelease({ stamp: STAMP, fetchJson: async () => feedJson(), ...m.deps });
    await r.check(); r.fetch(); await flush();
    assert.equal(r.view().state, "failed", JSON.stringify(opts));
    assert.match(r.view().error, why);
    assert.deepEqual(m.swaps, [], "nothing swapped");
    assert.equal(m.calls.includes("hdiutil attach"), m.calls.includes("hdiutil detach"), "an opened image is always closed");
    assert.equal(fs.existsSync(m.deps.workDir), false);
    assert.deepEqual(r.fetch(), { ok: true }, "Update again retries");
    await flush();
  }
});

test("release: × hides only that version; a newer one shows again", async () => {
  let tag = "v1.3.0";
  const r = createRelease({ stamp: STAMP, bundle: "/b/Control Room.app", fetchJson: async () => feedJson({ tag_name: tag }), log: () => {} });
  await r.check();
  r.dismiss("1.2.9"); assert.equal(r.view().dismissed, false);
  r.dismiss("1.3.0"); assert.equal(r.view().dismissed, true);
  tag = "v1.4.0"; await r.check();
  assert.deepEqual([r.view().id, r.view().dismissed], ["1.4.0", false]);
});
