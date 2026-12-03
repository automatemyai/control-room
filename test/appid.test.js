"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { appIdPrefix, appId } = require("../src/lib/appid.js");

test("appIdPrefix: a reverse-DNS prefix from config, else local", () => {
  assert.equal(appIdPrefix({ appIdPrefix: "com.example" }), "com.example");
  assert.equal(appIdPrefix({ appIdPrefix: "dev.jane-doe.apps" }), "dev.jane-doe.apps");
  for (const bad of [undefined, null, "", "Com.Example", "com..example", "com.example.", "-com", "a b", "com/example", 7, "a.b.c.d.e"]) {
    assert.equal(appIdPrefix({ appIdPrefix: bad }), "local", String(bad));
  }
  assert.equal(appIdPrefix(null), "local");
});

test("appId: prefix plus the app's name", () => {
  assert.equal(appId({}, "controlroom"), "local.controlroom");
  assert.equal(appId({ appIdPrefix: "com.example" }, "linkrouter"), "com.example.linkrouter");
});

test("no build file hard-codes a company prefix", () => {
  const fs = require("fs"), path = require("path"), root = path.join(__dirname, "..");
  const addons = fs.readdirSync(path.join(root, "src/addons")).map((d) => `src/addons/${d}/build.mjs`)
    .filter((f) => fs.existsSync(path.join(root, f)) && /CFBundleIdentifier/.test(fs.readFileSync(path.join(root, f), "utf8")));
  assert.ok(addons.length >= 2, "the add-ons that make helper apps");
  for (const f of ["scripts/build-app.mjs", ...addons]) {
    const s = fs.readFileSync(path.join(root, f), "utf8");
    assert.doesNotMatch(s, /CFBundleIdentifier[^\n]*"com\./, f);
    assert.match(s, /idPrefix/, f);
  }
});
