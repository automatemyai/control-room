import test from "node:test";
import assert from "node:assert/strict";
import { linkedLibs, isHomebrew, isNcurses } from "../scripts/bundle-tmux.mjs";

test("otool lines become library paths; Homebrew's are copied except ncurses, which macOS has", () => {
  const text = `/x/tmux:
\t/opt/homebrew/opt/utf8proc/lib/libutf8proc.3.dylib (compatibility version 3.0.0, current version 3.2.3)
\t/opt/homebrew/opt/ncurses/lib/libncursesw.6.dylib (compatibility version 6.0.0, current version 6.0.0)
\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1359.0.0)`;
  const libs = linkedLibs(text);
  assert.deepEqual(libs, ["/opt/homebrew/opt/utf8proc/lib/libutf8proc.3.dylib", "/opt/homebrew/opt/ncurses/lib/libncursesw.6.dylib", "/usr/lib/libSystem.B.dylib"]);
  assert.deepEqual(libs.filter(isHomebrew).map(isNcurses), [false, true]);
});

test("a bottle's stand-in path is Homebrew's too, and names its file inside the unpacked bottle", async () => {
  const { bottleFile, BOTTLES } = await import("../scripts/bundle-tmux.mjs");
  const lib = "@@HOMEBREW_PREFIX@@/opt/libevent/lib/libevent_core-2.1.7.dylib";
  assert.equal(isHomebrew(lib), true);
  assert.equal(isHomebrew("@executable_path/../Frameworks/libevent_core-2.1.7.dylib"), false);
  assert.equal(isNcurses("@@HOMEBREW_PREFIX@@/opt/ncurses/lib/libncursesw.6.dylib"), true);
  assert.equal(bottleFile(lib, "/c", [{ name: "libevent", version: "2.1.13_1" }]), "/c/libevent/2.1.13_1/lib/libevent_core-2.1.7.dylib");
  assert.equal(bottleFile("@@HOMEBREW_PREFIX@@/opt/openssl@3/lib/libssl.3.dylib", "/c"), null, "a library with no pinned bottle");
  assert.equal(BOTTLES[0].name, "tmux");
  for (const b of BOTTLES) assert.match(b.sha256, /^[0-9a-f]{64}$/, b.name);
});

test("a file's oldest macOS is read from vtool, and a newer one than the app's is told apart", async () => {
  const { minosOf, newerThan } = await import("../scripts/bundle-tmux.mjs");
  assert.equal(minosOf("x/tmux:\nLoad command 10\n      cmd LC_BUILD_VERSION\n  platform MACOS\n    minos 26.0\n      sdk 26.2\n"), "26.0");
  assert.equal(minosOf("no build version here"), "");
  for (const [a, b, want] of [["27.0", "26.0", true], ["26.0", "26.0", false], ["13.0", "26.0", false], ["26.1", "26.0", true], ["26", "26.0", false], ["26.0.1", "26.0", true]]) assert.equal(newerThan(a, b), want, `${a} / ${b}`);
});

test("a bottle already downloaded is checked and unpacked with no network; a changed one is not trusted", async () => {
  const { fetchBottles } = await import("../scripts/bundle-tmux.mjs");
  const fs = await import("node:fs"), os = await import("node:os"), path = await import("node:path"), crypto = await import("node:crypto");
  const { execFileSync } = await import("node:child_process");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cr-bottle-")), cache = path.join(tmp, "cache");
  try {
    fs.mkdirSync(path.join(tmp, "src", "demo", "1.0", "bin"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "src", "demo", "1.0", "bin", "demo"), "hello");
    fs.mkdirSync(cache);
    const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
    execFileSync("tar", ["-czf", path.join(tmp, "demo.tar.gz"), "-C", path.join(tmp, "src"), "demo"]);
    const b = { name: "demo", version: "1.0", sha256: sha(path.join(tmp, "demo.tar.gz")) };
    fs.copyFileSync(path.join(tmp, "demo.tar.gz"), path.join(cache, `demo-${b.sha256.slice(0, 16)}.tar.gz`));
    assert.equal(fetchBottles({ cache, bottles: [b] }), cache);
    assert.equal(fs.readFileSync(path.join(cache, "demo", "1.0", "bin", "demo"), "utf8"), "hello");
    // A cached file that no longer matches is downloaded again; a digest nobody serves makes that fail, never a pass.
    const bad = { name: "demo", version: "1.0", sha256: "0".repeat(64) };
    fs.writeFileSync(path.join(cache, `demo-${"0".repeat(16)}.tar.gz`), "not the bottle");
    assert.throws(() => fetchBottles({ cache, bottles: [bad] }));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
