import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { swapInstall } from "../scripts/swap-install.mjs";

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "swap-"));
  const src = path.join(dir, "new.app"), dest = path.join(dir, "Live.app");
  fs.mkdirSync(src); fs.writeFileSync(path.join(src, "v"), "new");
  fs.mkdirSync(dest); fs.writeFileSync(path.join(dest, "v"), "old");
  return { dir, src, dest };
}
const cp = (a, b) => fs.cpSync(a, b, { recursive: true });
const v = (d) => fs.readFileSync(path.join(d, "v"), "utf8");

test("a good copy replaces the installed app and leaves no stage or old copy", () => {
  const { dir, src, dest } = setup();
  swapInstall(src, dest, cp);
  assert.equal(v(dest), "new");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["Live.app", "new.app"]);
});

test("a failed copy leaves the installed app untouched", () => {
  const { src, dest } = setup();
  assert.throws(() => swapInstall(src, dest, () => { throw new Error("ditto died"); }), /ditto died/);
  assert.equal(v(dest), "old");
});

test("a copy that writes nothing is refused before the installed app moves", () => {
  const { src, dest } = setup();
  assert.throws(() => swapInstall(src, dest, () => {}), /copy left nothing/);
  assert.equal(v(dest), "old");
});

test("leftovers from a killed run are cleared; a first install works with nothing at dest", () => {
  const { dir, src, dest } = setup();
  fs.rmSync(dest, { recursive: true });
  fs.mkdirSync(dest + ".installing"); fs.writeFileSync(path.join(dest + ".installing", "junk"), "x");
  swapInstall(src, dest, cp);
  assert.equal(v(dest), "new");
  assert.ok(!fs.existsSync(path.join(dest, "junk")));
  assert.deepEqual(fs.readdirSync(dir).sort(), ["Live.app", "new.app"]);
});
